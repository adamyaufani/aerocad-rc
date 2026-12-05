import type { PlaneConfig } from '../types';
import type { WingStressResult } from '../structure/wingStress';
import { getMaterial } from '../materials/materials';
import { getBuildStyle } from '../buildStyle';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getFuseDimsAtX, getFuselagePodLength, getWingBaseZ } from './fuselageShape';
import { SLOT_CLEARANCE_MM } from '../parts/types';

/** Shared wing/fuselage station math used by 3D meshes, structural parts and templates. */

export const TWIN_BOOM_RADIUS = 5;

/** Spanwise (Three.js Z) offset of each twin tail boom / fin. */
export function getTwinBoomZ(cfg: PlaneConfig): number {
  return cfg.hStabSpan * 0.44;
}

export function interpStress(stress: WingStressResult | null, u: number): { ratio: number; flex: number } {
  if (!stress || stress.samples.length === 0) return { ratio: 0, flex: 0 };
  const idxF = u * (stress.samples.length - 1);
  const i0 = Math.floor(idxF);
  const i1 = Math.min(stress.samples.length - 1, i0 + 1);
  const t = idxF - i0;
  const s0 = stress.samples[i0];
  const s1 = stress.samples[i1];
  return {
    ratio: s0.stressRatio + (s1.stressRatio - s0.stressRatio) * t,
    flex: s0.deflectionMm + (s1.deflectionMm - s0.deflectionMm) * t,
  };
}

export function getFormerPoly2D(w: number, h: number, yCenter: number, shape: PlaneConfig['fuseShape']): [number, number][] {
  const hw = w / 2;
  const hh = h / 2;
  if (shape === 'box') {
    return [
      [-hw, yCenter + hh],
      [hw, yCenter + hh],
      [hw, yCenter - hh],
      [-hw, yCenter - hh],
    ];
  }
  if (shape === 'chamfered') {
    const c = 0.28;
    return [
      [-hw * (1 - c), yCenter + hh],
      [hw * (1 - c), yCenter + hh],
      [hw, yCenter + hh * (1 - c)],
      [hw, yCenter - hh * (1 - c)],
      [hw * (1 - c), yCenter - hh],
      [-hw * (1 - c), yCenter - hh],
      [-hw, yCenter - hh * (1 - c)],
      [-hw, yCenter + hh * (1 - c)],
    ];
  }
  // Oval 32-point profile (fine enough to shade smoothly and to cut as a clean curve)
  const pts: [number, number][] = [];
  const segs = 32;
  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    pts.push([Math.sin(ang) * hw, yCenter + Math.cos(ang) * hh]);
  }
  return pts;
}

export function getWingStation3D(
  cfg: PlaneConfig,
  u: number,
  side: -1 | 1,
  stress: WingStressResult | null,
  applyFlex: boolean
) {
  const halfSpan = cfg.wingspan / 2;
  const z = side * u * halfSpan; // Spanwise along Three.js Z
  const chord = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
  const xLE = cfg.wingOffsetX + cfg.sweepMm * u;
  const dihRad = (cfg.dihedralDeg * Math.PI) / 180;
  const st = interpStress(stress, u);
  const flexY = applyFlex ? st.flex : 0;
  const yBase = getWingBaseZ(cfg) + Math.abs(z) * Math.tan(dihRad) + flexY;
  const twistRad = ((cfg.washoutDeg * u) * Math.PI) / 180;
  return { u, side, z, chord, xLE, yBase, twistRad, stressRatio: st.ratio };
}

export function airfoilPointToWorld(
  fx: number,
  fy: number,
  st: ReturnType<typeof getWingStation3D>
): [number, number, number] {
  // Rotate around 25% chord for washout twist
  const dx = (fx - 0.25) * st.chord;
  const dy = fy * st.chord;
  const cosT = Math.cos(st.twistRad);
  const sinT = Math.sin(st.twistRad);
  const rx = dx * cosT + dy * sinT + 0.25 * st.chord;
  const ry = -dx * sinT + dy * cosT;
  return [st.xLE + rx, st.yBase + ry, st.z];
}

/**
 * Length (mm, along the span) of the rounded wingtip piece, 0 for a square tip or tip winglets. The tip
 * is an add-on outboard of the tip rib at u = 1: the ribbed wing (rib layout, spars, LE/TE) is the same
 * for a rounded or a square tip, the rounded tip only adds this much to each side.
 */
export function getTipExtMm(cfg: PlaneConfig): number {
  if ((cfg.hasWinglets && (cfg.wingletPos ?? 'tip') === 'tip') || (cfg.tipStyle ?? 'rounded') === 'square') return 0;
  return Math.min(cfg.tipChord * 0.4, (cfg.wingspan / 2) * 0.06);
}

