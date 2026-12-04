import * as ClipperLib from 'clipper-lib';
import type { Vec2 } from './types';

/**
 * Robust polygon offset and clipping via Clipper (Angus Johnson, v6.4 JS port).
 * Coordinates are scaled to integer micrometres for Clipper, and results are returned with the
 * input's winding so downstream code that walks the outline (e.g. rib upper/lower skin) still works.
 */

const SCALE = 1000; // mm → µm integer grid

const toPath = (poly: Vec2[]): ClipperLib.Path => poly.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path: ClipperLib.Path): Vec2[] => path.map((p) => [p.X / SCALE, p.Y / SCALE] as Vec2);

function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** Largest result piece, re-wound to match the input's orientation. */
function pickLargest(paths: ClipperLib.Paths, inputArea: number): Vec2[] {
  let best: Vec2[] = [];
  let bestA = 0;
  for (const p of paths) {
    const poly = fromPath(p);
    const a = Math.abs(signedArea(poly));
    if (a > bestA) {
      bestA = a;
      best = poly;
    }
  }
  if (best.length && Math.sign(signedArea(best)) !== Math.sign(inputArea)) best.reverse();
  return best;
}

/** Rotate a loop so it starts at the vertex nearest `ref` (keeps a stable, predictable start). */
function startNear(poly: Vec2[], ref: Vec2): Vec2[] {
  if (!poly.length) return poly;
  let k = 0;
  let d = Infinity;
  poly.forEach(([x, y], i) => {
    const di = (x - ref[0]) ** 2 + (y - ref[1]) ** 2;
    if (di < d) {
      d = di;
      k = i;
    }
  });
  return [...poly.slice(k), ...poly.slice(0, k)];
}

/**
 * Offset a simple polygon outward (d > 0) or inward (d < 0) with mitred corners (limit 2.5·|d|).
 * Never self-intersects, even for concave shapes or offsets larger than narrow features.
 */
