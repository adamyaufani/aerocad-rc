import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import {
  WINDSHIELD_FLANGE_MM,
  WINDSHIELD_T_MM,
  developWindshield,
  getWindshieldShape,
  windshieldFlatOutline,
  windshieldWarp,
} from '../geometry/windshield';
import { offsetPolygonRobust } from './clipper';
import type { StructuralPart } from './types';

/**
 * Cessna copies: the clear windshield (mika) as a kit part. Its outline is the exact development of
 * the bent sheet (geometry/windshield.ts) plus a glue overlap all round; the warp bends it back onto
 * the cowl crown, the deck line, the post and under the wing for 3D and W&B.
 */
export function buildWindshield(cfg: PlaneConfig): StructuralPart | null {
  const shape = getWindshieldShape(cfg);
  if (!shape) return null;
  const dev = developWindshield(shape);
  const exact = windshieldFlatOutline(dev);
  if (exact.length < 3) return null;
  const warp = windshieldWarp(dev, cfg);
  return {
    id: 'windshield',
    label: `Kaca Depan (mika 0,5 mm, potong + ${WINDSHIELD_FLANGE_MM} mm untuk lem)`,
    kind: 'fuse_sheet',
    material: 'pet_0_5mm',
    thicknessMm: WINDSHIELD_T_MM,
    outline: offsetPolygonRobust(exact, WINDSHIELD_FLANGE_MM),
    holes: [],
    instances: [new THREE.Matrix4()],
    warp: (local) => warp(local),
    warpStepMm: 6,
  };
}
