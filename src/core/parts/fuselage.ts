import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { cessnaV2PostCentreX, isV2BoxKit, getCessnaStations, getFormerStationsX, getFuseDimsAtX, getCessnaDeckY, getFuselagePodLength, getFuselageStartX, getFirewallLayers, getFirewallX, getMotorBayLen, getMotorBoxLen, getThrustLineY, getSideWallTopY, getV2WindowSillY, isCessnaKit } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingStation3D } from '../geometry/stations';
import { frameAtX, frameBandAt, getFrameTailBox, getFuseFrame, hasFrameTop, isFrameStation, isTailBoxStation } from '../geometry/fuseFrame';
import { applyFrameCaps, buildFrameFormer, buildRearGlassFormer, buildRearGlassSheet, buildTailBoxFormer, buildTailBoxPlates } from './fuseFrameParts';
import { getTubeLock, getWingJoinTube } from '../geometry/joinTube';
import { getMotorSize } from '../hardware/componentSizes';
import { getLongeronCentres, getLongeronSize, notchedBoxOutline } from './builtupStock';
import { NEG, X, Y, Z, frame, stationFrame } from './frames';
import { getServoTrayPlan, getSteeringServoPlan } from './hardpoints';
import { clipToBox, offsetPolygonRobust, roundCorners, subtractPolygon, subtractPolygonAll, unionPolygons } from './clipper';
import { resolvePartSpec } from './overrides';
import { buildFuseSides, getFuseInnerWidth, getFuseSideThickness, getTailHornClearance, getV2WindowHeadY, type FormerSlot, type SideBand } from './fuseSides';
import { buildFuseKeels, getKeelSpec, keelSlotsForFormer } from './fuseKeels';
import { buildPodSheets } from './podSheets';
import { getTailMountPlan } from './tail';
import { buildTailSheets, getTurtleDeckPlan } from './fuseSheets';
import { deckFormerCap } from './fuseDeck';
import { buildJoinTubeBox, buildSparBox, sparBoxSlots } from './sparJoin';
import { buildWindshield } from './windshield';
import { batteryShelfSlots, buildBatteryHatch, buildBatteryShelf, buildCrownSkins, buildDashCrown, getBatteryCentreY, getBatteryShelfPlan, getCabinFloorSeatY, getGearFormerPlan } from './batteryHatch';
import { getTailFrame, stabStation } from '../geometry/tailPlanform';
import { cleanLoop, clipV, holeInside, pointInside, polyAreaCentroid, polyHole, vAt } from './polygon';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Fuselage formers (firewall motor mount, longeron notches, wing cut-outs, side-wall tabs),
 * the side walls and the battery tray.
 */

export function getFirewallFormerIndex(cfg: PlaneConfig): number | null {
  if (cfg.propulsion.mode === 'single_tractor') return 0;
  // The last station (extra stations, e.g. the flying wing's spar box formers, come on top of formerCount)
  if (cfg.propulsion.mode === 'single_pusher') return getFormerStationsX(cfg).length - 1;
  return null;
}

