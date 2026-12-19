import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { computeModel } from '../model';
import { buildPartsGeometry } from '../parts/partGeometry';
import { sliceRegion } from '../parts/clipper';
import type { PartHole, PartKind, StickPart, StructuralPart, Vec2 } from '../parts/types';
import { partCode } from './layout2d';

/**
 * STEP AP214 export of the kit as an assembly, for editing in Fusion 360 / other CAD.
 *
 * - Flat laser parts are exact B-rep solids: the outline and holes extruded to thickness. Smooth runs of
 *   the outline (airfoils, rounded corners) become one spline edge with one smooth side face, round
 *   holes real cylinders, everything else straight edges with planar sides. Each part is one component,
 *   defined in its own (u, v, w) frame, and each physical copy is an instance of it placed by the part's
 *   matrix (edit one rib, every copy follows).
 * - Bent parts (side walls, sheets, hatch skins) are smooth solids in world coordinates, one component
 *   per part: each face one extruded spline surface (smoothBentSolid). A bend of any other shape would
 *   fall back to flat slabs (bentSolid).
 * - Bought strips (LE/TE, aileron stock, stringers, struts, wire) have one face per side of their section,
 *   ruled along the whole length (stickSolid).
 * - Components are grouped under Sayap / Badan / Ekor / Strip (cut list).
 * Units mm; CAD Z-up, the same axes as the STL export: (x, y, z) three.js → (x, −z, y).
 */

type V3 = [number, number, number];

const toCad = (x: number, y: number, z: number): V3 => [x, -z, y];

function fmt(n: number): string {
  const v = Math.abs(n) < 5e-7 ? 0 : n;
  const s = v.toFixed(6).replace(/0+$/, '');
  return s === '-0.' ? '0.' : s;
}

/** STEP string literal (ISO 10303-21): '' for quotes, \X2\ hex for anything outside printable ASCII. */
function str(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "'") out += "''";
    else if (ch === '\\') out += '\\\\';
    else if (c >= 32 && c < 127) out += ch;
    else if (c <= 0xffff) out += `\\X2\\${c.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`;
    else out += '?';
  }
  return `'${out}'`;
}

const ref = (id: number) => `#${id}`;
const list = (ids: number[]) => `(${ids.map(ref).join(',')})`;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1));

/** Area vector of a loop (Newell): its direction is the loop's normal by the right-hand rule. */
function newell(pts: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return scale(n, 0.5);
}

class Writer {
  readonly lines: string[] = [];
  add(e: string): number {
    this.lines.push(`#${this.lines.length + 1}=${e};`);
    return this.lines.length;
  }
  private dirs = new Map<string, number>();
  dir(v: V3): number {
    const u = unit(v);
    const key = u.map((c) => fmt(c)).join(',');
    let id = this.dirs.get(key);
    if (id === undefined) {
      id = this.add(`DIRECTION('',(${key}))`);
      this.dirs.set(key, id);
    }
    return id;
  }
  point(p: V3): number {
    return this.add(`CARTESIAN_POINT('',(${p.map(fmt).join(',')}))`);
  }
  /** AXIS2_PLACEMENT_3D; xRef is made square to z. */
  axis(o: V3, z: V3, xRef: V3): number {
    const zu = unit(z);
    let x = sub(xRef, scale(zu, dot(xRef, zu)));
    if (len(x) < 1e-9) x = Math.abs(zu[0]) < 0.9 ? cross(zu, [1, 0, 0]) : cross(zu, [0, 1, 0]);
    return this.add(`AXIS2_PLACEMENT_3D('',${ref(this.point(o))},${ref(this.dir(zu))},${ref(this.dir(x))})`);
  }
  plane(o: V3, n: V3, xRef: V3): number {
    return this.add(`PLANE('',${ref(this.axis(o, n, xRef))})`);
  }
  vector(v: V3): number {
    return this.add(`VECTOR('',${ref(this.dir(v))},${fmt(len(v))})`);
  }
  /** B_SPLINE_CURVE_WITH_KNOTS of a spline whose control points `at` maps into CAD space. */
  curve(s: BSpline, at: (c: number[]) => V3): number {
    const { mults, knots } = knotLists(s.U);
    const pts = s.ctrl.map((c) => this.point(at(c)));
    return this.add(`B_SPLINE_CURVE_WITH_KNOTS('',${s.p},${list(pts)},.UNSPECIFIED.,.F.,.F.,${mults},${knots},.UNSPECIFIED.)`);
  }
  /** Ruled B-spline surface between two splines on the same knots: v = 0 on `a`, v = 1 on `b`. */
  ruled(a: BSpline, b: BSpline): number {
    const { mults, knots } = knotLists(a.U);
    const rows = a.ctrl.map((c, i) => `(${ref(this.point(c as V3))},${ref(this.point(b.ctrl[i] as V3))})`);
    return this.add(
      `B_SPLINE_SURFACE_WITH_KNOTS('',${a.p},1,(${rows.join(',')}),.UNSPECIFIED.,.F.,.F.,.F.,${mults},(2,2),${knots},(0.,1.),.UNSPECIFIED.)`,
    );
  }
}

// ---------------------------------------------------------------------------
// Cubic B-spline interpolation (Piegl & Tiller, The NURBS Book, A2.1/A2.2/A9.1)
// ---------------------------------------------------------------------------

/** A clamped B-spline: degree p, control points (any dimension), full knot vector U. */
interface BSpline {
  p: number;
  ctrl: number[][];
  U: number[];
}

/** Distinct knots and their multiplicities as STEP lists (knots equal as written are merged). */
function knotLists(U: number[]): { mults: string; knots: string } {
  const ks: string[] = [];
  const ms: number[] = [];
  for (const u of U) {
    const s = fmt(u);
    if (ks[ks.length - 1] === s) ms[ms.length - 1]++;
    else {
      ks.push(s);
      ms.push(1);
    }
  }
  return { mults: `(${ms.join(',')})`, knots: `(${ks.join(',')})` };
}

function findSpan(n: number, p: number, u: number, U: number[]): number {
  if (u >= U[n + 1]) return n;
  if (u <= U[p]) return p;
  let lo = p;
  let hi = n + 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (u < U[mid]) hi = mid;
    else lo = mid;
  }
  return lo;
}

function basisFuns(i: number, u: number, p: number, U: number[]): number[] {
  const N = [1];
  const left = [0];
  const right = [0];
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[i + 1 - j];
    right[j] = U[i + j] - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const tmp = N[r] / (right[r + 1] + left[j - r]);
      N[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    N[j] = saved;
  }
  return N;
}

