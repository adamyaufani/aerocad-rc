import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { StructuralPart } from './types';

// ---------------------------------------------------------------------------
// 3D: extrude the exact cut outlines
// ---------------------------------------------------------------------------

export function partToShape(part: StructuralPart): THREE.Shape {
  const shape = new THREE.Shape(part.outline.map(([u, v]) => new THREE.Vector2(u, v)));
  for (const h of part.holes) {
    const path = new THREE.Path();
    if (h.shape === 'poly' && h.points) {
      path.setFromPoints(h.points.map(([u, v]) => new THREE.Vector2(u, v)));
      path.closePath();
    } else if (h.shape === 'round') {
      path.absellipse(h.cx, h.cy, h.w / 2, h.h / 2, 0, Math.PI * 2, true, 0);
    } else {
      path.moveTo(h.cx - h.w / 2, h.cy - h.h / 2);
      path.lineTo(h.cx - h.w / 2, h.cy + h.h / 2);
      path.lineTo(h.cx + h.w / 2, h.cy + h.h / 2);
      path.lineTo(h.cx + h.w / 2, h.cy - h.h / 2);
      path.closePath();
    }
    shape.holes.push(path);
  }
  return shape;
}

/** Longest u-extent of a triangle on a warped (bent) part, so the bend stays smooth. */
const WARP_STEP_MM = 8;

/**
 * Non-indexed triangle positions, with every triangle sliced at u = k·step. Slicing on a fixed grid
 * (instead of splitting edges) keeps neighbouring triangles watertight after the bend is applied.
 */
