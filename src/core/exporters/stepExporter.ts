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
 * - Flat laser parts are exact B-rep solids: the outline and holes extruded to thickness, with round
 *   holes as real cylinders. Each part is one component, defined in its own (u, v, w) frame, and each
 *   physical copy is an instance of it placed by the part's matrix (edit one rib, every copy follows).
 * - Bent parts (side walls, sheets, crown skins) and bought strips (LE/TE, longerons, stringers,
 *   struts) are faceted solids (planar faces) in world coordinates, one component per part.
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

// ---------------------------------------------------------------------------
// Flat parts: exact extrusion
// ---------------------------------------------------------------------------

function cleanLoop2(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
  }
  while (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-3) out.pop();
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
  const polyLoop = (pts: Vec2[]) => {
    const n = pts.length;
    const at = (i: number, z: number): V3 => [pts[(i + n) % n][0], pts[(i + n) % n][1], z];
    top.push(pts.map((_, i) => sh.line(at(i, z1), at(i + 1, z1))).filter((e): e is number => e !== null));
    bot.push(pts.map((_, j) => sh.line(at(-j, z0), at(-j - 1, z0))).filter((e): e is number => e !== null));
    // Side walls: outward normal is to the right of each edge (outline CCW, holes CW)
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const loop = [sh.line(at(i, z0), at(i + 1, z0)), sh.line(at(i + 1, z0), at(i + 1, z1)), sh.line(at(i + 1, z1), at(i, z1)), sh.line(at(i, z1), at(i, z0))];
      const pl = w.plane([a[0], a[1], z0], [b[1] - a[1], a[0] - b[0], 0], [b[0] - a[0], b[1] - a[1], 0]);
      sh.face(pl, [loop.filter((e): e is number => e !== null)]);
    }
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
  // Cut lines strictly inside, kept off every vertex, so an edge on a cut line is always an inner seam
  const cuts = [uMin];
  const nSlab = Math.max(1, Math.round((uMax - uMin) / BEND_SLAB_MM));
  for (let i = 1; i < nSlab; i++) {
    let c = uMin + ((uMax - uMin) * i) / nSlab;
    while (us.some((u) => Math.abs(u - c) < 0.01)) c += 0.0137;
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

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

const GROUPS: { name: string; kinds: PartKind[] }[] = [
  { name: 'Sayap', kinds: ['wing_rib', 'wing_joiner', 'wing_aileron', 'wing_flap', 'wing_servo'] },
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
  stats: { components: number; instances: number; solids: number; surfaces: number };
}

export function generateStep(cfg: PlaneConfig, fileName = 'aerocad.step'): StepExport {
  const w = new Writer();
  const stats = { components: 0, instances: 0, solids: 0, surfaces: 0 };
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
      const bodies = part.instances.map((_, k) => bentSolid(w, part, k, `${name}${part.instances.length > 1 ? ` #${k + 1}` : ''}`));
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
    const bodies = st.pieces.filter((r) => r.length >= 2).map((rings, k) => facetedSolid(w, stickFaces(rings), `${name} #${k + 1}`));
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
