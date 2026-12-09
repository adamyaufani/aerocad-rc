import ClipperLib from 'clipper-lib';
import { subtractPolygon } from './clipper';
import { cleanLoop, holeInside, polyAreaCentroid } from './polygon';
import type { PartHole, Vec2 } from './types';

const SCALE = 1000;
const toPath = (p: Vec2[]): ClipperLib.IntPoint[] => p.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (p: ClipperLib.IntPoint[]): Vec2[] => p.map((pt) => [pt.X / SCALE, pt.Y / SCALE]);

/** Half-width of the solid keep-zone around a puzzle seam so no truss/window touches the teeth (mm). */
export const PUZZLE_KEEP_HALF_MM = 12;

/** Small nominal seam gap (mm) so interlocking puzzle teeth render visibly in 3D (like DOOR_GAP_MM). */
const PUZZLE_SEAM_GAP_MM = 0.3;

/**
 * Build a dovetail/puzzle seam polyline from vBot to vTop centered at uSplit.
 * Uses 2–3 tapered trapezoidal teeth (depth ±6 mm) that lock both longitudinally (X) and
 * vertically (Y) during gluing. `uShift` applies half the seam gap (-gap/2 on left piece, +gap/2 on right).
 */
/** Optional former tab slot centered on a puzzle seam so both segments bite onto the former tab. */
export interface PuzzleSplitStation {
  u: number;
  formerSlot?: {
    vBot: number;
    vTop: number;
    w: number;
  };
}

/**
 * Build a dovetail/puzzle seam polyline from vBot to vTop centered at uSplit.
 * - Normal seam: 2–3 tapered trapezoidal teeth locking longitudinally & vertically.
 * - Former-centered seam (`formerSlot` set): stays straight across the former tab slot [vSlotBot, vSlotTop]
 *   (which is notched half into each segment so both halves bite onto the former) and places dovetail
 *   teeth in the solid shoulders above and below the former slot.
 */
function buildPuzzleSeam(
  uSplit: number,
  vBot: number,
  vTop: number,
  uShift = 0,
  extBot = vBot - 20,
  extTop = vTop + 20,
  formerSlot?: PuzzleSplitStation['formerSlot'],
): Vec2[] {
  const h = vTop - vBot;
  const toothDepth = Math.min(6, Math.max(3.5, h * 0.08));
  const u0 = uSplit + uShift;

  const addTooth = (pts: Vec2[], va: number, vb: number, dir: 1 | -1) => {
    const span = vb - va;
    if (span < 7) return;
    const vm0 = va + span * 0.2;
    const vm1 = va + span * 0.8;
    const flare = Math.min(1.4, span * 0.1);
    const tipU = u0 + dir * toothDepth;
    pts.push(
      [u0, vm0],
      [tipU, vm0 - flare],
      [tipU, vm1 + flare],
      [u0, vm1],
    );
  };

  const pts: Vec2[] = [[u0, Math.min(extBot, vBot - 20)]];

  if (formerSlot) {
    const edgeMargin = Math.min(9, Math.max(5, h * 0.1));
    const slotPad = 2.5;
    // Lower dovetail tooth (between bottom edge shoulder and bottom of former slot)
    const loA = vBot + edgeMargin;
    const loB = formerSlot.vBot - slotPad;
    if (loB - loA >= 8) addTooth(pts, loA, loB, 1);

    // Upper dovetail tooth (between top of former slot and top edge shoulder)
    const hiA = formerSlot.vTop + slotPad;
    const hiB = vTop - edgeMargin;
    if (hiB - hiA >= 8) addTooth(pts, hiA, hiB, -1);
  } else {
    // Generous solid shoulder at both top & bottom edges (≥10 mm when height permits) so no thin sliver forms on sloped spines
    const margin = h >= 44 ? Math.min(14, Math.max(10, h * 0.18)) : Math.max(5, h * 0.22);
    const usable = Math.max(8, h - 2 * margin);
    const nTeeth = usable >= 54 ? 3 : usable >= 28 ? 2 : 1;
    const step = usable / nTeeth;
    for (let k = 0; k < nTeeth; k++) {
      addTooth(pts, vBot + margin + k * step, vBot + margin + (k + 1) * step, k % 2 === 0 ? 1 : -1);
    }
  }

  pts.push([u0, Math.max(extTop, vTop + 20)]);
  return pts;
}

function intersectPoly(subject: Vec2[], clip: Vec2[]): Vec2[] {
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(subject), ClipperLib.PolyType.ptSubject, true);
  c.AddPath(toPath(clip), ClipperLib.PolyType.ptClip, true);
  const out: ClipperLib.Paths = [];
  c.Execute(ClipperLib.ClipType.ctIntersection, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  if (out.length === 0) return [];
  const polys = out.map(fromPath);
  // Keep largest polygon
  let best = polys[0];
  let bestA = Math.abs(polyAreaCentroid(best).area);
  for (let i = 1; i < polys.length; i++) {
    const a = Math.abs(polyAreaCentroid(polys[i]).area);
    if (a > bestA) {
      bestA = a;
      best = polys[i];
    }
  }
  // Ensure CCW winding
  return cleanLoop(polyAreaCentroid(best).area < 0 ? best.reverse() : best);
}

