import type { PlaneConfig } from '../types';
import { getFlapSpanU } from '../geometry/stations';
import { getEffectiveAirfoilMeta } from '../airfoil/naca';
import type { WeightBalanceResult } from './weightAndBalance';

export interface SpanAeroSample {
  u: number;          // 0 (root) -> 1 (tip)
  yMm: number;
  chordMm: number;
  localCl: number;
  localLiftNPerM: number;
  stallMargin: number; // >0 safe, <=0 stalled
}

export interface AeroSimResult {
  samples: SpanAeroSample[];
  clTotal: number;
  cdTotal: number;
  cdInduced: number;
  cdParasitic: number;
  glideRatioLD: number;
  liftForceN: number;
  dragForceN: number;
  stallSpeedKmh: number;
  /** Stall speed with full flap (null without flaps) */
  stallSpeedFlapKmh: number | null;
  cruiseSpeedKmh: number;
  minSinkRateMs: number;
  tipStallRisk: 'LOW' | 'MODERATE' | 'HIGH';
  tipStallAdvice: string;
  reynoldsNum: number;
}

const AIR_RHO = 1.225; // kg/m^3 sea level
const AIR_NU = 1.48e-5; // kinematic viscosity m^2/s

/**
 * Real-time Schrenk / Prandtl Lifting-Line approximation for RC wings.
 * Computes spanwise lift distribution, stall speed, glide ratio, and tip-stall tendency.
 */
/** Full flap deflection used by the Sim slider and the flapped stall speed (deg). */
export const FLAP_MAX_DEG = 40;