function splitAlongU(geo: THREE.BufferGeometry, step: number): number[] {
  const src = (geo.index ? geo.toNonIndexed() : geo).getAttribute('position');
  type P = [number, number, number];
  const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  /** Keep the part of a convex polygon with sign·(u − cut) ≥ 0. */
  const clip = (poly: P[], cut: number, sign: 1 | -1): P[] => {
    const res: P[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = sign * (a[0] - cut);
      const db = sign * (b[0] - cut);
      if (da >= 0) res.push(a);
      if ((da >= 0) !== (db >= 0)) res.push(lerp(a, b, da / (da - db)));
    }
    return res;
  };
  const out: number[] = [];
  for (let i = 0; i < src.count; i += 3) {
    const tri: P[] = [0, 1, 2].map((j) => [src.getX(i + j), src.getY(i + j), src.getZ(i + j)] as P);
    const us = tri.map((p) => p[0]);
    const k0 = Math.floor(Math.min(...us) / step);
    const k1 = Math.max(k0 + 1, Math.ceil(Math.max(...us) / step));
    for (let k = k0; k < k1; k++) {
      const piece = clip(clip(tri, k * step, 1), (k + 1) * step, -1);
      for (let j = 1; j + 1 < piece.length; j++) out.push(...piece[0], ...piece[j], ...piece[j + 1]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Flat-geometry cache: most edits leave most parts unchanged, and the expensive work (triangulating
// an outline with dozens of holes, then slicing it for the bend) depends only on the part's shape.
// Instance matrices and warps are applied fresh on every build, so they never need to match.
// ---------------------------------------------------------------------------

interface FlatGeometry {
  /** Extruded part, centred on w = 0. Never handed out: callers get clones. */
  base: THREE.BufferGeometry;
  /**
   * `base` sliced along u for bending (built on first use by a warped part), as unique vertices plus
   * a triangle index: each vertex is shared by several triangles, so the bend runs once per vertex.
   */
  split?: { verts: Float64Array; index: Uint32Array };
}

/** Indexes a non-indexed triangle soup, merging bit-identical positions. */
function indexPositions(flat: number[]): { verts: Float64Array; index: Uint32Array } {
  const ids = new Map<string, number>();
  const verts: number[] = [];
  const index = new Uint32Array(flat.length / 3);
  for (let i = 0; i < flat.length; i += 3) {
    const key = `${flat[i]},${flat[i + 1]},${flat[i + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      ids.set(key, id);
      verts.push(flat[i], flat[i + 1], flat[i + 2]);
    }
    index[i / 3] = id;
  }
  return { verts: Float64Array.from(verts), index };
}

const FLAT_CACHE = new Map<string, FlatGeometry>();
const FLAT_CACHE_MAX = 500;
const keyNum = (x: number) => Math.round(x * 1e4);

/** Everything the flat extrusion depends on: thickness, outline and holes. */
export function partShapeKey(part: StructuralPart): string {
  const pts = (ps: readonly (readonly [number, number])[]) => ps.map(([u, v]) => `${keyNum(u)},${keyNum(v)}`).join(' ');
  const holes = part.holes.map((h) =>
    h.shape === 'poly' && h.points ? `p${pts(h.points)}` : `${h.shape[0]}${keyNum(h.cx)},${keyNum(h.cy)},${keyNum(h.w)},${keyNum(h.h)}`,
  );
  return `${keyNum(part.thicknessMm)}|${pts(part.outline)}|${holes.join(';')}`;
}

function flatGeometry(part: StructuralPart): FlatGeometry {
  const key = partShapeKey(part);
  const hit = FLAT_CACHE.get(key);
  if (hit) {
    // Re-insert so the map's order stays least-recently-used first
    FLAT_CACHE.delete(key);
    FLAT_CACHE.set(key, hit);
    return hit;
  }
  const base = new THREE.ExtrudeGeometry(partToShape(part), {
    depth: part.thicknessMm,
    bevelEnabled: false,
    curveSegments: 20,
  });
  base.translate(0, 0, -part.thicknessMm / 2);
  base.deleteAttribute('uv');
  const entry: FlatGeometry = { base };
  FLAT_CACHE.set(key, entry);
  if (FLAT_CACHE.size > FLAT_CACHE_MAX) {
    const [oldKey, old] = FLAT_CACHE.entries().next().value!;
    FLAT_CACHE.delete(oldKey);
    old.base.dispose();
  }
  return entry;
}

/** Empty the flat-geometry cache (tests: start from a known size, below the LRU cap). */
export function clearPartGeometryCache(): void {
  FLAT_CACHE.clear();
}

/** Number of cached flat part geometries (for tests). */
export function partGeometryCacheSize(): number {
  return FLAT_CACHE.size;
}

/** One merged, non-indexed BufferGeometry with every copy of every given part, extruded to thickness. */
export function buildPartsGeometry(parts: StructuralPart[]): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    if (part.outline.length < 3 || part.instances.length === 0) continue;
    const flatGeo = flatGeometry(part);
    part.instances.forEach((inst, k) => {
      if (part.warp) {
        const warp = part.warp;
        const stepMm = part.warpStepMm ?? WARP_STEP_MM;
        flatGeo.split ??= indexPositions(splitAlongU(flatGeo.base, stepMm));
        const { verts, index } = flatGeo.split;
        const bent = new Float64Array(verts.length);
        const p = new THREE.Vector3();
        for (let i = 0; i < verts.length; i += 3) {
          const q = warp(p.set(verts[i], verts[i + 1], verts[i + 2]), k);
          bent[i] = q.x;
          bent[i + 1] = q.y;
          bent[i + 2] = q.z;
        }
        // Back to a non-indexed soup so the normals stay per face, as before
        const flat = new Float32Array(index.length * 3);
        for (let j = 0; j < index.length; j++) {
          const v = index[j] * 3;
          flat[j * 3] = bent[v];
          flat[j * 3 + 1] = bent[v + 1];
          flat[j * 3 + 2] = bent[v + 2];
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(flat, 3));
        g.computeVertexNormals();
        pieces.push(g);
      } else pieces.push(flatGeo.base.clone().applyMatrix4(inst));
    });
  }
  if (pieces.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    return empty;
  }
  const merged = mergeGeometries(pieces.map((g) => (g.index ? g.toNonIndexed() : g)), false) ?? new THREE.BufferGeometry();
  for (const g of pieces) g.dispose();
  return merged;
}

/**
 * Feature-edge lines of a part, for the selection highlight. Warped (bent) parts take their edges from
 * the flat extrusion and bend the lines afterwards: edges of the bent mesh itself pick up hairline
 * "creases" along its long, thin triangles, whose normals get noisy once the sheet is bent.
 */
export function buildPartEdgesGeometry(part: StructuralPart, threshold = 25): THREE.BufferGeometry {
  const edges = new THREE.EdgesGeometry(flatGeometry(part).base, threshold);
  const src = edges.getAttribute('position');
  const out: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  part.instances.forEach((inst, k) => {
    for (let i = 0; i < src.count; i += 2) {
      a.fromBufferAttribute(src, i);
      b.fromBufferAttribute(src, i + 1);
      if (!part.warp) {
        const qa = a.clone().applyMatrix4(inst);
        const qb = b.clone().applyMatrix4(inst);
        out.push(qa.x, qa.y, qa.z, qb.x, qb.y, qb.z);
        continue;
      }
      // Subdivide along u so the line follows the bend
      const n = Math.max(1, Math.ceil(Math.abs(b.x - a.x) / (part.warpStepMm ?? WARP_STEP_MM)));
      let prev = part.warp(a.clone(), k);
      for (let j = 1; j <= n; j++) {
        const next = part.warp(p.lerpVectors(a, b, j / n).clone(), k);
        out.push(prev.x, prev.y, prev.z, next.x, next.y, next.z);
        prev = next;
      }
    }
  });
  edges.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}
