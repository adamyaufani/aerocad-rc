import { roundCorners, subtractPolygonAll } from './clipper';
import { holeInside, polyAreaCentroid, polyHole } from './polygon';
import type { PartHole, Vec2 } from './types';

/**
 * "VA" (Vani Aero) signature laser-cut lightening motif.
 *
 * Consists of 4 separate convex diagonal quadrilaterals with exact 180° point symmetry
 * (zero floating islands). When cut as lightening holes in balsa, the remaining webs form a
 * continuous diagonal Warren-truss pattern (\ / / \).
 *
 * Normalized to [0, 1] × [0, 1] (x right, y up).
 */
const VA_STROKES_NORM: readonly Vec2[][] = [
  // 1. Thick left leg of V (\)
  [
    [0.0, 1.0],
    [0.28, 0.0],
    [0.34, 0.22],
    [0.14, 1.0],
  ],
  // 2. Slim right leg of V (/)
  [
    [0.52, 1.0],
    [0.37, 0.46],
    [0.41, 0.32],
    [0.6, 1.0],
  ],
  // 3. Slim left leg of A (/) — exact 180° rotation of stroke 2
  [
    [0.48, 0.0],
    [0.63, 0.54],
    [0.59, 0.68],
    [0.4, 0.0],
  ],
  // 4. Thick right leg of A (\) — exact 180° rotation of stroke 1
  [
    [1.0, 0.0],
    [0.72, 1.0],
    [0.66, 0.78],
    [0.86, 0.0],
  ],
];

const VA_NATURAL_ASPECT = 1.75; // width / height
const VA_MIN_W = 16; // mm per VA unit (keeps inter-stroke webs >= ~1.5 mm)
const VA_MIN_H = 7.5; // mm
const VA_REPEAT_GAP_MIN = 3.2; // mm solid balsa web between repeated VA units

export interface VaOrientation {
  /** Rotate 90° so logo X runs along local v (span) and logo Y runs along -u (forward), e.g. H-stab top view. */
  spanwiseTopView?: boolean;
  /** Mirror horizontally (so the right fuselage side wall reads VA instead of AV when viewed from outside). */
  flipX?: boolean;
  /** Mirror vertically (flips AV back to VA when viewing a part whose +v axis points down, e.g. H-stab from +Y). */
  flipY?: boolean;
  /** Prefer fitting at least this many repeated VA units (2 or 3) by scaling height down proportionally. */
  minRepeats?: number;
}

/**
 * Build repeated VA stencil lightening holes (VAVAVA 3×, VAVA 2×, or VA 1× depending on available width)
 * fitted inside a centered rectangle (cx, cy, maxW, maxH).
 * Returns null if even a single VA does not fit with laser-safe balsa webs.
 */
export function buildVaHolesInBox(
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  layer: string,
  opts: VaOrientation = {}
): PartHole[] | null {
  // Available width & height in logo coordinates
  const availW = opts.spanwiseTopView ? maxH : maxW;
  const availH = opts.spanwiseTopView ? maxW : maxH;

  if (availW < VA_MIN_W || availH < VA_MIN_H) return null;

  // Choose the highest repeat count (3 → 2 → 1) that keeps each VA readable and laser-safe
  const minRep = opts.minRepeats ?? 1;
  let chosen: { count: number; logoW: number; logoH: number; gap: number } | null = null;
  for (const count of [3, 2, 1]) {
    const gap = count > 1 ? Math.max(VA_REPEAT_GAP_MIN, Math.min(6, availH * 0.16)) : 0;
    const slotW = (availW - (count - 1) * gap) / count;
    if (slotW < VA_MIN_W) continue;
    // Unless caller explicitly requests multi-repeats (e.g. H-stab VAVA/VAVAVA), avoid shrinking
    // height too aggressively on nearly-square bays (like V-stab).
    if (count > 1 && count > minRep && slotW / availH < 1.15) continue;

    // Lock exact VA aspect ratio (VA_NATURAL_ASPECT) so the logo's proportions are never stretched or squished
    const logoH = Math.min(availH, slotW / VA_NATURAL_ASPECT);
    const logoW = logoH * VA_NATURAL_ASPECT;
    if (logoW < VA_MIN_W || logoH < VA_MIN_H) continue;
    chosen = { count, logoW, logoH, gap };
    break;
  }
  if (!chosen) return null;

  const { count, logoW, logoH, gap } = chosen;
  const totalW = count * logoW + (count - 1) * gap;
  const out: PartHole[] = [];

  for (let k = 0; k < count; k++) {
    const unitCenterX = -totalW / 2 + logoW / 2 + k * (logoW + gap);
    const mapPt = ([nx, ny]: Vec2): Vec2 => {
      const lx = unitCenterX + ((opts.flipX ? 1 - nx : nx) - 0.5) * logoW;
      const ly = (opts.flipY ? 0.5 - ny : ny - 0.5) * logoH;
      if (opts.spanwiseTopView) {
        // Top view of H-stab: local u = +X (aft), local v = +Z (right).
        // Place logo upright facing forward (-u = top of VA, +v = right of VA).
        return [cx - ly, cy + lx];
      }
      return [cx + lx, cy + ly];
    };
    for (const stroke of VA_STROKES_NORM) {
      out.push(polyHole(stroke.map(mapPt), layer));
    }
  }
  return out;
}

