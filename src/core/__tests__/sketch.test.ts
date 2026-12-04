import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import type { PlaneConfig, SketchSheet } from '../types';
import { buildStructuralParts, partsMass } from '../parts/structuralParts';
import { dimMeasure, partLocalToWorld, projectPart, snapToParts, toView, viewToLocal, type ProjectedPart } from '../sketch';

/** Hand-drawn sketch cutouts map from a 2D view back onto the target part's flat outline. */

const cessnaKit = (): PlaneConfig =>
  applyBuildStyle(JSON.parse(JSON.stringify(PLANE_PRESETS.cessna172.config)), 'builtup');

const SIDE = { right: 'x', up: 'y' } as const;

function sheetWith(cfg: PlaneConfig, item: SketchSheet['items'][number]): PlaneConfig {
  return { ...cfg, sketches: [{ id: 's1', name: 'Uji', view: { ...SIDE }, region: [0, -100, 900, 200], items: [item] }] };
}

/** A point well inside the left side wall, in side-view coordinates. */
function wallPoint(cfg: PlaneConfig): [number, number] {
  const wall = buildStructuralParts(cfg).find((p) => p.id === 'fuse_side')!;
  const xs = wall.outline.map((p) => p[0]);
  const ys = wall.outline.map((p) => p[1]);
  const u = (Math.min(...xs) + Math.max(...xs)) * 0.5;
  // Look for a solid spot (not in an existing hole) along the wall's middle
  const v = (Math.min(...ys) + Math.max(...ys)) * 0.5;
  const [a, b] = toView(partLocalToWorld(wall, 0, u, v), SIDE);
  return [a, b];
}

describe('sketch cutouts', () => {
  it('inverts the bent side wall placement', () => {
    const wall = buildStructuralParts(cessnaKit()).find((p) => p.id === 'fuse_side')!;
    expect(wall.warp).toBeDefined();
    for (const [u, v] of [[120, 10], [400, 30], [700, -5]] as const) {
      const [a, b] = toView(partLocalToWorld(wall, 0, u, v), SIDE);
      const uv = viewToLocal(wall, 0, SIDE, [a, b])!;
      expect(uv[0]).toBeCloseTo(u, 2);
      expect(uv[1]).toBeCloseTo(v, 2);
    }
  });

  it('a rectangle drawn on the side wall becomes an opening and takes weight off', () => {
    const cfg = cessnaKit();
    const before = buildStructuralParts(cfg).find((p) => p.id === 'fuse_side')!;
    const [a, b] = wallPoint(cfg);
    const after = buildStructuralParts(
      sheetWith(cfg, { id: 'i1', name: 'Lubang uji', mode: 'cutout', shape: 'rect', points: [[a - 6, b - 4], [a + 6, b + 4]], targetPartId: 'fuse_side' })
    ).find((p) => p.id === 'fuse_side')!;
    expect(after.holes.some((h) => h.layer === 'SKETCH_CUT')).toBe(true);
    expect(partsMass([after]).massG).toBeLessThan(partsMass([before]).massG);
    // Still one face both copies share
    expect(after.instances.length).toBe(before.instances.length);
  });

  it('a cut over the edge becomes a notch in the outline', () => {
    const cfg = cessnaKit();
    const wall = buildStructuralParts(cfg).find((p) => p.id === 'fuse_side')!;
    const tail = wall.outline.reduce((m, p) => (p[0] > m[0] ? p : m));
    const [a, b] = toView(partLocalToWorld(wall, 0, tail[0], tail[1]), SIDE);
    const after = buildStructuralParts(
      sheetWith(cfg, { id: 'i1', name: 'Potong ekor', mode: 'cutout', shape: 'rect', points: [[a - 20, b - 30], [a + 20, b + 30]], targetPartId: 'fuse_side' })
    ).find((p) => p.id === 'fuse_side')!;
    const maxU = (o: [number, number][]) => Math.max(...o.map((p) => p[0]));
    expect(maxU(after.outline)).toBeLessThan(maxU(wall.outline) - 5);
  });

  it('notes and cuts on edge-on parts change nothing', () => {
    const cfg = cessnaKit();
    const base = buildStructuralParts(cfg);
    const [a, b] = wallPoint(cfg);
    const note = buildStructuralParts(
      sheetWith(cfg, { id: 'n', name: 'Catatan', mode: 'note', shape: 'rect', points: [[a - 6, b - 4], [a + 6, b + 4]], targetPartId: 'fuse_side' })
    );
    expect(partsMass(note).massG).toBeCloseTo(partsMass(base).massG, 6);
    // Formers are seen edge-on from the side: the cut can't map and is skipped
    const former = base.find((p) => p.kind === 'former')!;
    const edgeOn = buildStructuralParts(
      sheetWith(cfg, { id: 'e', name: 'X', mode: 'cutout', shape: 'rect', points: [[a - 6, b - 4], [a + 6, b + 4]], targetPartId: former.id })
    );
    expect(edgeOn.find((p) => p.id === former.id)!.holes.length).toBe(former.holes.length);
  });

  it('projects parts into the view with their names', () => {
    const parts = buildStructuralParts(cessnaKit());
    const proj = parts.flatMap((p) => projectPart(p, SIDE));
    const walls = proj.filter((p) => p.partId === 'fuse_side');
    expect(walls.length).toBe(2);
    expect(walls[0].facing).toBeGreaterThan(0.95);
    for (const p of proj) expect(p.bbox.every(Number.isFinite)).toBe(true);
  });

  it('measures dimensions along the nearest sheet axis', () => {
    const dim = (a: [number, number], b: [number, number]) => dimMeasure({ id: 'd', name: 'd', mode: 'note', shape: 'dim', points: [a, b] });
    expect(dimMeasure({ id: 'd', name: 'd', mode: 'note', shape: 'dim', points: [[0, 0], [30, 4]] })).toEqual({ axis: 'h', value: 30 });
    expect(dim([0, 0], [2, -15])).toEqual({ axis: 'v', value: 15 });
    expect(dim([0, 0], [3, 4])).toEqual({ axis: 'a', value: 5 });
  });

  it('snaps to a part corner before its edge', () => {
    const square: ProjectedPart = {
      partId: 'p',
      instance: 0,
      label: 'P',
      kind: 'former',
      outline: [[0, 0], [10, 0], [10, 2], [10, 4], [10, 10], [0, 10]],
      holes: [],
      depth: 0,
      facing: 1,
      bbox: [0, 0, 10, 10],
    };
    expect(snapToParts([square], [9.5, 0.4], 1)).toMatchObject({ point: [10, 0], anchor: { kind: 'corner' } });
    // A sample point along a straight edge is not a corner: the edge snap projects onto it
    const e = snapToParts([square], [10.5, 3.9], 1)!;
    expect(e.anchor.kind).toBe('edge');
    expect(e.point[0]).toBeCloseTo(10, 6);
    expect(e.point[1]).toBeCloseTo(3.9, 6);
    expect(snapToParts([square], [30, 30], 1)).toBeNull();
  });
});
