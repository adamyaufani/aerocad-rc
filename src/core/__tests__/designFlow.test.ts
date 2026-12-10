import { describe, expect, it } from 'vitest';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import { PLANE_PRESETS, WING_VARIANTS } from '../../store/presets';
import { computeModel } from '../model';
import { applyBuildStyle } from '../buildStyle';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { getFuseDimsAtX, setWingNoseReach } from '../geometry/fuselageShape';
import { getTailFrame, getTailHinges } from '../geometry/tailPlanform';
import { buildAircraftMeshes } from '../geometry/aircraftGeometry';
import { COMPONENT_TAXONOMY } from '../studio/taxonomy';
import { formatPresetTsSnippet, formatSpecSheetMarkdown } from '../studio/releaseExport';
import { solveAerodynamics } from '../aero/aerodynamics';
import { build2DCuttingLayout, buildPackedA4Layout } from '../exporters/layout2d';
import { generateTiledA4PDF } from '../exporters/pdfTiledExporter';
import { generateBuildManualPDF } from '../exporters/buildManualPdfExporter';

// New design → customise → reset to base / copy in the other material (store only; no localStorage in node)
describe('design flow', () => {
  it('new design is saved right away, in the chosen base and material', () => {
    const d = usePlaneStore.getState().newDesign('cessna172_v2', 'hybrid', 'Skyhawk Foam');
    const s = usePlaneStore.getState();
    expect(s.activeDesignId).toBe(d.id);
    expect(s.config.planeType).toBe('cessna172_v2');
    expect(s.config.buildStyle).toBe('hybrid');
    expect(s.config.name).toBe('Skyhawk Foam');
    expect(s.startOpen).toBe(false);
    expect(selectIsDirty(s)).toBe(false);
  });

  it('reset to base restores the base values but keeps name, material and saved slot', () => {
    const st = usePlaneStore.getState();
    const id = st.activeDesignId;
    st.updateConfig({ wingspan: 1700 });
    expect(selectIsDirty(usePlaneStore.getState())).toBe(true);
    usePlaneStore.getState().resetToBase();
    const s = usePlaneStore.getState();
    expect(s.config.wingspan).toBe(PLANE_PRESETS.cessna172_v2.config.wingspan);
    expect(s.config.name).toBe('Skyhawk Foam');
    expect(s.config.buildStyle).toBe('hybrid');
    expect(s.activeDesignId).toBe(id);
  });

  it('duplicate in the other material is a new design; the original stays as saved', () => {
    const before = usePlaneStore.getState();
    const origId = before.activeDesignId!;
    usePlaneStore.getState().updateConfig({ wingspan: 1500 });
    const d = usePlaneStore.getState().duplicateAsStyle('builtup', 'Skyhawk Balsa');
    const s = usePlaneStore.getState();
    expect(s.activeDesignId).toBe(d.id);
    expect(s.config.buildStyle).toBe('builtup');
    expect(s.config.wingspan).toBe(1500);
    const orig = s.savedDesigns.find((x) => x.id === origId)!;
    expect(orig.config.buildStyle).toBe('hybrid');
    expect(orig.config.wingspan).toBe(PLANE_PRESETS.cessna172_v2.config.wingspan);
  });
});

describe('flying wing variants', () => {
  for (const style of ['builtup', 'hybrid'] as const)
    it(`${style}: every variant builds a balanced airframe and keeps name and material`, () => {
      usePlaneStore.getState().newDesign('flying_wing', style, `FW ${style}`);
      for (const v of WING_VARIANTS) {
        usePlaneStore.getState().applyWingVariant(v.id);
        const cfg = usePlaneStore.getState().config;
        expect(cfg.name).toBe(`FW ${style}`);
        expect(cfg.buildStyle).toBe(style);
        expect(cfg.wingspan, v.id).toBe(v.config.wingspan);
        const { parts } = computeModel(cfg);
        expect(parts.length, v.id).toBeGreaterThan(5);
        expect(computeWeightAndBalance(cfg).cgStatus, v.id).toBe('SAFE');
      }
    });

  it('nose reach moves the wing and pod back, camera stays at the nose', () => {
    const cfg = usePlaneStore.getState().config;
    const out = setWingNoseReach(cfg, cfg.wingOffsetX + 100);
    expect(out.fuseLength).toBe(cfg.fuseLength + 100);
    expect(out.battery.posX).toBe(cfg.battery.posX + 100);
    expect(out.electronics.fpvCam.posX).toBe(cfg.electronics.fpvCam.posX);
  });
});

