import { describe, expect, it } from 'vitest';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import { PLANE_PRESETS, WING_VARIANTS } from '../../store/presets';
import { computeModel } from '../model';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { setWingNoseReach } from '../geometry/fuselageShape';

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
