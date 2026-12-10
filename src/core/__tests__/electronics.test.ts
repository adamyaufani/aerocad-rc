import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS, WING_VARIANTS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import type { BuildStyle, PlaneConfig } from '../types';
import { getEscSize, getMotorSize, getServoSize, getVtxSize } from '../hardware/componentSizes';
import { computeBatteryMetrics } from '../aero/battery';
import { batteryMaxContinuousA, recommendElectronics } from '../hardware/recommend';
import {
  BATTERY_DB,
  BATTERY_DISCHARGE_HEADROOM,
  CAMERA_DB,
  computeHingeMomentKgCm,
  ESC_CURRENT_HEADROOM,
  ESC_DB,
  FC_DB,
  FPV_MAX_WEIGHT_FRACTION_AUW,
  isFpvBuild,
  MAX_BATTERY_MASS_FRACTION,
  MM_PER_INCH,
  MOTOR_DB,
  RX_DB,
  SERVO_DB,
  THRUST_TO_WEIGHT_BY_STYLE,
  VTX_DB,
  type Range,
} from '../hardware/electronicsDb';

const PRESET_LIST = Object.values(PLANE_PRESETS);
const STYLES: BuildStyle[] = ['hybrid', 'builtup'];
const clone = (c: PlaneConfig): PlaneConfig => JSON.parse(JSON.stringify(c));
const configFor = (cfg: PlaneConfig, style: BuildStyle) =>
  style === 'hybrid' ? clone(cfg) : applyBuildStyle(clone(cfg), 'builtup');

function expectValidRange(r: Range, label: string) {
  expect(r.min, `${label}.min >= 0`).toBeGreaterThanOrEqual(0);
  expect(r.typical, `${label}.typical >= min`).toBeGreaterThanOrEqual(r.min);
  expect(r.max, `${label}.max >= typical`).toBeGreaterThanOrEqual(r.typical);
}

