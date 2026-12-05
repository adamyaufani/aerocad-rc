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
  MAX_BATTERY_MASS_FRACTION,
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

function isLiIonChemistry(c: BatteryChemistry | null): boolean {
  return c === 'liion_18650' || c === 'liion_21700';
}

/**
 * Conservative continuous discharge current (amps) of a battery class:
 * - Li-ion: per-cell continuous current (min A/cell) × parallel strings (P)
 * - LiPo:   (typical capacity in Ah) × (minimum continuous C-rating)
 */
export function batteryMaxContinuousA(b: BatteryClass): number {
  if (b.cellContinuousA) {
    return b.cellContinuousA.min * b.parallelP;
  }
  return (b.capacityMah.typical / 1000) * b.cRating.min;
}

function getLiIonCurrentLimits(
  chemistry: BatteryChemistry | null,
  cellsS: number | null,
  maxBatteryWeightG?: number,
): { singlePMaxA: number | null; maxPackA: number | null } {
  if (!isLiIonChemistry(chemistry) || cellsS === null) {
    return { singlePMaxA: null, maxPackA: null };
  }
  const liionPacks = BATTERY_DB.filter(
    (b) =>
      isLiIonChemistry(b.chemistry) &&
      b.cellsS === cellsS &&
      (maxBatteryWeightG === undefined || b.weightG.typical <= maxBatteryWeightG),
  );
  if (liionPacks.length === 0) return { singlePMaxA: null, maxPackA: null };

  const sameSize1P = liionPacks.filter((b) => b.chemistry === chemistry && b.parallelP === 1);
  const any1P = liionPacks.filter((b) => b.parallelP === 1);
  const singlePMaxA =
    sameSize1P.length > 0
      ? Math.max(...sameSize1P.map(batteryMaxContinuousA))
      : any1P.length > 0
      ? Math.max(...any1P.map(batteryMaxContinuousA))
      : null;
  const maxPackA = Math.max(...liionPacks.map(batteryMaxContinuousA));
  return { singlePMaxA, maxPackA };
}