export function buildFuselageParts(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>): StructuralPart[] {
  const parts: StructuralPart[] = [];
  // ---- FUSELAGE FORMERS & FIREWALL ----
  const podLen = getFuselagePodLength(cfg);
  const rootSt = getWingStation3D(cfg, 0, 1, null, false);
  /** World Y of the root wing's lower/upper skin at fuselage station x (null outside the chord). */
  const wingBandAt = (x: number): { low: number; high: number } | null => {
    if (x < rootSt.xLE - 1 || x > rootSt.xLE + rootSt.chord + 1) return null;
    const fx = Math.min(1, Math.max(0, (x - rootSt.xLE) / rootSt.chord));
    return {
      low: rootSt.yBase + vAt(foil.lower as Vec2[], fx) * rootSt.chord,
      high: rootSt.yBase + vAt(foil.upper as Vec2[], fx) * rootSt.chord,
    };
  };
  // The built-up tail's stab passes through the fuselage: formers it crosses are split like at the wing
  const tailMount = getTailMountPlan(cfg);
  // Flying wing on a joiner tube: the wing halves end at the pod sides, so the formers stay whole
  const tube = getWingJoinTube(cfg);
  const bandAt = (x: number): { low: number; high: number } | null => {
    const w = tube ? null : wingBandAt(x);
    if (w || !tailMount) return w;
    const sb = tailMount.stab;
    return x >= sb.x0 - 1 && x <= sb.x1 + 1 ? { low: sb.y - sb.half, high: sb.y + sb.half } : null;
  };
  const fwIdx = getFirewallFormerIndex(cfg);
  const longeron = getLongeronSize(cfg);
  const sideT = getFuseSideThickness(cfg);
  const sideSlots: FormerSlot[] = [];
  const stations: { x: number; t: number }[] = [];
  // Low formers (Cessna 172 v2 F5): no keel slots, but the side walls still frame them with a post
  const lowStations: { x: number; t: number }[] = [];
  const rawXs = getFormerStationsX(cfg);
  const n = rawXs.length;
  // Built-up keels (chamfered/oval) half-lap into every former they cross
  const keelSpec = getKeelSpec(cfg, rawXs.map((x) => ({ x })));
  const x0Body = getFirewallX(cfg);
  const box = getMotorBoxPlan(cfg);
  const cessnaKit = isCessnaKit(cfg);
  const cessna = cfg.fuseProfile === 'cessna_cabin' ? getCessnaStations(cfg) : null;
  const deck = getTurtleDeckPlan(cfg);
  const fuseFrame = getFuseFrame(cfg);
  const tailClearance = getTailHornClearance(cfg, longeron ?? 0);
  for (let i = 0; i < n; i++) {
    const isFirewall = i === fwIdx;
    // The flying wing's spar box formers (ahead of / behind the joiner tube) are ply
    const isTubeBox = !isFirewall && !!tube && tube.plateXs.some((px) => Math.abs(px - rawXs[i]) < 0.01);
    const baseMat = isFirewall ? cfg.materials.firewall : isTubeBox ? tube!.material : cfg.materials.fuselage;
    // Per-part override resolved up front so the side-wall slots below are sized for it too
    const { material, thicknessMm: tPly } = resolvePartSpec(cfg, `former_${i}`, baseMat, getMaterial(baseMat).thicknessMm);
    // A laminated firewall (Cessna 172 v2): identical plies glued face to face, one slot for the stack
    const layers = isFirewall ? getFirewallLayers(cfg) : 1;
    const t = tPly * layers;
    // End formers sit fully inside the pod (flush with the nose / tail end), not half outside it.
    const xRaw = rawXs[i];
    const x = Math.min(Math.max(xRaw, x0Body + t / 2), podLen - t / 2);
    // Cessna 172 v2: the former behind the rear window only reaches the underside of the tail servo
    // tray (which rests on it: the floor of the servo bay), so nothing stands in the rear window; the
    // side walls' truss runs past it
    const lowTop = (() => {
      // Cessna Chamfer (frame body): the cabin-end former F4 stops at the window sill, so no post stands in
      // the rear window (the floor still rests on it)
      if (fuseFrame && cessna && Math.abs(xRaw - cessna.cabinEnd) < 0.5) return getV2WindowSillY(cfg);
      if (cessna?.cabinBack == null || Math.abs(xRaw - cessna.cabinBack) > 0.5) return null;
      const tray = getServoTrayPlan(cfg);
      return tray ? tray.yMid - tray.t / 2 : null;
    })();
    (lowTop === null ? stations : lowStations).push({ x, t });
    const dims = getFuseDimsAtX(cfg, x);
    // Between the side walls (when present) the former is narrower than the skin line
    const fw = getFuseInnerWidth(cfg, x);
    const formerShape =
      cfg.planeType === 'cessna172_chamfer' && x <= (cessna?.rearStepEnd ?? Infinity) + 1 ? 'box' : cfg.fuseShape;
    let outline = getFormerPoly2D(fw, dims.h, 0, formerShape).map(([pz, py]) => [pz, py] as Vec2);
    // Frame fuselage (box + chamfer combined): the former carries the whole section, stringer notches
    // round its caps, the side walls cover its middle band
    // In the ply tail box (its front former included) a plain box former between its walls and plates
    const tailBox = getFrameTailBox(cfg);
    let frameSt =
      fuseFrame && !isFirewall && isFrameStation(cfg, x)
        ? tailBox && isTailBoxStation(cfg, x)
          ? buildTailBoxFormer(dims.h, fw, tailBox.t)
          : buildFrameFormer(dims.w, dims.h, fw, frameAtX(cfg, x, fuseFrame))
        : null;
    // The box front former: its tabs only in the side wall band ahead of it (both wall pieces bite them)
    if (frameSt && fuseFrame && tailBox && Math.abs(x - tailBox.x0) < 1) {
      const band = frameBandAt(cfg, x, fuseFrame);
      frameSt = { ...frameSt, bandTop: band.top - dims.zc, bandBot: band.bot - dims.zc };
    }
    if (frameSt) outline = frameSt.outline;
    // Ahead of the frame tail the box former gets the rounded bottom cap (from the firewall) and, behind the
    // wing (F4 to F6), the top caps growing to full size
    const capBand =
      fuseFrame && !frameSt ? applyFrameCaps(outline, dims.w, dims.h, frameAtX(cfg, x, fuseFrame), !isFirewall && hasFrameTop(cfg, x)) : null;
    if (capBand) outline = capBand.outline;
    if (lowTop !== null) outline = cleanLoop(clipV(outline, -Infinity, lowTop - dims.zc));
    // Cessna kit: the low side wall stops below the deck line; above it the former widens to the full
    // body width (balsa sheeting lands on it), so it stands at the real nose / cabin height
    const wallTopV = getSideWallTopY(cfg, x) - dims.zc;
    if (cessnaKit && sideT && !frameSt && !(capBand && capBand.bandTop < Infinity) && wallTopV < dims.h / 2 - 2) {
      outline = unionPolygons(outline, [
        [
          [-dims.w / 2, wallTopV],
          [dims.w / 2, wallTopV],
          [dims.w / 2, dims.h / 2],
          [-dims.w / 2, dims.h / 2],
        ],
      ]);
    }
    // ...but no wood in the windshield: formers between the cowl deck and the wing stop at the sill
    if (cessnaKit && cessna && x > cessna.cowlEnd + 2 && x < cessna.wingStart - 2) {
      outline = cleanLoop(clipV(outline, -Infinity, cessna.cowlTop - dims.zc));
    }
    const holes: PartHole[] = [];
    const hasLongeron =
      !frameSt && longeron && (cfg.planeType !== 'cessna172_chamfer' || x > (cessna?.rearStepEnd ?? -Infinity) + 1);
    if (hasLongeron) {
      if (formerShape === 'box') outline = notchedBoxOutline(fw, dims.h, longeron);
      else
        for (const [cu, cv] of getLongeronCentres(outline, fw, dims.h, formerShape, longeron))
          holes.push({ shape: 'square', cx: cu, cy: cv, w: longeron + SLOT_CLEARANCE_MM, h: longeron + SLOT_CLEARANCE_MM, layer: 'LONGERON_SLOT' });
    }
    // Cessna kit cowl formers (firewall to windshield base): rounded crown from the side-wall top to the
    // deck, so the balsa sheeting over the nose wraps round like the full-size cowl
    if (cessnaKit && cessna && sideT && x <= cessna.cowlEnd + 2) {
      const yTop = Math.max(...outline.map((p) => p[1]));
      const rise = yTop - wallTopV;
      if (rise > 4) {
        const hw = dims.w / 2;
        const e = 2 / 2.6; // superellipse: fuller than an ellipse, rounded shoulders
        const arc = Array.from({ length: 25 }, (_, k): Vec2 => {
          const a = Math.PI * (1 - k / 24);
          const c = Math.cos(a);
          const sn = Math.sin(a);
          return [hw * Math.sign(c) * Math.abs(c) ** e, wallTopV + rise * Math.abs(sn) ** e];
        });
        const above: Vec2[] = [[-hw - 5, wallTopV], ...arc, [hw + 5, wallTopV], [hw + 5, yTop + 5], [-hw - 5, yTop + 5]];
        const res = subtractPolygon(outline, above);
        if (res.outline.length >= 3) outline = res.outline;
      }
    }
    const isEdfStation = cfg.propulsion.mode === 'edf' && i >= 2;
    // Cessna kit nose / cabin-front formers (F2, F3): a big lightening hole following the outline,
    // leaving a 10 mm frame (the side walls and sheeting carry the loads)
    const bigHole = cessnaKit && cessna && !isFirewall && i > 0 && x < (cessna.cabinBack !== null ? cessnaV2PostCentreX(cfg) : cessna.wingStart) + 2;
    // Cessna 172 v2: the cabin-front former F3 (in the window post) gets the tail formers' slim rim
    // Trainer v2 (box-kit details without the Cessna cabin): the formers in the wing band get the slim rim
    // and run up to the airfoil top like Cessna F3; the formers behind the wing get the X brace
    const trainerKit = isV2BoxKit(cfg) && cessna?.cabinBack == null && !isFirewall;
    const slimRim =
      (cessna?.cabinBack != null && !isFirewall && Math.abs(xRaw - cessnaV2PostCentreX(cfg)) < 0.5) || (trainerKit && wingBandAt(x) !== null);
    const frameHole = (pc: Vec2[]): PartHole | null => {
      const inner = roundCorners(offsetPolygonRobust(pc, -(slimRim ? V2_TAIL_RIM_MM : FORMER_FRAME_MM)), 5);
      return inner.length >= 3 && polyAreaCentroid(inner).area > 400 ? polyHole(inner, 'LIGHTENING_HOLES') : null;
    };
    // Cessna 172 v2 tail formers (behind the rear window): a slim rim braced by an X across the middle,
    // four triangular openings instead of one square hole. The cabin-back former (F4) gets the same slim
    // rim with one horizontal bar across the middle (an H): two openings
    const v2Cabin = cessna?.cabinBack != null && !isFirewall;
    const xBraced =
      (v2Cabin && xRaw > cessna.cabinBack! - 0.5 && i < n - 1) ||
      (trainerKit && i < n - 1 && x > cfg.wingOffsetX + cfg.rootChord && fw > 38 && dims.h > 38);
    const hBraced = v2Cabin && Math.abs(xRaw - cessna.cabinEnd) < 0.5;
    const xFrameHoles = (pc: Vec2[], shape: 'x' | 'h'): PartHole[] => {
      const inner = offsetPolygonRobust(pc, -V2_TAIL_RIM_MM);
      if (inner.length < 3) return [];
      const us = inner.map(([u]) => u);
      const vs = inner.map(([, v]) => v);
      const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
      const bar = (a: Vec2, b: Vec2): Vec2[] => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [nx, ny] = [(-(b[1] - a[1]) / len) * (V2_TAIL_X_MM / 2), ((b[0] - a[0]) / len) * (V2_TAIL_X_MM / 2)];
        const [ex, ey] = [((b[0] - a[0]) / len) * 10, ((b[1] - a[1]) / len) * 10];
        return [
          [a[0] - ex + nx, a[1] - ey + ny],
          [b[0] + ex + nx, b[1] + ey + ny],
          [b[0] + ex - nx, b[1] + ey - ny],
          [a[0] - ex - nx, a[1] - ey - ny],
        ];
      };
      const vm = (v0 + v1) / 2;
      const bars = shape === 'x' ? [bar([u0, v0], [u1, v1]), bar([u0, v1], [u1, v0])] : [bar([u0, vm], [u1, vm])];
      let pieces = [inner];
      for (const b of bars) pieces = pieces.flatMap((pc2) => (pc2.length >= 3 ? subtractPolygonAll(pc2, b) : []));
      return pieces
        .map((pc2) => roundCorners(pc2, 2.5))
        .filter((pc2) => pc2.length >= 3 && polyAreaCentroid(pc2).area > 60)
        .map((pc2) => polyHole(pc2, 'LIGHTENING_HOLES'));
    };
    if (frameSt) {
      // Same 6 mm rim (following the stringer notches) and X brace as the cabin's back former F6; the tail
      // post stays solid
      // post stays solid. Too small for an X: one opening inside the same rim
      if (i < n - 1) {
        const xh = xFrameHoles(outline, 'x');
        if (xh.length) holes.push(...xh);
        else {
          const inner = roundCorners(offsetPolygonRobust(outline, -V2_TAIL_RIM_MM), 2.5);
          if (inner.length >= 3 && polyAreaCentroid(inner).area > 100) holes.push(polyHole(inner, 'LIGHTENING_HOLES'));
        }
      }
    } else if (isFirewall && box) {
      // Motor box keys into the firewall: four tab slots, and inside the box a big opening for the motor
      // leads that is also the cooling-air inlet to the ESC (air enters the box through its side vents)
      const dy = box.yc - dims.zc;
      const half = box.S / 2 - box.t / 2;
      const c = SLOT_CLEARANCE_MM;
      holes.push(
        { shape: 'square', cx: 0, cy: dy + half, w: box.tabW + c, h: box.t + c, layer: 'MOTOR_BOX_SLOT' },
        { shape: 'square', cx: 0, cy: dy - half, w: box.tabW + c, h: box.t + c, layer: 'MOTOR_BOX_SLOT' },
        { shape: 'square', cx: half, cy: dy, w: box.t + c, h: box.tabW + c, layer: 'MOTOR_BOX_SLOT' },
        { shape: 'square', cx: -half, cy: dy, w: box.t + c, h: box.tabW + c, layer: 'MOTOR_BOX_SLOT' },
      );
      const a = box.inlet / 2;
      const inlet = roundCorners(
        [
          [-a, dy - a],
          [a, dy - a],
          [a, dy + a],
          [-a, dy + a],
        ],
        4
      );
      holes.push(inlet.length >= 3 ? polyHole(inlet, 'MOTOR_LEADS') : { shape: 'round', cx: 0, cy: dy, w: box.inlet, h: box.inlet, layer: 'MOTOR_LEADS' });
      // Rounded-square openings above and below the box (wiring, and cooling air from the cowl into the
      // fuselage), keeping a frame to the box slots and the firewall's edge
      const hw = box.S / 2 - 2;
      const edgeY = (u: number, top: boolean) => {
        const ys: number[] = [];
        for (let k = 0; k < outline.length; k++) {
          const [u0, v0] = outline[k];
          const [u1, v1] = outline[(k + 1) % outline.length];
          if ((u0 - u) * (u1 - u) <= 0 && u0 !== u1) ys.push(v0 + ((u - u0) / (u1 - u0)) * (v1 - v0));
        }
        return top ? Math.max(...ys) : Math.min(...ys);
      };
      const topLim = Math.min(...[-hw, 0, hw].map((u) => edgeY(u, true))) - 7;
      const botLim = Math.max(...[-hw, 0, hw].map((u) => edgeY(u, false))) + 7 + (longeron ?? 0);
      for (const [v0, v1] of [
        [dy + box.S / 2 + 5, topLim],
        [botLim, dy - box.S / 2 - 5],
      ]) {
        if (v1 - v0 < 6) continue;
        const r = roundCorners(
          [
            [-hw, v0],
            [hw, v0],
            [hw, v1],
            [-hw, v1],
          ],
          Math.min(4, (v1 - v0) / 2 - 0.5)
        );
        if (r.length >= 3) holes.push(polyHole(r, 'COOLING_VENT'));
      }
    } else if (isFirewall && layers > 1) {
      // Cessna 172 v2: the motor bolts straight onto the firewall, on the thrust line; its leads pass
      // through a hole under it to the ESC
      const dy = getThrustLineY(cfg) - dims.zc;
      const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
      holes.push(...motorMountHoles(cfg).map((h) => ({ ...h, cy: h.cy + dy })));
      const lead: PartHole = { shape: 'round', cx: 0, cy: dy - motor.diaMm / 2 - 7, w: 12, h: 12, layer: 'MOTOR_LEADS' };
      if (holeInside(lead, outline)) holes.push(lead);
    } else if (isFirewall) {
      holes.push(...motorMountHoles(cfg));
    } else if (isEdfStation) {
      const ductDia = Math.min(cfg.propulsion.edfDiaMm, fw - 10, dims.h - 10);
      if (ductDia > 16) holes.push({ shape: 'round', cx: 0, cy: 0, w: ductDia, h: ductDia, layer: 'EDF_DUCT' });
    } else if (xBraced || hBraced) {
      holes.push(...xFrameHoles(outline, xBraced ? 'x' : 'h'));
    } else if (bigHole || lowTop !== null) {
      const h = frameHole(outline);
      if (h) holes.push(h);
    } else if (fw > 38 && dims.h > 38) {
      holes.push({ shape: 'square', cx: 0, cy: 0, w: fw * 0.55, h: dims.h * 0.55, layer: 'LIGHTENING_HOLES' });
    }
    for (const slot of keelSlotsForFormer(keelSpec, x, dims.h)) {
      const res = subtractPolygon(outline, slot);
      if (res.outline.length >= 3) outline = res.outline;
    }

    // Turtle deck: the former carries the deck's trapezoid (stringer notches at its top corners)
    if (deck?.stations.some((sx) => Math.abs(sx - xRaw) < 0.01)) {
      const cap = deckFormerCap(deck, x, fw).map(([u, v]): Vec2 => [u, v + dims.h / 2]);
      outline = unionPolygons(outline, [cap]);
    }

    // Flying wing pod on the joiner tube: behind the spar box slim 6 mm rims with big openings so the
    // pod stays roomy; ahead of it solid formers (battery / wiring passage only). The spar box formers
    // stay solid across the tube's tunnel (the cap strips glue there); the back one carries the wing
    // locks' T-nuts below it
    if (tube && !isFirewall) {
      const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ];
      const lock = Math.abs(rawXs[i] - tube.plateXs[1]) < 0.01 ? getTubeLock(cfg) : null;
      if (lock)
        for (const s of [-1, 1])
          holes.push({ shape: 'round', cx: s * lock.zBolt, cy: lock.yBolt - dims.zc, w: lock.tnutDia, h: lock.tnutDia, layer: 'WING_BOLT' });
      const fixed = holes.filter((h) => h.layer !== 'LIGHTENING_HOLES');
      const cuts = fixed.map((h) => {
        const m = h.layer === 'WING_BOLT' && lock ? lock.bossR - h.w / 2 : 3;
        return rect(h.cx - h.w / 2 - m, h.cx + h.w / 2 + m, h.cy - h.h / 2 - m, h.cy + h.h / 2 + m);
      });
      if (isTubeBox) cuts.push(rect(-1e4, 1e4, tube.yc - dims.zc - tube.bandH / 2, tube.yc - dims.zc + tube.bandH / 2));
      const inset = offsetPolygonRobust(outline, -V2_TAIL_RIM_MM);
      let open = [inset].filter((pc) => pc.length >= 3);
      // Ahead of the spar box (the nose, which takes the knocks) the formers stay solid: only an
      // opening for the battery and its tray where they pass, else a round hole for the wiring
      if (xRaw < tube.plateXs[0] - 1 && inset.length >= 3) {
        const tray = getBatteryTrayPlan(cfg);
        if (tray && x > tray.x0 - 1 && x < tray.x0 + tray.L + 1) {
          const bw = Math.max(tray.W, computeBatteryMetrics(cfg.battery).widthMm) / 2 + 1;
          const v0 = tray.yTop - tray.t - 1 - dims.zc;
          const v1 = tray.yTop + computeBatteryMetrics(cfg.battery).heightMm + 2 - dims.zc;
          open = [clipToBox(inset, -bw, bw, v0, v1)].filter((pc) => pc.length >= 3);
        } else {
          open = [];
          const d = Math.min(20, Math.max(10, 0.3 * Math.min(fw, dims.h)));
          const wire: PartHole = { shape: 'round', cx: 0, cy: 0, w: d, h: d, layer: 'LIGHTENING_HOLES' };
          if (holeInside(wire, inset)) holes.push(wire);
        }
      }
      for (const cut of cuts) open = open.flatMap((pc) => subtractPolygonAll(pc, cut));
      const wires = holes.filter((h) => h.layer === 'LIGHTENING_HOLES' && h.shape === 'round');
      holes.splice(0, holes.length, ...fixed, ...wires);
      for (const pc of open) {
        const r = roundCorners(pc, 3);
        const loop = r.length >= 3 ? r : pc;
        if (polyAreaCentroid(loop).area > 100) holes.push(polyHole(loop, 'LIGHTENING_HOLES'));
      }
    }

    // Wing saddle: a former inside the wing chord is cut where the wing passes, leaving a lower
    // piece (and an upper "turtle deck" piece when the wing goes through the fuselage).
    const band = isFirewall ? null : bandAt(x);
    const pieces: { outline: Vec2[]; holes: PartHole[]; top: boolean }[] = [];
    const top = Math.max(...outline.map((p) => p[1]));
    const bot = Math.min(...outline.map((p) => p[1]));
    if (band && (slimRim || hBraced) && band.low - dims.zc < top && band.high - dims.zc > bot) {
      // Cessna 172 v2 F3 and F4: between the walls they run on up through the wing band to the root
      // airfoil's top (F3: the windshield's rear edge lands on it); the band part is the frame's solid
      // top (F3 with three round holes in a row), the slim frame (F4: H-braced) stays below it
      const vLow = band.low - dims.zc;
      const vTop = Math.min(top, band.high - dims.zc);
      const full = cleanLoop(clipV(outline, -Infinity, vTop));
      const kept = holes.filter((h) => h.layer !== 'LIGHTENING_HOLES' && holeInside(h, full));
      // The frame's opening reaches up to the wing's underside: the solid part is just the airfoil's depth
      // F4 stands near the trailing edge, where the airfoil is only a couple of mm deep: its top bar comes
      // down to the cabin windows' head line instead, so it lines up with the side walls' window frames
      const headV = hBraced ? (getV2WindowHeadY(cfg, foil) ?? Infinity) - dims.zc : Infinity;
      const below = cleanLoop(clipV(outline, -Infinity, Math.min(vLow, vTop - (trainerKit ? V2_TAIL_RIM_MM : 4), headV) + V2_TAIL_RIM_MM));
      if (hBraced) kept.push(...xFrameHoles(below, 'h'));
      else {
        const lowerFrame = frameHole(below);
        if (lowerFrame) kept.push(lowerFrame);
      }
      const us = full.map(([u]) => u);
      const span = Math.max(...us) - Math.min(...us);
      // Centred in the band, at least 4 mm of land above and below
      const d = Math.min(10, vTop - vLow - 8, span / 3 - V2_TAIL_RIM_MM);
      if (slimRim && d >= 5)
        for (const k of [-1, 0, 1]) {
          const h: PartHole = { shape: 'round', cx: (k * span) / 3.2, cy: (vLow + vTop) / 2, w: d, h: d, layer: 'LIGHTENING_HOLES' };
          if (holeInside(h, full)) kept.push(h);
        }
      pieces.push({ outline: full, holes: kept, top: false });
    } else if (band && band.low - dims.zc < top && band.high - dims.zc > bot) {
      const lower = cleanLoop(clipV(outline, -Infinity, band.low - dims.zc - 0.5));
      const upper = cleanLoop(clipV(outline, band.high - dims.zc + 0.5, Infinity));
      for (const [pc, isTop] of [
        [lower, false],
        [upper, true],
      ] as const) {
        if (pc.length < 3) continue;
        const ys = pc.map((p) => p[1]);
        const xs = pc.map((p) => p[0]);
        const ph = Math.max(...ys) - Math.min(...ys);
        const pw = Math.max(...xs) - Math.min(...xs);
        if (ph < 12) continue;
        const kept = holes.filter((h) => h.layer !== 'LIGHTENING_HOLES' && holeInside(h, pc));
        if (xBraced || hBraced) {
          kept.push(...xFrameHoles(pc, xBraced ? 'x' : 'h'));
        } else if (bigHole && holes.some((h) => h.layer === 'LIGHTENING_HOLES')) {
          const h = frameHole(pc);
          if (h) kept.push(h);
        } else if (holes.some((h) => h.layer === 'LIGHTENING_HOLES') && pw > 38 && ph > 38) {
          const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
          kept.push({ shape: 'square', cx: 0, cy, w: pw * 0.55, h: ph * 0.5, layer: 'LIGHTENING_HOLES' });
        }
        pieces.push({ outline: pc, holes: kept, top: isTop });
      }
    } else {
      pieces.push({ outline, holes, top: false });
    }
    // Side-wall tabs: one per side on each inner former piece, clear of the longeron notches and
    // of the wing (checked across the former's thickness). End formers sit flush with the sheet ends;
    // a motor-box firewall still keys in, its tabs sitting in open notches at the walls' front edge (the v2
    // laminated firewall stands inside the walls, which run on round the motor).
    const hasSideAtX = sideT && (cfg.planeType !== 'cessna172_chamfer' || !!fuseFrame || x <= (cessna?.rearStepEnd ?? Infinity) + 1);
    if (hasSideAtX && (i > 0 || (isFirewall && (box || layers > 1))) && i < n - 1) {
      let wLow = Infinity;
      let wHigh = -Infinity;
      for (const dx of [-t / 2 - 1, 0, t / 2 + 1]) {
        const b = bandAt(x + dx);
        if (b) {
          wLow = Math.min(wLow, b.low - dims.zc);
          wHigh = Math.max(wHigh, b.high - dims.zc);
        }
      }
      // Tabs only where the side wall is (it may stop low, below the deck line)
      // (a frame body has no longerons: its band limits the tabs below)
      const edge = frameSt || capBand ? dims.h / 2 : Math.min(dims.h / 2, wallTopV) - (longeron ?? 0) - 2;
      for (const pc of pieces) {
        const ys = pc.outline.map((p) => p[1]);
        let lo = Math.max(-edge, Math.min(...ys) + 1);
        let hi = Math.min(edge, Math.max(...ys) - 1);
        // Frame former: tabs only in the band, where the side wall is
        if (frameSt) {
          lo = Math.max(lo, frameSt.bandBot + 2);
          hi = Math.min(hi, frameSt.bandTop - 2);
        } else if (capBand) {
          lo = Math.max(lo, capBand.bandBot + 2);
          hi = Math.min(hi, capBand.bandTop - 2);
        }
        if (wLow < wHigh) {
          if (pc.top) lo = Math.max(lo, wHigh + 1.5);
          else hi = Math.min(hi, wLow - 1.5);
        }
        const th = Math.min(15, (hi - lo) * 0.5);
        if (th < 5) continue;
        const c = (lo + hi) / 2;
        const tab = (u0: number, u1: number): Vec2[] => [
          [u0, c - th / 2],
          [u1, c - th / 2],
          [u1, c + th / 2],
          [u0, c + th / 2],
        ];
        pc.outline = unionPolygons(pc.outline, [tab(fw / 2 - 0.05, dims.w / 2), tab(-dims.w / 2, -fw / 2 + 0.05)]);
        sideSlots.push({ x, t, yc: c + dims.zc, h: th });
      }
    }
    // Tail-post former: matching right-edge (+u = −Z) notch below the H-stab so the rudder control
    // horn & pushrod clevis swing cleanly through the rear-right corner without hitting the tail post
    // while keeping the centerline (u = 0) rudder hinge area solid.
    if (i === n - 1 && !isFirewall && tailClearance) {
      const v0 = tailClearance.y0 - dims.zc;
      const v1 = tailClearance.y1 - dims.zc;
      const uCut0 = Math.max(2.5, fw / 2 - Math.min(10, fw * 0.42));
      if (fw / 2 - uCut0 >= 2) {
        const notch: Vec2[] = [
          [uCut0, v0],
          [dims.w / 2 + 5, v0],
          [dims.w / 2 + 5, v1],
          [uCut0, v1],
        ];
        for (const pc of pieces) {
          const cut = subtractPolygon(pc.outline, notch);
          if (cut.outline.length >= 3) pc.outline = cut.outline;
        }
      }
    }
    // Cabin floor seats (frame body): F2 and F4 carry the floor's ends, their openings stop at its underside
    const seatY = isFirewall ? null : getCabinFloorSeatY(cfg, xRaw);
    if (seatY !== null) {
      const sv = seatY - dims.zc;
      for (const pc of pieces)
        pc.holes = pc.holes.flatMap((h): PartHole[] => {
          const vs = h.points ? h.points.map((q) => q[1]) : [h.cy - h.h / 2, h.cy + h.h / 2];
          if (h.layer !== 'LIGHTENING_HOLES' || Math.max(...vs) <= sv || Math.min(...vs) >= sv) return [h];
          if (h.shape === 'round') return [];
          const loop: Vec2[] =
            h.shape === 'poly' && h.points
              ? h.points
              : [
                  [h.cx - h.w / 2, h.cy - h.h / 2],
                  [h.cx + h.w / 2, h.cy - h.h / 2],
                  [h.cx + h.w / 2, h.cy + h.h / 2],
                  [h.cx - h.w / 2, h.cy + h.h / 2],
                ];
          const above = cleanLoop(clipV(loop, sv, Infinity));
          if (above.length < 3) return [];
          const r = roundCorners(above, 3);
          const out = r.length >= 3 ? r : above;
          return polyAreaCentroid(out).area > 100 ? [polyHole(out, 'LIGHTENING_HOLES')] : [];
        });
    }
    for (const pc of pieces) {
      const finalHoles = cessnaKit
        ? pc.holes.filter((h) => {
            if (h.layer !== 'LONGERON_SLOT' || h.cx === undefined || h.cy === undefined || !h.w || !h.h) return true;
            const hw = h.w / 2 - 0.01;
            const hh = h.h / 2 - 0.01;
            return (
              pointInside([h.cx - hw, h.cy - hh], pc.outline) &&
              pointInside([h.cx + hw, h.cy - hh], pc.outline) &&
              pointInside([h.cx + hw, h.cy + hh], pc.outline) &&
              pointInside([h.cx - hw, h.cy + hh], pc.outline)
            );
          })
        : pc.holes;
      parts.push({
        id: pc.top ? `former_${i}_top` : `former_${i}`,
        label: isFirewall
          ? `F${i + 1} Firewall${layers > 1 ? ` (${layers} lapis, dilaminasi)` : ''}`
          : `F${i + 1}${pc.top ? ' atas' : ''} @ X=${Math.round(x)}${lowTop !== null ? (fuseFrame && cessna && Math.abs(xRaw - cessna.cabinEnd) < 0.5 ? ' (rendah, sampai sill jendela)' : ' (rendah, lantai servo)') : ''}${isTubeBox ? ' (spar box, ply)' : ''}`,
        kind: isFirewall ? 'firewall' : 'former',
        material,
        thicknessMm: tPly,
        outline: pc.outline,
        holes: finalHoles,
        instances: Array.from({ length: layers }, (_, k) => stationFrame(x - t / 2 + tPly * (k + 0.5), dims.zc)),
      });
    }
  }

  // Tail and steering servo trays key into both side walls (the wall stays solid around its slots)
  sideSlots.push(...batteryShelfSlots(cfg));
  for (const tray of [getServoTrayPlan(cfg), getSteeringServoPlan(cfg)]) {
    if (tray && tray.tabDepth > 0)
      for (const u of tray.tabU) sideSlots.push({ x: tray.x0 + u, t: tray.tabLen, yc: tray.yMid, h: tray.t });
  }
  // The stab slides through a slot in each side wall (from its leading edge at the wall to the cut-back)
  if (tailMount && sideT && (cfg.planeType !== 'cessna172_chamfer' || getFrameTailBox(cfg))) {
    const sb = tailMount.stab;
    const zw = getFuseDimsAtX(cfg, sb.x0).w / 2;
    const st = stabStation(getTailFrame(cfg), Math.min(1, zw / Math.max(cfg.hStabSpan / 2, 1)));
    const xa = st.xLE - 1;
    const xb = sb.x1 + 1;
    if (xb - xa > 5) sideSlots.push({ x: (xa + xb) / 2, t: xb - xa - SLOT_CLEARANCE_MM, yc: sb.y, h: tailMount.tS, layer: 'STAB_SLOT' });
  }
  // Spar box plates key into both side walls
  sideSlots.push(...sparBoxSlots(cfg));
  // Cessna 172 v2: nose ring closing the walls' front round the motor
  const ring = sideT ? buildNoseRing(cfg) : null;
  if (ring) {
    parts.push(ring.part);
    sideSlots.push(ring.slot);
  }
  // Cessna 172 v2: the wall keeps a solid band along the tail servo tray from the low former to the
  // next one, so the tray's tab slots sit in one web tied to both posts (no loose islands)
  const bands: SideBand[] = [];
  const tailTray = isV2BoxKit(cfg) ? getServoTrayPlan(cfg) : null;
  if (tailTray && tailTray.tabDepth > 0)
    bands.push({ x0: tailTray.x0, x1: tailTray.x0 + tailTray.L, y0: tailTray.yMid - tailTray.t / 2, y1: tailTray.yMid + tailTray.t / 2 });
  // Cessna Chamfer: small former at the rear glass's knee (F4–F5), for the balsa sheet round the rear window
  const glassFormer = cfg.planeType === 'cessna172_chamfer' ? buildRearGlassFormer(cfg) : null;
  if (glassFormer) {
    parts.push(glassFormer);
    const sheet = buildRearGlassSheet(cfg);
    if (sheet) parts.push(sheet);
  }
  const sides = buildFuseSides(cfg, foil, sideSlots, [...stations, ...lowStations], longeron ?? 0, bands);
  parts.push(...sides);
  if (sides.length) parts.push(...buildTailSheets(cfg, tailMount?.finTabs ?? [], tailMount?.tabLen ?? 0, tailMount?.tS ?? 0));
  // Frame body: top and bottom plates of the ply tail box (its side walls come out of the wall split on F8)
  if (sides.length && fuseFrame) parts.push(...buildTailBoxPlates(cfg, { tabs: tailMount?.finTabs ?? [], tabLen: tailMount?.tabLen ?? 0, finT: tailMount?.tS ?? 0 }));

  if (box) parts.push(...buildMotorBox(cfg, box));
  parts.push(...buildSparBox(cfg), ...buildJoinTubeBox(cfg));
  parts.push(...buildFuseKeels(cfg, stations), ...buildPodSheets(cfg));

  // Cessna 172 v2: low crown rib under the windshield (glare shield)
  const dash = buildDashCrown(cfg);
  if (dash) parts.push(dash);
  parts.push(...buildCrownSkins(cfg));
  // Cessna copies: the clear windshield (mika), developed from the bent sheet
  const windshield = buildWindshield(cfg);
  if (windshield) parts.push(windshield);

  // ---- BATTERY TRAY (horizontal plate directly under the pack) ----
  // Cessna kit: a slide-in shelf under the cowl-deck battery hatch instead
  const shelf = buildBatteryShelf(cfg);
  if (shelf) parts.push(shelf, ...buildBatteryHatch(cfg));
  else {
    const material = cfg.materials.batteryTray;
    const { t, L, W, x0, yTop } = getBatteryTrayPlan(cfg)!;
    const slotV = W / 2 - 5;
    const holes: PartHole[] =
      W > 24
        ? [0.25, 0.75].flatMap((fu) =>
            [-slotV, slotV].map(
              (cy): PartHole => ({ shape: 'square', cx: L * fu, cy, w: 18, h: 3.5, layer: 'STRAP_SLOTS' })
            )
          )
        : [];
    parts.push({
      id: 'battery_tray',
      label: 'Battery Tray',
      kind: 'battery_tray',
      material,
      thicknessMm: t,
      outline: [
        [0, -W / 2],
        [L, -W / 2],
        [L, W / 2],
        [0, W / 2],
      ],
      holes,
      // u = +X (aft), v = −Z, w = +Y (up); plate top face touches the battery bottom.
      instances: [frame(X, NEG(Z), Y, new THREE.Vector3(x0, yTop - t / 2, 0))],
    });
  }
  // Frame body: the main-gear former (ply tripler) under the cabin floor
  const gear = fuseFrame ? getGearFormerPlan(cfg) : null;
  if (gear && fuseFrame) {
    const d = getFuseDimsAtX(cfg, gear.x);
    const fwG = getFuseInnerWidth(cfg, gear.x);
    const box = getFormerPoly2D(fwG, d.h, 0, 'box').map(([pz, py]) => [pz, py] as Vec2);
    let outline = applyFrameCaps(box, d.w, d.h, frameAtX(cfg, gear.x, fuseFrame), false).outline;
    const sv = gear.seatY - d.zc;
    outline = cleanLoop(clipV(outline, -Infinity, sv));
    if (outline.length >= 3) {
      outline = unionPolygons(
        outline,
        gear.tabV.map((v): Vec2[] => [
          [v - gear.tabW / 2, sv - 0.05],
          [v + gear.tabW / 2, sv - 0.05],
          [v + gear.tabW / 2, sv + gear.floorT],
          [v - gear.tabW / 2, sv + gear.floorT],
        ])
      );
      // Two nylon straps hold the wire to the aft face: a screw either side of the wire under each
      const vs = outline.map((q) => q[1]);
      const vw = (Math.min(...vs) + 8 + sv) / 2;
      const holes: PartHole[] = [];
      for (const u of [-fwG * 0.3, fwG * 0.3])
        for (const dv of [-(gear.wireDia / 2 + 4), gear.wireDia / 2 + 4]) {
          const h: PartHole = { shape: 'round', cx: u, cy: vw + dv, w: 2, h: 2, layer: 'SCREW_PILOT' };
          if (holeInside(h, outline)) holes.push(h);
        }
      parts.push({
        id: 'gear_former',
        label: `Former Landing Gear @ X=${Math.round(gear.x)} (ply ${gear.layers} lapis, dilaminasi)`,
        kind: 'former',
        material: gear.material,
        thicknessMm: gear.tPly,
        outline,
        holes,
        instances: Array.from({ length: gear.layers }, (_, k) => stationFrame(gear.x - gear.t / 2 + gear.tPly * (k + 0.5), d.zc)),
      });
    }
  }

  return parts;
}