describe('3D part visibility state', () => {
  it('toggles individual parts, clears selection when hiding selected part, and restores all', () => {
    const store = usePlaneStore.getState();
    store.showAllParts();
    store.setSelectedPartId('fuse_side');

    store.togglePartHidden('fuse_side');
    expect(usePlaneStore.getState().hiddenPartIds).toContain('fuse_side');
    expect(usePlaneStore.getState().selectedPartId).toBeNull();

    store.togglePartHidden('fuse_side');
    expect(usePlaneStore.getState().hiddenPartIds).not.toContain('fuse_side');

    store.setSelectedPartId('fuse_top');
    store.setPartsHidden(['fuse_side', 'fuse_top', 'skin:fuse'], true);
    expect(usePlaneStore.getState().hiddenPartIds).toEqual(['fuse_side', 'fuse_top', 'skin:fuse']);
    expect(usePlaneStore.getState().selectedPartId).toBeNull();

    store.setPartsHidden(['fuse_top'], false);
    expect(usePlaneStore.getState().hiddenPartIds).toEqual(['fuse_side', 'skin:fuse']);

    store.showAllParts();
    expect(usePlaneStore.getState().hiddenPartIds).toEqual([]);
  });

  it('resets hidden parts when switching preset, creating a new design, or resetting to base', () => {
    usePlaneStore.getState().setPartsHidden(['fuse_side', 'skin:fuse'], true);
    expect(usePlaneStore.getState().hiddenPartIds.length).toBe(2);

    usePlaneStore.getState().loadPreset('trainer');
    expect(usePlaneStore.getState().hiddenPartIds).toEqual([]);

    usePlaneStore.getState().togglePartHidden('skin:wing');
    usePlaneStore.getState().newDesign('glider', 'builtup', 'Glider Test');
    expect(usePlaneStore.getState().hiddenPartIds).toEqual([]);

    usePlaneStore.getState().togglePartHidden('skin:fuse');
    usePlaneStore.getState().resetToBase();
    expect(usePlaneStore.getState().hiddenPartIds).toEqual([]);
  });
});

