import * as THREE from 'three';
import type { MaterialId, PlaneConfig } from '../types';
import type { generateAirfoil } from '../airfoil/naca';
import { getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import {
  getCessnaDeckY,
  getCessnaStations,
  getCessnaV2WindowXs,
  V2_B_POST_MM,
  getFuseDimsAtX,
  getFuselagePodLength,
  getFuselageStartX,
  getSideWallTopY,
  getSideWallBotY,
  isCessnaKit,
  isV2BoxKit,
} from '../geometry/fuselageShape';
import { airfoilPointToWorld, getWingRibU, getWingRootU, getWingStation3D } from '../geometry/stations';
import { getWingLockTab, getWingPin, planJoiner } from './wing';
import { getTubeLock, getWingJoinTube } from '../geometry/joinTube';
import { getSparJoin } from './sparJoin';
import { getBatteryDoorSpanX, getBatteryShelfPlan } from './batteryHatch';
import { getTailMountPlan } from './tail';
import { clipToBox, offsetPolygonRobust, roundCorners, subtractPolygon, subtractPolygonAll, unionPolygons } from './clipper';
import { X, Y, Z, frame } from './frames';
import { cleanLoop, holeInside, pointInside, polyAreaCentroid, polyHole, vAt } from './polygon';
import { buildVaBannerInBay, buildVaHolesInBay } from './vaMotif';
import { PUZZLE_KEEP_HALF_MM, splitOutlineWithPuzzleJoints, type PuzzleSplitStation } from './puzzleSplit';
import { resolvePartSpec } from './overrides';
import { FRAME_TAIL_BOX_MATERIAL, getFrameTailBox, getFuseFrame, getFuseFrameStartX } from '../geometry/fuseFrame';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Fuselage side walls (built-up box fuselage): one balsa sheet per side, outer face on the skin line,
 * bent in plan view to follow the nose and tail taper. Formers sit between the sides (narrowed by the
 * sheet thickness each side) and key into them with tabs through slots, so the sides act as a jig.
 */

/** Side sheet thickness (mm), or null when this fuselage has no side walls. */
export function getFuseSideThickness(cfg: PlaneConfig): number | null {
  if (
    (getBuildStyle(cfg) !== 'builtup' && cfg.planeType !== 'cessna172_foam') ||
    (cfg.fuseShape !== 'box' && cfg.planeType !== 'cessna172_chamfer')
  )
    return null;
  return fuseSideSpec(cfg).thicknessMm;
}

function fuseSideSpec(cfg: PlaneConfig) {
  const m = cfg.materials.fuselage;
  return resolvePartSpec(cfg, 'fuse_side', m, getMaterial(m).thicknessMm);
}

/** Width between the side walls at station x (the full outer width when there are none). */
export function getFuseInnerWidth(cfg: PlaneConfig, x: number): number {
  if (cfg.planeType === 'cessna172_chamfer' && x > getCessnaStations(cfg).rearStepEnd + 1 && !getFuseFrame(cfg)) {
    return getFuseDimsAtX(cfg, x).w;
  }
  return getFuseDimsAtX(cfg, x).w - 2 * (getFuseSideThickness(cfg) ?? 0);
}

/** Developed (flat-pattern) u of station x on the side wall, or null when there are no side walls. */
export function getSideWallU(cfg: PlaneConfig, x: number): number | null {
  const ts = getFuseSideThickness(cfg);
  return ts ? developSide(cfg, ts).uAt(x) : null;
}

/** A former tab keyed into both side walls (world X of the former, its thickness, tab centre Y and height). */
export interface FormerSlot {
  x: number;
  t: number;
  yc: number;
  h: number;
  /** DXF layer of the slot (default FORMER_SLOT) */
  layer?: string;
}

/** Developed (unrolled) side: arc length u along the plan-view mid-surface ↔ station x. */
function developSide(cfg: PlaneConfig, ts: number) {
  const podLen = getFuselagePodLength(cfg);
  const x0 = getFuselageStartX(cfg);
  const n = Math.max(24, Math.ceil((podLen - x0) / 4));
  const xs = Array.from({ length: n + 1 }, (_, i) => x0 + (i / n) * (podLen - x0));
  const zm = xs.map((x) => getFuseDimsAtX(cfg, x).w / 2 - ts / 2);
  const us = [0];
  for (let i = 1; i <= n; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], zm[i] - zm[i - 1]));
  const interp = (from: number[], to: number[], q: number) => {
    if (q <= from[0]) return to[0] + (q - from[0]) * ((to[1] - to[0]) / (from[1] - from[0]));
    for (let i = 1; i < from.length; i++)
      if (q <= from[i]) return to[i - 1] + ((q - from[i - 1]) / (from[i] - from[i - 1])) * (to[i] - to[i - 1]);
    const k = from.length - 1;
    return to[k] + (q - from[k]) * ((to[k] - to[k - 1]) / (from[k] - from[k - 1]));
  };
  /** Plan-view slope dz/dx of the mid-surface at station x. */
  const slope = (x: number) => {
    const i = Math.min(n, Math.max(1, Math.ceil(((x - x0) / (podLen - x0)) * n)));
    return (zm[i] - zm[i - 1]) / (xs[i] - xs[i - 1]);
  };
  return {
    xs,
    us,
    uAt: (x: number) => interp(xs, us, x),
    xAt: (u: number) => interp(us, xs, u),
    zAt: (x: number) => interp(xs, zm, x),
    slope,
  };
}

const rectUV = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

/** Cessna 172 v2: solid wall kept round the battery door's opening (its frame and magnet blocks). */
const DOOR_WEB_MM = 8;
/** Cessna 172 v2: fillet radius of the windshield notch's corners at the window post. */
const V2_NOTCH_R_MM = 8;
/** Cessna 172 v2: corner radius of the side walls' truss openings. */
const V2_TRUSS_R_MM = 4;
/** Cessna 172 v2: solid band between the cabin windows' sill and the openings below them. */
const V2_SILL_WEB_MM = 11;

/**
 * Cessna 172 v2 cabin side (developed u, world Y), after the full-size side view. Stations are fractions
 * of the root chord from the wing LE, so the layout scales with the wing:
 * - the windshield wraps round to the front window post (uPost), open ahead of it above the deck line;
 * - front (door) window uf0…uf1, a post, then the teardrop rear window ur0…ur1 ending just ahead of
 *   station cabinBack (no former there);
 * - the windows' sill is a fixed height over the thrust line, their head a margin under the root rib.
 */
function getV2CabinPlan(cfg: PlaneConfig, dev: ReturnType<typeof developSide>, rootLoop: Vec2[]) {
  if (
    !isCessnaKit(cfg) ||
    (cfg.planeType !== 'cessna172_v2' &&
      cfg.planeType !== 'cessna172_foam' &&
      cfg.planeType !== 'cessna172_chamfer_deck' &&
      cfg.planeType !== 'cessna172_chamfer' &&
      cfg.planeType !== 'piper_j3') ||
    rootLoop.length < 3
  )
    return null;
  const cs = getCessnaStations(cfg);
  if (cs.cabinBack === null) return null;
  const wx = getCessnaV2WindowXs(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const uf0 = dev.uAt(wx.front0);
  const uf1 = dev.uAt(wx.front1);
  const ur0 = uf1 + V2_B_POST_MM;
  const ur1 = dev.uAt(cs.cabinBack) - tF / 2 - 7;
  // Cessna copies: the sill a little higher, as on the full size (Piper keeps its own)
  const sill = cfg.fuseHeight * (cfg.planeType === 'piper_j3' ? 0.08 : 0.13);
  // Head: 4 mm under the root rib's lowest point over the windows (R0 glues to the wall above)
  const uTE = Math.max(...rootLoop.map(([u]) => u));
  const under = rootLoop.filter(([u]) => u >= uf0 && u <= Math.min(ur1, uTE)).map(([, v]) => v);
  const head = (under.length ? Math.min(...under) : sill + 40) - 4;
  if (ur1 - ur0 < 30 || head - sill < 20) return null;
  return {
    uNotch0: Math.min(...rootLoop.map(([u]) => u)) - 6,
    uPost: dev.uAt(wx.post),
    deckY: getCessnaDeckY(cfg),
    uf0,
    uf1,
    ur0,
    ur1,
    sill,
    head,
    rootKeep: lipLoop(rootLoop, 4),
  };
}

/**
 * Roof lip round R0 (Cessna 172 v2): the root section itself along the upper surface and round the LE
 * (so the lip runs smoothly into the wall's top edge, which follows the airfoil's top), grown by `m`
 * under the lower surface, the margin easing in over the first 12 % of the chord.
 */
function lipLoop(rootLoop: Vec2[], m: number): Vec2[] {
  const n = rootLoop.length;
  const us = rootLoop.map(([u]) => u);
  const uLE = Math.min(...us);
  const uTE = Math.max(...us);
  const iLE = us.indexOf(uLE);
  // Loop order: upper surface LE → TE, then lower TE → LE; outward normal from the loop's winding
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [a0, b0] = rootLoop[i];
    const [a1, b1] = rootLoop[(i + 1) % n];
    area += a0 * b1 - a1 * b0;
  }
  const sgn = area > 0 ? 1 : -1;
  const smooth = (t: number) => {
    const k = Math.min(1, Math.max(0, t));
    return k * k * (3 - 2 * k);
  };
  const out = rootLoop.map(([u, v], i): Vec2 => {
    const [pu, pv] = rootLoop[(i - 1 + n) % n];
    const [nu, nv] = rootLoop[(i + 1) % n];
    const tu = nu - pu;
    const tv = nv - pv;
    const len = Math.hypot(tu, tv) || 1;
    // Outward normal: right of the tangent for a counter-clockwise loop
    const [ox, oy] = [(sgn * tv) / len, (-sgn * tu) / len];
    const fx = (u - uLE) / Math.max(uTE - uLE, 1);
    const onUpper = v > rootLoop[iLE][1] || oy > 0;
    const mm = onUpper ? 0 : m * smooth(fx / 0.12);
    return [u + ox * mm, v + oy * mm];
  });
  return cleanLoop(out);
}