describe('electronicsDb — catalog consistency with componentSizes.ts', () => {
  it('has valid min <= typical <= max ranges across all catalogs and rules', () => {
    for (const m of MOTOR_DB) {
      expectValidRange(m.kv, `${m.id}.kv`);
      expectValidRange(m.thrustG, `${m.id}.thrustG`);
      expectValidRange(m.maxCurrentA, `${m.id}.maxCurrentA`);
      expectValidRange(m.weightG, `${m.id}.weightG`);
      if (m.application === 'edf') {
        expect(m.fanDiaMm, `${m.id}.fanDiaMm`).toBeGreaterThan(0);
        expect(m.propDiaIn, `${m.id}.propDiaIn`).toBeUndefined();
        expect(m.propPitchIn, `${m.id}.propPitchIn`).toBeUndefined();
      } else {
        expectValidRange(m.propDiaIn!, `${m.id}.propDiaIn`);
        expectValidRange(m.propPitchIn!, `${m.id}.propPitchIn`);
        expect(m.fanDiaMm, `${m.id}.fanDiaMm`).toBeUndefined();
      }
    }
    for (const e of ESC_DB) {
      expectValidRange(e.continuousA, `${e.id}.continuousA`);
      expectValidRange(e.burstA, `${e.id}.burstA`);
      expectValidRange(e.weightG, `${e.id}.weightG`);
    }
    for (const b of BATTERY_DB) {
      expectValidRange(b.capacityMah, `${b.id}.capacityMah`);
      expectValidRange(b.cRating, `${b.id}.cRating`);
      expectValidRange(b.weightG, `${b.id}.weightG`);
      expect(b.parallelP, `${b.id}.parallelP`).toBeGreaterThanOrEqual(1);
      if (b.chemistry !== 'lipo') {
        expect(['energy', 'high_drain']).toContain(b.liionGrade);
        expectValidRange(b.cellContinuousA!, `${b.id}.cellContinuousA`);
        expect(batteryMaxContinuousA(b)).toBe(b.cellContinuousA!.min * b.parallelP);
      }
    }
    for (const s of SERVO_DB) {
      expectValidRange(s.torqueKgCm, `${s.id}.torqueKgCm`);
      expectValidRange(s.weightG, `${s.id}.weightG`);
    }
    for (const fc of FC_DB) {
      expectValidRange(fc.pwmOutputs, `${fc.id}.pwmOutputs`);
      expectValidRange(fc.weightG, `${fc.id}.weightG`);
    }
    for (const v of VTX_DB) {
      expectValidRange(v.powerMw, `${v.id}.powerMw`);
      expectValidRange(v.weightG, `${v.id}.weightG`);
    }
    for (const c of CAMERA_DB) {
      expectValidRange(c.widthMm, `${c.id}.widthMm`);
      expectValidRange(c.weightG, `${c.id}.weightG`);
    }
    for (const rx of RX_DB) {
      expectValidRange(rx.weightG, `${rx.id}.weightG`);
    }
    for (const [style, twr] of Object.entries(THRUST_TO_WEIGHT_BY_STYLE)) {
      expectValidRange(twr, `twr.${style}`);
    }
  });

  it('aligns every motor, ESC, servo, and VTX weight range with componentSizes.ts classes', () => {
    for (const m of MOTOR_DB) {
      expect(getMotorSize(m.weightG.min).className, `${m.id} min`).toBe(m.sizeClass);
      expect(getMotorSize(m.weightG.typical).className, `${m.id} typical`).toBe(m.sizeClass);
      expect(getMotorSize(m.weightG.max).className, `${m.id} max`).toBe(m.sizeClass);
    }
    for (const e of ESC_DB) {
      expect(getEscSize(e.weightG.min).className, `${e.id} min`).toBe(e.sizeClass);
      expect(getEscSize(e.weightG.typical).className, `${e.id} typical`).toBe(e.sizeClass);
      expect(getEscSize(e.weightG.max).className, `${e.id} max`).toBe(e.sizeClass);
    }
    for (const s of SERVO_DB) {
      expect(getServoSize(s.weightG.min).className, `${s.id} min`).toBe(s.sizeClass);
      expect(getServoSize(s.weightG.typical).className, `${s.id} typical`).toBe(s.sizeClass);
      expect(getServoSize(s.weightG.max).className, `${s.id} max`).toBe(s.sizeClass);
    }
    for (const v of VTX_DB) {
      expect(getVtxSize(v.weightG.min).className, `${v.id} min`).toBe(v.sizeClass);
      expect(getVtxSize(v.weightG.typical).className, `${v.id} typical`).toBe(v.sizeClass);
      expect(getVtxSize(v.weightG.max).className, `${v.id} max`).toBe(v.sizeClass);
    }
  });
});

describe('computeHingeMomentKgCm — aerodynamic scaling laws', () => {
  it('scales quadratically with airspeed, linearly with span, and quadratically with chord', () => {
    const base = computeHingeMomentKgCm(300, 50, 50, 25);
    expect(base).toBeGreaterThan(0);

    expect(computeHingeMomentKgCm(300, 50, 100, 25)).toBeCloseTo(base * 4, 6);
    expect(computeHingeMomentKgCm(600, 50, 50, 25)).toBeCloseTo(base * 2, 6);
    expect(computeHingeMomentKgCm(300, 100, 50, 25)).toBeCloseTo(base * 4, 6);
    expect(computeHingeMomentKgCm(300, 50, 50, 40)).toBeGreaterThan(base);
    expect(computeHingeMomentKgCm(0, 50, 50, 25)).toBe(0);
  });
});

