import type { MaterialId, PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';

/**
 * Material + thickness for a part after the user's per-part override (clicked in the 3D view).
 *
 * Builders call this *while generating* the part, so anything sized from it — the part itself and the
 * slots in the parts it keys into (former tabs ↔ side-wall slots, joiner ↔ rib slots) — stays matched.
 */
/**
 * Override key for a part id. The upper piece of a former split by the wing saddle is the same
 * bulkhead as the lower one (same station, same side-wall slots), so both share the lower piece's key.
 */
export function overrideKey(partId: string): string {
  return partId.replace(/^(former_\d+)_top$/, '$1');
}

export function resolvePartSpec(
  cfg: PlaneConfig,
  partId: string,
  material: MaterialId,
  thicknessMm: number
): { material: MaterialId; thicknessMm: number } {
  const ov = cfg.partOverrides?.[overrideKey(partId)];
  if (!ov) return { material, thicknessMm };
  return {
    material: ov.material ?? material,
    thicknessMm: ov.thicknessMm ?? (ov.material ? Math.max(1.5, getMaterial(ov.material).thicknessMm) : thicknessMm),
  };
}