/** A solid horizontal web the side wall keeps (world x0…x1, y0…y1, before the slot margin). */
export type SideBand = { x0: number; x1: number; y0: number; y1: number };

function rootLoopOnWall(foil: ReturnType<typeof generateAirfoil>, sideSt: ReturnType<typeof getWingStation3D>, dev: ReturnType<typeof developSide>): Vec2[] {
  const upper = [...(foil.upper as Vec2[])].sort((a, b) => a[0] - b[0]);
  const lower = [...(foil.lower as Vec2[])].sort((a, b) => b[0] - a[0]);
  return cleanLoop(
    [...upper, ...lower].map(([fx, fy]): Vec2 => {
      const [wx, wy] = airfoilPointToWorld(fx, fy, sideSt);
      return [dev.uAt(wx), wy];
    })
  );
}

/** Cessna 172 v2: world Y of the cabin windows' straight head line (null when not a v2 kit). */
export function getV2WindowHeadY(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>): number | null {
  const ts = getFuseSideThickness(cfg);
  if (!ts || getWingRootU(cfg) <= 0) return null;
  const dev = developSide(cfg, ts);
  const sideSt = getWingStation3D(cfg, getWingRootU(cfg), 1, null, false);
  return getV2CabinPlan(cfg, dev, rootLoopOnWall(foil, sideSt, dev))?.head ?? null;
}

/**
 * Rear-right tail corner clearance band [y0, y1] (world Y) for the rudder control horn & pushrod
 * below the H-stab, shared by the right side wall (open rear-edge notch) and the tail-post former
 * (matching right-edge notch).
 */
export function getTailHornClearance(
  cfg: PlaneConfig,
  longeronMm: number,
): { y0: number; y1: number; lengthMm: number } | null {
  if (cfg.hasTail === false || cfg.planeType === 'cessna172_foam') return null;
  if (!isV2BoxKit(cfg) && cfg.lighteningMotif !== 'va') return null;
  const tailMount = getTailMountPlan(cfg);
  if (!tailMount) return null;
  const xEnd = getFuselagePodLength(cfg);
  const dEnd = getFuseDimsAtX(cfg, xEnd);
  const yTop = Math.min(getSideWallTopY(cfg, xEnd) - longeronMm - 2.5, tailMount.stab.y - tailMount.tS / 2 - 2.5);
  const yBot = dEnd.zc - dEnd.h / 2 + longeronMm + 2.5;
  const avail = yTop - yBot;
  if (avail < 7) return null;
  const y1 = yTop;
  const y0 = Math.max(yBot, y1 - Math.min(22, avail));
  return { y0, y1, lengthMm: 26 };
}

