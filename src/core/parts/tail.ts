import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import {
  FIN_DORSAL_T,
  FIN_TOP_ROUND_T,
  STAB_TIP_ROUND_U,
  finStation,
  getTailFrame,
  getTailHinges,
  spanStations,
  stabStation,
} from '../geometry/tailPlanform';
import { NEG, X, Y, Z, frame } from './frames';
import { cleanLoop, polyHole } from './polygon';
import { subtractPolygon } from './clipper';
import type { PartHole, StructuralPart, Vec2 } from './types';

// ---------------------------------------------------------------------------
// BUILT-UP TAIL: flat laser-cut balsa lattice (frame + ribs), stab/elevator and fin/rudder
// ---------------------------------------------------------------------------

/**
 * Lattice openings for a flat surface described along a station axis s (span for the stab,
 * height for the fin). front(s)/back(s) are the frame edges (local u), ribs sit at ribS.
 * Openings are inset by the frame width and dropped where they would be too small to cut.
 */
function latticeOpenings(
  sMin: number,
  sMax: number,
  front: (s: number) => number,
  back: (s: number) => number,
  ribS: number[],
  fw: number,
  toUV: (u: number, s: number) => Vec2
): PartHole[] {
  const holes: PartHole[] = [];
  const cuts = [sMin, ...ribS.filter((r) => r > sMin + fw && r < sMax - fw), sMax];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i] + (i === 0 ? fw : fw / 2);
    const b = cuts[i + 1] - (i === cuts.length - 2 ? fw : fw / 2);
    if (b - a < 8) continue;
    const ss = Array.from({ length: 7 }, (_, k) => a + ((b - a) * k) / 6).filter((x) => back(x) - fw - (front(x) + fw) > 6);
    if (ss.length < 2) continue;
    const pts: Vec2[] = [
      ...ss.map((x) => toUV(front(x) + fw, x)),
      ...ss
        .slice()
        .reverse()
        .map((x) => toUV(back(x) - fw, x)),
    ];
    holes.push(polyHole(pts, 'LATTICE'));
  }
  return holes;
}