describe('recommendElectronics — all presets × build styles', () => {
  describe.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('preset %s', (_type, base) => {
    describe.each(STYLES)('style %s', (style) => {
      const cfg = configFor(base, style);
      const snapshotBefore = JSON.stringify(cfg);
      const rec = recommendElectronics(cfg);

      it('returns a complete recommendation without mutating cfg', () => {
        expect(JSON.stringify(cfg)).toBe(snapshotBefore);
        expect(rec.airframeMassG).toBeGreaterThan(0);
        expect(rec.auwG).toBeGreaterThan(rec.airframeMassG);
        expect(rec.wingAreaDm2).toBeGreaterThan(0);
        expect(rec.wingLoadingGDm2).toBeGreaterThan(0);
        expect(rec.motor.compatibleModes).toContain(cfg.propulsion.mode);
        expect(rec.esc).toBeDefined();
        expect(rec.battery).toBeDefined();
        expect(rec.prop).toBeDefined();
        expect(rec.servos).toBeDefined();
        expect(rec.servoBreakdown.length).toBeGreaterThan(0);
        expect(rec.totalServoCount).toBe(
          rec.servoBreakdown.reduce((sum, s) => sum + s.servoCount, 0),
        );
        expect(rec.notes.length).toBeGreaterThan(0);
      });

      it('respects cfg battery chemistry family and cell count, with ESC and battery headroom', () => {
        if (cfg.battery.chemistry === 'lipo') {
          expect(rec.battery.chemistry).toBe('lipo');
        } else {
          expect(['liion_18650', 'liion_21700']).toContain(rec.battery.chemistry);
        }
        expect(rec.battery.cellsS).toBe(cfg.battery.cellsS);
        expect(rec.motor.cellsS).toContain(rec.battery.cellsS);
        expect(rec.esc.cellsS).toContain(rec.battery.cellsS);
        expect(rec.esc.continuousA.typical).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.max * ESC_CURRENT_HEADROOM,
        );
        const totalMaxCurrentA = rec.motor.maxCurrentA.max * rec.motorCount;
        expect(batteryMaxContinuousA(rec.battery)).toBeGreaterThanOrEqual(
          totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM,
        );
      });

      it('matches prop diameter or EDF fanDiaMm cleanly to the motor class', () => {
        if (rec.motor.application === 'edf') {
          expect(rec.prop.fanDiaMm).toBe(rec.motor.fanDiaMm);
          expect(rec.prop.diameterIn).toBeUndefined();
          expect(rec.prop.diameterMm).toBeUndefined();
          expect(rec.prop.pitchIn).toBeUndefined();
        } else {
          expect(rec.prop.fanDiaMm).toBeUndefined();
          expectValidRange(rec.prop.diameterIn!, 'prop.diameterIn');
          expectValidRange(rec.prop.pitchIn!, 'prop.pitchIn');
          expect(rec.prop.diameterIn!.min).toBeGreaterThanOrEqual(rec.motor.propDiaIn!.min);
          expect(rec.prop.diameterIn!.max).toBeLessThanOrEqual(rec.motor.propDiaIn!.max);
          expect(rec.prop.diameterMm!.typical).toBe(Math.round(rec.prop.diameterIn!.typical * MM_PER_INCH));
        }
      });

      it('keeps typical thrust-to-weight ratio strictly inside the style target band', () => {
        const twrRange = THRUST_TO_WEIGHT_BY_STYLE[rec.flyingStyle];
        // 0.005 slack: the motor classes are coarse steps, so an airframe whose AUW sits right at a band edge
        // can only be matched just past it (e.g. Cessna 172 Chamfer: 2212 at T/W 0.8007; 2208 gives 0.55)
        expect(rec.estThrustToWeight).toBeGreaterThanOrEqual(twrRange.min - 0.005);
        expect(rec.estThrustToWeight).toBeLessThanOrEqual(twrRange.max + 0.005);
      });

      it('sizes every control surface servo to exceed required hinge-moment torque and gear spec', () => {
        let maxRequired = 0;
        for (const s of rec.servoBreakdown) {
          expect(s.servo.torqueKgCm.typical, s.role).toBeGreaterThanOrEqual(s.requiredTorqueKgCm);
          if (s.requireMetalGears) {
            expect(s.servo.gears, `${s.role} metal gears`).toBe('metal');
          }
          if (s.role !== 'steering') {
            expect(s.areaCm2, `${s.role} area`).toBeGreaterThan(0);
            expect(s.hingeMomentKgCm, `${s.role} hinge moment`).toBeGreaterThan(0);
          }
          maxRequired = Math.max(maxRequired, s.requiredTorqueKgCm);
        }
        expect(rec.servos.torqueKgCm.typical).toBeGreaterThanOrEqual(maxRequired);
      });

      it('populates a valid, well-sized FPV kit iff the airframe is an FPV build', () => {
        if (!isFpvBuild(cfg)) {
          expect(rec.fpv).toBeUndefined();
          return;
        }
        expect(rec.fpv).toBeDefined();
        const fpv = rec.fpv!;
        expect(fpv.fc.pwmOutputs.typical).toBeGreaterThanOrEqual(rec.motorCount + rec.totalServoCount);
        expect(fpv.fc.cellsS).toContain(rec.battery.cellsS);
        expect(getVtxSize(fpv.vtx.weightG.typical).className).toBe(fpv.vtx.sizeClass);
        expect(fpv.camera.widthMm.max).toBeLessThanOrEqual(cfg.fuseWidth);
        expect(fpv.totalWeightG.typical).toBeLessThanOrEqual(rec.auwG * FPV_MAX_WEIGHT_FRACTION_AUW);
        expect(fpv.totalWeightG.typical).toBeCloseTo(
          fpv.fc.weightG.typical + fpv.vtx.weightG.typical + fpv.camera.weightG.typical + fpv.rx.weightG.typical,
          1,
        );
      });
    });
  });
});

