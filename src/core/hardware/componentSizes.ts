
import type { MotorPresetId } from '../types';

/**
 * Physical size classes for off-the-shelf RC hardware, picked from the weight the user enters
 * or an explicit real-scale motor preset (e.g. 2306, 2207, 2212).
 * Values are typical body dimensions (mm) of common parts in each class, used for 3D proportion,
 * fit checks and CG placement.
 */

export interface MotorSize {
  className: string;
  /** Rotating bell (can) diameter */
  diaMm: number;
  /** Mount face to prop adapter, excluding shaft */
  lengthMm: number;
  /** Typical cross ("X") mount: two hole-pair spacings on perpendicular diagonals */
  mount: { spacingA: number; spacingB: number; screw: 'M2' | 'M3' | 'M4'; holeMm: number; shaftClearMm: number };
}

export interface MotorPresetSpec extends MotorSize {
  id: Exclude<MotorPresetId, 'auto'>;
  label: string;
  weightG: number;
  thrustG: number;
  recommendedPropDiaMm: number;
}

/** Brushless outrunner classes by mass (g). */
const M2 = { screw: 'M2' as const, holeMm: 2.2 };
const M3 = { screw: 'M3' as const, holeMm: 3.2 };
const M4 = { screw: 'M4' as const, holeMm: 4.2 };

/** Explicit real-scale RC brushless motor presets with datasheet body dimensions (mm). */
export const MOTOR_PRESETS: MotorPresetSpec[] = [
  { id: '1404', label: '1404 Micro (Ø18.2×12.5 mm · 12×12 M2)', className: '1404 Micro', diaMm: 18.2, lengthMm: 12.5, weightG: 10, thrustG: 260, recommendedPropDiaMm: 102, mount: { spacingA: 12, spacingB: 12, ...M2, shaftClearMm: 6 } },
  { id: '1806', label: '1806 Mini (Ø23×16.5 mm · 12×16 M2)', className: '1806 Mini', diaMm: 23, lengthMm: 16.5, weightG: 18, thrustG: 420, recommendedPropDiaMm: 127, mount: { spacingA: 12, spacingB: 16, ...M2, shaftClearMm: 6 } },
  { id: '2205', label: '2205 Racing (Ø27.5×17.5 mm · 16×16 M3)', className: '2205', diaMm: 27.5, lengthMm: 17.5, weightG: 28, thrustG: 900, recommendedPropDiaMm: 127, mount: { spacingA: 16, spacingB: 16, ...M3, shaftClearMm: 8 } },
  { id: '2207', label: '2207 FPV/Speed (Ø27.8×19.5 mm · 16×16 M3)', className: '2207', diaMm: 27.8, lengthMm: 19.5, weightG: 33, thrustG: 1150, recommendedPropDiaMm: 130, mount: { spacingA: 16, spacingB: 16, ...M3, shaftClearMm: 8 } },
  { id: '2306', label: '2306 FPV/Twin (Ø28.5×18.5 mm · 16×16 M3)', className: '2306', diaMm: 28.5, lengthMm: 18.5, weightG: 33, thrustG: 1100, recommendedPropDiaMm: 130, mount: { spacingA: 16, spacingB: 16, ...M3, shaftClearMm: 8 } },
  { id: '2212', label: '2212 Classic RC (Ø27.8×27 mm · 16×19 M3)', className: '2212', diaMm: 27.8, lengthMm: 27, weightG: 52, thrustG: 900, recommendedPropDiaMm: 203, mount: { spacingA: 16, spacingB: 19, ...M3, shaftClearMm: 8 } },
  { id: '2216', label: '2216 High-Torque (Ø27.8×34 mm · 16×19 M3)', className: '2216', diaMm: 27.8, lengthMm: 34, weightG: 68, thrustG: 1250, recommendedPropDiaMm: 229, mount: { spacingA: 16, spacingB: 19, ...M3, shaftClearMm: 8 } },
  { id: '2814', label: '2814 Medium Scale (Ø35×34 mm · 19×25 M3)', className: '2814', diaMm: 35, lengthMm: 34, weightG: 105, thrustG: 1750, recommendedPropDiaMm: 254, mount: { spacingA: 19, spacingB: 25, ...M3, shaftClearMm: 10 } },
  { id: '3542', label: '3542 Heavy Cargo (Ø35×42 mm · 25×25 M3)', className: '3542', diaMm: 35, lengthMm: 42, weightG: 135, thrustG: 2100, recommendedPropDiaMm: 279, mount: { spacingA: 25, spacingB: 25, ...M3, shaftClearMm: 10 } },
  { id: '4250', label: '4250 Giant Scale (Ø42.5×50 mm · 25×30 M4)', className: '4250', diaMm: 42.5, lengthMm: 50, weightG: 210, thrustG: 3200, recommendedPropDiaMm: 330, mount: { spacingA: 25, spacingB: 30, ...M4, shaftClearMm: 12 } },
];

const MOTOR_PRESET_MAP = new Map<string, MotorPresetSpec>(MOTOR_PRESETS.map((p) => [p.id, p]));

