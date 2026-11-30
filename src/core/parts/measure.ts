import * as THREE from 'three';
import { getMaterial } from '../materials/materials';
import { polyAreaCentroid } from './polygon';
import type { StructuralPart } from './types';

/** Net face area (outline minus holes, mm²) and its centroid in local (u, v). */
export function partAreaCentroid(part: StructuralPart): { area: number; cu: number; cv: number } {
  const o = polyAreaCentroid(part.outline);
  let area = o.area;
  let mu = o.area * o.cx;
  let mv = o.area * o.cy;
  for (const h of part.holes) {
    const ha =
      h.shape === 'poly' && h.points
        ? polyAreaCentroid(h.points).area
        : h.shape === 'round'
          ? Math.PI * (h.w / 2) * (h.h / 2)
          : h.w * h.h;
    area -= ha;
    mu -= ha * h.cx;
    mv -= ha * h.cy;
  }
  area = Math.max(0, area);
  return area > 0 ? { area, cu: mu / area, cv: mv / area } : { area: 0, cu: o.cx, cv: o.cy };
}

/** Total mass (g) of all copies and the mass-weighted world X of their centroids. */
export function partsMass(parts: StructuralPart[]): { massG: number; xMm: number } {
  let m = 0;
  let mx = 0;
  for (const p of parts) {
    const mat = getMaterial(p.material);
    const { area, cu, cv } = partAreaCentroid(p);
    const each = area * p.thicknessMm * mat.densityKgM3 * 1e-6;
    for (const [k, inst] of p.instances.entries()) {
      const c = new THREE.Vector3(cu, cv, 0);
      const x = (p.warp ? p.warp(c, k) : c.applyMatrix4(inst)).x;
      m += each;
      mx += each * x;
    }
  }
  return { massG: m, xMm: m > 0 ? mx / m : 0 };
}