export function buildFuseSides(
  cfg: PlaneConfig,
  foil: ReturnType<typeof generateAirfoil>,
  slots: FormerSlot[],
  stations: { x: number; t: number }[],
  longeronMm: number,
  bands: SideBand[] = []
): StructuralPart[] {
  const ts = getFuseSideThickness(cfg);
  if (!ts) return [];
  const dev = developSide(cfg, ts);

  // Developed outline: top edge nose → tail, bottom edge tail → nose (v = world Y)
  const top: Vec2[] = [];
  const bot: Vec2[] = [];
  // Chamfered Cessna: the wall stops behind the cabin, unless the tail is a frame (the wall runs on as its band)
  const sideEndX = cfg.planeType === 'cessna172_chamfer' && !getFuseFrame(cfg) ? getCessnaStations(cfg).rearStepEnd + 3 : Infinity;
  const sideXs = dev.xs.filter((x) => x <= sideEndX);
  if (Number.isFinite(sideEndX) && (sideXs.length === 0 || sideXs[sideXs.length - 1] < sideEndX - 0.1)) sideXs.push(sideEndX);
  // Frame tail box: the band wall ends square on the box front, where the box's full-height wall starts
  const boxX0 = getFrameTailBox(cfg)?.x0;
  if (boxX0 != null) {
    const i = sideXs.findIndex((x) => x > boxX0 - 0.05);
    if (i > 0) sideXs.splice(i, sideXs.slice(i).filter((x) => x < boxX0 + 0.05).length, boxX0, boxX0 + 0.002);
  }
  sideXs.forEach((x) => {
    top.push([dev.uAt(x), getSideWallTopY(cfg, x)]);
    bot.push([dev.uAt(x), getSideWallBotY(cfg, x)]);
  });
  let outline = cleanLoop([...top, ...bot.reverse()]);
  const holes: PartHole[] = [];

  // Wing interface on the fuselage side wall:
  // - Plug-in wing halves (uRoot > 0, every mount): the wall stays SOLID so root rib R0 bears flat on
  //   it (the body follows the root airfoil on high/low wings, so the wall backs the whole rib); only
  //   the joiner, spars, anti-rotation pin and servo lead pass through.
  // - No root ribs at the sides (uRoot === 0): cut a saddle so a one-piece wing seats in it.
  const halfSpan = Math.max(1, cfg.wingspan / 2);
  const uRoot = getWingRootU(cfg);
  const uSide = uRoot > 0 ? uRoot : Math.min(0.5, (cfg.fuseWidth / 2) / halfSpan);
  const sideSt = getWingStation3D(cfg, uSide, 1, null, false);

  if (uRoot === 0) {
    const upper = [...(foil.upper as Vec2[])].sort((a, b) => a[0] - b[0]);
    const lower = [...(foil.lower as Vec2[])].sort((a, b) => b[0] - a[0]);
    const wingLoop = cleanLoop(
      [...upper, ...lower].map(([fx, fy]): Vec2 => {
        const [wx, wy] = airfoilPointToWorld(fx, fy, sideSt);
        return [dev.uAt(wx), wy];
      })
    );
    if (wingLoop.length >= 3) {
      const cut = subtractPolygon(outline, offsetPolygonRobust(wingLoop, 0.5));
      if (cut.outline.length >= 3) {
        outline = cut.outline;
        for (const h of cut.holes) if (h.length >= 3) holes.push(polyHole(h, 'WING_SADDLE'));
      }
    }
  } else {
    // Solid side wall (the root rib glues flat to its outer face). Everything that runs *through* the
    // wall is cut by subtracting its real section, so a part that crosses the wall's top or bottom edge
    // (common on a high wing sitting on the fuselage) becomes an open notch instead of an uncuttable hole.
    const cuts: Vec2[][] = [];
    const ring = (cu: number, cv: number, w: number, h: number, round: boolean): Vec2[] =>
      round
        ? Array.from({ length: 20 }, (_, k): Vec2 => [cu + (w / 2) * Math.cos((k * Math.PI) / 10), cv + (h / 2) * Math.sin((k * Math.PI) / 10)])
        : [
            [cu - w / 2, cv - h / 2],
            [cu + w / 2, cv - h / 2],
            [cu + w / 2, cv + h / 2],
            [cu - w / 2, cv + h / 2],
          ];
    const upperC = foil.upper as Vec2[];
    const lowerC = foil.lower as Vec2[];
    // Flying wing on the joiner tube: the spars stop at R0; the tube and the lock tab cross the wall
    const jt = getWingJoinTube(cfg);
    if (jt) {
      cuts.push(ring(dev.uAt(jt.x), jt.yc, jt.hole, jt.hole, true));
      const tl = getTubeLock(cfg);
      if (tl) cuts.push(ring(dev.uAt(tl.x), tl.yc, tl.t + SLOT_CLEARANCE_MM, tl.h + SLOT_CLEARANCE_MM, false));
    }
    for (const sp of jt ? [] : cfg.spars) {
      if (!sp.enabled) continue;
      const fx = sp.posPercent / 100;
      const sh = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const mount = sp.mount ?? 'through';
      // Spar centre in chord units, matching how the ribs hold it (hole at mid-camber, or flush cap)
      const fy =
        mount === 'top'
          ? vAt(upperC, fx) - sh / 2 / sideSt.chord
          : mount === 'bottom'
            ? vAt(lowerC, fx) + sh / 2 / sideSt.chord
            : getAirfoilMidAndHeightAt(foil, fx).midZ;
      const [wx, wy] = airfoilPointToWorld(fx, fy, sideSt);
      cuts.push(ring(dev.uAt(wx), wy, sp.sizeMm + SLOT_CLEARANCE_MM, sh + SLOT_CLEARANCE_MM, sp.shape === 'round'));
    }
    // Dihedral joiner crosses the wall when it is longer than the fuselage is wide
    const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
    const ribZs = Array.from({ length: halfRibs + 1 }, (_, i) => getWingStation3D(cfg, getWingRibU(cfg, i, halfRibs), 1, null, false).z);
    const joiner = planJoiner(cfg, foil, ribZs);
    const jd = getFuseDimsAtX(cfg, joiner.x);
    const zWall = jd.w / 2 - ts / 2;
    if (joiner.halfL > zWall && !getSparJoin(cfg) && !jt) {
      cuts.push(ring(dev.uAt(joiner.x), joiner.yAt(zWall), joiner.thickness + SLOT_CLEARANCE_MM, joiner.height + SLOT_CLEARANCE_MM, false));
    }
    // Wing-lock tab slot (the tab runs inboard through the wall to its M3 bolt)
    const lock = getWingLockTab(cfg, foil);
    if (lock) {
      cuts.push(ring(dev.uAt(lock.x), lock.yAt(dev.zAt(lock.x)), lock.thickness + SLOT_CLEARANCE_MM, lock.height + SLOT_CLEARANCE_MM, false));
    }
    for (const c of cuts) {
      const res = subtractPolygon(outline, c);
      if (res.outline.length >= 3) {
        outline = res.outline;
        for (const h of res.holes) if (h.length >= 3) holes.push(polyHole(h, 'SPAR_HOLES'));
      }
    }
    // Anti-rotation pin of the plug-in half: its axis (R1 → R0) carried on to the wall's mid-plane
    const pin = getWingPin(cfg, foil);
    if (pin) {
      const p0 = pin.at(pin.uR0, 1);
      const d = p0.clone().sub(pin.at(pin.uR1, 1));
      const q = p0.clone().addScaledVector(d, (dev.zAt(p0.x) - p0.z) / d.z);
      const ph: PartHole = { shape: 'round', cx: dev.uAt(q.x), cy: q.y, w: pin.dia + SLOT_CLEARANCE_MM, h: pin.dia + SLOT_CLEARANCE_MM, layer: 'WING_PIN' };
      if (holeInside(ph, outline)) holes.push(ph);
    }
    // Servo lead pass-through (Ø10 mm) aligned with R0's open mid-spar bay; nudge along the bay
    // if the midpoint is occupied by the joiner, lock tab, or a former slot so the wall always passes
    // the servo plug through cleanly.
    const sparFracs = cfg.spars.filter((sp) => sp.enabled).map((sp) => sp.posPercent / 100).sort((a, b) => a - b);
    const baseWireFx = sparFracs.length >= 2 ? (sparFracs[0] + sparFracs[1]) / 2 : 0.48;
    const minWireFx = sparFracs.length >= 2 ? sparFracs[0] + 0.05 : 0.25;
    const maxWireFx = sparFracs.length >= 2 ? sparFracs[1] - 0.05 : 0.72;
    for (const dfx of [0, 0.06, -0.06, 0.12, -0.12, 0.18, -0.18]) {
      const wireFx = baseWireFx + dfx;
      if (wireFx < minWireFx || wireFx > maxWireFx) continue;
      const [wxW, wyW] = airfoilPointToWorld(wireFx, getAirfoilMidAndHeightAt(foil, wireFx).midZ, sideSt);
      const wire: PartHole = { shape: 'round', cx: dev.uAt(wxW), cy: wyW, w: 10, h: 10, layer: 'SERVO_LEAD' };
      if (holeInside(wire, outline) && holes.every((h) => Math.hypot(h.cx - wire.cx, h.cy - wire.cy) > (h.w + wire.w) / 2 + 2)) {
        holes.push(wire);
        break;
      }
    }
  }

  // Root airfoil section on the wall (developed u, world Y): R0 glues to the wall inside it
  const rootLoop = rootLoopOnWall(foil, sideSt, dev);
  const v2Cabin = getV2CabinPlan(cfg, dev, rootLoop);
  if (v2Cabin) {
    // Cessna 172 v2: the windshield's clear plastic wraps round to the front window post (as on the full
    // size), so the wall ahead of the post is open above the deck line. Only R0's patch (plus a margin)
    // stays, as the roof lip the rib glues to.
    let notch = [rectUV(v2Cabin.uNotch0 - 5, v2Cabin.uPost, v2Cabin.deckY, 1e3)];
    if (v2Cabin.rootKeep.length >= 3) notch = notch.flatMap((pc) => subtractPolygonAll(pc, v2Cabin.rootKeep));
    for (const pc of notch) {
      if (pc.length < 3 || polyAreaCentroid(pc).area < 1) continue;
      const res = subtractPolygon(outline, pc);
      if (res.outline.length >= 3) outline = res.outline;
    }
    // Rounded inside corners at the post: under the roof lip and at the deck line
    const r = V2_NOTCH_R_MM;
    const u1 = v2Cabin.uPost;
    const lipAt = (u: number) => {
      const vs: number[] = [];
      const k = v2Cabin.rootKeep;
      for (let i = 0; i < k.length; i++) {
        const [ua, va] = k[i];
        const [ub, vb] = k[(i + 1) % k.length];
        if ((ua - u) * (ub - u) <= 0 && ua !== ub) vs.push(va + ((u - ua) / (ub - ua)) * (vb - va));
      }
      return vs.length ? Math.min(...vs) : null;
    };
    /** Material filling the corner at (u1, cv) between the post and an edge running forward (sv: side the notch is on). */
    const fillet = (cv: number, sv: 1 | -1): Vec2[] => [
      [u1 + 0.5, cv - sv * 0.5],
      ...Array.from({ length: 9 }, (_, j): Vec2 => {
        const a = (Math.PI / 2) * (j / 8);
        return [u1 - r + r * Math.cos(a), cv + sv * r - sv * r * Math.sin(a)];
      }),
      [u1 - r, cv - sv * 0.5],
    ];
    const lips = [lipAt(u1 - r), lipAt(u1)].filter((v): v is number => v !== null);
    const corners: Vec2[][] = [fillet(v2Cabin.deckY, 1)];
    if (lips.length) corners.push(fillet(Math.max(...lips), -1));
    for (const f of corners) {
      const loop = cleanLoop(f);
      if (loop.length >= 3) outline = unionPolygons(outline, [loop]);
    }
  }

  for (const s of slots) {
    // A slot at the wall's end (the firewall's tabs) is an open notch in the edge
    const u0 = dev.uAt(s.x) - (s.t + SLOT_CLEARANCE_MM) / 2;
    if (u0 < 1) {
      const v0 = s.yc - (s.h + SLOT_CLEARANCE_MM) / 2;
      const v1 = s.yc + (s.h + SLOT_CLEARANCE_MM) / 2;
      const u1 = u0 + s.t + SLOT_CLEARANCE_MM;
      const res = subtractPolygon(outline, [[-5, v0], [u1, v0], [u1, v1], [-5, v1]]);
      if (res.outline.length >= 3) outline = res.outline;
      continue;
    }
    holes.push({
      shape: 'square',
      cx: dev.uAt(s.x),
      cy: s.yc,
      w: s.t + SLOT_CLEARANCE_MM,
      h: s.h + SLOT_CLEARANCE_MM,
      layer: s.layer ?? 'FORMER_SLOT',
    });
  }

  // Optional puzzle-joint split stations along the side wall (built-up tailed fuselages).
  // The tail joint snaps directly onto the cabin-end former (e.g. F6 at cs.rearStepEnd) so both
  // Cabin and Tail halves bite onto the former's tab, locked above & below by dovetail teeth.
  const splitCfg = cfg.fuseSideSplit?.enabled && cfg.hasTail !== false ? cfg.fuseSideSplit : null;
  const doorSpan = getBatteryDoorSpanX(cfg);
  const splitStations: PuzzleSplitStation[] = [];
  if (splitCfg) {
    const uMaxWall = dev.uAt(dev.xs[dev.xs.length - 1]);
    const formerUs = stations.map((st) => ({ st, u: dev.uAt(st.x), half: st.t / 2 + 12 }));
    const doorU0 = doorSpan ? dev.uAt(doorSpan.x0) - 14 : Infinity;
    const doorU1 = doorSpan ? dev.uAt(doorSpan.x1) + 14 : -Infinity;
    const isSafeU = (u: number) =>
      u > 45 &&
      u < uMaxWall - 45 &&
      formerUs.every((f) => Math.abs(u - f.u) > f.half) &&
      !(u >= doorU0 && u <= doorU1);
    const pickSafeU = (targetU: number): number | null => {
      for (let d = 0; d <= 140; d += 2) {
        for (const sgn of d === 0 ? [1] : [1, -1]) {
          const cand = targetU + sgn * d;
          if (isSafeU(cand)) return cand;
        }
      }
      return null;
    };
    const csSplit = isCessnaKit(cfg) ? getCessnaStations(cfg) : null;
    const tailTargetX = csSplit ? csSplit.rearStepEnd : cfg.wingOffsetX + cfg.rootChord + 28;
    const uTailTarget = dev.uAt(Math.min(dev.xs[dev.xs.length - 1] - 60, tailTargetX));

    // Prefer centering the tail seam directly on the former nearest tailTargetX (e.g. F6)
    const bestFormer = formerUs
      .filter((f) => f.u > 55 && f.u < uMaxWall - 55 && !(f.u >= doorU0 && f.u <= doorU1))
      .sort((a, b) => Math.abs(a.u - uTailTarget) - Math.abs(b.u - uTailTarget))[0];

    let tailStation: PuzzleSplitStation | null = null;
    if (bestFormer && Math.abs(bestFormer.u - uTailTarget) < 60) {
      const fSlot = holes.find((h) => h.layer === 'FORMER_SLOT' && Math.abs(h.cx - bestFormer.u) < 2);
      tailStation = {
        u: bestFormer.u,
        formerSlot: fSlot
          ? { vBot: fSlot.cy - fSlot.h / 2, vTop: fSlot.cy + fSlot.h / 2, w: fSlot.w }
          : undefined,
      };
    } else {
      const uTail = pickSafeU(uTailTarget);
      if (uTail !== null) tailStation = { u: uTail };
    }

    if (splitCfg.mode === '3piece') {
      // Prefer centering the Nose-to-Cabin seam directly on the front cabin pillar former (F3)
      const uNoseTarget = v2Cabin ? v2Cabin.uPost : dev.uAt(Math.max(cfg.noseLength + 12, cfg.wingOffsetX - 18));
      const doorEdge = doorSpan ? dev.uAt(doorSpan.x0) - 4 : Infinity;
      const bestNoseFormer = formerUs
        .filter((f) => f.u > 55 && f.u < (tailStation ? tailStation.u - 75 : uMaxWall - 55) && f.u <= doorEdge)
        .sort((a, b) => Math.abs(a.u - uNoseTarget) - Math.abs(b.u - uNoseTarget))[0];

      if (bestNoseFormer && Math.abs(bestNoseFormer.u - uNoseTarget) < 60) {
        const fSlot = holes.find((h) => h.layer === 'FORMER_SLOT' && Math.abs(h.cx - bestNoseFormer.u) < 2);
        splitStations.push({
          u: bestNoseFormer.u,
          formerSlot: fSlot
            ? { vBot: fSlot.cy - fSlot.h / 2, vTop: fSlot.cy + fSlot.h / 2, w: fSlot.w }
            : undefined,
        });
      } else {
        const uNose = pickSafeU(uNoseTarget);
        if (uNose !== null && (tailStation === null || tailStation.u - uNose >= 75)) {
          splitStations.push({ u: uNose });
        }
      }
    }
    if (tailStation !== null) splitStations.push(tailStation);
    splitStations.sort((a, b) => a.u - b.u);
  }
  // Frame body with a ply tail box: the main wall ends on the box front former and the box's own ply wall carries on to the
  // tail post, joined by a dovetail seam centred on that former (both pieces bite its tab)
  const tailBox = getFrameTailBox(cfg);
  const tailBoxU = tailBox ? dev.uAt(tailBox.x0) : null;
  if (tailBoxU !== null && splitStations.every((st) => Math.abs(st.u - tailBoxU) > 30)) {
    const fSlot = holes.find((h) => h.layer === 'FORMER_SLOT' && Math.abs(h.cx - tailBoxU) < 2);
    splitStations.push({ u: tailBoxU, formerSlot: fSlot ? { vBot: fSlot.cy - fSlot.h / 2, vTop: fSlot.cy + fSlot.h / 2, w: fSlot.w } : undefined });
    splitStations.sort((a, b) => a.u - b.u);
  }

  // The openings differ per side only where the v2 battery door replaces the right cabin windows, so
  // they are cut by one function run per wall.
  type DoorCut = { du0: number; du1: number; dv0: number; dv1: number; sill: number };
  const shelfPlan = getBatteryShelfPlan(cfg);
  const cutOpenings = (
    holes: PartHole[],
    doorSpanArg: { x0: number; x1: number } | null,
    flipVaX = false,
  ): DoorCut | null => {
    const shelfTop = shelfPlan ? shelfPlan.yTop : null;
    let door: DoorCut | null = null;
    // Truss openings in every bay except the nose bay behind the firewall (motor loads) and the tail bay
    // at the tail post (stab, fin and the tail-surface hinges bear there, solid sheet is stiffer): the sheet
    // keeps a frame along the longerons and around each former, plus one diagonal per bay. Diagonals
    // alternate direction (Warren truss), so neighbouring bays' diagonals meet at the same former.
    // Solid where something bears on the wall: the wing root (R0 glues to it, and the joiner, spars,
    // pin and lock tab pass through) and around every tab slot (formers, servo tray).
    const keep: Vec2[][] = splitStations.map((st) => rectUV(st.u - PUZZLE_KEEP_HALF_MM, st.u + PUZZLE_KEEP_HALF_MM, -1e4, 1e4));
    const rootKeep: Vec2[] = v2Cabin ? v2Cabin.rootKeep : rootLoop.length >= 3 ? offsetPolygonRobust(rootLoop, 6) : [];
    if (rootKeep.length >= 3) keep.push(rootKeep);
    // Flying wing pod: R0 only needs a glue rim, not the whole airfoil solid; the lattice runs on behind
    // it, clear of every hole through the wall (joiner, pin, lock tab, wires)
    const podLattice = cfg.hasTail === false;
    const rootInner: Vec2[] = podLattice && !v2Cabin && rootLoop.length >= 3 ? offsetPolygonRobust(rootLoop, -6) : [];
    if (podLattice)
      for (const h of holes) {
        const m = 5;
        keep.push(h.points ? offsetPolygonRobust(h.points, m) : rectUV(h.cx - h.w / 2 - m, h.cx + h.w / 2 + m, h.cy - h.h / 2 - m, h.cy + h.h / 2 + m));
      }
    for (const sl of slots) {
      const cu = dev.uAt(sl.x);
      const m = 5;
      keep.push([
        [cu - sl.t / 2 - m, sl.yc - sl.h / 2 - m],
        [cu + sl.t / 2 + m, sl.yc - sl.h / 2 - m],
        [cu + sl.t / 2 + m, sl.yc + sl.h / 2 + m],
        [cu - sl.t / 2 - m, sl.yc + sl.h / 2 + m],
      ]);
    }
    for (const b of bands) keep.push(rectUV(dev.uAt(b.x0) - 1, dev.uAt(b.x1) + 1, b.y0 - 5, b.y1 + 5));
    const frameV = longeronMm + 5;
    // Nothing above the frame line under the wall's top edge. Each sample takes the lowest of its
    // neighbours, so the line never rises above the true edge between samples, even where the low
    // Cessna wall steps up at the wing.
    const wallTops = dev.xs.map((x) => getSideWallTopY(cfg, x) - frameV);
    const topKeep: Vec2[] = [
      ...dev.us.map((u, k): Vec2 => [u, Math.min(...wallTops.slice(Math.max(0, k - 1), k + 2))]),
      [dev.us[dev.us.length - 1], 1e4],
      [dev.us[0], 1e4],
    ];
    keep.push(topKeep);
    const edgeAt = (x: number) => ({ top: getSideWallTopY(cfg, x) - frameV, bot: getSideWallBotY(cfg, x) + frameV });
    const diagW = Math.max(5, longeronMm + 2);
    // Cessna kit: scale door and rear windows under the wing instead of a truss, framed by solid sheet;
    // the bays under the windshield and under the roofline drop behind the cabin stay solid.
    const cs = isCessnaKit(cfg) ? getCessnaStations(cfg) : null;
    const sillAt = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return d.zc - d.h * 0.08;
    };
    const addWindow = (win: Vec2[]) => {
      let pieces = [win];
      for (const kz of keep) pieces = pieces.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, kz) : []));
      for (const pc of pieces) {
        const w = roundCorners(pc, 3);
        if (w.length >= 3 && polyAreaCentroid(w).area > 250) holes.push(polyHole(w, 'LIGHTENING_HOLES'));
      }
    };
    // Cessna 172 v2 (experimental copy): a lighter wall. The bay behind the cabin gets a truss like the
    // rear bays, and the solid panels (nose bay, under the windshield, below the window sills) get
    // rounded-rectangle lightening windows, as on a ply cabin side.
    const isFoamBox = cfg.planeType === 'cessna172_foam';
    const isChamferCessna = cfg.planeType === 'cessna172_chamfer';
    const v2 =
      cfg.planeType === 'cessna172_v2' ||
      cfg.planeType === 'cessna172_chamfer_deck' ||
      isChamferCessna ||
      cfg.planeType === 'piper_j3' ||
      isFoamBox;
    const panelRegions: [number, number, number, number][] = [];
    const frameCfg = getFuseFrame(cfg);
    const sorted = [...stations].sort((a, b) => a.x - b.x);
    // Frame band bays behind the cabin (the last bay, at the tail post / in the tail box, stays solid)
    const frameBayIdx = frameCfg ? sorted.map((_, i) => i).filter((i) => i + 2 < sorted.length && sorted[i].x >= getFuseFrameStartX(cfg) - 1) : [];
    if (v2 && !isFoamBox && cs && sorted.length > 2) {
      // Nose bay: keep a 25 mm solid band behind the firewall (motor and nose-gear loads), holes behind it
      const [fw, f1] = sorted;
      const xa = dev.xAt(dev.uAt(fw.x) + fw.t / 2 + 25);
      const xb = dev.xAt(dev.uAt(f1.x) - f1.t / 2 - 7);
      if (xb - xa > 15) {
        const e = Array.from({ length: 5 }, (_, j) => edgeAt(xa + ((xb - xa) * j) / 4));
        panelRegions.push([dev.uAt(xa), dev.uAt(xb), Math.max(...e.map((q) => q.bot)), Math.min(...e.map((q) => q.top))]);
      }
    }
    const nCabin0 = holes.length;
    if (v2Cabin && cs) {
      // Cessna 172 v2 cabin, after the full-size side view: a rectangular front (door) window, a post,
      // then the teardrop rear window running back past the wing TE to the bulkhead behind it; a big
      // opening under each window, a solid band at the floor. The cabin-end former crosses the rear
      // window (seen through it like the full size's rear bulkhead); the openings below stop at it.
      const { uf0, uf1, ur0, ur1, sill, head } = v2Cabin;
      const doorCut =
        doorSpanArg && shelfTop !== null
          ? { du0: dev.uAt(doorSpanArg.x0), du1: dev.uAt(doorSpanArg.x1), dv0: shelfTop + 6, dv1: head, sill }
          : null;
      if (doorCut && doorCut.dv1 - doorCut.dv0 > 30 && doorCut.du1 - doorCut.du0 > 60) {
        // Battery door (right wall): it replaces the windows and openings it overlaps
        holes.push(polyHole(roundCorners(rectUV(doorCut.du0, doorCut.du1, doorCut.dv0, doorCut.dv1), 3), 'DOOR'));
        door = doorCut;
      }
      // A solid zone that only nicks a rectangle's top or bottom edge (a slot surround a few mm into it)
      // moves that edge instead, so the opening stays a clean rectangle
      const fitRect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => {
        for (const kz of keep) {
          const us = kz.map(([u]) => u);
          const vs = kz.map(([, v]) => v);
          if (Math.max(...us) <= u0 || Math.min(...us) >= u1 || Math.max(...us) - Math.min(...us) > 60) continue;
          const lo = Math.min(...vs);
          const hi = Math.max(...vs);
          if (lo < v1 && lo > v1 - 8 && hi > v1) v1 = lo;
          if (hi > v0 && hi < v0 + 8 && lo < v0) v0 = hi;
        }
        return rectUV(u0, u1, v0, v1);
      };
      const clearOf = (pcs: Vec2[][], zones: Vec2[][]) =>
        zones.reduce((acc, z) => acc.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, z) : [])), pcs);
      const doorZone = door ? [rectUV(door.du0 - DOOR_WEB_MM, door.du1 + DOOR_WEB_MM, door.dv0 - DOOR_WEB_MM, 1e3)] : [];
      // Front window and teardrop rear window
      const n = 24;
      const tipV = sill + 0.4 * (head - sill);
      const tear: Vec2[] = [
        ...Array.from({ length: n + 1 }, (_, k): Vec2 => [ur0 + ((ur1 - ur0) * k) / n, sill + (tipV - sill) * (k / n) ** 1.6]),
        ...Array.from({ length: n }, (_, k): Vec2 => {
          const t = 1 - (k + 1) / n;
          return [ur0 + (ur1 - ur0) * t, t <= 0.45 ? head : head - (head - tipV) * ((t - 0.45) / 0.55) ** 2];
        }),
      ];
      for (const w of clearOf([fitRect(uf0, uf1, sill, head), tear], doorZone)) addWindow(w);
      // Openings under the windows, split at any former they cross
      const lowTop = sill - V2_SILL_WEB_MM;
      const lowBot = -cfg.fuseHeight * 0.288;
      if (!isFoamBox && lowTop - lowBot > 15) {
        const posts = stations
          .filter((st) => dev.uAt(st.x) > uf0 && dev.uAt(st.x) < ur1)
          .map((st) => rectUV(dev.uAt(st.x) - st.t / 2 - 5, dev.uAt(st.x) + st.t / 2 + 5, -1e3, 1e3));
        for (const w of clearOf([fitRect(uf0, uf1, lowBot, lowTop), fitRect(ur0, ur1, lowBot, lowTop)], [...posts, ...doorZone])) addWindow(w);
      }
      // The truss of the bay behind the cabin keeps a web round the rear window's tip
      for (const h of holes.slice(nCabin0)) if (h.points) keep.push(offsetPolygonRobust(h.points, 6));
    }
    // Start at i = 0 (nose bay) unless v2 && cs already cuts rounded lightening windows there.
    // On single_tractor, keep a 20 mm solid band behind the front firewall for motor & nose-gear loads.
    const startBay = v2 && cs ? 1 : 0;
    let tailVaPlaced = false;
    let tailBoomVaPlaced = false;
    let tailBoomSeen = 0;
    let tailTrussSeen = 0;
    for (let i = startBay; i + 2 < sorted.length; i++) {
      if (isFoamBox) continue;
      const a = sorted[i];
      const b = sorted[i + 1];
      if (isChamferCessna && cs && b.x > cs.rearStepEnd + 1 && !getFuseFrame(cfg)) continue;
      const frontMargin = i === 0 && cfg.propulsion.mode === 'single_tractor' ? 20 : 7;
      const x0 = dev.xAt(dev.uAt(a.x) + a.t / 2 + frontMargin);
      const x1 = dev.xAt(dev.uAt(b.x) - b.t / 2 - 7);
      if (x1 - x0 < 15) continue;
      // Frame body behind the cabin: the wall is only the narrow band between the corner caps (no longerons).
      // Each bay gets an X brace (four triangular openings), the middle one the VA motif instead when chosen
      // (VA / VAVA / VAVAVA by bay length); 4 mm of sheet along the edges
      if (frameCfg && a.x >= getFuseFrameStartX(cfg) - 1) {
        const m = 4;
        const fx = Array.from({ length: 5 }, (_, j) => x0 + ((x1 - x0) * j) / 4);
        const bay: Vec2[] = [
          ...fx.map((x): Vec2 => [dev.uAt(x), getSideWallBotY(cfg, x) + m]),
          ...fx.map((x): Vec2 => [dev.uAt(x), getSideWallTopY(cfg, x) - m]).reverse(),
        ];
        let free: Vec2[][] = [bay];
        // (the 4 mm edge margin replaces the longeron frame line)
        for (const kz of keep) if (kz !== topKeep) free = free.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, kz) : []));
        const largest = free.sort((p, q) => polyAreaCentroid(q).area - polyAreaCentroid(p).area)[0];
        if (!largest || largest.length < 3) continue;
        // (bounding boxes from the points: a poly hole's cx/cy is its centroid, not its box centre)
        const box = (h: PartHole) => {
          if (!h.points) return [h.cx - h.w / 2, h.cx + h.w / 2, h.cy - h.h / 2, h.cy + h.h / 2];
          const us = h.points.map(([u]) => u);
          const vs = h.points.map(([, v]) => v);
          return [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
        };
        const clear = (h: PartHole) => {
          const [hu0, hu1, hv0, hv1] = box(h);
          return holes.every((o) => {
            if (o.layer === 'LIGHTENING_HOLES') return true;
            const [ou0, ou1, ov0, ov1] = box(o);
            return hu1 + 3 < ou0 || hu0 - 3 > ou1 || hv1 + 3 < ov0 || hv0 - 3 > ov1;
          });
        };
        const isMid = frameBayIdx.length > 0 && i === frameBayIdx[Math.floor((frameBayIdx.length - 1) / 2)];
        if (isMid && cfg.lighteningMotif === 'va' && cfg.hasTail !== false) {
          const va = buildVaHolesInBay(polyHole(largest, 'LIGHTENING_HOLES'), { flipX: flipVaX });
          if (va && va.every((vh) => holeInside(vh, outline) && clear(vh))) {
            holes.push(...va);
            continue;
          }
        }
        // X brace: 4 mm diagonals corner to corner across the free bay
        const us = largest.map(([u]) => u);
        const vs = largest.map(([, v]) => v);
        const [ua, ub, va0, vb] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
        const bar = (p: Vec2, q: Vec2): Vec2[] => {
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
          const [nx, ny] = [(-(q[1] - p[1]) / len) * 2, ((q[0] - p[0]) / len) * 2];
          const [dx, dy] = [((q[0] - p[0]) / len) * 10, ((q[1] - p[1]) / len) * 10];
          return [
            [p[0] - dx + nx, p[1] - dy + ny],
            [q[0] + dx + nx, q[1] + dy + ny],
            [q[0] + dx - nx, q[1] + dy - ny],
            [p[0] - dx - nx, p[1] - dy - ny],
          ];
        };
        // (a long bay gets a row of X cells, each about twice as long as it is high)
        const cells = Math.max(1, Math.round((ub - ua) / (2 * (vb - va0))));
        const bars: Vec2[][] = [];
        for (let c = 0; c < cells; c++) {
          const [c0, c1] = [ua + ((ub - ua) * c) / cells, ua + ((ub - ua) * (c + 1)) / cells];
          bars.push(bar([c0, va0], [c1, vb]), bar([c0, vb], [c1, va0]));
        }
        let tri: Vec2[][] = [largest];
        for (const br of bars) tri = tri.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, br) : []));
        for (const pc of tri) {
          const r = roundCorners(pc, 1.5);
          if (r.length < 3 || polyAreaCentroid(r).area < 25) continue;
          const h = polyHole(r, 'LIGHTENING_HOLES');
          if (holeInside(h, outline) && clear(h)) holes.push(h);
        }
        continue;
      }
      // Follow the (tapering) top and bottom edges with a few intermediate points
      const k = 4;
      const xs = Array.from({ length: k + 1 }, (_, j) => x0 + ((x1 - x0) * j) / k);
      const e = xs.map(edgeAt);
      if (Math.min(...e.map((q) => q.top - q.bot)) < 15) continue;
      const mid = (a.x + b.x) / 2;
      if (v2Cabin && cs && mid > cs.wingStart && mid < cs.cabinEnd) continue; // cut above
      if (cs && !v2 && mid > cs.cabinEnd && mid < cs.rearStepEnd) continue; // solid behind the cabin
      // Trainer v2: the cabin under the wing stays a full box (solid sheet, no truss openings): the wing,
      // struts, gear and battery all bear there
      if (!cs && isV2BoxKit(cfg) && mid > cfg.wingOffsetX - 40 && mid < cfg.wingOffsetX + cfg.rootChord) continue;
      if (cs && b.x > cs.cowlEnd + 1 && a.x < cs.wingStart - 1) {
        // Solid under the windshield (cabin front, highly loaded); v2 only cuts lightening windows in it
        if (v2) panelRegions.push([dev.uAt(x0), dev.uAt(x1), Math.max(...e.map((q) => q.bot)), Math.min(...e.map((q) => q.top))]);
        continue;
      }
      if (cs && mid > cs.wingStart && mid < cs.cabinEnd) {
        // Door / rear cabin window: a plain rectangle from the sill up to a straight head under the wing
        // root, solid sheet all round it (the frame and the panel below the sill carry the cabin loads)
        const u0 = dev.uAt(x0);
        const u1 = dev.uAt(x1);
        const sill = Math.max(...xs.map((x, j) => Math.max(e[j].bot, sillAt(x))));
        const underWing = rootKeep.filter(([u]) => u >= u0 - 2 && u <= u1 + 2).map(([, v]) => v);
        const head = Math.min(...e.map((q) => q.top), ...(underWing.length ? [Math.min(...underWing) - 4] : []));
        // Battery door (right wall of v2): the whole bay side opens instead of the two windows
        if (doorSpanArg && shelfTop !== null) {
          const du0 = dev.uAt(doorSpanArg.x0);
          const du1 = dev.uAt(doorSpanArg.x1);
          // Bottom edge 6 mm above the shelf, so the shelf's tab slots stay in the fixed wall
          const dv0 = shelfTop + 6;
          if (head - dv0 > 30 && du1 - du0 > 60) {
            holes.push(polyHole(roundCorners(rectUV(du0, du1, dv0, head), 3), 'DOOR'));
            door = { du0, du1, dv0, dv1: head, sill };
            // The strip below stays solid: with the door open it is all that carries this cabin side
            continue;
          }
        }
        if (head - sill > 15) {
          // A long bay is split into the door window and the rear window by a solid post
          const post = Math.max(12, frameV * 1.5);
          const split = u1 - u0 > 2 * (head - sill) + post;
          const um = (u0 + u1) / 2;
          const spans: [number, number][] = split ? [[u0, um - post / 2], [um + post / 2, u1]] : [[u0, u1]];
          for (const [a0, a1] of spans) addWindow([[a0, sill], [a1, sill], [a1, head], [a0, head]]);
          // The panel below the sill
          if (v2) panelRegions.push([u0, u1, Math.max(...e.map((q) => q.bot)), sill - 5]);
        }
        continue;
      }
      const pts: Vec2[] = [
        ...xs.map((x, j): Vec2 => [dev.uAt(x), e[j].bot]),
        ...xs.map((x, j): Vec2 => [dev.uAt(x), e[j].top]).reverse(),
      ];
      // VA motif in rear fuselage bays:
      // 1) Behind wing TE (servo-tray / mid-rear bay)
      // 2) First clean truss bay of the tail boom aft of cs.rearStepEnd (left & right tail walls)
      const isRearTailBay = cfg.hasTail !== false && mid > cfg.wingOffsetX + cfg.rootChord;
      const isTailBoomBay = cfg.hasTail !== false && cs !== null && mid > cs.rearStepEnd + 5;
      if (isRearTailBay) tailTrussSeen++;
      if (isTailBoomBay) tailBoomSeen++;
      const wantVaHere =
        cfg.lighteningMotif === 'va' &&
        ((isTailBoomBay && !tailBoomVaPlaced && (tailBoomSeen >= 2 || i + 3 >= sorted.length)) ||
          (isRearTailBay && !isTailBoomBay && !tailVaPlaced && (tailTrussSeen >= 2 || i + 3 >= sorted.length)));
      if (wantVaHere) {
        let freePcs: Vec2[][] = [pts];
        for (const kz of keep) freePcs = freePcs.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, kz) : []));
        const largest = freePcs.sort((p, q) => polyAreaCentroid(q).area - polyAreaCentroid(p).area)[0];
        if (largest && largest.length >= 3) {
          const vaHoles = isTailBoomBay
            ? buildVaBannerInBay(polyHole(largest, 'LIGHTENING_HOLES'), { flipX: flipVaX })
            : buildVaHolesInBay(polyHole(largest, 'LIGHTENING_HOLES'), { flipX: flipVaX });
          if (vaHoles && vaHoles.every((vh) => holeInside(vh, outline))) {
            holes.push(...vaHoles);
            if (isTailBoomBay) tailBoomVaPlaced = true;
            else tailVaPlaced = true;
            continue;
          }
        }
      }
      // Diagonal strut: a band of width diagW from pa to pb (run on past both ends)
      const strutBand = (pa: Vec2, pb: Vec2): Vec2[] => {
        const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        const [dx, dy] = [(pb[0] - pa[0]) / len, (pb[1] - pa[1]) / len];
        const [nx, ny] = [-dy * (diagW / 2), dx * (diagW / 2)];
        const ext = 20;
        return [
          [pa[0] - dx * ext + nx, pa[1] - dy * ext + ny],
          [pb[0] + dx * ext + nx, pb[1] + dy * ext + ny],
          [pb[0] + dx * ext - nx, pb[1] + dy * ext - ny],
          [pa[0] - dx * ext - nx, pa[1] - dy * ext - ny],
        ];
      };
      const struts: Vec2[][] = [];
      if (cfg.hasTail === false) {
        // Flying wing pod: a denser lattice. The bay is split into cells about as long as the wall is
        // tall (a bit less), each braced by an X (both diagonals), with a vertical post between cells
        const u0 = pts[0][0];
        const u1 = pts[k][0];
        const hMean = e.reduce((s2, q) => s2 + (q.top - q.bot), 0) / e.length;
        const cells = Math.max(1, Math.round((u1 - u0) / Math.max(20, 0.7 * hMean)));
        const edgeU = (u: number) => edgeAt(dev.xAt(u));
        for (let c = 0; c < cells; c++) {
          const ca = u0 + ((u1 - u0) * c) / cells;
          const cb = u0 + ((u1 - u0) * (c + 1)) / cells;
          const [ea, eb] = [edgeU(ca), edgeU(cb)];
          struts.push(strutBand([ca, ea.bot], [cb, eb.top]), strutBand([ca, ea.top], [cb, eb.bot]));
          if (c > 0) struts.push(rectUV(ca - diagW / 2, ca + diagW / 2, -1e4, 1e4));
        }
      } else {
        // Warren truss: one diagonal per bay, alternating
        const up = i % 2 === 0;
        struts.push(strutBand([pts[0][0], up ? e[0].bot : e[0].top], [pts[k][0], up ? e[k].top : e[k].bot]));
      }
      let pieces: Vec2[][] = [pts];
      for (const st of struts) pieces = pieces.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, st) : []));
      for (const kz of keep)
        pieces = pieces.flatMap((pc) => {
          if (pc.length < 3) return [];
          // A solid zone wholly inside an opening (a tray slot's surround) would be a loose island: bridge
          // it down to the opening's bottom edge
          if (kz.every((p) => pointInside(p, pc))) {
            const us = kz.map(([u]) => u);
            return subtractPolygonAll(pc, rectUV(Math.min(...us), Math.max(...us), -1e4, Math.max(...kz.map(([, v]) => v))));
          }
          const outside = subtractPolygonAll(pc, kz);
          if (kz !== rootKeep || rootInner.length < 3) return outside;
          // Keep only a rim round the root: add back what lies inside its inset outline
          let inside: Vec2[][] = [pc];
          for (const cut of subtractPolygonAll(pc, rootInner)) inside = inside.flatMap((q) => (q.length >= 3 ? subtractPolygonAll(q, cut) : []));
          return [...outside, ...inside];
        });
      for (const pc of pieces) {
        // Skip slivers: a real opening needs some area and some width
        const ys = pc.map((q) => q[1]);
        const us = pc.map((q) => q[0]);
        if (pc.length >= 3 && polyAreaCentroid(pc).area > 250 && Math.max(...ys) - Math.min(...ys) > 10 && Math.max(...us) - Math.min(...us) > 10) {
          // v2: rounded corners like the formers' openings (no sharp notches at the truss joints)
          const r = isV2BoxKit(cfg) || cfg.hasTail === false ? roundCorners(pc, V2_TRUSS_R_MM) : pc;
          holes.push(polyHole(r.length >= 3 ? r : pc, 'LIGHTENING_HOLES'));
        }
      }
    }

    // Lightening windows: rounded rectangles like the cabin windows. Each panel is rasterised on a 2 mm
    // grid of free cells (clear of every solid zone — wing root, slot surrounds, top frame — and 5 mm
    // from the outline and every other opening); then the largest free rectangle is cut, its
    // surroundings blocked, and so on while big enough ones remain. Only boundary segments near the
    // panel are checked.
    const WEB = 5;
    const CELL = 2;
    const MIN_SIDE = 14;
    const MIN_AREA = 500;
    const MAX_LEN = 60;
    const POST = 8;
    type Seg = [number, number, number, number];
    /** Where a horizontal line at y crosses the polygon's edges (an inside test is then a count). */
    const crossingsAt = (poly: Vec2[], y: number) => {
      const xs: number[] = [];
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
      }
      return xs;
    };
    const insideBy = (xs: number[], x: number) => xs.filter((c) => c > x).length % 2 === 1;
    const nearSegs = (segs: Seg[], x: number, y: number, r: number) =>
      segs.some(([ax, ay, bx, by]) => {
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(x - ax - t * dx, y - ay - t * dy) < r;
      });
    /** Largest all-true rectangle in a boolean grid (row-wise histogram method). */
    const largestRect = (free: boolean[][], nu: number, nv: number) => {
      const hgt = new Array<number>(nu).fill(0);
      let best = { area: 0, i0: 0, i1: -1, j0: 0, j1: -1 };
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) hgt[i] = free[j][i] ? hgt[i] + 1 : 0;
        const stack: number[] = [];
        for (let i = 0; i <= nu; i++) {
          const h = i < nu ? hgt[i] : 0;
          while (stack.length && hgt[stack[stack.length - 1]] >= h) {
            const top = stack.pop()!;
            const left = stack.length ? stack[stack.length - 1] + 1 : 0;
            const area = hgt[top] * (i - left);
            if (area > best.area) best = { area, i0: left, i1: i - 1, j0: j - hgt[top] + 1, j1: j };
          }
          stack.push(i);
        }
      }
      return best;
    };
    for (const [u0, u1, v0, v1] of panelRegions) {
      const nu = Math.floor((u1 - u0) / CELL);
      const nv = Math.floor((v1 - v0) / CELL);
      if (nu * CELL < MIN_SIDE || nv * CELL < MIN_SIDE) continue;
      const m = WEB + CELL;
      const near = ([ax, ay, bx, by]: Seg) =>
        Math.max(ax, bx) >= u0 - m && Math.min(ax, bx) <= u1 + m && Math.max(ay, by) >= v0 - m && Math.min(ay, by) <= v1 + m;
      const segsOf = (poly: Vec2[]) => poly.map((q, i): Seg => [...poly[(i + poly.length - 1) % poly.length], ...q] as Seg).filter(near);
      const keepSegs = keep.flatMap(segsOf);
      const outSegs = segsOf(outline);
      const local = holes.filter((h) => h.cx + h.w / 2 >= u0 - m && h.cx - h.w / 2 <= u1 + m && h.cy + h.h / 2 >= v0 - m && h.cy - h.h / 2 <= v1 + m);
      // A cell is free when its centre is a half-cell diagonal (plus the web) clear of everything, so
      // the cell's whole square is
      const half = CELL * Math.SQRT1_2;
      const localKeep = keep.filter((kz) => kz.some(([x]) => x >= u0 - m) && kz.some(([x]) => x <= u1 + m));
      const free = Array.from({ length: nv }, (_, j) => {
        const y = v0 + CELL * (j + 0.5);
        const outX = crossingsAt(outline, y);
        const keepX = localKeep.map((kz) => crossingsAt(kz, y));
        return Array.from({ length: nu }, (_, i) => {
          const x = u0 + CELL * (i + 0.5);
          return (
            local.every((h) =>
              h.shape === 'round'
                ? Math.hypot(h.cx - x, h.cy - y) >= h.w / 2 + WEB + half
                : Math.hypot(Math.max(0, Math.abs(h.cx - x) - h.w / 2), Math.max(0, Math.abs(h.cy - y) - h.h / 2)) >= WEB + half,
            ) &&
            !nearSegs(keepSegs, x, y, half) &&
            !nearSegs(outSegs, x, y, WEB + half) &&
            insideBy(outX, x) &&
            !keepX.some((xs) => insideBy(xs, x))
          );
        });
      });
      for (let n = 0; n < 4; n++) {
        const r = largestRect(free, nu, nv);
        const w = (r.i1 - r.i0 + 1) * CELL;
        const h = (r.j1 - r.j0 + 1) * CELL;
        if (Math.min(w, h) < MIN_SIDE || w * h < MIN_AREA) break;
        const ra = u0 + r.i0 * CELL;
        const rb = v0 + r.j0 * CELL;
        // A long opening is split by posts so the panel keeps vertical webs
        const k = Math.max(1, Math.ceil((w + POST) / (MAX_LEN + POST)));
        const wk = (w - (k - 1) * POST) / k;
        for (let q = 0; q < k; q++) {
          const a0 = ra + q * (wk + POST);
          const rect: Vec2[] = [[a0, rb], [a0 + wk, rb], [a0 + wk, rb + h], [a0, rb + h]];
          holes.push(polyHole(roundCorners(rect, Math.min(4, Math.min(wk, h) / 4)), 'LIGHTENING_HOLES'));
        }
        // Block the opening and a web around it
        const pad = Math.ceil(WEB / CELL);
        for (let j = Math.max(0, r.j0 - pad); j <= Math.min(nv - 1, r.j1 + pad); j++)
          for (let i = Math.max(0, r.i0 - pad); i <= Math.min(nu - 1, r.i1 + pad); i++) free[j][i] = false;
      }
    }
    return door;
  };

  const cabinZ = dev.zAt(Math.min(cfg.wingOffsetX + cfg.rootChord / 2, dev.xs[dev.xs.length - 1]));
  const material = fuseSideSpec(cfg).material;
  const left = frame(X, Y, Z, new THREE.Vector3(0, 0, cabinZ));
  const right = frame(X, Y, Z, new THREE.Vector3(0, 0, -cabinZ));
  /** Wall-local (u, v, w) → world for the left (+Z) or right (−Z) wall. */
  const wallWarp = (p: THREE.Vector3, side: 1 | -1) => {
    const x = dev.xAt(p.x);
    const dz = side * dev.slope(x);
    const len = Math.hypot(1, dz);
    // w runs along the plan-view normal (+Z-ish on both sides keeps the frame right-handed)
    return new THREE.Vector3(x - (p.z * dz) / len, p.y, side * dev.zAt(x) + p.z / len);
  };
  const makeWalls = (
    id: string,
    label: string,
    wallOutline: Vec2[],
    wallHoles: PartHole[],
    instances: THREE.Matrix4[],
    sides: (1 | -1)[],
  ): StructuralPart[] => {
    if (splitStations.length === 0) {
      return [
        {
          id,
          label,
          kind: 'fuse_side',
          material,
          thicknessMm: ts,
          outline: wallOutline,
          holes: wallHoles,
          // Nominal flat placement (qty and orientation); the real, bent placement is `warp`.
          instances,
          warp: (p, k) => wallWarp(p, sides[k]),
        },
      ];
    }
    const allSegs = splitOutlineWithPuzzleJoints(wallOutline, wallHoles, splitStations);
    // The ply tail box's wall: the piece behind the box front
    const boxSeg = tailBoxU !== null && allSegs.length >= 2 ? allSegs[allSegs.length - 1] : null;
    const segs = boxSeg ? allSegs.slice(0, -1) : allSegs;
    // Lighten the box wall: one rounded opening per bay between its formers, except the last bay (stab, fin,
    // horn and the tail-surface hinges bear there), 8 mm of ply round it and clear of every slot
    if (boxSeg && tailBox) {
      const xs = [tailBox.x0, ...stations.map((st) => st.x).filter((x) => x > tailBox.x0 + 1 && x < tailBox.x1 - 1)];
      for (let b = 0; b + 1 < xs.length; b++) {
        // (clear of the dovetail teeth on the box front)
        const ua = dev.uAt(xs[b]) + (b === 0 ? PUZZLE_KEEP_HALF_MM + 2 : ts / 2 + 8);
        const ub = dev.uAt(xs[b + 1]) - ts / 2 - 8;
        if (ub - ua < 20) continue;
        const [xa, xb] = [dev.xAt(ua), dev.xAt(ub)];
        const loop: Vec2[] = [
          [ua, getSideWallBotY(cfg, xa) + 8],
          [ub, getSideWallBotY(cfg, xb) + 8],
          [ub, getSideWallTopY(cfg, xb) - 8],
          [ua, getSideWallTopY(cfg, xa) - 8],
        ];
        if (Math.min(loop[3][1] - loop[0][1], loop[2][1] - loop[1][1]) < 10) continue;
        const r = roundCorners(loop, 5);
        if (r.length < 3) continue;
        const hole = polyHole(r, 'LIGHTENING_HOLES');
        const clash = boxSeg.holes.some(
          (h) => h.cx + h.w / 2 + 4 > hole.cx - hole.w / 2 && h.cx - h.w / 2 - 4 < hole.cx + hole.w / 2 && h.cy + h.h / 2 + 4 > hole.cy - hole.h / 2 && h.cy - h.h / 2 - 4 < hole.cy + hole.h / 2
        );
        if (!clash) boxSeg.holes.push(hole);
      }
      // A short box (one bay, the stab running along most of it): rounded openings under the stab slot
      // instead, 5 mm of ply round every edge, slot and notch, 5 mm bars between them
      if (!boxSeg.holes.some((h) => h.layer === 'LIGHTENING_HOLES')) {
        const m = 5;
        const ua = dev.uAt(tailBox.x0) + PUZZLE_KEEP_HALF_MM + 2;
        const ub = dev.uAt(tailBox.x1) - ts / 2 - m;
        const inner = offsetPolygonRobust(boxSeg.outline, -m);
        const keepOut = boxSeg.holes.map((h) =>
          offsetPolygonRobust(
            h.points ?? rectUV(h.cx - h.w / 2, h.cx + h.w / 2, h.cy - h.h / 2, h.cy + h.h / 2),
            m
          )
        );
        const vsIn = inner.map(([, v]) => v);
        const hAvg = (Math.max(...vsIn) - Math.min(...vsIn)) / 2;
        const k = Math.max(1, Math.round((ub - ua) / Math.max(25, 1.6 * hAvg)));
        const step = (ub - ua + m) / k;
        for (let j = 0; j < k && inner.length >= 3; j++) {
          let pcs = [clipToBox(inner, ua + j * step, ua + (j + 1) * step - m, -Infinity, Infinity)];
          for (const z of keepOut) pcs = pcs.flatMap((pc) => (pc.length >= 3 && z.length >= 3 ? subtractPolygonAll(pc, z) : pc.length >= 3 ? [pc] : []));
          for (const pc of pcs) {
            if (pc.length < 3) continue;
            const r = roundCorners(pc, 3);
            const loop = r.length >= 3 ? r : pc;
            const vs = loop.map(([, v]) => v);
            if (polyAreaCentroid(loop).area > 80 && Math.max(...vs) - Math.min(...vs) >= 8) boxSeg.holes.push(polyHole(loop, 'LIGHTENING_HOLES'));
          }
        }
      }
    }
    const boxWall: StructuralPart[] = boxSeg
      ? [
          {
            id: `${id}_tailbox`,
            label: `${label} (Ekor Box ply)`,
            kind: 'fuse_side',
            ...resolvePartSpec(cfg, `${id}_tailbox`, FRAME_TAIL_BOX_MATERIAL, getMaterial(FRAME_TAIL_BOX_MATERIAL).thicknessMm),
            outline: boxSeg.outline,
            holes: boxSeg.holes,
            instances,
            warp: (p, k) => wallWarp(p, sides[k]),
          },
        ]
      : [];
    if (segs.length === 1)
      return [
        { id, label, kind: 'fuse_side', material, thicknessMm: ts, outline: segs[0].outline, holes: segs[0].holes, instances, warp: (p, k) => wallWarp(p, sides[k]) },
        ...boxWall,
      ];
    const meta =
      segs.length >= 3
        ? [
            { suf: '_nose', name: 'Hidung', isFront: true },
            { suf: '_mid', name: 'Kabin', isFront: true },
            { suf: '_aft', name: 'Ekor', isFront: false },
          ]
        : [
            { suf: '_fwd', name: 'Depan & Kabin', isFront: true },
            { suf: '_aft', name: 'Ekor', isFront: false },
          ];
    return [
      ...segs.map((seg, idx): StructuralPart => {
      const m = meta[Math.min(idx, meta.length - 1)];
      const segMat = m.isFront && splitCfg?.frontMaterial ? splitCfg.frontMaterial : material;
      const segSpec = resolvePartSpec(cfg, `${id}${m.suf}`, segMat, getMaterial(segMat).thicknessMm);
      return {
        id: `${id}${m.suf}`,
        label: `${label} (${m.name})`,
        kind: 'fuse_side',
        ...segSpec,
        outline: seg.outline,
        holes: seg.holes,
        instances,
        warp: (p, k) => wallWarp(p, sides[k]),
      };
      }),
      ...boxWall,
    ];
  };

  const splitForVa = cfg.lighteningMotif === 'va' && cfg.hasTail !== false;
  const tailClearance = getTailHornClearance(cfg, longeronMm);
  if (!doorSpan && !splitForVa && !tailClearance) {
    cutOpenings(holes, null, false);
    return makeWalls('fuse_side', 'Side Wall Fuselage', outline, holes, [left, right], [1, -1]);
  }
  // Right is −Z (the pilot faces −X with +Y up), so flip VA horizontally on the right wall
  const leftHoles = [...holes];
  cutOpenings(leftHoles, null, false);
  const rightHoles = [...holes];
  const door = cutOpenings(rightHoles, doorSpan, true);
  // Open rear-edge corner notch on the right tail wall below the H-stab so the rudder control horn
  // and pushrod clevis swing clear (paired with a matching right-edge notch on the tail-post former).
  let rightOutline = outline;
  if (tailClearance) {
    const uEnd = dev.uAt(dev.xs[dev.xs.length - 1]);
    let u0 = uEnd - tailClearance.lengthMm;
    for (const h of rightHoles) {
      if (h.layer === 'LIGHTENING_HOLES') continue;
      if (h.cy + h.h / 2 > tailClearance.y0 - 2 && h.cy - h.h / 2 < tailClearance.y1 + 2) {
        const rightEdge = h.cx + h.w / 2 + 4;
        if (rightEdge < uEnd - 10) u0 = Math.max(u0, rightEdge);
      }
    }
    if (uEnd - u0 >= 10) {
      const cut = subtractPolygon(rightOutline, rectUV(u0, uEnd + 5, tailClearance.y0, tailClearance.y1));
      if (cut.outline.length >= 3) rightOutline = cut.outline;
    }
  }
  const out = [
    ...makeWalls('fuse_side', 'Side Wall Fuselage Kiri', outline, leftHoles, [left], [1]),
    ...makeWalls('fuse_side_r', door ? 'Side Wall Fuselage Kanan (pintu baterai)' : 'Side Wall Fuselage Kanan', rightOutline, rightHoles, [right], [-1]),
  ];
  if (door) out.push(...buildBatteryDoor(cfg, door, ts, material, right, (p) => wallWarp(p, -1)));
  return out;
}

