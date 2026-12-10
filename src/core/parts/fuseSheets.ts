import * as THREE from 'three';
import { getFrameTailCover } from '../geometry/fuseFrame';
import type { PlaneConfig } from '../types';
import { getCessnaStations, getFormerStationsX, getFuseDimsAtX, getFuselagePodLength, getFirewallX, getTurtleDeckSpan, isCessnaKit } from '../geometry/fuselageShape';
import { getLandingGear } from './hardpoints';
import { offsetPolygonRobust, roundCorners } from './clipper';
import { polyHole } from './polygon';
import { getFuseInnerWidth, getFuseSideThickness } from './fuseSides';
import { NEG, X, Y, Z, frame } from './frames';
import { getTailServoX } from './hardpoints';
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

const sheetSpec = (cfg: PlaneConfig, id: string) =>
  resolvePartSpec(cfg, id, cfg.materials.fuselage, cfg.planeType === 'cessna172_foam' ? getMaterial(cfg.materials.fuselage).thicknessMm : SHEET_T_MM);

/** Rear-window hatch (Cessna kit): frame width, keeper block size and magnet diameter. */
const RW_FRAME_MM = 12;
const RW_KEEPER_D_MM = 12;
const RW_KEEPER_W_MM = 14;
const RW_MAGNET_DIA_MM = 6;

