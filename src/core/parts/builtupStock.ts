import type { MaterialId, PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import type { Vec2 } from './types';
import { clipToBox } from './clipper';

/**
 * Stock-strip sizing and placement for the built-up (laser kit) style:
 * leading-edge stock, trailing-edge stock and fuselage longerons.
 */

const STRIP_SIZES = [3, 4, 5, 6, 8, 10];
const snapStrip = (mm: number) => STRIP_SIZES.reduce((best, s) => (Math.abs(s - mm) < Math.abs(best - mm) ? s : best));

export interface WingStock {
  /** LE stock chordwise depth (mm); ribs are cut flat this far behind the nose. */
  leMm: number;
  /** LE stock height as bought (mm): the full nose height at the rib face (root), plus sanding stock. */
  leHeightMm: number;
  /** Material for the LE stock ('balsa_strip', or 'plywood_3mm' for a ply false LE). */
  leMaterial: MaterialId;
  /** Chordwise width of the triangular TE stock; ribs end this far ahead of the TE. */
  teWidthMm: number;
}

const LE_HEIGHTS = [5, 6, 8, 10, 12, 15, 20, 25];

/**
 * Leading edge as a real kit does it: a strip as tall as the airfoil nose, glued flat to the cut-off
 * rib noses and sanded to the airfoil afterwards — so the covering follows the full nose curve
 * between ribs too (a small square strip in a rib slot leaves the film sagging between ribs).
 */
export function getWingStock(cfg: PlaneConfig): WingStock | null {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.wingEdgeStock === false) return null;
  const preset = cfg.wingLePreset ?? 'auto';
  const leMm =
    preset === 'ply_3mm' ? 3 : preset === 'balsa_5x5' ? 5 : snapStrip(Math.min(10, Math.max(4, cfg.rootChord * 0.03)));
  const foil = generateAirfoil(cfg.airfoil, 40);
  const noseH = getAirfoilMidAndHeightAt(foil, leMm / cfg.rootChord).thickness * cfg.rootChord;
  const need = noseH + 1; // sanding allowance
  const leHeightMm = LE_HEIGHTS.find((h) => h >= need) ?? Math.ceil(need);
  return {
    leMm,
    leHeightMm,
    leMaterial: preset === 'ply_3mm' ? 'plywood_3mm' : 'balsa_strip',
    // One strip size for the whole span, so it must also suit the (possibly tiny) tip chord
    teWidthMm: Math.round(Math.min(30, Math.max(8, Math.min(cfg.rootChord * 0.11, cfg.tipChord * 0.2)))),
  };
}

/**
 * Square longeron size (mm), or null when the fuselage doesn't need corner longerons.
 * Built-up 'box' fuselages already have full interlocking balsa side walls, so redundant
 * corner longerons are skipped automatically (kept on chamfered/oval stringer fuselages).
 */
export function getLongeronSize(cfg: PlaneConfig): number | null {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.fuseShape === 'box') return null;
  return snapStrip(Math.min(6, Math.max(3, Math.min(cfg.fuseWidth, cfg.fuseHeight) * 0.055)));
}

function rayHit(poly: Vec2[], dir: Vec2): Vec2 {
  let best = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const ex = bx - ax;
    const ey = by - ay;
    const den = dir[0] * ey - dir[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (ax * ey - ay * ex) / den; // along ray
    const s = (ax * dir[1] - ay * dir[0]) / den; // along edge
    if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.max(best, t);
  }
  return [dir[0] * best, dir[1] * best];
}

/**
 * Longeron centres in a former's local (u, v) frame (centred, v up) — one per corner.
 * Box formers get open corner notches; other shapes get closed holes just inside the skin line.
 */
export function getLongeronCentres(outline: Vec2[], w: number, h: number, shape: PlaneConfig['fuseShape'], s: number): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  const corners: Vec2[] = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ];
  if (shape === 'box') return corners.map(([sx, sy]) => [sx * (hw - s / 2), sy * (hh - s / 2)]);
  return corners.map(([sx, sy]) => {
    const len = Math.hypot(hw, hh) || 1;
    const d: Vec2 = [(sx * hw) / len, (sy * hh) / len];
    const p = rayHit(outline, d);
    const inset = (s / 2) * Math.SQRT2 + 1.5;
    return [p[0] - d[0] * inset, p[1] - d[1] * inset];
  });
}

/** Box former outline with an s×s notch at each corner for the longerons (clockwise from top-left). */
export function notchedBoxOutline(w: number, h: number, s: number): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    [-hw + s, hh],
    [hw - s, hh],
    [hw - s, hh - s],
    [hw, hh - s],
    [hw, -hh + s],
    [hw - s, -hh + s],
    [hw - s, -hh],
    [-hw + s, -hh],
    [-hw + s, -hh + s],
    [-hw, -hh + s],
    [-hw, hh - s],
    [-hw + s, hh - s],
  ];
}

/** Keep the part of a polygon with a ≤ u ≤ b (robust Clipper intersection). */
export function clipU(poly: Vec2[], a: number, b: number): Vec2[] {
  return clipToBox(poly, a, b, -Infinity, Infinity);
}
