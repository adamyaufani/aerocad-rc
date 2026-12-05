import type { PlaneConfig } from '../types';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import {
  BATTERY_DB,
  BATTERY_DISCHARGE_HEADROOM,
  ESC_CURRENT_HEADROOM,
  ESC_DB,
  FLYING_STYLE_BY_PLANE_TYPE,
  HIGH_WING_LOADING_G_DM2,
  isFpvBuild,
  LOW_WING_LOADING_G_DM2,
  MM_PER_INCH,
  MOTOR_DB,
  recommendFpvKit,
  recommendServos,
  TARGET_BATTERY_MASS_FRACTION,
  TARGET_PROP_TO_WINGSPAN_RATIO,
  THRUST_TO_WEIGHT_BY_STYLE,
  type BatteryClass,
  type EscClass,
  type FlyingStyle,
  type MotorClass,
  type PropRec,
  type Recommendation,
  type RecommendOptions,
} from './electronicsDb';

/**
 * Derive the default flying style from a PlaneConfig's planeType.
 */
export function deriveFlyingStyle(cfg: PlaneConfig): FlyingStyle {
  return FLYING_STYLE_BY_PLANE_TYPE[cfg.planeType] ?? 'trainer';
}

function selectMotor(
  cfg: PlaneConfig,
  auwG: number,
  motorCount: number,
  style: FlyingStyle,
): MotorClass {
  const mode = cfg.propulsion.mode;
  const twr = THRUST_TO_WEIGHT_BY_STYLE[style];
  const isCompactPusher = mode === 'single_pusher' && !cfg.hasTail && !cfg.hasTwinBoom;

  // Filter strictly by propulsion mode compatibility first
  const modeCandidates = MOTOR_DB.filter((m) => m.compatibleModes.includes(mode));
  // Large single tractors (>= 1 m span) and twin-booms prefer larger efficient props over compact pushers
  const allowCompactPusher = isCompactPusher || mode === 'twin_wing' || cfg.wingspan < 1000;
  const preferredPool = allowCompactPusher
    ? modeCandidates
    : modeCandidates.filter((m) => m.application !== 'compact_pusher');
  const pool = preferredPool.length > 0 ? preferredPool : modeCandidates.length > 0 ? modeCandidates : MOTOR_DB;

  const targetPropIn = (cfg.wingspan * TARGET_PROP_TO_WINGSPAN_RATIO) / MM_PER_INCH;

  let best = pool[0];
  let bestScore = Infinity;

  for (const m of pool) {
    const typTwr = (m.thrustG.typical * motorCount) / Math.max(auwG, 1);
    const maxTwr = (m.thrustG.max * motorCount) / Math.max(auwG, 1);
    const minTwr = (m.thrustG.min * motorCount) / Math.max(auwG, 1);

    // Distance from target typical T/W
    let score = Math.abs(typTwr - twr.typical) / Math.max(twr.typical, 0.1);

    // Strong penalty if typical T/W falls outside the style's target band
    if (typTwr < twr.min) {
      score += 2.0 * ((twr.min - typTwr) / twr.min);
    } else if (typTwr > twr.max) {
      // Aerobatic tolerates extra vertical thrust better than efficiency/trainer models
      const overWeight = style === 'aerobatic' ? 0.6 : 1.5;
      score += overWeight * ((typTwr - twr.max) / twr.max);
    }

    // Hard penalty if even max thrust cannot reach the style's minimum T/W
    if (maxTwr < twr.min) score += 5.0;
    // Penalty if even min thrust is far above the style's max T/W
    if (minTwr > twr.max) score += 2.0;

    // Propulsion-specific geometry fit
    if (isCompactPusher && m.application === 'compact_pusher') {
      score -= 0.15;
    } else if (m.application !== 'edf' && !isCompactPusher) {
      // Light preference for prop diameter proportionate to wingspan
      const propRatioErr = Math.abs(m.propDiaIn.typical - targetPropIn) / Math.max(targetPropIn, 1);
      score += 0.12 * propRatioErr;
    }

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

  const cellMatch = ESC_DB.filter((e) => e.cellsS.some((s) => motor.cellsS.includes(s)));
  return cellMatch.length > 0 ? cellMatch[cellMatch.length - 1] : ESC_DB[ESC_DB.length - 1];
}

function batteryMaxContinuousA(b: BatteryClass): number {
  return (b.capacityMah.typical / 1000) * b.cRating.min;
}

function selectBattery(
  motor: MotorClass,
  esc: EscClass,
  motorCount: number,
  auwG: number,
  style: FlyingStyle,
): BatteryClass {
  const totalMaxCurrentA = motor.maxCurrentA.max * motorCount;
  const requiredDischargeA = totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM;
  const targetBatteryWeightG = auwG * TARGET_BATTERY_MASS_FRACTION[style];
  const validCells = motor.cellsS.filter((s) => esc.cellsS.includes(s));
  const allowedCells = validCells.length > 0 ? validCells : motor.cellsS;

  const compatible = BATTERY_DB.filter(
    (b) => allowedCells.includes(b.cellsS) && batteryMaxContinuousA(b) >= requiredDischargeA,
  );

  if (compatible.length > 0) {
    return compatible.reduce((best, b) =>
      Math.abs(b.weightG.typical - targetBatteryWeightG) < Math.abs(best.weightG.typical - targetBatteryWeightG)
        ? b
        : best,
    );
  }

  const cellMatch = BATTERY_DB.filter((b) => allowedCells.includes(b.cellsS));
  const pool = cellMatch.length > 0 ? cellMatch : BATTERY_DB;
  return pool.reduce((best, b) => (batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best));
}

function buildPropRec(motor: MotorClass, cfg: PlaneConfig, wingLoadingGDm2: number): PropRec {
  if (motor.application === 'edf') {
    const diaMm = Math.round(motor.propDiaIn.typical * MM_PER_INCH);
    return {
      label: `${diaMm} mm EDF`,
      diameterIn: { ...motor.propDiaIn },
      diameterMm: { min: diaMm, typical: diaMm, max: diaMm },
      pitchIn: { ...motor.propPitchIn },
      blades: 11,
    };
  }

  // Tailor typical diameter & pitch within the motor's safe range using wingspan and wing loading
  const spanDrivenDia = (cfg.wingspan * TARGET_PROP_TO_WINGSPAN_RATIO) / MM_PER_INCH;
  const clampedDia = Math.min(motor.propDiaIn.max, Math.max(motor.propDiaIn.min, spanDrivenDia));
  const roundedDia = Math.round(clampedDia * 2) / 2;

  const isCompactPusher = cfg.propulsion.mode === 'single_pusher' && !cfg.hasTail && !cfg.hasTwinBoom;
  let typicalPitch = motor.propPitchIn.typical;
  if (wingLoadingGDm2 >= HIGH_WING_LOADING_G_DM2 || isCompactPusher) {
    typicalPitch = Math.min(motor.propPitchIn.max, Math.round(((motor.propPitchIn.typical + motor.propPitchIn.max) / 2) * 2) / 2);
  } else if (wingLoadingGDm2 <= LOW_WING_LOADING_G_DM2) {
    typicalPitch = Math.max(motor.propPitchIn.min, Math.round(((motor.propPitchIn.min + motor.propPitchIn.typical) / 2) * 2) / 2);
  }

  const diameterIn = {
    min: motor.propDiaIn.min,
    typical: roundedDia,
    max: motor.propDiaIn.max,
  };
  const pitchIn = {
    min: motor.propPitchIn.min,
    typical: typicalPitch,
    max: motor.propPitchIn.max,
  };
  const diameterMm = {
    min: Math.round(diameterIn.min * MM_PER_INCH),
    typical: Math.round(diameterIn.typical * MM_PER_INCH),
    max: Math.round(diameterIn.max * MM_PER_INCH),
  };

  const label =
    diameterIn.min === diameterIn.max
      ? `${diameterIn.typical}×${pitchIn.typical} inch`
      : `${diameterIn.min}×${pitchIn.min} – ${diameterIn.max}×${pitchIn.max} inch (tipikal ${diameterIn.typical}×${pitchIn.typical})`;

  return {
    label,
    diameterIn,
    diameterMm,
    pitchIn,
    blades: 2,
  };
}

/**
 * Pure recommendation engine for RC plane electronics.
 * Does not access store state and never mutates `cfg`.
 *
 * The optional second argument accepts either a `FlyingStyle` string (shorthand)
 * or a `RecommendOptions` object (`{ flyingStyle?, includeFpv? }`).
 */
export function recommendElectronics(
  cfg: PlaneConfig,
  override?: FlyingStyle | RecommendOptions,
): Recommendation {
  const opts: RecommendOptions =
    typeof override === 'string' ? { flyingStyle: override } : (override ?? {});

  const wb = computeWeightAndBalance(cfg);
  const auwG = wb.totalMassG;
  const wingAreaDm2 = wb.wingAreaDm2;
  const wingLoadingGDm2 = auwG / Math.max(wingAreaDm2, 0.1);
  const flyingStyle = opts.flyingStyle ?? deriveFlyingStyle(cfg);
  const motorCount = cfg.propulsion.mode === 'twin_wing' ? 2 : 1;
  const buildStyle = cfg.buildStyle ?? 'hybrid';

  const motor = selectMotor(cfg, auwG, motorCount, flyingStyle);
  const esc = selectEsc(motor);
  const battery = selectBattery(motor, esc, motorCount, auwG, flyingStyle);
  const prop = buildPropRec(motor, cfg, wingLoadingGDm2);
  const servoSizing = recommendServos(cfg, flyingStyle, wb);

  const shouldIncludeFpv = opts.includeFpv ?? isFpvBuild(cfg);
  const fpv = shouldIncludeFpv
    ? recommendFpvKit({
        cfg,
        auwG,
        style: flyingStyle,
        motorCount,
        totalServoCount: servoSizing.totalCount,
        batteryCellsS: battery.cellsS,
      })
    : undefined;

  const totalTypicalThrustG = motor.thrustG.typical * motorCount;
  const estThrustToWeight = totalTypicalThrustG / Math.max(auwG, 1);

  const notes: string[] = [
    `Estimasi rasio dorong/berat (T/W): ${estThrustToWeight.toFixed(2)} pada berat terbang ${Math.round(auwG)} g (wing loading ${wingLoadingGDm2.toFixed(1)} g/dm², gaya ${buildStyle === 'builtup' ? 'Built-up' : 'Hybrid'}).`,
    `ESC ${esc.label} menyediakan cadangan arus minimal ${Math.round((ESC_CURRENT_HEADROOM - 1) * 100)}% di atas arus maks motor (${motor.maxCurrentA.max} A).`,
    `Servo utama ${servoSizing.primary.label} (${servoSizing.totalCount} buah total) dihitung dari momen engsel bidang kendali dengan faktor keamanan 2.5×.`,
  ];

  if (motorCount === 2) {
    notes.push('Konfigurasi twin-motor: gunakan 2× motor dan 2× ESC identik; baterai dihitung untuk arus gabungan kedua motor.');
  }
  if (motor.application === 'edf') {
    notes.push('Konfigurasi EDF: pastikan saluran udara masuk (intake) dan buang (exhaust) mulus agar efisiensi dorong tercapai.');
  }
  if (wingLoadingGDm2 >= HIGH_WING_LOADING_G_DM2) {
    notes.push('Wing loading relatif tinggi: pilih pitch baling-baling lebih besar agar kecepatan jelajah cukup dan hindari stall.');
  }
  if (servoSizing.surfaces.some((s) => s.role === 'steering')) {
    notes.push('Roda hidung (tricycle steering) disarankan memakai servo metal gear agar tahan benturan saat mendarat.');
  }
  if (fpv) {
    notes.push(
      `Paket FPV (~${fpv.totalWeightG.typical} g): pisahkan antena VTX (${fpv.vtx.powerMw.min}–${fpv.vtx.powerMw.max} mW) dan RX (${fpv.rx.band}) sejauh mungkin serta beri aliran udara pada VTX.`,
    );
  }
  notes.push('Selalu periksa spesifikasi aktual pabrikan dan ulangi pengecekan CG setelah memasang komponen.');

  return {
    flyingStyle,
    auwG,
    wingAreaDm2,
    wingLoadingGDm2,
    motorCount,
    estThrustToWeight,
    motor,
    esc,
    battery,
    prop,
    servos: servoSizing.primary,
    servoBreakdown: servoSizing.surfaces,
    totalServoCount: servoSizing.totalCount,
    ...(fpv ? { fpv } : {}),
    notes,
  };
}
