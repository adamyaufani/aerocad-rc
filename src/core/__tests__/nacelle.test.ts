import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { getWingStation3D } from '../geometry/stations';
import { getEscSize } from '../hardware/componentSizes';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { computeModel } from '../model';
import { getTwinEscBay, getTwinMotorMount, getTwinNacelle } from '../parts/nacelle';
import { buildAircraftMeshes } from '../geometry/aircraftGeometry';
import { generateBinarySTL } from '../exporters/stlExporter';
import { buildNacelle3D, generateNacelle3DSTL, generateNacelleFirewallSTL, generateNacellePlateSTL } from '../parts/nacelle3d';
import { SLOT_CLEARANCE_MM } from '../parts/types';
import type { NacelleProfile, PlaneConfig } from '../types';

/** World y of the firewall slot edges at the slot's back face, per nacelle side plate (right wing). */
function slotEdges(cfg: PlaneConfig) {
  const m = getTwinMotorMount(cfg)!;
  const parts = computeModel(cfg).parts;
  const fw = parts.find((p) => p.id === 'nacelle_firewall')!;
  const tFw = fw.thicknessMm;
  return ['nacelle_side_in', 'nacelle_side_out'].map((id) => {
    const p = parts.find((q) => q.id === id)!;
    const pts = p.outline.map(([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(p.instances[0]));
    const front = Math.min(...pts.map((q) => q.x));
    const back = pts.filter((q) => Math.abs(q.x - (m.x + tFw + SLOT_CLEARANCE_MM)) < 0.05).map((q) => q.y).sort((a, b) => a - b);
    return { front, back, mountX: m.x };
  });
}

describe('twin nacelle', () => {
  const base = applyBuildStyle(PLANE_PRESETS.twin_motor.config, 'builtup');
  const cessnaTwin = applyBuildStyle(
    { ...PLANE_PRESETS.cessna172_v2.config, propulsion: { ...PLANE_PRESETS.cessna172_v2.config.propulsion, mode: 'twin_wing' } },
    'builtup',
  );
  const fwTwin = applyBuildStyle(
    { ...PLANE_PRESETS.flying_wing.config, propulsion: { ...PLANE_PRESETS.flying_wing.config.propulsion, mode: 'twin_wing' } },
    'builtup',
  );
  const variants: [string, PlaneConfig][] = [
    ['preset', base],
    ['swept, tapered, dihedral, washout', { ...base, sweepMm: 120, tipChord: base.rootChord * 0.5, dihedralDeg: 5, washoutDeg: 3 }],
    ['cessna172_v2 twin_wing', cessnaTwin],
    ['flying_wing twin_wing', fwTwin],
  ];
  for (const [name, cfg] of variants) {
    it(`${name}: both side plates meet the firewall square, slots in line`, () => {
      const [a, b] = slotEdges(cfg);
      expect(a.front).toBeCloseTo(a.mountX, 1);
      expect(b.front).toBeCloseTo(b.mountX, 1);
      expect(a.back.length).toBe(4);
      expect(b.back.length).toBe(4);
      a.back.forEach((y, i) => expect(y).toBeCloseTo(b.back[i], 1));
    });

    it(`${name}: crutch plates lock onto LE stock and main spar, and covers stop ahead of main spar`, () => {
      const n = getTwinNacelle(cfg)!;
      const m = getTwinMotorMount(cfg)!;
      const parts = computeModel(cfg).parts;

      // Obsolete screw-down wing mount plates are gone
      expect(parts.some((p) => p.id.startsWith('nacelle_mount_'))).toBe(false);

      const sideIn = parts.find((p) => p.id === 'nacelle_side_in')!;
      const sideOut = parts.find((p) => p.id === 'nacelle_side_out')!;
      for (const side of [sideIn, sideOut]) {
        const sparHoles = side.holes.filter((h) => h.layer === 'SPAR_HOLES');
        // Pierces LE stock near u ~ 3 mm and locks onto main spar near 30% chord
        expect(sparHoles.length).toBeGreaterThanOrEqual(2);
      }

      // Only the inboard crutch plate carries the wire exit hole toward the fuselage
      expect(sideIn.holes.some((h) => h.layer === 'SERVO_LEAD')).toBe(true);
      expect(sideOut.holes.some((h) => h.layer === 'SERVO_LEAD')).toBe(false);

      // Both covers must stay compact over the nose/ESC bay and end ahead of the main spar
      const mainSparPct = cfg.spars.find((s) => s.id === 'main')!.posPercent / 100;
      const stOut = getWingStation3D(cfg, n.plateZs[1] / (cfg.wingspan / 2), 1, null, false);
      const xMainSpar = stOut.xLE + mainSparPct * stOut.chord;

      const top = parts.find((p) => p.id === 'nacelle_top')!;
      const bot = parts.find((p) => p.id === 'nacelle_bot')!;
      const topFrontX = top.warp!(new THREE.Vector3(0, 0, 0), 0).x;
      const topBackX = top.warp!(new THREE.Vector3(Math.max(...top.outline.map(([u]) => u)), 0, 0), 0).x;
      const botBackX = bot.warp!(new THREE.Vector3(Math.max(...bot.outline.map(([u]) => u)), 0, 0), 0).x;

      // Top ESC hatch starts behind the firewall's top lip and carries Ø6 mm magnets + keepers
      expect(topFrontX).toBeGreaterThan(m.x + n.tFw);
      expect(top.holes.some((h) => h.layer === 'MAGNET')).toBe(true);
      expect(parts.some((p) => p.id === 'nacelle_hatch_keeper')).toBe(true);

      // Both covers stop on the wing nose well ahead of the main spar (never reaching the rear spar)
      expect(topBackX).toBeLessThan(xMainSpar + 2);
      expect(botBackX).toBeLessThan(xMainSpar + 2);
      expect(bot.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length).toBe(2);

      // Default ESC bay dimensions comfortably fit the configured ESC
      const bay = getTwinEscBay(cfg)!;
      const esc = getEscSize(cfg.electronics.esc.weightG);
      expect(bay.bayLenMm).toBeGreaterThanOrEqual(esc.lengthMm);
      expect(bay.bayWidthMm).toBeGreaterThanOrEqual(esc.heightMm + 1);
      expect(bay.bayHeightMm).toBeGreaterThanOrEqual(esc.thickMm + 8);
    });
  }
});

describe('3D-print ready twin nacelle (PLA/PETG, LE-wrapping)', () => {
  /** Quantized edge-manifold check: every directed edge (a->b) must have an exact opposite twin (b->a). */
  function countNonManifoldEdges(tris: Float32Array): number {
    const key = (x: number, y: number, z: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    const directed = new Map<string, number>();
    const addEdge = (a: string, b: string) => {
      if (a === b) return;
      const k = `${a}|${b}`;
      directed.set(k, (directed.get(k) ?? 0) + 1);
    };
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const a = key(tris[i], tris[i + 1], tris[i + 2]);
      const b = key(tris[i + 3], tris[i + 4], tris[i + 5]);
      const c = key(tris[i + 6], tris[i + 7], tris[i + 8]);
      addEdge(a, b);
      addEdge(b, c);
      addEdge(c, a);
    }
    let bad = 0;
    for (const [k, cnt] of directed) {
      const [a, b] = k.split('|');
      const rev = directed.get(`${b}|${a}`) ?? 0;
      if (cnt !== 1 || rev !== 1) bad++;
    }
    return bad;
  }

  /** Number of triangles crossed by the ray from (x, y, 0) towards +Z. */
  function countPlusZHits(tris: Float32Array, x: number, y: number): number {
    let hits = 0;
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
      const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
      const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
      const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      if (l1 * az + l2 * bz + l3 * cz > 0) hits++;
    }
    return hits;
  }

  /** Number of triangles crossed by the vertical line through (x, ·, z). */
  function countYHits(tris: Float32Array, x: number, z: number): number {
    let hits = 0;
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const ax = tris[i], az = tris[i + 2];
      const bx = tris[i + 3], bz = tris[i + 5];
      const cx = tris[i + 6], cz = tris[i + 8];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      if (l1 >= 0 && l2 >= 0 && 1 - l1 - l2 >= 0) hits++;
    }
    return hits;
  }

  const baseTwin: PlaneConfig = applyBuildStyle(
    {
      ...PLANE_PRESETS.twin_motor.config,
      propulsion: {
        ...PLANE_PRESETS.twin_motor.config.propulsion,
        mode: 'twin_wing',
        nacelleStyle: 'print3d',
        nacelle3d: { profile: 'round', filament: 'pla', wallMm: 1.4, firewallMm: 4.0, coolingVents: 4 },
      },
    },
    'builtup',
  );

  for (const profile of ['round', 'oval', 'squircle'] as NacelleProfile[]) {
    it(`builds a 100% watertight closed 2-manifold mesh for profile=${profile}`, () => {
      const cfg: PlaneConfig = {
        ...baseTwin,
        propulsion: { ...baseTwin.propulsion, nacelle3d: { ...baseTwin.propulsion.nacelle3d, profile } },
      };
      const built = buildNacelle3D(cfg, 1)!;
      expect(built).not.toBeNull();
      expect(built.localTriangles.length).toBeGreaterThan(900);
      expect(countNonManifoldEdges(built.localTriangles)).toBe(0);
      expect(built.firewallMount).not.toBeNull();
      expect(countNonManifoldEdges(built.firewallMount!.localTriangles)).toBe(0);
      expect(built.volumeMm3).toBeGreaterThan(5000);
      expect(built.massG).toBeGreaterThan(6);
      expect(built.massG).toBeLessThan(120);
      // Snap fit: the +Z ray through the middle of the barb crosses no shell wall (square window),
      // while just behind the rim it crosses outer + inner skin; the barb reaches nearly to the skin.
      const spec = built.spec;
      expect(spec.snapBarbMm).toBeGreaterThan(1.0);
      expect(spec.snapArmMm).toBeGreaterThan(12);
      const xBarb = spec.socketDepthMm - 1.0;
      expect(countPlusZHits(built.localTriangles, xBarb, 0.37)).toBe(0);
      expect(countPlusZHits(built.localTriangles, spec.fwThickMm + 1.0, 0.37)).toBe(2);
      const zOuter = (spec.noseDiaMm / 2) * (profile === 'oval' ? 0.88 : 1);
      const fw = built.firewallMount!.localTriangles;
      let barbZ = 0;
      for (let i = 0; i + 2 < fw.length; i += 3) {
        if (fw[i] > spec.fwThickMm + 0.5 && Math.abs(fw[i + 1]) < 1.0) barbZ = Math.max(barbZ, fw[i + 2]);
      }
      expect(barbZ).toBeLessThan(zOuter);
      expect(barbZ).toBeGreaterThan(zOuter - 0.6);

      // Two M3 wing bolts (front + rear of the main spar): a vertical ray down the bolt axis passes
      // through hood and belly without touching the shell, a ray beside it hits the skins.
      expect(built.wingBoltDxMm.length).toBe(2);
      for (const bdx of built.wingBoltDxMm) {
        const xb = spec.leadMm + bdx;
        expect(countYHits(built.localTriangles, xb, 0.37)).toBe(0);
        expect(countYHits(built.localTriangles, xb + 3.0, 0.37)).toBeGreaterThan(0);
      }

      // Backup side (+Z) retaining screw hole near the tongue root keeps an exact ~Ø2.0 mm on every profile
      const holeYs: number[] = [];
      const tris = built.localTriangles;
      for (let i = 0; i + 2 < tris.length; i += 3) {
        const x = tris[i], y = tris[i + 1], z = tris[i + 2];
        if (z > zOuter - 0.6 && x > spec.fwThickMm + 1.0 && x < spec.fwThickMm + 12 && Math.abs(y) > 0.1 && Math.abs(y) < 1.3) {
          holeYs.push(y);
        }
      }
      expect(holeYs.length).toBeGreaterThan(4);
      expect(Math.max(...holeYs) - Math.min(...holeYs)).toBeCloseTo(2.0, 1);
    });
  }

  it('adds ply bolt pads + webs in the wing bay under each 3D nacelle wing bolt, notched into the bay ribs', () => {
    const model = computeModel(baseTwin);
    const built = buildNacelle3D(baseTwin, 1)!;
    expect(built.wingBoltDxMm.length).toBe(2);
    for (let n = 1; n <= built.wingBoltDxMm.length; n++) {
      const xb = built.spec.xFw + built.spec.leadMm + built.wingBoltDxMm[n - 1];
      for (const id of [`nac_bolt_pad_top_${n}`, `nac_bolt_pad_bot_${n}`]) {
        const pad = model.parts.find((p) => p.id === id)!;
        expect(pad).toBeDefined();
        expect(pad.instances.length).toBe(2);
        const hole = pad.holes.find((h) => h.layer === 'BOLT')!;
        // Bolt hole lines up with the nacelle bolt on both wings
        for (const [k, side] of [[0, 1], [1, -1]] as const) {
          const w = new THREE.Vector3(hole.cx, hole.cy, 0).applyMatrix4(pad.instances[k]);
          expect(Math.abs(w.x - xb)).toBeLessThan(0.5);
          expect(Math.abs(w.z - side * built.spec.zc)).toBeLessThan(0.5);
        }
      }
      const web = model.parts.find((p) => p.id === `nac_bolt_web_${n}`)!;
      expect(web.instances.length).toBe(4);
    }
    expect(computeWeightAndBalance(baseTwin).items.find((it) => it.id === 'hardpoints')!.massG).toBeGreaterThan(0);
  });

  it('bypasses plywood nacelle sheets, adds PLA/PETG mass to W&B, and emits upright Z=0 Binary STL', () => {
    const model = computeModel(baseTwin);
    expect(model.parts.some((p) => p.id.startsWith('nacelle_'))).toBe(false);

    const wb = computeWeightAndBalance(baseTwin);
    const nacItem = wb.items.find((it) => it.id === 'nacelle_3dprint');
    expect(nacItem).toBeDefined();
    expect(nacItem!.massG).toBeGreaterThan(12);

    // PETG should be slightly heavier than PLA for identical geometry
    const petgCfg: PlaneConfig = {
      ...baseTwin,
      propulsion: { ...baseTwin.propulsion, nacelle3d: { ...baseTwin.propulsion.nacelle3d, filament: 'petg' } },
    };
    expect(buildNacelle3D(petgCfg, 1)!.massG).toBeGreaterThan(buildNacelle3D(baseTwin, 1)!.massG);

    for (const side of [-1, 1] as const) {
      const stl = generateNacelle3DSTL(baseTwin, side)!;
      expect(stl).not.toBeNull();
      const view = new DataView(stl);
      const triCount = view.getUint32(80, true);
      expect(stl.byteLength).toBe(84 + triCount * 50);
      expect(triCount).toBeGreaterThan(500);

      // Verify firewall sits flat on build plate Z = 0 and grows upward along +Z
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let t = 0; t < triCount; t++) {
        const baseOff = 84 + t * 50 + 12; // skip normal (12 bytes)
        for (let v = 0; v < 3; v++) {
          const z = view.getFloat32(baseOff + v * 12 + 8, true);
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      expect(minZ).toBeCloseTo(0, 3);
      const builtSide = buildNacelle3D(baseTwin, side)!;
      const expectedShellH = builtSide.spec.totalLenMm - builtSide.spec.fwThickMm;
      expect(maxZ).toBeCloseTo(expectedShellH, 1);
    }
  });

  it('supports universal radial slots across micro, 2207, 2306, 2212, and 3536 motors plus slim/explicit mounts (all watertight)', () => {
    const cases: [string, number, 'universal' | 'universal_slim' | '12x12' | '16x16' | '16x19' | '19x25' | '25x30', '2306' | undefined][] = [
      ['micro 18g universal (12-19mm)', 18, 'universal', undefined],
      ['2207 32g universal (16-25mm)', 32, 'universal', undefined],
      ['2306 universal_slim (16-19mm)', 33, 'universal_slim', '2306'],
      ['2306 explicit 16x16', 33, '16x16', '2306'],
      ['micro explicit 12x12', 18, '12x12', undefined],
      ['large 3536 150g universal (16-30mm)', 150, 'universal', undefined],
      ['giant 4250 250g universal (25-40mm)', 250, 'universal', undefined],
    ];
    for (const [_label, motorWeightG, mountPattern, motorPreset] of cases) {
      const cfg: PlaneConfig = {
        ...baseTwin,
        propulsion: {
          ...baseTwin.propulsion,
          motorPreset,
          motorWeightG,
          nacelle3d: { ...baseTwin.propulsion.nacelle3d, mountPattern },
        },
      };
      const built = buildNacelle3D(cfg, 1)!;
      expect(built).not.toBeNull();
      expect(countNonManifoldEdges(built.localTriangles)).toBe(0);
      expect(built.firewallMount).not.toBeNull();
      expect(countNonManifoldEdges(built.firewallMount!.localTriangles)).toBe(0);
      expect(built.massG).toBeGreaterThan(5);
      if (motorPreset === '2306') {
        expect(built.spec.motor.diaMm).toBe(28.5);
        expect(built.spec.motor.lengthMm).toBe(18.5);
        if (mountPattern === '16x16') expect(built.spec.noseDiaMm).toBe(31.5);
        if (mountPattern === 'universal_slim') expect(built.spec.noseDiaMm).toBe(33);
      }
    }
  });

  it('exports separate Z=0 Binary STL for detachable motor mount and supports integrated 1-piece mode', () => {
    const fwStl = generateNacelleFirewallSTL(baseTwin)!;
    expect(fwStl).not.toBeNull();
    const view = new DataView(fwStl);
    const triCount = view.getUint32(80, true);
    expect(fwStl.byteLength).toBe(84 + triCount * 50);
    expect(triCount).toBeGreaterThan(200);
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let t = 0; t < triCount; t++) {
      const baseOff = 84 + t * 50 + 12;
      for (let v = 0; v < 3; v++) {
        const z = view.getFloat32(baseOff + v * 12 + 8, true);
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    const builtDet = buildNacelle3D(baseTwin, 1)!;
    expect(minZ).toBeCloseTo(0, 3);
    expect(maxZ).toBeCloseTo(builtDet.spec.socketDepthMm, 2);

    // Verify flush outer diameter: firewall front flange max radius === nacelle shell front rim radius
    const maxRadialAtX = (tris: Float32Array, targetX: number) => {
      let rMax = 0;
      for (let i = 0; i + 2 < tris.length; i += 3) {
        if (Math.abs(tris[i] - targetX) < 0.05) {
          rMax = Math.max(rMax, Math.hypot(tris[i + 1], tris[i + 2]));
        }
      }
      return rMax;
    };
    const fwOuterR = maxRadialAtX(builtDet.firewallMount!.localTriangles, 0);
    const shellOuterR = maxRadialAtX(builtDet.localTriangles, builtDet.spec.fwThickMm);
    expect(fwOuterR).toBeCloseTo(shellOuterR, 2);

    // Integrated 1-piece mode has firewallMount === null and still builds watertight mesh
    const intCfg: PlaneConfig = {
      ...baseTwin,
      propulsion: { ...baseTwin.propulsion, nacelle3d: { ...baseTwin.propulsion.nacelle3d, firewallStyle: 'integrated' } },
    };
    const builtInt = buildNacelle3D(intCfg, 1)!;
    expect(builtInt.firewallMount).toBeNull();
    expect(countNonManifoldEdges(builtInt.localTriangles)).toBe(0);
    expect(generateNacelleFirewallSTL(intCfg)).toBeNull();

    // Sleek tapered pod: bodyDiaMm smaller than noseDiaMm stays 100% watertight
    const taperCfg: PlaneConfig = {
      ...baseTwin,
      propulsion: {
        ...baseTwin.propulsion,
        motorPreset: '2306',
        motorWeightG: 33,
        nacelle3d: { ...baseTwin.propulsion.nacelle3d, mountPattern: '16x16', bodyDiaMm: 24 },
      },
    };
    const builtTaper = buildNacelle3D(taperCfg, 1)!;
    expect(builtTaper.spec.bodyDiaMm).toBe(24);
    expect(builtTaper.spec.bodyDiaMm).toBeLessThan(builtTaper.spec.noseDiaMm);
    expect(countNonManifoldEdges(builtTaper.localTriangles)).toBe(0);
    expect(countNonManifoldEdges(builtTaper.firewallMount!.localTriangles)).toBe(0);

    // Front length from LE to front wall (twinLeadMm) works cleanly from ultra-short 18mm to long 140mm
    for (const twinLeadMm of [18, 140]) {
      const leadCfg: PlaneConfig = {
        ...taperCfg,
        propulsion: { ...taperCfg.propulsion, twinLeadMm },
      };
      const builtLead = buildNacelle3D(leadCfg, 1)!;
      expect(builtLead.spec.leadMm).toBe(twinLeadMm);
      expect(countNonManifoldEdges(builtLead.localTriangles)).toBe(0);
      expect(countNonManifoldEdges(builtLead.firewallMount!.localTriangles)).toBe(0);
    }

    // Combined plate STL ('all' & 'left'/'right') bundles shell(s) + detachable wall motor(s) flat on Z=0
    const shellTris = Math.floor(builtDet.localTriangles.length / 9);
    const mountTris = Math.floor(builtDet.firewallMount!.localTriangles.length / 9);
    const leftPlate = generateNacellePlateSTL(baseTwin, 'left')!;
    expect(new DataView(leftPlate).getUint32(80, true)).toBe(shellTris + mountTris);
    const allPlate = generateNacellePlateSTL(baseTwin, 'all')!;
    expect(new DataView(allPlate).getUint32(80, true)).toBe(2 * (shellTris + mountTris));

    // Top-bar full-aircraft STL also includes 3D-printed nacelle shells + detachable wall motor mounts
    const meshes = buildAircraftMeshes(baseTwin, null, false);
    const airframeOnlyTris = Math.floor((meshes.skeletonTriangles.length + meshes.skinTriangles.length) / 9);
    const fullStl = generateBinarySTL(baseTwin, meshes, 'full');
    expect(new DataView(fullStl).getUint32(80, true)).toBe(airframeOnlyTris + 2 * (shellTris + mountTris));
  });
});