/**
 * Section of the rounded tip at fraction s (0 = tip rib, 1 = the very end) of getTipExtMm: the tip
 * rib's station carried outward (dihedral kept), chord shrinking along a quarter ellipse from the LE
 * only, so the TE runs straight on from the wing's TE / aileron.
 */
export function getTipStation(
  cfg: PlaneConfig,
  s: number,
  side: -1 | 1,
  stress: WingStressResult | null = null,
  applyFlex = false
): ReturnType<typeof getWingStation3D> {
  const st = getWingStation3D(cfg, 1, side, stress, applyFlex);
  const ext = getTipExtMm(cfg) * Math.max(0, Math.min(1, s));
  const dih = (cfg.dihedralDeg * Math.PI) / 180;
  const f = Math.max(0.04, Math.sqrt(1 - Math.min(1, s) ** 2));
  const cut = st.chord * (1 - f);
  return { ...st, z: st.z + side * ext, yBase: st.yBase + ext * Math.tan(dih), chord: st.chord * f, xLE: st.xLE + cut };
}

/**
 * Built-up rounded tip: the base plate's mid-plane, as a height above the tip station's chord line
 * (yBase) at world x. The plate is straight and parallel to the chord (level from LE to TE in the
 * rib's own frame), its top face at the mean height of the centres of the two foremost through-spars
 * in the tip rib (one spar: its centre; none: the chord line). Null for other styles.
 */
export function getTipPlateLine(cfg: PlaneConfig): { at: (x: number) => number; t: number } | null {
  if (getBuildStyle(cfg) !== 'builtup' || getTipExtMm(cfg) <= 0) return null;
  const st = getWingStation3D(cfg, 1, 1, null, false);
  const foil = generateAirfoil(cfg.airfoil, 60);
  const ys = cfg.spars
    .filter((p) => p.enabled && (p.mount ?? 'through') === 'through')
    .map((p) => p.posPercent / 100)
    .sort((a, b) => a - b)
    .slice(0, 2)
    .map((f) => getAirfoilMidAndHeightAt(foil, f).midZ * st.chord);
  const t = getMaterial(cfg.materials.wingRibs).thicknessMm;
  // Top face at the spar centres (mid-plane half a thickness below)
  const y = (ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0) - t / 2;
  return { at: () => y, t };
}

/**
 * World point of the rounded tip at untwisted x and height yRel above the tip section's chord line:
 * every tip section keeps the tip rib's washout, twisted about the tip rib's quarter chord, so the tip
 * (and its kit plate) stays in line with the tip rib.
 */
export function tipPointToWorld(
  cfg: PlaneConfig,
  st: { yBase: number; z: number; twistRad: number },
  x: number,
  yRel: number
): [number, number, number] {
  const px = cfg.wingOffsetX + cfg.sweepMm + 0.25 * cfg.tipChord;
  const dx = x - px;
  const c = Math.cos(st.twistRad);
  const sn = Math.sin(st.twistRad);
  return [px + dx * c + yRel * sn, st.yBase - dx * sn + yRel * c, st.z];
}

/**
 * Height above yBase of the rounded tip's skin at tip fraction s, for an airfoil point (fx, fy) of
 * the tip section st. Built-up: the covering closes onto the base plate (getTipPlateLine), the upper
 * side over the tip ribs, the underside flat onto the plate; it never cuts into the plate. Otherwise
 * the plain scaled airfoil.
 */
export function tipSkinY(
  plate: ReturnType<typeof getTipPlateLine>,
  st: { xLE: number; chord: number },
  s: number,
  fx: number,
  fy: number,
  upper: boolean
): number {
  const y = fy * st.chord;
  if (!plate) return y;
  const p = plate.at(st.xLE + fx * st.chord);
  if (upper) {
    const top = p + plate.t / 2;
    return Math.max(top, y + (top - y) * s * s);
  }
  const bot = p - plate.t / 2;
  return Math.min(bot, y + (bot - y) * s);
}

/**
 * Spanwise fraction of the root ribs. Every wing with a fuselage is two plug-in halves: there is no
 * rib inside the fuselage, a root rib R0 sits flush against each fuselage side instead (on a high or
 * low wing the body follows the root airfoil so the side wall backs the whole rib, see getFuseDimsAtX).
 * 0 only when there is no fuselage to plug into.
 */
export function getWingRootU(cfg: PlaneConfig): number {
  const halfSpan = cfg.wingspan / 2;
  if (halfSpan <= 0 || cfg.fuseWidth <= 0 || cfg.fuseHeight <= 0) return 0;
  const podLen = getFuselagePodLength(cfg);
  let maxW = 0;
  for (let k = 0; k <= 8; k++) {
    const x = cfg.wingOffsetX + (k / 8) * cfg.rootChord;
    if (x < 0 || x > podLen) continue;
    maxW = Math.max(maxW, getFuseDimsAtX(cfg, x).w);
  }
  if (maxW === 0) return 0;

  const zRoot = maxW / 2 + cfg.ribThickness / 2;
  return Math.min(0.5, zRoot / halfSpan);
}

