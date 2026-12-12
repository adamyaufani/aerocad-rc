import { generateWingAirfoil } from '../airfoil/naca';
import { applySketchCutouts } from '../sketch';
import { overrideKey, resolvePartSpec } from './overrides';
import type { PlaneConfig } from '../types';
import { buildFuselageParts } from './fuselage';
import { buildHardpoints } from './hardpoints';
import { buildNacelleParts } from './nacelle';
import { buildNacelleBoltParts } from './nacelleBolts';
import { buildTailParts } from './tail';
import { buildWinglets } from './winglet';
import { buildWingTipParts } from './wingTip';
import { RIB_FOIL_POINTS, type PartBuildOptions, type StructuralPart } from './types';
import { buildWingParts } from './wing';

/**
 * Entry point of the part model. Builds every flat, cut-from-sheet part of the airframe in a
 * fixed order (ribs, formers, side walls & tray, hardpoints, joiner, tail) and re-exports the part toolkit
 * so callers have one import site. Each builder lives in its own module next to this file.
 */
export function buildStructuralParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StructuralPart[] {
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  const wing = buildWingParts(cfg, foil, opts.stress ?? null, opts.applyFlex ?? false);
  // Winglets seat on a rib: they add their dowel-pin holes to it
  const wl = buildWinglets(cfg, wing.ribs);
  const raw: StructuralPart[] = [
    ...wl.ribs,
    ...wing.servo,
    ...buildFuselageParts(cfg, foil),
    ...buildHardpoints(cfg),
    ...buildNacelleParts(cfg, foil),
    ...buildNacelleBoltParts(cfg),
    ...(wing.joiner ? [wing.joiner] : []),
    ...(wing.lockTab ? [wing.lockTab] : []),
    ...(wing.dihedralGauge ? [wing.dihedralGauge] : []),
    ...(wing.aileron ? [wing.aileron] : []),
    ...(wing.flap ? [wing.flap] : []),
    ...(wing.wingSkin ? [wing.wingSkin] : []),
    ...(wing.dboxSkin ? [wing.dboxSkin] : []),
    ...wing.rootSheets,
    ...(wing.leFormer ? [wing.leFormer] : []),
    ...buildTailParts(cfg),
    ...wl.winglets,
    ...buildWingTipParts(cfg),
  ];
  // Parts with mating slots (ribs, joiner, formers, side walls) already applied their override while
  // being built; this pass covers the rest (trays, hardpoints, tail) and is a no-op for the former.
  const resolved = !cfg.partOverrides
    ? raw
    : raw.map((part) =>
        cfg.partOverrides?.[overrideKey(part.id)] ? { ...part, ...resolvePartSpec(cfg, part.id, part.material, part.thicknessMm) } : part
      );
  // Hand-drawn cutouts (sketch sheets) go last, on the finished parts
  return applySketchCutouts(cfg, resolved);
}

export * from './types';
export { overrideKey } from './overrides';
export { polyHole } from './polygon';
export { partAreaCentroid, partsMass } from './measure';
export { buildPartsGeometry, partToShape } from './partGeometry';
export { buildStickParts, buildSticksGeometry, getWingStrutGeometry, stickPieceLength, sticksMass } from './sticks';
export { getLandingGear, getSteeringServoPlan, getTailServoX, hasLandingGear } from './hardpoints';
export { getBatteryCentreY, getBatteryShelfPlan } from './batteryHatch';
export { getFirewallFormerIndex } from './fuselage';
export { getFlapServoBay, getWingServoBay, getWingServoBays, getWingServoCentres, type WingServoBay } from './wingServo';
export { getFuseInnerWidth, getFuseSideThickness, getSideWallU } from './fuseSides';
export { getSparCut } from './sparJoin';
