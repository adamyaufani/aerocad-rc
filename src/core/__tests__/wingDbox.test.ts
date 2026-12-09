import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { computeModel } from '../model';
import { buildPartsGeometry } from '../parts/structuralParts';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { build2DCuttingLayout, partCode } from '../exporters/layout2d';
import { DEFAULT_WING_DBOX } from '../parts/wingDbox';
import { buildVaHolesInBox } from '../parts/vaMotif';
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
  it.each(['cessna172_v2', 'trainer_v2', 'piper_j3', 'flying_wing'] as const)(
    'generates warped D-box balsa skin, R0–R1 root sheeting, slotted 3x5mm ply LE former, and removes bought LE stock (%s)',
    (preset) => {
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

      const rootTop = parts.find((p) => p.id === 'wing_root_sheet_top');
      const rootBot = parts.find((p) => p.id === 'wing_root_sheet_bot');
      expect(rootTop, `${preset}: wing_root_sheet_top`).toBeDefined();
      expect(rootBot, `${preset}: wing_root_sheet_bot`).toBeDefined();
      expect(partCode(rootTop!)).toBe('RSH-T');
      expect(partCode(rootBot!)).toBe('RSH-B');
      expect(rootTop!.instances.length).toBe(2);
      expect(rootBot!.instances.length).toBe(2);

      // Bought LE sanding strip is replaced by the slotted plywood LE former
      expect(sticks.find((s) => s.id === 'le_stock')).toBeUndefined();

      // 3D geometry builds cleanly with finite vertices (no NaN)
      const geo = buildPartsGeometry([dboxSkin!, rootTop!, rootBot!, leFormer!]);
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

      // W&B weighs the D-box and root sheeting
      const wb = computeWeightAndBalance(cfg);
      const dboxItem = wb.items.find((it) => it.id === 'wing_dbox_skin');
      expect(dboxItem).toBeDefined();
      expect(dboxItem!.massG).toBeGreaterThan(1);
      const rootItem = wb.items.find((it) => it.id === 'wing_root_sheet');
      expect(rootItem).toBeDefined();
      expect(rootItem!.massG).toBeGreaterThan(0.5);

      // 2D laser layout includes DBOX, RSH-T, RSH-B, and LEF parts
      const sheet = build2DCuttingLayout(cfg);
      expect(sheet.parts.some((p) => p.id === 'wing_dbox_skin')).toBe(true);
      expect(sheet.parts.some((p) => p.id === 'wing_root_sheet_top')).toBe(true);
      expect(sheet.parts.some((p) => p.id === 'wing_root_sheet_bot')).toBe(true);
      expect(sheet.parts.some((p) => p.id === 'wing_le_former')).toBe(true);
    }
  );

  it('steps down the rib nose by sheetThickMm inside the D-box region while keeping aft airfoil thickness unchanged', () => {
    const rawBase = structuredClone(PLANE_PRESETS.trainer_v2.config);
    const baseCfg: PlaneConfig = applyBuildStyle(rawBase, 'builtup');
    const dboxCfg = makeDboxConfig('trainer_v2', { chordPct: 22, sheetThickMm: 1.5, plyLeFormer: false, rootSheeting: true });

    const ribBaseR1 = computeModel(baseCfg).parts.find((p) => p.id === 'rib_1')!;
    const ribDboxR1 = computeModel(dboxCfg).parts.find((p) => p.id === 'rib_1')!;
    const ribBaseR2 = computeModel(baseCfg).parts.find((p) => p.id === 'rib_2')!;
    const ribDboxR2 = computeModel(dboxCfg).parts.find((p) => p.id === 'rib_2')!;

    const uIn = baseCfg.rootChord * 0.12; // inside 22% D-box
    const uOut = baseCfg.rootChord * 0.5; // aft of D-box

    const hAt = (poly: [number, number][], u: number) => {
      const { upper, lower } = splitAtLE(poly);
      return vAt(upper, u) - vAt(lower, u);
    };

    // On R2 (outside root bay): stepped down inside D-box, unchanged aft of D-box
    const deltaInR2 = hAt(ribBaseR2.outline, uIn) - hAt(ribDboxR2.outline, uIn);
    const deltaOutR2 = Math.abs(hAt(ribBaseR2.outline, uOut) - hAt(ribDboxR2.outline, uOut));
    expect(deltaInR2).toBeGreaterThan(2.5);
    expect(deltaInR2).toBeLessThan(3.8);
    expect(deltaOutR2).toBeLessThan(0.05);

    // On R1 (root bay): stepped down both inside D-box AND at 50% chord for full root sheeting
    const deltaOutR1 = hAt(ribBaseR1.outline, uOut) - hAt(ribDboxR1.outline, uOut);
    expect(deltaOutR1).toBeGreaterThan(2.5);
    expect(deltaOutR1).toBeLessThan(3.6);
  });

  it('keeps le_stock when plyLeFormer is disabled, and omits all D-box parts when disabled', () => {
    const noFormer = makeDboxConfig('trainer_v2', { plyLeFormer: false, rootSheeting: false });
    const m1 = computeModel(noFormer);
    expect(m1.parts.find((p) => p.id === 'wing_dbox_skin')).toBeDefined();
    expect(m1.parts.find((p) => p.id === 'wing_root_sheet_top')).toBeUndefined();
    expect(m1.parts.find((p) => p.id === 'wing_le_former')).toBeUndefined();
    expect(m1.sticks.find((s) => s.id === 'le_stock')).toBeDefined();

    const disabled = makeDboxConfig('trainer_v2', { enabled: false });
    const m2 = computeModel(disabled);
    expect(m2.parts.find((p) => p.id === 'wing_dbox_skin')).toBeUndefined();
    expect(m2.parts.find((p) => p.id === 'wing_le_former')).toBeUndefined();
  });

  it('replaces 2nd bay of V-stab, 2nd bays of H-stab, and main rib bay with valid 4-stroke VA motif when enabled', () => {
    const raw = structuredClone(PLANE_PRESETS.trainer_v2.config);
    const stdCfg: PlaneConfig = applyBuildStyle(raw, 'builtup');
    const vaCfg: PlaneConfig = { ...stdCfg, lighteningMotif: 'va' };

    const stdParts = computeModel(stdCfg).parts;
    const vaParts = computeModel(vaCfg).parts;

    const stdFin = stdParts.find((p) => p.kind === 'tail_fin')!;
    const vaFin = vaParts.find((p) => p.kind === 'tail_fin')!;
    // Replacing 1 bay hole with 4*k VA stroke holes (k = 1..3) increases fin hole count by 4*k - 1
    expect(vaFin.holes.length - stdFin.holes.length).toBeGreaterThanOrEqual(3);
    expect((vaFin.holes.length - stdFin.holes.length + 1) % 4).toBe(0);
    for (const h of vaFin.holes) expect(holeInside(h, vaFin.outline)).toBe(true);

    const stdStab = stdParts.find((p) => p.kind === 'tail_stab')!;
    const vaStab = vaParts.find((p) => p.kind === 'tail_stab')!;
    // Root bays are made solid (-2 lattice holes), and the adjacent left & right bays become 4*k VA strokes each
    expect(vaStab.holes.length - stdStab.holes.length).toBeGreaterThanOrEqual(4);
    expect((vaStab.holes.length - stdStab.holes.length + 4) % 4).toBe(0);
    for (const h of vaStab.holes) expect(holeInside(h, vaStab.outline)).toBe(true);

    const vaRibs = vaParts.filter((p) => p.kind === 'wing_rib');
    expect(vaRibs.some((r) => r.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length >= 8)).toBe(true);
    for (const r of vaRibs) {
      for (const h of r.holes) expect(holeInside(h, r.outline)).toBe(true);
    }

    const geo = buildPartsGeometry([vaFin, vaStab, vaRibs[1]]);
    const pos = geo.getAttribute('position');
    expect(pos.count).toBeGreaterThan(100);
    geo.dispose();
  });

  it('repeats VA motif 3x (VAVAVA), 2x (VAVA), or 1x (VA) depending on available bay width', () => {
    expect(buildVaHolesInBox(0, 0, 90, 14, 'LIGHTENING_HOLES')?.length).toBe(12); // VAVAVA (3×4)
    expect(buildVaHolesInBox(0, 0, 44, 14, 'LIGHTENING_HOLES')?.length).toBe(8);  // VAVA   (2×4)
    expect(buildVaHolesInBox(0, 0, 26, 14, 'LIGHTENING_HOLES')?.length).toBe(4);  // VA     (1×4)
    expect(buildVaHolesInBox(0, 0, 12, 14, 'LIGHTENING_HOLES')).toBeNull();       // too narrow
  });

  it.each(['trainer_v2', 'cessna172_v2'] as const)(
    'splits built-up fuselage side walls into 2 or 3 interlocking puzzle-joint segments with optional ply front material (%s)',
    (preset) => {
      const raw = structuredClone(PLANE_PRESETS[preset].config);
      const baseCfg: PlaneConfig = applyBuildStyle(raw, 'builtup');
      const unsplitWall = computeModel(baseCfg).parts.find((p) => p.id === 'fuse_side')!;
      const fullSpanU = Math.max(...unsplitWall.outline.map(([u]) => u)) - Math.min(...unsplitWall.outline.map(([u]) => u));

      for (const mode of ['2piece', '3piece'] as const) {
        const splitCfg: PlaneConfig = {
          ...baseCfg,
          fuseSideSplit: { enabled: true, mode, frontMaterial: 'plywood_3mm' },
        };
        const { parts } = computeModel(splitCfg);
        const sideSegs = parts.filter((p) => p.kind === 'fuse_side' && p.id !== 'battery_door');
        const expectedCountPerSide = mode === '3piece' ? 3 : 2;
        const leftSegs = sideSegs.filter((p) => !p.id.startsWith('fuse_side_r'));
        const rightSegs = sideSegs.filter((p) => p.id.startsWith('fuse_side_r'));
        expect(leftSegs.length, `${preset} ${mode} left segments`).toBe(expectedCountPerSide);
        if (parts.some((p) => p.id === 'battery_door')) {
          const doorPart = parts.find((p) => p.id === 'battery_door')!;
          const dUs = doorPart.outline.map(([u]) => u);
          const segRanges = rightSegs.map((s) => `${s.id}[${Math.min(...s.outline.map(([u]) => u)).toFixed(0)}..${Math.max(...s.outline.map(([u]) => u)).toFixed(0)}](holes:${s.holes.map((h) => h.layer).filter((l) => l === 'DOOR').length})`).join(', ');
          expect(
            rightSegs.some((s) => s.holes.some((h) => h.layer === 'DOOR')),
            `${preset} ${mode} right wall keeps DOOR cutout | door=[${Math.min(...dUs).toFixed(0)}..${Math.max(...dUs).toFixed(0)}] | ${segRanges}`
          ).toBe(true);
        }

        // Front segment uses plywood_3mm, aft segment stays balsa
        expect(leftSegs[0].material).toBe('plywood_3mm');
        expect(leftSegs[leftSegs.length - 1].material).toBe(unsplitWall.material);

        // Each segment is substantially shorter than the unsplit side wall and has valid holes & 3D mesh
        for (const seg of sideSegs) {
          const segSpanU = Math.max(...seg.outline.map(([u]) => u)) - Math.min(...seg.outline.map(([u]) => u));
          expect(segSpanU).toBeLessThan(fullSpanU * 0.82);
          for (const h of seg.holes) {
            expect(holeInside(h, seg.outline), `${preset} ${mode} ${seg.id} ${h.layer}`).toBe(true);
          }
          expect(partCode(seg)).toMatch(/^SIDE-[FMNA][LR]?$/);
        }

        const geo = buildPartsGeometry(sideSegs);
        const pos = geo.getAttribute('position');
        expect(pos.count).toBeGreaterThan(200);
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true);
          expect(Number.isFinite(pos.getY(i))).toBe(true);
          expect(Number.isFinite(pos.getZ(i))).toBe(true);
        }
        geo.dispose();
      }
    }
  );
});