/**
 * Spanwise fraction of half-wing rib i (i = 0 is the root / centre rib; the outermost rib is the tip
 * rib at u = 1, whatever the tip style). Ribs are evenly spaced between the root and the tip.
 */
export function getWingRibU(cfg: PlaneConfig, i: number, halfRibs: number): number {
  const uRoot = getWingRootU(cfg);
  return uRoot + (1 - uRoot) * (i / Math.max(1, halfRibs));
}

/**
 * Span fractions where the aileron / elevon actually starts and ends. The control surface runs rib to
 * rib (the TE stock, hinge spar and aileron stock butt against the two bounding ribs), so the requested
 * span is snapped outward-inclusive to the nearest ribs. Single source for parts, servo bay, 3D and plans.
 */
export function getControlSurfaceSpanU(cfg: PlaneConfig): { u0: number; u1: number } {
  return snapSpanToRibs(cfg, cfg.controlSurface.spanStartPct, cfg.controlSurface.spanEndPct);
}

export function wingRibUs(cfg: PlaneConfig): number[] {
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  return Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
}

function snapSpanToRibs(cfg: PlaneConfig, startPct: number, endPct: number): { u0: number; u1: number } {
  const us = wingRibUs(cfg);
  const u0 = us.reduce((best, u) => (u <= startPct / 100 + 0.005 ? u : best), us[0]);
  const u1 = us.find((u) => u >= endPct / 100 - 0.005) ?? us[us.length - 1];
  return { u0, u1 };
}

/**
 * Span fractions of the flaps (rib to rib like the ailerons), ending no further out than the aileron's
 * inboard rib. Null when disabled or when no full rib bay is left for them.
 */
export function getFlapSpanU(cfg: PlaneConfig): { u0: number; u1: number } | null {
  const f = cfg.flaps;
  if (!f?.enabled) return null;
  const { u0 } = snapSpanToRibs(cfg, f.spanStartPct, f.spanEndPct);
  let { u1 } = snapSpanToRibs(cfg, f.spanStartPct, f.spanEndPct);
  if (cfg.controlSurface.enabled) u1 = Math.min(u1, getControlSurfaceSpanU(cfg).u0);
  return u1 > u0 + 1e-6 ? { u0, u1 } : null;
}

export type WingSurfaceKind = 'aileron' | 'flap';

/** Every hinged trailing-edge surface of the wing (ailerons / elevons, flaps), rib to rib. */
export function getWingSurfaceZones(cfg: PlaneConfig): { kind: WingSurfaceKind; u0: number; u1: number; chordPct: number }[] {
  const out: { kind: WingSurfaceKind; u0: number; u1: number; chordPct: number }[] = [];
  const flap = getFlapSpanU(cfg);
  if (flap && cfg.flaps) out.push({ kind: 'flap', ...flap, chordPct: cfg.flaps.chordPct });
  if (cfg.controlSurface.enabled) out.push({ kind: 'aileron', ...getControlSurfaceSpanU(cfg), chordPct: cfg.controlSurface.chordPct });
  return out;
}

/**
 * Winglet station: the rib it seats on (its base slotted between that rib's outer face and a short keeper
 * rib, locked by dowel pins through all three). At the tips it is the tip rib; near the body it is the rib
 * closest to the fuselage side + wingletGapMm (R1 outward). planeZ = |z| of the winglet's mid-plane,
 * keeperZ = |z| of the keeper rib's mid-plane, slot = the gap between the two ribs, gap = the winglet's
 * distance from the fuselage side.
 */
export function getWingletStation(cfg: PlaneConfig): {
  u: number;
  root: boolean;
  ribIndex: number;
  planeZ: number;
  gap: number;
  slot: number;
  keeperZ: number;
} {
  const half = Math.max(1, cfg.wingspan / 2);
  const us = wingRibUs(cfg);
  const root = (cfg.wingletPos ?? 'tip') === 'root';
  let i = us.length - 1;
  if (root && us.length > 2) {
    const want = cfg.fuseWidth / 2 + (cfg.wingletGapMm ?? 20);
    i = 1;
    for (let k = 1; k < us.length - 1; k++) if (Math.abs(us[k] * half - want) < Math.abs(us[i] * half - want)) i = k;
  }
  const u = us[i];
  const tW = getMaterial(cfg.materials.tail).thicknessMm;
  // The winglet's base sits in a slot between the rib's outer face and a short keeper rib outboard of it
  const slot = tW + SLOT_CLEARANCE_MM;
  const planeZ = u * half + cfg.ribThickness / 2 + slot / 2;
  const keeperZ = planeZ + slot / 2 + cfg.ribThickness / 2;
  return { u, root, ribIndex: i, planeZ, gap: planeZ - tW / 2 - cfg.fuseWidth / 2, slot, keeperZ };
}

