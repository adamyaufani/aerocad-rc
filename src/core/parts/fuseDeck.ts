import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getTurtleDeckPlan } from './fuseSheets';
import { offsetPolygonRobust, roundCorners } from './clipper';
import { polyHole } from './polygon';
import { stationFrame } from './frames';
import { resolvePartSpec } from './overrides';
import type { PartHole, StickPart, StructuralPart, Vec2 } from './types';

/**
 * Turtle deck (cfg.turtleDeck) on a built-up box tail, built like a classic kit: the body stays a box,
 * and the chamfered top is its own structure on top of it.
 * - Deck formers: trapezoids standing on the top sheet over the formers, with a tab through the sheet
 *   onto the former below. The base spans the body width, and the flat top spans topWidthPct.
 * - A square balsa stringer each side sits in a notch at each top corner. Its outer top edge is the
 *   chamfer line, so the covering runs straight from the box's top edge over the stringer and flat
 *   across the top.
 * Planning (stations, heights, the top sheet's tab slots) lives in getTurtleDeckPlan.
 */

/** Deck former outline at station x, in the stationFrame (u across, v up from the top sheet's surface). */
export function deckFormerOutline(plan: NonNullable<ReturnType<typeof getTurtleDeckPlan>>, x: number, tab: boolean, sheetT: number): Vec2[] {
  const h = plan.heightAt(x);
  const hw = plan.halfAt(x);
  const th = plan.topHalfAt(x);
  const s = plan.s;
  // The chamfer side runs from the box edge (hw, 0) to the stringer's outer top corner (th, h)
  const sideU = (v: number) => hw + ((th - hw) * v) / h;
  const right: Vec2[] = [
    [hw, 0],
    [sideU(h - s), h - s],
    [th - s, h - s],
    [th - s, h],
  ];
  const tabHalf = plan.tabHalfAt(x);
  const bottom: Vec2[] = tab
    ? [
        [-tabHalf, 0],
        [-tabHalf, -sheetT],
        [tabHalf, -sheetT],
        [tabHalf, 0],
      ]
    : [];
  const left = right.map(([u, v]): Vec2 => [-u, v]).reverse();
  return [...left, ...bottom, ...right];
}

export function buildTurtleDeck(cfg: PlaneConfig, sheetT: number): StructuralPart[] {
  const plan = getTurtleDeckPlan(cfg);
  if (!plan) return [];
  return plan.stations.map((st, i): StructuralPart => {
    const id = `deck_former_${i}`;
    const { material, thicknessMm } = resolvePartSpec(cfg, id, cfg.materials.fuselage, plan.tD);
    const outline = deckFormerOutline(plan, st.x, st.tab, sheetT);
    // Lightening: the body of the trapezoid, clear of the notches, tab and edges
    const body = outline.filter(([, v]) => v >= 0);
    const holes: PartHole[] = [];
    const inner = roundCorners(offsetPolygonRobust(body, -5), 3);
    const ys = inner.map(([, v]) => v);
    if (inner.length >= 3 && Math.max(...ys) - Math.min(...ys) >= 6) holes.push(polyHole(inner, 'LIGHTENING_HOLES'));
    return {
      id,
      label: st.tab ? `Turtle Deck Former ${i + 1}` : `Turtle Deck Former ${i + 1} (depan)`,
      kind: 'former',
      material,
      thicknessMm,
      outline,
      holes,
      instances: [stationFrame(st.x, plan.baseAt(st.x))],
    };
  });
}

/** The two deck stringers, from the front deck former to the fin; they come down onto the sheet as the deck runs out. */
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