/**
 * Intersect a polygon with a horizontal line y = yq (or vertical line x = xq when transposed)
 * and return [minCoord, maxCoord], or null if no intersection.
 */
function polySpanAt(poly: Vec2[], q: number, axis: 'x' | 'y'): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  const idxQ = axis === 'y' ? 1 : 0;
  const idxV = axis === 'y' ? 0 : 1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const qa = a[idxQ];
    const qb = b[idxQ];
    if ((qa <= q && qb >= q) || (qb <= q && qa >= q)) {
      if (Math.abs(qb - qa) < 1e-9) {
        lo = Math.min(lo, a[idxV], b[idxV]);
        hi = Math.max(hi, a[idxV], b[idxV]);
      } else {
        const t = (q - qa) / (qb - qa);
        const val = a[idxV] + (b[idxV] - a[idxV]) * t;
        lo = Math.min(lo, val);
        hi = Math.max(hi, val);
      }
    }
  }
  return lo < hi - 1e-3 ? [lo, hi] : null;
}

/**
 * Find the largest unskewed (axis-aligned) VA / VAVA / VAVAVA motif that fits strictly inside a
 * (possibly swept/tapered) tail bay polygon. Searches height fractions across the bay's true
 * inscribed horizontal span [uLeft, uRight] so the logo stays 100% true to its original proportions
 * without any shearing while filling as much of the bay as possible.
 */
export function buildVaHolesInBay(bay: PartHole, opts: VaOrientation = {}): PartHole[] | null {
  const poly = bay.points;
  if (!poly || poly.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of poly) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const axis: 'x' | 'y' = opts.spanwiseTopView ? 'x' : 'y';
  const qMin = opts.spanwiseTopView ? minU : minV;
  const qMax = opts.spanwiseTopView ? maxU : maxV;
  const qSpan = qMax - qMin;
  if (qSpan < VA_MIN_H) return null;

  let best: { holes: PartHole[]; score: number } | null = null;

  // Test candidate vertical bands (height fractions & slight vertical shifts) to find the largest
  // unskewed inscribed rectangle in the swept/tapered bay.
  for (const hFrac of [0.94, 0.88, 0.82, 0.76, 0.7, 0.62]) {
    const bandH = qSpan * hFrac;
    const slack = qSpan - bandH;
    for (const shift of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const qa = qMin + slack * shift;
      const qb = qa + bandH;
      const spanA = polySpanAt(poly, qa, axis);
      const spanB = polySpanAt(poly, qb, axis);
      const spanM = polySpanAt(poly, (qa + qb) / 2, axis);
      if (!spanA || !spanB || !spanM) continue;

      const lo = Math.max(spanA[0], spanB[0], spanM[0]);
      const hi = Math.min(spanA[1], spanB[1], spanM[1]);
      const bandW = hi - lo;
      if (bandW < VA_MIN_W) continue;

      const cx = opts.spanwiseTopView ? (qa + qb) / 2 : (lo + hi) / 2;
      const cy = opts.spanwiseTopView ? (lo + hi) / 2 : (qa + qb) / 2;
      // 4% safety inset keeps every VA vertex strictly inside `poly` (avoids boundary-edge raycast flakes)
      const boxW = (opts.spanwiseTopView ? bandH : bandW) * 0.96;
      const boxH = (opts.spanwiseTopView ? bandW : bandH) * 0.96;

      const holes = buildVaHolesInBox(cx, cy, boxW, boxH, bay.layer, opts);
      if (!holes || !holes.every((h) => holeInside(h, poly))) continue;

      // Score by actual total bounding area covered by the VA holes
      let hMinU = Infinity;
      let hMaxU = -Infinity;
      let hMinV = Infinity;
      let hMaxV = -Infinity;
      for (const h of holes) {
        hMinU = Math.min(hMinU, h.cx - h.w / 2);
        hMaxU = Math.max(hMaxU, h.cx + h.w / 2);
        hMinV = Math.min(hMinV, h.cy - h.h / 2);
        hMaxV = Math.max(hMaxV, h.cy + h.h / 2);
      }
      // Prefer higher repeat count when minRepeats is requested, then largest covered area
      const repeatBonus = (opts.minRepeats ?? 1) > 1 ? holes.length * 1e6 : 0;
      const score = repeatBonus + (hMaxU - hMinU) * (hMaxV - hMinV);
      if (!best || score > best.score) {
        best = { holes, score };
      }
    }
  }

  return best?.holes ?? null;
}

