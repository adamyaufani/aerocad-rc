import * as THREE from 'three';
import type { getWingStation3D } from '../geometry/stations';

/** Basis-change matrix: local u, v, w axes (world directions) + origin. Axes must be right-handed. */
export function frame(u: THREE.Vector3, v: THREE.Vector3, w: THREE.Vector3, origin: THREE.Vector3): THREE.Matrix4 {
  return new THREE.Matrix4().makeBasis(u, v, w).setPosition(origin);
}

export const X = new THREE.Vector3(1, 0, 0);
export const Y = new THREE.Vector3(0, 1, 0);
export const Z = new THREE.Vector3(0, 0, 1);
export const NEG = (v: THREE.Vector3) => v.clone().negate();

/** Former / firewall plane at fuselage station x: u = −Z (span), v = +Y (up), w = +X (aft). */
export function stationFrame(x: number, zc: number): THREE.Matrix4 {
  return frame(NEG(Z), Y, X, new THREE.Vector3(x, zc, 0));
}

/** Rib local (u, v, w) → world: u chordwise, v up, w span; washout twist about 25% chord. */
export function ribMatrix(st: ReturnType<typeof getWingStation3D>): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(st.xLE + 0.25 * st.chord, st.yBase, st.z)
    .multiply(new THREE.Matrix4().makeRotationZ(-st.twistRad))
    .multiply(new THREE.Matrix4().makeTranslation(-0.25 * st.chord, 0, 0));
}
