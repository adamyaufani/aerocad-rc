import { holeInside, polyHole } from './polygon';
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
  let chosen: { count: number; logoW: number; logoH: number; gap: number } | null = null;
  for (const count of [3, 2, 1]) {
    const gap = count > 1 ? Math.max(VA_REPEAT_GAP_MIN, availH * 0.22) : 0;
    const slotW = (availW - (count - 1) * gap) / count;
    if (slotW < VA_MIN_W) continue;
    // For multi-repeat (VAVA / VAVAVA), require enough width so units aren't overly shrunk in height
    if (count > 1 && slotW / availH < 1.15) continue;

    let logoW = slotW;
    let logoH = availH;
    if (logoW / logoH > 2.15) {
      logoW = logoH * VA_NATURAL_ASPECT;
    } else if (logoW / logoH < 1.25) {
      logoH = logoW / VA_NATURAL_ASPECT;
    }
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
      const lx = unitCenterX + (nx - 0.5) * logoW;
      const ly = (ny - 0.5) * logoH;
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
 * Compute an axis-aligned rectangle safely inscribed inside a convex/trapezoidal bay polygon,
 * then replace that bay hole with the 4 VA stencil holes if all 4 fit strictly inside the bay.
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
  const cx = (minU + maxU) / 2;
  const cy = (minV + maxV) / 2;
  const fullW = maxU - minU;
  const fullH = maxV - minV;

  // Try scales from 96% down to 55% to find the largest VA motif strictly inside the (possibly tapered/swept) bay
  for (const scale of [0.96, 0.88, 0.8, 0.72, 0.64, 0.56]) {
    const holes = buildVaHolesInBox(cx, cy, fullW * scale, fullH * scale, bay.layer, opts);
    if (!holes) continue;
    if (holes.every((h) => holeInside(h, poly))) {
      return holes;
    }
  }
  return null;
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