/** Motor mount bolt pattern (cross / "X" mount) centred on the thrust line, in a plate's local (u, v). */
/**
 * Battery tray under the pack (fuselages without the Cessna slide-in shelf): its length, width, front x
 * and top-face height (the battery's underside). Null when the Cessna shelf is used instead.
 */
export function getBatteryTrayPlan(cfg: PlaneConfig): { t: number; L: number; W: number; x0: number; yTop: number } | null {
  if (getBatteryShelfPlan(cfg)) return null;
  const bat = computeBatteryMetrics(cfg.battery);
  const podLen = getFuselagePodLength(cfg);
  const t = getMaterial(cfg.materials.batteryTray).thicknessMm;
  const L = Math.min(Math.max(bat.lengthMm + 24, 95), Math.max(40, podLen - 12));
  const W = Math.max(12, Math.min(Math.max(30, bat.widthMm + 16), getFuseInnerWidth(cfg, cfg.battery.posX) - 6));
  const xMin = getFirewallX(cfg) + 6;
  const x0 = Math.min(Math.max(cfg.battery.posX - L / 2, xMin), Math.max(xMin, podLen - L - 6));
  return { t, L, W, x0, yTop: getBatteryCentreY(cfg) - bat.heightMm / 2 };
}

export function motorMountHoles(cfg: PlaneConfig): PartHole[] {
  const mm = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset).mount;
  const holes: PartHole[] = [{ shape: 'round', cx: 0, cy: 0, w: mm.shaftClearMm, h: mm.shaftClearMm, layer: 'MOTOR_MOUNT' }];
  const d = Math.SQRT1_2;
  for (const [spacing, dx, dy] of [
    [mm.spacingA, d, d],
    [mm.spacingB, d, -d],
  ] as const) {
    for (const sgn of [-1, 1]) {
      holes.push({ shape: 'round', cx: sgn * dx * (spacing / 2), cy: sgn * dy * (spacing / 2), w: mm.holeMm, h: mm.holeMm, layer: 'MOTOR_MOUNT' });
    }
  }
  return holes;
}

