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

/** One merged, non-indexed BufferGeometry with every copy of every given part, extruded to thickness. */
export function buildPartsGeometry(parts: StructuralPart[]): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    if (part.outline.length < 3 || part.instances.length === 0) continue;
    const base = new THREE.ExtrudeGeometry(partToShape(part), {
      depth: part.thicknessMm,
      bevelEnabled: false,
      curveSegments: 20,
    });
    base.translate(0, 0, -part.thicknessMm / 2);
    base.deleteAttribute('uv');
    for (const inst of part.instances) pieces.push(base.clone().applyMatrix4(inst));
    base.dispose();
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