export function solveAerodynamics(cfg: PlaneConfig, wb: WeightBalanceResult): AeroSimResult {
  const foil = getEffectiveAirfoilMeta(cfg);
  const AR = Math.max(1.5, wb.aspectRatio);
  const bM = cfg.wingspan / 1000;
  const sM2 = wb.wingAreaDm2 / 100;
  const crM = cfg.rootChord / 1000;
  const ctM = cfg.tipChord / 1000;

  const vMs = Math.max(2, cfg.sim.airspeedKmh / 3.6);
  const qDyn = 0.5 * AIR_RHO * vMs * vMs; // dynamic pressure Pa
  const reynoldsNum = (vMs * (wb.macMm / 1000)) / AIR_NU;

  // Sweep angle reduces lift slope slightly
  const sweepRad = Math.atan(cfg.sweepMm / Math.max(cfg.wingspan / 2, 1));
  const cosSweep = Math.cos(sweepRad);

  // 3D finite-wing lift curve slope (per radian) via Helmbold / Prandtl formula
  const a0 = 2 * Math.PI * 0.92; // finite-Re RC airfoil slope
  const a3D = (a0 * cosSweep) / (Math.sqrt(1 + Math.pow((a0 * cosSweep) / (Math.PI * AR), 2)) + (a0 * cosSweep) / (Math.PI * AR));

  // Effective angle of attack including washout average
  const alphaEffDeg = cfg.sim.aoaDeg - foil.alphaZeroLiftDeg + cfg.washoutDeg * 0.4;
  const alphaEffRad = (alphaEffDeg * Math.PI) / 180;

  // Low-Re penalty on Cl_max
  const reFactor = Math.min(1.0, Math.max(0.76, 0.72 + 0.08 * Math.log10(Math.max(reynoldsNum / 20000, 1))));
  const clMaxWing = foil.clMax * reFactor * (0.94 + 0.06 * cosSweep);

  // Soft post-stall roll-off
  let clTotal = a3D * alphaEffRad;
  if (clTotal > clMaxWing) {
    const excess = clTotal - clMaxWing;
    clTotal = clMaxWing - Math.min(0.45, excess * 0.65);
  }
  clTotal = Math.max(-0.8, clTotal);

  // Oswald efficiency factor e
  const taperOpt = Math.abs(wb.taperRatio - 0.45);
  const eOswald = Math.max(0.62, Math.min(0.92, 0.88 - 0.18 * taperOpt - 0.08 * Math.abs(Math.sin(sweepRad))));

  // Parasitic drag: airfoil Cd0 + fuselage + tail + prop/EDF interference
  const fuseFrontalM2 = (cfg.fuseWidth * cfg.fuseHeight) / 1e6;
  const cdFuse = (0.14 * fuseFrontalM2) / Math.max(sM2, 0.01);
  const cdTail = cfg.hasTail ? 0.009 : 0.004;
  const cdParasitic = foil.cd0 + cdFuse + cdTail + (cfg.propulsion.mode === 'twin_wing' ? 0.006 : 0);
  const cdInduced = (clTotal * clTotal) / (Math.PI * AR * eOswald);
  const cdTotal = cdParasitic + cdInduced;

  const glideRatioLD = Math.abs(clTotal) > 0.05 ? Math.max(0, clTotal / Math.max(cdTotal, 0.005)) : 0;
  const liftForceN = qDyn * sM2 * clTotal;
  const dragForceN = qDyn * sM2 * cdTotal;

  // Characteristic speeds
  const weightN = (wb.totalMassG / 1000) * 9.81;
  const vStallMs = Math.sqrt((2 * weightN) / Math.max(AIR_RHO * sM2 * clMaxWing, 0.01));
  const stallSpeedKmh = vStallMs * 3.6;
  // Plain flap at full deflection: ΔCLmax ≈ 0.9 · (flapped area / wing area) · cos(hinge sweep) (Raymer)
  const flapZone = getFlapSpanU(cfg);
  let stallSpeedFlapKmh: number | null = null;
  if (flapZone) {
    const cAt = (u: number) => cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
    const flappedMm2 = cfg.wingspan * (flapZone.u1 - flapZone.u0) * (cAt(flapZone.u0) + cAt(flapZone.u1)) / 2;
    const ratio = Math.min(1, flappedMm2 / Math.max(wb.wingAreaDm2 * 1e4, 1));
    const dCl = 0.9 * ratio * cosSweep * Math.min(1, (cfg.flaps?.chordPct ?? 25) / 25);
    stallSpeedFlapKmh = Math.sqrt((2 * weightN) / Math.max(AIR_RHO * sM2 * (clMaxWing + dCl), 0.01)) * 3.6;
  }

  // Optimal cruise speed at best L/D (CL_best = sqrt(Cd0 * pi * AR * e))
  const clBestLD = Math.min(clMaxWing * 0.72, Math.sqrt(cdParasitic * Math.PI * AR * eOswald));
  const vCruiseMs = Math.sqrt((2 * weightN) / Math.max(AIR_RHO * sM2 * Math.max(clBestLD, 0.2), 0.01));
  const cruiseSpeedKmh = vCruiseMs * 3.6;

  // Minimum sink rate (CL^1.5 / CD max)
  const clMinSink = Math.min(clMaxWing * 0.85, Math.sqrt(3 * cdParasitic * Math.PI * AR * eOswald));
  const cdMinSink = cdParasitic + (clMinSink * clMinSink) / (Math.PI * AR * eOswald);
  const vMinSink = Math.sqrt((2 * weightN) / Math.max(AIR_RHO * sM2 * Math.max(clMinSink, 0.2), 0.01));
  const minSinkRateMs = vMinSink * (cdMinSink / Math.max(clMinSink, 0.1));

  // Spanwise Schrenk lift distribution (average of actual chord + elliptical chord)
  const N = 16;
  const samples: SpanAeroSample[] = [];
  let maxInnerRatio = 0;
  let maxOuterRatio = 0;

  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const yMm = u * (cfg.wingspan / 2);
    const cM = crM + (ctM - crM) * u;
    const cEllip = (4 * sM2) / (Math.PI * bM) * Math.sqrt(Math.max(0, 1 - u * u));
    const schrenkChord = 0.5 * (cM + cEllip);

    // Local washout twist reduces outer Cl (prevents tip stall!)
    const localTwistDeg = cfg.washoutDeg * u;
    const deltaClTwist = a3D * ((localTwistDeg * Math.PI) / 180) * 0.55;
    const normalizedCl = Math.min(clMaxWing * 1.15, (schrenkChord / Math.max(cM, 0.01)) * clTotal + deltaClTwist);
    const localLiftNPerM = qDyn * cM * Math.max(0, normalizedCl);
    const stallRatio = normalizedCl / Math.max(clMaxWing, 0.2);

    if (u <= 0.45) maxInnerRatio = Math.max(maxInnerRatio, stallRatio);
    if (u >= 0.65 && u <= 0.94) maxOuterRatio = Math.max(maxOuterRatio, stallRatio);

    samples.push({
      u,
      yMm,
      chordMm: cM * 1000,
      localCl: Math.max(0, normalizedCl),
      localLiftNPerM: isFinite(localLiftNPerM) ? localLiftNPerM : 0,
      stallMargin: clMaxWing - normalizedCl,
    });
  }

  // Tip-stall detection (crucial for tapered wings, Deltas, and Swept Flying Wings)
  let tipStallRisk: 'LOW' | 'MODERATE' | 'HIGH' = 'LOW';
  let tipStallAdvice = 'Karakter stall sehat (root stall lebih dulu dari tip).';
  const ratioDiff = maxOuterRatio - maxInnerRatio;
  if (ratioDiff > 0.09 || (wb.taperRatio < 0.48 && cfg.washoutDeg > -1.5)) {
    tipStallRisk = 'HIGH';
    tipStallAdvice = 'Risiko TIP-STALL tinggi! Tambahkan washout (-2° s/d -3.5°) atau perbesar Tip Chord agar tidak spin saat pelan.';
  } else if (ratioDiff > 0.02 || (wb.taperRatio < 0.62 && cfg.washoutDeg > -0.8)) {
    tipStallRisk = 'MODERATE';
    tipStallAdvice = 'Cenderung tip-stall moderat. Disarankan tambah washout -1.5° s/d -2° untuk mendarat lebih jinak.';
  }

  return {
    samples,
    clTotal,
    cdTotal,
    cdInduced,
    cdParasitic,
    glideRatioLD,
    liftForceN,
    dragForceN,
    stallSpeedKmh,
    stallSpeedFlapKmh,
    cruiseSpeedKmh,
    minSinkRateMs,
    tipStallRisk,
    tipStallAdvice,
    reynoldsNum,
  };
}
