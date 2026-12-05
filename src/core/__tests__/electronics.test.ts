import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS, WING_VARIANTS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import type { BuildStyle, PlaneConfig } from '../types';
import { getEscSize, getMotorSize, getServoSize } from '../hardware/componentSizes';
import { recommendElectronics } from '../hardware/recommend';
import {
  BATTERY_DB,
  BATTERY_DISCHARGE_HEADROOM,
  computeHingeMomentKgCm,
  ESC_CURRENT_HEADROOM,
  ESC_DB,
  MM_PER_INCH,
  MOTOR_DB,
  SERVO_DB,
  THRUST_TO_WEIGHT_BY_STYLE,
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
      expectValidRange(m.propDiaIn, `${m.id}.propDiaIn`);
      expectValidRange(m.propPitchIn, `${m.id}.propPitchIn`);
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
    }
    for (const s of SERVO_DB) {
      expectValidRange(s.torqueKgCm, `${s.id}.torqueKgCm`);
      expectValidRange(s.weightG, `${s.id}.weightG`);
    }
    for (const [style, twr] of Object.entries(THRUST_TO_WEIGHT_BY_STYLE)) {
      expectValidRange(twr, `twr.${style}`);
    }
  });

  it('aligns every motor, ESC, and servo weight range with componentSizes.ts classes', () => {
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
  });
});

describe('computeHingeMomentKgCm — aerodynamic scaling laws', () => {
  it('scales quadratically with airspeed, linearly with span, and quadratically with chord', () => {
    const base = computeHingeMomentKgCm(300, 50, 50, 25);
    expect(base).toBeGreaterThan(0);

    // 2× speed -> 4× hinge moment (q ~ V^2)
    expect(computeHingeMomentKgCm(300, 50, 100, 25)).toBeCloseTo(base * 4, 6);
    // 2× span -> 2× hinge moment
    expect(computeHingeMomentKgCm(600, 50, 50, 25)).toBeCloseTo(base * 2, 6);
    // 2× chord -> 4× hinge moment (area * moment arm ~ c^2)
    expect(computeHingeMomentKgCm(300, 100, 50, 25)).toBeCloseTo(base * 4, 6);
    // Larger deflection -> larger hinge moment
    expect(computeHingeMomentKgCm(300, 50, 50, 40)).toBeGreaterThan(base);
    // Zero inputs -> 0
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
        expect(rec.auwG).toBeGreaterThan(0);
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

      it('sizes ESC continuous current >= motor max current × headroom and matches cell count', () => {
        expect(rec.esc.continuousA.typical).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.max * ESC_CURRENT_HEADROOM,
        );
        expect(rec.esc.cellsS).toContain(rec.battery.cellsS);
      });

      it('sizes battery discharge capacity >= total motor max current × headroom', () => {
        const totalMaxCurrentA = rec.motor.maxCurrentA.max * rec.motorCount;
        const batteryContinuousA = (rec.battery.capacityMah.typical / 1000) * rec.battery.cRating.min;
        expect(batteryContinuousA).toBeGreaterThanOrEqual(
          totalMaxCurrentA * BATTERY_DISCHARGE_HEADROOM,
        );
        expect(rec.motor.cellsS).toContain(rec.battery.cellsS);
      });

      it('matches prop diameter strictly inside the recommended motor class', () => {
        expectValidRange(rec.prop.diameterIn, 'prop.diameterIn');
        expectValidRange(rec.prop.pitchIn, 'prop.pitchIn');
        expect(rec.prop.diameterIn.min).toBeGreaterThanOrEqual(rec.motor.propDiaIn.min);
        expect(rec.prop.diameterIn.max).toBeLessThanOrEqual(rec.motor.propDiaIn.max);
        expect(rec.prop.diameterMm.typical).toBe(Math.round(rec.prop.diameterIn.typical * MM_PER_INCH));
      });

      it('keeps typical thrust-to-weight ratio strictly inside the style target band', () => {
        const twrRange = THRUST_TO_WEIGHT_BY_STYLE[rec.flyingStyle];
        expect(rec.estThrustToWeight).toBeGreaterThanOrEqual(twrRange.min);
        expect(rec.estThrustToWeight).toBeLessThanOrEqual(twrRange.max);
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
    });
  });
});

describe('recommendElectronics — Stage 2 servo breakdown, overrides, and edge cases', () => {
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

  it('sets motorCount to 2 for twin_wing propulsion and sizes battery for combined current', () => {
    const twinCfg = clone(PLANE_PRESETS.twin_motor.config);
    const rec = recommendElectronics(twinCfg);
    expect(rec.motorCount).toBe(2);
    expect(rec.notes.some((n) => n.includes('twin-motor'))).toBe(true);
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
        const batteryContinuousA = (rec.battery.capacityMah.typical / 1000) * rec.battery.cRating.min;
        expect(batteryContinuousA).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.max * rec.motorCount * BATTERY_DISCHARGE_HEADROOM,
        );
      }
    }
  });
});