function evalSpline(s: BSpline, u: number): number[] {
  const n = s.ctrl.length - 1;
  const span = findSpan(n, s.p, u, s.U);
  const N = basisFuns(span, u, s.p, s.U);
  const out = new Array<number>(s.ctrl[0].length).fill(0);
  for (let j = 0; j <= s.p; j++) {
    const c = s.ctrl[span - s.p + j];
    for (let d = 0; d < out.length; d++) out[d] += N[j] * c[d];
  }
  return out;
}

/** Cumulative chord length of a point run (its interpolation parameters). */
function chordParams(pts: number[][]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(...pts[i].map((c, d) => c - pts[i - 1][d])));
  return out;
}

/**
 * The cubic (lower degree for under 4 points) B-spline through every point at the given increasing
 * parameters, knots averaged. The collocation matrix is banded and totally positive, so it is solved
 * without pivoting.
 */
function interpolate(pts: number[][], params: number[]): BSpline {
  const n = pts.length - 1;
  const p = Math.min(3, n);
  const U: number[] = [];
  for (let i = 0; i <= p; i++) U.push(params[0]);
  for (let j = 1; j <= n - p; j++) {
    let s = 0;
    for (let i = j; i < j + p; i++) s += params[i];
    U.push(s / p);
  }
  for (let i = 0; i <= p; i++) U.push(params[n]);
  const K = 4;
  const A = Array.from({ length: n + 1 }, () => new Float64Array(2 * K + 1));
  const b = pts.map((q) => q.slice());
  for (let k = 0; k <= n; k++) {
    const span = findSpan(n, p, params[k], U);
    const N = basisFuns(span, params[k], p, U);
    for (let j = 0; j <= p; j++) {
      const c = span - p + j - k + K;
      if (c < 0 || c > 2 * K) throw new Error('B-spline interpolation: row outside the band');
      A[k][c] = N[j];
    }
  }
  const D = b[0].length;
  for (let i = 0; i <= n; i++) {
    const piv = A[i][K];
    for (let r = i + 1; r <= Math.min(n, i + K); r++) {
      const f = A[r][i - r + K] / piv;
      if (!f) continue;
      for (let c = i; c <= Math.min(n, i + K); c++) A[r][c - r + K] -= f * A[i][c - i + K];
      for (let d = 0; d < D; d++) b[r][d] -= f * b[i][d];
    }
  }
  const x = b.map((q) => q.slice());
  for (let i = n; i >= 0; i--) {
    for (let d = 0; d < D; d++) {
      let s = b[i][d];
      for (let c = i + 1; c <= Math.min(n, i + K); c++) s -= A[i][c - i + K] * x[c][d];
      x[i][d] = s / A[i][K];
    }
  }
  // Clamped ends pass through the end points exactly
  x[0] = pts[0].slice();
  x[n] = pts[n].slice();
  return { p, ctrl: x, U };
}

/**
 * Schoenberg's variation-diminishing cubic spline of f over [u0, u1], knots about h apart: control points
 * are f at the Greville abscissae, so it never overshoots (jumps and kinks in f are rounded off, not
 * rung), it is exact wherever f is linear, and its parameter stays u.
 */
function approximate(f: (u: number) => number[], u0: number, u1: number, h: number): BSpline {
  const p = 3;
  const spans = Math.max(1, Math.ceil((u1 - u0) / h));
  const U: number[] = [u0, u0, u0, u0];
  for (let i = 1; i < spans; i++) U.push(u0 + ((u1 - u0) * i) / spans);
  U.push(u1, u1, u1, u1);
  const ctrl = Array.from({ length: spans + p }, (_, i) => f((U[i + 1] + U[i + 2] + U[i + 3]) / 3));
  return { p, ctrl, U };
}

// ---------------------------------------------------------------------------
// Outline loops → straight edges and smooth runs
// ---------------------------------------------------------------------------

type Elem = { line: [Vec2, Vec2] } | { curve: Vec2[] };

/** A corner sharper than this (degrees) ends a smooth run. */
const RUN_TURN_DEG = 35;
/** Neighbouring corners both sharper than this (degrees) but turning opposite ways are a jog (a step), not a curve. */
const RUN_JOG_DEG = 12;
/** Neighbouring segments differing in length by more than this ratio end a smooth run. */
const RUN_RATIO = 2.5;
/** Segments longer than this (mm) are straight edges, never part of a curve. */
const RUN_LONG_MM = 15;

/**
 * A closed 2D loop split into edges: runs of three or more short segments joined at gentle corners
 * (airfoils, rounded corners, ellipses) become one curve, everything else stays straight (slots,
 * notches, long edges). Every loop gets at least two elements, so no edge closes on itself.
 */
function loopElements(pts: Vec2[]): Elem[] {
  const n = pts.length;
  const L = pts.map((p, i) => Math.hypot(pts[(i + 1) % n][0] - p[0], pts[(i + 1) % n][1] - p[1]));
  // Signed turn at each vertex (degrees, + to the left)
  const turn = pts.map((p1, i) => {
    const p0 = pts[(i + n - 1) % n];
    const p2 = pts[(i + 1) % n];
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const bx = p2[0] - p1[0];
    const by = p2[1] - p1[1];
    return (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
  });
  const jog = (i: number, j: number) => Math.abs(turn[i]) > RUN_JOG_DEG && Math.abs(turn[j]) > RUN_JOG_DEG && Math.sign(turn[i]) !== Math.sign(turn[j]);
  const brk: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    if (
      Math.abs(turn[i]) > RUN_TURN_DEG ||
      jog(a, i) ||
      jog(i, (i + 1) % n) ||
      Math.max(L[a], L[i]) > RUN_RATIO * Math.min(L[a], L[i]) ||
      L[a] > RUN_LONG_MM ||
      L[i] > RUN_LONG_MM
    )
      brk.push(i);
  }
  if (brk.length === 0) brk.push(0, n >> 1);
  else if (brk.length === 1) brk.push((brk[0] + (n >> 1)) % n);
  brk.sort((a, b) => a - b);
  const out: Elem[] = [];
  for (let j = 0; j < brk.length; j++) {
    const s = brk[j];
    const e = j + 1 < brk.length ? brk[j + 1] : brk[0] + n;
    if (e - s >= 3) {
      const run = Array.from({ length: e - s + 1 }, (_, i) => pts[(s + i) % n]);
      const a = run[0];
      const b = run[run.length - 1];
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const off = (q: Vec2) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / ab;
      if (ab > 1e-6 && run.every((q) => off(q) < 1e-4)) out.push({ line: [a, b] });
      else out.push(...fitRun(run, (Math.abs(turn[s % n]) * Math.PI) / 180, (Math.abs(turn[e % n]) * Math.PI) / 180));
    } else for (let i = s; i < e; i++) out.push({ line: [pts[i % n], pts[(i + 1) % n]] });
  }
  return out;
}

/**
 * One shell under construction: vertices merged by position, straight edges shared by the faces on
 * either side, and a use count per edge (a closed shell uses every edge once each way).
 */
