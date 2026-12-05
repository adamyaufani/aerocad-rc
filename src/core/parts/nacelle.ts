import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getMotorSize } from '../hardware/componentSizes';
import { getWingRootU, getWingStation3D, getWingSurfaceZones, wingRibUs } from '../geometry/stations';
import { clipU, getWingStock } from './builtupStock';
import { roundCorners, subtractPolygon, unionPolygons } from './clipper';
import { NEG, X, Y, Z, frame, ribMatrix } from './frames';
import { motorMountHoles } from './fuselage';
import { cleanLoop, holeInside, notchSurface, polyHole, splitAtLE, vAt } from './polygon';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/** Prop tip clearance from the body side (mm). */
const PROP_BODY_CLEAR_MM = 12;

/**
 * Twin wing motors (built-up): where each nacelle sits and how big its ply box is. The box is two ply
 * side plates (rib-like: the airfoil from the LE back past the rearmost spar, plus a beam running forward
 * to the firewall) and a ply firewall carrying the motor's bolt pattern. Its width and height follow the
 * motor's size class (from the motor weight), so a bigger airframe with a bigger motor gets a bigger box.
 *
 * Position: the nacelle centre is `twinBodyGapMm` out from the body side (default from twinSpanRatio),
 * never so close that the prop tip reaches the body; the firewall's front face is `twinLeadMm` ahead of
 * the LE. Both plates are nudged spanwise clear of the regular ribs. z values are for the right wing.
 */
export function getTwinNacelle(cfg: PlaneConfig) {
  if (cfg.propulsion.mode !== 'twin_wing') return null;
  const halfSpan = cfg.wingspan / 2;
  const motor = getMotorSize(cfg.propulsion.motorWeightG);
  const zRoot = getWingRootU(cfg) * halfSpan;
  const propR = cfg.propulsion.propDiaMm / 2;
  const tS = getMaterial(cfg.materials.firewall).thicknessMm;
  const tFw = tS;
  const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
  const mm = motor.mount;
  // Inner width between the plates: the firewall must carry the bolt pattern (holes on the diagonals)
  const gap = Math.round(Math.max(0.71 * Math.max(mm.spacingA, mm.spacingB) + mm.holeMm + 10, motor.diaMm * 0.85));
  const minGapBody = propR + PROP_BODY_CLEAR_MM;
  const bodyGap = Math.max(minGapBody, cfg.propulsion.twinBodyGapMm ?? cfg.propulsion.twinSpanRatio * halfSpan - zRoot);
  let zc = Math.min(zRoot + bodyGap, halfSpan * 0.85);
  // Nudge spanwise so neither plate lands on a rib
  const ribZs = wingRibUs(cfg).map((u) => u * halfSpan);
  const half = gap / 2 + tS / 2;
  const clearOf = (c: number) => [c - half, c + half].every((zp) => ribZs.every((zr) => Math.abs(zp - zr) >= tRib / 2 + tS / 2 + 1.5));
  for (let d = 0; d <= 80; d++) {
    const c = [zc + d, zc - d].find((q) => q - zRoot >= minGapBody && clearOf(q));
    if (c !== undefined) {
      zc = c;
      break;
    }
  }
  const lead = Math.max(motor.lengthMm * 0.5 + 10, cfg.propulsion.twinLeadMm ?? Math.round(cfg.rootChord * 0.25));
  return { zc, plateZs: [zc - half, zc + half], gap, tS, tFw, lead, motor, bodyGap: zc - zRoot };
}

/** World position of the firewall's front face centre (the motor's mount face) on the right wing. */
export function getTwinMotorMount(cfg: PlaneConfig): { x: number; y: number; z: number } | null {
  const n = getTwinNacelle(cfg);
  if (!n) return null;
  const st = getWingStation3D(cfg, n.zc / (cfg.wingspan / 2), 1, null, false);
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  // Thrust line at the nacelle centre's chord line near the nose; straight ahead in world X
  const yc = getAirfoilMidAndHeightAt(foil, 0.1).midZ * st.chord;
  const p = new THREE.Vector3(0, yc, 0).applyMatrix4(ribMatrix(st));
  return { x: st.xLE - n.lead, y: p.y, z: st.z };
}

