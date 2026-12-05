import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { getWingStation3D } from '../geometry/stations';
import { getEscSize } from '../hardware/componentSizes';
import { computeModel } from '../model';
import { getTwinEscBay, getTwinMotorMount, getTwinNacelle } from '../parts/nacelle';
import { SLOT_CLEARANCE_MM } from '../parts/types';
import type { PlaneConfig } from '../types';

/** World y of the firewall slot edges at the slot's back face, per nacelle side plate (right wing). */
function slotEdges(cfg: PlaneConfig) {
  const m = getTwinMotorMount(cfg)!;
  const parts = computeModel(cfg).parts;
  const fw = parts.find((p) => p.id === 'nacelle_firewall')!;
  const tFw = fw.thicknessMm;
  return ['nacelle_side_in', 'nacelle_side_out'].map((id) => {
    const p = parts.find((q) => q.id === id)!;
    const pts = p.outline.map(([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(p.instances[0]));
    const front = Math.min(...pts.map((q) => q.x));
    const back = pts.filter((q) => Math.abs(q.x - (m.x + tFw + SLOT_CLEARANCE_MM)) < 0.05).map((q) => q.y).sort((a, b) => a - b);
    return { front, back, mountX: m.x };
  });
}

describe('twin nacelle', () => {
  const base = applyBuildStyle(PLANE_PRESETS.twin_motor.config, 'builtup');
  const cessnaTwin = applyBuildStyle(
    { ...PLANE_PRESETS.cessna172_v2.config, propulsion: { ...PLANE_PRESETS.cessna172_v2.config.propulsion, mode: 'twin_wing' } },
    'builtup',
  );
  const fwTwin = applyBuildStyle(
    { ...PLANE_PRESETS.flying_wing.config, propulsion: { ...PLANE_PRESETS.flying_wing.config.propulsion, mode: 'twin_wing' } },
    'builtup',
  );
  const variants: [string, PlaneConfig][] = [
    ['preset', base],
    ['swept, tapered, dihedral, washout', { ...base, sweepMm: 120, tipChord: base.rootChord * 0.5, dihedralDeg: 5, washoutDeg: 3 }],
    ['cessna172_v2 twin_wing', cessnaTwin],
    ['flying_wing twin_wing', fwTwin],
  ];
  for (const [name, cfg] of variants) {
    it(`${name}: both side plates meet the firewall square, slots in line`, () => {
      const [a, b] = slotEdges(cfg);
      expect(a.front).toBeCloseTo(a.mountX, 1);
      expect(b.front).toBeCloseTo(b.mountX, 1);
      expect(a.back.length).toBe(4);
      expect(b.back.length).toBe(4);
      a.back.forEach((y, i) => expect(y).toBeCloseTo(b.back[i], 1));
    });

    it(`${name}: crutch plates lock onto LE stock and main spar, and covers stop ahead of main spar`, () => {
      const n = getTwinNacelle(cfg)!;
      const m = getTwinMotorMount(cfg)!;
      const parts = computeModel(cfg).parts;

      // Obsolete screw-down wing mount plates are gone
      expect(parts.some((p) => p.id.startsWith('nacelle_mount_'))).toBe(false);

      const sideIn = parts.find((p) => p.id === 'nacelle_side_in')!;
      const sideOut = parts.find((p) => p.id === 'nacelle_side_out')!;
      for (const side of [sideIn, sideOut]) {
        const sparHoles = side.holes.filter((h) => h.layer === 'SPAR_HOLES');
        // Pierces LE stock near u ~ 3 mm and locks onto main spar near 30% chord
        expect(sparHoles.length).toBeGreaterThanOrEqual(2);
      }

      // Only the inboard crutch plate carries the wire exit hole toward the fuselage
      expect(sideIn.holes.some((h) => h.layer === 'SERVO_LEAD')).toBe(true);
      expect(sideOut.holes.some((h) => h.layer === 'SERVO_LEAD')).toBe(false);

      // Both covers must stay compact over the nose/ESC bay and end ahead of the main spar
      const mainSparPct = cfg.spars.find((s) => s.id === 'main')!.posPercent / 100;
      const stOut = getWingStation3D(cfg, n.plateZs[1] / (cfg.wingspan / 2), 1, null, false);
      const xMainSpar = stOut.xLE + mainSparPct * stOut.chord;

      const top = parts.find((p) => p.id === 'nacelle_top')!;
      const bot = parts.find((p) => p.id === 'nacelle_bot')!;
      const topFrontX = top.warp!(new THREE.Vector3(0, 0, 0), 0).x;
      const topBackX = top.warp!(new THREE.Vector3(Math.max(...top.outline.map(([u]) => u)), 0, 0), 0).x;
      const botBackX = bot.warp!(new THREE.Vector3(Math.max(...bot.outline.map(([u]) => u)), 0, 0), 0).x;

      // Top ESC hatch starts behind the firewall's top lip and carries Ø6 mm magnets + keepers
      expect(topFrontX).toBeGreaterThan(m.x + n.tFw);
      expect(top.holes.some((h) => h.layer === 'MAGNET')).toBe(true);
      expect(parts.some((p) => p.id === 'nacelle_hatch_keeper')).toBe(true);

      // Both covers stop on the wing nose well ahead of the main spar (never reaching the rear spar)
      expect(topBackX).toBeLessThan(xMainSpar + 2);
      expect(botBackX).toBeLessThan(xMainSpar + 2);
      expect(bot.holes.filter((h) => h.layer === 'LIGHTENING_HOLES').length).toBe(2);

      // Default ESC bay dimensions comfortably fit the configured ESC
      const bay = getTwinEscBay(cfg)!;
      const esc = getEscSize(cfg.electronics.esc.weightG);
      expect(bay.bayLenMm).toBeGreaterThanOrEqual(esc.lengthMm);
      expect(bay.bayWidthMm).toBeGreaterThanOrEqual(esc.heightMm + 1);
      expect(bay.bayHeightMm).toBeGreaterThanOrEqual(esc.thickMm + 8);
    });
  }
});
