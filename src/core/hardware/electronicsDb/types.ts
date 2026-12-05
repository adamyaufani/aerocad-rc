import type { PropulsionMode } from '../../types';

/**
 * Types for the generic RC electronics recommendation database.
 * All physical units follow AeroCAD RC conventions: mm, grams, amps, volts, mAh, kg·cm.
 */

/** Numeric range for generic hardware classes where real-world parts vary. */
export interface Range {
  min: number;
  typical: number;
  max: number;
}

/** Flight envelope / mission profile used to size thrust, battery, and servos. */
export type FlyingStyle = 'trainer' | 'sport' | 'aerobatic' | 'fpv_efficiency' | 'edf_jet';

/** Propulsion layouts a motor class is suited for. */
export type MotorApplication = 'general' | 'compact_pusher' | 'edf';

/** Generic brushless motor class (aligned with componentSizes.ts weight classes). */
export interface MotorClass {
  /** Unique identifier for this motor class (e.g. '2212_1000kv'). */
  id: string;
  /** Weight-class name matching componentSizes.ts (e.g. '22xx (2212–2216)'). */
  sizeClass: string;
  /** Human-readable generic label (e.g. '2212 / 1000–1400 KV'). */
  label: string;
  /** Application category: general tractor/large-pusher, compact high-KV pusher, or EDF. */
  application: MotorApplication;
  /** Propulsion modes compatible with this motor class. */
  compatibleModes: PropulsionMode[];
  /** Motor velocity constant (RPM/V). */
  kv: Range;
  /** Static thrust per motor on recommended prop and cell count (grams). */
  thrustG: Range;
  /** Maximum continuous current draw per motor (amps). */
  maxCurrentA: Range;
  /** Motor mass excluding prop and mount (grams). */
  weightG: Range;
  /** Supported LiPo cell counts (e.g. [3, 4]). */
  cellsS: number[];
  /** Recommended propeller diameter range (inches). */
  propDiaIn: Range;
  /** Recommended propeller pitch range (inches). */
  propPitchIn: Range;
}

/** Generic brushless ESC class (aligned with componentSizes.ts weight classes). */
export interface EscClass {
  id: string;
  /** Weight-class name matching componentSizes.ts (e.g. '30A'). */
  sizeClass: string;
  /** Human-readable generic label (e.g. '30 A'). */
  label: string;
  /** Continuous current rating (amps). */
  continuousA: Range;
  /** Burst current rating (amps). */
  burstA: Range;
  /** Supported LiPo cell counts. */
  cellsS: number[];
  /** Typical BEC output (e.g. '5V 2A–3A' or 'OPTO / eksternal'). */
  bec: string;
  /** Mass including heat-shrink, excluding heavy battery leads (grams). */
  weightG: Range;
}

/** Generic LiPo battery class. */
export interface BatteryClass {
  id: string;
  /** Human-readable generic label (e.g. '3S 1300–2200 mAh 25C+'). */
  label: string;
  /** Series cell count (S). */
  cellsS: number;
  /** Nominal capacity (mAh). */
  capacityMah: Range;
  /** Continuous discharge C-rating. */
  cRating: Range;
  /** Pack mass (grams). */
  weightG: Range;
}

/** Recommended propeller (or EDF fan) specification. */
export interface PropRec {
  /** Human-readable label (e.g. '9×4.5 – 10×4.7 inch' or '64 mm EDF'). */
  label: string;
  /** Diameter in inches (for EDF, fan diameter converted to inches). */
  diameterIn: Range;
  /** Diameter in mm. */
  diameterMm: Range;
  /** Pitch in inches (0 for EDF). */
  pitchIn: Range;
  /** Number of blades (typically 2 for open prop, 11–12 for EDF). */
  blades: number;
}

/** Generic servo class (aligned with componentSizes.ts weight classes). */
export interface ServoClass {
  id: string;
  /** Weight-class name matching componentSizes.ts (e.g. 'Mini 9g'). */
  sizeClass: string;
  /** Human-readable generic label (e.g. '9 g, 1.5–1.8 kg·cm'). */
  label: string;
  /** Stall torque at 4.8V–6.0V (kg·cm). */
  torqueKgCm: Range;
  /** Typical gear train material. */
  gears: 'plastic' | 'metal';
  /** Mass per servo (grams). */
  weightG: Range;
}

/** Generic FPV component class (populated in Stage 3). */
export interface FpvComponentClass {
  id: string;
  label: string;
  weightG: Range;
  notes?: string;
}

/** Complete FPV electronics kit recommendation (populated in Stage 3). */
export interface FpvKit {
  fc: FpvComponentClass;
  vtx: FpvComponentClass & { powerMw: Range };
  camera: FpvComponentClass;
  rx: FpvComponentClass;
}

/** Full electronics recommendation for a given PlaneConfig. */
export interface Recommendation {
  flyingStyle: FlyingStyle;
  /** All-up weight used for sizing (grams). */
  auwG: number;
  /** Wing area used for wing-loading and prop/servo sizing (dm²). */
  wingAreaDm2: number;
  /** Wing loading AUW / wingArea (g/dm²). */
  wingLoadingGDm2: number;
  /** Number of motors (2 for twin_wing, 1 otherwise). */
  motorCount: number;
  /** Estimated typical static thrust-to-weight ratio (total typical thrust / AUW). */
  estThrustToWeight: number;
  motor: MotorClass;
  esc: EscClass;
  battery: BatteryClass;
  prop: PropRec;
  servos: ServoClass;
  fpv?: FpvKit;
  /** User-facing guidance and caveats in Indonesian. */
  notes: string[];
}
