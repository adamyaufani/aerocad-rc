import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import {
  AIRFOIL_META,
  generateWingAirfoil,
  getAirfoilMidAndHeightAt,
  getEffectiveAirfoilMeta,
} from '../airfoil/naca';
import { solveAerodynamics } from '../aero/aerodynamics';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { computeModel } from '../model';
import { solveWingStress } from '../structure/wingStress';
import type { PlaneConfig } from '../types';

function maxProfileThickness(cfg: Pick<PlaneConfig, 'airfoil' | 'airfoilThicknessPct'>): number {
  const foil = generateWingAirfoil(cfg, 40);
  let maxT = 0;
  for (let i = 1; i < 40; i++) {
    const t = getAirfoilMidAndHeightAt(foil, i / 40).thickness;
    if (t > maxT) maxT = t;
  }
  return maxT;
}

describe('custom airfoil thickness (% chord)', () => {
  it('preserves native airfoil metadata and thickness when airfoilThicknessPct is undefined', () => {
    const cfg = PLANE_PRESETS.trainer.config;
    expect(cfg.airfoilThicknessPct).toBeUndefined();
    const meta = getEffectiveAirfoilMeta(cfg);
    expect(meta).toBe(AIRFOIL_META[cfg.airfoil]);
    const measured = maxProfileThickness(cfg);
    expect(measured).toBeCloseTo(meta.thicknessRatio, 2);
  });

  it('scales smooth NACA/MH airfoils thinner for speed (7%) and thicker for lift (16%)', () => {
    const base = PLANE_PRESETS.trainer.config; // NACA 2412 (12%)
    const thinCfg: PlaneConfig = { ...base, airfoilThicknessPct: 7 };
    const thickCfg: PlaneConfig = { ...base, airfoilThicknessPct: 16 };

    const tThin = maxProfileThickness(thinCfg);
    const tBase = maxProfileThickness(base);
    const tThick = maxProfileThickness(thickCfg);

    expect(tThin).toBeCloseTo(0.07, 2);
    expect(tBase).toBeCloseTo(0.12, 2);
    expect(tThick).toBeCloseTo(0.16, 2);
    expect(tThin).toBeLessThan(tBase);
    expect(tThick).toBeGreaterThan(tBase);
  });

  it('scales KFm stepped airfoils proportionally when airfoilThicknessPct is customized', () => {
    const base = { airfoil: 'kfm2' as const, airfoilThicknessPct: undefined };
    const thin = { airfoil: 'kfm2' as const, airfoilThicknessPct: 6 };
    const thick = { airfoil: 'kfm2' as const, airfoilThicknessPct: 15 };

    expect(maxProfileThickness(thin)).toBeLessThan(maxProfileThickness(base));
    expect(maxProfileThickness(thick)).toBeGreaterThan(maxProfileThickness(base));
  });

  it('propagates thickness to wing ribs, aerodynamics (lower Cd0 when thin), and wing stress', () => {
    const base = PLANE_PRESETS.trainer.config;
    const thinCfg: PlaneConfig = { ...base, airfoilThicknessPct: 7 };
    const thickCfg: PlaneConfig = { ...base, airfoilThicknessPct: 16 };

    const wbBase = computeWeightAndBalance(base);
    const wbThin = computeWeightAndBalance(thinCfg);
    const wbThick = computeWeightAndBalance(thickCfg);

    const aeroBase = solveAerodynamics(base, wbBase);
    const aeroThin = solveAerodynamics(thinCfg, wbThin);
    const aeroThick = solveAerodynamics(thickCfg, wbThick);

    // Thinner airfoil has lower parasitic drag
    expect(aeroThin.cdParasitic).toBeLessThan(aeroBase.cdParasitic);
    expect(aeroThick.cdParasitic).toBeGreaterThan(aeroBase.cdParasitic);

    // Thinner airfoil has smaller structural box height -> higher tip deflection under load
    const stressThin = solveWingStress(thinCfg, wbThin);
    const stressThick = solveWingStress(thickCfg, wbThick);
    expect(stressThin.maxTipDeflectionMm).toBeGreaterThan(stressThick.maxTipDeflectionMm);

    // Actual laser-cut rib outlines get physically shorter/taller in mm
    const ribHeight = (cfg: PlaneConfig) => {
      const rib = computeModel(cfg).parts.find((p) => p.kind === 'wing_rib');
      expect(rib).toBeDefined();
      const ys = rib!.outline.map(([, y]) => y);
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(ribHeight(thinCfg)).toBeLessThan(ribHeight(base) - 4);
    expect(ribHeight(thickCfg)).toBeGreaterThan(ribHeight(base) + 4);
  });
});