export function offsetPolygonRobust(poly: Vec2[], d: number): Vec2[] {
  if (d === 0 || poly.length < 3) return poly.slice();
  const co = new ClipperLib.ClipperOffset(2.5, 0.25 * SCALE);
  co.AddPath(toPath(poly), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const out: ClipperLib.Paths = [];
  co.Execute(out, d * SCALE);
  const res = pickLargest(out, signedArea(poly));
  return res.length ? startNear(res, poly[0]) : poly.slice();
}

/**
 * Round a polygon's convex corners to radius r (shrink by r, then grow back with round joins).
 * Features narrower than 2r vanish; returns [] when nothing is left.
 */
export function roundCorners(poly: Vec2[], r: number): Vec2[] {
  if (r <= 0 || poly.length < 3) return poly.slice();
  const inner = offsetPolygonRobust(poly, -r);
  if (inner.length < 3 || Math.abs(signedArea(inner)) >= Math.abs(signedArea(poly))) return [];
  const co = new ClipperLib.ClipperOffset(2, 0.1 * SCALE);
  co.AddPath(toPath(inner), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out: ClipperLib.Paths = [];
  co.Execute(out, r * SCALE);
  return pickLargest(out, signedArea(poly));
}

/**
 * Keep the part of a polygon inside an axis-aligned box. The result starts at the vertex with the
 * greatest u (then greatest v) — for an airfoil loop that is the upper trailing-edge corner, the same
 * start the uncut loop has — so upper/lower skin walking keeps working after the cut.
 */
export function clipToBox(poly: Vec2[], uMin: number, uMax: number, vMin: number, vMax: number): Vec2[] {
  const BIG = 1e6;
  const lo = (x: number) => (Number.isFinite(x) ? x : -BIG);
  const hi = (x: number) => (Number.isFinite(x) ? x : BIG);
  const box: Vec2[] = [
    [lo(uMin), lo(vMin)],
    [hi(uMax), lo(vMin)],
    [hi(uMax), hi(vMax)],
    [lo(uMin), hi(vMax)],
  ];
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(poly), ClipperLib.PolyType.ptSubject, true);
  c.AddPath(toPath(box), ClipperLib.PolyType.ptClip, true);
  const out: ClipperLib.Paths = [];
  c.Execute(ClipperLib.ClipType.ctIntersection, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const res = pickLargest(out, signedArea(poly));
  if (!res.length) return res;
  let k = 0;
  res.forEach(([u, v], i) => {
    const [bu, bv] = res[k];
    if (u > bu + 1e-6 || (Math.abs(u - bu) <= 1e-6 && v > bv)) k = i;
  });
  return [...res.slice(k), ...res.slice(0, k)];
}

/** Union of a polygon with extra pieces (e.g. tabs); keeps the base polygon's winding and start vertex. */
export function unionPolygons(base: Vec2[], extra: Vec2[][]): Vec2[] {
  if (!extra.length) return base.slice();
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(base), ClipperLib.PolyType.ptSubject, true);
  for (const e of extra) c.AddPath(toPath(e), ClipperLib.PolyType.ptClip, true);
  const out: ClipperLib.Paths = [];
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const res = pickLargest(out, signedArea(base));
  return res.length ? startNear(res, base[0]) : base.slice();
}

/**
 * Subtract `cut` from `poly`. Returns the largest remaining piece and any closed openings inside it
 * (a cut that lies wholly inside the polygon becomes a hole instead of an edge notch).
 */
export function subtractPolygon(poly: Vec2[], cut: Vec2[]): { outline: Vec2[]; holes: Vec2[][] } {
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(poly), ClipperLib.PolyType.ptSubject, true);
  c.AddPath(toPath(cut), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  let best: ClipperLib.PolyNode | null = null;
  let bestA = 0;
  for (const node of tree.Childs()) {
    const a = Math.abs(signedArea(fromPath(node.Contour())));
    if (a > bestA) {
      bestA = a;
      best = node;
    }
  }
  if (!best) return { outline: [], holes: [] };
  const outline = fromPath(best.Contour());
  if (Math.sign(signedArea(outline)) !== Math.sign(signedArea(poly))) outline.reverse();
  return { outline: startNear(outline, poly[0]), holes: best.Childs().map((h) => fromPath(h.Contour())) };
}

/** Every piece left after subtracting a cut that splits `poly` (no inner holes expected), in the input's winding. */
export function subtractPolygonAll(poly: Vec2[], cut: Vec2[]): Vec2[][] {
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(poly), ClipperLib.PolyType.ptSubject, true);
  c.AddPath(toPath(cut), ClipperLib.PolyType.ptClip, true);
  const out: ClipperLib.Paths = [];
  c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const sign = Math.sign(signedArea(poly));
  return out.map(fromPath).map((p) => (Math.sign(signedArea(p)) === sign ? p : p.reverse()));
}

/**
 * The region `outer` minus `holes`, cut to the strip u0 ≤ u ≤ u1: its pieces, each an outer loop
 * (counter-clockwise) with its holes (clockwise). Islands inside holes come out as pieces of their own.
 * Neighbouring strips cut at the same u get bit-identical points along that line.
 */
export function sliceRegion(outer: Vec2[], holes: Vec2[][], u0: number, u1: number): { outer: Vec2[]; holes: Vec2[][] }[] {
  const c = new ClipperLib.Clipper();
  c.AddPaths([outer, ...holes].map(toPath), ClipperLib.PolyType.ptSubject, true);
  const V = 1e5;
  c.AddPath(toPath([[u0, -V], [u1, -V], [u1, V], [u0, V]]), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctIntersection, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftNonZero);
  const wound = (p: Vec2[], sign: number) => (Math.sign(signedArea(p)) === sign ? p : p.reverse());
  const out: { outer: Vec2[]; holes: Vec2[][] }[] = [];
  const walk = (node: ClipperLib.PolyNode) => {
    for (const ch of node.Childs()) {
      if (ch.IsHole()) continue;
      out.push({ outer: wound(fromPath(ch.Contour()), 1), holes: ch.Childs().map((h) => wound(fromPath(h.Contour()), -1)) });
      for (const h of ch.Childs()) walk(h);
    }
  };
  walk(tree);
  return out;
}
