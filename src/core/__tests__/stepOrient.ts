type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * For every face of a STEP file: does its outer loop run counter-clockwise about the face's normal
 * (surface normal, flipped when same_sense is .F.)? Returns the faces that don't, by surface type.
 * Cylinders are skipped (their two half faces have degenerate vertex loops).
 */
export function misorientedFaces(text: string): { total: number; bad: string[] } {
  const ent = new Map<number, string>();
  for (const l of text.split('\n')) {
    const m = l.match(/^#(\d+)=(.*);$/);
    if (m) ent.set(+m[1], m[2]);
  }
  const refs = (s: string) => [...s.matchAll(/#(\d+)/g)].map((m) => +m[1]);
  const pt = (id: number): V => {
    const m = ent.get(id)!.match(/CARTESIAN_POINT\('',\(([^)]*)\)\)/)!;
    return m[1].split(',').map(Number) as V;
  };
  const dirOf = (id: number): V => ent.get(id)!.match(/\(([^()]*)\)\)$/)![1].split(',').map(Number) as V;
  const vertex = (id: number) => pt(refs(ent.get(id)!)[0]);
  /** Points along an oriented edge, start to end */
  const edgePts = (oe: number): V[] => {
    const o = ent.get(oe)!;
    const fwd = o.endsWith('.T.)');
    const ec = ent.get(refs(o)[0])!;
    const [va, vb, curve] = refs(ec);
    const c = ent.get(curve)!;
    let pts: V[];
    if (c.startsWith('B_SPLINE_CURVE')) {
      const inner = c.slice(c.indexOf(',(') + 2, c.indexOf(')'));
      pts = refs(inner).map(pt);
    } else pts = [vertex(va), vertex(vb)];
    return fwd ? pts : pts.reverse();
  };
  const newell = (pts: V[]): V => {
    const n: V = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return n;
  };
  const surfNormal = (id: number): V | null => {
    const s = ent.get(id)!;
    if (s.startsWith('PLANE')) return dirOf(refs(ent.get(refs(s)[0])!)[1]);
    if (s.startsWith('SURFACE_OF_LINEAR_EXTRUSION')) {
      const [curve, vec] = refs(s);
      const c = ent.get(curve)!;
      const cp = refs(c.slice(c.indexOf(',(') + 2, c.indexOf(')'))).map(pt);
      const i = cp.length >> 1;
      const t = sub(cp[Math.min(cp.length - 1, i + 1)], cp[Math.max(0, i - 1)]);
      return cross(t, dirOf(refs(ent.get(vec)!)[0]));
    }
    if (s.startsWith('B_SPLINE_SURFACE')) {
      const rows = [...s.matchAll(/\(#(\d+),#(\d+)\)/g)].map((m) => [pt(+m[1]), pt(+m[2])]);
      const i = rows.length >> 1;
      const du = sub(rows[Math.min(rows.length - 1, i + 1)][0], rows[Math.max(0, i - 1)][0]);
      return cross(du, sub(rows[i][1], rows[i][0]));
    }
    return null;
  };
  let total = 0;
  const bad: string[] = [];
  for (const [, e] of ent) {
    if (!e.startsWith('ADVANCED_FACE')) continue;
    const r = refs(e);
    const surf = r[r.length - 1];
    const n = surfNormal(surf);
    if (!n) continue;
    const sense = e.endsWith('.T.)') ? 1 : -1;
    const outer = r.slice(0, -1).find((b) => ent.get(b)!.startsWith('FACE_OUTER_BOUND'))!;
    const loop = ent.get(refs(ent.get(outer)!)[0])!;
    const pts = refs(loop).flatMap(edgePts);
    total++;
    if (sense * dot(newell(pts), n) <= 0) bad.push(ent.get(surf)!.slice(0, 30));
  }
  return { total, bad };
}
