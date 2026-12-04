import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { ELEVATOR_HINGE_FRAC, getFuseDimsAtX, getFuselagePodLength } from './fuselageShape';
import { getTwinBoomZ } from './stations';

/**
 * Empennage planform shared by the 3D loft (hybrid), the built-up lattice parts and W&B.
 * Horizontal stab: tapered, rounded tips, straight elevator hinge line.
 * Fin: vertical rudder hinge line (Cessna 172 v2: fin and rudder swept back, getFinSweepTan), dorsal
 * fillet at the root, rounded top.
 */

export const STAB_TIP_ROUND_U = 0.78;
export const FIN_TOP_ROUND_T = 0.72;
export const FIN_DORSAL_T = 0.3;

/** Elliptical rounding factor for a tip that starts blending at uR. */
export function roundedTipFactor(u: number, uR: number): number {
  if (u <= uR) return 1;
  const s = Math.min(1, (u - uR) / (1 - uR));
  return Math.max(0.04, Math.sqrt(1 - s * s));
}

/** Station list: uniform to the blend start, then sine-spaced (dense at the very tip). */
export function spanStations(segs: number, uR: number, tipSegs: number): number[] {
  const us: number[] = [];
  const uEnd = uR < 1 ? uR : 1;
  for (let k = 0; k <= segs; k++) us.push((k / segs) * uEnd);
  if (uR < 1) for (let k = 1; k <= tipSegs; k++) us.push(uR + (1 - uR) * Math.sin((Math.PI / 2) * (k / tipSegs)));
  return us;
}

export interface TailFrame {
  /** Fin root / tail post height (world Y) */
  hZ: number;
  /** Horizontal stab mid-plane height (world Y) */
  hY: number;
  /** Stab root leading-edge X */
  hX: number;
  hHalf: number;
  c0: number;
  c1: number;
  /** Tail post X (stab and fin trailing edges at the root) */
  L: number;
  finZ: number[];
  hasStab: boolean;
  hasFin: boolean;
}

export function getTailFrame(cfg: PlaneConfig): TailFrame {
  const lastDims = getFuseDimsAtX(cfg, getFuselagePodLength(cfg));
  const hZ = lastDims.zc + lastDims.h * 0.25;
  return {
    hZ,
    hY: cfg.hasTwinBoom ? hZ + cfg.vStabHeight * 0.85 : hZ,
    hX: cfg.fuseLength - cfg.hStabChord,
    hHalf: cfg.hStabSpan / 2,
    c0: cfg.hStabChord,
    c1: cfg.hStabChord * 0.82,
    L: cfg.fuseLength,
    finZ: cfg.hasTwinBoom ? [-getTwinBoomZ(cfg), getTwinBoomZ(cfg)] : [0],
    hasStab: cfg.hasTail && cfg.hStabSpan > 20 && cfg.hStabChord > 20,
    hasFin: cfg.vStabHeight > 20 && cfg.vStabRoot > 20,
  };
}

/** Stab section at |span fraction| u: world LE x and chord (rounded tip pulls the LE back). */
export function stabStation(tf: TailFrame, u: number): { xLE: number; chord: number } {
  const cBase = tf.c0 + (tf.c1 - tf.c0) * u;
  const xBase = tf.hX + (tf.c0 - cBase) * 0.55;
  const f = roundedTipFactor(u, STAB_TIP_ROUND_U);
  return { xLE: xBase + cBase * (1 - f) * 0.75, chord: cBase * f };
}

/** Cessna 172 v2: fin and rudder swept back 15°, hinge line included (tan of the angle); 0 = upright. */
export function getFinSweepTan(cfg: PlaneConfig): number {
  return cfg.planeType === 'cessna172_v2' ? Math.tan((15 * Math.PI) / 180) : 0;
}

/**
 * Aft shift (mm) of the swept fin and rudder at height v above the fin root. They lean back about the
 * stab plane, so the fin root, the stab and the elevator joiner (on the hinge line there) stay put.
 */
export function finSweepShift(cfg: PlaneConfig, tf: TailFrame, v: number): number {
  const k = getFinSweepTan(cfg);
  return k ? k * (v - (tf.hY - tf.hZ)) : 0;
}

/**
 * Fin section at height fraction t: world LE x, chord (TE is the tail post L, shifted aft by the
 * sweep) and the reference chord used for thickness (excludes the dorsal fillet).
 */
export function finStation(cfg: PlaneConfig, tf: TailFrame, t: number): { xLE: number; chord: number; thickRef: number } {
  const { chord, thickRef } = finChord(cfg, t);
  return { xLE: tf.L - chord + finSweepShift(cfg, tf, t * cfg.vStabHeight), chord, thickRef };
}

function finChord(cfg: PlaneConfig, t: number): { chord: number; thickRef: number } {
  const cBase = cfg.vStabRoot + (cfg.vStabTip - cfg.vStabRoot) * t;
  const thickRef = cBase * roundedTipFactor(t, FIN_TOP_ROUND_T);
  const fillet = t < FIN_DORSAL_T ? cfg.vStabRoot * 0.5 * (1 - t / FIN_DORSAL_T) ** 2 : 0;
  return { chord: thickRef + fillet, thickRef };
}

/** World X of the fin root's LE (dorsal fillet included). Needs no tail frame, so the body shape may use it. */
export function getFinRootLeX(cfg: PlaneConfig): number {
  return cfg.fuseLength - finChord(cfg, 0).chord;
}

/**
 * Hinge layout of the elevator and rudder, shared by the lattice parts and the 3D control surfaces.
 * Single-fin tail (Cessna style): the fuselage ends at the tail post on the elevator hinge line and
 * the rudder hinges on the same post. The elevator is two halves joined by a U-shaped music wire,
 * with a gap between them in which the rudder swings; the rudder runs down to the bottom of the post.
 */
export function getTailHinges(cfg: PlaneConfig) {
  const tf = getTailFrame(cfg);
  const t = getMaterial(cfg.materials.tail).thicknessMm;
  const gap = 1.5;
  const xElev = tf.hX + tf.c0 * ELEVATOR_HINGE_FRAC;
  const single = tf.hasStab && tf.hasFin && tf.finZ.length === 1;
  const xRud = single ? xElev : tf.L - cfg.vStabRoot * 0.35;
  const sin = Math.sin((25 * Math.PI) / 180);
  const post = getFuseDimsAtX(cfg, Math.min(xElev, getFuselagePodLength(cfg)));
  return {
    gap,
    xElev,
    xRud,
    /** Rudder hinge X at height v above the fin root (leans back with the sweep) */
    rudHingeAt: (v: number) => xRud + finSweepShift(cfg, tf, v),
    single,
    /** Half-width of the gap between the elevator halves at the root TE (rudder swings ±25°); 0 = one piece */
    notchHalf: single ? t / 2 + (tf.L - xRud) * sin + 1.5 : 0,
    /**
     * The halves' inner edges are slanted along the rudder's sweep: half-gap at station x (aft of the
     * hinge) is notchAt(x) — narrow at the hinge, widening to the trailing edge.
     */
    notchAt: (x: number) => (single ? t / 2 + 1.5 + Math.max(0, x - xRud) * Math.tan((25 * Math.PI) / 180) : 0),
    /** Rudder lower edge relative to the fin root (tail post bottom on a single-fin tail) */
    rudBottom: single ? post.zc - post.h / 2 - tf.hZ : 0,
  };
}
