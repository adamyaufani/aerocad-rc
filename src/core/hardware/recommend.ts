import type { BatteryChemistry, PlaneConfig } from '../types';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import {
  BATTERY_DB,
  BATTERY_DISCHARGE_HEADROOM,
  ESC_CURRENT_HEADROOM,
  ESC_DB,
  FLYING_STYLE_BY_PLANE_TYPE,
  HIGH_WING_LOADING_G_DM2,
  INITIAL_POWER_MASS_FRACTION,
  isFpvBuild,
  LOW_WING_LOADING_G_DM2,
  MAX_AUW_ITERATIONS,
  MM_PER_INCH,
  MOTOR_DB,
  PROP_MASS_G_PER_MM,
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

/**
 * Conservative continuous discharge current (amps) of a battery class:
 * (typical capacity in Ah) × (minimum continuous C-rating).
 */
export function batteryMaxContinuousA(b: BatteryClass): number {
  return (b.capacityMah.typical / 1000) * b.cRating.min;
}

function getChemistryCurrentLimits(
  chemistry: BatteryChemistry | null,
  cellsS: number | null,
): { singlePMaxA: number | null; maxPackA: number | null } {
  if (!chemistry || chemistry === 'lipo' || cellsS === null) {
    return { singlePMaxA: null, maxPackA: null };
  }
  const packs = BATTERY_DB.filter((b) => b.chemistry === chemistry && b.cellsS === cellsS);
  if (packs.length === 0) return { singlePMaxA: null, maxPackA: null };
  const p1 = packs.find((b) => b.parallelP === 1);
  const maxPackA = Math.max(...packs.map(batteryMaxContinuousA));
  return {
    singlePMaxA: p1 ? batteryMaxContinuousA(p1) : null,
    maxPackA,
  };
}

function selectMotor(opts: {
  cfg: PlaneConfig;
  auwG: number;
  motorCount: number;
  style: FlyingStyle;
  preferredCellsS: number | null;
  preferredChemistry: BatteryChemistry | null;
}): MotorClass {
  const { cfg, auwG, motorCount, style, preferredCellsS, preferredChemistry } = opts;
  const mode = cfg.propulsion.mode;
  const twr = THRUST_TO_WEIGHT_BY_STYLE[style];
  const isCompactPusher = mode === 'single_pusher' && !cfg.hasTail && !cfg.hasTwinBoom;

  // 1. Filter by propulsion mode compatibility
  const modeCandidates = MOTOR_DB.filter((m) => m.compatibleModes.includes(mode));
  const allowCompactPusher = isCompactPusher || mode === 'twin_wing' || cfg.wingspan < 1000;
  const appFiltered = allowCompactPusher
    ? modeCandidates
    : modeCandidates.filter((m) => m.application !== 'compact_pusher');
  const basePool = appFiltered.length > 0 ? appFiltered : modeCandidates.length > 0 ? modeCandidates : MOTOR_DB;

  // 2. Respect user's cell count when a compatible motor exists
  const cellFiltered =
    preferredCellsS !== null ? basePool.filter((m) => m.cellsS.includes(preferredCellsS)) : basePool;
  const pool = cellFiltered.length > 0 ? cellFiltered : basePool;

  const targetPropIn = (cfg.wingspan * TARGET_PROP_TO_WINGSPAN_RATIO) / MM_PER_INCH;
  const { singlePMaxA, maxPackA } = getChemistryCurrentLimits(preferredChemistry, preferredCellsS);

  let best = pool[0];
  let bestScore = Infinity;

  for (const m of pool) {
    const typTwr = (m.thrustG.typical * motorCount) / Math.max(auwG, 1);
    const maxTwr = (m.thrustG.max * motorCount) / Math.max(auwG, 1);
    const minTwr = (m.thrustG.min * motorCount) / Math.max(auwG, 1);

    let score = Math.abs(typTwr - twr.typical) / Math.max(twr.typical, 0.1);

    if (typTwr < twr.min) {
      score += 2.0 * ((twr.min - typTwr) / twr.min);
    } else if (typTwr > twr.max) {
      const overWeight = style === 'aerobatic' ? 0.6 : 1.5;
      score += overWeight * ((typTwr - twr.max) / twr.max);
    }

    if (maxTwr < twr.min) score += 5.0;
    if (minTwr > twr.max) score += 2.0;

    // For low-C Li-ion packs, strongly favor motors whose max current fits inside the pack's limit
    const reqBatteryA = m.maxCurrentA.max * motorCount * BATTERY_DISCHARGE_HEADROOM;
    if (maxPackA !== null && reqBatteryA > maxPackA) {
      score += 4.0 + (reqBatteryA - maxPackA) / Math.max(maxPackA, 1);
    } else if (singlePMaxA !== null && reqBatteryA > singlePMaxA) {
      // Slight preference for staying within 1P if T/W still fits cleanly
      score += 0.25;
    }

    // Propulsion-specific geometry fit
    if (isCompactPusher && m.application === 'compact_pusher') {
      score -= 0.15;
    } else if (m.application !== 'edf' && !isCompactPusher && m.propDiaIn) {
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

function selectEsc(motor: MotorClass, preferredCellsS: number | null): EscClass {
  const requiredA = motor.maxCurrentA.max * ESC_CURRENT_HEADROOM;
  const targetCells =
    preferredCellsS !== null && motor.cellsS.includes(preferredCellsS) ? [preferredCellsS] : motor.cellsS;

  const compatible = ESC_DB.filter(
    (e) =>
      e.continuousA.typical >= requiredA &&
      e.cellsS.some((s) => targetCells.includes(s)),
  );
  if (compatible.length > 0) return compatible[0];

  const cellMatch = ESC_DB.filter((e) => e.cellsS.some((s) => targetCells.includes(s)));
  return cellMatch.length > 0 ? cellMatch[cellMatch.length - 1] : ESC_DB[ESC_DB.length - 1];
}

interface BatteryPickResult {
  battery: BatteryClass;
  exceedsCurrentLimit: boolean;
  upgradedParallelP: boolean;
  cellCountFallback: boolean;
}

function selectBattery(opts: {
  motor: MotorClass;
  esc: EscClass;
  motorCount: number;
  auwG: number;
  style: FlyingStyle;
  preferredChemistry: BatteryChemistry | null;
  preferredCellsS: number | null;
  preferredParallelP: number;
}): BatteryPickResult {
  const {
    motor,
    esc,
    motorCount,
    auwG,
    style,
    preferredChemistry,
    preferredCellsS,
    preferredParallelP,
  } = opts;
  const totalMaxCurrentA = motor.maxCurrentA.max * motorCount;
  const requiredDischargeA = totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM;
  const targetBatteryWeightG = auwG * TARGET_BATTERY_MASS_FRACTION[style];
  const validCells = motor.cellsS.filter((s) => esc.cellsS.includes(s));
  const allowedCells = validCells.length > 0 ? validCells : motor.cellsS;

  // 1. Respect user's battery chemistry and cell count when provided
  if (preferredChemistry !== null && preferredCellsS !== null) {
    const cellSupported = allowedCells.includes(preferredCellsS);
    const sameChemAndCell = cellSupported
      ? BATTERY_DB.filter((b) => b.chemistry === preferredChemistry && b.cellsS === preferredCellsS)
      : [];

    if (sameChemAndCell.length > 0) {
      const fitsCurrent = sameChemAndCell.filter((b) => batteryMaxContinuousA(b) >= requiredDischargeA);
      if (fitsCurrent.length > 0) {
        const picked =
          preferredChemistry === 'lipo'
            ? fitsCurrent.reduce((best, b) =>
                Math.abs(b.weightG.typical - targetBatteryWeightG) <
                Math.abs(best.weightG.typical - targetBatteryWeightG)
                  ? b
                  : best,
              )
            : // For Li-ion: choose the lightest parallel count (1P before 2P) that satisfies the current limit
              fitsCurrent.reduce((best, b) => (b.parallelP < best.parallelP ? b : best));
        return {
          battery: picked,
          exceedsCurrentLimit: false,
          upgradedParallelP: preferredChemistry !== 'lipo' && picked.parallelP > preferredParallelP,
          cellCountFallback: false,
        };
      }

      // Highest-discharge pack in the user's chemistry + cell count, flagged so notes explain the limit
      const strongest = sameChemAndCell.reduce((best, b) =>
        batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best,
      );
      return {
        battery: strongest,
        exceedsCurrentLimit: true,
        upgradedParallelP: preferredChemistry !== 'lipo' && strongest.parallelP > preferredParallelP,
        cellCountFallback: false,
      };
    }

    // Fallback when no pack in DB matches preferredChemistry + allowedCells:
    // try same chemistry on an allowed cell count first, otherwise LiPo on an allowed cell count
    const sameChem = BATTERY_DB.filter(
      (b) => b.chemistry === preferredChemistry && allowedCells.includes(b.cellsS),
    );
    const fallbackPool =
      sameChem.length > 0 ? sameChem : BATTERY_DB.filter((b) => allowedCells.includes(b.cellsS));
    const fittingFallback = fallbackPool.filter((b) => batteryMaxContinuousA(b) >= requiredDischargeA);
    const chosenPool = fittingFallback.length > 0 ? fittingFallback : fallbackPool.length > 0 ? fallbackPool : BATTERY_DB;
    const picked = chosenPool.reduce((best, b) =>
      Math.abs(b.weightG.typical - targetBatteryWeightG) <
      Math.abs(best.weightG.typical - targetBatteryWeightG)
        ? b
        : best,
    );
    return {
      battery: picked,
      exceedsCurrentLimit: batteryMaxContinuousA(picked) < requiredDischargeA,
      upgradedParallelP: false,
      cellCountFallback: picked.cellsS !== preferredCellsS,
    };
  }

  // 2. Free selection (ignoreCurrentBattery: true) — pick best LiPo pack by target mass fraction
  const lipoCompatible = BATTERY_DB.filter(
    (b) => b.chemistry === 'lipo' && allowedCells.includes(b.cellsS) && batteryMaxContinuousA(b) >= requiredDischargeA,
  );
  if (lipoCompatible.length > 0) {
    const picked = lipoCompatible.reduce((best, b) =>
      Math.abs(b.weightG.typical - targetBatteryWeightG) <
      Math.abs(best.weightG.typical - targetBatteryWeightG)
        ? b
        : best,
    );
    return { battery: picked, exceedsCurrentLimit: false, upgradedParallelP: false, cellCountFallback: false };
  }

  const cellMatch = BATTERY_DB.filter((b) => allowedCells.includes(b.cellsS));
  const pool = cellMatch.length > 0 ? cellMatch : BATTERY_DB;
  const picked = pool.reduce((best, b) => (batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best));
  return {
    battery: picked,
    exceedsCurrentLimit: batteryMaxContinuousA(picked) < requiredDischargeA,
    upgradedParallelP: false,
    cellCountFallback: false,
  };
}

function buildPropRec(motor: MotorClass, cfg: PlaneConfig, wingLoadingGDm2: number): PropRec {
  if (motor.application === 'edf' || motor.fanDiaMm !== undefined) {
    const fanDiaMm = motor.fanDiaMm ?? Math.round(cfg.propulsion.edfDiaMm);
    return {
      label: `${fanDiaMm} mm EDF`,
      fanDiaMm,
      blades: 11,
    };
  }

  const propDia = motor.propDiaIn ?? { min: 8, typical: 9, max: 10 };
  const propPitch = motor.propPitchIn ?? { min: 4.5, typical: 4.7, max: 6 };

  // Tailor typical diameter & pitch within the motor's safe range using wingspan and wing loading
  const spanDrivenDia = (cfg.wingspan * TARGET_PROP_TO_WINGSPAN_RATIO) / MM_PER_INCH;
  const clampedDia = Math.min(propDia.max, Math.max(propDia.min, spanDrivenDia));
  const roundedDia = Math.round(clampedDia * 2) / 2;

  const isCompactPusher = cfg.propulsion.mode === 'single_pusher' && !cfg.hasTail && !cfg.hasTwinBoom;
  let typicalPitch = propPitch.typical;
  if (wingLoadingGDm2 >= HIGH_WING_LOADING_G_DM2 || isCompactPusher) {
    typicalPitch = Math.min(propPitch.max, Math.round(((propPitch.typical + propPitch.max) / 2) * 2) / 2);
  } else if (wingLoadingGDm2 <= LOW_WING_LOADING_G_DM2) {
    typicalPitch = Math.max(propPitch.min, Math.round(((propPitch.min + propPitch.typical) / 2) * 2) / 2);
  }

  const diameterIn = { min: propDia.min, typical: roundedDia, max: propDia.max };
  const pitchIn = { min: propPitch.min, typical: typicalPitch, max: propPitch.max };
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

function estimateRecommendedPropMassG(prop: PropRec, motorCount: number): number {
  if (prop.fanDiaMm !== undefined || !prop.diameterMm) return 0;
  return motorCount * prop.diameterMm.typical * PROP_MASS_G_PER_MM;
}

/**
 * Pure recommendation engine for RC plane electronics.
 * Does not access store state and never mutates `cfg`.
 *
 * AUW is computed iteratively from the structural airframe + avionics mass (excluding
 * cfg's existing motor, prop, ESC, and battery) plus the recommended gear weights until
 * the selections stabilize (up to MAX_AUW_ITERATIONS = 3).
 */
export function recommendElectronics(
  cfg: PlaneConfig,
  override?: FlyingStyle | RecommendOptions,
): Recommendation {
  const opts: RecommendOptions =
    typeof override === 'string' ? { flyingStyle: override } : (override ?? {});

  const wb = computeWeightAndBalance(cfg);
  const airframeMassG = wb.airframeMassG;
  // Exclude cfg's existing propulsion & battery so AUW depends only on airframe + avionics + recommended gear
  const baseNonPowerMassG = wb.items
    .filter((item) => item.id !== 'motor' && item.id !== 'esc' && item.id !== 'battery')
    .reduce((sum, item) => sum + item.massG, 0);

  const wingAreaDm2 = wb.wingAreaDm2;
  const flyingStyle = opts.flyingStyle ?? deriveFlyingStyle(cfg);
  const motorCount = cfg.propulsion.mode === 'twin_wing' ? 2 : 1;
  const buildStyle = cfg.buildStyle ?? 'hybrid';

  const preferredChemistry = opts.ignoreCurrentBattery ? null : cfg.battery.chemistry;
  const preferredCellsS = opts.ignoreCurrentBattery ? null : cfg.battery.cellsS;
  const preferredParallelP = cfg.battery.parallelP;

  // Iterative power-system & AUW convergence (up to 3 passes until picks stop changing)
  let estAuwG = baseNonPowerMassG / (1 - INITIAL_POWER_MASS_FRACTION);
  let motor!: MotorClass;
  let esc!: EscClass;
  let batteryPick!: BatteryPickResult;
  let prop!: PropRec;
  let prevKey = '';

  for (let iter = 0; iter < MAX_AUW_ITERATIONS; iter++) {
    motor = selectMotor({
      cfg,
      auwG: estAuwG,
      motorCount,
      style: flyingStyle,
      preferredCellsS,
      preferredChemistry,
    });
    esc = selectEsc(motor, preferredCellsS);
    batteryPick = selectBattery({
      motor,
      esc,
      motorCount,
      auwG: estAuwG,
      style: flyingStyle,
      preferredChemistry,
      preferredCellsS,
      preferredParallelP,
    });
    prop = buildPropRec(motor, cfg, estAuwG / Math.max(wingAreaDm2, 0.1));

    const propMassG = estimateRecommendedPropMassG(prop, motorCount);
    const recommendedPowerMassG =
      motorCount * motor.weightG.typical +
      propMassG +
      motorCount * esc.weightG.typical +
      batteryPick.battery.weightG.typical;

    estAuwG = baseNonPowerMassG + recommendedPowerMassG;
    const key = `${motor.id}|${esc.id}|${batteryPick.battery.id}`;
    if (key === prevKey) break;
    prevKey = key;
  }

  const battery = batteryPick.battery;
  const auwG = estAuwG;
  const wingLoadingGDm2 = auwG / Math.max(wingAreaDm2, 0.1);
  // Refresh prop pitch with converged wing loading
  prop = buildPropRec(motor, cfg, wingLoadingGDm2);

  const wbConverged = { ...wb, totalMassG: auwG };
  const servoSizing = recommendServos(cfg, flyingStyle, wbConverged);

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
    `Berat rangka ${Math.round(airframeMassG)} g, estimasi berat terbang (AUW) ${Math.round(auwG)} g → rasio dorong/berat (T/W) ${estThrustToWeight.toFixed(2)} (wing loading ${wingLoadingGDm2.toFixed(1)} g/dm², gaya ${buildStyle === 'builtup' ? 'Built-up' : 'Hybrid'}).`,
    `ESC ${esc.label} menyediakan cadangan arus minimal ${Math.round((ESC_CURRENT_HEADROOM - 1) * 100)}% di atas arus maks motor (${motor.maxCurrentA.max} A).`,
    `Servo utama ${servoSizing.primary.label} (${servoSizing.totalCount} buah total) dihitung dari momen engsel bidang kendali dengan faktor keamanan 2.5×.`,
  ];

  if (batteryPick.upgradedParallelP) {
    notes.push(
      `Li-ion memiliki C-rating rendah (~2–3C): paket paralel ${battery.cellsS}S${battery.parallelP}P dipilih agar arus kontinu (${batteryMaxContinuousA(battery).toFixed(0)} A) aman di atas arus maks motor; untuk bobot lebih ringan, pertimbangkan baterai LiPo ${battery.cellsS}S.`,
    );
  }
  if (batteryPick.exceedsCurrentLimit) {
    notes.push(
      `Peringatan arus baterai: arus maks motor (${(motor.maxCurrentA.max * motorCount).toFixed(0)} A) melebihi batas kontinu ${battery.label} (${batteryMaxContinuousA(battery).toFixed(0)} A); pertimbangkan baterai LiPo ${battery.cellsS}S atau motor/prop berarus lebih rendah.`,
    );
  }
  if (batteryPick.cellCountFallback && preferredCellsS !== null) {
    notes.push(
      `Jumlah sel ${preferredCellsS}S tidak tersedia untuk kelas motor ini; rekomendasi disesuaikan ke ${battery.cellsS}S (${battery.label}).`,
    );
  }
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
    airframeMassG,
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
