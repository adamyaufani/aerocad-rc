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
import { cleanLoop, polyHole, splitAtLE, vAt } from './polygon';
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

/** Screw size for the nacelle: M2.5 self-tapping into the ply mount plates. */
const SCREW_CLEAR_MM = 2.8;
const SCREW_PILOT_MM = 2;

/**
 * Where the removable nacelle is screwed to the wing (right wing; the left is its mirror): a 1.5 mm ply
 * plate let into the top of the ribs, and one into the bottom, between the main spar and the spar behind
 * it: as wide as the nacelle when a rib runs under it, otherwise from the rib inboard of the nacelle to
 * the rib outboard of it (z0…z1). `a(c)`/`b(c)` = the plates'
 * front/back edge along the chord of a rib of chord c. Null when the nacelle is not bracketed by ribs.
 */
export function getNacelleWingMount(cfg: PlaneConfig) {
  if (getBuildStyle(cfg) !== 'builtup') return null;
  const n = getTwinNacelle(cfg);
  if (!n) return null;
  const halfSpan = cfg.wingspan / 2;
  const spars = cfg.spars.filter((s) => s.enabled).sort((p, q) => p.posPercent - q.posPercent);
  const front = spars.find((s) => s.id === 'main') ?? spars[0];
  if (!front) return null;
  const rear = spars.find((s) => s.posPercent > front.posPercent);
  const ribZs = wingRibUs(cfg).map((u) => u * halfSpan);
  const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
  const wh = n.gap / 2 + n.tS + 6;
  // As wide as the nacelle (+6 mm) when a rib runs under it to carry the plate; otherwise rib to rib
  let z0 = n.zc - wh;
  let z1 = n.zc + wh;
  if (!ribZs.some((z) => z - tRib / 2 >= z0 && z + tRib / 2 <= z1)) {
    const zL = [...ribZs].reverse().find((z) => z <= n.zc - wh);
    const zR = ribZs.find((z) => z >= n.zc + wh);
    if (zL === undefined || zR === undefined) return null;
    z0 = zL - tRib / 2;
    z1 = zR + tRib / 2;
  }
  const { material, thicknessMm: t } = resolvePartSpec(cfg, 'nacelle_mount', 'plywood_1_5mm', getMaterial('plywood_1_5mm').thicknessMm);
  const a = (c: number) => (front.posPercent / 100) * c + front.sizeMm / 2 + 0.6;
  const b = (c: number) => (rear ? (rear.posPercent / 100) * c - rear.sizeMm / 2 - 0.6 : a(c) + 0.2 * c);
  // Ribs under the plate (notched for it): every rib wholly inside [z0, z1]
  const ribs = ribZs.filter((z) => z - tRib / 2 >= z0 - 0.01 && z + tRib / 2 <= z1 + 0.01);
  return { z0, z1, ribs, t, material, a, b };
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
  const wm = getNacelleWingMount(cfg);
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
    // The fairing meets the wing just behind the main spar; the covers carry on over the skin to the end
    // of the ply mount plates (between the spars), where they are screwed down
    const uBack = Math.min(uMax, uSpar + 10);
    const uEnd = Math.max(uBack, Math.min(uMax, wm ? wm.b(c) : uBack + 15));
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
    const us = Array.from({ length: N + 1 }, (_, j) => bHi[0] + ((uEnd - bHi[0]) * j) / N);
    // Behind the blend the edges lie on the skin
    const topY = (q: number) => (q >= uBack ? vAt(upper, q) : Math.max(hTop(q), vAt(upper, q)));
    const botY = (q: number) => (q >= uBack ? vAt(lower, q) : Math.min(hBot(q), vAt(lower, q)));
    const topPts = us.map((q): Vec2 => [q, topY(q)]);
    const botPts = us.map((q): Vec2 => [q, botY(q)]);
    let loop = cleanLoop([fHi, ...topPts, ...botPts.slice().reverse(), fLo]);
    edges.push({ top: [fHi, ...topPts].map(W), bot: [fLo, ...botPts].map(W) });
    const holes: PartHole[] = [];
    // Removable pod: the plate does not pass through the wing, it hugs it. The wing section (with
    // clearance) is cut out of the plate, leaving a C round the LE: an arm above and below the wing.
    const section = offsetPolygonRobust(cleanLoop(foil.loop.map(([fx, fy]) => [fx * c, fy * c] as Vec2)), 0.4);
    let r0 = subtractPolygon(loop, section);
    if (r0.outline.length >= 3) loop = r0.outline;
    // Each arm ends where it gets thinner than 3 mm (from there on only the cover lies on the skin)
    const armEnd = (gapAt: (q: number) => number) => {
      for (let q = x1; q <= uEnd; q += 1) if (gapAt(q) < 3) return q;
      return uEnd;
    };
    const qTop = armEnd((q) => topY(q) - vAt(upper, q));
    const qBot = armEnd((q) => vAt(lower, q) - botY(q));
    const camber = (q0: number) => Array.from({ length: 13 }, (_, j): Vec2 => {
      const q = q0 + ((uEnd + 10 - q0) * j) / 12;
      return [q, getAirfoilMidAndHeightAt(foil, Math.min(1, q / c)).midZ * c];
    });
    for (const [q0, sgn] of [[qTop, 1], [qBot, -1]] as const) {
      const mid = camber(q0);
      r0 = subtractPolygon(loop, [[q0, sgn * 1e3], ...mid, [uEnd + 10, sgn * 1e3]]);
      if (r0.outline.length >= 3) loop = r0.outline;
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

  // Screws through the covers into the ply mount plates: where the covers lie on the skin, at both
  // sides of the box (inside the plates), common to both stations so they stay on the cover
  const screws: { X: number; dz: number }[] = [];
  if (wm && edges.length === 2) {
    const xEnd = Math.min(...edges.map((e) => Math.min(e.top[e.top.length - 1][0], e.bot[e.bot.length - 1][0])));
    // Off the ribs under the plate (a screw in a 1.5–3 mm rib edge would split it)
    const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
    const keep = tRib / 2 + SCREW_CLEAR_MM / 2 + 1.5;
    const dzs = [-(n.gap / 2 - 5), n.gap / 2 - 5].map((dz) => {
      const lim = n.gap / 2 - SCREW_CLEAR_MM / 2 - 1;
      for (const zr of wm.ribs) {
        const d = n.zc + dz - zr;
        if (Math.abs(d) >= keep) continue;
        const opts = [zr - keep - n.zc, zr + keep - n.zc].filter((q) => Math.abs(q) <= lim);
        if (opts.length) dz = opts.reduce((p, q) => (Math.abs(q - dz) < Math.abs(p - dz) ? q : p));
      }
      return dz;
    });
    const xLo = Math.max(
      ...dzs.map((dz) => {
        const st = getWingStation3D(cfg, (n.zc + dz) / halfSpan, 1, null, false);
        const c = st.chord;
        const uSpar = mainSpar ? (mainSpar.posPercent / 100) * c + mainSpar.sizeMm / 2 : 0.3 * c;
        return st.xLE + Math.max(uSpar + 10, wm.a(c)) + 4;
      })
    );
    const xHi = xEnd - 4;
    const xs = xHi - xLo >= 16 ? [xLo, xHi] : xHi >= xLo ? [(xLo + xHi) / 2] : [];
    for (const X of xs) for (const dz of dzs) screws.push({ X, dz });
  }
  out.push(...buildNacelleCovers(cfg, n, Xf, edges, Math.min(...n.plateZs.map((z) => getWingStation3D(cfg, z / halfSpan, 1, null, false).xLE)), screws));
  if (wm) out.push(...buildNacelleMounts(cfg, n, wm, foil, screws));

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
  xLE: number,
  screws: { X: number; dz: number }[]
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
    for (const sc of screws) {
      const hv = which === 'top' ? -sc.dz : sc.dz;
      holes.push({ shape: 'round', cx: uAt(sc.X), cy: hv, w: SCREW_CLEAR_MM, h: SCREW_CLEAR_MM, layer: 'SCREW_PILOT' });
    }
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

/**
 * Ply mount plates for the removable nacelle, let into the top and the bottom of the ribs between the
 * spars (the ribs get matching notches, see wing.ts), with pilot holes for the cover screws. Bent along
 * the airfoil so their outer face is flush with the rib edges. Separate left/right parts (mirror images):
 * the planform tapers, so one outline can't serve both wings.
 */
function buildNacelleMounts(
  cfg: PlaneConfig,
  n: NonNullable<ReturnType<typeof getTwinNacelle>>,
  wm: NonNullable<ReturnType<typeof getNacelleWingMount>>,
  foil: ReturnType<typeof generateAirfoil>,
  screws: { X: number; dz: number }[]
): StructuralPart[] {
  const halfSpan = cfg.wingspan / 2;
  const { upper, lower } = splitAtLE(cleanLoop(foil.loop.map(([fx, fy]) => [fx, fy] as Vec2)));
  const vL = wm.z0 - n.zc;
  const vR = wm.z1 - n.zc;
  const station = (v: number) => getWingStation3D(cfg, (n.zc + v) / halfSpan, 1, null, false);
  const len = (v: number) => {
    const c = station(v).chord;
    return wm.b(c) - wm.a(c);
  };
  if (len(vL) < 10 || len(vR) < 10) return [];
  const outline: Vec2[] = [[0, vL], [len(vL), vL], [len(vR), vR], [0, vR]];
  const out: StructuralPart[] = [];
  for (const which of ['top', 'bot'] as const) {
    // Right wing: u aft along the chord from the front edge, v out along the span, w down
    const rightWarp = (p: THREE.Vector3) => {
      const st = station(p.y);
      const c = st.chord;
      const uu = wm.a(c) + p.x;
      const surf = (which === 'top' ? vAt(upper, uu / c) : vAt(lower, uu / c)) * c;
      const vv = (which === 'top' ? surf - wm.t / 2 : surf + wm.t / 2) - p.z;
      return new THREE.Vector3(uu, vv, 0).applyMatrix4(ribMatrix(st));
    };
    const holes: PartHole[] = [];
    for (const sc of screws) {
      const st = station(sc.dz);
      const c = st.chord;
      // Chord position under the screw (one correction step for the washout twist)
      let uu = sc.X - st.xLE;
      const at = (q: number) => new THREE.Vector3(q, (which === 'top' ? vAt(upper, q / c) : vAt(lower, q / c)) * c, 0).applyMatrix4(ribMatrix(st)).x;
      uu += sc.X - at(uu);
      holes.push({ shape: 'round', cx: uu - wm.a(c), cy: sc.dz, w: SCREW_PILOT_MM, h: SCREW_PILOT_MM, layer: 'SCREW_PILOT' });
    }
    const label = `Nacelle Motor: Plat Dudukan ${which === 'top' ? 'Atas' : 'Bawah'} (ply)`;
    out.push({
      id: `nacelle_mount_${which}_r`,
      label: `${label} Kanan`,
      kind: 'hardpoint',
      material: wm.material,
      thicknessMm: wm.t,
      outline,
      holes,
      instances: [frame(X, Z, NEG(Y), new THREE.Vector3(0, 0, n.zc))],
      warp: (p) => rightWarp(p),
    });
    // Left wing: the mirror image (v flipped in the outline and z in the world keeps the handedness)
    out.push({
      id: `nacelle_mount_${which}_l`,
      label: `${label} Kiri`,
      kind: 'hardpoint',
      material: wm.material,
      thicknessMm: wm.t,
      outline: outline.map(([pu, pv]): Vec2 => [pu, -pv]).reverse(),
      holes: holes.map((h) => ({ ...h, cy: -h.cy })),
      instances: [frame(X, NEG(Z), Y, new THREE.Vector3(0, 0, -n.zc))],
      warp: (p) => {
        const q = rightWarp(new THREE.Vector3(p.x, -p.y, p.z));
        return new THREE.Vector3(q.x, q.y, -q.z);
      },
    });
  }
  return out;
}
