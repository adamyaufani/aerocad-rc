import type { PlaneType } from '../../types';
import type { FlyingStyle, Range } from './types';

/**
 * Sizing rules and engineering constants for RC aircraft electronics.
 * Every constant is named and documented with its physical or practical rationale.
 */

/**
 * Target static thrust-to-weight ratio (total thrust / AUW) by flying style:
 * - trainer:        0.6–0.8  Gentle climb, forgiving throttle response, safe for beginners and scale cruisers.
 * - sport:          0.8–1.0  Brisk climb, loops, rolls, and high-speed delta flight.
 * - aerobatic:      1.0–1.6  Unlimited vertical and 3D hover margin (>= 1.0).
 * - fpv_efficiency: 0.5–0.7  Efficient cruise for gliders, flying wings, and mapping booms; low current draw.
 * - edf_jet:        0.8–1.15 High efflux velocity needed to overcome smaller fan disk loading.
 */
export const THRUST_TO_WEIGHT_BY_STYLE: Record<FlyingStyle, Range> = {
  trainer: { min: 0.6, typical: 0.7, max: 0.8 },
  sport: { min: 0.8, typical: 0.9, max: 1.0 },
  aerobatic: { min: 1.0, typical: 1.25, max: 1.6 },
  fpv_efficiency: { min: 0.5, typical: 0.62, max: 0.7 },
  edf_jet: { min: 0.8, typical: 0.98, max: 1.15 },
};

/**
 * ESC continuous current headroom multiplier over motor max current.
 * 20% headroom prevents thermal shutdown on warm days or with slightly higher-pitch props.
 */
export const ESC_CURRENT_HEADROOM = 1.2;

/**
 * Battery continuous discharge headroom multiplier over total max current draw
 * (all motors combined). 25% headroom keeps voltage sag low and extends LiPo cycle life.
 */
export const BATTERY_DISCHARGE_HEADROOM = 1.25;

/**
 * Target battery mass as a fraction of AUW when choosing between packs that already
 * satisfy cell count and discharge headroom. Typical RC planes allocate ~20–25% of AUW
 * to the battery pack; efficiency/FPV builds carry slightly more (~26%) for endurance.
 */
export const TARGET_BATTERY_MASS_FRACTION: Record<FlyingStyle, number> = {
  trainer: 0.22,
  sport: 0.23,
  aerobatic: 0.2,
  fpv_efficiency: 0.26,
  edf_jet: 0.28,
};

/**
 * Conversion factor from inches to millimetres for propeller sizing.
 */
export const MM_PER_INCH = 25.4;

/**
 * Wing loading thresholds (g/dm²) used to bias propeller selection within a motor's allowed range
 * and emit flight-envelope notes:
 * - Below LOW_WING_LOADING: slow floater -> favor larger diameter, lower pitch.
 * - Above HIGH_WING_LOADING: faster cruise/stall -> favor slightly smaller diameter, higher pitch.
 */
export const LOW_WING_LOADING_G_DM2 = 25;
export const HIGH_WING_LOADING_G_DM2 = 45;

/**
 * Typical tractor propeller diameter as a fraction of wingspan (~16–18%).
 * Used to pick the ideal diameter inside the chosen motor's safe prop range.
 */
export const TARGET_PROP_TO_WINGSPAN_RATIO = 0.17;

/**
 * Minimum servo torque (kg·cm) per kg of AUW as a conservative Stage 1 baseline.
 * Stage 2 replaces this with hinge-moment torque computed from control surface area and airspeed.
 */
export const SERVO_TORQUE_PER_KG_AUW: Record<FlyingStyle, number> = {
  trainer: 1.4,
  sport: 1.8,
  aerobatic: 2.3,
  fpv_efficiency: 1.4,
  edf_jet: 2.2,
};

/**
 * Minimum servo torque floor (kg·cm) by wingspan (mm) so larger airframes with longer pushrods
 * and heavier balsa/foam control surfaces never receive fragile micro 3.7g/5g servos.
 */
export const MIN_SERVO_TORQUE_BY_WINGSPAN: { minSpanMm: number; minTorqueKgCm: number }[] = [
  { minSpanMm: 1600, minTorqueKgCm: 2.0 },
  { minSpanMm: 1100, minTorqueKgCm: 1.5 },
  { minSpanMm: 800, minTorqueKgCm: 0.9 },
  { minSpanMm: 0, minTorqueKgCm: 0.5 },
];

/**
 * Default flying style derived from PlaneType when the caller does not override it.
 * - trainer / trainer_v2 / cessna172 / cessna172_v2 -> trainer (scale/trainer envelope)
 * - aerobatic -> aerobatic (>= 1.0 T/W)
 * - delta / twin_motor -> sport (fast delta or brisk twin-engine utility)
 * - glider / flying_wing / plank / twin_boom -> fpv_efficiency (glider/FPV efficiency)
 * - jet_edf -> edf_jet
 */
export const FLYING_STYLE_BY_PLANE_TYPE: Record<PlaneType, FlyingStyle> = {
  trainer: 'trainer',
  trainer_v2: 'trainer',
  cessna172: 'trainer',
  cessna172_v2: 'trainer',
  aerobatic: 'aerobatic',
  glider: 'fpv_efficiency',
  flying_wing: 'fpv_efficiency',
  plank: 'fpv_efficiency',
  delta: 'sport',
  jet_edf: 'edf_jet',
  twin_motor: 'sport',
  twin_boom: 'fpv_efficiency',
};
