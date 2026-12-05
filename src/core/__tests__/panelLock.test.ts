import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PLANE_PRESETS } from '../../store/presets';
import { computeModel } from '../model';
import { keepWingPanels } from '../geometry/panelLock';

/** Rib chords and positions relative to R0, rounded to 0.1 mm. */
function panelSignature(cfg: Parameters<typeof computeModel>[0]) {
  const ribs = computeModel(cfg).parts.filter((p) => p.id.startsWith('rib_'));
  const at = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m);
  const r0 = at(ribs[0].instances[0]);
  return ribs.map((p) => {
    const us = p.outline.map(([u]) => u);
    const q = at(p.instances[0]);
    return [Math.max(...us) - Math.min(...us), Math.abs(q.z) - Math.abs(r0.z), q.x - r0.x].map((n) => Math.round(n * 10) / 10);
  });
}

describe('keepWingPanels', () => {
  for (const type of ['flying_wing', 'cessna172_v2'] as const) {
    it(`${type}: a wider body leaves the wing panels unchanged`, () => {
      const prev = PLANE_PRESETS[type].config;
      const patch = { fuseWidth: prev.fuseWidth + 20 };
      const next = keepWingPanels(prev, { ...prev, ...patch }, patch);
      expect(next.wingspan).toBeGreaterThan(prev.wingspan + 19);
      const a = panelSignature(prev);
      const b = panelSignature(next);
      expect(b.length).toBe(a.length);
      b.forEach((row, i) => row.forEach((n, j) => expect(n).toBeCloseTo(a[i][j], 0)));
    });
  }

  it('leaves a deliberate wing change alone', () => {
    const prev = PLANE_PRESETS.flying_wing.config;
    const patch = { fuseWidth: prev.fuseWidth + 20, wingspan: prev.wingspan + 100 };
    expect(keepWingPanels(prev, { ...prev, ...patch }, patch).wingspan).toBe(prev.wingspan + 100);
  });
});
