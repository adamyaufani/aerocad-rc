import { generateAirfoil } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import type { PlaneConfig } from '../types';
import { buildFuselageParts } from './fuselage';
import { buildHardpoints } from './hardpoints';
import { buildLatticeTail } from './tail';
import { RIB_FOIL_POINTS, type PartBuildOptions, type StructuralPart } from './types';
import { buildWingParts } from './wing';

/**
 * Entry point of the part model. Builds every flat, cut-from-sheet part of the airframe in a
 * fixed order (ribs, formers, side walls & tray, hardpoints, joiner, tail) and re-exports the part toolkit
 * so callers have one import site. Each builder lives in its own module next to this file.
 */
export function buildStructuralParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StructuralPart[] {
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const wing = buildWingParts(cfg, foil, opts.stress ?? null, opts.applyFlex ?? false);
  const raw: StructuralPart[] = [
    ...wing.ribs,
    ...buildFuselageParts(cfg, foil),
    ...buildHardpoints(cfg, foil),
    wing.joiner,
    ...(getBuildStyle(cfg) === 'builtup' ? buildLatticeTail(cfg) : []),
  ];
  const overrides = cfg.partOverrides;
  if (!overrides) return raw;
  return raw.map((part) => {
    const ov = overrides[part.id];
    if (!ov) return part;
    const material = ov.material ?? part.material;
    const thicknessMm =
      ov.thicknessMm ?? (ov.material ? Math.max(1.5, getMaterial(ov.material).thicknessMm) : part.thicknessMm);
    return { ...part, material, thicknessMm };
  });
}

export * from './types';
export { polyHole } from './polygon';
export { partAreaCentroid, partsMass } from './measure';
export { buildPartsGeometry, partToShape } from './partGeometry';
export { buildStickParts, buildSticksGeometry, getWingStrutGeometry, stickPieceLength, sticksMass } from './sticks';
export { getLandingGear, getWingHoldDown, hasLandingGear } from './hardpoints';
export { getFirewallFormerIndex } from './fuselage';
export { getFuseInnerWidth, getFuseSideThickness } from './fuseSides';
