import * as THREE from 'three';
import { subtractPolygon, unionPolygons } from './parts/clipper';
import { pointInside, polyHole } from './parts/polygon';
import type { PartHole, StructuralPart, Vec2 } from './parts/types';
import type { AxisName, PlaneConfig, SketchItem, SketchSheet, SketchView } from './types';

/**
 * Hand-drawn sketches. A sheet is an orthographic view (two signed world axes) over a region picked
 * in the 3D viewport. Its items are either notes (spec only, exported) or cutouts, which are mapped
 * back onto a target part's flat (as-cut) outline and subtracted there, so 3D, templates and W&B
 * all see them like any other part feature.
 */

const AXES: Record<AxisName, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  '-x': new THREE.Vector3(-1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  '-y': new THREE.Vector3(0, -1, 0),
  z: new THREE.Vector3(0, 0, 1),
  '-z': new THREE.Vector3(0, 0, -1),
};

export function axisVec(a: AxisName): THREE.Vector3 {
  return AXES[a].clone();
}

/** Nearest signed world axis to a direction. */
export function snapAxis(v: THREE.Vector3, exclude: AxisName[] = []): AxisName {
  let best: AxisName = 'x';
  let bestD = -Infinity;
  for (const k of Object.keys(AXES) as AxisName[]) {
    if (exclude.some((e) => e.replace('-', '') === k.replace('-', ''))) continue;
    const d = AXES[k].dot(v);
    if (d > bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

/** Right, up and toward-viewer (depth) unit vectors of a view. */
export function viewBasis(view: SketchView): { R: THREE.Vector3; U: THREE.Vector3; D: THREE.Vector3 } {
  const R = axisVec(view.right);
  const U = axisVec(view.up);
  return { R, U, D: new THREE.Vector3().crossVectors(R, U) };
}

/** Indonesian name of a view, from where the viewer stands (right of the plane = −Z). */
export function viewLabel(view: SketchView): string {
  const { D } = viewBasis(view);
  const k = snapAxis(D);
  return (
    {
      z: 'Samping Kiri',
      '-z': 'Samping Kanan',
      y: 'Atas',
      '-y': 'Bawah',
      '-x': 'Depan',
      x: 'Belakang',
    } as Record<AxisName, string>
  )[k];
}

/** World → view (a, b, depth). */
export function toView(p: THREE.Vector3, view: SketchView): [number, number, number] {
  const { R, U, D } = viewBasis(view);
  return [p.dot(R), p.dot(U), p.dot(D)];
}

/** Local (u, v, w) → world for one copy of a part (its warp if bent, else its matrix). */
export function partLocalToWorld(part: StructuralPart, instance: number, u: number, v: number, w = 0): THREE.Vector3 {
  const p = new THREE.Vector3(u, v, w);
  if (part.warp) return part.warp(p, instance);
  return p.applyMatrix4(part.instances[instance]);
}

/** Unit normal (local +w) of a copy at a local point. */
function partNormal(part: StructuralPart, instance: number, u: number, v: number): THREE.Vector3 {
  const a = partLocalToWorld(part, instance, u, v, 0);
  const b = partLocalToWorld(part, instance, u, v, 1);
  return b.sub(a).normalize();
}

function bbox(pts: Vec2[]): [number, number, number, number] {
  let a0 = Infinity;
  let b0 = Infinity;
  let a1 = -Infinity;
  let b1 = -Infinity;
  for (const [a, b] of pts) {
    a0 = Math.min(a0, a);
    b0 = Math.min(b0, b);
    a1 = Math.max(a1, a);
    b1 = Math.max(b1, b);
  }
  return [a0, b0, a1, b1];
}

/** Insert points so no edge of a closed loop is longer than `step`. */
function subdivide(loop: Vec2[], step: number, closed = true): Vec2[] {
  const out: Vec2[] = [];
  const n = loop.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p = loop[i];
    const q = loop[(i + 1) % n];
    const k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
    for (let j = 0; j < k; j++) out.push([p[0] + ((q[0] - p[0]) * j) / k, p[1] + ((q[1] - p[1]) * j) / k]);
  }
  if (!closed && n) out.push(loop[n - 1]);
  return out;
}

/** A hole's closed loop in part-local coordinates. */
export function holeLoop(h: PartHole, seg = 28): Vec2[] {
  if (h.shape === 'poly' && h.points) return h.points;
  if (h.shape === 'round') {
    return Array.from({ length: seg }, (_, i) => {
      const t = (i / seg) * Math.PI * 2;
      return [h.cx + (h.w / 2) * Math.cos(t), h.cy + (h.h / 2) * Math.sin(t)] as Vec2;
    });
  }
  const x0 = h.cx - h.w / 2;
  const x1 = h.cx + h.w / 2;
  const y0 = h.cy - h.h / 2;
  const y1 = h.cy + h.h / 2;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export interface ProjectedPart {
  partId: string;
  instance: number;
  label: string;
  kind: StructuralPart['kind'];
  outline: Vec2[];
  holes: Vec2[][];
  /** Mean distance toward the viewer (larger = nearer). */
  depth: number;
  /** |part normal · view direction|: 1 = the part faces the view flat, 0 = seen edge-on. */
  facing: number;
  bbox: [number, number, number, number];
}

/** Every copy of a part drawn in a view (bent parts are sampled along their curve). */
export function projectPart(part: StructuralPart, view: SketchView): ProjectedPart[] {
  const { D } = viewBasis(view);
  const step = part.warp ? 8 : Infinity;
  const loopOf = (loop: Vec2[], k: number) =>
    (Number.isFinite(step) ? subdivide(loop, step) : loop).map(([u, v]) => {
      const [a, b] = toView(partLocalToWorld(part, k, u, v), view);
      return [a, b] as Vec2;
    });
  const out: ProjectedPart[] = [];
  const [u0, v0, u1, v1] = bbox(part.outline);
  for (let k = 0; k < part.instances.length; k++) {
    const outline = loopOf(part.outline, k);
    const holes = part.holes.map((h) => loopOf(holeLoop(h, 20), k));
    const c = partLocalToWorld(part, k, (u0 + u1) / 2, (v0 + v1) / 2);
    out.push({
      partId: part.id,
      instance: k,
      label: part.label,
      kind: part.kind,
      outline,
      holes,
      depth: c.dot(D),
      facing: Math.abs(partNormal(part, k, (u0 + u1) / 2, (v0 + v1) / 2).dot(D)),
      bbox: bbox(outline),
    });
  }
  return out;
}

/** Parts must face the view at least this squarely for a drawn cutout to map onto them. */
export const CUTOUT_MIN_FACING = 0.7;

/**
 * View point → part-local (u, v) on the mid-plane of one copy, by Newton iteration on the projection
 * (one step for flat parts, a few for bent ones). Null if the part is edge-on or it fails to converge.
 */
export function viewToLocal(part: StructuralPart, instance: number, view: SketchView, target: Vec2, guess?: Vec2): Vec2 | null {
  const proj = (u: number, v: number): Vec2 => {
    const [a, b] = toView(partLocalToWorld(part, instance, u, v), view);
    return [a, b];
  };
  let [u, v] = guess ?? coarseGuess(part, instance, view, target, proj);
  const h = 0.5;
  for (let it = 0; it < 12; it++) {
    const [a, b] = proj(u, v);
    const ra = target[0] - a;
    const rb = target[1] - b;
    if (Math.hypot(ra, rb) < 1e-4) return [u, v];
    const [au, bu] = proj(u + h, v);
    const [av, bv] = proj(u, v + h);
    const j11 = (au - a) / h;
    const j21 = (bu - b) / h;
    const j12 = (av - a) / h;
    const j22 = (bv - b) / h;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-6) return null;
    u += (j22 * ra - j12 * rb) / det;
    v += (-j21 * ra + j11 * rb) / det;
  }
  const [a, b] = proj(u, v);
  return Math.hypot(target[0] - a, target[1] - b) < 0.05 ? [u, v] : null;
}

function coarseGuess(part: StructuralPart, instance: number, _view: SketchView, target: Vec2, proj: (u: number, v: number) => Vec2): Vec2 {
  const [u0, v0, u1, v1] = bbox(part.outline);
  if (!part.warp) return [(u0 + u1) / 2, (v0 + v1) / 2];
  let best: Vec2 = [(u0 + u1) / 2, (v0 + v1) / 2];
  let bestD = Infinity;
  const N = 24;
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= 4; j++) {
      const u = u0 + ((u1 - u0) * i) / N;
      const v = v0 + ((v1 - v0) * j) / 4;
      const [a, b] = proj(u, v);
      const d = (a - target[0]) ** 2 + (b - target[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = [u, v];
      }
    }
  }
  void instance;
  return best;
}

/** Closed loop of a drawn item in view coordinates (null for lines and text). */
export function itemPolygon(item: SketchItem): Vec2[] | null {
  const p = item.points;
  if (item.shape === 'rect' && p.length >= 2) {
    const [a0, b0] = p[0];
    const [a1, b1] = p[1];
    if (Math.abs(a1 - a0) < 0.5 || Math.abs(b1 - b0) < 0.5) return null;
    return [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
  }
  if (item.shape === 'circle' && p.length >= 2) {
    const r = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
    if (r < 0.5) return null;
    const n = Math.max(24, Math.min(96, Math.round(r * 2)));
    return Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2;
      return [p[0][0] + r * Math.cos(t), p[0][1] + r * Math.sin(t)] as Vec2;
    });
  }
  if (item.shape === 'poly' && p.length >= 3) return p.map(([a, b]) => [a, b] as Vec2);
  return null;
}

