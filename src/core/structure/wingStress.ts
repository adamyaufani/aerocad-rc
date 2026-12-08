import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { getEffectiveAirfoilMeta } from '../airfoil/naca';
import type { WeightBalanceResult } from '../aero/weightAndBalance';

export interface SpanStressSample {
  u: number;            // 0 (root) -> 1 (tip)
  yMm: number;
  shearN: number;
  momentNm: number;
  eiNm2: number;        // composite bending stiffness
  stressRatio: number;  // sigma / sigma_yield (0..1+ ; >1 = failure!)
  deflectionMm: number; // upward wing flex in mm
}

export interface WingStressResult {
  samples: SpanStressSample[];
  gLoad: number;
  rootMomentNm: number;
  maxTipDeflectionMm: number;
  minSafetyFactor: number;
  status: 'SAFE' | 'CAUTION' | 'CRITICAL';
  advice: string;
}

/**
 * Real-time Euler-Bernoulli cantilever beam solver for a composite RC half-wing
 * (Polyfoam/Balsa skin box + multi-spars + Plywood root joiner) under maneuver G-load.
 */
export function solveWingStress(cfg: PlaneConfig, wb: WeightBalanceResult): WingStressResult {
  const N = 20;
  const halfSpanM = (cfg.wingspan / 2) / 1000;
  const dy = halfSpanM / N;
  const gLoad = Math.max(1, cfg.sim.gLoad);

  // Total lift carried by one half-wing (fuselage/battery weight bends the wing up!)
  const halfLiftN = 0.5 * (wb.totalMassG / 1000) * 9.81 * gLoad;
  const foil = getEffectiveAirfoilMeta(cfg);
  const skinMat = getMaterial(cfg.materials.wingSkin);
  const joinerMat = getMaterial(cfg.materials.wingJoiner);

  // 1. Spanwise lift load density w(u) (N/m) using elliptical + chord average (Schrenk)
  const wArr: number[] = [];
  let wIntegral = 0;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const cRatio = (cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u) / Math.max(cfg.rootChord, 1);
    const ellip = Math.sqrt(Math.max(0.02, 1 - u * u));
    const shape = 0.5 * (cRatio + ellip);
    wArr.push(shape);
    if (i > 0) wIntegral += 0.5 * (wArr[i - 1] + shape) * dy;
  }
  const normScale = halfLiftN / Math.max(wIntegral, 1e-6);
  for (let i = 0; i <= N; i++) wArr[i] *= normScale;

  // 2. Integrate from tip (i=N) inward to root (i=0) to get Shear V(y) and Bending Moment M(y)
  const shear = new Array<number>(N + 1).fill(0);
  const moment = new Array<number>(N + 1).fill(0);
  for (let i = N - 1; i >= 0; i--) {
    shear[i] = shear[i + 1] + 0.5 * (wArr[i] + wArr[i + 1]) * dy;
    moment[i] = moment[i + 1] + 0.5 * (shear[i] + shear[i + 1]) * dy;
  }

  // 3. Composite section stiffness EI(u) and peak stress ratio at each station
  const eiArr = new Array<number>(N + 1).fill(0);
  const stressRatioArr = new Array<number>(N + 1).fill(0);

  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const chordM = (cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u) / 1000;
    const wingThickM = chordM * foil.thicknessRatio;
    const hBox = wingThickM * 0.72; // effective structural box height

    // Skin bending contribution (upper + lower skins spaced by hBox)
    const tSkinM = Math.min(skinMat.thicknessMm, 3.0) / 1000;
    const bSkinEff = chordM * 0.45;
    const I_skin = 2 * (bSkinEff * tSkinM * Math.pow(hBox / 2, 2));
    const E_skin = skinMat.youngsModulusGPa * 1e9;
    let totalEI = E_skin * I_skin;

    // Multi-spar contributions
    const sparContributors: { E: number; yMax: number; yieldPa: number }[] = [
      { E: E_skin, yMax: hBox / 2, yieldPa: skinMat.yieldStrengthMPa * 1e6 },
    ];

    for (const sp of cfg.spars) {
      if (!sp.enabled) continue;
      const spMat = getMaterial(sp.material);
      const E_sp = spMat.youngsModulusGPa * 1e9;
      let I_sp = 0;
      let yMax = 0;

      if (sp.shape === 'round') {
        const ro = (sp.sizeMm / 2) / 1000;
        const ri = spMat.id === 'carbon_tube' ? Math.max(0.0005, ro - 0.001) : 0;
        I_sp = (Math.PI / 4) * (Math.pow(ro, 4) - Math.pow(ri, 4));
        yMax = ro;
      } else {
        const bw = sp.sizeMm / 1000;
        const bh = Math.min(sp.heightMm / 1000, wingThickM * 0.85);
        I_sp = (bw * Math.pow(bh, 3)) / 12;
        yMax = bh / 2;
      }

      totalEI += E_sp * I_sp;
      sparContributors.push({ E: E_sp, yMax, yieldPa: spMat.yieldStrengthMPa * 1e6 });
    }

    // Plywood / composite wing joiner reinforces the inner 25% of half-span
    if (u <= 0.25) {
      const tJoinM = joinerMat.thicknessMm / 1000;
      const hJoinM = wingThickM * 0.68;
      const I_join = (tJoinM * Math.pow(hJoinM, 3)) / 12;
      const E_join = joinerMat.youngsModulusGPa * 1e9;
      totalEI += E_join * I_join;
      sparContributors.push({ E: E_join, yMax: hJoinM / 2, yieldPa: joinerMat.yieldStrengthMPa * 1e6 });
    }

    eiArr[i] = Math.max(totalEI, 0.05);

    // Bending stress in each constituent: sigma_k = E_k * (M / EI_total) * yMax_k
    const curvature = moment[i] / eiArr[i];
    let maxRatio = 0;
    for (const c of sparContributors) {
      const sigma = c.E * curvature * c.yMax;
      const ratio = sigma / Math.max(c.yieldPa, 1e5);
      // Weight spar/joiner failure fully; foam skin compresses mildly before catastrophic fail
      const effectiveRatio = c.E === E_skin && cfg.spars.some((s) => s.enabled) ? ratio * 0.55 : ratio;
      maxRatio = Math.max(maxRatio, effectiveRatio);
    }
    stressRatioArr[i] = maxRatio;
  }

  // 4. Integrate curvature kappa(y) = M(y)/EI(y) twice from root (0) -> tip (N) for deflection
  const slope = new Array<number>(N + 1).fill(0);
  const deflM = new Array<number>(N + 1).fill(0);
  for (let i = 1; i <= N; i++) {
    const k0 = moment[i - 1] / eiArr[i - 1];
    const k1 = moment[i] / eiArr[i];
    slope[i] = slope[i - 1] + 0.5 * (k0 + k1) * dy;
    deflM[i] = deflM[i - 1] + 0.5 * (slope[i - 1] + slope[i]) * dy;
  }

  const samples: SpanStressSample[] = [];
  let peakStressRatio = 0.001;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    peakStressRatio = Math.max(peakStressRatio, stressRatioArr[i]);
    samples.push({
      u,
      yMm: u * (cfg.wingspan / 2),
      shearN: shear[i],
      momentNm: moment[i],
      eiNm2: eiArr[i],
      stressRatio: stressRatioArr[i],
      deflectionMm: Math.min(cfg.wingspan * 0.18, deflM[i] * 1000),
    });
  }

  const minSafetyFactor = Math.min(25, 1 / Math.max(peakStressRatio, 0.04));
  const maxTipDeflectionMm = samples[N].deflectionMm;

  let status: 'SAFE' | 'CAUTION' | 'CRITICAL' = 'SAFE';
  let advice = `Struktur kokoh pada beban ${gLoad}G (Safety Factor ${minSafetyFactor.toFixed(1)}×).`;
  if (minSafetyFactor < 1.15) {
    status = 'CRITICAL';
    advice = `RAWAN PATAH pada ${gLoad}G (SF ${minSafetyFactor.toFixed(2)}×)! Perbesar diameter Carbon Spar, tambah Rear Spar, atau ganti Wing Joiner ke Plywood.`;
  } else if (minSafetyFactor < 1.8 || maxTipDeflectionMm > cfg.wingspan * 0.045) {
    status = 'CAUTION';
    advice = `Sayap mulai melentur cukup besar (${maxTipDeflectionMm.toFixed(1)} mm pada ${gLoad}G). Pertimbangkan naikkan diameter spar +2mm.`;
  }

  return {
    samples,
    gLoad,
    rootMomentNm: moment[0],
    maxTipDeflectionMm,
    minSafetyFactor,
    status,
    advice,
  };
}
