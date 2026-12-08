import type { PlaneConfig } from '../types';
import { getMotorSize } from '../hardware/componentSizes';
import { getMaterial } from '../materials/materials';
import { getElevatorHingeFrac, getFuseDimsAtX, getFuselagePodLength } from './fuselageShape';
import { filletCorner, getTwinBoomZ } from './stations';

/**
 * Empennage planform shared by the 3D loft (hybrid), the built-up lattice parts and W&B.
 * Horizontal stab: tapered, rounded tips, straight elevator hinge line.
 * Fin:
 *  - Tailed models: vertical/swept rudder hinge line (Cessna 172 v2: 15° sweep), dorsal fillet, rounded top.
 *  - Tailless flying wings: sleek winglet-style swept trapezoid (rounded or square tip, no dorsal hump),
 *    optional straight-axis tapered rudder hinge, and automatic pusher-propeller clearance.
 */

export const STAB_TIP_ROUND_U = 0.78;
export const FIN_TOP_ROUND_T = 0.72;
export const FIN_DORSAL_T = 0.3;

export function getStabTipRoundU(cfg: PlaneConfig): number {
  if (cfg.hStabRoundPct === undefined) return STAB_TIP_ROUND_U;
  const pct = Math.min(100, Math.max(0, cfg.hStabRoundPct));
  return pct === 0 ? 1 : Math.max(0.05, 1 - pct / 100);
}

export function getFinTopRoundT(cfg: PlaneConfig): number {
  if (cfg.vStabRoundPct === undefined) return FIN_TOP_ROUND_T;
  const pct = Math.min(100, Math.max(0, cfg.vStabRoundPct));
  return pct === 0 ? 1 : Math.max(0.05, 1 - pct / 100);
}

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

/** Effective fin tip chord (mm): guards against presets where `vStabTip` was left at 0 when fin was off. */
export function getEffectiveVStabTip(cfg: PlaneConfig): number {
  if (cfg.vStabTip > 10) return Math.min(cfg.vStabRoot, cfg.vStabTip);
  return Math.round(cfg.vStabRoot * 0.52);
}

/** Fin trailing-edge sweep angle (degrees). */
export function getFinSweepDeg(cfg: PlaneConfig): number {
  if (cfg.vStabSweepDeg !== undefined) return cfg.vStabSweepDeg;
  if (
    cfg.planeType === 'cessna172_v2' ||
    cfg.planeType === 'cessna172_foam' ||
    cfg.planeType === 'cessna172_chamfer_deck' ||
    cfg.planeType === 'cessna172_chamfer'
  )
    return 15;
  if (!cfg.hasTail) return cfg.planeType === 'delta' ? 24 : 18;
  return 0;
}

/** Tangent of the fin trailing-edge sweep angle; 0 = upright. */
export function getFinSweepTan(cfg: PlaneConfig): number {
  const deg = getFinSweepDeg(cfg);
  return deg ? Math.tan((deg * Math.PI) / 180) : 0;
}

/** Empennage configuration for tailed aircraft. */
export function getTailType(cfg: PlaneConfig): 'conventional' | 't_tail' | 'v_tail' {
  if (!cfg.hasTail || cfg.hasTwinBoom) return 'conventional';
  return cfg.tailType ?? 'conventional';
}

/** V-Tail dihedral angle per side from horizontal (degrees, clamped 20..60, default 38). */
export function getVTailAngleDeg(cfg: PlaneConfig): number {
  return Math.min(60, Math.max(20, cfg.vTailAngleDeg ?? 38));
}

export interface TailFrame {
  tailType: 'conventional' | 't_tail' | 'v_tail';
  vTailAngleRad: number;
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
  stabRoundU: number;
  stabSweepTan: number;
  elevTeRoundPct: number;
  finRoundT: number;
}

