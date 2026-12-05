import type { PlaneConfig } from './types';
import { buildStickParts, buildStructuralParts, type StickPart, type StructuralPart } from './parts/structuralParts';
import { wingletPinSticks } from './parts/winglet';
import { joinTubeSticks } from './parts/sparJoin';

/**
 * Shared, memoised airframe model for one config.
 *
 * The store replaces the config object on every edit, so a WeakMap keyed by that object gives each
 * edit exactly one build of the parts and strip stock, reused by W&B, the 3D meshes and the cutting
 * template. Results are shared: treat them as read-only (copy before changing a part).
 */
export interface AirframeModel {
  parts: StructuralPart[];
  sticks: StickPart[];
}

const cache = new WeakMap<PlaneConfig, AirframeModel>();

export function computeModel(cfg: PlaneConfig): AirframeModel {
  let m = cache.get(cfg);
  if (!m) {
    const parts = buildStructuralParts(cfg);
    // Winglet dowel pins follow the pin holes in the parts
    m = { parts, sticks: [...buildStickParts(cfg), ...wingletPinSticks(cfg, parts), ...joinTubeSticks(cfg)] };
    cache.set(cfg, m);
  }
  return m;
}
