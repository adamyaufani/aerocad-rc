import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { computeModel } from '../model';
import { buildPartsGeometry } from '../parts/structuralParts';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { build2DCuttingLayout, partCode } from '../exporters/layout2d';
import { DEFAULT_WING_DBOX } from '../parts/wingDbox';
import { holeInside, splitAtLE, vAt } from '../parts/polygon';
import type { PlaneConfig } from '../types';

function makeDboxConfig(preset: keyof typeof PLANE_PRESETS, patch: Partial<typeof DEFAULT_WING_DBOX> = {}): PlaneConfig {
  const base = structuredClone(PLANE_PRESETS[preset].config);
  return {
    ...applyBuildStyle(base, 'builtup'),
    wingDbox: { ...DEFAULT_WING_DBOX, ...patch },
  };
}

describe('Built-up D-box LE sheeting + slotted plywood LE former', () => {
  it('generates warped D-box balsa skin, slotted 3x5mm ply LE former, and removes bought LE stock across built-up models', () => {
    for (const preset of ['cessna172_v2', 'trainer_v2', 'piper_j3', 'flying_wing'] as const) {
      const cfg = makeDboxConfig(preset);
      const { parts, sticks } = computeModel(cfg);

      const dboxSkin = parts.find((p) => p.id === 'wing_dbox_skin');
      expect(dboxSkin, `${preset}: wing_dbox_skin`).toBeDefined();
      expect(dboxSkin!.kind).toBe('wing_skin');
      expect(dboxSkin!.thicknessMm).toBe(1.5);
      expect(dboxSkin!.instances.length).toBe(2);
      expect(dboxSkin!.warp).toBeTypeOf('function');
      expect(partCode(dboxSkin!)).toBe('DBOX');

      const leFormer = parts.find((p) => p.id === 'wing_le_former');
      expect(leFormer, `${preset}: wing_le_former`).toBeDefined();
      expect(leFormer!.material).toBe('plywood_3mm');
      expect(leFormer!.thicknessMm).toBe(3);
      expect(leFormer!.instances.length).toBe(2);
      expect(partCode(leFormer!)).toBe('LEF');
      // Slotted outline has many more vertices than a plain 4-corner rectangle
      expect(leFormer!.outline.length).toBeGreaterThan(12);

      // Bought LE sanding strip is replaced by the slotted plywood LE former
      expect(sticks.find((s) => s.id === 'le_stock')).toBeUndefined();

      // 3D geometry builds cleanly with finite vertices (no NaN)
      const geo = buildPartsGeometry([dboxSkin!, leFormer!]);
      const pos = geo.getAttribute('position');
      expect(pos.count).toBeGreaterThan(100);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
      geo.dispose();

      // Every rib hole remains strictly inside its stepped-down & notched rib outline
      const ribs = parts.filter((p) => p.kind === 'wing_rib');
      expect(ribs.length).toBeGreaterThan(0);
      for (const rib of ribs) {
        for (const h of rib.holes) {
          expect(holeInside(h, rib.outline), `${preset} ${rib.id} hole ${h.layer}`).toBe(true);
        }
      }

      // W&B weighs the D-box sheeting
      const wb = computeWeightAndBalance(cfg);
      const dboxItem = wb.items.find((it) => it.id === 'wing_dbox_skin');
      expect(dboxItem).toBeDefined();
      expect(dboxItem!.massG).toBeGreaterThan(1);

      // 2D laser layout includes both DBOX and LEF parts
      const sheet = build2DCuttingLayout(cfg);
      expect(sheet.parts.some((p) => p.id === 'wing_dbox_skin')).toBe(true);
      expect(sheet.parts.some((p) => p.id === 'wing_le_former')).toBe(true);
    }
  });

  it('steps down the rib nose by sheetThickMm inside the D-box region while keeping aft airfoil thickness unchanged', () => {
    const rawBase = structuredClone(PLANE_PRESETS.trainer_v2.config);
    const baseCfg: PlaneConfig = applyBuildStyle(rawBase, 'builtup');
    const dboxCfg = makeDboxConfig('trainer_v2', { chordPct: 22, sheetThickMm: 1.5, plyLeFormer: false });

    const ribBase = computeModel(baseCfg).parts.find((p) => p.id === 'rib_1')!;
    const ribDbox = computeModel(dboxCfg).parts.find((p) => p.id === 'rib_1')!;

    const uIn = baseCfg.rootChord * 0.12; // inside 22% D-box
    const uOut = baseCfg.rootChord * 0.5; // aft of D-box

    const hAt = (poly: [number, number][], u: number) => {
      const { upper, lower } = splitAtLE(poly);
      return vAt(upper, u) - vAt(lower, u);
    };

    const deltaIn = hAt(ribBase.outline, uIn) - hAt(ribDbox.outline, uIn);
    const deltaOut = Math.abs(hAt(ribBase.outline, uOut) - hAt(ribDbox.outline, uOut));

    // Inside D-box: top & bottom each inset by ~1.5 mm → ~3 mm total height reduction
    expect(deltaIn).toBeGreaterThan(2.5);
    expect(deltaIn).toBeLessThan(3.8);
    // Aft of D-box: unchanged airfoil height
    expect(deltaOut).toBeLessThan(0.05);
  });

  it('keeps le_stock when plyLeFormer is disabled, and omits all D-box parts when disabled', () => {
    const noFormer = makeDboxConfig('trainer_v2', { plyLeFormer: false });
    const m1 = computeModel(noFormer);
    expect(m1.parts.find((p) => p.id === 'wing_dbox_skin')).toBeDefined();
    expect(m1.parts.find((p) => p.id === 'wing_le_former')).toBeUndefined();
    expect(m1.sticks.find((s) => s.id === 'le_stock')).toBeDefined();

    const disabled = makeDboxConfig('trainer_v2', { enabled: false });
    const m2 = computeModel(disabled);
    expect(m2.parts.find((p) => p.id === 'wing_dbox_skin')).toBeUndefined();
    expect(m2.parts.find((p) => p.id === 'wing_le_former')).toBeUndefined();
  });
});