/** Root trailing-edge X of a tailless flying wing's centre fin, shifted forward to clear any pusher prop. */
function getTaillessFinRootTeX(cfg: PlaneConfig, podLen: number, hZ: number): number {
  let L = podLen - (cfg.vStabOffsetMm ?? 0);
  if (cfg.propulsion.mode === 'single_pusher' && cfg.vStabHeight > 20) {
    const rearDims = getFuseDimsAtX(cfg, podLen);
    const rearX = Math.max(podLen, cfg.wingOffsetX + cfg.rootChord + 4);
    const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
    const propDiscX = rearX + motor.lengthMm + 6;
    const propTopY = rearDims.zc + cfg.propulsion.propDiaMm / 2 + 8;
    const vInArc = Math.min(cfg.vStabHeight, Math.max(0, propTopY - hZ));
    const maxTeAtRoot = Math.min(podLen - 3, propDiscX - 12 - vInArc * getFinSweepTan(cfg));
    L = Math.min(L, maxTeAtRoot);
  }
  return Math.max(Math.min(podLen - 3, cfg.vStabRoot + 16), L);
}

export function getTailFrame(cfg: PlaneConfig): TailFrame {
  const tailType = getTailType(cfg);
  const vTailAngleRad = tailType === 'v_tail' ? (getVTailAngleDeg(cfg) * Math.PI) / 180 : 0;
  const podLen = getFuselagePodLength(cfg);
  const lastDims = getFuseDimsAtX(cfg, podLen);
  const hZ = lastDims.zc + lastDims.h * 0.25;
  const L = !cfg.hasTail && !cfg.hasTwinBoom ? getTaillessFinRootTeX(cfg, podLen, hZ) : cfg.fuseLength;
  const tTailH = Math.max(20, cfg.vStabHeight);
  const hY = cfg.hasTwinBoom
    ? hZ + cfg.vStabHeight * 0.85
    : tailType === 't_tail'
      ? hZ + tTailH
      : hZ;
  const dxTop = tailType === 't_tail' ? getFinSweepTan(cfg) * tTailH : 0;
  return {
    tailType,
    vTailAngleRad,
    hZ,
    hY,
    hX: cfg.fuseLength + dxTop - cfg.hStabChord,
    hHalf: cfg.hStabSpan / 2,
    c0: cfg.hStabChord,
    c1: cfg.hStabChord * 0.82,
    L,
    finZ: cfg.hasTwinBoom ? [-getTwinBoomZ(cfg), getTwinBoomZ(cfg)] : [0],
    hasStab: cfg.hasTail && cfg.hStabSpan > 20 && cfg.hStabChord > 20,
    hasFin: tailType !== 'v_tail' && cfg.vStabHeight > 20 && cfg.vStabRoot > 20,
    stabRoundU: getStabTipRoundU(cfg),
    stabSweepTan: cfg.hStabSweepDeg ? Math.tan((cfg.hStabSweepDeg * Math.PI) / 180) : 0,
    elevTeRoundPct: Math.min(100, Math.max(0, cfg.elevatorTeRoundPct ?? 0)),
    finRoundT: getFinTopRoundT(cfg),
  };
}

/** Stab section at |span fraction| u: world LE x and chord (rounded tip pulls the LE back). */
export function stabStation(tf: TailFrame, u: number): { xLE: number; chord: number } {
  const cBase = tf.c0 + (tf.c1 - tf.c0) * u;
  const xBase = tf.hX + (tf.c0 - cBase) * 0.55 + tf.stabSweepTan * u * tf.hHalf;
  const f = roundedTipFactor(u, tf.stabRoundU);
  const xLE = xBase + cBase * (1 - f) * 0.75;
  let chord = cBase * f;
  if (tf.elevTeRoundPct > 0) {
    const tePull = (tf.elevTeRoundPct / 100) * cBase * (1 - Math.sqrt(Math.max(0, 1 - u * u))) * 0.35;
    chord = Math.max(4, chord - tePull);
  }
  return { xLE, chord };
}

/**
 * Aft shift (mm) of the swept fin and rudder at height v above the fin root. They lean back about the
 * stab plane, so the fin root, the stab and the elevator joiner (on the hinge line there) stay put.
 */
export function finSweepShift(cfg: PlaneConfig, tf: TailFrame, v: number): number {
  const k = getFinSweepTan(cfg);
  if (!k) return 0;
  return tf.tailType === 't_tail' ? k * v : k * (v - (tf.hY - tf.hZ));
}

