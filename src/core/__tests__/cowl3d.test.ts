import { describe, expect, it } from 'vitest';
import { PLANE_PRESETS } from '../../store/presets';
import { buildCowl3D, generateCowl3DSTL } from '../parts/cowl3d';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import type { PlaneConfig } from '../types';

function countNonManifoldEdges(tris: Float32Array): number {
  const edgeCounts = new Map<string, number>();
  const key = (x: number, y: number, z: number) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const pts = [
      key(tris[i], tris[i + 1], tris[i + 2]),
      key(tris[i + 3], tris[i + 4], tris[i + 5]),
      key(tris[i + 6], tris[i + 7], tris[i + 8]),
    ];
    for (let e = 0; e < 3; e++) {
      const a = pts[e];
      const b = pts[(e + 1) % 3];
      const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const c of edgeCounts.values()) if (c !== 2) bad++;
  return bad;
}

function withCowl(base: PlaneConfig, patch: Partial<NonNullable<PlaneConfig['propulsion']['cowl3d']>> = {}): PlaneConfig {
  return {
    ...base,
    propulsion: {
      ...base.propulsion,
      cowl3d: { enabled: true, ...patch },
    },
  };
}

describe('3D-print ready nose cowl & nose cone (cowl3d)', () => {
  it.each(['cessna172_v2', 'cessna172', 'trainer_v2', 'piper_j3'] as const)(
    '%s: builds a 100% watertight 2-manifold open motor cowl',
    (presetId) => {
    const cfg = withCowl(PLANE_PRESETS[presetId].config);
    const built = buildCowl3D(cfg)!;
    expect(built).not.toBeNull();
    expect(built.spec.hasNoseMotor).toBe(true);
    expect(built.localTriangles.length).toBeGreaterThan(1000);
    expect(countNonManifoldEdges(built.localTriangles)).toBe(0);
    expect(built.massG).toBeGreaterThan(5);
    expect(built.massG).toBeLessThan(120);
    built.worldGeometry.dispose();
  });

  it('builds a 100% watertight closed aerodynamic nose cone on twin_wing Cessna', () => {
    const base = PLANE_PRESETS.cessna172_v2.config;
    const cfg: PlaneConfig = {
      ...base,
      propulsion: {
        ...base.propulsion,
        mode: 'twin_wing',
        cowl3d: { enabled: true, filament: 'petg' },
      },
    };
    const built = buildCowl3D(cfg)!;
    expect(built).not.toBeNull();
    expect(built.spec.hasNoseMotor).toBe(false);
    expect(built.spec.spinnerDiaMm).toBe(0);
    expect(countNonManifoldEdges(built.localTriangles)).toBe(0);
    expect(built.massG).toBeGreaterThan(5);
    built.worldGeometry.dispose();
  });

  it('emits upright Z=0 Binary STL and adds cowl mass to Weight & Balance', () => {
    const base = PLANE_PRESETS.cessna172_v2.config;
    const cfg = withCowl(base, { filament: 'petg', wallMm: 1.6 });
    const stl = generateCowl3DSTL(cfg)!;
    expect(stl).not.toBeNull();
    const view = new DataView(stl);
    const triCount = view.getUint32(80, true);
    expect(stl.byteLength).toBe(84 + triCount * 50);

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let t = 0; t < triCount; t++) {
      const off = 84 + t * 50;
      for (let v = 0; v < 3; v++) {
        const z = view.getFloat32(off + 20 + v * 12, true);
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    expect(minZ).toBeCloseTo(0, 2);
    expect(maxZ).toBeGreaterThan(25);

    const wbOff = computeWeightAndBalance(base);
    const wbOn = computeWeightAndBalance(cfg);
    expect(wbOn.items.some((it) => it.id === 'cowl_3d')).toBe(true);
    expect(wbOn.totalMassG).toBeGreaterThan(wbOff.totalMassG + 5);
  });
});
