import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { getWingStation3D, getWingletStation, wingletProfile } from '../geometry/stations';
import { X, Y, Z, frame } from './frames';
import { roundCorners } from './clipper';
import type { StructuralPart, Vec2 } from './types';

/**
 * Winglets as kit parts: one flat sheet (tail material: balsa for the built-up kit, foam for the hybrid)
 * standing on the wing at the tips or near the body (getWingletStation), same profile as the 3D skin.
 * Local u = world x, v = world y; one copy per side.
 */
export function buildWinglets(cfg: PlaneConfig): StructuralPart[] {
  if (!cfg.hasWinglets || cfg.wingletHeight <= 10) return [];
  const wl = getWingletStation(cfg);
  const st = getWingStation3D(cfg, wl.u, 1, null, false);
  const pts = wingletProfile(cfg, st) as Vec2[];
  const rounded = roundCorners(pts, 4);
  const material = cfg.materials.tail;
  return [
    {
      id: 'winglet',
      label: wl.root ? 'Sirip Sayap (dekat body)' : 'Winglet',
      kind: 'winglet',
      material,
      thicknessMm: getMaterial(material).thicknessMm,
      outline: rounded.length >= 3 ? rounded : pts,
      holes: [],
      instances: [-1, 1].map((side) => frame(X, Y, Z, new THREE.Vector3(0, 0, side * st.z))),
    },
  ];
}