/**
 * Winglet-inspired side profile and straight hinge geometry for a tailless flying wing's centre fin,
 * in fin-local coordinates (u = x - tf.L, v = y - tf.hZ).
 */
export function taillessFinProfile(cfg: PlaneConfig) {
  const H = Math.max(20, cfg.vStabHeight);
  const c0 = Math.max(20, cfg.vStabRoot);
  const wantRudder = cfg.vStabRudder ?? true;
  const rawC1 = getEffectiveVStabTip(cfg);
  const c1 = wantRudder ? Math.min(c0, Math.max(28, rawC1)) : Math.min(c0, Math.max(15, rawC1));
  const dxTe = H * getFinSweepTan(cfg);

  const rudFrac = Math.min(0.45, Math.max(0.2, (cfg.vStabRudderPct ?? 32) / 100));
  const r0 = Math.min(c0 - 20, Math.max(14, c0 * rudFrac));
  const r1 = Math.min(c1 - 16, Math.max(10, c1 * rudFrac));
  const hasRudder = wantRudder && c0 >= 48 && c1 >= 28 && H >= 40 && c0 - r0 >= 18 && c1 - r1 >= 15;

  const uH0 = -r0;
  const uH1 = dxTe - r1;
  const rudHingeU = (v: number) => uH0 + ((uH1 - uH0) * v) / H;
  const uLE = (v: number) => -c0 + ((dxTe - c1 + c0) * v) / H;
  const uTE = (v: number) => (dxTe * v) / H;

  // Extend below v = 0 along the true edge slopes so subtracting the sloped pod deck leaves no step
  const vLow = -32;
  const corners: [number, number][] = [
    [uLE(vLow), vLow],
    [uTE(vLow), vLow],
    [dxTe, H],
    [dxTe - c1, H],
  ];

  let outline: [number, number][] = corners;
  if ((cfg.vStabTipStyle ?? 'rounded') === 'rounded') {
    const dTe = Math.min(0.06 * H, hasRudder ? Math.max(2, r1 - 3.5) : 0.14 * c1);
    outline = filletCorner(outline, 2, 0, 10, dTe);
    const leLen = Math.hypot(dxTe - c1 - (-c0), H);
    const dLe = Math.min(0.55 * leLen, hasRudder ? Math.max(4, c1 - r1 - 4) : 0.62 * c1);
    outline = filletCorner(outline, outline.length - 1, 0, 24, dLe);
  } else {
    // Subtle 2 mm laser-safe corner relief on square delta tips
    outline = filletCorner(outline, 2, 2, 6);
    outline = filletCorner(outline, outline.length - 1, 2, 6);
  }

  return { H, c0, c1, dxTe, corners, outline, hasRudder, uH0, uH1, rudHingeU, uLE, uTE };
}

/**
 * Fin section at height fraction t: world LE x, chord (TE is the tail post L, shifted aft by the
 * sweep) and the reference chord used for thickness (excludes the dorsal fillet).
 */
export function finStation(cfg: PlaneConfig, tf: TailFrame, t: number): { xLE: number; chord: number; thickRef: number } {
  if (!cfg.hasTail) {
    const tfp = taillessFinProfile(cfg);
    const v = t * tfp.H;
    const chord = Math.max(4, tfp.uTE(v) - tfp.uLE(v));
    return { xLE: tf.L + tfp.uLE(v), chord, thickRef: chord };
  }
  const { chord, thickRef } = finChord(cfg, t);
  return { xLE: tf.L - chord + finSweepShift(cfg, tf, t * cfg.vStabHeight), chord, thickRef };
}

function finChord(cfg: PlaneConfig, t: number): { chord: number; thickRef: number } {
  const cTip = getEffectiveVStabTip(cfg);
  const cBase = cfg.vStabRoot + (cTip - cfg.vStabRoot) * t;
  const tR = getFinTopRoundT(cfg);
  const thickRef = cBase * roundedTipFactor(t, tR);
  const filletScale = cfg.vStabRoundPct !== undefined && cfg.vStabRoundPct >= 65 ? 0.25 : 0.5;
  const fillet = t < FIN_DORSAL_T ? cfg.vStabRoot * filletScale * (1 - t / FIN_DORSAL_T) ** 2 : 0;
  return { chord: thickRef + fillet, thickRef };
}