/**
 * Build a centered horizontal VAVAVA (3×) banner inside a fuselage tail bay, flanked above and below
 * by tapered lightening cutouts that follow the bay's exact top and bottom edges (separated by a 5 mm
 * solid wood rail on top & bottom of the VAVAVA strip).
 */
export function buildVaBannerInBay(bay: PartHole, opts: VaOrientation = {}): PartHole[] | null {
  const poly = bay.points;
  if (!poly || poly.length < 3) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of poly) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const midV = (minV + maxV) / 2;
  const spanM = polySpanAt(poly, midV, 'y');
  if (!spanM) return null;
  const u0 = spanM[0];
  const u1 = spanM[1];
  const bayW = u1 - u0;
  const bayH = maxV - minV;
  if (bayW < 45 || bayH < 26) return buildVaHolesInBay(bay, opts);

  // Target a crisp 3x VAVAVA horizontal banner across ~92% of bay width, ~30–40% of bay height
  const cx = (u0 + u1) / 2;
  const cy = midV;
  const targetH = Math.min(bayH * 0.36, 20);
  const vaHoles = buildVaHolesInBox(cx, cy, bayW * 0.92, targetH, bay.layer, {
    ...opts,
    minRepeats: 3,
  });
  if (!vaHoles || !vaHoles.every((h) => holeInside(h, poly))) {
    return buildVaHolesInBay(bay, opts);
  }

  let vaMinV = Infinity;
  let vaMaxV = -Infinity;
  for (const h of vaHoles) {
    vaMinV = Math.min(vaMinV, h.cy - h.h / 2);
    vaMaxV = Math.max(vaMaxV, h.cy + h.h / 2);
  }

  // Subtract the horizontal banner band (with 5 mm solid wood rails above & below VAVAVA) from the bay
  // to produce crisp tapered upper & lower lightening slots hugging the bay's top & bottom edges.
  const RAIL_MM = 5;
  const band: Vec2[] = [
    [minU - 20, vaMinV - RAIL_MM],
    [maxU + 20, vaMinV - RAIL_MM],
    [maxU + 20, vaMaxV + RAIL_MM],
    [minU - 20, vaMaxV + RAIL_MM],
  ];
  const flankPcs = subtractPolygonAll(poly, band);
  const flanks: PartHole[] = [];
  for (const pc of flankPcs) {
    if (pc.length < 3) continue;
    const ys = pc.map((p) => p[1]);
    const us = pc.map((p) => p[0]);
    if (Math.max(...ys) - Math.min(...ys) < 6 || Math.max(...us) - Math.min(...us) < 16) continue;
    if (Math.abs(polyAreaCentroid(pc).area) < 120) continue;
    const r = roundCorners(pc, 2.5);
    const hole = polyHole(r.length >= 3 ? r : pc, bay.layer);
    if (holeInside(hole, poly)) flanks.push(hole);
  }

  return [...vaHoles, ...flanks];
}

/**
 * Replace specific bay indices in a tail lattice hole array with the VA motif (keeping any bays
 * that are too small as their original standard opening).
 */
export function applyVaToTailBays(holes: PartHole[], targetIndices: number[], opts: VaOrientation = {}): PartHole[] {
  const targets = new Set(targetIndices.filter((i) => i >= 0 && i < holes.length));
  if (targets.size === 0) return holes;
  const out: PartHole[] = [];
  for (let i = 0; i < holes.length; i++) {
    if (targets.has(i)) {
      const va = buildVaHolesInBay(holes[i], opts);
      if (va) {
        out.push(...va);
        continue;
      }
    }
    out.push(holes[i]);
  }
  return out;
}
