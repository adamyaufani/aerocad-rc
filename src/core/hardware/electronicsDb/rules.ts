import type { PlaneType } from '../../types';
import type { FlyingStyle, Range } from './types';

/**
 * Sizing rules and engineering constants for RC aircraft electronics.
 * Every constant is named and documented with its physical or practical rationale.
 */

/**
 * Target static thrust-to-weight ratio (total thrust / AUW) by flying style:
 * - trainer:        0.6–0.8  Gentle climb, forgiving throttle response, safe for beginners and scale cruisers.
 * - sport:          0.8–1.0  Brisk climb, loops and rolls from level flight.
 * - aerobatic:      1.0–1.5  Unlimited vertical and 3D hover margin.
 * - fpv_efficiency: 0.5–0.7  Efficient cruise for gliders and FPV flying wings; low current draw.
 * - edf_jet:        0.8–1.1  High efflux velocity needed to overcome smaller fan disk loading.
 */
export const THRUST_TO_WEIGHT_BY_STYLE: Record<FlyingStyle, Range> = {
  trainer: { min: 0.6, typical: 0.72, max: 0.85 },
  sport: { min: 0.8, typical: 0.9, max: 1.05 },
  aerobatic: { min: 1.0, typical: 1.2, max: 1.6 },
  fpv_efficiency: { min: 0.5, typical: 0.62, max: 0.75 },
  edf_jet: { min: 0.8, typical: 0.95, max: 1.15 },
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
 * Conversion factor from inches to millimetres for propeller sizing.
 */
export const MM_PER_INCH = 25.4;

/**
 * Minimum servo torque (kg·cm) per kg of AUW as a conservative baseline in Stage 1.
 * Stage 2 refines this using actual control surface area and airspeed hinge-moment estimates.
 * Typical rule of thumb: ~1.2 kg·cm per kg of AUW for trainers/cruisers, higher for aerobatic/fast models.
 */
export const SERVO_TORQUE_PER_KG_AUW: Record<FlyingStyle, number> = {
  trainer: 1.2,
  sport: 1.6,
  aerobatic: 2.2,
  fpv_efficiency: 1.3,
  edf_jet: 2.0,
};

/**
 * Default flying style derived from PlaneType when the caller does not override it.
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
  delta: 'fpv_efficiency',
  jet_edf: 'edf_jet',
  twin_motor: 'sport',
  twin_boom: 'fpv_efficiency',
};