/**
 * Ply motor box of the built-up Cessna: a square tube from the motor mount plate (face at x = 0, so
 * motor and prop stay where they were) back to the firewall. Each wall keys into the firewall and through
 * the mount plate (open notches in its edges) with one tab at each end.
 * A custom cowl goes over it. Null when there is no box or it doesn't fit the firewall.
 */
export function getMotorBoxPlan(cfg: PlaneConfig) {
  const len = getMotorBoxLen(cfg);
  if (len <= 0) return null;
  const fwIdx = getFirewallFormerIndex(cfg) ?? 0;
  const tFw = resolvePartSpec(cfg, `former_${fwIdx}`, cfg.materials.firewall, getMaterial(cfg.materials.firewall).thicknessMm).thicknessMm;
  const t = getMaterial(cfg.materials.firewall).thicknessMm;
  const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
  const yc = getFuseDimsAtX(cfg, 0).zc; // thrust line, as the prop is drawn
  const xFw = len + tFw / 2;
  const d = getFuseDimsAtX(cfg, xFw);
  const maxS = Math.min(getFuseInnerWidth(cfg, xFw), d.h - 2 * Math.abs(yc - d.zc)) - 8;
  const S = Math.min(maxS, Math.max(motor.diaMm + 6, motor.mount.spacingB + motor.mount.holeMm + 12));
  if (S < 26 || len - t < 10) return null;
  // Inlet in the firewall: the box interior less a margin clear of the wall-tab slots
  return { len, S, t, tFw, yc, tabW: Math.round(S * 0.4), inlet: S - 2 * t - 2 * SLOT_CLEARANCE_MM - 4 };
}

