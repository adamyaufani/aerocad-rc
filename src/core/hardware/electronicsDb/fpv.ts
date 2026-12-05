import type { PlaneConfig } from '../../types';
import {
  FPV_COMPACT_AUW_G,
  FPV_LONGRANGE_AUW_G,
  FPV_LONGRANGE_SPAN_MM,
  FPV_NARROW_NOSE_MM,
  FPV_WIDE_NOSE_MM,
} from './rules';
import type {
  FlyingStyle,
  FpvCameraClass,
  FpvFcClass,
  FpvKit,
  FpvRxClass,
  FpvVtxClass,
  Range,
} from './types';

/**
 * Generic FPV electronics catalogs (Stage 3).
 *
 * Rules:
 * - Generic classes only — never branded product datasheets.
 * - VTX weight ranges (min, typical, max) stay strictly aligned with getVtxSize() in componentSizes.ts:
 *     <= 4 g   -> 'Nano 16×16'
 *     <= 10 g  -> 'Mini 20×20'
 *     > 10 g   -> 'Full 30.5×30.5'
 */

export const FC_DB: FpvFcClass[] = [
  {
    id: 'fc_nano_wing',
    label: 'Wing FC Nano 20×20 (F4/F405, 4–6 PWM, BEC 5V)',
    mountPattern: '20×20 mm',
    pwmOutputs: { min: 4, typical: 6, max: 6 },
    cellsS: [2, 3, 4],
    weightG: { min: 5, typical: 8, max: 11 },
  },
  {
    id: 'fc_mini_wing',
    label: 'Wing FC Mini (F405/F722, 6–8 PWM, BEC 5V+9V, baro)',
    mountPattern: '20×20 mm / wing',
    pwmOutputs: { min: 6, typical: 7, max: 8 },
    cellsS: [2, 3, 4, 6],
    weightG: { min: 12, typical: 16, max: 22 },
  },
  {
    id: 'fc_full_wing',
    label: 'Wing FC Full 30.5×30.5 (F405/H743, 8–12 PWM, dual BEC, GPS/airspeed)',
    mountPattern: '30.5×30.5 mm',
    pwmOutputs: { min: 8, typical: 10, max: 12 },
    cellsS: [3, 4, 6],
    weightG: { min: 22, typical: 28, max: 38 },
  },
];

export const VTX_DB: FpvVtxClass[] = [
  {
    id: 'vtx_nano_400mw',
    sizeClass: 'Nano 16×16',
    label: 'Analog VTX 5.8 GHz 25–400 mW (Nano)',
    powerMw: { min: 25, typical: 200, max: 400 },
    band: '5.8 GHz analog',
    weightG: { min: 1.8, typical: 2.8, max: 4.0 },
  },
  {
    id: 'vtx_mini_800mw',
    sizeClass: 'Mini 20×20',
    label: 'Analog VTX 5.8 GHz 25–800 mW (Mini)',
    powerMw: { min: 25, typical: 400, max: 800 },
    band: '5.8 GHz analog',
    weightG: { min: 5.0, typical: 7.5, max: 10.0 },
  },
  {
    id: 'vtx_full_1600mw',
    sizeClass: 'Full 30.5×30.5',
    label: 'VTX 5.8 GHz 1–2 W / Digital HD Air Unit (Full)',
    powerMw: { min: 600, typical: 1200, max: 2000 },
    band: '5.8 GHz analog / digital HD',
    weightG: { min: 14.0, typical: 20.0, max: 32.0 },
  },
];

export const CAMERA_DB: FpvCameraClass[] = [
  {
    id: 'cam_nano_14mm',
    label: 'FPV Camera Nano 14 mm (CMOS low-light)',
    widthMm: { min: 14, typical: 14, max: 14 },
    weightG: { min: 3.5, typical: 5.0, max: 7.0 },
  },
  {
    id: 'cam_micro_19mm',
    label: 'FPV Camera Micro 19 mm (WDR analog / HD)',
    widthMm: { min: 19, typical: 19, max: 19 },
    weightG: { min: 8.0, typical: 12.0, max: 16.0 },
  },
  {
    id: 'cam_full_22mm',
    label: 'FPV Camera Full / HD 19–22 mm (wide FOV / pan-tilt)',
    widthMm: { min: 19, typical: 21, max: 22 },
    weightG: { min: 14.0, typical: 20.0, max: 30.0 },
  },
];

export const RX_DB: FpvRxClass[] = [
  {
    id: 'rx_24g_nano',
    label: 'RX 2.4 GHz Serial Nano (ELRS / CRSF / S.BUS)',
    band: '2.4 GHz',
    telemetry: true,
    weightG: { min: 1.0, typical: 2.0, max: 4.0 },
  },
  {
    id: 'rx_24g_diversity',
    label: 'RX 2.4 GHz Diversity (ELRS / CRSF, antena ganda)',
    band: '2.4 GHz',
    telemetry: true,
    weightG: { min: 3.0, typical: 5.5, max: 9.0 },
  },
  {
    id: 'rx_900m_lr',
    label: 'RX 868/915 MHz Long-Range Diversity (ELRS / Crossfire)',
    band: '868/915 MHz',
    telemetry: true,
    weightG: { min: 5.0, typical: 9.0, max: 15.0 },
  },
];

