import type { PlaneConfig } from '../types';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import {
  BATTERY_DB,
  BATTERY_DISCHARGE_HEADROOM,
  ESC_CURRENT_HEADROOM,
  ESC_DB,
  FLYING_STYLE_BY_PLANE_TYPE,
  MM_PER_INCH,
  MOTOR_DB,
  SERVO_DB,
  SERVO_TORQUE_PER_KG_AUW,
  THRUST_TO_WEIGHT_BY_STYLE,
  type BatteryClass,
  type EscClass,
  type FlyingStyle,
  type MotorClass,
  type PropRec,
  type Recommendation,
  type ServoClass,
} from './electronicsDb';

/**
 * Derive the default flying style from a PlaneConfig's planeType.
 */
export function deriveFlyingStyle(cfg: PlaneConfig): FlyingStyle {
  return FLYING_STYLE_BY_PLANE_TYPE[cfg.planeType] ?? 'trainer';
}

function selectMotor(
  auwG: number,
  motorCount: number,
  style: FlyingStyle,
  isEdf: boolean,
  isPusher: boolean,
): MotorClass {
  const twr = THRUST_TO_WEIGHT_BY_STYLE[style];
  const targetThrustPerMotor = (auwG * twr.typical) / motorCount;
  const minThrustPerMotor = (auwG * twr.min) / motorCount;

  const candidates = MOTOR_DB.filter((m) => Boolean(m.isEdf) === isEdf);
  const pool = candidates.length > 0 ? candidates : MOTOR_DB;

  // Prefer motors whose typical thrust meets at least the minimum T/W requirement.
  const viable = pool.filter((m) => m.thrustG.max >= minThrustPerMotor);
  const searchPool = viable.length > 0 ? viable : pool;

  let best = searchPool[0];
  let bestScore = Infinity;

  for (const m of searchPool) {
    const thrustDelta = Math.abs(m.thrustG.typical - targetThrustPerMotor) / Math.max(targetThrustPerMotor, 1);
    // Slight preference for high-KV small-prop pusher motors on pusher airframes
    const pusherBonus = isPusher && !isEdf && m.propDiaIn.typical <= 6 ? -0.08 : 0;
    // Slight penalty if typical thrust is below minimum required thrust
    const underPenalty = m.thrustG.typical < minThrustPerMotor ? 0.5 : 0;
    const score = thrustDelta + pusherBonus + underPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = m;
    }
  }

  return best;
}

function selectEsc(motor: MotorClass): EscClass {
  const requiredA = motor.maxCurrentA.max * ESC_CURRENT_HEADROOM;
  const compatible = ESC_DB.filter(
    (e) =>
      e.continuousA.typical >= requiredA &&
      e.cellsS.some((s) => motor.cellsS.includes(s)),
  );
  if (compatible.length > 0) return compatible[0];

  // Fallback: highest current ESC that supports at least one of the motor's cell counts
  const cellMatch = ESC_DB.filter((e) => e.cellsS.some((s) => motor.cellsS.includes(s)));
  return cellMatch.length > 0 ? cellMatch[cellMatch.length - 1] : ESC_DB[ESC_DB.length - 1];
}

function batteryMaxContinuousA(b: BatteryClass): number {
  return (b.capacityMah.typical / 1000) * b.cRating.min;
}

function selectBattery(motor: MotorClass, motorCount: number, auwG: number): BatteryClass {
  const totalMaxCurrentA = motor.maxCurrentA.max * motorCount;
  const requiredDischargeA = totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM;
  const targetBatteryWeightG = auwG * 0.22;

  const compatible = BATTERY_DB.filter(
    (b) => motor.cellsS.includes(b.cellsS) && batteryMaxContinuousA(b) >= requiredDischargeA,
  );

  if (compatible.length > 0) {
    return compatible.reduce((best, b) =>
      Math.abs(b.weightG.typical - targetBatteryWeightG) < Math.abs(best.weightG.typical - targetBatteryWeightG)
        ? b
        : best,
    );
  }

  // Fallback: highest-discharge battery matching the motor's cell count
  const cellMatch = BATTERY_DB.filter((b) => motor.cellsS.includes(b.cellsS));
  const pool = cellMatch.length > 0 ? cellMatch : BATTERY_DB;
  return pool.reduce((best, b) => (batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best));
}