/** A cutout item's polygon in the target part's local frame, or null when it can't be mapped. */
export function cutoutLocalPolygon(part: StructuralPart, sheet: SketchSheet, item: SketchItem): Vec2[] | null {
  const loop = itemPolygon(item);
  if (!loop) return null;
  const k = Math.min(Math.max(item.targetInstance ?? 0, 0), part.instances.length - 1);
  const [u0, v0, u1, v1] = bbox(part.outline);
  if (Math.abs(partNormal(part, k, (u0 + u1) / 2, (v0 + v1) / 2).dot(viewBasis(sheet.view).D)) < CUTOUT_MIN_FACING) return null;
  const out: Vec2[] = [];
  let guess: Vec2 | undefined;
  for (const pt of part.warp ? subdivide(loop, 4) : loop) {
    const uv = viewToLocal(part, k, sheet.view, pt, guess);
    if (!uv) return null;
    out.push(uv);
    guess = uv;
  }
  return out;
}

/** Holes overlapping `loop` are merged into it, so the part never carries overlapping openings. */
function mergeHoles(holes: PartHole[], loop: Vec2[]): PartHole[] {
  const [a0, b0, a1, b1] = bbox(loop);
  const keep: PartHole[] = [];
  const merge: Vec2[][] = [];
  for (const h of holes) {
    const hl = holeLoop(h);
    const [c0, d0, c1, d1] = bbox(hl);
    const overlaps = c0 < a1 && c1 > a0 && d0 < b1 && d1 > b0 && (hl.some((p) => pointInside(p, loop)) || loop.some((p) => pointInside(p, hl)));
    if (overlaps) merge.push(hl);
    else keep.push(h);
  }
  const merged = merge.length ? unionPolygons(loop, merge) : loop;
  return [...keep, polyHole(merged, 'SKETCH_CUT')];
}