export function getTailSheetPlan(cfg: PlaneConfig): { x0: number; x0Top: number; x0Bot: number; x1: number } | null {
  if (!getFuseSideThickness(cfg) || cfg.fuseShape === 'chamfered' || !cfg.hasTail || cfg.hasTwinBoom) return null;
  /** Lightening starts here (just behind the wing) */
  const x0 = cfg.wingOffsetX + cfg.rootChord + 3;
  const cs = isCessnaKit(cfg) ? getCessnaStations(cfg) : null;
  // Turtle deck: the top stays open under it (formers + stringers + covering); the top sheet starts
  // against the last former before the deck runs out and carries the fin
  const deck = getTurtleDeckSpan(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const deckEnd = deck ? Math.max(...getFormerStationsX(cfg).filter((f) => f <= deck.x1)) + tF / 2 + 0.2 : -Infinity;
  const x0Top = Math.max(cs ? Math.max(x0, cfg.planeType === 'piper_j3' ? cs.cabinEnd : cs.rearStepEnd) : x0, deckEnd);
  const x0Bot = cs ? Math.min(x0, cs.cowlEnd) : x0;
  const x1 = getFuselagePodLength(cfg);
  return x1 - x0Top > 30 ? { x0, x0Top, x0Bot, x1 } : null;
}

/** Outer surface of the tail sheet at x (world Y), or null outside it. */
export function getTailSheetTopY(cfg: PlaneConfig, x: number): number | null {
  const sp = getTailSheetPlan(cfg);
  if (!sp) {
    // Frame body: the fin stands on the ply tail cover
    const cov = getFrameTailCover(cfg);
    if (!cov || x < cov.x0 || x > cov.x1) return null;
    const d = getFuseDimsAtX(cfg, x);
    return d.zc + d.h / 2 + cov.t;
  }
  if (x < sp.x0Top || x > sp.x1) return null;
  const d = getFuseDimsAtX(cfg, x);
  return d.zc + d.h / 2 + sheetSpec(cfg, 'fuse_top').thicknessMm;
}

/**
 * Turtle deck (cfg.turtleDeck): from just behind the wing to the fin's root LE (span and height:
 * getTurtleDeckSpan). The box under it is lowered by the deck height, so the deck's top follows the
 * body's outer line. Its flat top is topWidthPct of the body width. There is no top sheet under it: the
 * formers there carry the deck's trapezoid on top (stringer notches at its corners), and the stringers
 * come down onto the top sheet where the deck runs out. Formers whose deck is too low for the notches
 * stay plain.
 */
export function getTurtleDeckPlan(cfg: PlaneConfig) {
  const span = getTurtleDeckSpan(cfg);
  const td = cfg.turtleDeck;
  if (!span || !td || !getFuseSideThickness(cfg)) return null;
  const { x0, x1, heightAt } = span;
  const s = td.stringerMm;
  const tD = getMaterial(cfg.materials.fuselage).thicknessMm;
  const halfAt = (x: number) => getFuseDimsAtX(cfg, x).w / 2;
  /** Half width of the flat top, out to the stringers' outer faces */
  const topHalfAt = (x: number) => (halfAt(x) * td.topWidthPct) / 100;
  const baseAt = (x: number) => getTailSheetTopY(cfg, x) ?? getFuseDimsAtX(cfg, x).zc + getFuseDimsAtX(cfg, x).h / 2;
  const fits = (x: number) => heightAt(x) >= s + 4 && topHalfAt(x) > s + 4;
  const stations = getFormerStationsX(cfg).filter((f) => f > x0 && f < x1 && fits(f));
  return { x0, x1, s, tD, stations, heightAt, halfAt, topHalfAt, baseAt };
}

/**
 * Cessna kit: the rear-window slope (from the cabin's back former to the one at the foot of the slope) is
 * a removable hatch, a ply frame the clear plastic glues onto. It lies on the side walls' sloping top
 * edges and four disc magnets hold it to keeper blocks in the corners (glued to the walls and the two
 * formers). The tail servos sit in this bay, so the hatch is their access.
 */
export function getRearWindowHatchPlan(cfg: PlaneConfig) {
  const sp = getTailSheetPlan(cfg);
  if (!sp || !isCessnaKit(cfg) || cfg.planeType === 'piper_j3') return null;
  const cs = getCessnaStations(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const x0 = cs.cabinEnd + tF / 2 + 0.5;
  const x1 = cs.rearStepEnd - 0.5;
  if (x1 - x0 < 50) return null;
  const keepers = [x0, cs.rearStepEnd - tF / 2 - RW_KEEPER_D_MM].map((kx) => ({
    x0: kx,
    magnetV: getFuseInnerWidth(cfg, kx + RW_KEEPER_D_MM / 2) / 2 - 0.25 - RW_KEEPER_W_MM / 2,
  }));
  return { x0, x1, keepers, servoX: getTailServoX(cfg) };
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
  const rw = getRearWindowHatchPlan(cfg);
  if (rw) segs.unshift({ which: 'top', id: 'rear_window_hatch', label: 'Rear Window Hatch: Frame Mika (4 magnet Ø6)', x0: rw.x0, x1: rw.x1 });
  const xNose = getFirewallX(cfg);
  if (isCessnaKit(cfg) && sp.x0Bot - xNose > 30)
    segs.unshift({ which: 'bot', id: 'fuse_bottom_nose', label: 'Nose Bottom Plate (Ply)', x0: xNose, x1: sp.x0Bot });
  const gear = getLandingGear(cfg);
  for (const { which, id, label, x0, x1 } of segs) {
    const xHoles = Math.max(x0, sp.x0);
    const n = Math.max(8, Math.ceil((x1 - x0) / 4));
    const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
    const sgn = which === 'top' ? 1 : -1;
    const isNose = id === 'fuse_bottom_nose';
    const isHatch = id === 'rear_window_hatch';
    const { material, thicknessMm: t } = isNose
      ? resolvePartSpec(cfg, id, cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm)
      : isHatch
        ? resolvePartSpec(cfg, id, 'plywood_1_5mm', getMaterial('plywood_1_5mm').thicknessMm)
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
      which === 'top' && !isHatch
        ? finTabs.map((x) => ({ shape: 'square', cx: uAt(x), cy: 0, w: tabLen + SLOT_CLEARANCE_MM, h: finT + SLOT_CLEARANCE_MM, layer: 'FIN_TAB_SLOT' }))
        : [];
    // Nose gear leg through the nose plate (where the 3D leg meets the body)
    if (isNose && gear && cfg.tricycleGear) {
      const gx = gear.noseX + 6;
      if (gx > x0 + 6 && gx < x1 - 6) holes.push({ shape: 'round', cx: uAt(gx), cy: 0, w: gear.wireDia + 1, h: gear.wireDia + 1, layer: 'NOSE_GEAR' });
    }
    // Rear-window hatch: one big window in a frame, magnets in the corners over the keeper blocks
    if (isHatch && rw) {
      const win = roundCorners(offsetPolygonRobust(outline, -RW_FRAME_MM), 6);
      if (win.length >= 3) holes.push(polyHole(win, 'WINDOW'));
      const md = RW_MAGNET_DIA_MM + 0.2;
      for (const k of rw.keepers)
        for (const v of [-k.magnetV, k.magnetV]) holes.push({ shape: 'round', cx: uAt(k.x0 + RW_KEEPER_D_MM / 2), cy: v, w: md, h: md, layer: 'MAGNET' });
    }
    // Lightening holes: per bay between formers, either side of the centre rib, clear of the
    // side-wall glue land, the formers and each other
    // Cessna 172 v2 (lighter): one opening per side per bay (no cross ribs), a narrower glue land, and a
    // narrow centre rib under the body where no fin tabs land
    const light =
      cfg.planeType === 'cessna172_v2' ||
      cfg.planeType === 'cessna172_chamfer_deck' ||
      cfg.planeType === 'cessna172_chamfer' ||
      cfg.planeType === 'piper_j3';
    const halfAt = (x: number) => getFuseDimsAtX(cfg, x).w / 2;
    const ribHalf = light && which === 'bot' ? 3 : Math.max(5, finT / 2 + 4);
    const land = sideT + (light ? 3 : 4);
    const minW = 7;
    const cuts = isHatch || cfg.planeType === 'cessna172_foam' ? [] : [xHoles, ...formerXs.filter((f) => f > xHoles + 1 && f < x1 - 1), x1];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i] + (i === 0 ? 6 : tF / 2 + 5);
      let b = cuts[i + 1] - (i + 2 === cuts.length ? 6 : tF / 2 + 5);
      while (b > a && halfAt(b) - land - ribHalf < minW) b -= 2;
      if (b - a < 15) continue;
      // Cross ribs keep each hole no longer than ~1.6× its width
      const wMid = halfAt((a + b) / 2) - land - ribHalf;
      const k = light ? 1 : Math.max(1, Math.round((b - a) / Math.max(30, wMid * 1.6)));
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
  if (rw) {
    // Keeper blocks under the hatch corners, parallel to the slope
    const tk = getMaterial(cfg.materials.batteryTray).thicknessMm;
    const yTop = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return d.zc + d.h / 2;
    };
    const instances = rw.keepers.flatMap((k) => {
      const xa = k.x0;
      const xb = k.x0 + RW_KEEPER_D_MM;
      const U = new THREE.Vector3(xb - xa, yTop(xb) - yTop(xa), 0).normalize();
      const V = new THREE.Vector3(0, 0, -1);
      const W = new THREE.Vector3().crossVectors(U, V); // outward (up and aft)
      return [-1, 1].map((s) => {
        const p = new THREE.Vector3(xa, yTop(xa), s * k.magnetV).addScaledVector(W, -tk / 2);
        return new THREE.Matrix4().makeBasis(U, V, W).setPosition(p);
      });
    });
    out.push({
      id: 'rear_window_keeper',
      label: 'Rear Window Hatch: Blok Magnet ×4 (lem ke wall + former)',
      kind: 'hardpoint',
      material: cfg.materials.batteryTray,
      thicknessMm: tk,
      outline: [
        [0, -RW_KEEPER_W_MM / 2],
        [RW_KEEPER_D_MM, -RW_KEEPER_W_MM / 2],
        [RW_KEEPER_D_MM, RW_KEEPER_W_MM / 2],
        [0, RW_KEEPER_W_MM / 2],
      ],
      holes: [{ shape: 'round', cx: RW_KEEPER_D_MM / 2, cy: 0, w: RW_MAGNET_DIA_MM + 0.2, h: RW_MAGNET_DIA_MM + 0.2, layer: 'MAGNET' }],
      instances,
    });
  }
  return out;
}