class Shell {
  private verts = new Map<string, { id: number; p: V3 }>();
  private lines = new Map<string, { id: number; a: number }>();
  private use = new Map<number, { f: number; r: number }>();
  readonly faces: number[] = [];
  private w: Writer;
  constructor(w: Writer) {
    this.w = w;
  }

  vertex(p: V3): number {
    const key = p.map((c) => Math.round(c * 1e4)).join(',');
    let v = this.verts.get(key);
    if (!v) {
      v = { id: this.w.add(`VERTEX_POINT('',${ref(this.w.point(p))})`), p };
      this.verts.set(key, v);
    }
    return v.id;
  }
  private count(edge: number, forward: boolean) {
    const u = this.use.get(edge) ?? { f: 0, r: 0 };
    if (forward) u.f++;
    else u.r++;
    this.use.set(edge, u);
  }
  oriented(edge: number, forward: boolean): number {
    this.count(edge, forward);
    return this.w.add(`ORIENTED_EDGE('',*,*,${ref(edge)},${forward ? '.T.' : '.F.'})`);
  }
  /** Oriented straight edge pa → pb (null if the two ends merge). */
  line(pa: V3, pb: V3): number | null {
    const a = this.vertex(pa);
    const b = this.vertex(pb);
    if (a === b) return null;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    let e = this.lines.get(key);
    if (!e) {
      const d = sub(pb, pa);
      const vec = this.w.add(`VECTOR('',${ref(this.w.dir(d))},${fmt(len(d))})`);
      const ln = this.w.add(`LINE('',${ref(this.w.point(pa))},${ref(vec)})`);
      e = { id: this.w.add(`EDGE_CURVE('',${ref(a)},${ref(b)},${ref(ln)},.T.)`), a };
      this.lines.set(key, e);
    }
    return this.oriented(e.id, e.a === a);
  }
  /** Edge along an existing curve from pa to pb (arcs). */
  curveEdge(curve: number, pa: V3, pb: V3): number {
    return this.w.add(`EDGE_CURVE('',${ref(this.vertex(pa))},${ref(this.vertex(pb))},${ref(curve)},.T.)`);
  }
  face(surface: number, loops: number[][], sameSense = true) {
    const bounds = loops.map((oe, i) =>
      this.w.add(`${i === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${ref(this.w.add(`EDGE_LOOP('',${list(oe)})`))},.T.)`),
    );
    this.faces.push(this.w.add(`ADVANCED_FACE('',${list(bounds)},${ref(surface)},${sameSense ? '.T.' : '.F.'})`));
  }
  /** Planar face from loops (outer first, then holes), each in order. Skipped if it collapses. */
  polygon(loops: V3[][]) {
    const n = newell(loops[0]);
    if (len(n) < 1e-9) return;
    const bounds = loops
      .map((pts) => pts.map((p, i) => this.line(p, pts[(i + 1) % pts.length])).filter((e): e is number => e !== null))
      .filter((l) => l.length >= 3);
    if (!bounds.length) return;
    const o = loops[0][0];
    this.face(this.w.plane(o, n, sub(loops[0][1], o)), bounds);
  }
  get closed(): boolean {
    for (const u of this.use.values()) if (u.f !== 1 || u.r !== 1) return false;
    return this.faces.length > 0;
  }
  /** MANIFOLD_SOLID_BREP when closed, else a SHELL_BASED_SURFACE_MODEL (imports as a surface body). */
  finish(name: string): { id: number; solid: boolean } {
    if (this.closed) {
      const sh = this.w.add(`CLOSED_SHELL('',${list(this.faces)})`);
      return { id: this.w.add(`MANIFOLD_SOLID_BREP(${str(name)},${ref(sh)})`), solid: true };
    }
    const sh = this.w.add(`OPEN_SHELL('',${list(this.faces)})`);
    return { id: this.w.add(`SHELL_BASED_SURFACE_MODEL(${str(name)},(${ref(sh)}))`), solid: false };
  }
}

/**
 * A smooth run as one curve, unless the spline strays from a segment by more than that segment's own
 * arc would (its sagitta, L·θ/8 for the mean turn θ at its ends, plus a margin): that happens where an
 * arc runs into a straight edge. The worst such segment is then kept straight and the pieces either side refitted.
 */
function fitRun(run: Vec2[], turnStart: number, turnEnd: number): Elem[] {
  const m = run.length - 1;
  if (m < 3) return run.slice(1).map((b, i) => ({ line: [run[i], b] }));
  const prm = chordParams(run);
  const s = interpolate(run, prm);
  // Turn (radians) at each vertex; at the ends no more than at the next one in (a real corner there
  // says nothing about the curve)
  const turn = (i: number): number => {
    if (i <= 0) return Math.min(turnStart, turn(1));
    if (i >= m) return Math.min(turnEnd, turn(m - 1));
    const [p0, p1, p2] = [run[i - 1], run[i], run[i + 1]];
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const bx = p2[0] - p1[0];
    const by = p2[1] - p1[1];
    return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  };
  let worst = -1;
  let excess = 0;
  for (let i = 0; i < m; i++) {
    const [a, b] = [run[i], run[i + 1]];
    const L = prm[i + 1] - prm[i];
    const allowed = (1.25 * L * (turn(i) + turn(i + 1))) / 16 + 0.02;
    for (const f of [0.25, 0.5, 0.75]) {
      const q = evalSpline(s, prm[i] + L * f);
      const d = Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L - allowed;
      if (d > excess) {
        excess = d;
        worst = i;
      }
    }
  }
  if (worst < 0) return [{ curve: run }];
  return [
    ...fitRun(run.slice(0, worst + 1), turnStart, turn(worst)),
    { line: [run[worst], run[worst + 1]] },
    ...fitRun(run.slice(worst + 1), turn(worst + 1), turnEnd),
  ];
}

// ---------------------------------------------------------------------------
// Flat parts: exact extrusion
// ---------------------------------------------------------------------------

/** Vertices closer than this (mm) are merged: clipping leaves such slivers, and they would cut smooth runs apart. */
const MERGE_MM = 0.05;

function cleanLoop2(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > MERGE_MM) out.push(p);
  }
  while (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= MERGE_MM) out.pop();
  return out;
}

