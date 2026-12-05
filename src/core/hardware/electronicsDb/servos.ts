import type { PlaneConfig } from '../../types';
import { solveAerodynamics } from '../../aero/aerodynamics';
import type { WeightBalanceResult } from '../../aero/weightAndBalance';
import { ELEVATOR_HINGE_FRAC } from '../../geometry/fuselageShape';
import { getControlSurfaceSpanU, getFlapSpanU } from '../../geometry/stations';
import { getTailFrame, getTailHinges } from '../../geometry/tailPlanform';
import { SERVO_DB } from './classes';
import {
  AIR_DENSITY_KG_M3,
  AUW_DURABILITY_TORQUE_PER_KG,
  CONTROL_DEFLECTION_DEG_BY_STYLE,
  FLAP_DEFLECTION_DEG,
  FLAP_DESIGN_SPEED_FACTOR,
  GRAVITY_M_S2,
  HINGE_MOMENT_COEFF_SLOPE,
  METAL_GEAR_SPEED_THRESHOLD_KMH,
  MIN_SERVO_TORQUE_BY_SURFACE_AREA,
  SERVO_DESIGN_SPEED_FACTOR,
  SERVO_MAX_TRAVEL_DEG,
  SERVO_TORQUE_SAFETY_FACTOR,
  STEERING_TORQUE_PER_KG_AUW,
} from './rules';
import type { ControlSurfaceRole, FlyingStyle, ServoClass, SurfaceServoRec } from './types';

/**
 * Compute raw aerodynamic hinge moment (kg·cm) for a plain hinged control surface.
 *
 * Physics:
 *   q   = 0.5 * rho * V^2                                   (Pa)
 *   M_h = q * (b * c) * c * (C_h,delta * sin(delta))        (N·m)
 *   T   = M_h * 100 / g                                     (kg·cm)
 */
export function computeHingeMomentKgCm(
  spanMm: number,
  chordMm: number,
  speedKmh: number,
  deflectionDeg: number,
): number {
  if (spanMm <= 0 || chordMm <= 0 || speedKmh <= 0 || deflectionDeg <= 0) return 0;
  const bM = spanMm / 1000;
  const cM = chordMm / 1000;
  const vMs = speedKmh / 3.6;
  const qPa = 0.5 * AIR_DENSITY_KG_M3 * vMs * vMs;
  const ch = HINGE_MOMENT_COEFF_SLOPE * Math.sin((deflectionDeg * Math.PI) / 180);
  const momentNm = qPa * (bM * cM) * cM * ch;
  return (momentNm * 100) / GRAVITY_M_S2;
}

/**
 * Pick the lightest servo class from SERVO_DB that meets required stall torque
 * and optional metal-gear requirement.
 */
export function selectServoForTorque(requiredTorqueKgCm: number, requireMetalGears: boolean): ServoClass {
  const match = SERVO_DB.find(
    (s) => s.torqueKgCm.typical >= requiredTorqueKgCm && (!requireMetalGears || s.gears === 'metal'),
  );
  if (match) return match;
  // Fallback to strongest servo in catalog
  return SERVO_DB[SERVO_DB.length - 1];
}

function areaFloorTorqueKgCm(areaCm2: number): number {
  return (
    MIN_SERVO_TORQUE_BY_SURFACE_AREA.find((rule) => areaCm2 >= rule.minAreaCm2)?.minTorqueKgCm ?? 0.5
  );
}