/**
 * Cessna 172 v2 nose ring: a ply frame across the side walls' front edge, the cowl's front. The motor
 * bell turns in its round opening (the cooling-air inlet); above the deck line it carries the same
 * crown as the firewall, for the balsa skin over the motor bay. The bay's bottom stays open (air exit).
 * Its tabs sit in open notches in the walls' front edge.
 */
function buildNoseRing(cfg: PlaneConfig): { part: StructuralPart; slot: FormerSlot } | null {
  if (getMotorBayLen(cfg) <= 0) return null;
  const material = cfg.materials.firewall;
  const t = resolvePartSpec(cfg, 'nose_ring', material, getMaterial(material).thicknessMm).thicknessMm;
  const x = getFuselageStartX(cfg) + t / 2;
  const d = getFuseDimsAtX(cfg, x);
  const fw = getFuseInnerWidth(cfg, x);
  const deckV = getCessnaDeckY(cfg) - d.zc;
  const topV = d.h / 2;
  const botV = -d.h / 2;
  const rise = topV - deckV;
  const hw = d.w / 2;
  const e = 2 / 2.6; // the crown ribs' superellipse
  const crown: Vec2[] = rise > 2
    ? [
        [hw, deckV],
        ...Array.from({ length: 25 }, (_, k): Vec2 => {
          const a = Math.PI * (k / 24);
          const c = Math.cos(a);
          return [hw * Math.sign(c) * Math.abs(c) ** e, deckV + rise * Math.abs(Math.sin(a)) ** e];
        }).slice(1, -1),
        [-hw, deckV],
      ]
    : [];
  let outline: Vec2[] = [
    [-fw / 2, botV],
    [fw / 2, botV],
    [fw / 2, deckV],
    ...crown,
    [-fw / 2, deckV],
  ];
  // One tab each side through the wall, at the middle of the wall's height
  const c = (botV + deckV) / 2;
  const th = Math.min(12, (deckV - botV) * 0.35);
  const tab = (u0: number, u1: number): Vec2[] => [
    [u0, c - th / 2],
    [u1, c - th / 2],
    [u1, c + th / 2],
    [u0, c + th / 2],
  ];
  outline = unionPolygons(cleanLoop(outline), [tab(fw / 2 - 0.05, hw), tab(-hw, -fw / 2 + 0.05)]);
  // Inlet round the motor bell, on the thrust line, keeping a 4 mm frame
  const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
  const cy = getThrustLineY(cfg) - d.zc;
  const room = Math.min(cy - botV, topV - cy, fw / 2) - 4;
  const dia = Math.min(motor.diaMm + 8, 2 * room);
  const holes: PartHole[] = dia > motor.diaMm ? [{ shape: 'round', cx: 0, cy, w: dia, h: dia, layer: 'COOLING_VENT' }] : [];
  return {
    part: {
      id: 'nose_ring',
      label: 'Nose Ring (depan ruang motor)',
      kind: 'former',
      material,
      thicknessMm: t,
      outline,
      holes,
      instances: [stationFrame(x, d.zc)],
    },
    slot: { x, t, yc: c + d.zc, h: th },
  };
}