function selectMotor(opts: {
  cfg: PlaneConfig;
  auwG: number;
  motorCount: number;
  style: FlyingStyle;
  preferredCellsS: number | null;
  preferredChemistry: BatteryChemistry | null;
  maxBatteryWeightG?: number;
}): MotorClass {
  const { cfg, auwG, motorCount, style, preferredCellsS, preferredChemistry, maxBatteryWeightG } = opts;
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
  const { singlePMaxA, maxPackA } = getLiIonCurrentLimits(preferredChemistry, preferredCellsS, maxBatteryWeightG);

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

    // For Li-ion packs, prefer motors whose max current fits inside 1P high-drain before requiring 2P
    const reqBatteryA = m.maxCurrentA.max * motorCount * BATTERY_DISCHARGE_HEADROOM;
    if (maxPackA !== null && reqBatteryA > maxPackA) {
      score += 4.0 + (reqBatteryA - maxPackA) / Math.max(maxPackA, 1);
    } else if (singlePMaxA !== null && reqBatteryA > singlePMaxA) {
      score += 0.6;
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
  switchedLiIonCellSize: boolean;
  cellCountFallback: boolean;
}

/**
 * Select a Li-ion pack following the strict priority order:
 * 1. 1P of the user's chosen cell size (high-drain 1P first; energy 1P if current fits cleanly
 *    for low-draw efficiency frames)
 * 2. Larger 1P cell (18650 -> 21700 high-drain 1P) if chosen 1P cannot carry the current
 * 3. 2P (high-drain) only if no 1P Li-ion pack can carry the current
 *
 * When `maxBatteryWeightG` is set (during the 35% battery mass cap pass), only packs within
 * that mass ceiling are considered (allowing 21700 1P -> 18650 high-drain 1P step-down).
 */
function selectLiIonBattery(opts: {
  preferredChemistry: 'liion_18650' | 'liion_21700';
  cellsS: number;
  preferredParallelP: number;
  requiredDischargeA: number;
  style: FlyingStyle;
  maxBatteryWeightG?: number;
}): BatteryPickResult | null {
  const { preferredChemistry, cellsS, preferredParallelP, requiredDischargeA, style, maxBatteryWeightG } = opts;

  const candidates = BATTERY_DB.filter(
    (b) =>
      isLiIonChemistry(b.chemistry) &&
      b.cellsS === cellsS &&
      (maxBatteryWeightG === undefined || b.weightG.typical <= maxBatteryWeightG),
  );
  if (candidates.length === 0) return null;

  const fits = (b: BatteryClass) => batteryMaxContinuousA(b) >= requiredDischargeA;

  // Helper to pick best 1P of a given cell size: high-drain 1P first (energy 1P only when
  // low-draw efficiency cruiser stays well within energy cell's continuous current)
  const pick1PForSize = (chem: 'liion_18650' | 'liion_21700'): BatteryClass | undefined => {
    const p1 = candidates.filter((b) => b.chemistry === chem && b.parallelP === 1 && fits(b));
    if (p1.length === 0) return undefined;
    const hd = p1.find((b) => b.liionGrade === 'high_drain');
    const en = p1.find((b) => b.liionGrade === 'energy');
    if (style === 'fpv_efficiency' && en && requiredDischargeA <= batteryMaxContinuousA(en)) {
      return en;
    }
    return hd ?? en ?? p1[0];
  };

  // Tier 1: 1P of the user's chosen cell size
  const sameSize1P = pick1PForSize(preferredChemistry);
  if (sameSize1P) {
    return {
      battery: sameSize1P,
      exceedsCurrentLimit: false,
      upgradedParallelP: false,
      switchedLiIonCellSize: false,
      cellCountFallback: false,
    };
  }

  // Tier 2: Other 1P cell size in the Li-ion family
  // (18650 -> 21700 for higher current, or 21700 -> 18650 when weight-capped by 35% rule)
  const altChem: 'liion_18650' | 'liion_21700' =
    preferredChemistry === 'liion_18650' ? 'liion_21700' : 'liion_18650';
  const altSize1P = pick1PForSize(altChem);
  if (altSize1P) {
    return {
      battery: altSize1P,
      exceedsCurrentLimit: false,
      upgradedParallelP: false,
      switchedLiIonCellSize: true,
      cellCountFallback: false,
    };
  }

  // Tier 3: 2P only if no 1P Li-ion cell can carry the required current
  const p2Same = candidates.find(
    (b) => b.chemistry === preferredChemistry && b.parallelP === 2 && b.liionGrade === 'high_drain' && fits(b),
  );
  if (p2Same) {
    return {
      battery: p2Same,
      exceedsCurrentLimit: false,
      upgradedParallelP: p2Same.parallelP > preferredParallelP,
      switchedLiIonCellSize: false,
      cellCountFallback: false,
    };
  }

  const p2Alt = candidates.find(
    (b) => b.chemistry === altChem && b.parallelP === 2 && b.liionGrade === 'high_drain' && fits(b),
  );
  if (p2Alt) {
    return {
      battery: p2Alt,
      exceedsCurrentLimit: false,
      upgradedParallelP: p2Alt.parallelP > preferredParallelP,
      switchedLiIonCellSize: true,
      cellCountFallback: false,
    };
  }

  // Fallback: highest-current Li-ion pack at this cell count (flagged as exceeding current limit)
  const sameChemAll = candidates.filter((b) => b.chemistry === preferredChemistry);
  const fallbackPool = sameChemAll.length > 0 ? sameChemAll : candidates;
  const strongest = fallbackPool.reduce((best, b) =>
    batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best,
  );
  return {
    battery: strongest,
    exceedsCurrentLimit: true,
    upgradedParallelP: strongest.parallelP > preferredParallelP,
    switchedLiIonCellSize: strongest.chemistry !== preferredChemistry,
    cellCountFallback: false,
  };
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
  maxBatteryWeightG?: number;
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
    maxBatteryWeightG,
  } = opts;
  const totalMaxCurrentA = motor.maxCurrentA.max * motorCount;
  const requiredDischargeA = totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM;
  const targetBatteryWeightG = auwG * TARGET_BATTERY_MASS_FRACTION[style];
  const validCells = motor.cellsS.filter((s) => esc.cellsS.includes(s));
  const allowedCells = validCells.length > 0 ? validCells : motor.cellsS;

  // 1. Respect user's battery chemistry and cell count when provided
  if (preferredChemistry !== null && preferredCellsS !== null) {
    const cellSupported = allowedCells.includes(preferredCellsS);

    if (cellSupported && isLiIonChemistry(preferredChemistry)) {
      const liionPick = selectLiIonBattery({
        preferredChemistry: preferredChemistry as 'liion_18650' | 'liion_21700',
        cellsS: preferredCellsS,
        preferredParallelP,
        requiredDischargeA,
        style,
        maxBatteryWeightG,
      });
      if (liionPick) return liionPick;
    }

    if (cellSupported && preferredChemistry === 'lipo') {
      const sameCellLipo = BATTERY_DB.filter(
        (b) =>
          b.chemistry === 'lipo' &&
          b.cellsS === preferredCellsS &&
          (maxBatteryWeightG === undefined || b.weightG.typical <= maxBatteryWeightG),
      );
      if (sameCellLipo.length > 0) {
        const fitsCurrent = sameCellLipo.filter((b) => batteryMaxContinuousA(b) >= requiredDischargeA);
        if (fitsCurrent.length > 0) {
          const picked = fitsCurrent.reduce((best, b) =>
            Math.abs(b.weightG.typical - targetBatteryWeightG) <
            Math.abs(best.weightG.typical - targetBatteryWeightG)
              ? b
              : best,
          );
          return {
            battery: picked,
            exceedsCurrentLimit: false,
            upgradedParallelP: false,
            switchedLiIonCellSize: false,
            cellCountFallback: false,
          };
        }
        const strongest = sameCellLipo.reduce((best, b) =>
          batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best,
        );
        return {
          battery: strongest,
          exceedsCurrentLimit: true,
          upgradedParallelP: false,
          switchedLiIonCellSize: false,
          cellCountFallback: false,
        };
      }
    }

    // Fallback when no pack matches preferredChemistry + allowedCells
    const sameChem = BATTERY_DB.filter(
      (b) => b.chemistry === preferredChemistry && allowedCells.includes(b.cellsS),
    );
    const fallbackPool =
      sameChem.length > 0 ? sameChem : BATTERY_DB.filter((b) => allowedCells.includes(b.cellsS));
    const fittingFallback = fallbackPool.filter((b) => batteryMaxContinuousA(b) >= requiredDischargeA);
    const chosenPool =
      fittingFallback.length > 0 ? fittingFallback : fallbackPool.length > 0 ? fallbackPool : BATTERY_DB;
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
      switchedLiIonCellSize: false,
      cellCountFallback: picked.cellsS !== preferredCellsS,
    };
  }

  // 2. Free selection (ignoreCurrentBattery: true) — pick best LiPo pack by target mass fraction
  const lipoCompatible = BATTERY_DB.filter(
    (b) =>
      b.chemistry === 'lipo' &&
      allowedCells.includes(b.cellsS) &&
      batteryMaxContinuousA(b) >= requiredDischargeA &&
      (maxBatteryWeightG === undefined || b.weightG.typical <= maxBatteryWeightG),
  );
  if (lipoCompatible.length > 0) {
    const picked = lipoCompatible.reduce((best, b) =>
      Math.abs(b.weightG.typical - targetBatteryWeightG) <
      Math.abs(best.weightG.typical - targetBatteryWeightG)
        ? b
        : best,
    );
    return {
      battery: picked,
      exceedsCurrentLimit: false,
      upgradedParallelP: false,
      switchedLiIonCellSize: false,
      cellCountFallback: false,
    };
  }

  const cellMatch = BATTERY_DB.filter((b) => allowedCells.includes(b.cellsS));
  const pool = cellMatch.length > 0 ? cellMatch : BATTERY_DB;
  const picked = pool.reduce((best, b) => (batteryMaxContinuousA(b) > batteryMaxContinuousA(best) ? b : best));
  return {
    battery: picked,
    exceedsCurrentLimit: batteryMaxContinuousA(picked) < requiredDischargeA,
    upgradedParallelP: false,
    switchedLiIonCellSize: false,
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

interface ConvergedPower {
  motor: MotorClass;
  esc: EscClass;
  batteryPick: BatteryPickResult;
  prop: PropRec;
  auwG: number;
}

function runPowerConvergence(opts: {
  cfg: PlaneConfig;
  baseNonPowerMassG: number;
  wingAreaDm2: number;
  motorCount: number;
  flyingStyle: FlyingStyle;
  preferredChemistry: BatteryChemistry | null;
  preferredCellsS: number | null;
  preferredParallelP: number;
  maxBatteryWeightG?: number;
}): ConvergedPower {
  const {
    cfg,
    baseNonPowerMassG,
    wingAreaDm2,
    motorCount,
    flyingStyle,
    preferredChemistry,
    preferredCellsS,
    preferredParallelP,
    maxBatteryWeightG,
  } = opts;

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
      maxBatteryWeightG,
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
      maxBatteryWeightG,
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

  return { motor, esc, batteryPick, prop, auwG: estAuwG };
}

/**
 * Pure recommendation engine for RC plane electronics.
 * Does not access store state and never mutates `cfg`.
 *
 * AUW is computed iteratively from structural + avionics mass (excluding cfg's existing
 * motor, prop, ESC, and battery) plus recommended gear weights until picks stabilize.
 */
export function recommendElectronics(
  cfg: PlaneConfig,
  override?: FlyingStyle | RecommendOptions,
): Recommendation {
  const opts: RecommendOptions =
    typeof override === 'string' ? { flyingStyle: override } : (override ?? {});

  const wb = computeWeightAndBalance(cfg);
  const airframeMassG = wb.airframeMassG;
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

  let converged = runPowerConvergence({
    cfg,
    baseNonPowerMassG,
    wingAreaDm2,
    motorCount,
    flyingStyle,
    preferredChemistry,
    preferredCellsS,
    preferredParallelP,
  });

  // Enforce soft battery mass fraction cap (~35% of AUW): if exceeded, retry with a strictly
  // lighter pack / lower-current motor so light airframes aren't weighed down by oversized packs.
  let downsizedForWeight = false;
  const initialBattFrac = converged.batteryPick.battery.weightG.typical / Math.max(converged.auwG, 1);
  if (initialBattFrac > MAX_BATTERY_MASS_FRACTION) {
    // Max battery mass that keeps battery / (nonBattery + battery) <= MAX_BATTERY_MASS_FRACTION
    const nonBatteryG = converged.auwG - converged.batteryPick.battery.weightG.typical;
    const targetCeilingG = (MAX_BATTERY_MASS_FRACTION / (1 - MAX_BATTERY_MASS_FRACTION)) * nonBatteryG;
    const lighterCeilingG = Math.min(converged.batteryPick.battery.weightG.typical - 1, targetCeilingG);
    const retry = runPowerConvergence({
      cfg,
      baseNonPowerMassG,
      wingAreaDm2,
      motorCount,
      flyingStyle,
      preferredChemistry,
      preferredCellsS,
      preferredParallelP,
      maxBatteryWeightG: lighterCeilingG,
    });
    const retryTwr = (retry.motor.thrustG.typical * motorCount) / Math.max(retry.auwG, 1);
    const twrRange = THRUST_TO_WEIGHT_BY_STYLE[flyingStyle];
    const retryBattFrac = retry.batteryPick.battery.weightG.typical / Math.max(retry.auwG, 1);
    if (
      !retry.batteryPick.exceedsCurrentLimit &&
      retry.batteryPick.battery.weightG.typical < converged.batteryPick.battery.weightG.typical &&
      retryBattFrac < initialBattFrac &&
      retryTwr >= twrRange.min &&
      retryTwr <= twrRange.max
    ) {
      converged = retry;
      downsizedForWeight = true;
    }
  }

  const { motor, esc, batteryPick } = converged;
  const battery = batteryPick.battery;
  const auwG = converged.auwG;
  const wingLoadingGDm2 = auwG / Math.max(wingAreaDm2, 0.1);
  const prop = buildPropRec(motor, cfg, wingLoadingGDm2);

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
  const finalBattPct = (battery.weightG.typical / Math.max(auwG, 1)) * 100;

  const notes: string[] = [
    `Berat rangka ${Math.round(airframeMassG)} g, estimasi berat terbang (AUW) ${Math.round(auwG)} g → rasio dorong/berat (T/W) ${estThrustToWeight.toFixed(2)} (wing loading ${wingLoadingGDm2.toFixed(1)} g/dm², gaya ${buildStyle === 'builtup' ? 'Built-up' : 'Hybrid'}).`,
    `ESC ${esc.label} menyediakan cadangan arus minimal ${Math.round((ESC_CURRENT_HEADROOM - 1) * 100)}% di atas arus maks motor (${motor.maxCurrentA.max} A).`,
    `Servo utama ${servoSizing.primary.label} (${servoSizing.totalCount} buah total) dihitung dari momen engsel bidang kendali dengan faktor keamanan 2.5×.`,
  ];

  if (downsizedForWeight) {
    notes.push(
      `Paket baterai diperkecil ke ${battery.label} (${finalBattPct.toFixed(0)}% AUW) agar bobot baterai tidak melebihi batas ~${Math.round(MAX_BATTERY_MASS_FRACTION * 100)}% AUW — kapasitas sedikit lebih kecil demi beban sayap yang lebih ringan.`,
    );
  } else if (finalBattPct > MAX_BATTERY_MASS_FRACTION * 100) {
    notes.push(
      `Bobot baterai ${battery.label} mencapai ${finalBattPct.toFixed(0)}% AUW (> ${Math.round(MAX_BATTERY_MASS_FRACTION * 100)}%); ini paket terkecil yang memenuhi arus/sel ${battery.cellsS}S. Untuk beban sayap lebih ringan, pertimbangkan baterai LiPo ${battery.cellsS}S atau turunkan jumlah sel.`,
    );
  }
  if (batteryPick.switchedLiIonCellSize && !downsizedForWeight) {
    notes.push(
      `Ukuran sel Li-ion disesuaikan ke ${battery.label} agar arus kontinu (${batteryMaxContinuousA(battery).toFixed(0)} A) aman tanpa perlu menambah paket paralel 2P.`,
    );
  }
  if (batteryPick.upgradedParallelP) {
    notes.push(
      `Arus motor melebihi kapasitas kontinu sel 1P sehingga dipilih paket paralel ${battery.cellsS}S${battery.parallelP}P (${batteryMaxContinuousA(battery).toFixed(0)} A); untuk bobot lebih ringan, pertimbangkan baterai LiPo ${battery.cellsS}S.`,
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
