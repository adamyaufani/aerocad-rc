import type { PartHole, Vec2 } from './types';
import { clipU } from './builtupStock';

/** 2D polygon helpers for part outlines (local mm coordinates). */

export function cleanLoop(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) out.push(p);
  }
  if (out.length > 2) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-4) out.pop();
  }
  return out;
}

/** Keep the part of a polygon with a ≤ v ≤ b. */
export function clipV(poly: Vec2[], a: number, b: number): Vec2[] {
  const sw = (p: Vec2[]) => p.map(([u, v]) => [v, u] as Vec2);
  return sw(clipU(sw(poly), a, b));
}

export function pointInside([x, y]: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when a hole's bounding box lies entirely on the piece (so it can still be cut). */
export function holeInside(h: PartHole, poly: Vec2[]): boolean {
  const pts: Vec2[] = h.points ?? [
    [h.cx - h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy + h.h / 2],
    [h.cx - h.w / 2, h.cy + h.h / 2],
  ];
  return pts.every((p) => pointInside(p, poly));
}

export function splitAtLE(poly: Vec2[]): { upper: Vec2[]; lower: Vec2[] } {
  let le = 0;
  for (let i = 1; i < poly.length; i++) if (poly[i][0] < poly[le][0]) le = i;
  return { upper: poly.slice(0, le + 1), lower: poly.slice(le) };
}

/** Linear interpolation of v at u along a polyline that is monotonic in u (either direction). */
export function vAt(line: Vec2[], u: number): number {
  for (let i = 0; i < line.length - 1; i++) {
    const [u0, v0] = line[i];
    const [u1, v1] = line[i + 1];
    if ((u - u0) * (u - u1) <= 0 && u0 !== u1) return v0 + ((u - u0) / (u1 - u0)) * (v1 - v0);
  }
  return line[Math.abs(line[0][0] - u) < Math.abs(line[line.length - 1][0] - u) ? 0 : line.length - 1][1];
}

/**
 * Cut an open rectangular notch [a, b] into the upper or lower skin line of an airfoil loop
 * (loop runs TE → upper → LE → lower → TE). Depth is measured from the surface at the notch centre.
 */
export function notchSurface(poly: Vec2[], a: number, b: number, depth: number, surface: 'upper' | 'lower'): Vec2[] {
  const { upper, lower } = splitAtLE(poly);
  const mid = (a + b) / 2;
  if (surface === 'upper') {
    const floor = vAt(upper, mid) - depth;
    const newUpper: Vec2[] = [
      ...upper.filter(([u]) => u > b),
      [b, vAt(upper, b)],
      [b, floor],
      [a, floor],
      [a, vAt(upper, a)],
      ...upper.filter(([u]) => u < a),
    ];
    return [...newUpper, ...lower.slice(1)];
  }
  const ceil = vAt(lower, mid) + depth;
  const newLower: Vec2[] = [
    ...lower.filter(([u]) => u < a),
    [a, vAt(lower, a)],
    [a, ceil],
    [b, ceil],
    [b, vAt(lower, b)],
    ...lower.filter(([u]) => u > b),
  ];
  return [...upper.slice(0, -1), ...newLower];
}

export function polyAreaCentroid(poly: Vec2[]): { area: number; cx: number; cy: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const cr = x0 * y1 - x1 * y0;
    a += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) return { area: 0, cx: poly[0]?.[0] ?? 0, cy: poly[0]?.[1] ?? 0 };
  return { area: Math.abs(a), cx: cx / (6 * a), cy: cy / (6 * a) };
}

/** Polygon opening (e.g. a lattice bay) as a PartHole, with centroid + bbox filled in. */
export function polyHole(points: Vec2[], layer: string): PartHole {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const c = polyAreaCentroid(points);
  return {
    shape: 'poly',
    cx: c.cx,
    cy: c.cy,
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
    layer,
    points,
  };
}