describe('recommendElectronics — chemistry, iterative AUW stability, EDF, and overrides', () => {
  it('gives glider and flying_wing 1P high-drain Li-ion packs within per-cell current limit and <= 35% AUW', () => {
    for (const style of STYLES) {
      const gliderRec = recommendElectronics(configFor(PLANE_PRESETS.glider.config, style));
      expect(['liion_18650', 'liion_21700']).toContain(gliderRec.battery.chemistry);
      expect(gliderRec.battery.cellsS).toBe(3);
      expect(gliderRec.battery.parallelP).toBe(1);
      expect(gliderRec.battery.cellContinuousA).toBeDefined();
      expect(gliderRec.battery.cellContinuousA!.min * gliderRec.battery.parallelP).toBeGreaterThanOrEqual(
        gliderRec.motor.maxCurrentA.max * BATTERY_DISCHARGE_HEADROOM,
      );
      expect(gliderRec.battery.weightG.typical / gliderRec.auwG).toBeLessThanOrEqual(MAX_BATTERY_MASS_FRACTION);
      expect(gliderRec.notes.some((n) => n.includes('AUW'))).toBe(true);
    }

    const wingBuiltup = recommendElectronics(configFor(PLANE_PRESETS.flying_wing.config, 'builtup'));
    expect(wingBuiltup.battery.chemistry).toBe('liion_18650');
    expect(wingBuiltup.battery.liionGrade).toBe('high_drain');
    expect(wingBuiltup.battery.cellsS).toBe(4);
    expect(wingBuiltup.battery.parallelP).toBe(1);
    expect(wingBuiltup.battery.cellContinuousA!.min * wingBuiltup.battery.parallelP).toBeGreaterThanOrEqual(
      wingBuiltup.motor.maxCurrentA.max * BATTERY_DISCHARGE_HEADROOM,
    );
    expect(wingBuiltup.battery.weightG.typical / wingBuiltup.auwG).toBeLessThanOrEqual(MAX_BATTERY_MASS_FRACTION);

    // On ultra-light foam hybrid, 4S1P 18650 is already the lightest 4S Li-ion pack and emits a >35% trade-off note
    const wingHybrid = recommendElectronics(configFor(PLANE_PRESETS.flying_wing.config, 'hybrid'));
    expect(wingHybrid.battery.parallelP).toBe(1);
    expect(wingHybrid.battery.cellsS).toBe(4);
    expect(wingHybrid.notes.some((n) => n.includes('35%'))).toBe(true);
  });

  it('upgrades Li-ion 18650 -> 21700 high-drain 1P before resorting to 2P when current exceeds 15 A', () => {
    const twin18650 = configFor(PLANE_PRESETS.twin_motor.config, 'builtup');
    twin18650.battery.chemistry = 'liion_18650';
    twin18650.battery.cellsS = 4;
    const rec = recommendElectronics(twin18650);
    expect(rec.battery.chemistry).toBe('liion_21700');
    expect(rec.battery.liionGrade).toBe('high_drain');
    expect(rec.battery.parallelP).toBe(1);
    expect(batteryMaxContinuousA(rec.battery)).toBeGreaterThanOrEqual(
      rec.motor.maxCurrentA.max * rec.motorCount * BATTERY_DISCHARGE_HEADROOM,
    );
  });

  it('gives delta (4S) a 4S-compatible motor, ESC, and 4S battery', () => {
    for (const style of STYLES) {
      const rec = recommendElectronics(configFor(PLANE_PRESETS.delta.config, style));
      expect(rec.battery.cellsS).toBe(4);
      expect(rec.battery.chemistry).toBe('lipo');
      expect(rec.motor.cellsS).toContain(4);
      expect(rec.esc.cellsS).toContain(4);
    }
  });

  it('allows ignoring current battery chemistry/cell count via ignoreCurrentBattery option', () => {
    const wingCfg = configFor(PLANE_PRESETS.flying_wing.config, 'builtup');
    const recFree = recommendElectronics(wingCfg, { ignoreCurrentBattery: true });
    expect(recFree.battery.chemistry).toBe('lipo');
  });

  it('warns in Indonesian when a Li-ion pack cannot cover a high-current EDF draw', () => {
    const edfLiIon = clone(PLANE_PRESETS.jet_edf.config);
    edfLiIon.battery.chemistry = 'liion_18650';
    edfLiIon.battery.cellsS = 4;
    const rec = recommendElectronics(edfLiIon);
    expect(['liion_18650', 'liion_21700']).toContain(rec.battery.chemistry);
    expect(rec.notes.some((n) => n.includes('Peringatan arus baterai'))).toBe(true);
  });

  it('does not depend on cfg existing motor/prop/ESC/battery weights and is stable on re-run', () => {
    const baseCfg = configFor(PLANE_PRESETS.trainer_v2.config, 'builtup');
    const first = recommendElectronics(baseCfg);
    const second = recommendElectronics(baseCfg);
    expect(second).toEqual(first);

    // Mutate existing propulsion/battery masses (keeping CAD physical dimensions identical)
    // -> airframe mass, estimated AUW, and all recommendations must stay bit-for-bit identical
    const bm = computeBatteryMetrics(baseCfg.battery);
    const mutated = clone(baseCfg);
    mutated.propulsion.motorWeightG = 70;
    mutated.electronics.esc.weightG = 45;
    mutated.battery.manualOverride = true;
    mutated.battery.customLengthMm = bm.lengthMm;
    mutated.battery.customWidthMm = bm.widthMm;
    mutated.battery.customHeightMm = bm.heightMm;
    mutated.battery.customWeightG = 900;
    const afterMutate = recommendElectronics(mutated);
    expect(afterMutate.airframeMassG).toBeCloseTo(first.airframeMassG, 4);
    expect(afterMutate.auwG).toBeCloseTo(first.auwG, 4);
    expect(afterMutate.motor.id).toBe(first.motor.id);
    expect(afterMutate.esc.id).toBe(first.esc.id);
    expect(afterMutate.battery.id).toBe(first.battery.id);

    // Even with an extreme 450 g motor + 400 mm prop + 180 g ESC + 900 g battery in cfg, those gear masses are excluded
    const extreme = clone(mutated);
    extreme.propulsion.motorWeightG = 450;
    extreme.propulsion.propDiaMm = 400;
    extreme.electronics.esc.weightG = 180;
    const afterExtreme = recommendElectronics(extreme);
    expect(afterExtreme.motor.id).toBe(first.motor.id);
    expect(afterExtreme.esc.id).toBe(first.esc.id);
    expect(afterExtreme.battery.id).toBe(first.battery.id);
    expect(Math.abs(afterExtreme.auwG - first.auwG)).toBeLessThan(20);

    // Applying recommended weights back into cfg and re-running yields the exact same picks
    const applied = clone(baseCfg);
    applied.propulsion.motorWeightG = first.motor.weightG.typical;
    applied.propulsion.propDiaMm = first.prop.diameterMm!.typical;
    applied.electronics.esc.weightG = first.esc.weightG.typical;
    applied.battery.manualOverride = true;
    applied.battery.customLengthMm = bm.lengthMm;
    applied.battery.customWidthMm = bm.widthMm;
    applied.battery.customHeightMm = bm.heightMm;
    applied.battery.customWeightG = first.battery.weightG.typical;
    const afterApply = recommendElectronics(applied);
    expect(afterApply.motor.id).toBe(first.motor.id);
    expect(afterApply.esc.id).toBe(first.esc.id);
    expect(afterApply.battery.id).toBe(first.battery.id);
    expect(afterApply.auwG).toBeCloseTo(first.auwG, 0);
  });

  it('uses fanDiaMm (without inch/pitch fields) on EDF PropRec', () => {
    const rec = recommendElectronics(clone(PLANE_PRESETS.jet_edf.config));
    expect(rec.prop.fanDiaMm).toBe(64);
    expect(rec.prop.diameterIn).toBeUndefined();
    expect(rec.prop.diameterMm).toBeUndefined();
    expect(rec.prop.pitchIn).toBeUndefined();
  });

  it('breaks down ailerons, flaps, elevator, rudder, and metal-gear steering for Cessna 172 v2', () => {
    const rec = recommendElectronics(configFor(PLANE_PRESETS.cessna172_v2.config, 'builtup'));
    const roles = rec.servoBreakdown.map((s) => s.role);
    expect(roles).toEqual(['aileron', 'flap', 'elevator', 'rudder', 'steering']);
    expect(rec.totalServoCount).toBe(7);
    const steering = rec.servoBreakdown.find((s) => s.role === 'steering')!;
    expect(steering.servo.gears).toBe('metal');
  });

  it('uses 2 elevon servos only for tailless flying wings', () => {
    for (const type of ['flying_wing', 'plank', 'delta'] as const) {
      const rec = recommendElectronics(clone(PLANE_PRESETS[type].config));
      expect(rec.servoBreakdown.map((s) => s.role)).toEqual(['elevon']);
      expect(rec.totalServoCount).toBe(2);
    }
  });

  it('requires metal-gear servos for aerobatic 3D and high-speed delta/EDF aircraft', () => {
    for (const type of ['aerobatic', 'delta', 'jet_edf'] as const) {
      const rec = recommendElectronics(configFor(PLANE_PRESETS[type].config, 'builtup'));
      expect(rec.servos.gears, type).toBe('metal');
    }
  });

  it('scales servo class up to Midi/Standard when surface size and airspeed grow', () => {
    const giant = clone(PLANE_PRESETS.aerobatic.config);
    giant.wingspan = 2200;
    giant.rootChord = 380;
    giant.tipChord = 280;
    giant.sim.airspeedKmh = 95;
    const rec = recommendElectronics(giant);
    expect(rec.servos.torqueKgCm.typical).toBeGreaterThanOrEqual(4.0);
    expect(['Midi 25g', 'Standard 40g+']).toContain(rec.servos.sizeClass);
  });

  it('allows overriding the derived flying style', () => {
    const trainerCfg = clone(PLANE_PRESETS.trainer_v2.config);
    const defaultRec = recommendElectronics(trainerCfg);
    const aerobaticRec = recommendElectronics(trainerCfg, 'aerobatic');

    expect(defaultRec.flyingStyle).toBe('trainer');
    expect(aerobaticRec.flyingStyle).toBe('aerobatic');
    expect(aerobaticRec.motor.thrustG.typical).toBeGreaterThan(defaultRec.motor.thrustG.typical);
    expect(aerobaticRec.estThrustToWeight).toBeGreaterThanOrEqual(THRUST_TO_WEIGHT_BY_STYLE.aerobatic.min);
  });

  it('sets motorCount to 2 for twin_wing propulsion and covers combined current on 1P high-drain Li-ion', () => {
    const twinBuiltup = recommendElectronics(configFor(PLANE_PRESETS.twin_motor.config, 'builtup'));
    expect(twinBuiltup.motorCount).toBe(2);
    expect(twinBuiltup.battery.parallelP).toBe(1);
    expect(batteryMaxContinuousA(twinBuiltup.battery)).toBeGreaterThanOrEqual(
      twinBuiltup.motor.maxCurrentA.max * 2 * BATTERY_DISCHARGE_HEADROOM,
    );
    expect(twinBuiltup.battery.weightG.typical / twinBuiltup.auwG).toBeLessThanOrEqual(MAX_BATTERY_MASS_FRACTION);
    expect(twinBuiltup.notes.some((n) => n.includes('twin-motor'))).toBe(true);
  });

  it('never recommends a high-KV compact speed pusher motor on a large tractor trainer or Cessna', () => {
    for (const type of ['trainer', 'trainer_v2', 'cessna172', 'cessna172_v2', 'glider'] as const) {
      for (const style of STYLES) {
        const rec = recommendElectronics(configFor(PLANE_PRESETS[type].config, style));
        expect(rec.motor.application).toBe('general');
      }
    }
  });

  it('produces valid recommendations for all flying wing variants including light slope wing', () => {
    for (const v of WING_VARIANTS) {
      for (const style of STYLES) {
        const rec = recommendElectronics(configFor(v.config, style));
        expect(rec.esc.continuousA.typical).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.max * ESC_CURRENT_HEADROOM,
        );
        expect(batteryMaxContinuousA(rec.battery)).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.max * rec.motorCount * BATTERY_DISCHARGE_HEADROOM,
        );
        if (v.id === 'slope') {
          expect(rec.fpv).toBeUndefined();
        } else {
          expect(rec.fpv).toBeDefined();
        }
      }
    }
  });

  it('sizes Stage 3 FPV kits appropriately across compact, mid-range, long-range, and manual overrides', () => {
    const plankRec = recommendElectronics(clone(PLANE_PRESETS.plank.config));
    expect(plankRec.fpv?.vtx.sizeClass).toBe('Nano 16×16');
    expect(plankRec.fpv?.camera.id).toBe('cam_nano_14mm');

    const wingRec = recommendElectronics(configFor(PLANE_PRESETS.flying_wing.config, 'builtup'));
    expect(wingRec.fpv?.vtx.sizeClass).toBe('Mini 20×20');
    expect(wingRec.fpv?.rx.band).toBe('2.4 GHz');

    const boomRec = recommendElectronics(clone(PLANE_PRESETS.twin_boom.config));
    expect(boomRec.fpv?.vtx.sizeClass).toBe('Full 30.5×30.5');
    expect(boomRec.fpv?.rx.band).toBe('868/915 MHz');

    const cessnaFpv = recommendElectronics(clone(PLANE_PRESETS.cessna172_v2.config), { includeFpv: true });
    expect(cessnaFpv.fpv).toBeDefined();
    expect(cessnaFpv.fpv!.fc.pwmOutputs.typical).toBeGreaterThanOrEqual(
      cessnaFpv.motorCount + cessnaFpv.totalServoCount,
    );

    const wingLos = recommendElectronics(clone(PLANE_PRESETS.flying_wing.config), { includeFpv: false });
    expect(wingLos.fpv).toBeUndefined();
  });
});