export function getMotorPresetSpec(presetId?: MotorPresetId): MotorPresetSpec | null {
  if (!presetId || presetId === 'auto') return null;
  return MOTOR_PRESET_MAP.get(presetId) ?? null;
}

/** Mount spacings are the common patterns per class — always check against the actual motor. */
const MOTOR_CLASSES: (MotorSize & { maxG: number })[] = [
  { maxG: 25, className: '18xx', diaMm: 23, lengthMm: 20, mount: { spacingA: 12, spacingB: 16, ...M2, shaftClearMm: 6 } },
  { maxG: 45, className: '22xx (2204–2208)', diaMm: 28, lengthMm: 22, mount: { spacingA: 16, spacingB: 19, ...M3, shaftClearMm: 8 } },
  { maxG: 70, className: '22xx (2212–2216)', diaMm: 28, lengthMm: 30, mount: { spacingA: 16, spacingB: 19, ...M3, shaftClearMm: 8 } },
  { maxG: 110, className: '28xx (2814–2826)', diaMm: 35, lengthMm: 34, mount: { spacingA: 19, spacingB: 25, ...M3, shaftClearMm: 10 } },
  { maxG: 180, className: '35xx (3536–3542)', diaMm: 42, lengthMm: 42, mount: { spacingA: 25, spacingB: 30, ...M3, shaftClearMm: 12 } },
  { maxG: 320, className: '42xx (4240–4250)', diaMm: 50, lengthMm: 50, mount: { spacingA: 30, spacingB: 35, ...M4, shaftClearMm: 14 } },
  { maxG: Infinity, className: '50xx+', diaMm: 60, lengthMm: 56, mount: { spacingA: 35, spacingB: 40, ...M4, shaftClearMm: 16 } },
];

export function getMotorSize(weightG: number, presetId?: MotorPresetId): MotorSize {
  const preset = getMotorPresetSpec(presetId);
  if (preset) {
    return { className: preset.className, diaMm: preset.diaMm, lengthMm: preset.lengthMm, mount: { ...preset.mount } };
  }
  const c = MOTOR_CLASSES.find((m) => weightG <= m.maxG) ?? MOTOR_CLASSES[MOTOR_CLASSES.length - 1];
  return { className: c.className, diaMm: c.diaMm, lengthMm: c.lengthMm, mount: { ...c.mount } };
}

export interface BoxSize {
  className: string;
  /** Longest side */
  lengthMm: number;
  /** Thinnest side */
  thickMm: number;
  /** Remaining side */
  heightMm: number;
}

/** Servo body (case only, without mounting ears or output spline). */
const SERVO_CLASSES: (BoxSize & { maxG: number })[] = [
  { maxG: 4.5, className: 'Micro 3.7g', lengthMm: 20, thickMm: 8.5, heightMm: 18 },
  { maxG: 7, className: 'Micro 5g', lengthMm: 22, thickMm: 11, heightMm: 20 },
  { maxG: 12, className: 'Mini 9g', lengthMm: 23, thickMm: 12, heightMm: 22.5 },
  { maxG: 20, className: 'Mini MG 13–17g', lengthMm: 23, thickMm: 12.5, heightMm: 29 },
  { maxG: 35, className: 'Midi 25g', lengthMm: 32, thickMm: 17, heightMm: 34 },
  { maxG: Infinity, className: 'Standard 40g+', lengthMm: 40, thickMm: 20, heightMm: 38 },
];

export function getServoSize(weightG: number): BoxSize {
  const c = SERVO_CLASSES.find((s) => weightG <= s.maxG) ?? SERVO_CLASSES[SERVO_CLASSES.length - 1];
  return { className: c.className, lengthMm: c.lengthMm, thickMm: c.thickMm, heightMm: c.heightMm };
}

/** Brushless ESC (heat-shrunk board, without leads). */
const ESC_CLASSES: (BoxSize & { maxG: number })[] = [
  { maxG: 15, className: '12–20A', lengthMm: 35, thickMm: 7, heightMm: 20 },
  { maxG: 30, className: '30A', lengthMm: 45, thickMm: 10, heightMm: 25 },
  { maxG: 45, className: '40A', lengthMm: 55, thickMm: 12, heightMm: 28 },
  { maxG: 80, className: '60A', lengthMm: 65, thickMm: 14, heightMm: 32 },
  { maxG: Infinity, className: '80A+', lengthMm: 75, thickMm: 18, heightMm: 38 },
];

export function getEscSize(weightG: number): BoxSize {
  const c = ESC_CLASSES.find((e) => weightG <= e.maxG) ?? ESC_CLASSES[ESC_CLASSES.length - 1];
  return { className: c.className, lengthMm: c.lengthMm, thickMm: c.thickMm, heightMm: c.heightMm };
}

/** Analog/digital VTX on standard stack footprints. */
export function getVtxSize(weightG: number): BoxSize {
  if (weightG <= 4) return { className: 'Nano 16×16', lengthMm: 20, thickMm: 4, heightMm: 20 };
  if (weightG <= 10) return { className: 'Mini 20×20', lengthMm: 26, thickMm: 6, heightMm: 26 };
  return { className: 'Full 30.5×30.5', lengthMm: 36, thickMm: 9, heightMm: 36 };
}
