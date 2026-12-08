import type * as THREE from 'three';
import type { MaterialId } from '../types';
import type { WingStressResult } from '../structure/wingStress';

/**
 * STRUCTURAL PARTS — the single source of truth for every flat, cut-from-sheet part.
 *
 * Each part is a 2D outline (+ holes) in its own local (u, v) plane, a sheet thickness, and one
 * 3D placement per physical copy. The 3D skeleton extrudes exactly these outlines, the cutting
 * templates lay out exactly these outlines, and W&B weighs exactly these outlines — so what you
 * see in the viewport is what you cut and what you weigh.
 *
 * Local frame per instance: u, v span the sheet; w is the thickness axis, centred (−t/2 … +t/2).
 */

export type Vec2 = [number, number];
export type PartKind =
  | 'wing_rib'
  | 'former'
  | 'firewall'
  | 'fuse_side'
  | 'fuse_sheet'
  | 'fuse_keel'
  | 'battery_tray'
  | 'wing_joiner'
  | 'wing_skin'
  | 'wing_aileron'
  | 'wing_flap'
  | 'tail_stab'
  | 'tail_elevator'
  | 'tail_fin'
  | 'tail_rudder'
  | 'hardpoint'
  | 'wing_servo'
  | 'winglet'
  | 'wing_tip';

export const TAIL_KINDS: PartKind[] = ['tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder'];

export interface PartHole {
  shape: 'round' | 'square' | 'poly';
  cx: number;
  cy: number;
  w: number; // diameter or width (bounding box for 'poly')
  h: number; // diameter or height (bounding box for 'poly')
  layer: string;
  /** Closed outline for 'poly' holes (lattice openings), in part-local coordinates. */
  points?: Vec2[];
}

export interface StructuralPart {
  id: string;
  label: string;
  kind: PartKind;
  material: MaterialId;
  thicknessMm: number;
  outline: Vec2[];
  holes: PartHole[];
  /** Outline as cut, when it differs from the finished part (e.g. rib jig tabs removed after gluing). */
  cutOutline?: Vec2[];
  /** Local (u, v, w) → world (mm). One matrix per physical copy; qty = instances.length. */
  instances: THREE.Matrix4[];
  /**
   * Optional bent placement for sheets glued along a curve (fuselage sides bent in plan view).
   * Maps a local (u, v, w) point of copy `instance` to world, replacing that copy's matrix for 3D
   * and W&B. The outline is then the developed (flat, as-cut) shape; `instances` still gives qty.
   */
  warp?: (local: THREE.Vector3, instance: number) => THREE.Vector3;
  /** Optional custom u-slicing step (mm) for tight bends like D-box LE sheeting (defaults to 8 mm). */
  warpStepMm?: number;
}

export interface PartBuildOptions {
  stress?: WingStressResult | null;
  applyFlex?: boolean;
}

/** Airfoil sampling shared by 3D ribs and rib templates. */
export const RIB_FOIL_POINTS = 40;

/** Extra width/height given to every slot over the mating sheet's nominal size (mm). */
export const SLOT_CLEARANCE_MM = 0.2;

export type StickKind = 'le' | 'te' | 'longeron' | 'strut' | 'aileron' | 'flap' | 'pin' | 'elev_joiner' | 'steer_pushrod' | 'stringer' | 'spar_joiner';

export interface StickPart {
  id: string;
  label: string;
  kind: StickKind;
  material: MaterialId;
  /** Human-readable section, e.g. "6×6" or "▲ 20×6" */
  sectionLabel: string;
  /** Cross-section area (mm²) */
  sectionArea: number;
  /** One entry per physical piece: world-space section rings along its length (same point count each). */
  pieces: THREE.Vector3[][][];
}
