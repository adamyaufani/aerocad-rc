import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingRibU, getWingRootU, getWingStation3D } from '../geometry/stations';
import { getLongeronCentres, getLongeronSize, getWingStock } from './builtupStock';
import { getFuseInnerWidth } from './fuseSides';
import { ribMatrix, stationFrame } from './frames';
import { vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartBuildOptions, type StickPart, type Vec2 } from './types';

// ---------------------------------------------------------------------------
// STOCK STRIPS (built-up style): LE / TE stock and fuselage longerons.
// Bought as strip, cut to length — they appear in the template's cut list, not as laser parts.
// ---------------------------------------------------------------------------

function ringCentroid(r: THREE.Vector3[]): THREE.Vector3 {
  return r.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / r.length);
}

export function stickPieceLength(rings: THREE.Vector3[][]): number {
  let L = 0;
  for (let i = 1; i < rings.length; i++) L += ringCentroid(rings[i]).distanceTo(ringCentroid(rings[i - 1]));
  return L;
}

export function buildStickParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StickPart[] {
  const sticks: StickPart[] = [];
  const stress = opts.stress ?? null;
  const applyFlex = opts.applyFlex ?? false;
  const stock = getWingStock(cfg);

  if (stock) {
    const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
    const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
    const throughFuse = getWingRootU(cfg) > 0;
    const us = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
    if (!throughFuse) us[0] = 0;
    const upper = foil.upper;
    const lower = foil.lower;
    const vAtFoil = (line: [number, number][], fx: number) => vAt(line as Vec2[], fx);
    const le = stock.leMm;
    const teW = stock.teWidthMm;

    const leRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      const vc = getAirfoilMidAndHeightAt(foil, Math.min(0.2, le / 2 / st.chord)).midZ * st.chord;
      return ([[0, vc - le / 2], [le, vc - le / 2], [le, vc + le / 2], [0, vc + le / 2]] as Vec2[]).map(([u, v]) =>
        new THREE.Vector3(u, v, 0).applyMatrix4(m)
      );
    };
    const teRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      const w = Math.min(teW, st.chord * 0.3);
      const fx = 1 - w / st.chord;
      const vU = vAtFoil(upper, fx) * st.chord;
      const vL = vAtFoil(lower, fx) * st.chord;
      const vT = ((upper[upper.length - 1][1] + lower[lower.length - 1][1]) / 2) * st.chord;
      return ([[st.chord - w, vL], [st.chord, vT], [st.chord - w, vU]] as Vec2[]).map(([u, v]) =>
        new THREE.Vector3(u, v, 0).applyMatrix4(m)
      );
    };
    const half = (side: -1 | 1, ring: (st: ReturnType<typeof getWingStation3D>) => THREE.Vector3[]) =>
      us.map((u) => ring(getWingStation3D(cfg, u, side, stress, applyFlex)));
    const rootH = getAirfoilMidAndHeightAt(foil, 1 - teW / cfg.rootChord).thickness * cfg.rootChord;

    sticks.push({
      id: 'le_stock',
      label: 'Leading Edge',
      kind: 'le',
      material: 'balsa_strip',
      sectionLabel: `${le}×${le}`,
      sectionArea: le * le,
      pieces: [half(-1, leRing), half(1, leRing)],
    });
    sticks.push({
      id: 'te_stock',
      label: 'Trailing Edge (segitiga)',
      kind: 'te',
      material: 'balsa_strip',
      sectionLabel: `▲ ${teW}×${Math.max(3, Math.round(rootH))}`,
      sectionArea: 0.5 * teW * Math.max(3, rootH),
      pieces: [half(-1, teRing), half(1, teRing)],
    });
  }

  const s = getLongeronSize(cfg);
  if (s) {
    const podLen = getFuselagePodLength(cfg);
    const n = Math.max(2, cfg.formerCount);
    const stations = Array.from({ length: n }, (_, i) => Math.min(Math.max((i / (n - 1)) * podLen, 0.5), podLen - 0.5));
    const pieces: THREE.Vector3[][][] = [[], [], [], []];
    for (const x of stations) {
      const dims = getFuseDimsAtX(cfg, x);
      const fw = getFuseInnerWidth(cfg, x);
      const outline = getFormerPoly2D(fw, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
      const m = stationFrame(x, dims.zc);
      getLongeronCentres(outline, fw, dims.h, cfg.fuseShape, s).forEach(([cu, cv], k) => {
        pieces[k].push(
          ([[cu - s / 2, cv - s / 2], [cu + s / 2, cv - s / 2], [cu + s / 2, cv + s / 2], [cu - s / 2, cv + s / 2]] as Vec2[]).map(
            ([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m)
          )
        );
      });
    }
    sticks.push({
      id: 'longeron',
      label: 'Longeron Fuselage',
      kind: 'longeron',
      material: 'balsa_strip',
      sectionLabel: `${s}×${s}`,
      sectionArea: s * s,
      pieces,
    });
  }
  return sticks;
}

/** Mass (g) and mass-weighted world X of stick parts. */
export function sticksMass(sticks: StickPart[]): { massG: number; xMm: number } {
  let m = 0;
  let mx = 0;
  for (const st of sticks) {
    const rho = getMaterial(st.material).densityKgM3 * 1e-6;
    for (const rings of st.pieces) {
      for (let i = 1; i < rings.length; i++) {
        const a = ringCentroid(rings[i - 1]);
        const b = ringCentroid(rings[i]);
        const seg = a.distanceTo(b) * st.sectionArea * rho;
        m += seg;
        mx += seg * (a.x + b.x) / 2;
      }
    }
  }
  return { massG: m, xMm: m > 0 ? mx / m : 0 };
}

/** Lofted 3D geometry for stick parts (flat-shaded prisms with end caps). */
export function buildSticksGeometry(sticks: StickPart[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (const st of sticks) {
    for (const rings of st.pieces) {
      if (rings.length < 2) continue;
      const K = rings[0].length;
      for (let i = 0; i < rings.length - 1; i++) {
        for (let k = 0; k < K; k++) {
          const kn = (k + 1) % K;
          tri(rings[i][k], rings[i][kn], rings[i + 1][kn]);
          tri(rings[i][k], rings[i + 1][kn], rings[i + 1][k]);
        }
      }
      for (const r of [rings[0], rings[rings.length - 1]]) for (let k = 1; k < K - 1; k++) tri(r[0], r[k], r[k + 1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