/**
 * Determine whether a PlaneConfig represents an FPV build by default.
 * Uses the aircraft's explicit FPV hardware switches (VTX or FPV camera enabled),
 * so pure LOS presets (trainer, glider, slope wing) stay without FPV unless enabled.
 */
export function isFpvBuild(cfg: PlaneConfig): boolean {
  return Boolean(cfg.electronics.vtx.enabled || cfg.electronics.fpvCam.enabled);
}

function sumRanges(ranges: Range[]): Range {
  return {
    min: Number(ranges.reduce((s, r) => s + r.min, 0).toFixed(1)),
    typical: Number(ranges.reduce((s, r) => s + r.typical, 0).toFixed(1)),
    max: Number(ranges.reduce((s, r) => s + r.max, 0).toFixed(1)),
  };
}

function selectFc(
  cfg: PlaneConfig,
  auwG: number,
  requiredPwm: number,
  batteryCellsS: number,
): FpvFcClass {
  const compatible = FC_DB.filter(
    (fc) => fc.pwmOutputs.typical >= requiredPwm && fc.cellsS.includes(batteryCellsS),
  );
  const pool = compatible.length > 0 ? compatible : FC_DB;

  if (auwG >= FPV_LONGRANGE_AUW_G || cfg.wingspan >= FPV_LONGRANGE_SPAN_MM || requiredPwm >= 7) {
    return pool[pool.length - 1];
  }
  if (auwG < FPV_COMPACT_AUW_G && cfg.fuseWidth < FPV_NARROW_NOSE_MM && requiredPwm <= 5) {
    return pool[0];
  }
  return pool.find((fc) => fc.id === 'fc_mini_wing') ?? pool[0];
}

function selectVtx(cfg: PlaneConfig, auwG: number): FpvVtxClass {
  if (auwG >= FPV_LONGRANGE_AUW_G || cfg.wingspan >= FPV_LONGRANGE_SPAN_MM) {
    return VTX_DB[2]; // Full 30.5×30.5 (1–2W / HD)
  }
  if (auwG < FPV_COMPACT_AUW_G) {
    return VTX_DB[0]; // Nano 16×16 (25–400mW)
  }
  return VTX_DB[1]; // Mini 20×20 (25–800mW)
}

function selectCamera(cfg: PlaneConfig, auwG: number): FpvCameraClass {
  const fitting = CAMERA_DB.filter((c) => c.widthMm.max <= Math.max(cfg.fuseWidth, 14));
  const pool = fitting.length > 0 ? fitting : [CAMERA_DB[0]];

  if (
    (auwG >= FPV_LONGRANGE_AUW_G || cfg.wingspan >= FPV_LONGRANGE_SPAN_MM) &&
    cfg.fuseWidth >= FPV_WIDE_NOSE_MM
  ) {
    return pool[pool.length - 1];
  }
  if (auwG < FPV_COMPACT_AUW_G || cfg.fuseWidth < FPV_NARROW_NOSE_MM) {
    return pool[0];
  }
  return pool.find((c) => c.id === 'cam_micro_19mm') ?? pool[0];
}

function selectRx(cfg: PlaneConfig, auwG: number, style: FlyingStyle): FpvRxClass {
  if (
    (auwG >= FPV_LONGRANGE_AUW_G || cfg.wingspan >= FPV_LONGRANGE_SPAN_MM) &&
    style === 'fpv_efficiency'
  ) {
    return RX_DB[2]; // 868/915 MHz Long-Range Diversity
  }
  if (auwG < FPV_COMPACT_AUW_G) {
    return RX_DB[0]; // 2.4 GHz Serial Nano
  }
  return RX_DB[1]; // 2.4 GHz Diversity
}

/**
 * Recommend a complete fixed-wing FPV avionics kit (FC, VTX, camera, RX) sized for
 * the airframe's AUW, wingspan, nose width, PWM channel count, and battery cell count.
 */
export function recommendFpvKit(opts: {
  cfg: PlaneConfig;
  auwG: number;
  style: FlyingStyle;
  motorCount: number;
  totalServoCount: number;
  batteryCellsS: number;
}): FpvKit {
  const requiredPwm = opts.motorCount + opts.totalServoCount;
  const fc = selectFc(opts.cfg, opts.auwG, requiredPwm, opts.batteryCellsS);
  const vtx = selectVtx(opts.cfg, opts.auwG);
  const camera = selectCamera(opts.cfg, opts.auwG);
  const rx = selectRx(opts.cfg, opts.auwG, opts.style);
  const totalWeightG = sumRanges([fc.weightG, vtx.weightG, camera.weightG, rx.weightG]);

  return { fc, vtx, camera, rx, totalWeightG };
}
