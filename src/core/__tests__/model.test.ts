import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3, type BufferGeometry } from 'three';
import { PLANE_PRESETS } from '../../store/presets';

// Every preset config, the retired ones (kept for saved designs) included
const PRESET_LIST = Object.values(PLANE_PRESETS);
import { applyBuildStyle } from '../buildStyle';
import type { BuildStyle, PlaneConfig } from '../types';
import { SLOT_CLEARANCE_MM, buildStickParts, buildStructuralParts, getFuseInnerWidth, getSideWallU, getWingServoBay, getWingServoBays, getWingServoCentres, partAreaCentroid, stickPieceLength, type Vec2 } from '../parts/structuralParts';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { build2DCuttingLayout, offsetPolygon } from '../exporters/layout2d';
import { buildAircraftMeshes } from '../geometry/aircraftGeometry';
import { buildPartsGeometry, clearPartGeometryCache, partGeometryCacheSize } from '../parts/partGeometry';
import { computeModel } from '../model';
import { clipU, getWingStock, notchedBoxOutline } from '../parts/builtupStock';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { balanceBattery } from '../balance';
import { getCessnaStations, getCessnaV2WindowXs, getFormerStationsX, getFuseDimsAtX, getSideWallBotY, getSideWallTopY } from '../geometry/fuselageShape';
import { developWindshield, getWindshieldShape } from '../geometry/windshield';
import { getBatteryShelfPlan, getCabinFloorPlan, getGearFormerPlan } from '../parts/batteryHatch';
import { getTailMountPlan } from '../parts/tail';
import { frameAtX, frameBandAt, frameCornerSizes, frameRampAt, frameStringers, getFrameTailBox, getFrameTopStartX, getFuseFrame, getTailModuleStations, getFuseFrameStartX, isFrameStation } from '../geometry/fuseFrame';
import { holeInside, pointInside } from '../parts/polygon';
import { getControlSurfaceSpanU, getWingRibU } from '../geometry/stations';
import { getTubeLock, getWingJoinTube } from '../geometry/joinTube';

/**
 * Regression net for the geometry core: every preset in every build style must produce valid,
 * cuttable parts, finite meshes and sane W&B — and the key numbers are snapshotted so refactors
 * that change results show up as a diff.
 */

const STYLES: BuildStyle[] = ['hybrid', 'builtup'];
const clone = (c: PlaneConfig): PlaneConfig => JSON.parse(JSON.stringify(c));
const configFor = (cfg: PlaneConfig, style: BuildStyle) =>
  style === 'hybrid' ? clone(cfg) : applyBuildStyle(clone(cfg), 'builtup');