const DOOR_GAP_MM = 0.4;
const DOOR_FRAME_MM = 8;
const DOOR_MAGNET_DIA_MM = 6;
/** Magnet block: this much on the fixed wall (between the former and the door), the rest behind the door. */
const DOOR_BLOCK_ON_WALL_MM = 8;
const DOOR_BLOCK_L_MM = 24;
const DOOR_BLOCK_H_MM = 14;

/**
 * Battery door of the Cessna 172 v2: the right wall's cabin bay side, cut out of the wall and hinged
 * along its top edge under the wing (covering film / CA hinges), so it swings up. Two ply blocks glued
 * inside the fixed wall at the door's lower corners overlap the door's inner face: they are its stops,
 * and a disc magnet in each block meets one in the door. The door keeps the cabin windows, framed.
 */
function buildBatteryDoor(
  cfg: PlaneConfig,
  d: { du0: number; du1: number; dv0: number; dv1: number; sill: number },
  ts: number,
  material: MaterialId,
  instance: THREE.Matrix4,
  warp: (p: THREE.Vector3) => THREE.Vector3,
): StructuralPart[] {
  const g = DOOR_GAP_MM;
  const md = DOOR_MAGNET_DIA_MM + 0.2;
  // Magnet centre from the door edge (it sits in the block's overlap behind the door)
  const magU = DOOR_BLOCK_L_MM - DOOR_BLOCK_ON_WALL_MM - DOOR_MAGNET_DIA_MM;
  const magV = DOOR_BLOCK_H_MM / 2;
  const holes: PartHole[] = [
    { shape: 'round', cx: d.du0 + magU, cy: d.dv0 + magV, w: md, h: md, layer: 'MAGNET' },
    { shape: 'round', cx: d.du1 - magU, cy: d.dv0 + magV, w: md, h: md, layer: 'MAGNET' },
  ];
  // Windows: framed all round, above the blocks
  const w0 = d.du0 + DOOR_FRAME_MM;
  const w1 = d.du1 - DOOR_FRAME_MM;
  const wb = Math.max(d.sill, d.dv0 + DOOR_BLOCK_H_MM + 4);
  const wt = d.dv1 - DOOR_FRAME_MM;
  if (wt - wb > 15 && w1 - w0 > 20) {
    const post = 10;
    const split = w1 - w0 > 2 * (wt - wb) + post;
    const wm = (w0 + w1) / 2;
    const spans: [number, number][] = split ? [[w0, wm - post / 2], [wm + post / 2, w1]] : [[w0, w1]];
    for (const [a0, a1] of spans) {
      const win: Vec2[] = [[a0, wb], [a1, wb], [a1, wt], [a0, wt]];
      holes.push(polyHole(roundCorners(win, 3), 'WINDOW'));
    }
    // Lower panel lightening cutouts below the window sill and clear of the bottom magnet blocks
    const lb = d.dv0 + DOOR_BLOCK_H_MM + 1;
    const lt = wb - 6;
    if (lt - lb >= 12) {
      for (const [a0, a1] of spans) {
        const lo: Vec2[] = [[a0, lb], [a1, lb], [a1, lt], [a0, lt]];
        holes.push(polyHole(roundCorners(lo, 3), 'LIGHTENING_HOLES'));
      }
    }
  }
  const panelOutline: Vec2[] = [[d.du0 + g, d.dv0 + g], [d.du1 - g, d.dv0 + g], [d.du1 - g, d.dv1 - g], [d.du0 + g, d.dv1 - g]];
  const panel: StructuralPart = {
    id: 'battery_door',
    label: 'Pintu Baterai Kanan (engsel atas: CA hinge/film, 2 magnet Ø6)',
    kind: 'fuse_side',
    material,
    thicknessMm: ts,
    outline: roundCorners(panelOutline, 3 - g),
    holes,
    // In the right wall's plane, closed
    instances: [instance],
    warp: (p) => warp(p),
  };
  // Blocks: u along the wall away from the near former, v up, w inward; the rear one is turned 180°
  // about v (u and w flipped) so both stay right-handed
  const block = resolvePartSpec(cfg, 'battery_door_keeper', cfg.materials.batteryTray, getMaterial(cfg.materials.batteryTray).thicknessMm);
  const w0Block = ts / 2 + block.thicknessMm / 2;
  const keepers: StructuralPart = {
    id: 'battery_door_keeper',
    label: 'Pintu Baterai: Blok Magnet ×2 (lem ke wall + former)',
    kind: 'hardpoint',
    material: block.material,
    thicknessMm: block.thicknessMm,
    outline: [[0, 0], [DOOR_BLOCK_L_MM, 0], [DOOR_BLOCK_L_MM, DOOR_BLOCK_H_MM], [0, DOOR_BLOCK_H_MM]],
    holes: [{ shape: 'round', cx: DOOR_BLOCK_ON_WALL_MM + magU, cy: magV, w: md, h: md, layer: 'MAGNET' }],
    instances: [instance, instance],
    warp: (p, k) =>
      k === 0
        ? warp(new THREE.Vector3(d.du0 - DOOR_BLOCK_ON_WALL_MM + p.x, d.dv0 + p.y, w0Block + p.z))
        : warp(new THREE.Vector3(d.du1 + DOOR_BLOCK_ON_WALL_MM - p.x, d.dv0 + p.y, w0Block - p.z)),
  };
  return [panel, keepers];
}