/** Subtract one local cut polygon from a part (outline notch if it crosses the edge, else a hole). */
export function cutPart(part: StructuralPart, cut: Vec2[]): StructuralPart {
  const inside = cut.every((p) => pointInside(p, part.outline)) && !part.outline.some((p) => pointInside(p, cut));
  // Wholly inside: an opening
  if (inside) return { ...part, holes: mergeHoles(part.holes, cut) };
  const res = subtractPolygon(part.outline, cut);
  if (res.outline.length < 3) return part;
  let cutOutline = part.cutOutline;
  {
    // Crossed the edge: a notch; holes left outside the new outline go
    const outline = res.outline;
    let holes = part.holes.filter((h) => pointInside([h.cx, h.cy], outline));
    for (const extra of res.holes) holes = mergeHoles(holes, extra);
    if (cutOutline) {
      const rc = subtractPolygon(cutOutline, cut);
      if (rc.outline.length >= 3) cutOutline = rc.outline;
    }
    return { ...part, outline, cutOutline, holes };
  }
}

/** Apply every cutout of every sketch to the built parts (new part objects; unmatched parts untouched). */
export function applySketchCutouts(cfg: PlaneConfig, parts: StructuralPart[]): StructuralPart[] {
  const sheets = cfg.sketches;
  if (!sheets?.length) return parts;
  const byId = new Map<string, { sheet: SketchSheet; item: SketchItem }[]>();
  for (const sheet of sheets) {
    for (const item of sheet.items) {
      if (item.mode !== 'cutout' || !item.targetPartId) continue;
      const list = byId.get(item.targetPartId) ?? [];
      list.push({ sheet, item });
      byId.set(item.targetPartId, list);
    }
  }
  if (!byId.size) return parts;
  return parts.map((part) => {
    const cuts = byId.get(part.id);
    if (!cuts) return part;
    let p = part;
    for (const { sheet, item } of cuts) {
      const loop = cutoutLocalPolygon(part, sheet, item);
      if (loop) p = cutPart(p, loop);
    }
    return p;
  });
}

