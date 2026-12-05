import { describe, expect, it } from 'vitest';
import { buildRecommendationPatches } from '../hardware/applyRecommendation';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { recommendElectronics } from '../hardware/recommend';
import { usePlaneStore } from '../../store/usePlaneStore';

describe('buildRecommendationPatches — applying recommendations via store actions', () => {
  it('builds immutable patches and applies motor, ESC, battery, prop, and servo weights through store actions', () => {
    const store = usePlaneStore.getState();
    store.loadPreset('cessna172_v2');
    const before = usePlaneStore.getState().config;
    const beforeSnap = JSON.stringify(before);

    const rec = recommendElectronics(before);
    const patches = buildRecommendationPatches(before, rec);

    // Must not mutate original config
    expect(JSON.stringify(before)).toBe(beforeSnap);

    // Apply via store setters
    store.updatePropulsion(patches.propulsion);
    store.updateBattery(patches.battery);
    store.updateElectronics(patches.electronics);
    store.updateConfig(patches.config);

    const after = usePlaneStore.getState().config;
    expect(after.propulsion.motorWeightG).toBe(Math.round(rec.motor.weightG.typical));
    expect(after.propulsion.motorThrustG).toBe(Math.round(rec.motor.thrustG.typical));
    expect(after.propulsion.propDiaMm).toBe(rec.prop.diameterMm!.typical);
    expect(after.electronics.esc.weightG).toBe(Math.round(rec.esc.weightG.typical));
    expect(after.battery.chemistry).toBe(rec.battery.chemistry);
    expect(after.battery.cellsS).toBe(rec.battery.cellsS);
    expect(after.battery.parallelP).toBe(rec.battery.parallelP);
    expect(after.battery.mah).toBe(Math.round(rec.battery.capacityMah.typical));

    const wb = computeWeightAndBalance(after);
    expect(Number.isFinite(wb.totalMassG)).toBe(true);
    expect(Number.isFinite(wb.actualCgPercentMac)).toBe(true);
  });

  it('includes FPV VTX, camera, and FC+RX weights when applying to flying_wing', () => {
    const store = usePlaneStore.getState();
    store.loadPreset('flying_wing');
    const cfg = usePlaneStore.getState().config;
    const rec = recommendElectronics(cfg);
    expect(rec.fpv).toBeDefined();

    const patches = buildRecommendationPatches(cfg, rec);
    expect(patches.electronics.vtx?.weightG).toBe(Math.round(rec.fpv!.vtx.weightG.typical));
    expect(patches.electronics.fpvCam?.weightG).toBe(Math.round(rec.fpv!.camera.weightG.typical));
    expect(patches.config.rxWeightG).toBe(
      Math.round(rec.fpv!.fc.weightG.typical + rec.fpv!.rx.weightG.typical),
    );
  });

  it('applies edfDiaMm cleanly for EDF jets without open-prop diameter', () => {
    const store = usePlaneStore.getState();
    store.loadPreset('jet_edf');
    const cfg = usePlaneStore.getState().config;
    const rec = recommendElectronics(cfg);
    expect(rec.prop.fanDiaMm).toBe(64);

    const patches = buildRecommendationPatches(cfg, rec);
    expect(patches.propulsion.edfDiaMm).toBe(64);
    expect(patches.propulsion.propDiaMm).toBe(64);
  });
});