/** Frame width left round the big lightening hole of the Cessna nose/cabin-front formers (mm). */
const FORMER_FRAME_MM = 10;
/** Cessna 172 v2 tail formers: rim width and X-brace bar width. */
const V2_TAIL_RIM_MM = 6;
const V2_TAIL_X_MM = 6;

function buildMotorBox(cfg: PlaneConfig, box: NonNullable<ReturnType<typeof getMotorBoxPlan>>): StructuralPart[] {
  const { len, S, t, tFw, yc, tabW } = box;
  const material = cfg.materials.firewall;
  const L = len - t; // walls run from the back of the mount plate to the firewall face
  const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ];
  // Each wall keys into the firewall at the back and through the mount plate at the front
  const wall = (halfV: number) =>
    unionPolygons(rect(0, L, -halfV, halfV), [rect(L - 0.05, L + tFw, -tabW / 2, tabW / 2), rect(-t, 0.05, -tabW / 2, tabW / 2)]);
  const half = S / 2 - t / 2;
  const c = SLOT_CLEARANCE_MM;
  const ventHoles = (len: number, halfV: number): PartHole[] => {
    const d = Math.min(halfV * 2 - 8, 16);
    if (d < 6 || len < d + 8) return [];
    const k = Math.max(1, Math.floor((len - 6) / (d + 4)));
    return Array.from({ length: k }, (_, j) => ({ shape: 'round' as const, cx: (len * (j + 1)) / (k + 1), cy: 0, w: d, h: d, layer: 'COOLING_VENT' }));
  };
  // Mount plate: the walls' front tabs sit in open notches in its edges
  let plate: Vec2[] = rect(-S / 2, S / 2, -S / 2, S / 2);
  const e = S / 2 + 2;
  const inner = S / 2 - t - c / 2;
  for (const cut of [
    rect(-(tabW + c) / 2, (tabW + c) / 2, inner, e),
    rect(-(tabW + c) / 2, (tabW + c) / 2, -e, -inner),
    rect(inner, e, -(tabW + c) / 2, (tabW + c) / 2),
    rect(-e, -inner, -(tabW + c) / 2, (tabW + c) / 2),
  ]) {
    const res = subtractPolygon(plate, cut);
    if (res.outline.length >= 3) plate = res.outline;
  }
  return [
    {
      id: 'motor_box_plate',
      label: 'Motor Box: Plat Mount',
      kind: 'firewall',
      material,
      thicknessMm: t,
      outline: plate,
      holes: motorMountHoles(cfg),
      // u = +Z, v = +Y, w = −X; occupies x = 0…t
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(t / 2, yc, 0))],
    },
    {
      id: 'motor_box_tb',
      label: 'Motor Box: Atas/Bawah',
      kind: 'firewall',
      material,
      thicknessMm: t,
      outline: wall(S / 2),
      holes: [],
      instances: [frame(X, NEG(Z), Y, new THREE.Vector3(t, yc + half, 0)), frame(X, NEG(Z), Y, new THREE.Vector3(t, yc - half, 0))],
    },
    {
      id: 'motor_box_side',
      label: 'Motor Box: Samping',
      kind: 'firewall',
      material,
      thicknessMm: t,
      outline: wall(S / 2 - t),
      // Cooling-air vents: air from the cowl through the box and the firewall inlet past the ESC
      holes: ventHoles(L, S / 2 - t),
      instances: [frame(X, Y, Z, new THREE.Vector3(t, yc, half)), frame(X, Y, Z, new THREE.Vector3(t, yc, -half))],
    },
  ];
}
