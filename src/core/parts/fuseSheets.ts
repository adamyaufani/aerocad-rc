import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getCessnaStations, getFormerStationsX, getFuseDimsAtX, getFuselagePodLength, getFuselageStartX, isCessnaKit } from '../geometry/fuselageShape';
import { getLandingGear } from './hardpoints';
import { roundCorners } from './clipper';
import { polyHole } from './polygon';
import { getFuseSideThickness } from './fuseSides';
import { NEG, X, Y, Z, frame } from './frames';
import { resolvePartSpec } from './overrides';
import { getMaterial } from '../materials/materials';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Top and bottom sheets of the built-up tail (box fuselage with side walls): balsa from just behind the
 * wing to the tail post, glued over the side walls' edges and the formers, bent along the body's
 * top / bottom line. On the Cessna the top sheet starts where the rear-window slope ends (the slope is
 * glazed with clear plastic) and the bottom sheet runs forward under the whole cabin to the cowl, solid
 * there (it carries the gear and strut loads). Behind the wing each bay between formers is lightened with
 * holes either side of a centre rib, which carries the fin; the fin sits on the top sheet and its tabs
 * pass through it.
 */
/** Default sheet thickness: 2 mm balsa (lighter than the 3 mm side walls; it only closes the box). */
const SHEET_T_MM = 2;

const sheetSpec = (cfg: PlaneConfig, id: string) => resolvePartSpec(cfg, id, cfg.materials.fuselage, SHEET_T_MM);

export function getTailSheetPlan(cfg: PlaneConfig): { x0: number; x0Top: number; x0Bot: number; x1: number } | null {
  if (!getFuseSideThickness(cfg) || !cfg.hasTail || cfg.hasTwinBoom) return null;
  /** Lightening starts here (just behind the wing) */
  const x0 = cfg.wingOffsetX + cfg.rootChord + 3;
  const cs = isCessnaKit(cfg) ? getCessnaStations(cfg) : null;
  const x0Top = cs ? Math.max(x0, cs.rearStepEnd) : x0;
  const x0Bot = cs ? Math.min(x0, cs.cowlEnd) : x0;
  const x1 = getFuselagePodLength(cfg);
  return x1 - x0Top > 30 ? { x0, x0Top, x0Bot, x1 } : null;
}

/** Outer surface of the tail sheet at x (world Y), or null outside it. */
export function getTailSheetTopY(cfg: PlaneConfig, x: number): number | null {
  const sp = getTailSheetPlan(cfg);
  if (!sp || x < sp.x0Top || x > sp.x1) return null;
  const d = getFuseDimsAtX(cfg, x);
  return d.zc + d.h / 2 + sheetSpec(cfg, 'fuse_top').thicknessMm;
}