describe('designer studio mode & component taxonomy', () => {
  it('toggles studioMode cleanly and restores inspectorTab when closed', () => {
    const store = usePlaneStore.getState();
    store.setStudioMode(false);
    expect(usePlaneStore.getState().studioMode).toBe(false);

    store.toggleStudioMode();
    expect(usePlaneStore.getState().studioMode).toBe(true);
    expect(usePlaneStore.getState().inspectorTab).toBe('studio');

    store.toggleStudioMode();
    expect(usePlaneStore.getState().studioMode).toBe(false);
    expect(usePlaneStore.getState().inspectorTab).toBe('airframe');
  });

  it('has unique IDs and non-empty English names in COMPONENT_TAXONOMY', () => {
    const ids = COMPONENT_TAXONOMY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of COMPONENT_TAXONOMY) {
      expect(entry.name.trim().length).toBeGreaterThan(2);
      expect(entry.params.length).toBeGreaterThan(0);
    }
  });

  it('formats a valid Preset TS snippet and product Spec Sheet', () => {
    const cfg = PLANE_PRESETS.cessna172_v2.config;
    const wb = computeWeightAndBalance(cfg);
    const aero = solveAerodynamics(cfg, wb);

    const ts = formatPresetTsSnippet(cfg);
    expect(ts).toContain("type: 'cessna172_v2'");
    expect(ts).toContain(cfg.name);

    const spec = formatSpecSheetMarkdown(cfg, wb, aero);
    expect(spec).toContain(`# ${cfg.name}`);
    expect(spec).toContain('Recommended Electronics');
    expect(spec).toContain('Laser Sheet & Stock Cut List');
  });

  it('applies independent nose plan/top/bottom tapers and square/rounded tip style', () => {
    const base = PLANE_PRESETS.flying_wing.config;
    const sculpted = {
      ...base,
      noseTipStyle: 'square' as const,
      noseTaperPlan: 0.3,
      noseTopTaper: 0.9,
      noseBotTaper: 0.2,
    };
    const d0 = getFuseDimsAtX(sculpted, 0);
    const dMid = getFuseDimsAtX(sculpted, sculpted.noseLength * 0.5);
    expect(d0.w).toBeCloseTo(base.fuseWidth * 0.3, 1);
    expect(d0.zc).toBeGreaterThan(0); // level top (0.9) + swept-up chin (0.2) shifts centre up
    expect(dMid.w).toBeCloseTo(base.fuseWidth * (0.3 + 1) / 2, 1); // linear square taper at midpoint

    // Negative top taper drops the nose tip below the centreline while keeping valid height
    const droop = { ...base, noseTopTaper: -0.35, noseBotTaper: 0.7 };
    const dDroop = getFuseDimsAtX(droop, 0);
    expect(dDroop.zc).toBeLessThan(0);
    expect(dDroop.h).toBeGreaterThanOrEqual(8);

    // Structural sheet parts include extra engraving strokes for the wood grain direction arrow
    const layout = build2DCuttingLayout(applyBuildStyle(PLANE_PRESETS.trainer_v2.config, 'builtup'));
    const rib = layout.parts.find((p) => p.id === 'rib_1')!;
    expect(rib.engrave?.length ?? 0).toBeGreaterThan(2);
  });

  it('supports T-Tail and V-Tail empennage configurations in 3D, 2D parts, and W&B', () => {
    const base = PLANE_PRESETS.glider.config;

    // T-Tail: elevated H-stab at top of fin, one-piece elevator, fin + rudder present
    const tTail = { ...base, tailType: 't_tail' as const };
    const tfT = getTailFrame(tTail);
    const hgT = getTailHinges(tTail);
    expect(tfT.hY).toBeCloseTo(tfT.hZ + tTail.vStabHeight, 3);
    expect(tfT.hasFin).toBe(true);
    expect(hgT.notchHalf).toBe(0);
    const mT = computeModel(applyBuildStyle(tTail, 'builtup'));
    expect(mT.parts.some((p) => p.id === 'tail_stab')).toBe(true);
    expect(mT.parts.some((p) => p.id === 'tail_elevator')).toBe(true);
    expect(mT.parts.some((p) => p.id === 'tail_fin_0')).toBe(true);
    expect(mT.parts.some((p) => p.id === 'tail_rudder_0')).toBe(true);

    // V-Tail: 2 angled halves, no separate vertical fin, positive horizontal & vertical tail volumes
    const vTail = { ...base, tailType: 'v_tail' as const, vTailAngleDeg: 40 };
    const tfV = getTailFrame(vTail);
    expect(tfV.hasFin).toBe(false);
    expect(tfV.vTailAngleRad).toBeCloseTo((40 * Math.PI) / 180, 4);
    const mV = computeModel(applyBuildStyle(vTail, 'builtup'));
    const stabV = mV.parts.find((p) => p.id === 'tail_stab')!;
    const elevV = mV.parts.find((p) => p.id === 'tail_elevator')!;
    expect(stabV.instances).toHaveLength(2);
    expect(elevV.instances).toHaveLength(2);
    expect(mV.parts.some((p) => p.id === 'tail_fin_0')).toBe(false);

    // Hybrid (lofted) V-Tail generates finite tailSkin and null vStab
    const mVHybrid = buildAircraftMeshes(applyBuildStyle(vTail, 'hybrid'), null, false);
    expect(mVHybrid.tailSkin!.attributes.position.count).toBeGreaterThan(0);
    expect(mVHybrid.vStab).toBeNull();

    const wbV = computeWeightAndBalance(vTail);
    expect(wbV.tailVolumeH).toBeGreaterThan(0.1);
    expect(wbV.tailVolumeV).toBeGreaterThan(0.01);
  });

  it('provides a dedicated Cessna 172 Foam preset with solid sidewalls (windows only) and solid top/bottom walls', () => {
    const foam = PLANE_PRESETS.cessna172_foam.config;
    expect(foam.buildStyle).toBe('hybrid');
    expect(foam.ribCount).toBe(9);
    expect(foam.formerCount).toBe(7);

    const m = computeModel(foam);
    const wingRibs = m.parts.filter((p) => p.kind === 'wing_rib');
    expect(wingRibs.length).toBeGreaterThan(0);
    for (const rib of wingRibs) {
      expect(rib.holes.some((h) => h.layer === 'LIGHTENING_HOLES')).toBe(false);
    }
    const sides = m.parts.filter((p) => p.id === 'fuse_side' || p.id === 'fuse_side_r');
    // No battery door on the Cessna copies for now: one wall part, mirrored for both sides
    expect(sides.length).toBe(1);
    expect(sides[0].instances.length).toBe(2);
    // Solid foam sidewalls: cabin windows present, no rear truss / nose lightening holes
    const balsaSides = computeModel(applyBuildStyle(PLANE_PRESETS.cessna172_v2.config, 'builtup')).parts.find((p) => p.id === 'fuse_side')!;
    const leftFoam = sides.find((p) => p.id === 'fuse_side')!;
    expect(leftFoam.thicknessMm).toBe(5);
    // Windows only: door window, rear side window, rear glass behind the C pillar
    expect(leftFoam.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length).toBeLessThanOrEqual(3);
    expect(leftFoam.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length).toBeLessThan(
      balsaSides.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length,
    );

    const sheets = m.parts.filter((p) => p.id === 'fuse_top' || p.id === 'fuse_bottom' || p.id === 'fuse_bottom_cabin');
    expect(sheets.length).toBeGreaterThanOrEqual(2);
    for (const sh of sheets) {
      expect(sh.thicknessMm).toBe(5);
      expect(sh.holes.some((h) => h.layer === 'LIGHTENING_HOLES')).toBe(false);
    }

    // Solid 5mm foam tail sheets (no lattice holes, but keeps FIN_TAB_SLOT) and sidewall STAB_SLOT
    const stab = m.parts.find((p) => p.id === 'tail_stab')!;
    expect(stab.thicknessMm).toBe(5);
    expect(stab.holes.some((h) => h.layer === 'LATTICE' || h.layer === 'LIGHTENING_HOLES')).toBe(false);
    expect(stab.holes.some((h) => h.layer === 'FIN_TAB_SLOT')).toBe(true);
    for (const tid of ['tail_elevator', 'tail_fin_0', 'tail_rudder_0']) {
      const tp = m.parts.find((p) => p.id === tid)!;
      expect(tp.holes).toHaveLength(0);
    }
    expect(leftFoam.holes.some((h) => h.layer === 'STAB_SLOT')).toBe(true);
    const topWall = m.parts.find((p) => p.id === 'fuse_top')!;
    expect(topWall.holes.some((h) => h.layer === 'FIN_TAB_SLOT')).toBe(true);

    // 3mm polyfoam wing skin sheet (2x left/right)
    const wingSkinPart = m.parts.find((p) => p.id === 'wing_skin')!;
    expect(wingSkinPart).toBeDefined();
    expect(wingSkinPart.material).toBe('polyfoam_3mm');
    expect(wingSkinPart.thicknessMm).toBe(3);
    expect(wingSkinPart.instances).toHaveLength(2);

    const meshes = buildAircraftMeshes(foam, null, false);
    expect(meshes.wingSkin.attributes.position.count).toBeGreaterThan(0);
  });

  it('packs 2D parts efficiently for A4 PDF without overlaps and emits valid PDF bytes', async () => {
    const cfg = PLANE_PRESETS.cessna172_foam.config;
    const raw = build2DCuttingLayout(cfg);
    const packed = buildPackedA4Layout(cfg, 186, 273);

    expect(packed.parts.length).toBe(raw.parts.length);
    expect(packed.sheetW * packed.sheetH).toBeLessThan(raw.sheetW * raw.sheetH);

    // Zero pairwise bounding-box overlap between packed parts
    for (let i = 0; i < packed.parts.length; i++) {
      const a = packed.parts[i];
      for (let j = i + 1; j < packed.parts.length; j++) {
        const b = packed.parts[j];
        const overlapX = a.x < b.x + b.w && a.x + a.w > b.x;
        const overlapY = a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlapX && overlapY, `overlap ${a.id} vs ${b.id}`).toBe(false);
      }
    }

    const overRows = new Map<string, Set<number>>();
    for (const p of packed.parts) {
      const r0 = Math.floor(p.y / 273);
      const r1 = Math.floor((p.y + p.h) / 273);
      const s = overRows.get(p.material) ?? new Set<number>();
      for (let r = r0; r <= r1; r++) s.add(r);
      overRows.set(p.material, s);
    }
    const foamRows = overRows.get('polyfoam_5mm') ?? new Set();
    const plyRows = overRows.get('plywood_3mm') ?? new Set();
    for (const r of plyRows) expect(foamRows.has(r)).toBe(false);

    const pdfBytes = await generateTiledA4PDF(cfg);
    expect(pdfBytes.length).toBeGreaterThan(1000);
    expect(String.fromCharCode(...pdfBytes.slice(0, 5))).toBe('%PDF-');

    // Manual 2D overrides: move, rotate 90°, and hide a part
    const first = packed.parts[0];
    const second = packed.parts[1];
    const overridden = buildPackedA4Layout({
      ...cfg,
      layout2dOverrides: {
        [first.id]: { x: 15, y: 25, rotDeg: 90 },
        [second.id]: { x: 0, y: 0, hidden: true },
      },
    });
    const moved = overridden.parts.find((p) => p.id === first.id)!;
    expect(moved.x).toBe(15);
    expect(moved.y).toBe(25);
    expect(moved.w).toBeCloseTo(first.h, 1);
    expect(moved.h).toBeCloseTo(first.w, 1);
    expect(overridden.parts.some((p) => p.id === second.id)).toBe(false);

    // Multi-page Build Manual PDF (4 pages)
    const manualBytes = await generateBuildManualPDF(cfg, computeWeightAndBalance(cfg));
    expect(manualBytes.length).toBeGreaterThan(2000);
    expect(String.fromCharCode(...manualBytes.slice(0, 5))).toBe('%PDF-');
  });

  it('builds both Cessna 172 chamfer variants (turtle deck & frame tail)', () => {
    const deckCfg = PLANE_PRESETS.cessna172_chamfer_deck.config;
    const deckModel = computeModel(deckCfg);
    expect(deckModel.parts.some((p) => p.id === 'fuse_side')).toBe(true);
    expect(deckModel.sticks.some((s) => s.kind === 'stringer')).toBe(true);
    expect(deckModel.parts.some((p) => p.id === 'battery_door')).toBe(false); // door off for now

    const chamferCfg = PLANE_PRESETS.cessna172_chamfer.config;
    const chamferModel = computeModel(chamferCfg);
    expect(chamferModel.parts.some((p) => p.id === 'fuse_side')).toBe(true);
    expect(chamferModel.parts.some((p) => p.id === 'battery_door')).toBe(false);
    // Frame tail: six ply stringers in the formers' notches replace the keels and longerons
    expect(chamferModel.parts.some((p) => p.id.startsWith('fuse_keel'))).toBe(false);
    expect(chamferModel.sticks.some((s) => s.kind === 'longeron')).toBe(false);
    const stringers = chamferModel.sticks.find((s) => s.id === 'frame_stringer')!;
    expect(stringers).toBeDefined();
    expect(stringers.pieces.length).toBe(6);
  });

  it('builds Piper J-3 Cub base preset with straight spine, slim body, taildragger 3-wheel gear, and oval control surfaces', () => {
    const cubCfg = PLANE_PRESETS.piper_j3.config;
    const cessnaCfg = PLANE_PRESETS.cessna172_v2.config;
    expect(cubCfg.tipChord).toBe(cubCfg.rootChord);
    expect(cubCfg.tricycleGear).toBe(false);
    expect(cubCfg.fuseWidth).toBeLessThan(cessnaCfg.fuseWidth);
    expect(cubCfg.fuseHeight).toBeLessThan(cessnaCfg.fuseHeight);

    const cubModel = computeModel(cubCfg);
    expect(cubModel.parts.some((p) => p.id === 'fuse_side')).toBe(true);
    expect(cubModel.parts.some((p) => p.id === 'battery_door')).toBe(true);
    expect(cubModel.parts.some((p) => p.id === 'tail_fin_0')).toBe(true);
    expect(cubModel.parts.some((p) => p.id === 'tail_rudder_0')).toBe(true);
    expect(cubModel.parts.some((p) => p.id === 'tail_elevator')).toBe(true);

    // Oval aileron stock uses dense stations (17 rings per half) when tipRoundPct > 0
    const ailStick = cubModel.sticks.find((s) => s.id === 'aileron_stock')!;
    expect(ailStick).toBeDefined();
    expect(ailStick.pieces[0].length).toBeGreaterThanOrEqual(15);

    // Custom angled/oval rudder & elevator build valid parts without error
    const customTail = computeModel({
      ...cubCfg,
      hStabSweepDeg: 12,
      hStabRoundPct: 100,
      elevatorChordPct: 45,
      elevatorTeRoundPct: 100,
      vStabSweepDeg: 10,
      vStabRoundPct: 100,
      vStabRudderPct: 45,
      rudderAngleDeg: 8,
      rudderTopRoundPct: 100,
      rudderBotRoundPct: 80,
      controlSurface: { ...cubCfg.controlSurface, tipRoundPct: 100, inboardAngleDeg: 15, outboardAngleDeg: 15 },
    });
    expect(customTail.parts.some((p) => p.id === 'tail_rudder_0')).toBe(true);
    expect(customTail.parts.some((p) => p.id === 'tail_elevator')).toBe(true);
  });
});