/** World X of the fin root's LE (dorsal fillet included on tailed planes). Needs no tail frame, so the body shape may use it. */
export function getFinRootLeX(cfg: PlaneConfig): number {
  if (!cfg.hasTail) {
    const podLen = getFuselagePodLength(cfg);
    const d = getFuseDimsAtX(cfg, podLen);
    return getTaillessFinRootTeX(cfg, podLen, d.zc + d.h * 0.25) - cfg.vStabRoot;
  }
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
  const xElev = tf.hX + tf.c0 * getElevatorHingeFrac(cfg);
  const single = tf.hasStab && tf.hasFin && tf.finZ.length === 1 && tf.tailType === 'conventional';
  const sin = Math.sin((25 * Math.PI) / 180);
  const post = getFuseDimsAtX(cfg, Math.min(xElev, getFuselagePodLength(cfg)));

  if (!cfg.hasTail) {
    const tfp = taillessFinProfile(cfg);
    const podLen = getFuselagePodLength(cfg);
    const podTopAt = (x: number) => {
      const d = getFuseDimsAtX(cfg, Math.min(podLen, Math.max(0, x)));
      return d.zc + d.h / 2 + 2 - tf.hZ;
    };
    const rudFloor = Math.max(0, podTopAt(tf.L + tfp.uH0), podTopAt(tf.L)) + 2;
    const rudVMin = Math.min(tfp.H - 8, rudFloor + 2);
    const rudVMax = Math.max(rudVMin + 4, tfp.H - 4);
    return {
      gap,
      xElev,
      xRud: tf.L + tfp.uH0,
      hasRudder: tf.hasFin && tfp.hasRudder,
      rudHingeAt: (v: number) => tf.L + tfp.rudHingeU(v),
      rudChordAt: (v: number) => Math.max(8, tfp.uTE(v) - tfp.rudHingeU(v)),
      rudFloor,
      rudVMin,
      rudVMax,
      single: false,
      notchHalf: 0,
      notchAt: () => 0,
      rudBottom: rudFloor,
    };
  }

  const rudFrac = cfg.vStabRudderPct !== undefined ? Math.min(0.6, Math.max(0.2, cfg.vStabRudderPct / 100)) : null;
  const xRud = rudFrac !== null ? tf.L - cfg.vStabRoot * rudFrac : single ? xElev : tf.L - cfg.vStabRoot * 0.35;
  const rudBottom = single ? post.zc - post.h / 2 - tf.hZ : 0;
  const rudVMin = single ? 4 : 6;
  const rudTopClear = tf.tailType === 't_tail' ? Math.max(rudVMin + 6, cfg.vStabHeight - 8) : Math.max(rudVMin + 6, cfg.vStabHeight - 6);
  const rudVMax = rudTopClear;
  return {
    gap,
    xElev,
    xRud,
    hasRudder: tf.hasFin,
    /** Rudder hinge X at height v above the fin root (leans back with the sweep) */
    rudHingeAt: (v: number) => xRud + finSweepShift(cfg, tf, v),
    rudChordAt: () => Math.max(8, tf.L - xRud),
    rudFloor: rudBottom,
    rudVMin,
    rudVMax,
    single,
    /** Half-width of the gap between the elevator halves at the root TE (rudder swings ±25°); 0 = one piece */
    notchHalf: single ? t / 2 + (tf.L - xRud) * sin + 1.5 : 0,
    /**
     * The halves' inner edges are slanted along the rudder's sweep: half-gap at station x (aft of the
     * hinge) is notchAt(x) — narrow at the hinge, widening to the trailing edge.
     */
    notchAt: (x: number) => (single ? t / 2 + 1.5 + Math.max(0, x - xRud) * Math.tan((25 * Math.PI) / 180) : 0),
    /** Rudder lower edge relative to the fin root (tail post bottom on a single-fin tail) */
    rudBottom,
  };
}