export function buildLatticeTail(cfg: PlaneConfig): StructuralPart[] {
  const out: StructuralPart[] = [];
  const tf = getTailFrame(cfg);
  const material = cfg.materials.tail;
  const t = getMaterial(material).thicknessMm;
  const hg = getTailHinges(cfg);
  const hingeGap = hg.gap;

  if (tf.hasStab) {
    // Local u = x − hX (aft), v = z (span). Hinge line straight at 70% root chord.
    const fw = Math.min(8, Math.max(5, tf.c0 * 0.06));
    const xh = hg.xElev - tf.hX;
    const us = spanStations(10, STAB_TIP_ROUND_U, 10);
    const zs = [...us.slice(1).reverse().map((u) => -u), ...us].map((u) => u * tf.hHalf);
    const st = (z: number) => stabStation(tf, Math.min(1, Math.abs(z) / Math.max(tf.hHalf, 1)));
    const le = (z: number) => st(z).xLE - tf.hX;
    const te = (z: number) => st(z).xLE + st(z).chord - tf.hX;
    const stabBack = (z: number) => Math.max(le(z) + 1, Math.min(te(z), xh));
    const ribZ: number[] = [];
    const n = Math.max(2, Math.round(tf.hHalf / 55));
    for (let k = -n; k <= n; k++) ribZ.push((k / n) * tf.hHalf * STAB_TIP_ROUND_U);
    const stabOutline: Vec2[] = [...zs.map((z) => [le(z), z] as Vec2), ...zs.slice().reverse().map((z) => [stabBack(z), z] as Vec2)];
    const stabFrame = frame(X, Z, NEG(Y), new THREE.Vector3(tf.hX, tf.hY, 0));
    out.push({
      id: 'tail_stab',
      label: 'Stabilo (H-Stab)',
      kind: 'tail_stab',
      material,
      thicknessMm: t,
      outline: cleanLoop(stabOutline),
      holes: latticeOpenings(-tf.hHalf, tf.hHalf, le, stabBack, ribZ, fw, (u, z) => [u, z]),
      instances: [stabFrame],
    });
    // Elevator: from the hinge (plus gap) to the TE, where it is deep enough to exist
    const ze = zs.filter((z) => te(z) - (xh + hingeGap) > 6);
    if (ze.length > 2) {
      const front: (z: number) => number = () => xh + hingeGap;
      let elevOutline: Vec2[] = [...ze.map((z) => [front(z), z] as Vec2), ...ze.slice().reverse().map((z) => [te(z), z] as Vec2)];
      const nh = hg.notchHalf;
      const z0 = ze[0];
      const z1 = ze[ze.length - 1];
      let holes: PartHole[];
      if (nh > 0) {
        // Centre notch for the rudder behind the joining strip
        const u0 = xh + hingeGap + hg.bridge;
        const cut = subtractPolygon(cleanLoop(elevOutline), [
          [u0, -nh],
          [u0, nh],
          [u0 + 1e3, nh],
          [u0 + 1e3, -nh],
        ]);
        if (cut.outline.length >= 3) elevOutline = cut.outline;
        const efw = Math.max(4, fw * 0.8);
        holes = [
          ...latticeOpenings(z0, -nh, front, te, ribZ, efw, (u, z) => [u, z]),
          ...latticeOpenings(nh, z1, front, te, ribZ, efw, (u, z) => [u, z]),
        ];
      } else holes = latticeOpenings(z0, z1, front, te, ribZ, Math.max(4, fw * 0.8), (u, z) => [u, z]);
      out.push({
        id: 'tail_elevator',
        label: 'Elevator',
        kind: 'tail_elevator',
        material,
        thicknessMm: t,
        outline: cleanLoop(elevOutline),
        holes,
        instances: [stabFrame],
      });
    }
  }

  if (tf.hasFin) {
    // Local u = x − L (≤ 0), v = y − hZ (up). Rudder hinge at 35% of the base root chord.
    const fw = Math.min(8, Math.max(5, cfg.vStabRoot * 0.05));
    const H = cfg.vStabHeight;
    const xr = hg.xRud - tf.L;
    const ts = [0, 0.05, 0.1, 0.15, 0.2, 0.25, ...spanStations(10, FIN_TOP_ROUND_T, 10).filter((x) => x >= FIN_DORSAL_T)];
    const le = (y: number) => finStation(cfg, tf, Math.min(1, Math.max(0, y / H))).xLE - tf.L;
    const finBack = (y: number) => Math.max(le(y) + 1, xr);
    const ys = ts.map((x) => x * H).filter((y) => le(y) < xr - 2);
    const yTopFin = ys[ys.length - 1];
    const ribY: number[] = [];
    const n = Math.max(1, Math.round(H / 45));
    for (let k = 1; k <= n; k++) ribY.push((k / (n + 1)) * yTopFin);
    const finOutline: Vec2[] = [...ys.map((y) => [le(y), y] as Vec2), [xr, yTopFin], [xr, 0]];
    const rudFront = (y: number) => Math.max(xr + hingeGap, le(y));
    // Lower edge raised over the elevator's joining strip (single-fin tail)
    const yr = [...new Set([hg.rudBottom, ...ts.map((x) => x * H)])]
      .filter((y) => y >= hg.rudBottom && -rudFront(y) > 4)
      .sort((a, b) => a - b);
    const rudOutline: Vec2[] = [...yr.map((y) => [rudFront(y), y] as Vec2), ...yr.slice().reverse().map((y) => [0, y] as Vec2)];
    tf.finZ.forEach((zOff, fi) => {
      const fFrame = frame(X, Y, Z, new THREE.Vector3(tf.L, tf.hZ, zOff));
      const suffix = tf.finZ.length > 1 ? (fi === 0 ? ' L' : ' R') : '';
      out.push({
        id: `tail_fin_${fi}`,
        label: `Sirip (Fin)${suffix}`,
        kind: 'tail_fin',
        material,
        thicknessMm: t,
        outline: cleanLoop(finOutline),
        holes: latticeOpenings(0, yTopFin, le, finBack, ribY, fw, (u, y) => [u, y]),
        instances: [fFrame],
      });
      if (yr.length > 2)
        out.push({
          id: `tail_rudder_${fi}`,
          label: `Rudder${suffix}`,
          kind: 'tail_rudder',
          material,
          thicknessMm: t,
          outline: cleanLoop(rudOutline),
          holes: latticeOpenings(yr[0], yr[yr.length - 1], rudFront, () => 0, ribY, Math.max(4, fw * 0.8), (u, y) => [u, y]),
          instances: [fFrame],
        });
    });
  }
  return out;
}