/**
 * A dimension's direction and value: horizontal or vertical when the two points are mostly along one
 * sheet axis (like a Fusion sketch dimension), else aligned.
 */
export function dimMeasure(item: SketchItem): { axis: 'h' | 'v' | 'a'; value: number } {
  const [p, q] = item.points;
  if (!p || !q) return { axis: 'a', value: 0 };
  const dx = Math.abs(q[0] - p[0]);
  const dy = Math.abs(q[1] - p[1]);
  if (dx >= 3 * dy) return { axis: 'h', value: dx };
  if (dy >= 3 * dx) return { axis: 'v', value: dy };
  return { axis: 'a', value: Math.hypot(dx, dy) };
}

export interface SnapHit {
  point: Vec2;
  anchor: { partId: string; instance: number; kind: 'corner' | 'edge' };
}

/**
 * Nearest part corner (preferred) or edge to `p` within `tol` (view mm), over projected parts drawn
 * nearest-last. Corners win over edges when both are in reach, like sketch snapping in a CAD tool.
 */
export function snapToParts(parts: ProjectedPart[], p: Vec2, tol: number): SnapHit | null {
  let corner: SnapHit | null = null;
  let cornerD = tol;
  let edge: SnapHit | null = null;
  let edgeD = tol;
  for (let i = parts.length - 1; i >= 0; i--) {
    const pp = parts[i];
    const [a0, b0, a1, b1] = pp.bbox;
    if (p[0] < a0 - tol || p[0] > a1 + tol || p[1] < b0 - tol || p[1] > b1 + tol) continue;
    for (const loop of [pp.outline, ...pp.holes]) {
      const n = loop.length;
      for (let k = 0; k < n; k++) {
        const s = loop[k];
        const t = loop[(k + 1) % n];
        const dc = Math.hypot(s[0] - p[0], s[1] - p[1]);
        // A real corner only: bent parts are sampled every few mm along straight-ish edges
        if (dc < cornerD && isCorner(loop, k)) {
          cornerD = dc;
          corner = { point: [s[0], s[1]], anchor: { partId: pp.partId, instance: pp.instance, kind: 'corner' } };
        }
        const ex = t[0] - s[0];
        const ey = t[1] - s[1];
        const len2 = ex * ex + ey * ey;
        if (len2 < 1e-9) continue;
        const u = Math.max(0, Math.min(1, ((p[0] - s[0]) * ex + (p[1] - s[1]) * ey) / len2));
        const q: Vec2 = [s[0] + ex * u, s[1] + ey * u];
        const de = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (de < edgeD) {
          edgeD = de;
          edge = { point: q, anchor: { partId: pp.partId, instance: pp.instance, kind: 'edge' } };
        }
      }
    }
  }
  return corner ?? edge;
}

/** Whether vertex k of a loop turns by more than ~20°. */
function isCorner(loop: Vec2[], k: number): boolean {
  const n = loop.length;
  const a = loop[(k - 1 + n) % n];
  const b = loop[k];
  const c = loop[(k + 1) % n];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const vx = c[0] - b[0];
  const vy = c[1] - b[1];
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu < 1e-6 || lv < 1e-6) return false;
  return (ux * vx + uy * vy) / (lu * lv) < Math.cos((20 * Math.PI) / 180);
}