/** Exact vertical span [vMin, vMax] of `poly` intersected with vertical line u = uq. */
function verticalSpanAt(poly: Vec2[], uq: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [u0, v0] = poly[i];
    const [u1, v1] = poly[(i + 1) % poly.length];
    if ((u0 <= uq && u1 >= uq) || (u1 <= uq && u0 >= uq)) {
      if (Math.abs(u1 - u0) < 1e-9) {
        lo = Math.min(lo, v0, v1);
        hi = Math.max(hi, v0, v1);
      } else {
        const t = (uq - u0) / (u1 - u0);
        const v = v0 + (v1 - v0) * t;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  }
  return lo < hi - 1e-3 ? [lo, hi] : null;
}

/**
 * Split a 2D part outline and its holes into `uSplits.length + 1` interlocking puzzle-joint segments.
 * Each segment gets the exact complementary dovetail teeth along every seam it touches.
 */
export function splitOutlineWithPuzzleJoints(
  outline: Vec2[],
  holes: PartHole[],
  splits: (number | PuzzleSplitStation)[],
): { outline: Vec2[]; holes: PartHole[] }[] {
  const sorted: PuzzleSplitStation[] = splits
    .map((s) => (typeof s === 'number' ? { u: s } : s))
    .sort((a, b) => a.u - b.u);
  if (sorted.length === 0) return [{ outline, holes }];

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of outline) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Build left/right shifted seam polylines per split station (tiny gap so puzzle teeth are visible in 3D).
  // Use the conservative vertical intersection across [uSplit - 7, uSplit + 7] so sloped top/bottom
  // fuselage edges always retain a thick solid shoulder above and below the dovetail teeth.
  const seamBounds = sorted.map((st) => {
    const uSplit = st.u;
    const spans = [-7, 0, 7]
      .map((du) => verticalSpanAt(outline, uSplit + du))
      .filter((s): s is [number, number] => s !== null);
    const safeBot = spans.length > 0 ? Math.max(...spans.map((s) => s[0])) : minV;
    const safeTop = spans.length > 0 ? Math.min(...spans.map((s) => s[1])) : maxV;
    return {
      station: st,
      leftOfSeam: buildPuzzleSeam(uSplit, safeBot, safeTop, -PUZZLE_SEAM_GAP_MM / 2, minV - 50, maxV + 50, st.formerSlot),
      rightOfSeam: buildPuzzleSeam(uSplit, safeBot, safeTop, PUZZLE_SEAM_GAP_MM / 2, minV - 50, maxV + 50, st.formerSlot),
    };
  });

  const FAR_L = minU - 100;
  const FAR_R = maxU + 100;
  const segments: { outline: Vec2[]; holes: PartHole[] }[] = [];

  for (let s = 0; s <= seamBounds.length; s++) {
    const leftEdge: Vec2[] = s === 0 ? [[FAR_L, minV - 30], [FAR_L, maxV + 30]] : seamBounds[s - 1].rightOfSeam;
    const rightEdge: Vec2[] = s === seamBounds.length ? [[FAR_R, minV - 30], [FAR_R, maxV + 30]] : seamBounds[s].leftOfSeam;
    // Strip polygon between leftEdge (bottom→top) and rightEdge (top→bottom)
    const strip: Vec2[] = [...leftEdge, ...rightEdge.slice().reverse()];
    let segOutline = intersectPoly(outline, strip);
    if (segOutline.length < 3) continue;

    // If a seam sits directly on a former (e.g. F6), notch half of the former tab slot into each
    // meeting edge so both segments physically bite onto the former tab when assembled.
    const adjacentSeams = [
      ...(s > 0 ? [seamBounds[s - 1].station] : []),
      ...(s < seamBounds.length ? [seamBounds[s].station] : []),
    ];
    for (const adj of adjacentSeams) {
      if (!adj.formerSlot) continue;
      const hw = adj.formerSlot.w / 2;
      const slotBox: Vec2[] = [
        [adj.u - hw, adj.formerSlot.vBot],
        [adj.u + hw, adj.formerSlot.vBot],
        [adj.u + hw, adj.formerSlot.vTop],
        [adj.u - hw, adj.formerSlot.vTop],
      ];
      const notched = subtractPolygon(segOutline, slotBox);
      if (notched.outline.length >= 3) segOutline = cleanLoop(notched.outline);
    }

    const segHoles = holes.filter((h) => holeInside(h, segOutline));
    segments.push({ outline: segOutline, holes: segHoles });
  }

  return segments.length > 0 ? segments : [{ outline, holes }];
}
