import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { computeBatteryMetrics } from '../aero/battery';
import { getCessnaDeckY, getCessnaStations, getFormerStationsX, getFuseDimsAtX, getFuselageStartX, getSideWallTopY, isCessnaKit } from '../geometry/fuselageShape';
import { getMaterial } from '../materials/materials';
import { getFuseInnerWidth, getFuseSideThickness, type FormerSlot } from './fuseSides';
import { getSteeringServoPlan } from './hardpoints';
import { offsetPolygonRobust, roundCorners, unionPolygons } from './clipper';
import { polyHole } from './polygon';
import { resolvePartSpec } from './overrides';
import { NEG, X, Y, Z, frame } from './frames';
import { type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Battery hatch of the Cessna kit: the cowl deck between the firewall (F1) and the windshield former
 * (F2) is a removable lid. It lies on the low side walls' top edges and four disc magnets hold it, one
 * in each corner, to small ply keeper blocks glued into the corners of the walls with F1 / F2 (the
 * firewall's centre stays free for its cooling vent). Small crown ribs on the lid carry the balsa planking, so the closed nose keeps its
 * rounded cowl. The pack goes in through the hatch onto a ply shelf and slides back through the big
 * holes in F2/F3 to its CG position (the CG needs it under the cabin, not in the nose).
 */
const LID_FRAME_MM = 12;
const KEEPER_D_MM = 12;
const KEEPER_W_MM = 14;
const MAGNET_DIA_MM = 6;
const RIB_T_DEFAULT = 3;

const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

export function getBatteryHatchPlan(cfg: PlaneConfig) {
  if (!isCessnaKit(cfg)) return null;
  const ts = getFuseSideThickness(cfg);
  if (!ts) return null;
  const fx = getFormerStationsX(cfg);
  if (fx.length < 3) return null;
  const tFw = resolvePartSpec(cfg, 'former_0', cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm).thicknessMm;
  const tF2 = resolvePartSpec(cfg, 'former_1', cfg.materials.fuselage, getMaterial(cfg.materials.fuselage).thicknessMm).thicknessMm;
  const xFw = Math.max(fx[0], getFuselageStartX(cfg) + tFw / 2);
  const xF2 = fx[1];
  const xa = xFw + tFw / 2 + 0.5;
  const xb = xF2 - tF2 / 2 - 0.5;
  const deckY = getCessnaDeckY(cfg);
  // Only where the low wall runs the whole way (its top edge is the lid's seat)
  if (xb - xa < 60 || getSideWallTopY(cfg, xb) > deckY + 0.1) return null;
  const lid = resolvePartSpec(cfg, 'battery_hatch', 'plywood_1_5mm', getMaterial('plywood_1_5mm').thicknessMm);
  const keeper = resolvePartSpec(cfg, 'battery_hatch_keeper', cfg.materials.batteryTray, getMaterial(cfg.materials.batteryTray).thicknessMm);
  const rib = resolvePartSpec(cfg, 'battery_hatch_rib', cfg.materials.fuselage, RIB_T_DEFAULT);
  // Keeper blocks in the four corners (inside the walls), a magnet in the middle of each
  const keepers = [xa, xb - KEEPER_D_MM].map((x0) => ({ x0, magnetV: getFuseInnerWidth(cfg, x0 + KEEPER_D_MM / 2) / 2 - 0.25 - KEEPER_W_MM / 2 }));
  return { xFw, tFw, xF2, xa, xb, deckY, ts, lid, keeper, rib, keepers, len: xb - xa };
}

/** Gap (mm) between a cabin former's face and the battery door's edge: room for the door's magnet block. */
export const DOOR_EDGE_MM = 9;

/**
 * Cessna 172 v2: the battery door in the right side wall spans the cabin bay (x range, world), so the
 * pack can slide back on its shelf into the opening and come out sideways. Null for other kits.
 */
export function getBatteryDoorSpanX(cfg: PlaneConfig): { x0: number; x1: number } | null {
  if (cfg.planeType !== 'cessna172_v2' || !isCessnaKit(cfg) || !getFuseSideThickness(cfg)) return null;
  const cs = getCessnaStations(cfg);
  const fx = getFormerStationsX(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  for (let i = 0; i + 1 < fx.length; i++) {
    const mid = (fx[i] + fx[i + 1]) / 2;
    if (mid > cs.wingStart && mid < cs.cabinEnd) {
      const x0 = fx[i] + tF / 2 + DOOR_EDGE_MM;
      const x1 = fx[i + 1] - tF / 2 - DOOR_EDGE_MM;
      return x1 - x0 > 60 ? { x0, x1 } : null;
    }
  }
  return null;
}

/**
 * Battery shelf under the hatch: ply plate from the hatch opening to behind the pack's CG position,
 * above the steering servo (the ESC lies under it on the floor, beside the servo), passing through the frame
 * holes of the formers it crosses and keyed into both side walls with tabs in every bay.
 */
export function getBatteryShelfPlan(cfg: PlaneConfig) {
  const hp = getBatteryHatchPlan(cfg);
  if (!hp) return null;
  const bat = computeBatteryMetrics(cfg.battery);
  const { thicknessMm: t, material } = resolvePartSpec(cfg, 'battery_tray', cfg.materials.batteryTray, getMaterial(cfg.materials.batteryTray).thicknessMm);
  // From the middle of the hatch opening (the pack goes in tail first) to behind its CG position
  const x0 = Math.max(hp.xa + 6, hp.xb - bat.lengthMm * 0.6);
  let x1 = Math.max(cfg.battery.posX + bat.lengthMm / 2 + 8, hp.xb + 20);
  // With a side door the pack slides back until it is clear of the cabin former, then lifts out: the
  // shelf carries it there
  const door = getBatteryDoorSpanX(cfg);
  if (door) x1 = Math.max(x1, Math.min(door.x1 - 2, door.x0 + 3 + bat.lengthMm + 8));
  const d0 = getFuseDimsAtX(cfg, hp.xb);
  const floor = d0.zc - d0.h / 2;
  const steer = getSteeringServoPlan(cfg);
  // Over the steering servo and its arm, else high enough for the ESC underneath
  const bottom = Math.max(floor + 28, steer ? steer.armY + 6 : -Infinity);
  const yTop = bottom + t;
  const W = Math.min(bat.widthMm + 16, getFuseInnerWidth(cfg, hp.xF2) - 2 * 10 - 8);
  // One pair of tabs per bay, clear of the formers
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const cuts = [x0, ...getFormerStationsX(cfg).filter((f) => f > x0 + 1 && f < x1 - 1), x1];
  const tabLen = 12;
  const tabX: number[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i] + (i === 0 ? 0 : tF / 2 + 4) + tabLen / 2;
    const b = cuts[i + 1] - (i + 2 === cuts.length ? 0 : tF / 2 + 4) - tabLen / 2;
    if (b - a < 0) continue;
    if (b - a > 70) tabX.push(a + (b - a) * 0.2, a + (b - a) * 0.8);
    else tabX.push((a + b) / 2);
  }
  return { x0, x1, L: x1 - x0, yTop, yMid: yTop - t / 2, t, material, W, tabLen, tabX, ts: hp.ts };
}

/** Battery pack centre height (world Y): on the shelf in the Cessna kit, else from posZ. */
export function getBatteryCentreY(cfg: PlaneConfig): number {
  const sh = getBatteryShelfPlan(cfg);
  if (sh) return sh.yTop + computeBatteryMetrics(cfg.battery).heightMm / 2;
  return getFuseDimsAtX(cfg, cfg.battery.posX).zc + cfg.battery.posZ;
}

export function batteryShelfSlots(cfg: PlaneConfig): FormerSlot[] {
  const sh = getBatteryShelfPlan(cfg);
  if (!sh) return [];
  return sh.tabX.map((x) => ({ x, t: sh.tabLen, yc: sh.yMid, h: sh.t, layer: 'TRAY_SLOT' }));
}

export function buildBatteryShelf(cfg: PlaneConfig): StructuralPart | null {
  const sh = getBatteryShelfPlan(cfg);
  if (!sh) return null;
  const bat = computeBatteryMetrics(cfg.battery);
  const { L, W, t } = sh;
  let outline = rect(0, L, -W / 2, W / 2);
  outline = unionPolygons(
    outline,
    sh.tabX.flatMap((x) => {
      const u = x - sh.x0;
      const half = getFuseInnerWidth(cfg, x) / 2;
      return [
        rect(u - sh.tabLen / 2, u + sh.tabLen / 2, W / 2 - 0.05, half + sh.ts),
        rect(u - sh.tabLen / 2, u + sh.tabLen / 2, -half - sh.ts, -W / 2 + 0.05),
      ];
    })
  );
  // Strap slots either end of the pack at its CG position
  const slotV = W / 2 - 5;
  const holes: PartHole[] = [];
  const solid: [number, number][] = [
    [0, 8],
    [L - 8, L],
    ...sh.tabX.map((x): [number, number] => [x - sh.x0 - sh.tabLen / 2 - 3, x - sh.x0 + sh.tabLen / 2 + 3]),
  ];
  for (const dx of [-bat.lengthMm * 0.3, bat.lengthMm * 0.3]) {
    const u = cfg.battery.posX + dx - sh.x0;
    if (u > 12 && u < L - 12) {
      for (const cy of [-slotV, slotV]) holes.push({ shape: 'square', cx: u, cy, w: 18, h: 3.5, layer: 'STRAP_SLOTS' });
      solid.push([u - 12, u + 12]);
    }
  }
  // Lightening: the pack slides on two side rails; cross bars at the tabs, the strap slots and the ends
  const rail = 8;
  const hv = W / 2 - rail;
  if (hv > 6) {
    solid.sort((p, q) => p[0] - q[0]);
    for (let i = 0; i + 1 < solid.length; i++) {
      const a = solid[i][1];
      const b = Math.min(solid[i + 1][0], a + 60);
      if (b - a < 16) continue;
      const k = Math.ceil((solid[i + 1][0] - a) / 60);
      const step = (solid[i + 1][0] - a + 6) / k;
      for (let j = 0; j < k; j++) {
        const h = roundCorners(rect(a + j * step, a + (j + 1) * step - 6, -hv, hv), 5);
        if (h.length >= 3) holes.push(polyHole(h, 'LIGHTENING_HOLES'));
      }
    }
  }
  return {
    id: 'battery_tray',
    label: 'Battery Shelf (slide-in, lewat hatch)',
    kind: 'battery_tray',
    material: sh.material,
    thicknessMm: t,
    outline,
    holes,
    // u = +X (aft), v = −Z, w = +Y (up)
    instances: [frame(X, NEG(Z), Y, new THREE.Vector3(sh.x0, sh.yMid, 0))],
  };
}

export function buildBatteryHatch(cfg: PlaneConfig): StructuralPart[] {
  const hp = getBatteryHatchPlan(cfg);
  if (!hp) return [];
  const out: StructuralPart[] = [];
  const { xa, len, deckY } = hp;
  const tl = hp.lid.thicknessMm;
  // ---- Lid: plan view, flush with the walls' outer faces ----
  const n = 12;
  const xs = Array.from({ length: n + 1 }, (_, i) => xa + (len * i) / n);
  const half = xs.map((x) => getFuseDimsAtX(cfg, x).w / 2);
  let lid: Vec2[] = [...xs.map((x, i): Vec2 => [x - xa, -half[i]]), ...xs.map((x, i): Vec2 => [x - xa, half[i]]).reverse()];
  const holes: PartHole[] = [];
  const inner = roundCorners(offsetPolygonRobust(lid, -LID_FRAME_MM), 6);
  if (inner.length >= 3) holes.push(polyHole(inner, 'LIGHTENING_HOLES'));
  const md = MAGNET_DIA_MM + 0.2;
  for (const k of hp.keepers)
    for (const v of [-k.magnetV, k.magnetV]) holes.push({ shape: 'round', cx: k.x0 + KEEPER_D_MM / 2 - xa, cy: v, w: md, h: md, layer: 'MAGNET' });
  out.push({
    id: 'battery_hatch',
    label: 'Battery Hatch: Tutup (4 magnet Ø6)',
    kind: 'fuse_sheet',
    material: hp.lid.material,
    thicknessMm: tl,
    outline: lid,
    holes,
    // u = +X, v = −Z, w = +Y; bottom face on the walls' top edge
    instances: [frame(X, NEG(Z), Y, new THREE.Vector3(xa, deckY + tl / 2, 0))],
  });

  // ---- Keeper blocks: under the lid's corners, glued to the wall and to F1 / F2 ----
  const tk = hp.keeper.thicknessMm;
  out.push({
    id: 'battery_hatch_keeper',
    label: 'Battery Hatch: Blok Magnet ×4 (lem ke wall + F1/F2)',
    kind: 'hardpoint',
    material: hp.keeper.material,
    thicknessMm: tk,
    outline: rect(0, KEEPER_D_MM, -KEEPER_W_MM / 2, KEEPER_W_MM / 2),
    holes: [{ shape: 'round', cx: KEEPER_D_MM / 2, cy: 0, w: md, h: md, layer: 'MAGNET' }],
    // v = −Z, so the block at v = ±magnetV sits at z = ∓magnetV
    instances: hp.keepers.flatMap((k) => [-1, 1].map((s) => frame(X, NEG(Z), Y, new THREE.Vector3(k.x0, deckY - tk / 2, s * k.magnetV)))),
  });

  // ---- Crown ribs on the lid (front, middle, back): the planking follows the cowl's rounded top ----
  const tr = hp.rib.thicknessMm;
  const base = deckY + tl;
  const ribUs = [KEEPER_D_MM + tr / 2 + 1, len / 2, len - KEEPER_D_MM - tr / 2 - 1];
  ribUs.forEach((u, k) => {
    const x = xa + u;
    const d = getFuseDimsAtX(cfg, x);
    const hw = d.w / 2;
    const rise = d.zc + d.h / 2 - base;
    if (rise < 4) return;
    const e = 2 / 2.6; // same superellipse as the cowl formers' crown
    const arch = (a: number, r: number, m: number): Vec2[] =>
      Array.from({ length: m + 1 }, (_, q): Vec2 => {
        const th = Math.PI * (q / m);
        const c = Math.cos(th);
        const s = Math.sin(th);
        return [a * Math.sign(c) * Math.abs(c) ** e, r * Math.abs(s) ** e];
      });
    const outer = arch(hw, rise, 24);
    const web = 6;
    const outline: Vec2[] =
      rise > web + 4 && hw > web + 10
        ? [...outer, ...arch(hw - web, rise - web, 24).reverse()]
        : [...outer];
    out.push({
      id: `battery_hatch_rib_${k}`,
      label: 'Battery Hatch: Rib Crown',
      kind: 'fuse_sheet',
      material: hp.rib.material,
      thicknessMm: tr,
      outline,
      holes: [],
      // u = +Z, v = +Y, w = −X
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(x, base, 0))],
    });
  });
  return out;
}