const area2 = (pts: Vec2[]) => pts.reduce((s, p, i) => {
  const q = pts[(i + 1) % pts.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0);

/** Loop with the given winding: +1 counter-clockwise (outline), −1 clockwise (holes). */
const wind = (pts: Vec2[], sign: 1 | -1) => (Math.sign(area2(pts)) === sign ? pts : pts.slice().reverse());

function holePolygon(h: PartHole): Vec2[] {
  if (h.shape === 'poly' && h.points) return h.points;
  if (h.shape === 'round') {
    const n = 32;
    return Array.from({ length: n }, (_, i): Vec2 => [h.cx + (h.w / 2) * Math.cos((2 * Math.PI * i) / n), h.cy + (h.h / 2) * Math.sin((2 * Math.PI * i) / n)]);
  }
  return [
    [h.cx - h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy + h.h / 2],
    [h.cx - h.w / 2, h.cy + h.h / 2],
  ];
}

/** The part as cut and glued (finished outline), extruded −t/2 … +t/2 along its w axis, in its own frame. */
function extrudedSolid(w: Writer, part: StructuralPart, name: string) {
  const z1 = part.thicknessMm / 2;
  const z0 = -z1;
  const sh = new Shell(w);
  const top: number[][] = [];
  const bot: number[][] = [];
  const up = w.vector([0, 0, z1 - z0]);
  const polyLoop = (pts: Vec2[]) => {
    const at = (p: Vec2, z: number): V3 => [p[0], p[1], z];
    const topL: (number | null)[] = [];
    const botL: (number | null)[] = [];
    // Side walls: outward normal is to the right of each edge (outline CCW, holes CW)
    for (const el of loopElements(pts)) {
      if ('line' in el) {
        const [a, b] = el.line;
        topL.push(sh.line(at(a, z1), at(b, z1)));
        botL.push(sh.line(at(b, z0), at(a, z0)));
        const loop = [sh.line(at(a, z0), at(b, z0)), sh.line(at(b, z0), at(b, z1)), sh.line(at(b, z1), at(a, z1)), sh.line(at(a, z1), at(a, z0))];
        const pl = w.plane([a[0], a[1], z0], [b[1] - a[1], a[0] - b[0], 0], [b[0] - a[0], b[1] - a[1], 0]);
        sh.face(pl, [loop.filter((e): e is number => e !== null)]);
      } else {
        // One smooth run: a spline edge top and bottom and one extruded side face between them
        const run = el.curve;
        const s = interpolate(run, chordParams(run));
        const ct = w.curve(s, (c) => [c[0], c[1], z1]);
        const cb = w.curve(s, (c) => [c[0], c[1], z0]);
        const a = run[0];
        const b = run[run.length - 1];
        const et = sh.curveEdge(ct, at(a, z1), at(b, z1));
        const eb = sh.curveEdge(cb, at(a, z0), at(b, z0));
        topL.push(sh.oriented(et, true));
        botL.push(sh.oriented(eb, false));
        const side = w.add(`SURFACE_OF_LINEAR_EXTRUSION('',${ref(cb)},${ref(up)})`);
        sh.face(side, [[sh.oriented(eb, true), sh.line(at(b, z0), at(b, z1))!, sh.oriented(et, false), sh.line(at(a, z1), at(a, z0))!]]);
      }
    }
    top.push(topL.filter((e): e is number => e !== null));
    bot.push(botL.reverse().filter((e): e is number => e !== null));
  };
  const circleLoop = (cx: number, cy: number, r: number) => {
    const circ = (z: number) => w.add(`CIRCLE('',${ref(w.axis([cx, cy, z], [0, 0, 1], [1, 0, 0]))},${fmt(r)})`);
    const ct = circ(z1);
    const cb = circ(z0);
    const p0t: V3 = [cx + r, cy, z1];
    const ppt: V3 = [cx - r, cy, z1];
    const p0b: V3 = [cx + r, cy, z0];
    const ppb: V3 = [cx - r, cy, z0];
    // Each circle in two half arcs (counter-clockwise about +w), so no edge is used twice in one loop
    const a1t = sh.curveEdge(ct, p0t, ppt);
    const a2t = sh.curveEdge(ct, ppt, p0t);
    const a1b = sh.curveEdge(cb, p0b, ppb);
    const a2b = sh.curveEdge(cb, ppb, p0b);
    top.push([sh.oriented(a2t, false), sh.oriented(a1t, false)]);
    bot.push([sh.oriented(a1b, true), sh.oriented(a2b, true)]);
    const cyl = w.add(`CYLINDRICAL_SURFACE('',${ref(w.axis([cx, cy, z0], [0, 0, 1], [1, 0, 0]))},${fmt(r)})`);
    // The hole's wall faces the axis: against the cylinder's normal
    sh.face(cyl, [[sh.oriented(a1t, true), sh.line(ppt, ppb)!, sh.oriented(a1b, false), sh.line(p0b, p0t)!]], false);
    sh.face(cyl, [[sh.oriented(a2t, true), sh.line(p0t, p0b)!, sh.oriented(a2b, false), sh.line(ppb, ppt)!]], false);
  };
  polyLoop(wind(cleanLoop2(part.outline), 1));
  for (const h of part.holes) {
    if (h.shape === 'round' && Math.abs(h.w - h.h) < 1e-6 && h.w > 0.2) circleLoop(h.cx, h.cy, h.w / 2);
    else {
      const pts = cleanLoop2(holePolygon(h));
      if (pts.length >= 3) polyLoop(wind(pts, -1));
    }
  }
  sh.face(w.plane([0, 0, z1], [0, 0, 1], [1, 0, 0]), top);
  sh.face(w.plane([0, 0, z0], [0, 0, -1], [1, 0, 0]), bot);
  return sh.finish(name);
}

// ---------------------------------------------------------------------------
// Faceted solids (world coordinates, already CAD Z-up)
// ---------------------------------------------------------------------------

/** Volume enclosed by faces (each: outer loop then holes); negative when they face inwards. */
function signedVolume(faces: V3[][][]): number {
  let v = 0;
  for (const f of faces) for (const loop of f) v += dot(loop[0], newell(loop)) / 3;
  return v;
}

/** A closed polyhedron from planar faces (loops), turned outward if it came in inside out. */
function facetedSolid(w: Writer, faces: V3[][][], name: string) {
  const fs = signedVolume(faces) < 0 ? faces.map((f) => f.map((l) => l.slice().reverse())) : faces;
  const sh = new Shell(w);
  for (const f of fs) sh.polygon(f);
  return sh.finish(name);
}

/** Triangles of a non-indexed three.js mesh as CAD faces. */
function meshFaces(pos: ArrayLike<number>, count: number): V3[][][] {
  const p = (i: number): V3 => toCad(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const faces: V3[][][] = [];
  for (let t = 0; t + 2 < count; t += 3) faces.push([[p(t), p(t + 1), p(t + 2)]]);
  return faces;
}

/** All points within 0.1 µm of one plane. */
function planar(pts: V3[]): boolean {
  if (pts.length <= 3) return true;
  const n = unit(newell(pts));
  return pts.every((q) => Math.abs(dot(sub(q, pts[0]), n)) < 1e-4);
}

/** A strip piece: section rings along its length → side quads (split if warped) and two end caps. */
function stickFaces(rings: THREE.Vector3[][]): V3[][][] {
  const R = rings.map((r) => r.map((p) => toCad(p.x, p.y, p.z)));
  const K = R[0].length;
  const faces: V3[][][] = [];
  for (let i = 0; i + 1 < R.length; i++)
    for (let k = 0; k < K; k++) {
      const kn = (k + 1) % K;
      const q = [R[i][k], R[i][kn], R[i + 1][kn], R[i + 1][k]];
      if (planar(q)) faces.push([q]);
      else faces.push([[q[0], q[1], q[2]]], [[q[0], q[2], q[3]]]);
    }
  const cap = (r: V3[]): V3[][][] => (planar(r) ? [[r]] : r.slice(1, -1).map((_, k) => [[r[0], r[k + 1], r[k + 2]]]));
  faces.push(...cap(R[0].slice().reverse()), ...cap(R[R.length - 1]));
  return faces;
}

/** Strips whose corners turn no more than this (degrees) at any ring run as one smooth face per side. */
const STRIP_SMOOTH_DEG = 15;

/**
 * A strip piece as a solid with one face per side of its section: each side runs the whole length as
 * one ruled surface through the section rings (cubic along the strip, or linear through sharp bends),
 * or a plane when it is flat. Rings that only continue a straight, linear taper are dropped first, so a
 * plain tapered strip has one bilinear face per side. Falls back to facets if it doesn't close.
 */

function stickSolid(w: Writer, rings: THREE.Vector3[][], name: string, onFacets: () => void) {
  const facets = () => {
    onFacets();
    return facetedSolid(w, stickFaces(rings), name);
  };
  let R = rings.map((r) => r.map((p) => toCad(p.x, p.y, p.z)));
  // Turned outward first: the facets' volume tells which way the section runs
  if (signedVolume(stickFaces(rings)) < 0) R = R.map((r) => r.slice().reverse());
  const keep = [R[0]];
  for (let i = 1; i + 1 < R.length; i++) {
    const [a, b, c] = [keep[keep.length - 1], R[i], R[i + 1]];
    const ac = sub(c[0], a[0]);
    const t = dot(sub(b[0], a[0]), ac) / (dot(ac, ac) || 1);
    const onLine = b.every((p, k) => len(sub(p, [0, 1, 2].map((d) => a[k][d] + (c[k][d] - a[k][d]) * t) as V3)) < 1e-4);
    if (!onLine) keep.push(b);
  }
  keep.push(R[R.length - 1]);
  R = keep;
  const K = R[0].length;
  const n = R.length;
  const sh = new Shell(w);
  // Along each corner: a line, or a spline through the rings on shared knots (from the centroid path).
  // Cubic where every corner runs on smoothly (CAD splits a face at each kink of a linear one: a
  // tapered strip would show a panel per rib bay), linear through real bends (the elevator wire).
  const centre = R.map((r) => scale(r.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3), 1 / K));
  const prm = chordParams(centre);
  const cosMax = Math.cos((STRIP_SMOOTH_DEG * Math.PI) / 180);
  const smooth = R.slice(1, -1).every((r, j) =>
    r.every((p, k) => {
      const a = sub(p, R[j][k]);
      const b = sub(R[j + 2][k], p);
      return dot(a, b) >= cosMax * len(a) * len(b);
    }),
  );
  const along = R[0].map((_, k): { s: BSpline; edge: number | null } => {
    const pts = R.map((r) => r[k]);
    const s: BSpline = smooth ? interpolate(pts, prm) : { p: 1, ctrl: pts, U: [prm[0], ...prm, prm[n - 1]] };
    if (n === 2) return { s, edge: null };
    return { s, edge: sh.curveEdge(w.curve(s, (c) => c as V3), R[0][k], R[n - 1][k]) };
  });
  const run = (k: number, forward: boolean): number => {
    const e = along[k].edge;
    if (e === null) return (forward ? sh.line(R[0][k], R[n - 1][k]) : sh.line(R[n - 1][k], R[0][k]))!;
    return sh.oriented(e, forward);
  };
  for (let k = 0; k < K; k++) {
    const kn = (k + 1) % K;
    const loop = [sh.line(R[0][k], R[0][kn]), run(kn, true), sh.line(R[n - 1][kn], R[n - 1][k]), run(k, false)];
    if (loop.some((e) => e === null)) return facets();
    const pts = R.flatMap((r) => [r[k], r[kn]]);
    if (planar(pts)) {
      const o = R[0][k];
      // Normal from the side's outline: across the section, then along the strip
      const nrm = newell([R[0][k], R[0][kn], R[n - 1][kn], R[n - 1][k]]);
      sh.face(w.plane(o, nrm, sub(R[0][kn], o)), [loop as number[]]);
    } else sh.face(w.ruled(along[k].s, along[kn].s), [loop as number[]], false);
  }
  for (const [ring, rev] of [
    [R[0], true],
    [R[n - 1], false],
  ] as const) {
    const pts = rev ? ring.slice().reverse() : ring;
    if (!planar(pts)) return facets();
    sh.polygon([pts]);
  }
  const body = sh.finish(name);
  return body.solid ? body : facets();
}

// ---------------------------------------------------------------------------
// Bent parts: flat slabs along u
// ---------------------------------------------------------------------------

/** Width of one flat slab of a bent part along its bend direction u (mm). */
const BEND_SLAB_MM = 10;

/**
 * Copy k of a bent (warped) part as a solid of flat slabs: the developed outline is cut across u every
 * ~10 mm, and inside each slab the bend is taken as linear between its two cut lines. The parts bend about
 * one direction with v straight across it (side walls, sheets, crown skins), so each slab's faces are
 * planar; any that aren't (within 0.1 µm) are split into triangles. Neighbouring slabs share their cut
 * line exactly, so the solid stays closed.
 */
function bentSolid(w: Writer, part: StructuralPart, k: number, name: string) {
  const outer = wind(cleanLoop2(part.outline), 1);
  const holes = part.holes.map((h) => wind(cleanLoop2(holePolygon(h)), -1)).filter((h) => h.length >= 3);
  const us = [outer, ...holes].flat().map((p) => p[0]);
  const uMin = Math.min(...us);
  const uMax = Math.max(...us);
  // Cut lines strictly inside, kept off every vertex (further than the loops' vertex merge, which would
  // otherwise pull a seam's end onto a nearby vertex on one side only), so an edge on a cut line is always
  // an inner seam
  const cuts = [uMin];
  const nSlab = Math.max(1, Math.round((uMax - uMin) / BEND_SLAB_MM));
  for (let i = 1; i < nSlab; i++) {
    let c = uMin + ((uMax - uMin) * i) / nSlab;
    while (us.some((u) => Math.abs(u - c) < 2 * MERGE_MM)) c += 0.0137;
    cuts.push(Math.round(c * 1000) / 1000);
  }
  cuts.push(uMax);
  const t2 = part.thicknessMm / 2;
  const q = new THREE.Vector3();
  const W = (u: number, v: number, z: number) => part.warp!(q.set(u, v, z), k).clone();
  const faces: V3[][][] = [];
  for (let s = 0; s + 1 < cuts.length; s++) {
    const ca = cuts[s];
    const cb = cuts[s + 1];
    const map = ([u, v]: Vec2, z: number): V3 => {
      const t = Math.min(1, Math.max(0, (u - ca) / (cb - ca)));
      const a = W(ca, v, z);
      const b = W(cb, v, z);
      return toCad((1 - t) * a.x + t * b.x, (1 - t) * a.y + t * b.y, (1 - t) * a.z + t * b.z);
    };
    const onCut = (p: Vec2) => (s > 0 && Math.abs(p[0] - ca) < 1e-6) || (s + 2 < cuts.length && Math.abs(p[0] - cb) < 1e-6);
    for (const piece of sliceRegion(outer, holes, s === 0 ? ca - 1 : ca, s + 2 === cuts.length ? cb + 1 : cb)) {
      const loops = [piece.outer, ...piece.holes].map(cleanLoop2).filter((l) => l.length >= 3);
      if (!loops.length) continue;
      for (const [z, flip] of [
        [t2, false],
        [-t2, true],
      ] as const) {
        const L = loops.map((l) => l.map((p) => map(p, z)));
        if (L.every(planar) && planar(L.flat())) faces.push(flip ? L.map((l) => l.slice().reverse()) : L);
        else {
          // Not flat enough: triangles, wound like the 2D outline (counter-clockwise)
          const tris = THREE.ShapeUtils.triangulateShape(
            loops[0].map(([u, v]) => new THREE.Vector2(u, v)),
            loops.slice(1).map((l) => l.map(([u, v]) => new THREE.Vector2(u, v))),
          );
          const pts = loops.flat();
          for (const tri of tris) {
            let [a, b, c] = tri.map((i) => pts[i]);
            if ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) < 0) [b, c] = [c, b];
            const T = [map(a, z), map(b, z), map(c, z)];
            faces.push([flip ? T.reverse() : T]);
          }
        }
      }
      // Side walls along the outline and the holes (not along the seams between slabs)
      for (const l of loops)
        for (let i = 0; i < l.length; i++) {
          const a = l[i];
          const b = l[(i + 1) % l.length];
          if (onCut(a) && onCut(b) && Math.abs(a[0] - b[0]) < 1e-6) continue;
          const quad = [map(a, -t2), map(b, -t2), map(b, t2), map(a, t2)];
          if (planar(quad)) faces.push([quad]);
          else faces.push([[quad[0], quad[1], quad[2]]], [[quad[0], quad[2], quad[3]]]);
        }
    }
  }
  return facetedSolid(w, faces, name);
}

