import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getTurtleDeckPlan } from './fuseSheets';
import type { StickPart, Vec2 } from './types';

/**
 * Turtle deck (cfg.turtleDeck) on a built-up box tail, built like a classic kit: the body stays a box,
 * and the chamfered top is its own structure on top of it.
 * - The formers under the deck carry its trapezoid on top (see deckFormerCap, used by buildFuselage).
 *   The base spans the body width, over the side walls' top edges, and the flat top spans topWidthPct.
 *   The top of the box stays open there (no top sheet): roomy, and no wood wasted.
 * - A square balsa stringer each side sits in a notch at each top corner. Its outer top edge is the
 *   chamfer line, so the covering runs straight from the side wall's top edge over the stringer and flat
 *   across the top.
 * Planning (stations, heights) lives in getTurtleDeckPlan.
 */

/**
 * The deck's trapezoid on a former at station x, in the former's frame with v = 0 at the box top. It
 * reaches 1 mm down into the former (between the side walls, inner width fw) so the two union cleanly.
 */
export function deckFormerCap(plan: NonNullable<ReturnType<typeof getTurtleDeckPlan>>, x: number, fw: number): Vec2[] {
  const h = plan.heightAt(x);
  const hw = plan.halfAt(x);
  const th = plan.topHalfAt(x);
  const s = plan.s;
  // The chamfer side runs from the box edge (hw, 0) to the stringer's outer top corner (th, h)
  const sideU = (v: number) => hw + ((th - hw) * v) / h;
  const right: Vec2[] = [
    [fw / 2, -1],
    [fw / 2, 0],
    [hw, 0],
    [sideU(h - s), h - s],
    [th - s, h - s],
    [th - s, h],
  ];
  const left = right.map(([u, v]): Vec2 => [-u, v]).reverse();
  return [...left, ...right];
}

/** The two deck stringers, from the deck's front former to the fin; past the last deck former they come down onto the top sheet. */
export function buildTurtleDeckStringers(cfg: PlaneConfig): StickPart | null {
  const plan = getTurtleDeckPlan(cfg);
  if (!plan) return null;
  const s = plan.s;
  const n = Math.max(8, Math.ceil((plan.x1 - plan.x0) / 10));
  const pieces: THREE.Vector3[][][] = [1, -1].map((side) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const x = plan.x0 + ((plan.x1 - plan.x0) * i) / n;
      const zc = side * (plan.topHalfAt(x) - s / 2);
      const yc = plan.baseAt(x) + Math.max(plan.heightAt(x), s) - s / 2;
      return [
        [-s / 2, -s / 2],
        [s / 2, -s / 2],
        [s / 2, s / 2],
        [-s / 2, s / 2],
      ].map(([dz, dy]) => new THREE.Vector3(x, yc + dy, zc + dz));
    })
  );
  return {
    id: 'deck_stringer',
    label: 'Stringer Turtle Deck',
    kind: 'stringer',
    material: 'balsa_strip',
    sectionLabel: `${s}×${s}`,
    sectionArea: s * s,
    pieces,
  };
}