/** Dashboard crown rib: this far ahead of the cabin-front former (the windshield post), centre to centre. */
const DASH_AHEAD_OF_POST_MM = 20;
/** Depth of the band glued between the side walls' inner faces, below their top edge. */
const DASH_BAND_MM = 10;
const DASH_WEB_MM = 6;

/**
 * Cessna 172 v2: a low crown rib under the windshield, just ahead of the cabin-front former (the post),
 * like the full-size glare shield. Its band sits between the low side walls and stiffens them across
 * the windshield bay; its ears rest on the walls' top edges, and its top carries the cowl's rounded
 * crown at cowl-deck height into the cabin, below the clear windshield (no wood in the view).
 */
export function buildDashCrown(cfg: PlaneConfig): StructuralPart | null {
  if (cfg.planeType !== 'cessna172_v2' || !isCessnaKit(cfg) || !getFuseSideThickness(cfg)) return null;
  const st = getCessnaStations(cfg);
  const x = Math.max(st.cowlEnd + 12, st.wingStart - DASH_AHEAD_OF_POST_MM);
  if (x > st.wingStart - 6) return null;
  const base = getSideWallTopY(cfg, x);
  const rise = st.cowlTop - base;
  if (rise < 4) return null;
  const spec = resolvePartSpec(cfg, 'dash_crown', cfg.materials.fuselage, RIB_T_DEFAULT);
  const hw = getFuseDimsAtX(cfg, x).w / 2;
  const fw = getFuseInnerWidth(cfg, x) / 2 - 0.25;
  const e = 2 / 2.6; // same superellipse as the cowl formers' crown
  const arch = (a: number, r: number, v0 = 0): Vec2[] =>
    Array.from({ length: 25 }, (_, q): Vec2 => {
      const th = Math.PI * (q / 24);
      const c = Math.cos(th);
      const s = Math.sin(th);
      return [a * Math.sign(c) * Math.abs(c) ** e, v0 + r * Math.abs(s) ** e];
    });
  // u = +Z, v = up from the wall top; arch right → left, then the ears and the band between the walls
  const outline: Vec2[] = [...arch(hw, rise), [-fw, 0], [-fw, -DASH_BAND_MM], [fw, -DASH_BAND_MM], [fw, 0]];
  const holes: PartHole[] = [];
  const a = fw - DASH_WEB_MM;
  const inner = roundCorners([...arch(a, rise - DASH_WEB_MM), [-a, -DASH_BAND_MM + DASH_WEB_MM], [a, -DASH_BAND_MM + DASH_WEB_MM]], 2);
  if (inner.length >= 3 && rise - DASH_WEB_MM > 3 && a > 15) holes.push(polyHole(inner, 'LIGHTENING_HOLES'));
  return {
    id: 'dash_crown',
    label: 'Dashboard Rib Crown (di bawah kaca depan)',
    kind: 'fuse_sheet',
    material: spec.material,
    thicknessMm: spec.thicknessMm,
    outline,
    holes,
    // u = +Z, v = +Y, w = −X (as the hatch crown ribs)
    instances: [frame(Z, Y, NEG(X), new THREE.Vector3(x, base, 0))],
  };
}