export function buildTailSheets(cfg: PlaneConfig, finTabs: number[], tabLen: number, finT: number): StructuralPart[] {
  const sp = getTailSheetPlan(cfg);
  if (!sp) return [];
  const sideT = getFuseSideThickness(cfg) ?? 3;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const out: StructuralPart[] = [];
  // A bottom sheet that runs under the cabin is cut in two on the former nearest the wing TE: a solid
  // cabin piece and the lightened tail piece (shorter parts, and the joint lands on a former)
  const segs: { which: 'top' | 'bot'; id: string; label: string; x0: number; x1: number }[] = [
    { which: 'top', id: 'fuse_top', label: 'Tail Top Sheet', x0: sp.x0Top, x1: sp.x1 },
  ];
  const formerXs = getFormerStationsX(cfg);
  const split = sp.x0Bot < sp.x0 - 30 ? formerXs.filter((f) => f > sp.x0Bot + 30 && f < sp.x1 - 30).sort((a, b) => Math.abs(a - sp.x0) - Math.abs(b - sp.x0))[0] : undefined;
  if (split != null) {
    segs.push({ which: 'bot', id: 'fuse_bottom_cabin', label: 'Cabin Bottom Sheet', x0: sp.x0Bot, x1: split });
    segs.push({ which: 'bot', id: 'fuse_bottom', label: 'Tail Bottom Sheet', x0: split, x1: sp.x1 });
  } else segs.push({ which: 'bot', id: 'fuse_bottom', label: 'Tail Bottom Sheet', x0: sp.x0Bot, x1: sp.x1 });
  // Cessna kit: a ply plate closes the nose bottom from the firewall to the cabin sheet. It is the nose
  // gear's hard point (leg hole) and a floor for the steering hardware.
  const xNose = getFuselageStartX(cfg);
  if (isCessnaKit(cfg) && sp.x0Bot - xNose > 30)
    segs.unshift({ which: 'bot', id: 'fuse_bottom_nose', label: 'Nose Bottom Plate (Ply)', x0: xNose, x1: sp.x0Bot });
  const gear = getLandingGear(cfg);
  for (const { which, id, label, x0, x1 } of segs) {
    const xHoles = Math.max(x0, sp.x0);
    const n = Math.max(8, Math.ceil((x1 - x0) / 4));
    const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
    const sgn = which === 'top' ? 1 : -1;
    const isNose = id === 'fuse_bottom_nose';
    const { material, thicknessMm: t } = isNose
      ? resolvePartSpec(cfg, id, cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm)
      : sheetSpec(cfg, id);
    const yAt = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return d.zc + (sgn * d.h) / 2;
    };
    // Developed length along the side-view line
    const ys = xs.map(yAt);
    const us = [0];
    for (let i = 1; i <= n; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(n, Math.max(1, from.findIndex((f) => f >= q)));
      const s = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + s * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const half = xs.map((x) => getFuseDimsAtX(cfg, x).w / 2);
    const outline: Vec2[] = [...us.map((u, i): Vec2 => [u, -half[i]]), ...us.map((u, i): Vec2 => [u, half[i]]).reverse()];
    const holes: PartHole[] =
      which === 'top'
        ? finTabs.map((x) => ({ shape: 'square', cx: uAt(x), cy: 0, w: tabLen + SLOT_CLEARANCE_MM, h: finT + SLOT_CLEARANCE_MM, layer: 'FIN_TAB_SLOT' }))
        : [];
    // Nose gear leg through the nose plate (where the 3D leg meets the body)
    if (isNose && gear && cfg.tricycleGear) {
      const gx = gear.noseX + 6;
      if (gx > x0 + 6 && gx < x1 - 6) holes.push({ shape: 'round', cx: uAt(gx), cy: 0, w: gear.wireDia + 1, h: gear.wireDia + 1, layer: 'NOSE_GEAR' });
    }
    // Lightening holes: per bay between formers, either side of the centre rib, clear of the
    // side-wall glue land, the formers and each other
    const halfAt = (x: number) => getFuseDimsAtX(cfg, x).w / 2;
    const ribHalf = Math.max(5, finT / 2 + 4);
    const land = sideT + 4;
    const minW = 7;
    const cuts = [xHoles, ...formerXs.filter((f) => f > xHoles + 1 && f < x1 - 1), x1];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i] + (i === 0 ? 6 : tF / 2 + 5);
      let b = cuts[i + 1] - (i + 2 === cuts.length ? 6 : tF / 2 + 5);
      while (b > a && halfAt(b) - land - ribHalf < minW) b -= 2;
      if (b - a < 15) continue;
      // Cross ribs keep each hole no longer than ~1.6× its width
      const wMid = halfAt((a + b) / 2) - land - ribHalf;
      const k = Math.max(1, Math.round((b - a) / Math.max(30, wMid * 1.6)));
      const step = (b - a + 5) / k;
      for (let j = 0; j < k; j++) {
        const ha = a + j * step;
        const hb = ha + step - 5;
        const m = 6;
        const top = Array.from({ length: m + 1 }, (_, q): Vec2 => {
          const x = ha + ((hb - ha) * q) / m;
          return [uAt(x), halfAt(x) - land];
        });
        for (const side of [1, -1]) {
          const loop: Vec2[] = [[uAt(ha), ribHalf], ...top, [uAt(hb), ribHalf]];
          const pts = roundCorners(side > 0 ? loop : loop.map(([u, v]): Vec2 => [u, -v]).reverse(), 4);
          if (pts.length >= 3) holes.push(polyHole(pts, 'LIGHTENING_HOLES'));
        }
      }
    }
    const y0 = ys[0];
    out.push({
      id,
      label,
      kind: 'fuse_sheet',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real, bent placement is `warp`.
      instances: [which === 'top' ? frame(X, NEG(Z), Y, new THREE.Vector3(x0, y0, 0)) : frame(X, Z, NEG(Y), new THREE.Vector3(x0, y0, 0))],
      warp: (p) => {
        // u along the line, v across (−z on top, +z below), w outward from the body
        const x = xAt(p.x);
        const e = 0.5;
        const slope = (yAt(x + e) - yAt(x - e)) / (2 * e);
        const len = Math.hypot(1, slope);
        const nx = (-slope / len) * sgn;
        const ny = (1 / len) * sgn;
        const off = t / 2 + p.z;
        return new THREE.Vector3(x + nx * off, yAt(x) + ny * off, sgn * -p.y);
      },
    });
  }
  return out;
}