/**
 * Winglet side corners (world x, y), from the wing station it stands on: LE base, TE base, TE top, LE
 * top; base along the wing's chord line, top raked back (plus cfg.wingletSweepDeg). Near the body the chord is capped at 1.4× the
 * tip chord and kept at the trailing edge.
 */
export function wingletCorners(cfg: PlaneConfig, st: { xLE: number; chord: number; yBase: number }): [number, number][] {
  const wl = getWingletStation(cfg);
  const c = wl.root ? Math.min(st.chord, cfg.tipChord * 1.4) : st.chord;
  const xs = st.xLE + st.chord - c;
  // Base on the chord line: below it the kit part follows the rib it is glued to (flush with the wing)
  const y0 = st.yBase;
  const y1 = st.yBase + cfg.wingletHeight;
  // Optional extra sweep back: the top edge moves aft
  const dx = cfg.wingletHeight * Math.tan(((cfg.wingletSweepDeg ?? 0) * Math.PI) / 180);
  return [
    [xs + c * 0.08, y0],
    [xs + c * 1.05, y0],
    [xs + c * 1.08 + dx, y1],
    [xs + c * 0.48 + dx, y1],
  ];
}

/**
 * Round polygon corner k: the corner replaced by an arc of radius r (shrunk to fit its edges), or, with
 * tangentLen, by the arc that leaves each edge tangentLen from the corner.
 */
function filletCorner(poly: [number, number][], k: number, r: number, segs = 14, tangentLen?: number): [number, number][] {
  const n = poly.length;
  const P = poly[k];
  const A = poly[(k - 1 + n) % n];
  const B = poly[(k + 1) % n];
  const la = Math.hypot(A[0] - P[0], A[1] - P[1]);
  const lb = Math.hypot(B[0] - P[0], B[1] - P[1]);
  const ua = [(A[0] - P[0]) / la, (A[1] - P[1]) / la];
  const ub = [(B[0] - P[0]) / lb, (B[1] - P[1]) / lb];
  const th = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1])));
  if (th < 1e-3 || th > Math.PI - 1e-3) return poly;
  const tanH = Math.tan(th / 2);
  const d = Math.min(tangentLen ?? r / tanH, 0.92 * la, 0.92 * lb);
  const rr = d * tanH;
  const bis = [ua[0] + ub[0], ua[1] + ub[1]];
  const bl = Math.hypot(bis[0], bis[1]);
  const cDist = rr / Math.sin(th / 2);
  const C = [P[0] + (bis[0] / bl) * cDist, P[1] + (bis[1] / bl) * cDist];
  const T1 = [P[0] + ua[0] * d, P[1] + ua[1] * d];
  const T2 = [P[0] + ub[0] * d, P[1] + ub[1] * d];
  const a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]);
  let a2 = Math.atan2(T2[1] - C[1], T2[0] - C[0]);
  while (a2 - a1 > Math.PI) a2 -= 2 * Math.PI;
  while (a2 - a1 < -Math.PI) a2 += 2 * Math.PI;
  const arc = Array.from({ length: segs + 1 }, (_, i): [number, number] => {
    const a = a1 + ((a2 - a1) * i) / segs;
    return [C[0] + rr * Math.cos(a), C[1] + rr * Math.sin(a)];
  });
  return [...poly.slice(0, k), ...arc, ...poly.slice(k + 1)];
}

/**
 * Winglet side profile (world x, y): wingletCorners with a big sweeping radius where the leading edge
 * meets the top and a small one (~5% of the height) at the top of the trailing edge, for a sleek look. Shared by the 3D
 * skin and the kit part so both match.
 */
export function wingletProfile(cfg: PlaneConfig, st: { xLE: number; chord: number; yBase: number }): [number, number][] {
  const c = wingletCorners(cfg, st);
  const topLen = Math.hypot(c[2][0] - c[3][0], c[2][1] - c[3][1]);
  const h = cfg.wingletHeight;
  // Top TE first (index 2), then the top LE (still index 3: the arc was inserted before it)
  const rTE = Math.min(0.05 * h, 0.1 * topLen);
  let p = filletCorner(c, 2, rTE);
  const kLE = p.length - 1;
  // Leading edge: one long sweep from about half way up the LE over most of the top
  const leLen = Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]);
  p = filletCorner(p, kLE, 0, 24, Math.min(0.55 * leLen, 0.6 * topLen));
  return p;
}
