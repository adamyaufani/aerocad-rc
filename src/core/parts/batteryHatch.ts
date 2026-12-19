import * as THREE from 'three';
import type { MaterialId, PlaneConfig } from '../types';
import { computeBatteryMetrics } from '../aero/battery';
import { getCessnaDeckY, getCessnaStations, getCessnaV2WindowXs, getFormerStationsX, getFirewallLayers, getFirewallX, getFuseDimsAtX, getFuselageStartX, getMotorBayLen, getSideWallBotY, getSideWallTopY, isCessnaKit } from '../geometry/fuselageShape';
import { getFuseFrame } from '../geometry/fuseFrame';
import { getMaterial } from '../materials/materials';
import { getEscSize } from '../hardware/componentSizes';
import { getFuseInnerWidth, getFuseSideThickness, type FormerSlot } from './fuseSides';
import { getLandingGear, getSteeringServoPlan } from './hardpoints';
import { offsetPolygonRobust, roundCorners, subtractPolygon, unionPolygons } from './clipper';
import { polyHole } from './polygon';
import { resolvePartSpec } from './overrides';
import { NEG, X, Y, Z, frame } from './frames';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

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
  const tFw = resolvePartSpec(cfg, 'former_0', cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm).thicknessMm * getFirewallLayers(cfg);
  const tF2 = resolvePartSpec(cfg, 'former_1', cfg.materials.fuselage, getMaterial(cfg.materials.fuselage).thicknessMm).thicknessMm;
  const xFw = Math.max(fx[0], getFirewallX(cfg) + tFw / 2);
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

/** Cessna 172 v2: battery shelf this far over the floor's inner face (more room above the pack). */
const SHELF_FLOOR_GAP_MM = 10;
/** Floor sheet under the shelf (the nose bottom plate is the thickest, 3 mm ply). */
const SHELF_FLOOR_SHEET_MM = 3;

/** Gap (mm) between a cabin former's face and the battery door's edge: room for the door's magnet block. */
export const DOOR_EDGE_MM = 9;

/**
 * Cessna 172 v2: the battery door in the right side wall spans the cabin bay (x range, world), so the
 * pack can slide back on its shelf into the opening and come out sideways. Null for other kits.
 */