function buildAeroSurfaceRec(opts: {
  role: ControlSurfaceRole;
  servoCount: number;
  spanMm: number;
  chordMm: number;
  designSpeedKmh: number;
  deflectionDeg: number;
  auwG: number;
  requireMetalGears: boolean;
}): SurfaceServoRec {
  const areaCm2 = (opts.spanMm * opts.chordMm) / 100;
  const hingeMomentKgCm = computeHingeMomentKgCm(
    opts.spanMm,
    opts.chordMm,
    opts.designSpeedKmh,
    opts.deflectionDeg,
  );
  // Standard RC linkage mechanical advantage: servo swings SERVO_MAX_TRAVEL_DEG to move surface deflectionDeg
  const linkageRatio = Math.min(
    1,
    Math.sin((opts.deflectionDeg * Math.PI) / 180) / Math.sin((SERVO_MAX_TRAVEL_DEG * Math.PI) / 180),
  );
  const aeroRequired = hingeMomentKgCm * linkageRatio * SERVO_TORQUE_SAFETY_FACTOR;
  const auwFloor = (opts.auwG / 1000) * AUW_DURABILITY_TORQUE_PER_KG;
  const requiredTorqueKgCm = Math.max(aeroRequired, areaFloorTorqueKgCm(areaCm2), auwFloor);
  const servo = selectServoForTorque(requiredTorqueKgCm, opts.requireMetalGears);

  return {
    role: opts.role,
    servoCount: opts.servoCount,
    spanMm: Math.round(opts.spanMm),
    chordMm: Math.round(opts.chordMm),
    areaCm2: Math.round(areaCm2),
    designSpeedKmh: Math.round(opts.designSpeedKmh),
    deflectionDeg: opts.deflectionDeg,
    hingeMomentKgCm: Number(hingeMomentKgCm.toFixed(3)),
    requiredTorqueKgCm: Number(requiredTorqueKgCm.toFixed(2)),
    requireMetalGears: opts.requireMetalGears,
    servo,
  };
}

export interface ServoSizingResult {
  /** Governing servo class capable of driving every surface on the airframe. */
  primary: ServoClass;
  /** Per-surface torque estimates and matched servo classes. */
  surfaces: SurfaceServoRec[];
  /** Total servo count across all active control surfaces and nose-wheel steering. */
  totalCount: number;
}

/**
 * Evaluate all active control surfaces on a PlaneConfig using AeroCAD's exact wing/tail
 * geometry and aerodynamic cruise speed, then select servo classes by hinge-moment torque.
 */
