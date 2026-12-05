import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { computeModel } from '../model';
import { getTwinMotorMount } from '../parts/nacelle';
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
  const variants: [string, Partial<PlaneConfig>][] = [
    ['preset', {}],
    ['swept, tapered, dihedral, washout', { sweepMm: 120, tipChord: base.rootChord * 0.5, dihedralDeg: 5, washoutDeg: 3 }],
  ];
  for (const [name, patch] of variants) {
    it(`${name}: both side plates meet the firewall square, slots in line`, () => {
      const [a, b] = slotEdges({ ...base, ...patch });
      expect(a.front).toBeCloseTo(a.mountX, 1);
      expect(b.front).toBeCloseTo(b.mountX, 1);
      expect(a.back.length).toBe(4);
      expect(b.back.length).toBe(4);
      a.back.forEach((y, i) => expect(y).toBeCloseTo(b.back[i], 1));
    });
  }
});