export function getBatteryDoorSpanX(cfg: PlaneConfig): { x0: number; x1: number } | null {
  if (
    (cfg.planeType !== 'cessna172_v2' &&
      cfg.planeType !== 'cessna172_foam' &&
      cfg.planeType !== 'cessna172_chamfer_deck' &&
      cfg.planeType !== 'cessna172_chamfer' &&
      cfg.planeType !== 'piper_j3') ||
    !isCessnaKit(cfg) ||
    !getFuseSideThickness(cfg)
  )
    return null;
  // Cessna copies: no door for now (comes back once the scale cabin body is settled); battery in via the hatch
  if (cfg.planeType !== 'piper_j3') return null;
  const cs = getCessnaStations(cfg);
  const fx = getFormerStationsX(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  for (let i = 0; i + 1 < fx.length; i++) {
    const mid = (fx[i] + fx[i + 1]) / 2;
    if (mid > cs.wingStart && mid < cs.cabinEnd) {
      // Behind the front window post (the windshield wraps round to it)
      const x0 = Math.max(fx[i] + tF / 2 + DOOR_EDGE_MM, cs.cabinBack !== null ? getCessnaV2WindowXs(cfg).front0 : -Infinity);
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
/** Former rim the cabin floor passes beside (frame formers keep a 6 mm rim round their opening). */
const FLOOR_RIM_NOTCH_MM = 7;

/**
 * Cabin floor of the frame body (Cessna Chamfer): one ply plate from F2 to F4 (the former at the end of
 * the cabin), wall to wall, its underside level with the side walls' bottom edge (flat, at the highest
 * point of that edge in the span, so the walls cover its edges all along). It is the battery tray too.
 * Its end tabs rest on seats in F2 and F4: those formers' openings stop at the floor's underside, so
 * the floor drops in from above and lies on them. Formers in between (F3) stand in notches in its edges,
 * the floor passing through their opening.
 */
export function getCabinFloorPlan(cfg: PlaneConfig) {
  if (!getFuseFrame(cfg)) return null;
  const hp = getBatteryHatchPlan(cfg);
  if (!hp) return null;
  const fx = getFormerStationsX(cfg);
  const { cabinEnd } = getCessnaStations(cfg);
  const xF2 = hp.xF2;
  const xF4 = fx.reduce((b, x) => (Math.abs(x - cabinEnd) < Math.abs(b - cabinEnd) ? x : b), Infinity);
  if (!(xF4 > xF2 + 60)) return null;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  let seatY = -Infinity;
  for (let x = xF2; x <= xF4 + 0.1; x += 5) seatY = Math.max(seatY, getSideWallBotY(cfg, Math.min(x, xF4)));
  return { xF2, xF4, tF, seatY, mids: fx.filter((x) => x > xF2 + 1 && x < xF4 - 1) };
}

/** World Y of the cabin floor's underside when former station x is one it rests on (F2, F4), else null. */
export function getCabinFloorSeatY(cfg: PlaneConfig, x: number): number | null {
  const fl = getCabinFloorPlan(cfg);
  return fl && (Math.abs(x - fl.xF2) < 0.01 || Math.abs(x - fl.xF4) < 0.01) ? fl.seatY : null;
}

export function getBatteryShelfPlan(cfg: PlaneConfig) {
  const hp = getBatteryHatchPlan(cfg);
  if (!hp) return null;
  const bat = computeBatteryMetrics(cfg.battery);
  const { thicknessMm: t, material } = resolvePartSpec(cfg, 'battery_tray', cfg.materials.batteryTray, getMaterial(cfg.materials.batteryTray).thicknessMm);
  const fl = getCabinFloorPlan(cfg);
  if (fl) {
    const x0 = fl.xF2 + fl.tF / 2;
    const x1 = fl.xF4 - fl.tF / 2;
    let W = Infinity;
    for (let x = x0; x <= x1 + 0.1; x += 5) W = Math.min(W, getFuseInnerWidth(cfg, Math.min(x, x1)) - 2 * 0.3);
    const yTop = fl.seatY + t;
    const floor = { xF2: fl.xF2, xF4: fl.xF4, tF: fl.tF, mids: fl.mids };
    return { x0, x1, L: x1 - x0, yTop, yMid: yTop - t / 2, t, material, W, tabLen: 0, tabX: [] as number[], ts: hp.ts, floor };
  }
  // From the middle of the hatch opening (the pack goes in tail first) to behind its CG position
  let x0 = Math.max(hp.xa + 6, hp.xb - bat.lengthMm * 0.6);
  let x1 = Math.max(cfg.battery.posX + bat.lengthMm / 2 + 8, hp.xb + 20);
  // With a side door the pack slides back until it is clear of the cabin former, then lifts out: the
  // shelf carries it there
  const door = getBatteryDoorSpanX(cfg);
  if (door) x1 = Math.max(x1, Math.min(door.x1 - 2, door.x0 + 3 + bat.lengthMm + 8));
  const d0 = getFuseDimsAtX(cfg, hp.xb);
  const floor = d0.zc - d0.h / 2;
  const steer = getSteeringServoPlan(cfg);
  let bottom: number;
  if (
    cfg.planeType === 'cessna172_v2' ||
    cfg.planeType === 'cessna172_foam' ||
    cfg.planeType === 'cessna172_chamfer_deck' ||
    cfg.planeType === 'cessna172_chamfer' ||
    cfg.planeType === 'piper_j3'
  ) {
    // Cessna 172 v2: low shelf, ~10 mm over the floor, for more room above the pack. It starts behind
    // the steering servo (the pack goes in through the hatch tail first, tilted over the servo)
    if (steer) x0 = Math.max(x0, steer.xc + steer.L / 2 + 3);
    let floorIn = -Infinity;
    for (let x = x0; x <= x1; x += 10) {
      const d = getFuseDimsAtX(cfg, x);
      floorIn = Math.max(floorIn, d.zc - d.h / 2 + SHELF_FLOOR_SHEET_MM);
    }
    // A flat ESC on the floor under the shelf needs its thickness and a little air
    const esc = getEscSize(cfg.electronics.esc.weightG);
    const escUnder = cfg.electronics.esc.posX + esc.lengthMm / 2 > x0 && cfg.electronics.esc.posX - esc.lengthMm / 2 < x1;
    bottom = floorIn + Math.max(SHELF_FLOOR_GAP_MM, escUnder ? esc.thickMm + 2 : 0);
  } else {
    // Over the steering servo and its arm, else high enough for the ESC underneath
    bottom = Math.max(floor + 28, steer ? steer.armY + 6 : -Infinity);
  }
  // Frame fuselage: the side walls stop above the rounded bottom caps; the shelf's tab slots stay in them
  if (getFuseFrame(cfg)) {
    let wallBot = -Infinity;
    for (let x = x0; x <= x1 + 0.1; x += 5) wallBot = Math.max(wallBot, getSideWallBotY(cfg, x));
    bottom = Math.max(bottom, wallBot + 4.5);
  }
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
  return { x0, x1, L: x1 - x0, yTop, yMid: yTop - t / 2, t, material, W, tabLen, tabX, ts: hp.ts, floor: null };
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

/** Plies of the main-gear former (3 mm ply laminated face to face) */
export const GEAR_FORMER_LAYERS = 3;
const GEAR_FORMER_MATERIAL: MaterialId = 'plywood_3mm';
const GEAR_TAB_W_MM = 16;

/**
 * Main landing-gear former of the frame body: under the cabin floor at the main legs' station, a
 * tripler of 3 mm ply from the belly up to the floor's underside, two tabs up through slots in the
 * floor. The wire gear is strapped to its aft face (nylon straps, screws into the 9 mm edge-grain ply).
 * Replaces the gear plate there. Null without the cabin floor, without gear, or when the station is
 * not clear of the floor's ends and the formers it passes.
 */
export function getGearFormerPlan(cfg: PlaneConfig) {
  const sh = getBatteryShelfPlan(cfg);
  if (!sh?.floor) return null;
  const lg = getLandingGear(cfg);
  if (!lg) return null;
  const tPly = getMaterial(GEAR_FORMER_MATERIAL).thicknessMm;
  const t = tPly * GEAR_FORMER_LAYERS;
  const x = lg.x;
  const clear = t / 2 + sh.floor.tF / 2 + 8;
  if (x - t / 2 < sh.x0 + 12 || x + t / 2 > sh.x1 - 12 || sh.floor.mids.some((xm) => Math.abs(x - xm) < clear)) return null;
  const W = getFuseInnerWidth(cfg, x);
  return {
    x,
    t,
    tPly,
    layers: GEAR_FORMER_LAYERS,
    material: GEAR_FORMER_MATERIAL,
    tabW: GEAR_TAB_W_MM,
    tabV: [-W / 4, W / 4],
    seatY: sh.yTop - sh.t,
    floorT: sh.t,
    wireDia: lg.wireDia,
  };
}

/** The frame body's cabin floor (also the battery tray), see getCabinFloorPlan. */
function buildCabinFloor(cfg: PlaneConfig, sh: NonNullable<ReturnType<typeof getBatteryShelfPlan>>): StructuralPart {
  const fl = sh.floor!;
  const bat = computeBatteryMetrics(cfg.battery);
  const { L, t } = sh;
  // Plan view follows the walls' inner faces
  const n = Math.max(8, Math.ceil(L / 10));
  const us = Array.from({ length: n + 1 }, (_, i) => (L * i) / n);
  const half = us.map((u) => getFuseInnerWidth(cfg, sh.x0 + u) / 2 - 0.3);
  let outline: Vec2[] = [...us.map((u, i): Vec2 => [u, -half[i]]), ...us.map((u, i): Vec2 => [u, half[i]]).reverse()];
  // End tabs lie on the seats in F2 / F4, through the former's thickness
  const tabW = Math.min(20, sh.W / 4);
  const tabs = [-sh.W / 4, sh.W / 4].flatMap((v) => [rect(-fl.tF + 0.3, 0.05, v - tabW / 2, v + tabW / 2), rect(L - 0.05, L + fl.tF - 0.3, v - tabW / 2, v + tabW / 2)]);
  outline = unionPolygons(outline, tabs);
  // Formers in between stand in edge notches (the floor passes through their opening)
  for (const xm of fl.mids) {
    const u = xm - sh.x0;
    const hw = (fl.tF + SLOT_CLEARANCE_MM) / 2;
    for (const s of [-1, 1]) {
      const edge = getFuseInnerWidth(cfg, xm) / 2;
      const notch = rect(u - hw, u + hw, s > 0 ? edge - FLOOR_RIM_NOTCH_MM : -edge - 5, s > 0 ? edge + 5 : -edge + FLOOR_RIM_NOTCH_MM);
      const res = subtractPolygon(outline, notch);
      if (res.outline.length >= 3) outline = res.outline;
    }
  }
  const holes: PartHole[] = [];
  // Slots for the main-gear former's tabs
  const gear = getGearFormerPlan(cfg);
  if (gear)
    for (const v of gear.tabV)
      holes.push({ shape: 'square', cx: gear.x - sh.x0, cy: v, w: gear.t + SLOT_CLEARANCE_MM, h: gear.tabW + SLOT_CLEARANCE_MM, layer: 'GEAR_SLOT' });
  // Battery straps either end of the pack, just beside it
  const slotV = Math.min(bat.widthMm / 2 + 4, sh.W / 2 - 8);
  const solid: [number, number][] = [
    [0, 8],
    [L - 8, L],
    ...fl.mids.map((xm): [number, number] => [xm - sh.x0 - fl.tF / 2 - 6, xm - sh.x0 + fl.tF / 2 + 6]),
    ...(gear ? [[gear.x - sh.x0 - gear.t / 2 - 6, gear.x - sh.x0 + gear.t / 2 + 6] as [number, number]] : []),
  ];
  for (const dx of [-bat.lengthMm * 0.3, bat.lengthMm * 0.3]) {
    let u = cfg.battery.posX + dx - sh.x0;
    // Clear of the formers the floor passes (moved toward the pack's middle)
    for (const xm of [...fl.mids, ...(gear ? [gear.x] : [])]) {
      const um = xm - sh.x0;
      const clear = (gear && xm === gear.x ? gear.t : fl.tF) / 2 + 14;
      if (Math.abs(u - um) < clear) u = um + Math.sign(-dx) * clear;
    }
    if (u > 14 && u < L - 14) {
      for (const cy of [-slotV, slotV]) holes.push({ shape: 'square', cx: u, cy, w: 18, h: 3.5, layer: 'STRAP_SLOTS' });
      solid.push([u - 12, u + 12]);
    }
  }
  // Lightening: the pack rests on two rails along its edges; a row of openings under its middle and one
  // either side of it out to the walls, cross bars at the ends, the formers and the strap slots
  const rail = 8;
  const rows: [number, number][] = [];
  const mid = bat.widthMm / 2 - rail;
  if (mid > 5) rows.push([-mid, mid]);
  const sideIn = bat.widthMm / 2 + 6;
  const sideOut = sh.W / 2 - 8;
  if (sideOut - sideIn > 8) rows.push([sideIn, sideOut], [-sideOut, -sideIn]);
  solid.sort((p, q) => p[0] - q[0]);
  for (let i = 0; i + 1 < solid.length; i++) {
    const a = solid[i][1];
    const span = solid[i + 1][0] - a;
    if (span < 16) continue;
    const k = Math.ceil(span / 60);
    const step = (span + 6) / k;
    for (let j = 0; j < k; j++)
      for (const [v0, v1] of rows) {
        const h = roundCorners(rect(a + j * step, a + (j + 1) * step - 6, v0, v1), 4);
        if (h.length >= 3) holes.push(polyHole(h, 'LIGHTENING_HOLES'));
      }
  }
  return {
    id: 'battery_tray',
    label: 'Lantai Kabin / Battery Tray (F2–F4)',
    kind: 'battery_tray',
    material: sh.material,
    thicknessMm: t,
    outline,
    holes,
    // u = +X (aft), v = −Z, w = +Y (up)
    instances: [frame(X, NEG(Z), Y, new THREE.Vector3(sh.x0, sh.yMid, 0))],
  };
}

export function buildBatteryShelf(cfg: PlaneConfig): StructuralPart | null {
  const sh = getBatteryShelfPlan(cfg);
  if (!sh) return null;
  if (sh.floor) return buildCabinFloor(cfg, sh);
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

/** World X of the dashboard crown rib (it carries the cowl crown, and the windshield's base, into the cabin). */
export function getDashCrownX(cfg: PlaneConfig): number {
  const st = getCessnaStations(cfg);
  return Math.max(st.cowlEnd + 12, st.wingStart - DASH_AHEAD_OF_POST_MM);
}

/**
 * Cessna 172 v2: a low crown rib under the windshield, just ahead of the cabin-front former (the post),
 * like the full-size glare shield. Its band sits between the low side walls and stiffens them across
 * the windshield bay; its ears rest on the walls' top edges, and its top carries the cowl's rounded
 * crown at cowl-deck height into the cabin, below the clear windshield (no wood in the view).
 */
export function buildDashCrown(cfg: PlaneConfig): StructuralPart | null {
  if (
    (cfg.planeType !== 'cessna172_v2' &&
      cfg.planeType !== 'cessna172_foam' &&
      cfg.planeType !== 'cessna172_chamfer_deck' &&
      cfg.planeType !== 'cessna172_chamfer' &&
      cfg.planeType !== 'piper_j3') ||
    !isCessnaKit(cfg) ||
    !getFuseSideThickness(cfg)
  )
    return null;
  const st = getCessnaStations(cfg);
  const x = getDashCrownX(cfg);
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

/** Crown skin: balsa sheet this thick over the cowl crown (a thickness on the balsa sheet stock). */
const CROWN_SKIN_T_MM = 1;
/** Sample spacing (mm) along the skin, so its mesh bends smoothly over a crown that changes along X. */
const CROWN_SKIN_STEP_MM = 5;

type Crown = { hw: number; base: number; rise: number };

/**
 * A thin balsa skin bent over a superellipse crown (the cowl formers' / crown ribs' top) from x0 to x1.
 * Developed (as-cut) frame: u = arc length round the crown from its centre line (−Z edge → +Z edge),
 * v = distance along X from x0, w = outward. The flat blank is a strip whose width follows the crown's
 * arc length at each station.
 */
function crownSkin(
  cfg: PlaneConfig,
  id: string,
  label: string,
  x0: number,
  x1: number,
  crownAt: (x: number) => Crown
): StructuralPart | null {
  if (x1 - x0 < 10) return null;
  const spec = resolvePartSpec(cfg, id, 'balsa_3mm', CROWN_SKIN_T_MM);
  const t = spec.thicknessMm;
  const e = 2 / 2.6; // same superellipse as the crown ribs
  const N = 64;
  const cache = new Map<number, { z: number[]; y: number[]; s: number[] }>();
  // Crown section at x, sampled from the −Z edge (θ = π) over the top to the +Z edge (θ = 0)
  const section = (x: number) => {
    const key = Math.round(x * 4) / 4;
    let tab = cache.get(key);
    if (tab) return tab;
    const c = crownAt(key);
    const z: number[] = [];
    const y: number[] = [];
    const s: number[] = [0];
    for (let q = 0; q <= N; q++) {
      const th = Math.PI * (1 - q / N);
      const co = Math.cos(th);
      z.push(c.hw * Math.sign(co) * Math.abs(co) ** e);
      y.push(c.base + c.rise * Math.abs(Math.sin(th)) ** e);
      if (q) s.push(s[q - 1] + Math.hypot(z[q] - z[q - 1], y[q] - y[q - 1]));
    }
    tab = { z, y, s };
    cache.set(key, tab);
    return tab;
  };
  const n = Math.max(2, Math.ceil((x1 - x0) / CROWN_SKIN_STEP_MM));
  const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
  const halfLen = xs.map((x) => section(x).s[N] / 2);
  // CCW: up the +u edge, back down the −u edge
  const outline: Vec2[] = [...xs.map((x, i): Vec2 => [halfLen[i], x - x0]), ...xs.map((x, i): Vec2 => [-halfLen[i], x - x0]).reverse()];
  const warp = (p: THREE.Vector3) => {
    const x = Math.min(x1, Math.max(x0, x0 + p.y));
    const { z, y, s } = section(x);
    const target = Math.min(s[N], Math.max(0, p.x + s[N] / 2));
    let k = 1;
    while (k < N && s[k] < target) k++;
    const f = (target - s[k - 1]) / Math.max(1e-9, s[k] - s[k - 1]);
    const pz = z[k - 1] + (z[k] - z[k - 1]) * f;
    const py = y[k - 1] + (y[k] - y[k - 1]) * f;
    const tl = Math.hypot(z[k] - z[k - 1], y[k] - y[k - 1]) || 1;
    // Outward normal: the tangent (toward +Z) turned +90° in the (z, y) plane
    const nz = -(y[k] - y[k - 1]) / tl;
    const ny = (z[k] - z[k - 1]) / tl;
    const off = t / 2 + p.z;
    return new THREE.Vector3(x0 + p.y, py + ny * off, pz + nz * off);
  };
  const top = crownAt(x0);
  return {
    id,
    label,
    kind: 'fuse_sheet',
    material: spec.material,
    thicknessMm: t,
    outline,
    holes: [],
    // Nominal flat placement (qty); the real, bent placement is `warp`. u = +Z, v = +X, w = +Y
    instances: [frame(Z, X, Y, new THREE.Vector3(x0, top.base + top.rise, 0))],
    warp: (p) => warp(p),
  };
}

/**
 * Cessna 172 v2: 1 mm balsa skin over the battery hatch lid's crown ribs (it comes off with the lid).
 * The deck behind it (F2 → dashboard crown → F3, under the windshield) has no skin: the covering film
 * spans the crowns there.
 */
export function buildCrownSkins(cfg: PlaneConfig): StructuralPart[] {
  if (
    cfg.planeType !== 'cessna172_v2' &&
    cfg.planeType !== 'cessna172_foam' &&
    cfg.planeType !== 'cessna172_chamfer_deck' &&
    cfg.planeType !== 'piper_j3'
  )
    return [];
  const hp = getBatteryHatchPlan(cfg);
  if (!hp || !buildDashCrown(cfg)) return [];
  const lidBase = hp.deckY + hp.lid.thicknessMm;
  const hatch = crownSkin(cfg, 'crown_skin_hatch', 'Battery Hatch: Kulit Crown (balsa 1 mm, lem ke BHR)', hp.xa, hp.xb, (x) => {
    const d = getFuseDimsAtX(cfg, x);
    return { hw: d.w / 2, base: lidBase, rise: Math.max(1, d.zc + d.h / 2 - lidBase) };
  });
  // Over the motor bay: from the nose ring to the firewall, on the walls' top edges (the deck line)
  const x0 = getFuselageStartX(cfg) + resolvePartSpec(cfg, 'nose_ring', cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm).thicknessMm;
  const x1 = getFirewallX(cfg);
  const nose =
    getMotorBayLen(cfg) > 0
      ? crownSkin(cfg, 'crown_skin_nose', 'Ruang Motor: Kulit Atas (balsa 1 mm)', x0, x1, (x) => {
          const d = getFuseDimsAtX(cfg, x);
          return { hw: d.w / 2, base: hp.deckY, rise: Math.max(1, d.zc + d.h / 2 - hp.deckY) };
        })
      : null;
  return [hatch, nose].filter((p): p is StructuralPart => !!p);
}