export function buildNacelleParts(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>): StructuralPart[] {
  if (getBuildStyle(cfg) !== 'builtup') return [];
  const n = getTwinNacelle(cfg);
  if (!n) return [];
  const halfSpan = cfg.wingspan / 2;
  const stock = getWingStock(cfg);
  const spars = cfg.spars.filter((s) => s.enabled);
  const zones = getWingSurfaceZones(cfg);
  const material = cfg.materials.firewall;
  // Box height: the motor, and room round the LE stock passing through the plates
  const H = Math.round(Math.max(n.gap, n.motor.diaMm * 0.85, (stock?.leHeightMm ?? 0) + 12));
  const tabLen = Math.max(6, Math.round(H / 4));
  // The box is laid out in world space (firewall square to the flight direction, beams level), whatever
  // the sweep, taper, dihedral or washout at each plate; each plate maps it into its own rib frame
  const mount = getTwinMotorMount(cfg)!;
  const Xf = mount.x;
  const Yc = mount.y;
  const out: StructuralPart[] = [];

  n.plateZs.forEach((z, k) => {
    const u = z / halfSpan;
    const st = getWingStation3D(cfg, u, 1, null, false);
    const c = st.chord;
    let loop = cleanLoop(foil.loop.map(([fx, fy]) => [fx * c, fy * c] as Vec2));
    // Back past the rearmost spar, ahead of the TE stock and any control surface
    const zone = zones.find((zz) => u > zz.u0 && u < zz.u1);
    const lastSpar = Math.max(0.3 * c, ...spars.map((s) => (s.posPercent / 100) * c + s.sizeMm / 2));
    const uMax = Math.min(c - (stock?.teWidthMm ?? 0) - 6, zone ? c * (1 - zone.chordPct / 100) - 6 : c);
    const uBack = Math.min(uMax, lastSpar + 12);
    loop = cleanLoop(clipU(loop, -1, uBack));
    const holes: PartHole[] = [];
    for (const sp of spars) {
      const uc = (sp.posPercent / 100) * c;
      if (uc + sp.sizeMm / 2 > uBack) continue;
      const h = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const mount = sp.mount ?? 'through';
      if (mount === 'through') {
        const info = getAirfoilMidAndHeightAt(foil, sp.posPercent / 100);
        const hole: PartHole = { shape: sp.shape, cx: uc, cy: info.midZ * c, w: sp.sizeMm, h, layer: 'SPAR_HOLES' };
        if (holeInside(hole, loop)) holes.push(hole);
      } else loop = notchSurface(loop, uc - sp.sizeMm / 2, uc + sp.sizeMm / 2, h, mount === 'top' ? 'upper' : 'lower');
    }
    // Beam forward to the firewall, blending into the airfoil behind the LE stock
    const toLocal = ribMatrix(st).invert();
    const L = (X: number, Y: number): Vec2 => {
      const q = new THREE.Vector3(X, Y, st.z).applyMatrix4(toLocal);
      return [q.x, q.y];
    };
    const { upper, lower } = splitAtLE(loop);
    const x1 = (stock?.leMm ?? 0) + 6;
    const uT = Math.min(uBack - 8, x1 + H * 0.8);
    const fLo = L(Xf, Yc - H / 2);
    const fHi = L(Xf, Yc + H / 2);
    const bLo = L(st.xLE + x1, Yc - H / 2);
    const bHi = L(st.xLE + x1, Yc + H / 2);
    const beam: Vec2[] = [fLo, bLo, [uT, Math.min(bLo[1], vAt(lower, uT))], [uT, Math.max(bHi[1], vAt(upper, uT))], bHi, fHi];
    loop = unionPolygons(loop, [beam]);
    // The LE stock runs on through both plates
    if (stock) {
      const vs = getAirfoilMidAndHeightAt(foil, stock.leMm / 2 / c).midZ * c;
      const cl = SLOT_CLEARANCE_MM;
      holes.push({ shape: 'square', cx: stock.leMm / 2, cy: vs, w: stock.leMm + cl, h: stock.leHeightMm + cl, layer: 'LE_STOCK' });
    }
    // Firewall tab slots, open at the front edge
    for (const s of [-1, 1]) {
      const Ym = Yc + (s * H) / 4;
      const h2 = tabLen / 2 + SLOT_CLEARANCE_MM / 2;
      const r = subtractPolygon(loop, [
        L(Xf - 1, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym + h2),
        L(Xf - 1, Ym + h2),
      ]);
      if (r.outline.length >= 3) loop = r.outline;
    }
    // Lightening, kept modest: the beam (firewall to LE) and the panel from the LE back to the main spar
    // stay solid, as they carry the thrust and the motor torque into the spar. Only between the spars is
    // one small window (half the local depth, 60% of the gap).
    const web = 6;
    const sparSpans = spars
      .map((sp) => {
        const uc = (sp.posPercent / 100) * c;
        return [uc - sp.sizeMm / 2, uc + sp.sizeMm / 2] as [number, number];
      })
      .filter(([, b]) => b <= uBack)
      .sort((x, y) => x[0] - y[0]);
    for (let j = 0; j + 1 < sparSpans.length; j++) {
      const gapA = sparSpans[j][1] + web;
      const gapB = sparSpans[j + 1][0] - web;
      const len = Math.min(gapB - gapA, (sparSpans[j + 1][0] - sparSpans[j][1]) * 0.6);
      if (len < 10) continue;
      const um = (gapA + gapB) / 2;
      const [a, b] = [um - len / 2, um + len / 2];
      const depth = Math.min(...[a, um, b].map((q) => vAt(upper, q) - vAt(lower, q)));
      const mid = (vAt(upper, um) + vAt(lower, um)) / 2;
      const hh = Math.min(depth * 0.5, depth - 2 * web);
      if (hh < 6) continue;
      const win = roundCorners([[a, mid - hh / 2], [b, mid - hh / 2], [b, mid + hh / 2], [a, mid + hh / 2]], Math.min(3, hh / 3));
      const h = polyHole(win, 'LIGHTENING_HOLES');
      if (holeInside(h, loop) && holes.every((o) => Math.abs(o.cx - h.cx) > (o.w + h.w) / 2 + 4 || Math.abs(o.cy - h.cy) > (o.h + h.h) / 2 + 4)) holes.push(h);
    }
    out.push({
      id: `nacelle_side_${k === 0 ? 'in' : 'out'}`,
      label: `Nacelle Motor: Plat ${k === 0 ? 'Dalam' : 'Luar'} (ply)`,
      kind: 'hardpoint',
      material,
      thicknessMm: n.tS,
      outline: loop,
      holes,
      instances: ([1, -1] as const).map((side) => ribMatrix(getWingStation3D(cfg, u, side, null, false))),
    });
  });

  // Firewall between the plates, tabs through their slots
  const g = n.gap / 2;
  const reach = g + n.tS + 0.5;
  const fw: Vec2[] = [
    [-g, -H / 2],
    [g, -H / 2],
    [g, -H / 4 - tabLen / 2],
    [reach, -H / 4 - tabLen / 2],
    [reach, -H / 4 + tabLen / 2],
    [g, -H / 4 + tabLen / 2],
    [g, H / 4 - tabLen / 2],
    [reach, H / 4 - tabLen / 2],
    [reach, H / 4 + tabLen / 2],
    [g, H / 4 + tabLen / 2],
    [g, H / 2],
    [-g, H / 2],
    [-g, H / 4 + tabLen / 2],
    [-reach, H / 4 + tabLen / 2],
    [-reach, H / 4 - tabLen / 2],
    [-g, H / 4 - tabLen / 2],
    [-g, -H / 4 + tabLen / 2],
    [-reach, -H / 4 + tabLen / 2],
    [-reach, -H / 4 - tabLen / 2],
    [-g, -H / 4 - tabLen / 2],
  ];
  out.push({
    id: 'nacelle_firewall',
    label: 'Nacelle Motor: Firewall (ply)',
    kind: 'hardpoint',
    material,
    thicknessMm: n.tFw,
    outline: fw,
    holes: motorMountHoles(cfg),
    // u across the span, v up, w forward; centred half its thickness behind the mount face
    instances: ([1, -1] as const).map((side) => frame(Z, Y, NEG(X), new THREE.Vector3(Xf + n.tFw / 2, Yc, side * mount.z))),
  });
  return out;
}
