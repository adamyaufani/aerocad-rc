import type { AircraftMeshes } from '../geometry/aircraftGeometry';
import { buildNacelle3D, isPrint3DNacelle } from '../parts/nacelle3d';
import { buildCowl3D, isPrint3DCowl } from '../parts/cowl3d';
import type { PlaneConfig } from '../types';

/**
 * Generates a Binary STL ArrayBuffer directly from the parametric 3D aircraft triangles (units: mm).
 * Converts Three.js Y-up (X, Y, Z) -> standard CAD Z-up (X, Z, Y) so it opens upright in Fusion 360 & Slicers.
 */
export function generateBinarySTL(
  cfg: PlaneConfig,
  meshes: AircraftMeshes,
  mode: 'full' | 'skeleton' = 'full'
): ArrayBuffer {
  const extraTris: Float32Array[] = [];
  if (isPrint3DNacelle(cfg)) {
    for (const side of [-1, 1] as const) {
      const nac = buildNacelle3D(cfg, side);
      if (!nac) continue;
      const shellArr = nac.worldGeometry.getAttribute('position')?.array as Float32Array | undefined;
      if (shellArr && shellArr.length > 0) extraTris.push(new Float32Array(shellArr));
      const fwArr = nac.firewallMount?.worldGeometry.getAttribute('position')?.array as Float32Array | undefined;
      if (fwArr && fwArr.length > 0) extraTris.push(new Float32Array(fwArr));
      nac.worldGeometry.dispose();
      nac.firewallMount?.worldGeometry.dispose();
    }
  }
  if (isPrint3DCowl(cfg)) {
    const cowl = buildCowl3D(cfg);
    if (cowl) {
      const cowlArr = cowl.worldGeometry.getAttribute('position')?.array as Float32Array | undefined;
      if (cowlArr && cowlArr.length > 0) extraTris.push(new Float32Array(cowlArr));
      cowl.worldGeometry.dispose();
    }
  }

  const srcA = meshes.skeletonTriangles;
  const srcB = mode === 'full' ? meshes.skinTriangles : new Float32Array(0);
  const extraFloats = extraTris.reduce((s, a) => s + a.length, 0);
  const totalFloats = srcA.length + srcB.length + extraFloats;
  const triCount = Math.floor(totalFloats / 9);

  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);

  const header = `AeroCAD RC ${cfg.name} (${cfg.planeType}) WS${cfg.wingspan}mm`;
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  const writeBuffer = (arr: Float32Array) => {
    for (let i = 0; i + 8 < arr.length; i += 9) {
      // Map Three.js (x, yUp, zSpan) -> CAD Z-up (x, -zSpan, yUp)
      const ax = arr[i],     ay = -arr[i + 2], az = arr[i + 1];
      const bx = arr[i + 3], by = -arr[i + 5], bz = arr[i + 4];
      const cx = arr[i + 6], cy = -arr[i + 8], cz = arr[i + 7];

      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      view.setFloat32(offset, nx, true); offset += 4;
      view.setFloat32(offset, ny, true); offset += 4;
      view.setFloat32(offset, nz, true); offset += 4;

      view.setFloat32(offset, ax, true); offset += 4;
      view.setFloat32(offset, ay, true); offset += 4;
      view.setFloat32(offset, az, true); offset += 4;

      view.setFloat32(offset, bx, true); offset += 4;
      view.setFloat32(offset, by, true); offset += 4;
      view.setFloat32(offset, bz, true); offset += 4;

      view.setFloat32(offset, cx, true); offset += 4;
      view.setFloat32(offset, cy, true); offset += 4;
      view.setFloat32(offset, cz, true); offset += 4;

      view.setUint16(offset, 0, true); offset += 2;
    }
  };

  writeBuffer(srcA);
  if (srcB.length > 0) writeBuffer(srcB);
  for (const arr of extraTris) writeBuffer(arr);
  return buf;
}
