import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import type { BuildStyle, PlaneConfig } from '../types';
import { recommendElectronics } from '../hardware/recommend';
import {
  BATTERY_DISCHARGE_HEADROOM,
  ESC_CURRENT_HEADROOM,
  SERVO_TORQUE_PER_KG_AUW,
  THRUST_TO_WEIGHT_BY_STYLE,
} from '../hardware/electronicsDb';

const PRESET_LIST = Object.values(PLANE_PRESETS);
const STYLES: BuildStyle[] = ['hybrid', 'builtup'];
const clone = (c: PlaneConfig): PlaneConfig => JSON.parse(JSON.stringify(c));
const configFor = (cfg: PlaneConfig, style: BuildStyle) =>
  style === 'hybrid' ? clone(cfg) : applyBuildStyle(clone(cfg), 'builtup');

describe('recommendElectronics — all presets × build styles', () => {
  describe.each(PRESET_LIST.map((p) => [p.type, p.config] as const))('preset %s', (_type, base) => {
    describe.each(STYLES)('style %s', (style) => {
      const cfg = configFor(base, style);
      const snapshotBefore = JSON.stringify(cfg);
      const rec = recommendElectronics(cfg);

      it('returns a complete recommendation without mutating cfg', () => {
        expect(JSON.stringify(cfg)).toBe(snapshotBefore);
        expect(rec.auwG).toBeGreaterThan(0);
        expect(rec.motor).toBeDefined();
        expect(rec.esc).toBeDefined();
        expect(rec.battery).toBeDefined();
        expect(rec.prop).toBeDefined();
        expect(rec.servos).toBeDefined();
        expect(rec.notes.length).toBeGreaterThan(0);
      });

      it('sizes ESC continuous current >= motor max current with headroom', () => {
        expect(rec.esc.continuousA.typical).toBeGreaterThanOrEqual(rec.motor.maxCurrentA.max);
        expect(rec.esc.continuousA.max).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.typical * ESC_CURRENT_HEADROOM,
        );
      });

      it('sizes battery discharge capacity >= total motor max current', () => {
        const totalMaxCurrentA = rec.motor.maxCurrentA.max * rec.motorCount;
        const batteryContinuousA = (rec.battery.capacityMah.typical / 1000) * rec.battery.cRating.min;
        expect(batteryContinuousA).toBeGreaterThanOrEqual(totalMaxCurrentA);
        expect(batteryContinuousA).toBeGreaterThanOrEqual(
          rec.motor.maxCurrentA.typical * rec.motorCount * BATTERY_DISCHARGE_HEADROOM,
        );
        expect(rec.motor.cellsS).toContain(rec.battery.cellsS);
      });

      it('matches prop diameter to the recommended motor class', () => {
        expect(rec.prop.diameterIn.min).toBeGreaterThanOrEqual(rec.motor.propDiaIn.min);
        expect(rec.prop.diameterIn.max).toBeLessThanOrEqual(rec.motor.propDiaIn.max);
        expect(rec.prop.diameterMm.typical).toBeGreaterThan(0);
      });

      it('achieves thrust-to-weight ratio compatible with the flying style', () => {
        const twrRange = THRUST_TO_WEIGHT_BY_STYLE[rec.flyingStyle];
        const minTwr = (rec.motor.thrustG.min * rec.motorCount) / rec.auwG;
        const maxTwr = (rec.motor.thrustG.max * rec.motorCount) / rec.auwG;
        // The motor's thrust range must overlap the flying style's target T/W band
        expect(maxTwr).toBeGreaterThanOrEqual(twrRange.min);
        expect(minTwr).toBeLessThanOrEqual(twrRange.max * 1.5);
      });

      it('picks a servo class with enough torque for the airframe', () => {
        const requiredTorque = (rec.auwG / 1000) * SERVO_TORQUE_PER_KG_AUW[rec.flyingStyle];
        expect(rec.servos.torqueKgCm.typical).toBeGreaterThanOrEqual(requiredTorque);
      });
    });
  });
});

describe('recommendElectronics — overrides and edge cases', () => {
  it('allows overriding the derived flying style', () => {
    const trainerCfg = clone(PLANE_PRESETS.trainer_v2.config);
    const defaultRec = recommendElectronics(trainerCfg);
    const aerobaticRec = recommendElectronics(trainerCfg, 'aerobatic');

    expect(defaultRec.flyingStyle).toBe('trainer');
    expect(aerobaticRec.flyingStyle).toBe('aerobatic');
    expect(aerobaticRec.motor.thrustG.typical).toBeGreaterThanOrEqual(defaultRec.motor.thrustG.typical);
  });

  it('sets motorCount to 2 for twin_wing propulsion', () => {
    const twinCfg = clone(PLANE_PRESETS.twin_motor.config);
    const rec = recommendElectronics(twinCfg);
    expect(rec.motorCount).toBe(2);
    expect(rec.notes.some((n) => n.includes('twin-motor'))).toBe(true);
  });
});
