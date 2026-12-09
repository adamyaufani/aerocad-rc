import ClipperLib from 'clipper-lib';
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
function buildPuzzleSeam(uSplit: number, vBot: number, vTop: number, uShift = 0): Vec2[] {
  const h = vTop - vBot;
  const toothDepth = Math.min(6, Math.max(3.5, h * 0.08));
  const nTeeth = h >= 65 ? 3 : h >= 35 ? 2 : 1;
  const margin = Math.min(10, h * 0.14);
  const usable = Math.max(8, h - 2 * margin);
  const step = usable / nTeeth;
  const flare = Math.min(1.6, step * 0.12); // dovetail taper locks pieces longitudinally

  const u0 = uSplit + uShift;
  const pts: Vec2[] = [[u0, vBot - 20]];
  for (let k = 0; k < nTeeth; k++) {
    const va = vBot + margin + k * step;
    const vm0 = va + step * 0.22;
    const vm1 = va + step * 0.78;
    const dir = k % 2 === 0 ? 1 : -1;
    const tipU = u0 + dir * toothDepth;
    pts.push(
      [u0, vm0],
      [tipU, vm0 - flare],
      [tipU, vm1 + flare],
      [u0, vm1],
    );
  }
  pts.push([u0, vTop + 20]);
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

/**
 * Split a 2D part outline and its holes into `uSplits.length + 1` interlocking puzzle-joint segments.
 * Each segment gets the exact complementary dovetail teeth along every seam it touches.
 */
export function splitOutlineWithPuzzleJoints(
  outline: Vec2[],
  holes: PartHole[],
  uSplits: number[],
): { outline: Vec2[]; holes: PartHole[] }[] {
  const sorted = [...uSplits].sort((a, b) => a - b);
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

  // Build left/right shifted seam polylines per split station (tiny gap so puzzle teeth are visible in 3D)
  const seamBounds = sorted.map((uSplit) => {
    let localBot = minV;
    let localTop = maxV;
    const nearVs = outline.filter(([u]) => Math.abs(u - uSplit) < 45).map(([, v]) => v);
    if (nearVs.length >= 2) {
      localBot = Math.min(...nearVs);
      localTop = Math.max(...nearVs);
    }
    return {
      uSplit,
      leftOfSeam: buildPuzzleSeam(uSplit, localBot, localTop, -PUZZLE_SEAM_GAP_MM / 2),
      rightOfSeam: buildPuzzleSeam(uSplit, localBot, localTop, PUZZLE_SEAM_GAP_MM / 2),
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
    const segOutline = intersectPoly(outline, strip);
    if (segOutline.length < 3) continue;
    const segHoles = holes.filter((h) => holeInside(h, segOutline));
    segments.push({ outline: segOutline, holes: segHoles });
  }

  return segments.length > 0 ? segments : [{ outline, holes }];
}
