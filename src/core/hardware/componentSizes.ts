import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getWingStation3D } from '../geometry/stations';

/**
 * Physical size classes for off-the-shelf RC hardware, picked from the weight the user enters.
 * Values are typical body dimensions (mm) of common parts in each class, used for 3D proportion,
 * fit checks and CG placement. They are representative, not a specific product's datasheet.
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

/** Brushless outrunner classes by mass (g). */
const M2 = { screw: 'M2' as const, holeMm: 2.2 };
const M3 = { screw: 'M3' as const, holeMm: 3.2 };
const M4 = { screw: 'M4' as const, holeMm: 4.2 };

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

export function getMotorSize(weightG: number): MotorSize {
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

/** Does the aileron/elevon servo (lying flat) fit inside the wing thickness at its station? */
export function getWingServoFit(cfg: PlaneConfig): { size: BoxSize; wingThickMm: number; fits: boolean } {
  const size = getServoSize(cfg.electronics.aileronServos.weightG);
  const u = cfg.electronics.aileronServos.spanPct / 100;
  const cf = cfg.electronics.aileronServos.chordPct / 100;
  const st = getWingStation3D(cfg, u, 1, null, false);
  const af = getAirfoilMidAndHeightAt(generateAirfoil(cfg.airfoil, 40), cf);
  const wingThickMm = af.thickness * st.chord;
  return { size, wingThickMm, fits: size.thickMm <= wingThickMm };
}