function pointInPoly([x, y]: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const polyArea = (p: Vec2[]) =>
  Math.abs(p.reduce((a, [x0, y0], i) => a + x0 * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y0, 0)) / 2;

function allFinite(g: BufferGeometry | null): boolean {
  if (!g) return true;
  const arr = g.getAttribute('position').array;
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
}

describe.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('preset %s', (_type, base) => {
  describe.each(STYLES)('style %s', (style) => {
    const cfg = configFor(base, style);
    const parts = buildStructuralParts(cfg);

    it('produces valid, cuttable sheet parts', () => {
      expect(parts.length).toBeGreaterThan(5);
      for (const p of parts) {
        expect(p.outline.length, p.id).toBeGreaterThanOrEqual(3);
        expect(p.instances.length, p.id).toBeGreaterThan(0);
        for (const [u, v] of p.outline) expect(Number.isFinite(u) && Number.isFinite(v), p.id).toBe(true);
        expect(partAreaCentroid(p).area, p.id).toBeGreaterThan(0);
        // Every hole must lie on the part so it can actually be cut
        for (const h of p.holes) {
          const pts: Vec2[] =
            h.points ??
            (h.shape === 'round'
              ? Array.from({ length: 12 }, (_, k): Vec2 => [
                  h.cx + (h.w / 2 - 0.01) * Math.cos((k * Math.PI) / 6),
                  h.cy + (h.h / 2 - 0.01) * Math.sin((k * Math.PI) / 6),
                ])
              : [
                  [h.cx - h.w / 2 + 0.01, h.cy - h.h / 2 + 0.01],
                  [h.cx + h.w / 2 - 0.01, h.cy + h.h / 2 - 0.01],
                ]);
          for (const pt of pts) expect(pointInPoly(pt, p.outline), `${p.id} ${h.layer}`).toBe(true);
        }
      }
    });

    it('builds finite meshes', () => {
      const m = buildAircraftMeshes(cfg, null, false);
      for (const [key, g] of Object.entries(m)) {
        if (g && typeof g === 'object' && 'getAttribute' in g) expect(allFinite(g as BufferGeometry), key).toBe(true);
      }
      expect(m.skinTriangles.every(Number.isFinite)).toBe(true);
      expect(m.skeletonTriangles.every(Number.isFinite)).toBe(true);
    });

    it('lays out a finite template with engraved codes', () => {
      const layout = build2DCuttingLayout(cfg);
      for (const p of layout.parts) for (const [x, y] of p.outline) expect(Number.isFinite(x + y), p.id).toBe(true);
      const engraved = layout.parts.filter((p) => p.engrave?.length).length;
      expect(engraved / layout.parts.length).toBeGreaterThan(0.6);
    });

    it('matches the key-numbers snapshot', () => {
      const wb = computeWeightAndBalance(cfg);
      const layout = build2DCuttingLayout(cfg);
      const kinds: Record<string, number> = {};
      for (const p of parts) kinds[p.kind] = (kinds[p.kind] ?? 0) + p.instances.length;
      expect({
        auwG: Math.round(wb.totalMassG),
        cgPctMac: Math.round(wb.actualCgPercentMac * 10) / 10,
        partCopies: kinds,
        sticks: buildStickParts(cfg).map((s) => `${s.id}:${s.pieces.map((p) => Math.round(stickPieceLength(p))).join('/')}`),
        cutList: layout.cutList.map((c) => `${c.qty}x${c.lengthMm} ${c.label}`),
        sheet: [layout.sheetW, layout.sheetH],
      }).toMatchSnapshot();
    });
  });
});

describe('CG trim', () => {
  it.each(PRESET_LIST.flatMap((p) => STYLES.map((st) => [p.type, st, p.config] as const)))(
    '%s / %s lands in the safe CG band after battery trim',
    (_t, style, base) => {
      const wb = computeWeightAndBalance(balanceBattery(configFor(base, style)));
      expect(wb.cgStatus, `${wb.actualCgPercentMac.toFixed(1)}% MAC`).toBe('SAFE');
    }
  );
});

describe('per-part overrides keep mating slots matched', () => {
  const base = applyBuildStyle(clone(PRESET_LIST.find((p) => p.type === 'trainer')!.config), 'builtup');
  const parts0 = buildStructuralParts(base);
  const former = parts0.find((p) => p.kind === 'former')!;

  it('former thickness override resizes its side-wall slots', () => {
    const cfg = { ...base, partOverrides: { [former.id]: { thicknessMm: 6 } } };
    const parts = buildStructuralParts(cfg);
    expect(parts.find((p) => p.id === former.id)!.thicknessMm).toBe(6);
    const slots = parts.find((p) => p.kind === 'fuse_side')!.holes.filter((h) => h.layer === 'FORMER_SLOT');
    // At least one slot (the overridden former's) is now 6 mm + clearance wide
    expect(slots.some((h) => Math.abs(Math.min(h.w, h.h) - (6 + SLOT_CLEARANCE_MM)) < 1e-6)).toBe(true);
  });

  it('joiner thickness override resizes every rib joiner slot', () => {
    // Without struts the plug-in wing keeps the ply dihedral joiner
    const cfg = { ...base, wingStruts: false, partOverrides: { wing_joiner: { thicknessMm: 6 } } };
    const parts = buildStructuralParts(cfg);
    expect(parts.find((p) => p.kind === 'wing_joiner')!.thicknessMm).toBe(6);
    const ribSlots = parts.flatMap((p) => p.holes.filter((h) => h.layer === 'JOINER_SLOT'));
    expect(ribSlots.length).toBeGreaterThan(0);
    for (const h of ribSlots) expect(h.w).toBeCloseTo(6 + SLOT_CLEARANCE_MM, 6);
  });
});

describe('strutted plug-in wing joins at the carbon spar', () => {
  it('trainer built-up: spar box instead of the ply joiner, keyed into both side walls', () => {
    const cfg = applyBuildStyle(clone(PRESET_LIST.find((p) => p.type === 'trainer')!.config), 'builtup');
    const parts = buildStructuralParts(cfg);
    expect(parts.find((p) => p.id === 'wing_joiner')).toBeUndefined();
    expect(parts.flatMap((p) => p.holes).filter((h) => h.layer === 'JOINER_SLOT')).toHaveLength(0);
    const plate = parts.find((p) => p.id === 'spar_box_plate')!;
    const cap = parts.find((p) => p.id === 'spar_box_cap')!;
    expect(plate.instances).toHaveLength(2);
    expect(cap.instances).toHaveLength(4);
    const side = parts.find((p) => p.kind === 'fuse_side')!;
    const slots = side.holes.filter((h) => h.layer === 'SPAR_BOX_SLOT');
    expect(slots.length).toBeGreaterThanOrEqual(2);
    for (const s of slots) expect(s.w).toBeCloseTo(plate.thicknessMm + SLOT_CLEARANCE_MM, 6);
  });
});

describe('servo installation matches real-world mounting', () => {
  it.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('%s: wing servo bay lies within the aileron span', (_t, base) => {
    for (const style of STYLES) {
      const cfg = configFor(base, style);
      const bay = getWingServoBay(cfg);
      if (!bay || !cfg.controlSurface.enabled) continue;
      const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
      const uIn = getWingRibU(cfg, bay.ribIn, halfRibs);
      const uOut = getWingRibU(cfg, bay.ribOut, halfRibs);
      // Inside the aileron's span as built (it runs rib to rib, snapped outward to the nearest ribs)
      const zone = getControlSurfaceSpanU(cfg);
      expect(uIn).toBeGreaterThanOrEqual(zone.u0 - 1e-6);
      expect(uOut).toBeLessThanOrEqual(zone.u1 + 1e-6);
    }
  });

  it.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('%s: wing servo sits inside a rib bay, hatch parts present', (_t, base) => {
    const cfg = applyBuildStyle(clone(base), 'builtup');
    const parts = buildStructuralParts(cfg);
    const ribZ = parts
      .filter((p) => p.kind === 'wing_rib')
      .flatMap((p) => p.instances.map((m) => ({ z: m.elements[14], t: p.thicknessMm })))
      .filter((r) => r.z >= 0);
    // Aileron servo and (when the preset has flaps) the flap servo
    for (const bay of getWingServoBays(cfg)) {
      const [centre] = getWingServoCentres(cfg, bay);
      const half = bay.size.heightMm / 2;
      // No rib face inside the servo's span extent
      for (const r of ribZ) expect(Math.abs(r.z - centre.z) >= half + r.t / 2, `${bay.kind}: rib at z=${r.z.toFixed(1)}`).toBe(true);
      if (bay.fitsSpan) {
        const pre = bay.kind === 'flap' ? 'flap_' : '';
        const ids = parts.filter((p) => p.kind === 'wing_servo' && p.id.startsWith('flap_') === (pre !== '')).map((p) => p.id).sort();
        expect(ids).toEqual(['servo_bearer', 'servo_block', 'servo_hatch_L', 'servo_hatch_R'].map((id) => pre + id));
      }
    }
  });

  it('tail servo tray keys into both side walls on a built-up box fuselage', () => {
    const cfg = applyBuildStyle(clone(PRESET_LIST.find((p) => p.type === 'trainer')!.config), 'builtup');
    const parts = buildStructuralParts(cfg);
    const tray = parts.find((p) => p.id === 'hp_servo_tray')!;
    const inner = getFuseInnerWidth(cfg, cfg.electronics.tailServos.posX);
    const trayHalf = Math.max(...tray.outline.map((p) => Math.abs(p[1])));
    expect(trayHalf).toBeGreaterThan(inner / 2 + 1); // tabs reach into the walls
    const side = parts.find((p) => p.kind === 'fuse_side')!;
    const t = tray.thicknessMm + SLOT_CLEARANCE_MM;
    expect(side.holes.filter((h) => h.layer === 'FORMER_SLOT' && Math.abs(h.h - t) < 1e-6).length).toBe(2);
  });
});

describe('cross-part fit (keels, joiner, control surfaces)', () => {
  const pip = ([x, y]: Vec2, poly: Vec2[]) => pointInPoly([x, y], poly);

  it('dihedral joiner never runs through solid side-wall sheet', () => {
    for (const p of PRESET_LIST) {
      const cfg = applyBuildStyle(clone(p.config), 'builtup');
      const parts = buildStructuralParts(cfg);
      const side = parts.find((q) => q.kind === 'fuse_side');
      const joiner = parts.find((q) => q.kind === 'wing_joiner');
      if (!side || !joiner) continue;
      const m = joiner.instances[0].elements;
      const jx = m[12];
      const u = getSideWallU(cfg, jx)!;
      const halfW = getFuseDimsAtX(cfg, jx).w / 2;
      const halfL = Math.max(...joiner.outline.map((q) => q[0]));
      if (halfL <= halfW) continue;
      // Centre of the joiner section where it meets the wall: must be outside the sheet or inside a cut-out
      const yc = m[13] + Math.abs(halfW) * Math.tan((cfg.dihedralDeg * Math.PI) / 180);
      const onSheet = pip([u, yc], side.outline) && !side.holes.some((h) => (h.points ? pip([u, yc], h.points) : false));
      expect(onSheet, `${p.type}: joiner at x=${jx.toFixed(0)}`).toBe(false);
    }
  });

  it('formers crossed by a keel carry the matching half-lap slot', () => {
    const cfg = applyBuildStyle(clone(PRESET_LIST.find((p) => p.type === 'aerobatic')!.config), 'builtup');
    const parts = buildStructuralParts(cfg);
    expect(parts.some((p) => p.kind === 'fuse_keel')).toBe(true);
    const formers = parts.filter((p) => p.kind === 'former' && !p.id.endsWith('_top'));
    const slotted = formers.filter((f) => {
      const bot = Math.min(...f.outline.map((q) => q[1]));
      return !pip([0, bot + 1], f.outline);
    });
    expect(slotted.length).toBeGreaterThan(0);
  });

  it('TE stock stops at the aileron bounding ribs; aileron stock and hatch/ailerons are weighed', () => {
    const cfg = applyBuildStyle(clone(PRESET_LIST.find((p) => p.type === 'trainer')!.config), 'builtup');
    const sticks = buildStickParts(cfg);
    const ail = sticks.find((s) => s.kind === 'aileron')!;
    const zs = ail.pieces[1].map((r) => r[0].z);
    const [z0, z1] = [Math.min(...zs), Math.max(...zs)];
    const te = sticks.find((s) => s.id === 'te_stock')!;
    for (const piece of te.pieces)
      for (const ring of piece) if (ring[0].z > 0) expect(ring[0].z <= z0 + 0.01 || ring[0].z >= z1 - 0.01).toBe(true);
    const ids = computeWeightAndBalance(cfg).items.map((i) => i.id);
    expect(ids).toContain('control_surfaces');
    expect(ids).toContain('servo_hatch');
    expect(buildStructuralParts(cfg).flatMap((p) => p.holes).some((h) => h.layer === 'HINGE_SPAR_SLOT')).toBe(false);
  });
});

describe('leading edge covers the full nose', () => {
  it.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('%s: LE stock as tall as the nose, ribs cut flat behind it', (_t, base) => {
    const cfg = applyBuildStyle(clone(base), 'builtup');
    const le = getWingStock(cfg);
    if (!le) return;
    const foil = generateAirfoil(cfg.airfoil, 40);
    const noseH = getAirfoilMidAndHeightAt(foil, le.leMm / cfg.rootChord).thickness * cfg.rootChord;
    expect(le.leHeightMm).toBeGreaterThanOrEqual(noseH);
    for (const rib of buildStructuralParts(cfg).filter((p) => p.kind === 'wing_rib')) {
      expect(Math.min(...rib.outline.map((q) => q[0])), rib.id).toBeCloseTo(le.leMm, 3);
    }
  });
});

describe('2D helpers', () => {
  const sq: Vec2[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  it('offsets outward and inward', () => {
    expect(polyArea(offsetPolygon(sq, 1))).toBeCloseTo(144, 5);
    expect(polyArea(offsetPolygon(sq, -1))).toBeCloseTo(64, 5);
    expect(polyArea(offsetPolygon(sq.slice().reverse(), 1))).toBeCloseTo(144, 5);
  });
  it('offsets concave outlines without self-intersection', () => {
    // "C" shape: outward offset must stay a single simple loop and grow by ~perimeter·d
    const c: Vec2[] = [
      [0, 0],
      [30, 0],
      [30, 6],
      [6, 6],
      [6, 24],
      [30, 24],
      [30, 30],
      [0, 30],
    ];
    const out = offsetPolygon(c, 0.5);
    const grow = polyArea(out) - polyArea(c);
    expect(grow).toBeGreaterThan(0.5 * 168 * 0.95); // perimeter 168 mm
    expect(grow).toBeLessThan(0.5 * 168 * 1.05);
  });
  it('clips to a u range', () => {
    expect(polyArea(clipU(sq, 2, 7))).toBeCloseTo(50, 5);
  });
  it('notches box corners for longerons', () => {
    expect(polyArea(notchedBoxOutline(80, 100, 5))).toBeCloseTo(80 * 100 - 4 * 25, 5);
  });
  it('kerf-compensates laser parts only', () => {
    const cfg = applyBuildStyle(clone(PRESET_LIST[0].config), 'builtup');
    const layout = build2DCuttingLayout(cfg);
    const tray = layout.parts.find((p) => p.id === 'battery_tray')!;
    const kerf = getMaterial(cfg.materials.batteryTray).kerfMm;
    const part = buildStructuralParts(cfg).find((p) => p.id === 'battery_tray')!;
    const nominalW = Math.max(...part.outline.map((p) => p[0])) - Math.min(...part.outline.map((p) => p[0]));
    expect(tray.w).toBeCloseTo(nominalW + kerf, 5);
  });
});

describe('plug-in wing halves', () => {
  it.each(PRESET_LIST.flatMap((p) => STYLES.map((st) => [p.type, st, p.config] as const)))(
    '%s / %s: two root ribs at the fuselage sides, pinned in R0, R1 and the side wall',
    (_t, style, base) => {
      const cfg = configFor(base, style);
      const parts = buildStructuralParts(cfg);
      const r0 = parts.find((p) => p.id === 'rib_0')!;
      expect(r0.instances).toHaveLength(2);
      expect(parts.some((p) => p.id === 'hp_wing_bolt')).toBe(false);
      expect(parts.some((p) => p.holes.some((h) => h.layer === 'WING_DOWEL'))).toBe(false);
      const pinIn = (id: string) => parts.find((p) => p.id === id)?.holes.some((h) => h.layer === 'WING_PIN') ?? false;
      expect(pinIn('rib_0')).toBe(true);
      expect(pinIn('rib_1')).toBe(true);
      if (parts.some((p) => p.id === 'fuse_side')) expect(pinIn('fuse_side')).toBe(true);
      const pin = buildStickParts(cfg).find((s) => s.kind === 'pin');
      expect(pin?.pieces).toHaveLength(2);
      expect(computeWeightAndBalance(cfg).items.some((i) => i.id === 'wing_pins')).toBe(true);
    }
  );

  it.each(PRESET_LIST.filter((p) => p.config.hasTail !== false).map((p) => [p.type, p.config] as const))(
    '%s (box side walls): wing-lock tab keyed through R0, R1 and the wall, bolt just inside the wall',
    (_t, base) => {
      const cfg = applyBuildStyle(clone(base), 'builtup');
      cfg.fuseShape = 'box';
      const parts = buildStructuralParts(cfg);
      const tab = parts.find((p) => p.id === 'wing_lock_tab')!;
      expect(tab).toBeDefined();
      expect(tab.instances).toHaveLength(2);
      for (const id of ['rib_0', 'rib_1']) {
        const rib = parts.find((p) => p.id === id)!;
        const slot = rib.holes.find((h) => h.layer === 'LOCK_TAB_SLOT')!;
        expect(slot).toBeDefined();
        // Clear of every other hole in the rib
        for (const h of rib.holes)
          if (h !== slot) expect(Math.abs(h.cx - slot.cx) >= (h.w + slot.w) / 2 || Math.abs(h.cy - slot.cy) >= (h.h + slot.h) / 2).toBe(true);
      }
      // The wall is cut where the tab passes (a closed slot or an open notch both change the sheet)
      const withLock = parts.find((p) => p.id === 'fuse_side')!;
      const x = new Vector3().setFromMatrixPosition(tab.instances[0]).x;
      const bolt = tab.holes.find((h) => h.layer === 'WING_BOLT')!;
      const inner = getFuseInnerWidth(cfg, x) / 2;
      expect(bolt.cx + bolt.w / 2).toBeLessThanOrEqual(inner);
      expect(bolt.cx + bolt.w / 2).toBeGreaterThan(inner - 1);
      expect(Math.max(...tab.outline.map((q) => q[0]))).toBeGreaterThan(inner + 20);
      const u = getSideWallU(cfg, x)!;
      // Tab height where it crosses the wall (the tab follows the dihedral, so not its centroid)
      const uw = inner + 1.5;
      const ys = tab.outline.flatMap((a, i) => {
        const b = tab.outline[(i + 1) % tab.outline.length];
        if ((a[0] - uw) * (b[0] - uw) > 0 || a[0] === b[0]) return [];
        return [a[1] + ((b[1] - a[1]) * (uw - a[0])) / (b[0] - a[0])];
      });
      const y = (Math.min(...ys) + Math.max(...ys)) / 2;
      const inSlot = withLock.holes.some((h) => Math.abs(h.cx - u) < h.w / 2 && Math.abs(h.cy - y) < h.h / 2) || !pointInPoly([u, y], withLock.outline);
      expect(inSlot).toBe(true);
    }
  );

  it.each(PRESET_LIST.filter((p) => p.config.hasTail === false).map((p) => [p.type, p.config] as const))(
    '%s (box pod): joiner tube and its lock tab pass the side walls, no ply joiner',
    (_t, base) => {
      const cfg = applyBuildStyle(clone(base), 'builtup');
      cfg.fuseShape = 'box';
      const jt = getWingJoinTube(cfg)!;
      const tl = getTubeLock(cfg)!;
      expect(jt).not.toBeNull();
      expect(tl).not.toBeNull();
      const parts = buildStructuralParts(cfg);
      expect(parts.some((p) => p.id === 'wing_joiner')).toBe(false);
      const wall = parts.find((p) => p.id === 'fuse_side')!;
      const cut = (u: number, y: number) =>
        wall.holes.some((h) => Math.abs(h.cx - u) < h.w / 2 && Math.abs(h.cy - y) < h.h / 2) || !pointInPoly([u, y], wall.outline);
      expect(cut(getSideWallU(cfg, jt.x)!, jt.yc)).toBe(true);
      expect(cut(getSideWallU(cfg, tl.x)!, tl.yc)).toBe(true);
      // The lock tab stays clear of the wall below its slot (boss ends inside the wall's inner face)
      expect(tl.zInner).toBeCloseTo(jt.zPod - jt.wall, 6);
      expect(tl.zBolt + tl.bossR).toBeLessThan(tl.zInner);
    }
  );

  it('high wing: the side wall backs the whole root rib (body follows the root airfoil)', () => {
    let checked = 0;
    for (const p of PRESET_LIST.filter((q) => q.config.wingMount === 'high')) {
      const cfg = applyBuildStyle(clone(p.config), 'builtup');
      if (cfg.fuseShape !== 'box') continue;
      const side = buildStructuralParts(cfg).find((q) => q.id === 'fuse_side')!;
      const r0 = buildStructuralParts(cfg).find((q) => q.id === 'rib_0')!;
      // R0's outline (minus 1 mm) carried to world, then onto the developed wall
      const m = r0.instances[0];
      for (const [u, v] of offsetPolygon(r0.outline, -1)) {
        const w = new Vector3(u, v, 0).applyMatrix4(m);
        expect(pointInPoly([getSideWallU(cfg, w.x)!, w.y], side.outline)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it.each(PRESET_LIST.filter((q) => q.config.wingMount === 'high').map((p) => [p.type, p.config] as const))(
    '%s: the body top reaches the root rib upper surface along the whole chord',
    (_t, base) => {
      const cfg = clone(base);
      const r0 = buildStructuralParts(cfg).find((q) => q.id === 'rib_0')!;
      for (const [u, v] of r0.outline) {
        const w = new Vector3(u, v, 0).applyMatrix4(r0.instances[0]);
        const d = getFuseDimsAtX(cfg, w.x);
        expect(d.zc + d.h / 2).toBeGreaterThanOrEqual(w.y - 0.5);
      }
    }
  );
});

describe('part mesh cache', () => {
  const posOf = (g: BufferGeometry) => Array.from(g.getAttribute('position').array as Float32Array);
  it('reuses the flat geometry but applies the current matrices and bend', () => {
    const cfg = configFor(PRESET_LIST.find((p) => p.type === 'cessna172')!.config, 'builtup');
    const side = computeModel(cfg).parts.find((p) => p.id === 'fuse_side')!;
    const rib = computeModel(cfg).parts.find((p) => p.id === 'rib_1')!;
    // Earlier tests may have filled the LRU to its cap, where a new entry evicts one and the size stays
    clearPartGeometryCache();
    const first = [buildPartsGeometry([side]), buildPartsGeometry([rib])].map(posOf);
    const size = partGeometryCacheSize();
    // Same shape again: a cache hit, identical result
    expect([buildPartsGeometry([side]), buildPartsGeometry([rib])].map(posOf)).toEqual(first);
    expect(partGeometryCacheSize()).toBe(size);
    // Same shape, different placement: the cached flat shape is placed anew
    const shift = new Matrix4().makeTranslation(10, 0, 0);
    const movedRib = posOf(buildPartsGeometry([{ ...rib, instances: rib.instances.map((m) => m.clone().premultiply(shift)) }]));
    expect(movedRib[0]).toBeCloseTo(first[1][0] + 10, 3);
    const movedSide = posOf(buildPartsGeometry([{ ...side, warp: (p, k) => side.warp!(p, k).add(new Vector3(0, 5, 0)) }]));
    expect(movedSide[1]).toBeCloseTo(first[0][1] + 5, 3);
    // A changed outline is a new entry
    buildPartsGeometry([{ ...rib, thicknessMm: rib.thicknessMm + 1 }]);
    expect(partGeometryCacheSize()).toBe(size + 1);
  });

  it('cuts lightening holes in the nose bay of box-fuselage side walls', () => {
    for (const preset of [PLANE_PRESETS.flying_wing.config, PLANE_PRESETS.trainer_v2.config, PLANE_PRESETS.cessna172_v2.config]) {
      const cfg = configFor(preset, 'builtup');
      const parts = buildStructuralParts(cfg);
      const side = parts.find((p) => p.kind === 'fuse_side')!;
      const noseHoles = side.holes.filter((h) => h.layer === 'LIGHTENING_HOLES' && h.cx < cfg.noseLength + 25);
      expect(noseHoles.length, cfg.planeType).toBeGreaterThan(0);
    }
  });
});

describe('frame fuselage (chamfered Cessna tail)', () => {
  const cfg = PLANE_PRESETS.cessna172_chamfer.config;
  const f = getFuseFrame(cfg)!;
  const { parts, sticks } = computeModel(cfg);

  it('is active on the preset and drops the keels and tail longerons', () => {
    expect(f).not.toBeNull();
    expect(parts.some((p) => p.kind === 'fuse_keel' || p.id.startsWith('fuse_keel'))).toBe(false);
    expect(sticks.some((s) => s.kind === 'longeron')).toBe(false);
    expect(sticks.find((s) => s.id === 'frame_stringer')?.pieces.length).toBe(6);
  });

  it('notches every frame former for its six stringers, tabs only in the side-wall band', () => {
    const frameFormers = parts.filter((p) => /^former_\d+$/.test(p.id) && isFrameStation(cfg, p.instances[0].elements[12]));
    expect(frameFormers.length).toBeGreaterThanOrEqual(3);
    for (const p of frameFormers) {
      const x = p.instances[0].elements[12];
      const d = getFuseDimsAtX(cfg, x);
      const band = frameBandAt(cfg, x, f);
      // Each stringer's seat (just inside the skin line) is cut away
      for (const s of frameStringers(d.w, d.h, frameAtX(cfg, x, f))) {
        const seat: [number, number] = [s.u - s.nu * (f.stringerT / 2), s.v - s.nv * (f.stringerT / 2)];
        expect(pointInside(seat, p.outline)).toBe(false);
      }
      // Wider than the inner width (tabs into the walls) only inside the band
      const inner = getFuseInnerWidth(cfg, x) / 2 + 0.5;
      for (const [u, v] of p.outline) if (Math.abs(u) > inner && Math.abs(u) < d.w / 2 - 0.5) {
        const inCap = v > band.top - d.zc - 0.5 || v < band.bot - d.zc + 0.5;
        expect(inCap || (v > band.bot - d.zc && v < band.top - d.zc)).toBe(true);
      }
    }
  });

  it('fairs the top caps in behind the wing: square at F4, full at the cabin back former (no kink)', () => {
    const xT = getFrameTopStartX(cfg);
    const x0 = getFuseFrameStartX(cfg);
    expect(xT).toBeLessThan(x0 - 20);
    expect(frameRampAt(cfg, xT)).toBe(0);
    expect(frameRampAt(cfg, (xT + x0) / 2)).toBeCloseTo(0.5, 5);
    expect(frameRampAt(cfg, x0)).toBe(1);
    // At the top start the band reaches the box top (the wing sits there); at F6 it is the tail's band
    const d = getFuseDimsAtX(cfg, xT);
    expect(frameBandAt(cfg, xT, f).top).toBeGreaterThan(d.zc + d.h / 2 - 1);
    // F6 (the cabin's back former) is a full frame section: notched for all six stringers
    const f6 = parts.find((p) => /^former_\d+$/.test(p.id) && Math.abs(p.instances[0].elements[12] - x0) < 3)!;
    const d6 = getFuseDimsAtX(cfg, f6.instances[0].elements[12]);
    for (const s of frameStringers(d6.w, d6.h, f)) {
      const seat: [number, number] = [s.u - s.nu * (f.stringerT / 2), s.v - s.nv * (f.stringerT / 2)];
      expect(pointInside(seat, f6.outline)).toBe(false);
    }
  });

  it('rounds the bottom from the firewall: cabin formers notched for the bottom stringers, walls stop above', () => {
    const x0 = getFuseFrameStartX(cfg);
    const cabin = parts.filter((p) => /^former_\d+$/.test(p.id) && p.instances[0].elements[12] < x0 + 1);
    expect(cabin.length).toBeGreaterThanOrEqual(4);
    for (const p of cabin) {
      const x = p.instances[0].elements[12];
      const d = getFuseDimsAtX(cfg, x);
      const band = frameBandAt(cfg, x, f);
      expect(band.bot).toBeGreaterThan(d.zc - d.h / 2 + 5);
      const st = frameStringers(d.w, d.h, frameAtX(cfg, x, f));
      for (const s of st.slice(3)) {
        const seat: [number, number] = [s.u - s.nu * (f.stringerT / 2), s.v - s.nv * (f.stringerT / 2)];
        expect(pointInside(seat, p.outline)).toBe(false);
      }
    }
    const side = parts.find((p) => p.id === 'fuse_side')!;
    expect(Math.min(...side.outline.map(([, v]) => v))).toBeGreaterThan(Math.min(...cabin.map((p) => getFuseDimsAtX(cfg, p.instances[0].elements[12]).zc - getFuseDimsAtX(cfg, p.instances[0].elements[12]).h / 2)) + 5);
    // Bottom stringers start at the firewall, top ones at the first full former behind the cabin (the
    // cabin-end former F4 stops at the window sill)
    const str = sticks.find((s) => s.id === 'frame_stringer')!;
    const startX = (k: number) => Math.min(...str.pieces[k].flat().map((v) => v.x));
    expect(startX(3)).toBeLessThan(x0 - 200);
    const firstFull = getFormerStationsX(cfg).find((x) => x > getFrameTopStartX(cfg) + 1)!;
    expect(Math.abs(startX(0) - firstFull)).toBeLessThan(10);
    const f4 = parts.find((p) => /^former_\d+$/.test(p.id) && Math.abs(p.instances[0].elements[12] - getFrameTopStartX(cfg)) < 2)!;
    expect(f4.label).toContain('sampai sill jendela');
    // A small former at the rear glass's knee between F4 and F5 carries the sheet round the rear window:
    // from just between the walls up to the body's top line
    const gf = parts.find((p) => p.id === 'rear_glass_former')!;
    const gx = gf.instances[0].elements[12];
    expect(gx).toBeGreaterThan(getFrameTopStartX(cfg) + 10);
    expect(gx).toBeLessThan(firstFull - 10);
    const gd = getFuseDimsAtX(cfg, gx);
    const gvs = gf.outline.map(([, v]) => v);
    // ...recessed by the balsa sheet that wraps the top from it to F5 (butting against F5's front face)
    const gs = parts.find((p) => p.id === 'rear_glass_sheet')!;
    expect(Math.max(...gvs)).toBeCloseTo(gd.h / 2 - gs.thicknessMm, 0);
    const out = (u: number, v: number) => gs.warp!(new THREE.Vector3(u, v, gs.thicknessMm / 2), 0);
    const sv1 = Math.max(...gs.outline.map(([, v]) => v));
    expect(out(0, 0).x).toBeCloseTo(gx - getMaterial(cfg.materials.fuselage).thicknessMm / 2, 1);
    expect(out(0, sv1).x).toBeCloseTo(firstFull - getMaterial(cfg.materials.fuselage).thicknessMm / 2, 1);
    for (const v of [0, sv1 / 2, sv1]) {
      const o = out(0, v);
      const d = getFuseDimsAtX(cfg, o.x);
      expect(o.y).toBeCloseTo(d.zc + d.h / 2, 0);
    }
    expect(Math.min(...gvs) + gd.zc).toBeLessThan(getSideWallTopY(cfg, gx));
    // At the trailing-edge former the top corner strips are sanded flush with the square box corner
    for (const k of [1, 2]) {
      const end = str.pieces[k][0];
      const d = getFuseDimsAtX(cfg, end[0].x);
      for (const p of end) {
        expect(Math.abs(p.z)).toBeLessThanOrEqual(d.w / 2 + 0.01);
        expect(p.y).toBeLessThanOrEqual(d.zc + d.h / 2 + 0.01);
      }
    }
  });

  it('lays a wall-to-wall cabin floor F2 → F4 at the walls\' bottom edge, seated in F2 and F4', () => {
    const fl = getCabinFloorPlan(cfg)!;
    expect(fl).not.toBeNull();
    const sh = getBatteryShelfPlan(cfg)!;
    expect(sh.floor).not.toBeNull();
    expect(sh.x0).toBeCloseTo(fl.xF2 + fl.tF / 2, 3);
    expect(sh.x1).toBeCloseTo(fl.xF4 - fl.tF / 2, 3);
    // Underside level with the walls' bottom edge (its highest point in the span)
    expect(sh.yTop - sh.t).toBeCloseTo(fl.seatY, 3);
    expect(Math.abs(fl.seatY - getSideWallBotY(cfg, fl.xF4))).toBeLessThan(3);
    const floor = parts.find((p) => p.id === 'battery_tray')!;
    const vs = floor.outline.map((q) => Math.abs(q[1]));
    // Wall to wall
    expect(Math.max(...vs) * 2).toBeCloseTo(getFuseInnerWidth(cfg, (sh.x0 + sh.x1) / 2) - 0.6, 0);
    // End tabs reach into F2 and F4; the openings there stop at the floor's underside
    const us = floor.outline.map((q) => q[0]);
    expect(Math.min(...us)).toBeLessThan(-fl.tF + 0.5);
    expect(Math.max(...us)).toBeGreaterThan(sh.L + fl.tF - 0.5);
    for (const x of [fl.xF2, fl.xF4]) {
      const fp = parts.find((p) => /^former_\d+$/.test(p.id) && Math.abs(p.instances[0].elements[12] - x) < 2)!;
      const zc = fp.instances[0].elements[13];
      const sv = fl.seatY - zc;
      // Openings either lie above the seat or wholly below it (none crosses it)
      for (const h of fp.holes.filter((q) => q.layer === 'LIGHTENING_HOLES')) {
        const vs = h.points ? h.points.map((q) => q[1]) : [h.cy - h.h / 2, h.cy + h.h / 2];
        expect(Math.min(...vs) >= sv - 0.01 || Math.max(...vs) <= sv + 0.01).toBe(true);
      }
      expect(fp.holes.some((h) => h.points && Math.abs(Math.min(...h.points.map((q) => q[1])) - sv) < 0.05)).toBe(true);
    }
    // Formers between stand in edge notches
    expect(fl.mids.length).toBeGreaterThanOrEqual(1);
    for (const xm of fl.mids) expect(pointInside([xm - sh.x0, getFuseInnerWidth(cfg, xm) / 2 - 3], floor.outline)).toBe(false);
    // Main-gear former: a 3-ply tripler under the floor, its tabs in the floor's slots; no gear plate
    const gear = getGearFormerPlan(cfg)!;
    expect(gear).not.toBeNull();
    const gp = parts.find((p) => p.id === 'gear_former')!;
    expect(gp.instances.length).toBe(3);
    expect(parts.some((p) => p.id === 'hp_gear_plate')).toBe(false);
    const zc = gp.instances[0].elements[13];
    expect(Math.max(...gp.outline.map((q) => q[1])) + zc).toBeCloseTo(sh.yTop, 3);
    const slots = floor.holes.filter((h) => h.layer === 'GEAR_SLOT');
    expect(slots.length).toBe(2);
    for (const h of slots) {
      expect(h.cx).toBeCloseTo(gear.x - sh.x0, 3);
      expect(h.w).toBeGreaterThan(gear.t);
    }
  });

  it('runs the band wall straight to the tail box, X-braced, the middle bay VA when chosen', () => {
    const box = getFrameTailBox(cfg)!;
    // No flare ahead of the box: the band keeps the full corner caps up to the box front
    const d = getFuseDimsAtX(cfg, box.x0 - 0.01);
    const full = frameCornerSizes(d.w, d.h, f);
    expect(getSideWallTopY(cfg, box.x0 - 0.01)).toBeCloseTo(d.zc + d.h / 2 - full.cT, 3);
    // The box front former is a plain box keyed into the band
    const fwd = parts.find((p) => p.label.endsWith(`@ X=${Math.round(box.x0)}`))!;
    expect(fwd.outline.length).toBeGreaterThan(4); // with side tabs
    const wallSlots = (ps: typeof parts) => ps.find((p) => p.id === 'fuse_side')!.holes;
    const lighten = wallSlots(parts).filter((h) => h.layer === 'LIGHTENING_HOLES' && h.cx > getFuseFrameStartX(cfg));
    // X braces: four openings in every bay behind the cabin (none dropped beside the former slots)
    const bays = getFormerStationsX(cfg).filter((x) => x >= getFuseFrameStartX(cfg) - 1 && x <= box.x0 + 1).length - 1;
    expect(lighten.length).toBeGreaterThanOrEqual(4 * bays);
    // The short ply box wall is lightened too (under the stab slot)
    expect(parts.find((p) => p.id === 'fuse_side_tailbox')!.holes.some((h) => h.layer === 'LIGHTENING_HOLES')).toBe(true);
    const va = computeModel({ ...cfg, lighteningMotif: 'va' }).parts;
    const vaHoles = wallSlots(va).filter((h) => h.layer === 'LIGHTENING_HOLES' && h.cx > getFuseFrameStartX(cfg));
    // The middle bay swaps its X for the VA motif (same count possible, other openings)
    const at = (hs: typeof lighten) => hs.map((h) => h.cx.toFixed(1)).join(' ');
    expect(at(vaHoles)).not.toBe(at(lighten));
    for (const p of va.filter((q) => q.kind === 'fuse_side')) for (const h of p.holes) expect(holeInside(h, p.outline), `${p.id} ${h.layer}`).toBe(true);
  });

  it('keeps the tail module (formers, box walls, plates) independent of the former count', () => {
    const mod = getTailModuleStations(cfg)!;
    expect(mod.length).toBe(2);
    const stab = getTailMountPlan(cfg)!.stab;
    expect(mod[0]).toBeLessThan(stab.x0); // the whole stab sits in the box
    expect(mod[0]).toBeGreaterThan(stab.x0 - 40);
    const sig = (c: PlaneConfig) => {
      const ps = computeModel(c).parts;
      const formers = ps.filter((p) => /^former_\d+$/.test(p.id)).sort((a, b) => +a.id.slice(7) - +b.id.slice(7));
      return [...['fuse_side_tailbox', 'fuse_side_r_tailbox', 'tail_box_top', 'tail_box_bot'].map((id) => ps.find((p) => p.id === id)!), ...formers.slice(-mod.length)]
        .map((p) => JSON.stringify([p.outline, p.holes]));
    };
    const ref = sig(cfg);
    for (const n of [6, 8, 11, 14]) {
      const c = { ...cfg, formerCount: n };
      const xs = getFormerStationsX(c);
      for (const x of mod) expect(xs.some((s) => Math.abs(s - x) < 1e-6), `n=${n} x=${x}`).toBe(true);
      expect(xs.filter((x) => x > mod[0] + 1).length).toBe(mod.length - 1);
      // bay ahead of the box stays braced
      const i = xs.findIndex((x) => Math.abs(x - mod[0]) < 1e-6);
      expect(mod[0] - xs[i - 1]).toBeLessThanOrEqual(150.01);
      expect(sig(c), `n=${n}`).toEqual(ref);
    }
  });

  it('builds the tail as a 3 mm ply box: own walls dovetailed on its front former, plates, stab through the walls', () => {
    const box = getFrameTailBox(cfg)!;
    expect(box).toBeTruthy();
    for (const id of ['fuse_side_tailbox', 'fuse_side_r_tailbox', 'tail_box_top', 'tail_box_bot']) {
      const p = parts.find((q) => q.id === id)!;
      expect(p, id).toBeTruthy();
      expect(p.material).toBe('plywood_3mm');
      for (const h of p.holes) expect(holeInside(h, p.outline), `${id} ${h.layer}`).toBe(true);
    }
    // The main wall ends at F8; the box wall carries the stab slot and runs to the tail post
    const main = parts.find((p) => p.id === 'fuse_side')!;
    const boxWall = parts.find((p) => p.id === 'fuse_side_tailbox')!;
    const uMax = (p: typeof main) => Math.max(...p.outline.map(([u]) => u));
    const uMin = (p: typeof main) => Math.min(...p.outline.map(([u]) => u));
    expect(uMax(main)).toBeLessThan(uMin(boxWall) + 20); // dovetail teeth overlap only
    expect(boxWall.holes.some((h) => h.layer === 'STAB_SLOT')).toBe(true);
    const tm = getTailMountPlan(cfg)!;
    expect(parts.find((p) => p.id === 'tail_box_top')!.holes.filter((h) => h.layer === 'FIN_TAB_SLOT').length).toBe(tm.finTabs.length);
    // Stringers end on the box front; formers behind it are plain boxes; box walls stand under the plates
    const str = sticks.find((s) => s.id === 'frame_stringer')!;
    for (const pc of str.pieces) expect(Math.max(...pc.flat().map((v) => v.x))).toBeLessThan(box.x0 + 3);
    const xIn = box.x0 + 30;
    const d = getFuseDimsAtX(cfg, xIn);
    expect(getSideWallTopY(cfg, xIn)).toBeCloseTo(d.zc + d.h / 2 - box.t, 1);
    expect(computeModel({ ...cfg, fuseFrame: { ...f, tailBox: false } }).parts.some((p) => p.id.startsWith('tail_box'))).toBe(false);
  });

  it.each(['2piece', '3piece'] as const)('splits the band wall into puzzle pieces (%s)', (mode) => {
    const split = computeModel({ ...cfg, fuseSideSplit: { enabled: true, mode } }).parts.filter((p) => /^fuse_side_(fwd|mid|nose|aft)$/.test(p.id));
    expect(split.length).toBe(mode === '2piece' ? 2 : 3);
    for (const p of split) {
      for (const h of p.holes ?? []) expect(holeInside(h, p.outline)).toBe(true);
      const us = p.outline.map(([u]) => u);
      // Each piece about half / a third of the body (scale-proportioned: 1084 mm long)
      expect(Math.max(...us) - Math.min(...us)).toBeLessThan(cfg.fuseLength * (mode === '2piece' ? 0.53 : 0.42));
    }
  });


});

describe('Cessna windshield (mika)', () => {
  it.each(['cessna172_v2', 'cessna172_chamfer', 'cessna172_chamfer_deck'] as const)('%s: an exact developed pattern bent onto the cabin', (type) => {
    const cfg = applyBuildStyle(structuredClone(PLANE_PRESETS[type].config), 'builtup');
    const shape = getWindshieldShape(cfg)!;
    expect(shape).not.toBeNull();
    const dev = developWindshield(shape);
    // Unfolding keeps every edge length (the flat pattern is the sheet itself)
    for (const [a, b, c] of dev.tris)
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const d2 = Math.hypot(dev.flat[p][0] - dev.flat[q][0], dev.flat[p][1] - dev.flat[q][1]);
        expect(Math.abs(d2 - dev.pts[p].distanceTo(dev.pts[q]))).toBeLessThan(1e-6);
      }
    // Base on the crown at F2, top under the wing at F3, side edge at the window post
    const st = getCessnaStations(cfg);
    expect(shape.base[0].y).toBeCloseTo(st.cowlTop, 3);
    expect(shape.base[0].x).toBeGreaterThan(st.cowlEnd);
    expect(shape.top[0].x).toBeGreaterThan(st.wingStart);
    expect(shape.top[shape.top.length - 1].x).toBeCloseTo(getCessnaV2WindowXs(cfg).post, 3);
    const part = computeModel(cfg).parts.find((p) => p.id === 'windshield')!;
    expect(part.material).toBe('pet_0_5mm');
    // The warp puts the developed points back on the sheet (both halves)
    for (const k of [0, shape.nFront - 1, dev.flat.length - 1]) {
      const [u, v] = dev.flat[k];
      expect(part.warp!(new Vector3(u, v, 0), 0).distanceTo(dev.pts[k])).toBeLessThan(1e-6);
      const m = part.warp!(new Vector3(-u, v, 0), 0);
      expect(m.distanceTo(dev.pts[k].clone().setZ(-dev.pts[k].z))).toBeLessThan(1e-6);
    }
  });

  it('only on the Cessna kit copies', () => {
    for (const type of ['piper_j3', 'trainer_v2'] as const) {
      const cfg = applyBuildStyle(structuredClone(PLANE_PRESETS[type].config), 'builtup');
      expect(getWindshieldShape(cfg)).toBeNull();
    }
  });
});