export function recommendServos(
  cfg: PlaneConfig,
  style: FlyingStyle,
  wb: WeightBalanceResult,
): ServoSizingResult {
  const aero = solveAerodynamics(cfg, wb);
  const nominalSpeedKmh = Math.max(cfg.sim.airspeedKmh, aero.cruiseSpeedKmh, 30);
  const primaryDesignSpeedKmh = nominalSpeedKmh * SERVO_DESIGN_SPEED_FACTOR;
  const flapDesignSpeedKmh = Math.max(25, nominalSpeedKmh * FLAP_DESIGN_SPEED_FACTOR);
  const deflectionDeg = CONTROL_DEFLECTION_DEG_BY_STYLE[style];
  const highLoadMetalGears =
    nominalSpeedKmh >= METAL_GEAR_SPEED_THRESHOLD_KMH || style === 'aerobatic' || style === 'edf_jet';

  const chordAt = (u: number) => cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
  const surfaces: SurfaceServoRec[] = [];

  // 1. Ailerons or elevons (1 servo per wing half)
  if (cfg.controlSurface.enabled) {
    const { u0, u1 } = getControlSurfaceSpanU(cfg);
    const spanMm = Math.max(0, (u1 - u0) * (cfg.wingspan / 2));
    const meanWingChord = (chordAt(u0) + chordAt(u1)) / 2;
    const chordMm = meanWingChord * (cfg.controlSurface.chordPct / 100);
    if (spanMm > 0 && chordMm > 0) {
      surfaces.push(
        buildAeroSurfaceRec({
          role: cfg.hasTail ? 'aileron' : 'elevon',
          servoCount: 2,
          spanMm,
          chordMm,
          designSpeedKmh: primaryDesignSpeedKmh,
          deflectionDeg,
          auwG: wb.totalMassG,
          requireMetalGears: highLoadMetalGears,
        }),
      );
    }
  }

  // 2. Trailing-edge flaps (1 servo per wing half, deployed at approach speed)
  const flapZone = getFlapSpanU(cfg);
  if (flapZone && cfg.flaps?.enabled) {
    const spanMm = Math.max(0, (flapZone.u1 - flapZone.u0) * (cfg.wingspan / 2));
    const meanWingChord = (chordAt(flapZone.u0) + chordAt(flapZone.u1)) / 2;
    const chordMm = meanWingChord * (cfg.flaps.chordPct / 100);
    if (spanMm > 0 && chordMm > 0) {
      surfaces.push(
        buildAeroSurfaceRec({
          role: 'flap',
          servoCount: 2,
          spanMm,
          chordMm,
          designSpeedKmh: flapDesignSpeedKmh,
          deflectionDeg: FLAP_DEFLECTION_DEG,
          auwG: wb.totalMassG,
          requireMetalGears: highLoadMetalGears,
        }),
      );
    }
  }

  // 3. Tail surfaces (elevator + rudder)
  const tf = getTailFrame(cfg);
  if (tf.hasStab) {
    const meanStabChord = (tf.c0 + tf.c1) / 2;
    const elevChordMm = meanStabChord * (1 - ELEVATOR_HINGE_FRAC);
    surfaces.push(
      buildAeroSurfaceRec({
        role: 'elevator',
        servoCount: 1,
        spanMm: cfg.hStabSpan,
        chordMm: elevChordMm,
        designSpeedKmh: primaryDesignSpeedKmh,
        deflectionDeg,
        auwG: wb.totalMassG,
        requireMetalGears: highLoadMetalGears,
      }),
    );
  }

  if (tf.hasFin && cfg.hasTail) {
    const hinges = getTailHinges(cfg);
    const rudRootChord = Math.max(10, tf.L - hinges.xRud);
    const finTaper = cfg.vStabTip / Math.max(cfg.vStabRoot, 1);
    const rudMeanChord = (rudRootChord * (1 + finTaper)) / 2;
    // Twin-boom fins share one rudder servo via dual pushrods or Y-link
    const totalRudSpanMm = cfg.vStabHeight * tf.finZ.length;
    surfaces.push(
      buildAeroSurfaceRec({
        role: 'rudder',
        servoCount: 1,
        spanMm: totalRudSpanMm,
        chordMm: rudMeanChord,
        designSpeedKmh: primaryDesignSpeedKmh,
        deflectionDeg,
        auwG: wb.totalMassG,
        requireMetalGears: highLoadMetalGears,
      }),
    );
  }

  // 4. Tricycle nose-wheel steering (metal gears for ground shock survival)
  if (cfg.tricycleGear) {
    const reqTorque = Math.max(1.5, (wb.totalMassG / 1000) * STEERING_TORQUE_PER_KG_AUW);
    surfaces.push({
      role: 'steering',
      servoCount: 1,
      spanMm: 0,
      chordMm: 0,
      areaCm2: 0,
      designSpeedKmh: 0,
      deflectionDeg: 30,
      hingeMomentKgCm: 0,
      requiredTorqueKgCm: Number(reqTorque.toFixed(2)),
      requireMetalGears: true,
      servo: selectServoForTorque(reqTorque, true),
    });
  }

  // Governing servo class: must meet the max required torque across all surfaces
  // (preferring metal gears if any flight control surface demands metal gears)
  const maxTorque = surfaces.reduce((m, s) => Math.max(m, s.requiredTorqueKgCm), 0.5);
  const flightNeedsMetal = surfaces.some((s) => s.role !== 'steering' && s.requireMetalGears);
  const primary = selectServoForTorque(maxTorque, flightNeedsMetal);
  const totalCount = surfaces.reduce((sum, s) => sum + s.servoCount, 0);

  return { primary, surfaces, totalCount };
}
