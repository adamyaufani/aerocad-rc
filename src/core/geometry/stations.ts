import type { PlaneConfig } from '../types';
import { getWingAttach } from '../types';
import type { WingStressResult } from '../structure/wingStress';
import { generateAirfoil } from '../airfoil/naca';
import { getFuseDimsAtX, getFuselagePodLength, getWingBaseZ } from './fuselageShape';

/** Shared wing/fuselage station math used by 3D meshes, structural parts and templates. */

export const TWIN_BOOM_RADIUS = 5;

/** Spanwise (Three.js Z) offset of each twin tail boom / fin. */
export function getTwinBoomZ(cfg: PlaneConfig): number {
  return cfg.hStabSpan * 0.44;
}

export function interpStress(stress: WingStressResult | null, u: number): { ratio: number; flex: number } {
  if (!stress || stress.samples.length === 0) return { ratio: 0, flex: 0 };
  const idxF = u * (stress.samples.length - 1);
  const i0 = Math.floor(idxF);
  const i1 = Math.min(stress.samples.length - 1, i0 + 1);
  const t = idxF - i0;
  const s0 = stress.samples[i0];
  const s1 = stress.samples[i1];
  return {
    ratio: s0.stressRatio + (s1.stressRatio - s0.stressRatio) * t,
    flex: s0.deflectionMm + (s1.deflectionMm - s0.deflectionMm) * t,
  };
}

export function getFormerPoly2D(w: number, h: number, yCenter: number, shape: PlaneConfig['fuseShape']): [number, number][] {
  const hw = w / 2;
  const hh = h / 2;
  if (shape === 'box') {
    return [
      [-hw, yCenter + hh],
      [hw, yCenter + hh],
      [hw, yCenter - hh],
      [-hw, yCenter - hh],
    ];
  }
  if (shape === 'chamfered') {
    const c = 0.28;
    return [
      [-hw * (1 - c), yCenter + hh],
      [hw * (1 - c), yCenter + hh],
      [hw, yCenter + hh * (1 - c)],
      [hw, yCenter - hh * (1 - c)],
      [hw * (1 - c), yCenter - hh],
      [-hw * (1 - c), yCenter - hh],
      [-hw, yCenter - hh * (1 - c)],
      [-hw, yCenter + hh * (1 - c)],
    ];
  }
  // Oval 32-point profile (fine enough to shade smoothly and to cut as a clean curve)
  const pts: [number, number][] = [];
  const segs = 32;
  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    pts.push([Math.sin(ang) * hw, yCenter + Math.cos(ang) * hh]);
  }
  return pts;
}

export function getWingStation3D(
  cfg: PlaneConfig,
  u: number,
  side: -1 | 1,
  stress: WingStressResult | null,
  applyFlex: boolean
) {
  const halfSpan = cfg.wingspan / 2;
  const z = side * u * halfSpan; // Spanwise along Three.js Z
  const chord = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
  const xLE = cfg.wingOffsetX + cfg.sweepMm * u;
  const dihRad = (cfg.dihedralDeg * Math.PI) / 180;
  const st = interpStress(stress, u);
  const flexY = applyFlex ? st.flex : 0;
  const yBase = getWingBaseZ(cfg) + Math.abs(z) * Math.tan(dihRad) + flexY;
  const twistRad = ((cfg.washoutDeg * u) * Math.PI) / 180;
  return { u, side, z, chord, xLE, yBase, twistRad, stressRatio: st.ratio };
}

export function airfoilPointToWorld(
  fx: number,
  fy: number,
  st: ReturnType<typeof getWingStation3D>
): [number, number, number] {
  // Rotate around 25% chord for washout twist
  const dx = (fx - 0.25) * st.chord;
  const dy = fy * st.chord;
  const cosT = Math.cos(st.twistRad);
  const sinT = Math.sin(st.twistRad);
  const rx = dx * cosT + dy * sinT + 0.25 * st.chord;
  const ry = -dx * sinT + dy * cosT;
  return [st.xLE + rx, st.yBase + ry, st.z];
}

/**
 * Spanwise fraction where the rounded wingtip block starts (1 = square tip, no blend).
 * The block is a sanded foam/balsa tip outboard of the last rib; span stays exactly cfg.wingspan.
 */
export function getTipBlendStartU(cfg: PlaneConfig): number {
  if (cfg.hasWinglets || (cfg.tipStyle ?? 'rounded') === 'square') return 1;
  const half = cfg.wingspan / 2;
  const len = Math.min(cfg.tipChord * 0.5, half * 0.07);
  return Math.max(0.8, 1 - len / Math.max(half, 1));
}

/**
 * Spanwise fraction of the root ribs.
 * 0 → the wing sits on top of the fuselage (saddle) and one centre rib R0 lies on the centreline.
 * >0 → the wing passes through the fuselage (mid/low wing, flying-wing pod): there is no rib inside
 *      the fuselage; a pair of root ribs sits flush against the fuselage sides instead.
 */
export function getWingRootU(cfg: PlaneConfig): number {
  const halfSpan = cfg.wingspan / 2;
  // One-piece wing: single centre rib, the wing sits in a saddle regardless of how deep it is buried
  if (getWingAttach(cfg) === 'one_piece') return 0;
  if (halfSpan <= 0 || cfg.fuseWidth <= 0 || cfg.fuseHeight <= 0) return 0;
  const foil = generateAirfoil(cfg.airfoil, 24);
  const minFy = Math.min(...foil.lower.map(([, fy]) => fy));
  const maxFy = Math.max(...foil.upper.map(([, fy]) => fy));
  const yBase = getWingBaseZ(cfg);
  const wingBottom = yBase + minFy * cfg.rootChord;
  const wingTop = yBase + maxFy * cfg.rootChord;

  // Sample the fuselage under the root chord
  const podLen = getFuselagePodLength(cfg);
  let fuseTop = -Infinity;
  let fuseBottom = Infinity;
  let maxW = 0;
  for (let k = 0; k <= 8; k++) {
    const x = cfg.wingOffsetX + (k / 8) * cfg.rootChord;
    if (x < 0 || x > podLen) continue;
    const d = getFuseDimsAtX(cfg, x);
    fuseTop = Math.max(fuseTop, d.zc + d.h / 2);
    fuseBottom = Math.min(fuseBottom, d.zc - d.h / 2);
    maxW = Math.max(maxW, d.w);
  }
  if (maxW === 0) return 0;

  // How much of the root section is buried in the fuselage? A shallow saddle (high wing) keeps R0.
  const buried = Math.max(0, Math.min(wingTop, fuseTop) - Math.max(wingBottom, fuseBottom));
  const thickness = Math.max(1e-6, wingTop - wingBottom);
  if (buried / thickness < 0.4) return 0;

  const zRoot = maxW / 2 + cfg.ribThickness / 2;
  return Math.min(0.5, zRoot / halfSpan);
}

/**
 * Spanwise fraction of half-wing rib i (i = 0 is the root / centre rib; the outermost rib sits
 * where the tip block begins). Ribs are evenly spaced between the root and the tip block.
 */
export function getWingRibU(cfg: PlaneConfig, i: number, halfRibs: number): number {
  const uRoot = getWingRootU(cfg);
  const uEnd = getTipBlendStartU(cfg);
  return uRoot + (uEnd - uRoot) * (i / Math.max(1, halfRibs));
}
