import type { BatteryChemistry, PropulsionMode } from '../../types';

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
  /** Supported LiPo/Li-ion cell counts (e.g. [3, 4]). */
  cellsS: number[];
  /** Recommended open-prop diameter range in inches (undefined for EDF units). */
  propDiaIn?: Range;
  /** Recommended open-prop pitch range in inches (undefined for EDF units). */
  propPitchIn?: Range;
  /** Ducted fan diameter in mm (set for EDF units only). */
  fanDiaMm?: number;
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

/** Li-ion cylindrical cell grade: high-capacity energy vs high-drain FPV cells. */
export type LiIonCellGrade = 'energy' | 'high_drain';

/** Generic battery pack class (LiPo pouch or cylindrical Li-ion 18650 / 21700). */
export interface BatteryClass {
  id: string;
  /** Human-readable generic label (no brand names). */
  label: string;
  /** Cell chemistry matching BatteryConfig.chemistry. */
  chemistry: BatteryChemistry;
  /** Li-ion cell discharge grade ('energy' ≈ 2C vs 'high_drain' 15 A 18650 / 30–45 A 21700). */
  liionGrade?: LiIonCellGrade;
  /** Series cell count (S). */
  cellsS: number;
  /** Parallel cell strings (P); 1 for single-string packs, 2 for 2P parallel packs. */
  parallelP: number;
  /** Nominal pack capacity (mAh). */
  capacityMah: Range;
  /** Continuous discharge C-rating (used for LiPo; informational for Li-ion). */
  cRating: Range;
  /** Continuous discharge current per cell in amps (used for Li-ion: pack limit = min × parallelP). */
  cellContinuousA?: Range;
  /** Pack mass including leads/shrink (grams). */
  weightG: Range;
}

/** Recommended propeller (or EDF fan) specification. */
export interface PropRec {
  /** Human-readable label (e.g. '9×4.5 – 10×4.7 inch' or '64 mm EDF'). */
  label: string;
  /** Open-prop diameter in inches (undefined for EDF units). */
  diameterIn?: Range;
  /** Open-prop diameter in mm (undefined for EDF units). */
  diameterMm?: Range;
  /** Open-prop pitch in inches (undefined for EDF units). */
  pitchIn?: Range;
  /** Ducted fan diameter in mm (set for EDF units only). */
  fanDiaMm?: number;
  /** Number of blades (typically 2 for open prop, 11 for EDF). */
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

/** Control surface role evaluated during servo torque sizing. */
export type ControlSurfaceRole = 'aileron' | 'elevon' | 'flap' | 'elevator' | 'rudder' | 'steering';

/** Per-surface aerodynamic hinge-moment estimate and matched servo class. */
export interface SurfaceServoRec {
  role: ControlSurfaceRole;
  /** Number of servos serving this role (e.g. 2 for ailerons, 1 for elevator). */
  servoCount: number;
  /** Control surface span driven by ONE servo (mm); 0 for nose-wheel steering. */
  spanMm: number;
  /** Mean control surface chord (mm); 0 for nose-wheel steering. */
  chordMm: number;
  /** Surface area driven by ONE servo (cm²); 0 for nose-wheel steering. */
  areaCm2: number;
  /** Design airspeed used for hinge-moment calculation (km/h). */
  designSpeedKmh: number;
  /** Assumed maximum deflection angle (degrees). */
  deflectionDeg: number;
  /** Raw aerodynamic hinge moment about the hinge line (kg·cm). */
  hingeMomentKgCm: number;
  /** Required servo stall torque after safety factor and durability floor (kg·cm). */
  requiredTorqueKgCm: number;
  /** Whether metal gears are recommended (high speed, 3D throws, or ground shock). */
  requireMetalGears: boolean;
  /** Recommended servo class for this surface. */
  servo: ServoClass;
}

/** Generic FPV component base class. */
export interface FpvComponentClass {
  id: string;
  label: string;
  weightG: Range;
  notes?: string;
}

/** Generic fixed-wing flight controller class (INAV / ArduPilot capable). */
export interface FpvFcClass extends FpvComponentClass {
  /** Mounting pattern / board form factor (e.g. '20×20 mm', '30.5×30.5 mm'). */
  mountPattern: string;
  /** Available PWM output channels for motor(s) + servos. */
  pwmOutputs: Range;
  /** Supported LiPo cell counts. */
  cellsS: number[];
}

/** Generic FPV video transmitter class (aligned with getVtxSize in componentSizes.ts). */
export interface FpvVtxClass extends FpvComponentClass {
  /** Weight-class name matching componentSizes.ts ('Nano 16×16' | 'Mini 20×20' | 'Full 30.5×30.5'). */
  sizeClass: string;
  /** RF output power range (mW). */
  powerMw: Range;
  /** Frequency band / video system family. */
  band: string;
}

/** Generic FPV camera class. */
export interface FpvCameraClass extends FpvComponentClass {
  /** Housing width (mm) for nose-bay fit checks (14 mm nano / 19 mm micro / 21–22 mm full). */
  widthMm: Range;
}

/** Generic RC serial receiver class for FPV flight controllers. */
export interface FpvRxClass extends FpvComponentClass {
  /** RF frequency band (e.g. '2.4 GHz', '868/915 MHz'). */
  band: string;
  /** Supports bidirectional telemetry (RSSI/LQ/GPS back to transmitter). */
  telemetry: boolean;
}

/** Complete FPV electronics kit recommendation (populated for FPV builds and flying wings). */
export interface FpvKit {
  fc: FpvFcClass;
  vtx: FpvVtxClass;
  camera: FpvCameraClass;
  rx: FpvRxClass;
  /** Combined mass of FC + VTX + camera + RX (grams). */
  totalWeightG: Range;
}

/** Optional overrides for recommendElectronics(). */
export interface RecommendOptions {
  /** Override the flying style derived from PlaneConfig.planeType. */
  flyingStyle?: FlyingStyle;
  /** Explicitly include or exclude FPV kit recommendation (default: auto from config). */
  includeFpv?: boolean;
  /** Ignore cfg.battery.chemistry and cfg.battery.cellsS and pick freely from the catalog. */
  ignoreCurrentBattery?: boolean;
}

/** Full electronics recommendation for a given PlaneConfig. */
export interface Recommendation {
  flyingStyle: FlyingStyle;
  /** Structural airframe mass without electronics or battery (grams, from W&B structure items). */
  airframeMassG: number;
  /** Estimated all-up weight with the recommended motor, prop, ESC, and battery (grams). */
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
  /** Primary (governing) servo class capable of driving the most demanding surface. */
  servos: ServoClass;
  /** Per-surface servo sizing breakdown (hinge moment, required torque, count, class). */
  servoBreakdown: SurfaceServoRec[];
  /** Total recommended servo count across all active surfaces and steering. */
  totalServoCount: number;
  fpv?: FpvKit;
  /** User-facing guidance and caveats in Indonesian. */
  notes: string[];
}
