import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getMotorSize } from '../hardware/componentSizes';
import { getWingRootU, getWingStation3D, getWingSurfaceZones, wingRibUs } from '../geometry/stations';
import { getWingStock } from './builtupStock';
import { offsetPolygonRobust, roundCorners, subtractPolygon } from './clipper';
import { NEG, X, Y, Z, frame, ribMatrix } from './frames';
import { motorMountHoles } from './fuselage';
import { resolvePartSpec } from './overrides';
import { cleanLoop, holeInside, polyHole, splitAtLE, vAt } from './polygon';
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

  // Each plate runs from the firewall back to just behind the main spar. Its top and bottom edges run
  // level from the firewall to behind the LE stock, then curve smoothly down onto the wing's surface
  // (cubic, tangent to the airfoil where the plate ends), so the nacelle fairs into the wing.
  const mainSpar = spars.find((s) => s.id === 'main') ?? [...spars].sort((a, b) => a.posPercent - b.posPercent)[0];
  // Plate edges in world (x, y), for the covers
  const edges: { top: Vec2[]; bot: Vec2[] }[] = [];
  n.plateZs.forEach((z, k) => {
    const u = z / halfSpan;
    const st = getWingStation3D(cfg, u, 1, null, false);
    const c = st.chord;
    const M = ribMatrix(st);
    const toLocal = M.clone().invert();
    const L = (X: number, Y: number): Vec2 => {
      const q = new THREE.Vector3(X, Y, st.z).applyMatrix4(toLocal);
      return [q.x, q.y];
    };
    const W = ([pu, pv]: Vec2): Vec2 => {
      const q = new THREE.Vector3(pu, pv, 0).applyMatrix4(M);
      return [q.x, q.y];
    };
    const { upper, lower } = splitAtLE(cleanLoop(foil.loop.map(([fx, fy]) => [fx * c, fy * c] as Vec2)));
    const zone = zones.find((zz) => u > zz.u0 && u < zz.u1);
    const uMax = Math.min(c - (stock?.teWidthMm ?? 0) - 6, zone ? c * (1 - zone.chordPct / 100) - 6 : c);
    const uSpar = mainSpar ? (mainSpar.posPercent / 100) * c + mainSpar.sizeMm / 2 : 0.3 * c;
    const uBack = Math.min(uMax, uSpar + 10);
    const x1 = (stock?.leMm ?? 0) + 6;
    const fLo = L(Xf, Yc - H / 2);
    const fHi = L(Xf, Yc + H / 2);
    const bLo = L(st.xLE + x1, Yc - H / 2);
    const bHi = L(st.xLE + x1, Yc + H / 2);
    const slopeAt = (line: Vec2[], q: number) => (vAt(line, q + 0.5) - vAt(line, q - 0.5)) / 1;
    const hermite = (p0: Vec2, m0: number, p1: Vec2, m1: number) => (q: number) => {
      const dx = p1[0] - p0[0];
      const t = Math.min(1, Math.max(0, (q - p0[0]) / dx));
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * p0[1] + (t3 - 2 * t2 + t) * dx * m0 + (-2 * t3 + 3 * t2) * p1[1] + (t3 - t2) * dx * m1;
    };
    const hTop = hermite(bHi, (bHi[1] - fHi[1]) / (bHi[0] - fHi[0]), [uBack, vAt(upper, uBack)], slopeAt(upper, uBack));
    const hBot = hermite(bLo, (bLo[1] - fLo[1]) / (bLo[0] - fLo[0]), [uBack, vAt(lower, uBack)], slopeAt(lower, uBack));
    const N = 24;
    const us = Array.from({ length: N + 1 }, (_, j) => bHi[0] + ((uBack - bHi[0]) * j) / N);
    const topPts = us.map((q): Vec2 => [q, Math.max(hTop(q), vAt(upper, q))]);
    const botPts = us.map((q): Vec2 => [q, Math.min(hBot(q), vAt(lower, q))]);
    let loop = cleanLoop([fHi, ...topPts, ...botPts.slice().reverse(), fLo]);
    edges.push({ top: [fHi, ...topPts].map(W), bot: [fLo, ...botPts].map(W) });
    const holes: PartHole[] = [];
    for (const sp of spars) {
      const uc = (sp.posPercent / 100) * c;
      if (uc + sp.sizeMm / 2 > uBack) continue;
      const h = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const mnt = sp.mount ?? 'through';
      if (mnt === 'through') {
        const info = getAirfoilMidAndHeightAt(foil, sp.posPercent / 100);
        const hole: PartHole = { shape: sp.shape, cx: uc, cy: info.midZ * c, w: sp.sizeMm, h, layer: 'SPAR_HOLES' };
        if (holeInside(hole, loop)) holes.push(hole);
      } else {
        // Spar cap: notch down from the plate edge to the cap's inner face
        const a = uc - sp.sizeMm / 2 - SLOT_CLEARANCE_MM / 2;
        const b = uc + sp.sizeMm / 2 + SLOT_CLEARANCE_MM / 2;
        const cut: Vec2[] =
          mnt === 'top'
            ? [[a, vAt(upper, uc) - h], [b, vAt(upper, uc) - h], [b, 1e3], [a, 1e3]]
            : [[a, -1e3], [b, -1e3], [b, vAt(lower, uc) + h], [a, vAt(lower, uc) + h]];
        const r = subtractPolygon(loop, cut);
        if (r.outline.length >= 3) loop = r.outline;
      }
    }
    // The LE stock runs on through both plates
    if (stock) {
      // Hole = the finished LE (strip sanded to the airfoil nose, as in sticks.ts) plus clearance
      const NOSE_N = 12;
      const nu = Array.from({ length: NOSE_N + 1 }, (_, k) => stock.leMm * (1 - Math.cos((Math.PI / 2) * (k / NOSE_N))));
      const nose: Vec2[] = [
        ...nu.slice().reverse().map((q): Vec2 => [q, vAt(upper, q)]),
        ...nu.slice(1).map((q): Vec2 => [q, vAt(lower, q)]),
      ];
      const hole = offsetPolygonRobust(nose, SLOT_CLEARANCE_MM / 2);
      if (hole.length >= 3) holes.push(polyHole(hole, 'LE_STOCK'));
    }
    // Firewall tab slots, open at the front edge
    for (const sg of [-1, 1]) {
      const Ym = Yc + (sg * H) / 4;
      const h2 = tabLen / 2 + SLOT_CLEARANCE_MM / 2;
      const r = subtractPolygon(loop, [
        L(Xf - 1, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym + h2),
        L(Xf - 1, Ym + h2),
      ]);
      if (r.outline.length >= 3) loop = r.outline;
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

  out.push(...buildNacelleCovers(cfg, n, Xf, edges, Math.min(...n.plateZs.map((z) => getWingStation3D(cfg, z / halfSpan, 1, null, false).xLE))));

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

/** Linear interpolation of y over x along a polyline sorted by x. */
function yAtX(line: Vec2[], x: number): number {
  const k = Math.min(line.length - 1, Math.max(1, line.findIndex(([px]) => px >= x)));
  const [x0, y0] = line[k - 1];
  const [x1, y1] = line[k];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
}

/**
 * Top and bottom covers of the nacelle box: balsa sheet laid over the side plates' edges, bent along
 * them from the firewall back to where the plates end on the wing. Each has a lightening window over the
 * bay between the firewall and the LE: the room for the ESC (the bottom window is narrower, leaving
 * ledges for the ESC to sit and be strapped on).
 */
function buildNacelleCovers(
  cfg: PlaneConfig,
  n: NonNullable<ReturnType<typeof getTwinNacelle>>,
  Xf: number,
  edges: { top: Vec2[]; bot: Vec2[] }[],
  xLE: number
): StructuralPart[] {
  if (edges.length !== 2) return [];
  const half = n.gap / 2 + n.tS / 2; // plate centre planes from the nacelle centre
  const Wh = n.gap / 2 + n.tS; // cover half width: over both plate edges
  const out: StructuralPart[] = [];
  for (const which of ['top', 'bot'] as const) {
    const id = `nacelle_${which}`;
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, cfg.materials.fuselage, 2);
    const [eIn, eOut] = edges.map((e) => e[which]);
    const xEnd = Math.min(eIn[eIn.length - 1][0], eOut[eOut.length - 1][0]) - 0.5;
    const yAt = (x: number, tz: number) => yAtX(eIn, x) * (1 - tz) + yAtX(eOut, x) * tz;
    const N = Math.max(8, Math.ceil((xEnd - Xf) / 3));
    const xs = Array.from({ length: N + 1 }, (_, i) => Xf + ((xEnd - Xf) * i) / N);
    const ys = xs.map((x) => yAt(x, 0.5));
    const us = [0];
    for (let i = 1; i <= N; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(N, Math.max(1, from.findIndex((f) => f >= q)));
      const s = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + s * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const uLen = us[N];
    const outline: Vec2[] = [
      [0, -Wh],
      [uLen, -Wh],
      [uLen, Wh],
      [0, Wh],
    ];
    // ESC bay window between the firewall and the LE
    const holes: PartHole[] = [];
    const a = uAt(Xf + n.tFw + 6);
    const b = uAt(Math.min(xEnd, xLE) - 6);
    const vw = n.gap / 2 - (which === 'top' ? 4 : 7);
    if (b - a >= 12 && vw >= 5) holes.push(polyHole(roundCorners([[a, -vw], [b, -vw], [b, vw], [a, vw]], Math.min(4, vw / 2)), 'LIGHTENING_HOLES'));
    const sgn = which === 'top' ? 1 : -1;
    out.push({
      id,
      label: `Nacelle Motor: Tutup ${which === 'top' ? 'Atas' : 'Bawah'} (ruang ESC)`,
      kind: 'hardpoint',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real, bent placement is `warp`
      instances: [1, -1].map((side) => frame(X, which === 'top' ? NEG(Z) : Z, which === 'top' ? Y : NEG(Y), new THREE.Vector3(Xf, ys[0], side * n.zc))),
      warp: (p, inst) => {
        // u along the plates' edge, v across (top: −z, bottom: +z on the right wing), w outward
        const x = xAt(p.x);
        const dz = which === 'top' ? -p.y : p.y;
        const tz = Math.min(1, Math.max(0, (dz + half) / (2 * half)));
        // Left wing: the same sheet moved across (it is symmetric in v), so it keeps its handedness
        const tzL = inst === 0 ? tz : 1 - tz;
        const e = 0.5;
        const slope = (yAt(x + e, tzL) - yAt(x - e, tzL)) / (2 * e);
        const len = Math.hypot(1, slope);
        const off = t / 2 + p.z;
        const zRight = n.zc + dz;
        const z = inst === 0 ? zRight : -n.zc + dz;
        const y = yAt(x, tzL) + (1 / len) * sgn * off;
        return new THREE.Vector3(x + (-slope / len) * sgn * off, y, z);
      },
    });
  }
  return out;
}
