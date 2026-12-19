import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { computeModel } from '../model';
import { generateStep } from '../exporters/stepExporter';
import { misorientedFaces } from './stepOrient';
import type { PlaneType } from '../types';

const cases: [PlaneType, 'builtup' | 'hybrid'][] = [
  ['trainer_v2', 'builtup'],
  ['cessna172_v2', 'builtup'],
  ['glider', 'builtup'],
  ['trainer', 'hybrid'],
];

describe('STEP export', () => {
  for (const [type, style] of cases)
    it(`${type} ${style}: well-formed assembly of closed solids`, { timeout: 30000 }, () => {
      const cfg = applyBuildStyle(structuredClone(PLANE_PRESETS[type].config), style);
      const { text, stats } = generateStep(cfg);
      expect(text.startsWith('ISO-10303-21;')).toBe(true);
      expect(text.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
      const lines = text.split('\n').filter((l) => l.startsWith('#'));
      const ids = lines.map((l) => Number(l.slice(1, l.indexOf('='))));
      // Entities numbered 1…n, each once, and every reference points at one of them
      expect(ids).toEqual(ids.map((_, i) => i + 1));
      for (const l of lines) for (const m of l.slice(l.indexOf('=')).matchAll(/#(\d+)/g)) expect(Number(m[1])).toBeLessThanOrEqual(ids.length);
      // Every body closes up (no surface-only fallbacks)
      expect(stats.surfaces).toBe(0);
      expect(stats.solids).toBeGreaterThan(10);
      // One instance per physical copy of each part and one per bought strip, plus the group links
      const { parts, sticks } = computeModel(cfg);
      const flatCopies = parts.filter((p) => !p.warp).reduce((n, p) => n + p.instances.length, 0);
      const bent = parts.filter((p) => p.warp).length;
      const strips = sticks.filter((s) => s.pieces.some((r) => r.length >= 2)).length;
      const groups = text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g)!.length - flatCopies - bent - strips;
      expect(groups).toBeGreaterThanOrEqual(3);
      expect(groups).toBeLessThanOrEqual(5);
      // Text stays plain ASCII (names with × etc. are \X2\-encoded)
      expect(/^[\x20-\x7e\n]*$/.test(text)).toBe(true);
      // Every face's outer loop runs counter-clockwise about its outward normal
      const orient = misorientedFaces(text);
      expect(orient.total).toBeGreaterThan(100);
      expect(orient.bad).toEqual([]);
      // Curved outlines are splines; every bent part is smooth (no slab fallbacks), except on the Cessna v2
      // the motor-bay skin (its crown shrinks toward the nose, so it is no extrusion) and the windshield
      // (a ruled sheet wrapped round the crown): those come as slabs
      expect(text).toContain('B_SPLINE_CURVE_WITH_KNOTS');
      const bentCopies = parts.filter((p) => p.warp).reduce((n, p) => n + p.instances.length, 0);
      expect(stats.smooth).toBe(bentCopies - stats.slabs);
      expect(stats.slabParts).toEqual(type === 'cessna172_v2' ? ['crown_skin_nose', 'windshield'] : []);
      // Strips: one face per side, none left as facets
      expect(stats.stripFacets).toBe(0);
    });
});