/** Knot spacing (mm) of a bent part's face splines along its bend. */
const BEND_KNOT_MM = 4;
/** Sample spacing (mm) along a bent part's edges, halved locally until the edge keeps to its face within the tolerance. */
const BEND_SAMPLE_MM = 5;
const BEND_EDGE_TOL_MM = 1e-3;

/**
 * Copy k of a bent part as a smooth solid, when its bend has the shape of the side walls, tail sheets
 * and hatch skins: W(u, v, w) = C(u) + v·V + w·N(u), a curve C swept along one straight direction V,
 * with straight lines through the thickness. Then both faces are linear extrusions (along V) of one
 * spline each, C(u) ± t/2·N(u) interpolated against u; every edge is sampled on those splines, so it
 * lies on its face, and each side face is ruled between its top and bottom edge. Edges along v are
 * straight lines with a planar side. Returns null for any other bend (it is then built from slabs).
 */
function smoothBentSolid(w: Writer, part: StructuralPart, k: number, name: string) {
  const outer = wind(cleanLoop2(part.outline), 1);
  const holes = part.holes.map((h) => wind(cleanLoop2(holePolygon(h)), -1)).filter((h) => h.length >= 3);
  const all = [outer, ...holes].flat();
  const uMin = Math.min(...all.map((p) => p[0]));
  const uMax = Math.max(...all.map((p) => p[0]));
  const vMin = Math.min(...all.map((p) => p[1]));
  const vMax = Math.max(...all.map((p) => p[1]));
  const t2 = part.thicknessMm / 2;
  const q = new THREE.Vector3();
  const W = (u: number, v: number, z: number): V3 => {
    const r = part.warp!(q.set(u, v, z), k);
    return toCad(r.x, r.y, r.z);
  };
  const V = sub(W(uMin, 1, 0), W(uMin, 0, 0));
  const nu = Math.max(4, Math.ceil((uMax - uMin) / 5));
  for (let i = 0; i <= nu; i++) {
    const u = uMin + ((uMax - uMin) * i) / nu;
    const c = W(u, 0, 0);
    const N = scale(sub(W(u, 0, t2), W(u, 0, -t2)), 1 / (2 * t2));
    for (const v of [vMin, vMax])
      for (const z of [-t2, 0, t2]) {
        const pred: V3 = [c[0] + v * V[0] + z * N[0], c[1] + v * V[1] + z * N[1], c[2] + v * V[2] + z * N[2]];
        if (len(sub(W(u, v, z), pred)) > 1e-3) return null;
      }
    // Kept right-handed (a mirrored copy would turn the solid inside out)
    const dC = sub(W(Math.min(u + 0.5, uMax), 0, 0), W(Math.max(u - 0.5, uMin), 0, 0));
    if (dot(cross(dC, V), N) <= 0) return null;
  }

  const sh = new Shell(w);
  // The two faces' generating splines, parametrised by u itself
  // A warp is only meant for the part's own u range: the 1 mm margin is extended straight from the ends
  const Wx = (u: number, z: number): V3 => {
    const e = Math.min(Math.max(u, uMin), uMax);
    if (e === u) return W(u, 0, z);
    const d = u < uMin ? 0.5 : -0.5;
    const p0 = W(e, 0, z);
    return [0, 1, 2].map((i) => p0[i] + ((p0[i] - W(e + d, 0, z)[i]) * Math.abs(u - e)) / 0.5) as V3;
  };
  const C = (z: number) => approximate((u) => Wx(u, z), uMin - 1, uMax + 1, BEND_KNOT_MM);
  const Ct = C(t2);
  const Cb = C(-t2);
  const P = (s: BSpline, [u, v]: Vec2): V3 => {
    const c = evalSpline(s, u);
    return [c[0] + v * V[0], c[1] + v * V[1], c[2] + v * V[2]];
  };
  const along = w.vector(V);
  const topSurf = w.add(`SURFACE_OF_LINEAR_EXTRUSION('',${ref(w.curve(Ct, (c) => c as V3))},${ref(along)})`);
  const botSurf = w.add(`SURFACE_OF_LINEAR_EXTRUSION('',${ref(w.curve(Cb, (c) => c as V3))},${ref(along)})`);

  const top: number[][] = [];
  const bot: number[][] = [];
  for (const loop of [outer, ...holes]) {
    const topL: (number | null)[] = [];
    const botL: (number | null)[] = [];
    for (const el of loopElements(loop)) {
      const a = 'line' in el ? el.line[0] : el.curve[0];
      const b = 'line' in el ? el.line[1] : el.curve[el.curve.length - 1];
      if ('line' in el && Math.abs(a[0] - b[0]) < 1e-9) {
        // Straight along v: a ruling line on both faces, with a planar side
        topL.push(sh.line(P(Ct, a), P(Ct, b)));
        botL.push(sh.line(P(Cb, b), P(Cb, a)));
        sh.polygon([[P(Cb, a), P(Cb, b), P(Ct, b), P(Ct, a)]]);
        continue;
      }
      // The element in 2D at t ∈ [0, 1] (on its own spline when curved), ends exact
      let at2: (t: number) => Vec2;
      let ts: number[];
      if ('line' in el) {
        at2 = (t) => (t <= 0 ? a : t >= 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        const m = Math.max(3, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / BEND_SAMPLE_MM));
        ts = Array.from({ length: m + 1 }, (_, i) => i / m);
      } else {
        const prm = chordParams(el.curve);
        const L = prm[prm.length - 1];
        const s2 = interpolate(el.curve, prm.map((x) => x / L));
        at2 = (t) => (t <= 0 ? a : t >= 1 ? b : (evalSpline(s2, t) as Vec2));
        ts = [0];
        for (let j = 0; j + 1 < prm.length; j++) {
          const m = Math.max(1, Math.ceil((prm[j + 1] - prm[j]) / BEND_SAMPLE_MM));
          for (let i = 1; i <= m; i++) ts.push((prm[j] + ((prm[j + 1] - prm[j]) * i) / m) / L);
        }
      }
      // Edge splines through samples on the face splines, refined where they stray from the face
      const off = (sp: BSpline, X: V3, [u, v]: Vec2) => {
        const n = unit(cross(sub(evalSpline(sp, u + 0.01) as V3, evalSpline(sp, u - 0.01) as V3), V));
        return Math.abs(dot(sub(X, P(sp, [u, v])), n));
      };
      let T: BSpline;
      let B: BSpline;
      for (let round = 0; ; round++) {
        const q2 = ts.map(at2);
        const prm = chordParams(q2);
        T = interpolate(q2.map((p) => P(Ct, p)), prm);
        B = interpolate(q2.map((p) => P(Cb, p)), prm);
        if (round === 5) break;
        const next = [ts[0]];
        for (let i = 0; i + 1 < ts.length; i++) {
          const tm = (ts[i] + ts[i + 1]) / 2;
          const pm = (prm[i] + prm[i + 1]) / 2;
          const qm = at2(tm);
          if (off(Ct, evalSpline(T, pm) as V3, qm) > BEND_EDGE_TOL_MM || off(Cb, evalSpline(B, pm) as V3, qm) > BEND_EDGE_TOL_MM) next.push(tm);
          next.push(ts[i + 1]);
        }
        if (next.length === ts.length) break;
        ts = next;
      }
      const et = sh.curveEdge(w.curve(T, (c) => c as V3), P(Ct, a), P(Ct, b));
      const eb = sh.curveEdge(w.curve(B, (c) => c as V3), P(Cb, a), P(Cb, b));
      topL.push(sh.oriented(et, true));
      botL.push(sh.oriented(eb, false));
      sh.face(w.ruled(B, T), [[sh.oriented(eb, true), sh.line(P(Cb, b), P(Ct, b))!, sh.oriented(et, false), sh.line(P(Ct, a), P(Cb, a))!]]);
    }
    top.push(topL.filter((e): e is number => e !== null));
    bot.push(botL.reverse().filter((e): e is number => e !== null));
  }
  sh.face(topSurf, top, true);
  sh.face(botSurf, bot, false);
  return sh.finish(name);
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

const GROUPS: { name: string; kinds: PartKind[] }[] = [
  { name: 'Sayap', kinds: ['wing_rib', 'wing_joiner', 'wing_skin', 'wing_aileron', 'wing_flap', 'wing_servo', 'winglet', 'wing_tip'] },
  { name: 'Badan', kinds: ['former', 'firewall', 'fuse_side', 'fuse_sheet', 'fuse_keel', 'battery_tray', 'hardpoint'] },
  { name: 'Ekor', kinds: ['tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder'] },
];

/** A rigid placement (rotation + translation) from a part matrix, in CAD axes; null if not rigid. */
function rigidPlacement(m: THREE.Matrix4): { o: V3; z: V3; x: V3 } | null {
  const e = m.elements;
  const cols: V3[] = [0, 1, 2].map((c) => toCad(e[c * 4], e[c * 4 + 1], e[c * 4 + 2]));
  const ok =
    cols.every((c) => Math.abs(len(c) - 1) < 1e-6) &&
    Math.abs(dot(cols[0], cols[1])) < 1e-6 &&
    Math.abs(dot(cols[0], cols[2])) < 1e-6 &&
    Math.abs(dot(cols[1], cols[2])) < 1e-6 &&
    dot(cross(cols[0], cols[1]), cols[2]) > 0;
  return ok ? { o: toCad(e[12], e[13], e[14]), z: cols[2], x: cols[0] } : null;
}

export interface StepExport {
  text: string;
  stats: { components: number; instances: number; solids: number; surfaces: number; /** bent copies as smooth solids (rest: slabs) */ smooth: number; slabs: number; /** ids of the parts built from slabs */ slabParts: string[]; /** strip pieces left as facets */ stripFacets: number };
}

export function generateStep(cfg: PlaneConfig, fileName = 'aerocad.step'): StepExport {
  const w = new Writer();
  const stats = { components: 0, instances: 0, solids: 0, surfaces: 0, smooth: 0, slabs: 0, slabParts: [] as string[], stripFacets: 0 };
  const app = w.add(`APPLICATION_CONTEXT('automotive design')`);
  w.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${ref(app)})`);
  const pc = w.add(`PRODUCT_CONTEXT('',${ref(app)},'mechanical')`);
  const pdc = w.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${ref(app)},'design')`);
  const lu = w.add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const au = w.add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const su = w.add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const unc = w.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),${ref(lu)},'distance_accuracy_value','confusion accuracy')`);
  const ctx = w.add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${ref(unc)}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${ref(lu)},${ref(au)},${ref(su)}))REPRESENTATION_CONTEXT('3D','3D context, mm'))`,
  );

  interface Node {
    pd: number;
    rep: number;
    /** The rep's own origin placement (the child side of every instance transform) */
    origin: number;
  }
  const product = (name: string) => {
    const p = w.add(`PRODUCT(${str(name)},${str(name)},'',(${ref(pc)}))`);
    const pdf = w.add(`PRODUCT_DEFINITION_FORMATION('','',${ref(p)})`);
    const pd = w.add(`PRODUCT_DEFINITION('design','',${ref(pdf)},${ref(pdc)})`);
    const pds = w.add(`PRODUCT_DEFINITION_SHAPE('','',${ref(pd)})`);
    stats.components++;
    return { pd, pds };
  };
  const identity = () => w.axis([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  /** A component holding the given bodies (solids in an advanced B-rep rep, surfaces beside it). */
  const leaf = (name: string, bodies: { id: number; solid: boolean }[]): Node => {
    const { pd, pds } = product(name);
    const origin = identity();
    const solids = bodies.filter((b) => b.solid).map((b) => b.id);
    const surfaces = bodies.filter((b) => !b.solid).map((b) => b.id);
    stats.solids += solids.length;
    stats.surfaces += surfaces.length;
    const rep = w.add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${str(name)},${list([...solids, origin])},${ref(ctx)})`);
    w.add(`SHAPE_DEFINITION_REPRESENTATION(${ref(pds)},${ref(rep)})`);
    if (surfaces.length) {
      const srf = w.add(`MANIFOLD_SURFACE_SHAPE_REPRESENTATION(${str(name)},${list([...surfaces, identity()])},${ref(ctx)})`);
      w.add(`SHAPE_REPRESENTATION_RELATIONSHIP('','',${ref(rep)},${ref(srf)})`);
    }
    return { pd, rep, origin };
  };
  /** An assembly of child instances, each { node, placement in this assembly (CAD axes) }. */
  const assembly = (name: string, children: { node: Node; at: { o: V3; z: V3; x: V3 }; name: string }[]): Node => {
    const { pd, pds } = product(name);
    const origin = identity();
    const places = children.map((c) => w.axis(c.at.o, c.at.z, c.at.x));
    const rep = w.add(`SHAPE_REPRESENTATION(${str(name)},${list([origin, ...places])},${ref(ctx)})`);
    w.add(`SHAPE_DEFINITION_REPRESENTATION(${ref(pds)},${ref(rep)})`);
    children.forEach((c, i) => {
      const nauo = w.add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE(${str(`${i + 1}`)},${str(c.name)},'',${ref(pd)},${ref(c.node.pd)},$)`);
      const npds = w.add(`PRODUCT_DEFINITION_SHAPE('','',${ref(nauo)})`);
      const idt = w.add(`ITEM_DEFINED_TRANSFORMATION('','',${ref(c.node.origin)},${ref(places[i])})`);
      const rr = w.add(
        `(REPRESENTATION_RELATIONSHIP('','',${ref(c.node.rep)},${ref(rep)})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(${ref(idt)})SHAPE_REPRESENTATION_RELATIONSHIP())`,
      );
      w.add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(${ref(rr)},${ref(npds)})`);
      stats.instances++;
    });
    return { pd, rep, origin };
  };
  const AT_ORIGIN = { o: [0, 0, 0] as V3, z: [0, 0, 1] as V3, x: [1, 0, 0] as V3 };

  const { parts, sticks } = computeModel(cfg);
  const partNode = (part: StructuralPart) => {
    const name = `${partCode(part)} ${part.label}`;
    const out: { node: Node; at: { o: V3; z: V3; x: V3 }; name: string }[] = [];
    if (part.warp) {
      const bodies = part.instances.map((_, k) => {
        const inst = `${name}${part.instances.length > 1 ? ` #${k + 1}` : ''}`;
        let body: { id: number; solid: boolean } | null = null;
        try {
          body = smoothBentSolid(w, part, k, inst);
        } catch {
          body = null;
        }
        if (body?.solid) {
          stats.smooth++;
          return body;
        }
        stats.slabs++;
        if (!stats.slabParts.includes(part.id)) stats.slabParts.push(part.id);
        return bentSolid(w, part, k, inst);
      });
      out.push({ node: leaf(name, bodies), at: AT_ORIGIN, name });
      return out;
    }
    let flat: Node | null = null;
    part.instances.forEach((m, k) => {
      const at = rigidPlacement(m);
      const inst = `${name}${part.instances.length > 1 ? ` #${k + 1}` : ''}`;
      if (at) {
        flat ??= leaf(name, [extrudedSolid(w, part, name)]);
        out.push({ node: flat, at, name: inst });
      } else {
        // Not a rigid placement (never expected): bake this copy as a faceted solid in place
        const g = buildPartsGeometry([{ ...part, instances: [m] }]);
        const pos = g.getAttribute('position');
        out.push({ node: leaf(inst, [facetedSolid(w, meshFaces(pos.array, pos.count), inst)]), at: AT_ORIGIN, name: inst });
        g.dispose();
      }
    });
    return out;
  };
  const stickNode = (st: StickPart) => {
    const name = `${st.label} (${st.sectionLabel})`;
    const bodies = st.pieces.filter((r) => r.length >= 2).map((rings, k) => stickSolid(w, rings, `${name} #${k + 1}`, () => stats.stripFacets++));
    return bodies.length ? { node: leaf(name, bodies), at: AT_ORIGIN, name } : null;
  };

  const groups: { node: Node; at: typeof AT_ORIGIN; name: string }[] = [];
  const used = new Set<StructuralPart>();
  for (const g of [...GROUPS, { name: 'Lain-lain', kinds: [] as PartKind[] }]) {
    const mine = parts.filter((p) => !used.has(p) && (g.kinds.length ? g.kinds.includes(p.kind) : true) && p.outline.length >= 3);
    mine.forEach((p) => used.add(p));
    const children = mine.flatMap(partNode);
    if (children.length) groups.push({ node: assembly(g.name, children), at: AT_ORIGIN, name: g.name });
  }
  const strips = sticks.map(stickNode).filter((s): s is NonNullable<typeof s> => s !== null);
  if (strips.length) groups.push({ node: assembly('Strip & Stick (cut list)', strips), at: AT_ORIGIN, name: 'Strip & Stick (cut list)' });
  assembly(`AeroCAD ${cfg.name}`, groups);

  const now = new Date().toISOString().slice(0, 19);
  const text = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION((${str(`AeroCAD RC kit: ${cfg.name}`)}),'2;1');`,
    `FILE_NAME(${str(fileName)},${str(now)},(''),(''),'AeroCAD RC','AeroCAD RC','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;',
    ...w.lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
  return { text, stats };
}