function buildPropRec(motor: MotorClass): PropRec {
  const diameterMm = {
    min: Math.round(motor.propDiaIn.min * MM_PER_INCH),
    typical: Math.round(motor.propDiaIn.typical * MM_PER_INCH),
    max: Math.round(motor.propDiaIn.max * MM_PER_INCH),
  };

  if (motor.isEdf) {
    return {
      label: `${diameterMm.typical} mm EDF`,
      diameterIn: { ...motor.propDiaIn },
      diameterMm,
      pitchIn: { ...motor.propPitchIn },
      blades: 11,
    };
  }

  const label =
    motor.propDiaIn.min === motor.propDiaIn.max
      ? `${motor.propDiaIn.typical}×${motor.propPitchIn.typical} inch`
      : `${motor.propDiaIn.min}×${motor.propPitchIn.min} – ${motor.propDiaIn.max}×${motor.propPitchIn.max} inch`;

  return {
    label,
    diameterIn: { ...motor.propDiaIn },
    diameterMm,
    pitchIn: { ...motor.propPitchIn },
    blades: 2,
  };
}

function selectServo(auwG: number, style: FlyingStyle): ServoClass {
  const requiredTorque = (auwG / 1000) * SERVO_TORQUE_PER_KG_AUW[style];
  const match = SERVO_DB.find((s) => s.torqueKgCm.typical >= requiredTorque);
  return match ?? SERVO_DB[SERVO_DB.length - 1];
}

/**
 * Pure recommendation engine for RC plane electronics.
 * Does not access store state and never mutates `cfg`.
 */
export function recommendElectronics(
  cfg: PlaneConfig,
  flyingStyleOverride?: FlyingStyle,
): Recommendation {
  const wb = computeWeightAndBalance(cfg);
  const auwG = wb.totalMassG;
  const flyingStyle = flyingStyleOverride ?? deriveFlyingStyle(cfg);
  const motorCount = cfg.propulsion.mode === 'twin_wing' ? 2 : 1;
  const isEdf = cfg.propulsion.mode === 'edf';
  const isPusher = cfg.propulsion.mode === 'single_pusher';

  const motor = selectMotor(auwG, motorCount, flyingStyle, isEdf, isPusher);
  const esc = selectEsc(motor);
  const battery = selectBattery(motor, motorCount, auwG);
  const prop = buildPropRec(motor);
  const servos = selectServo(auwG, flyingStyle);

  const totalTypicalThrustG = motor.thrustG.typical * motorCount;
  const estTwr = totalTypicalThrustG / Math.max(auwG, 1);

  const notes: string[] = [
    `Estimasi rasio dorong/berat (T/W): ${estTwr.toFixed(2)} pada berat terbang ${Math.round(auwG)} g.`,
    `ESC ${esc.label} dipilih dengan cadangan arus minimal ${Math.round((ESC_CURRENT_HEADROOM - 1) * 100)}% di atas arus maks motor (${motor.maxCurrentA.max} A).`,
  ];

  if (motorCount === 2) {
    notes.push('Konfigurasi twin-motor: gunakan 2× motor dan 2× ESC identik; baterai dihitung untuk arus gabungan kedua motor.');
  }
  if (isEdf) {
    notes.push('Konfigurasi EDF: pastikan saluran udara masuk (intake) dan buang (exhaust) mulus agar efisiensi dorong tercapai.');
  }
  notes.push('Selalu periksa spesifikasi aktual pabrikan dan ulangi pengecekan CG setelah memasang komponen.');

  return {
    flyingStyle,
    auwG,
    motorCount,
    motor,
    esc,
    battery,
    prop,
    servos,
    notes,
  };
}
