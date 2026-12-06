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
  edf_jet: { min: 0.8, typical: 1.05, max: 1.35 },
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
  edf_jet: 0.36,
};

/**
 * Soft upper limit on battery mass as a fraction of estimated AUW (35%).
 * If a recommended battery exceeds this ratio after AUW convergence, the engine tries
 * a smaller pack / lower-current motor and emits an Indonesian trade-off note.
 */
export const MAX_BATTERY_MASS_FRACTION = 0.35;

/**
 * Maximum iterations for the airframe -> power-system -> AUW convergence loop.
 * Starts from structural + avionics mass (excluding existing motor/prop/ESC/battery)
 * and re-runs selection with the recommended gear weights until picks stabilize.
 */
export const MAX_AUW_ITERATIONS = 3;

/**
 * Initial assumed mass fraction of motor + prop + ESC + battery for iteration 0
 * before the first recommendation is chosen (independent of cfg's existing power gear).
 */
export const INITIAL_POWER_MASS_FRACTION = 0.35;

/**
 * Empirical open-propeller mass per mm of diameter (g/mm), matching weightAndBalance.ts.
 * EDF fan mass is already included in the EDF unit class weight.
 */
export const PROP_MASS_G_PER_MM = 0.055;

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
 * Standard sea-level air density (kg/m³) and gravitational acceleration (m/s²)
 * used to compute aerodynamic hinge moments in kg·cm.
 */
export const AIR_DENSITY_KG_M3 = 1.225;
export const GRAVITY_M_S2 = 9.81;

/**
 * Plain-flap aerodynamic hinge-moment coefficient slope C_h,delta (per radian)
 * from Glauert thin-airfoil theory for typical 20–30% chord RC control surfaces.
 * Hinge moment: M_h = 0.5 * rho * V^2 * S * c * (HINGE_MOMENT_COEFF_SLOPE * sin(delta)).
 */
export const HINGE_MOMENT_COEFF_SLOPE = 0.55;

/**
 * Multiplier applied to raw aerodynamic hinge moment to obtain required servo stall torque:
 * ~2.0× stall-to-operating torque margin (servos shouldn't stall in flight) plus ~25% for
 * linkage friction, clevis drag, and gusts -> 2.5× total.
 */
export const SERVO_TORQUE_SAFETY_FACTOR = 2.5;

/**
 * Standard servo output arm max half-travel (degrees).
 * Used to compute mechanical advantage sin(delta) / sin(SERVO_MAX_TRAVEL_DEG) when a surface
 * needs less deflection than the servo's full travel (standard RC linkage setup).
 */
export const SERVO_MAX_TRAVEL_DEG = 45;

/**
 * Gust / maneuver speed multiplier over nominal flight speed (max of cfg.sim.airspeedKmh
 * and aerodynamic cruiseSpeedKmh) for primary flight control surfaces.
 */
export const SERVO_DESIGN_SPEED_FACTOR = 1.1;

/**
 * Approach speed multiplier over nominal cruise airspeed for landing flaps (flaps are
 * deployed at low speed, not full cruise speed).
 */
export const FLAP_DESIGN_SPEED_FACTOR = 0.75;

/**
 * Assumed max control surface deflection (degrees) per flying style for torque sizing:
 * - trainer / fpv_efficiency: moderate throws for smooth control
 * - sport: higher authority for rolls/loops
 * - aerobatic: 3D throws (40°)
 * - edf_jet: tighter throws at high airspeed
 */
export const CONTROL_DEFLECTION_DEG_BY_STYLE: Record<FlyingStyle, number> = {
  trainer: 25,
  sport: 28,
  aerobatic: 40,
  fpv_efficiency: 22,
  edf_jet: 20,
};

/** Full flap deflection angle (degrees), matching FLAP_MAX_DEG in aerodynamics.ts. */
export const FLAP_DEFLECTION_DEG = 40;

/**
 * Airspeed threshold (km/h, nominal cruise) above which metal-gear servos are recommended
 * to resist flutter, blowback, and high-speed control loads.
 */
export const METAL_GEAR_SPEED_THRESHOLD_KMH = 75;

/**
 * Minimum torque (kg·cm) per kg of AUW for a tricycle nose-wheel steering servo
 * to survive taxiing and landing ground shocks.
 */
export const STEERING_TORQUE_PER_KG_AUW = 1.5;

/**
 * Gentle airframe durability floor (kg·cm per kg of AUW) so heavier models with long
 * pushrods never get fragile 3.7 g micro servos even on small secondary surfaces (e.g. rudder).
 */
export const AUW_DURABILITY_TORQUE_PER_KG = 0.9;

/**
 * Minimum servo torque floor (kg·cm) by control surface area (cm²) so large balsa/foam
 * surfaces with longer pushrods never receive fragile micro plastic gears even at low speed.
 */
export const MIN_SERVO_TORQUE_BY_SURFACE_AREA: { minAreaCm2: number; minTorqueKgCm: number }[] = [
  { minAreaCm2: 450, minTorqueKgCm: 3.5 },
  { minAreaCm2: 260, minTorqueKgCm: 2.2 },
  { minAreaCm2: 120, minTorqueKgCm: 1.5 },
  { minAreaCm2: 60, minTorqueKgCm: 0.9 },
  { minAreaCm2: 0, minTorqueKgCm: 0.5 },
];

/**
 * AUW and wingspan thresholds for selecting FPV avionics tiers (Nano / Mini / Full):
 * - Below FPV_COMPACT_AUW_G (550 g): lightweight Nano 16×16 VTX, 14 mm camera, Nano FC/RX so FPV
 *   gear stays under ~10–15% of AUW on small wings (e.g. 1 m plank).
 * - Above FPV_LONGRANGE_AUW_G (950 g) or FPV_LONGRANGE_SPAN_MM (1400 mm): Full 30.5×30.5 wing FC,
 *   high-power / HD VTX, and 868/915 MHz diversity RX for endurance/mapping frames (e.g. twin-boom).
 */
export const FPV_COMPACT_AUW_G = 550;
export const FPV_LONGRANGE_AUW_G = 950;
export const FPV_LONGRANGE_SPAN_MM = 1400;

/**
 * Fuselage nose width thresholds (mm) for FPV camera fit:
 * - Below FPV_NARROW_NOSE_MM (80 mm): restrict to 14 mm Nano camera for clean internal clearance.
 * - Above FPV_WIDE_NOSE_MM (95 mm): wide enough for full 21–22 mm / HD / pan-tilt cameras.
 */
export const FPV_NARROW_NOSE_MM = 80;
export const FPV_WIDE_NOSE_MM = 95;

/**
 * Target upper bound for total FPV avionics weight as a fraction of AUW (15%).
 * Keeps FPV gear from degrading wing loading and flight endurance on light airframes.
 */
export const FPV_MAX_WEIGHT_FRACTION_AUW = 0.15;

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
  cessna172_foam: 'trainer',
  cessna172_chamfer_deck: 'trainer',
  cessna172_chamfer: 'trainer',
  piper_j3: 'trainer',
  aerobatic: 'aerobatic',
  glider: 'fpv_efficiency',
  flying_wing: 'fpv_efficiency',
  plank: 'fpv_efficiency',
  delta: 'sport',
  jet_edf: 'edf_jet',
  twin_motor: 'sport',
  twin_boom: 'fpv_efficiency',
};
