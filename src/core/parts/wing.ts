import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { getTubeLock, getWingJoinTube } from '../geometry/joinTube';
import { airfoilPointToWorld, getTipExtMm, getWingRibU, getWingRootU, getWingStation3D, getWingSurfaceZones } from '../geometry/stations';
import type { WingStressResult } from '../structure/wingStress';
import { clipU, getWingStock } from './builtupStock';
import { NEG, X, Y, Z, frame, ribMatrix } from './frames';
import { cleanLoop, holeInside, notchSurface, splitAtLE, vAt } from './polygon';
import { resolvePartSpec } from './overrides';
import { getFuseInnerWidth, getFuseSideThickness } from './fuseSides';
import { getSparJoin } from './sparJoin';
import { getTwinNacelle } from './nacelle';
import { roundCorners, unionPolygons } from './clipper';
import { getNacelleBoltNotches } from './nacelleBolts';
import { HATCH_BEARER_W, buildWingServoParts, getHatchNotches, getServoLeadHole, getWingServoBays } from './wingServo';
import { buildWingDboxParts, getRootSheetEndFx, getWingDbox, notchRibForPlyLeFormer, stepDownRibForDbox } from './wingDbox';
import { buildVaHolesInBox } from './vaMotif';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/** Wing ribs (joiner slot, spar holes/notches, LE/TE stock cut-back, jig tabs) and the dihedral joiner. */

interface JoinerPlan {
  x: number; // world X of the plate mid-plane
  halfL: number;
  height: number;
  thickness: number;
  yAt: (z: number) => number; // world Y of the joiner centre line at span z
}

/**
 * Joiner sits just aft of the main spar (so its slot never collides with the spar hole/notch) and
 * its ends land flush on the outer face of a rib, so it is captured by that rib's slot.
 */
export function planJoiner(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>, ribZs: number[]): JoinerPlan {
  // Override resolved here so every rib's joiner slot matches the joiner actually cut
  const thickness = resolvePartSpec(cfg, 'wing_joiner', cfg.materials.wingJoiner, getMaterial(cfg.materials.wingJoiner).thicknessMm).thicknessMm;
  const target = Math.min(cfg.wingspan * 0.12, 130);
  const cap = cfg.wingspan * 0.2;
  const endRibZ = ribZs.filter((z) => z >= target * 0.8 && z <= cap).sort((a, b) => a - b)[0];
  const halfL = endRibZ !== undefined ? endRibZ + cfg.ribThickness / 2 : target;

  const main = cfg.spars
    .filter((sp) => sp.enabled)
    .sort((a, b) => Math.abs(a.posPercent - 30) - Math.abs(b.posPercent - 30))[0];
  let x = cfg.wingOffsetX + 0.3 * cfg.rootChord;
  let chordFrac = 0.3;
  if (main) {
    // Furthest-aft face of the main spar along the joiner span (taper/sweep move it)
    let aftFace = -Infinity;
    for (let k = 0; k <= 4; k++) {
      const st = getWingStation3D(cfg, ((k / 4) * halfL) / (cfg.wingspan / 2), 1, null, false);
      aftFace = Math.max(aftFace, st.xLE + (main.posPercent / 100) * st.chord + main.sizeMm / 2);
    }
    x = aftFace + thickness / 2 + 1;
    chordFrac = (x - cfg.wingOffsetX) / cfg.rootChord;
  }
  const af = getAirfoilMidAndHeightAt(foil, Math.min(0.6, Math.max(0.1, chordFrac)));
  const height = Math.max(10, af.thickness * cfg.rootChord * 0.7);
  const root = getWingStation3D(cfg, 0, 1, null, false);
  const tanD = Math.tan((cfg.dihedralDeg * Math.PI) / 180);
  const yc = root.yBase + af.midZ * cfg.rootChord;
  return { x, halfL, height, thickness, yAt: (z) => yc + Math.abs(z) * tanD };
}

const JIG_TAB_W = 6;
const JIG_TAB_MIN = 4;

/** Height of a rib-local point above the (untwisted) building board frame. */
export function boardY(u: number, v: number, chord: number, twist: number): number {
  return -(u - 0.25 * chord) * Math.sin(twist) + v * Math.cos(twist);
}

/**
 * Anti-rotation pin of a plug-in wing half: a carbon rod glued through R0 and R1 (behind the rear spar,
 * or ahead of the front spar when the aileron leaves no room),
 * sliding into a matching hole in the fuselage side wall. The joiner carries the bending load; the pin
 * stops the half from pitching about it. Null when the wing has no root ribs at the fuselage sides.
 */
export function getWingPin(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>) {
  if (getWingRootU(cfg) <= 0) return null;
  const dia = cfg.wingspan > 1300 ? 5 : 4;
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const uR0 = getWingRibU(cfg, 0, halfRibs);
  const uR1 = getWingRibU(cfg, 1, halfRibs);
  const chordR1 = getWingStation3D(cfg, uR1, 1, null, false).chord;
  const spars = cfg.spars.filter((sp) => sp.enabled).sort((a, b) => a.posPercent - b.posPercent);
  const clear = (sp: (typeof spars)[number]) => (sp.sizeMm / 2 + dia / 2 + 3) / chordR1;
  // Preferred: between the rear spar and the TE stock (R1 may already be cut back at the aileron
  // hinge). Fallback: between the LE stock and the front spar.
  let maxRear = Math.min(0.9, 1 - ((getWingStock(cfg)?.teWidthMm ?? 0) + dia / 2 + 3) / chordR1);
  for (const z of getWingSurfaceZones(cfg))
    if (z.u0 <= uR1 + 0.01) maxRear = Math.min(maxRear, 1 - z.chordPct / 100 - (3 + dia / 2 + 2) / chordR1);
  const last = spars[spars.length - 1];
  const first = spars[0];
  const bands: [number, number][] = [
    [last ? last.posPercent / 100 + clear(last) : 0.35, maxRear],
    [((getWingStock(cfg)?.leMm ?? 0) + dia / 2 + 3) / chordR1, first ? first.posPercent / 100 - clear(first) : 0.2],
  ];
  // Middle of the first band that fits, else the spot nearest its middle that leaves 2 mm of rib wall
  let best: { fx: number; midZ: number } | null = null;
  for (const [minFx, maxFx] of bands) {
    const mid = (minFx + maxFx) / 2;
    for (let k = 0; k <= 20 && minFx <= maxFx; k++) {
      const fx = minFx + ((maxFx - minFx) * k) / 20;
      const { midZ, thickness } = getAirfoilMidAndHeightAt(foil, fx);
      if (thickness * chordR1 < dia + 4) continue;
      if (!best || Math.abs(fx - mid) < Math.abs(best.fx - mid)) best = { fx, midZ };
    }
    if (best) break;
  }
  if (!best) return null;
  const { fx, midZ } = best;
  /** World point of the pin axis at span station u */
  const at = (u: number, side: -1 | 1) => new THREE.Vector3(...airfoilPointToWorld(fx, midZ, getWingStation3D(cfg, u, side, null, false)));
  return { dia, fx, fy: midZ, uR0, uR1, at };
}

/**
 * Wing retention ("wing lock") of a plug-in half: a ply tab glued through slots in R0 and R1 runs
 * inboard through a slot in the fuselage side wall. An M3 bolt through the tab's hole, just inside the
 * wall, bears on the wall's inner face so the half can't slide off the joiner. Built where the
 * fuselage has side walls to bear on (null otherwise). Placed ahead of the front spar when it fits,
 * clear of the spars, joiner, anti-rotation pin and the wall's servo-lead hole.
 */
export function getWingLockTab(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>) {
  // A flying wing on the joiner tube is held by the tube lock instead (getTubeLock)
  if (getWingRootU(cfg) <= 0 || !getFuseSideThickness(cfg) || getWingJoinTube(cfg)) return null;
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const ribZs = Array.from({ length: halfRibs + 1 }, (_, i) => getWingStation3D(cfg, getWingRibU(cfg, i, halfRibs), 1, null, false).z);
  const st0 = getWingStation3D(cfg, getWingRibU(cfg, 0, halfRibs), 1, null, false);
  const st1 = getWingStation3D(cfg, getWingRibU(cfg, 1, halfRibs), 1, null, false);
  const { material, thicknessMm: t } = resolvePartSpec(cfg, 'wing_lock_tab', cfg.materials.wingJoiner, getMaterial(cfg.materials.wingJoiner).thicknessMm);
  const boltDia = 3.2; // M3
  const tanD = Math.tan((cfg.dihedralDeg * Math.PI) / 180);
  const joiner = planJoiner(cfg, foil, ribZs);
  const pin = getWingPin(cfg, foil);
  const stock = getWingStock(cfg);
  const dbox = getWingDbox(cfg);
  // World X of everything else crossing R0 / the wall, with the half-width it occupies
  const xAt = (fx: number) => airfoilPointToWorld(fx, 0, st0)[0];
  const spars = cfg.spars.filter((sp) => sp.enabled).sort((a, b) => a.posPercent - b.posPercent);
  const blocked: [number, number][] = [
    ...spars.map((sp): [number, number] => [xAt(sp.posPercent / 100), sp.sizeMm / 2]),
    [joiner.x, joiner.thickness / 2],
    ...(pin ? [[xAt(pin.fx), pin.dia / 2] as [number, number]] : []),
  ];
  if (spars.length >= 2) blocked.push([xAt((spars[0].posPercent + spars[1].posPercent) / 200), 5]); // wall servo-lead hole
  const ribWall = 2.5;
  /** Slot centre Y (world) and the height that fits R0 and R1 at world X = x, or null */
  const fit = (x: number) => {
    let yc = 0;
    let hMax = Infinity;
    for (const [k, st] of [st0, st1].entries()) {
      const fx = (x - st.xLE) / st.chord;
      if (fx <= 0 || fx >= 1) return null;
      const { midZ, thickness } = getAirfoilMidAndHeightAt(foil, fx);
      const yMid = st.yBase + midZ * st.chord;
      if (k === 0) yc = yMid;
      const yTab = yc + (Math.abs(st.z) - Math.abs(st0.z)) * tanD;
      const dboxInset = dbox && (dbox.rootSheeting || fx <= dbox.chordPct / 100) ? dbox.sheetThickMm : 0;
      hMax = Math.min(hMax, 2 * (thickness * st.chord / 2 - dboxInset - ribWall - Math.abs(yTab - yMid)));
    }
    const h = Math.min(14, hMax - SLOT_CLEARANCE_MM);
    return h >= 8 ? { yc, h } : null;
  };
  const leClear = dbox?.plyLeFormer ? dbox.sheetThickMm + dbox.leFormerWidthMm : (stock?.leMm ?? 0);
  const x0 = st0.xLE + leClear + t / 2 + 3;
  const x1 = st0.xLE + st0.chord * 0.85;
  const front = spars.length ? xAt(spars[0].posPercent / 100) : x1;
  let best: { x: number; yc: number; h: number; front: boolean } | null = null;
  for (let x = x0; x <= x1; x += 1) {
    if (blocked.some(([bx, hw]) => Math.abs(x - bx) < hw + t / 2 + 3)) continue;
    const f = fit(x);
    if (!f) continue;
    const isFront = x < front;
    // Ahead of the front spar wins (thick, nothing else there); then the tallest slot
    if (!best || (isFront && !best.front) || (isFront === best.front && f.h > best.h + 0.5)) best = { x, ...f, front: isFront };
  }
  if (!best) return null;
  const { x, yc, h } = best;
  const z0 = Math.abs(st0.z);
  const yAt = (z: number) => yc + (Math.abs(z) - z0) * tanD;
  const zWallIn = getFuseInnerWidth(cfg, x) / 2;
  const zHole = zWallIn - 0.2 - boltDia / 2;
  return {
    x,
    height: h,
    thickness: t,
    material,
    boltDia,
    yAt,
    /** Span (|z|) of the tab: inner end, bolt hole, outer end (R1's outer face) */
    zIn: zHole - boltDia / 2 - 6,
    zHole,
    zOut: Math.abs(st1.z) + cfg.ribThickness / 2,
  };
}

/** Common board level for one wing half: JIG_TAB_MIN below the lowest rib point. */
export function jigBoardLevel(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>, ribUs: number[], throughFuse: boolean): number {
  let lowest = Infinity;
  ribUs.forEach((u, i) => {
    if (i === 0 && !throughFuse) return;
    const st = getWingStation3D(cfg, u, 1, null, false);
    for (const [fx, fy] of foil.lower) lowest = Math.min(lowest, boardY(fx * st.chord, fy * st.chord, st.chord, st.twistRad));
  });
  return Number.isFinite(lowest) ? lowest - JIG_TAB_MIN : 0;
}

/** Two break-off tabs (near LE and TE) that stand the rib on a flat board at the correct twist. */
export function addJigTabs(
  outline: Vec2[],
  chord: number,
  twist: number,
  board: number,
  avoid: [number, number][],
  uMin = -Infinity,
  uMax = Infinity
): Vec2[] {
  let { upper, lower } = splitAtLE(outline);
  const vBoard = (u: number) => (board + (u - 0.25 * chord) * Math.sin(twist)) / Math.cos(twist);
  const w = Math.min(JIG_TAB_W, chord * 0.06);
  const clear = (a: number, b: number) => a >= uMin && b <= uMax && avoid.every(([n0, n1]) => b + 2 < n0 || a - 2 > n1);
  for (const target of [0.1, 0.86]) {
    // Nudge the tab off any bottom spar-cap notch
    let fc = [0, 0.04, -0.04, 0.08, -0.08].map((d) => target + d).find((f) => clear(f * chord - w / 2, f * chord + w / 2));
    // Rear tab on a rib cut short (TE stock, aileron/flap hinge spar): the rearmost clear spot ahead of
    // the rib's end, so every rib stands on two tabs
    if (fc === undefined && target > 0.5)
      for (let b = Math.min(uMax, chord) - 1; b - w > 0.45 * chord; b -= 1)
        if (clear(b - w, b)) {
          fc = (b - w / 2) / chord;
          break;
        }
    if (fc === undefined) continue;
    const a = fc * chord - w / 2;
    const b = fc * chord + w / 2;
    lower = [
      ...lower.filter(([u]) => u < a),
      [a, vAt(lower, a)],
      [a, vBoard(a)],
      [b, vBoard(b)],
      [b, vAt(lower, b)],
      ...lower.filter(([u]) => u > b),
    ];
  }
  return [...upper.slice(0, -1), ...lower];
}

export function buildWingParts(
  cfg: PlaneConfig,
  foil: ReturnType<typeof generateAirfoil>,
  stress: WingStressResult | null,
  applyFlex: boolean
): { ribs: StructuralPart[]; joiner: StructuralPart | null; lockTab: StructuralPart | null; dihedralGauge: StructuralPart | null; aileron: StructuralPart | null; flap: StructuralPart | null; wingSkin: StructuralPart | null; dboxSkin: StructuralPart | null; rootSheets: StructuralPart[]; leFormer: StructuralPart | null; servo: StructuralPart[] } {
  const parts: StructuralPart[] = [];
  // ---- WING RIBS (+ joiner slot, spar notches, jig tabs) ----
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const throughFuse = getWingRootU(cfg) > 0;
  const ribUs = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
  // Stress-free stations define cut geometry (slots/tabs); flexed stations only move the 3D copies.
  const ribStation = (u: number) => getWingStation3D(cfg, u, 1, null, false);
  const joiner = planJoiner(cfg, foil, ribUs.map((u) => ribStation(u).z));
  // Strutted plug-in high wing: the carbon main spar stubs and the spar box replace the ply joiner
  const sparJoin = getSparJoin(cfg) != null;
  // Built-up flying wing: a short carbon tube through the pod joins the halves (no ply joiner)
  const tube = getWingJoinTube(cfg);
  const tubeLock = getTubeLock(cfg);
  const enabledSpars = cfg.spars.filter((sp) => sp.enabled);
  const stock = getWingStock(cfg);
  const dbox = getWingDbox(cfg);
  const jigBoardY = jigBoardLevel(cfg, foil, ribUs, throughFuse);
  const servoBays = getWingServoBays(cfg);
  const pin = getWingPin(cfg, foil);
  const lock = getWingLockTab(cfg, foil);
  const zones = getWingSurfaceZones(cfg);
  const twinNac = getTwinNacelle(cfg);

  for (let i = 0; i <= halfRibs; i++) {
    const u = ribUs[i];
    const isCentre = i === 0 && !throughFuse;
    // Saddle wing: one centre rib. Through-fuselage wing: a root rib on each fuselage side.
    const sides: (-1 | 1)[] = isCentre ? [1] : [-1, 1];
    const st0 = ribStation(u);
    const chord = st0.chord;
    let outline = cleanLoop(foil.loop.map(([fx, fy]) => [fx * chord, fy * chord] as Vec2));
    // Built-up D-box sheeting: step down the rib contour inside the D-box region by the sheet thickness
    // so the wrapped thin balsa sheet sits flush with the airfoil surface behind it.
    if (dbox) {
      const sheetEndFx = dbox.rootSheeting && i <= 1 ? getRootSheetEndFx(cfg, chord) : undefined;
      outline = stepDownRibForDbox(outline, chord, dbox, sheetEndFx);
    }
    // Built-up: the rib nose is cut flat behind the full-height LE stock (glued on, sanded to the
    // airfoil) unless replaced by the slotted plywood LE former; ribs inside an aileron/elevon or
    // flap span stop at its hinge spar.
    // Each zone runs rib to rib (same bounding ribs as the hinge spar / surface stock in sticks.ts)
    const zone = zones.find((z) => u > z.u0 + 1e-6 && u < z.u1 - 1e-6);
    const ribU0 = stock && !dbox?.plyLeFormer ? stock.leMm : 0;
    // The root rib and the tip rib in front of a rounded tip run to a sharp TE, as the references the
    // TE is lined up / sanded to (the TE stock, flaps and ailerons butt against their faces)
    const fullTE = i === 0 || (i === halfRibs && getTipExtMm(cfg) > 0);
    const defaultU1 = stock && !fullTE ? chord - Math.min(stock.teWidthMm, chord * 0.3) : chord;
    const ribU1 = zone ? Math.min(defaultU1, chord * (1 - zone.chordPct / 100) - 3) : defaultU1;
    if (ribU0 > 0 || ribU1 < chord - 1e-4) {
      outline = cleanLoop(clipU(outline, ribU0, ribU1));
    }
    const holes: PartHole[] = [];
    const lowerNotches: [number, number][] = [];

    for (const sp of enabledSpars) {
      const uc = (sp.posPercent / 100) * chord;
      const h = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const mount = sp.mount ?? 'through';
      if (mount === 'through') {
        const info = getAirfoilMidAndHeightAt(foil, sp.posPercent / 100);
        const hole: PartHole = { shape: sp.shape, cx: uc, cy: info.midZ * chord, w: sp.sizeMm, h, layer: 'SPAR_HOLES' };
        // A spar too big for this rib (thin section, or inside the LE/TE stock) can't be cut here
        if (holeInside(hole, outline)) holes.push(hole);
      } else {
        // Open spar-cap notch from the surface; the cap's outer face sits flush with the skin line.
        outline = notchSurface(outline, uc - sp.sizeMm / 2, uc + sp.sizeMm / 2, h, mount === 'top' ? 'upper' : 'lower');
        if (mount === 'bottom') lowerNotches.push([uc - sp.sizeMm / 2, uc + sp.sizeMm / 2]);
      }
    }

    // Servo hatch bearers sit in open notches in the bottom of the two bay ribs
    for (const n of servoBays.flatMap((b) => getHatchNotches(cfg, b, i))) {
      const a = n.u - HATCH_BEARER_W / 2 - SLOT_CLEARANCE_MM / 2;
      const b = n.u + HATCH_BEARER_W / 2 + SLOT_CLEARANCE_MM / 2;
      const { lower } = splitAtLE(outline);
      const depth = Math.max(0.5, n.vCeil - vAt(lower, (a + b) / 2));
      outline = notchSurface(outline, a, b, depth, 'lower');
      lowerNotches.push([a, b]);
    }

    // 3D-printed nacelle wing bolts: their ply pads sit flush in notches in the top and bottom of the bay ribs
    for (const n of getNacelleBoltNotches(cfg, i, st0.xLE)) {
      outline = notchSurface(outline, n.a, n.b, n.depth, 'upper');
      outline = notchSurface(outline, n.a, n.b, n.depth, 'lower');
      lowerNotches.push([n.a, n.b]);
    }

    // Plug-in wing: the anti-rotation pin is glued through R0 and R1
    if (pin && i <= 1) {
      const ph: PartHole = { shape: 'round', cx: pin.fx * chord, cy: pin.fy * chord, w: pin.dia + SLOT_CLEARANCE_MM, h: pin.dia + SLOT_CLEARANCE_MM, layer: 'WING_PIN' };
      if (holeInside(ph, outline)) holes.push(ph);
    }

    // Plug-in wing: the wing-lock tab is glued through R0 and R1
    if (lock && i <= 1) {
      const c = new THREE.Vector3(lock.x, lock.yAt(st0.z), st0.z).applyMatrix4(ribMatrix(st0).invert());
      holes.push({ shape: 'square', cx: c.x, cy: c.y, w: lock.thickness + SLOT_CLEARANCE_MM, h: lock.height + SLOT_CLEARANCE_MM, layer: 'LOCK_TAB_SLOT' });
    }

    // Flying wing: the wing-lock tab on the joiner tube is glued through R0 and R1
    if (tubeLock && i <= 1) {
      const c = new THREE.Vector3(tubeLock.x, tubeLock.yc, st0.z).applyMatrix4(ribMatrix(st0).invert());
      holes.push({ shape: 'square', cx: c.x, cy: c.y, w: tubeLock.t + SLOT_CLEARANCE_MM, h: tubeLock.h + SLOT_CLEARANCE_MM, layer: 'LOCK_TAB_SLOT' });
    }

    // Flying wing: the joiner tube runs level through the inner ribs (its line in this rib's frame)
    if (tube && Math.abs(st0.z) <= tube.halfL + 0.5) {
      const c = new THREE.Vector3(tube.x, tube.yc, st0.z).applyMatrix4(ribMatrix(st0).invert());
      holes.push({ shape: 'round', cx: c.x, cy: c.y, w: tube.hole, h: tube.hole, layer: 'JOINER_TUBE' });
    }

    if (!sparJoin && !tube && Math.abs(st0.z) <= joiner.halfL + 0.5) {
      // Joiner slot: the joiner's centre point expressed in this rib's local frame
      const toLocal = ribMatrix(st0).invert();
      const c = new THREE.Vector3(joiner.x, joiner.yAt(st0.z), st0.z).applyMatrix4(toLocal);
      holes.push({
        shape: 'square',
        cx: c.x,
        cy: c.y,
        w: joiner.thickness + SLOT_CLEARANCE_MM,
        h: joiner.height + SLOT_CLEARANCE_MM,
        layer: 'JOINER_SLOT',
      });
    }

    // Servo extension lead runs inboard through every rib from the root to the servo bay
    // (Servo lead pass-through is now handled by the centered mid-bay lightening cutout below, with fallback.)

    // Lightening & servo-plug pass-through cutouts (rounded rectangles, centered cleanly between spars).
    // Standard 3-pin JR/Futaba servo connector plug is ~8.5×3.2 mm, so minimum opening is 10×6 mm.
    // Because the centered bay cutout already passes servo leads cleanly, we only fall back to the
    // small round SERVO_LEAD hole if no centered lightening cutout fits on this rib.
    const makeRoundedRect = (cx: number, cy: number, w: number, h: number, r: number): Vec2[] => {
      const rr = Math.min(r, w / 2 - 0.3, h / 2 - 0.3);
      const pts: Vec2[] = [];
      const corners: [number, number, number][] = [
        [cx + w / 2 - rr, cy + h / 2 - rr, 0],
        [cx - w / 2 + rr, cy + h / 2 - rr, Math.PI / 2],
        [cx - w / 2 + rr, cy - h / 2 + rr, Math.PI],
        [cx + w / 2 - rr, cy - h / 2 + rr, (3 * Math.PI) / 2],
      ];
      for (const [ox, oy, a0] of corners) {
        for (let k = 0; k <= 3; k++) {
          const a = a0 + (k / 3) * (Math.PI / 2);
          pts.push([ox + Math.cos(a) * rr, oy + Math.sin(a) * rr]);
        }
      }
      return pts;
    };

    const sparFracs = enabledSpars.map((s) => s.posPercent / 100).sort((a, b) => a - b);
    const midBayFx = sparFracs.length >= 2 ? (sparFracs[0] + sparFracs[1]) / 2 : 0.46;
    const refThick = getAirfoilMidAndHeightAt(foil, midBayFx).thickness * chord;
    const uniformH = Math.min(14, Math.max(6.5, refThick * 0.48));
    let hasMidLighteningHole = false;

    // A bay long enough gets a row of 2–3 holes with 6 mm webs instead of one: lighter, while the
    // webs keep tying the upper and lower rib caps together. Returns false if no row fits.
    const ROW_WEB = 6;
    const ROW_MARGIN = 5;
    const ROW_MIN_W = 12;
    const ROW_MAX_W = 30;
    const sparSpans = enabledSpars
      .map((s) => [(s.posPercent / 100) * chord - s.sizeMm / 2, (s.posPercent / 100) * chord + s.sizeMm / 2] as const)
      .sort((p, q) => p[0] - q[0]);
    const holeH = (cx: number, w: number) => {
      const t = Math.min(
        getAirfoilMidAndHeightAt(foil, (cx - w / 2) / chord).thickness,
        getAirfoilMidAndHeightAt(foil, (cx + w / 2) / chord).thickness
      );
      return Math.min(uniformH, t * chord * 0.54);
    };
    const placeRow = (a: number, b: number): boolean => {
      const len = b - a;
      const nFit = Math.min(3, Math.floor((len + ROW_WEB) / (ROW_MIN_W + ROW_WEB)));
      if (nFit < 2) return false;
      const nWant = Math.min(nFit, Math.max(2, Math.ceil((len + ROW_WEB) / (ROW_MAX_W + ROW_WEB))));
      for (let n = nWant; n >= 2; n--) {
        const w = Math.min(ROW_MAX_W, (len - (n - 1) * ROW_WEB) / n);
        const x0 = (a + b) / 2 - (n * w + (n - 1) * ROW_WEB) / 2;
        const row: PartHole[] = [];
        for (let k = 0; k < n; k++) {
          const cx = x0 + w / 2 + k * (w + ROW_WEB);
          const h = holeH(cx, w);
          if (h < 6) break;
          const cy = getAirfoilMidAndHeightAt(foil, cx / chord).midZ * chord;
          const hole: PartHole = { shape: 'poly', cx, cy, w, h, layer: 'LIGHTENING_HOLES', points: makeRoundedRect(cx, cy, w, h, Math.min(3, h * 0.35)) };
          const clear = holes.every((o) => Math.abs(o.cx - cx) > (o.w + w) / 2 + 3.5 || Math.abs(o.cy - cy) > (o.h + h) / 2 + 3.5);
          if (!clear || !holeInside(hole, outline)) break;
          row.push(hole);
        }
        if (row.length === n) {
          holes.push(...row);
          return true;
        }
      }
      return false;
    };
    const skipRibLightening = cfg.planeType === 'cessna172_foam';
    const placeVaInBay = (a: number, b: number): boolean => {
      // Skip R0, R1 and R2 so they keep standard wide pass-through holes for the servo leads & plugs
      if (cfg.lighteningMotif !== 'va' || i <= 2 || b - a < 16) return false;
      const cx = (a + b) / 2;
      const baseW = b - a;
      const baseH = Math.min(uniformH * 1.15, holeH(cx, baseW) * 1.12);
      const baseCy = getAirfoilMidAndHeightAt(foil, cx / chord).midZ * chord;
      // Try full size first, then slight upward shift / smaller scale so ribs with bottom servo-hatch
      // bearer notches (e.g. R3/R4) still fit a clean VA motif strictly inside the rib outline.
      for (const [wScale, hScale, dy] of [
        [1.0, 1.0, 0],
        [0.92, 0.88, 1.5],
        [0.85, 0.8, 2.5],
        [0.78, 0.72, 3.5],
      ] as const) {
        const va = buildVaHolesInBox(cx, baseCy + dy, baseW * wScale, baseH * hScale, 'LIGHTENING_HOLES');
        if (!va) continue;
        const fits = va.every(
          (vh) =>
            holeInside(vh, outline) &&
            holes.every((o) => Math.abs(o.cx - vh.cx) > (o.w + vh.w) / 2 + 2.5 || Math.abs(o.cy - vh.cy) > (o.h + vh.h) / 2 + 2.5)
        );
        if (fits) {
          holes.push(...va);
          return true;
        }
      }
      return false;
    };
    let midRow = false;
    let aftRow = false;
    if (!skipRibLightening && sparSpans.length >= 2) {
      const midA = sparSpans[0][1] + ROW_MARGIN;
      const midB = sparSpans[1][0] - ROW_MARGIN;
      midRow = placeVaInBay(midA, midB) || placeRow(midA, midB);
      // Behind the last spar: up to where the section is still deep enough for a 6.5 mm hole
      const a = sparSpans[sparSpans.length - 1][1] + ROW_MARGIN;
      let b = ribU1 - 10;
      while (b > a && getAirfoilMidAndHeightAt(foil, b / chord).thickness * chord * 0.54 < 6.5) b -= 2;
      aftRow = placeRow(a, b);
      // Too thin for a row of slots: round holes, each as large as the section allows there
      if (!aftRow) {
        // Tighter margins than the slots: a round hole spreads the load, 4.5 mm webs are enough
        const end = ribU1 - 4.5;
        let x = sparSpans[sparSpans.length - 1][1] + 3.5;
        while (x < end) {
          const t0 = getAirfoilMidAndHeightAt(foil, Math.min(1, x / chord)).thickness * chord;
          let d = Math.min(12, t0 * 0.55);
          const tEnd = getAirfoilMidAndHeightAt(foil, Math.min(1, (x + d) / chord)).thickness * chord;
          d = Math.min(d, tEnd * 0.55, end - x);
          if (d < 4) break;
          const cx = x + d / 2;
          const cy = getAirfoilMidAndHeightAt(foil, cx / chord).midZ * chord;
          const hole: PartHole = { shape: 'round', cx, cy, w: d, h: d, layer: 'LIGHTENING_HOLES' };
          const clear = holes.every((o) => Math.abs(o.cx - cx) > (o.w + d) / 2 + 3.4 || Math.abs(o.cy - cy) > (o.h + d) / 2 + 3.4);
          if (clear && holeInside(hole, outline)) {
            holes.push(hole);
            aftRow = true;
            x += d + ROW_WEB - 1;
          } else x += 2;
        }
      }
    }
    if (midRow) hasMidLighteningHole = true;

    if (!skipRibLightening)
    for (const [fx, wFrac, isMid] of [
      [0.14, 0.08, false],
      ...(midRow ? [] : [[midBayFx, 0.14, true] as const]),
      ...(aftRow ? [] : [[0.74, 0.095, false] as const]),
    ] as const) {
      const baseCx = fx * chord;
      const offsets = isMid ? [0, 10, 18, -8] : [0];
      for (const dx of offsets) {
        const cx = baseCx + dx;
        if (cx > ribU1 - 14 || cx < 16) continue;
        const afL = getAirfoilMidAndHeightAt(foil, cx / chord);
        const localThick = afL.thickness * chord;
        const h = Math.min(uniformH, localThick * 0.54);
        const w = Math.min(30, Math.max(10, chord * wFrac));
        if (h < 6) continue;
        const pts = makeRoundedRect(cx, afL.midZ * chord, w, h, Math.min(3, h * 0.35));
        const hole: PartHole = {
          shape: 'poly',
          cx,
          cy: afL.midZ * chord,
          w,
          h,
          layer: 'LIGHTENING_HOLES',
          points: pts,
        };
        const clear = holes.every(
          (o) =>
            Math.abs(o.cx - hole.cx) > (o.w + w) / 2 + 3.5 ||
            Math.abs(o.cy - hole.cy) > (o.h + h) / 2 + 3.5
        );
        if (clear && holeInside(hole, outline)) {
          holes.push(hole);
          if (isMid) hasMidLighteningHole = true;
          break;
        }
      }
    }

    // Fallback: only add the small round servo-lead / ESC-lead hole if the centered bay cutout didn't fit
    if (!hasMidLighteningHole) {
      for (const bay of servoBays) {
        const lead = getServoLeadHole(bay, i, chord, getAirfoilMidAndHeightAt(foil, bay.chordFrac).midZ * chord);
        if (!lead) continue;
        for (const du of [0, 9, -9, 18, -18]) {
          const h = { ...lead, cx: lead.cx + du };
          const clear = holes.every((o) => Math.abs(o.cx - h.cx) > (o.w + h.w) / 2 + 2 || Math.abs(o.cy - h.cy) > (o.h + h.h) / 2 + 2);
          if (clear && holeInside(h, outline)) {
            holes.push(h);
            hasMidLighteningHole = true;
            break;
          }
        }
      }
      // Twin nacelle ESC leads also run inboard from the nacelle to the fuselage
      if (!hasMidLighteningHole && twinNac && u * (cfg.wingspan / 2) < twinNac.zc) {
        const leadCy = getAirfoilMidAndHeightAt(foil, midBayFx).midZ * chord;
        for (const du of [0, 10, -10, 18]) {
          const h: PartHole = { shape: 'round', cx: midBayFx * chord + du, cy: leadCy, w: 10, h: 10, layer: 'SERVO_LEAD' };
          const clear = holes.every((o) => Math.abs(o.cx - h.cx) > (o.w + h.w) / 2 + 2 || Math.abs(o.cy - h.cy) > (o.h + h.h) / 2 + 2);
          if (clear && holeInside(h, outline)) {
            holes.push(h);
            break;
          }
        }
      }
    }

    // Jig tabs reach a common flat building board, so washout is built in automatically.
    const jigUMin = dbox?.plyLeFormer ? dbox.sheetThickMm + dbox.leFormerWidthMm + 2 : ribU0 + 2;
    let cutOutline = isCentre ? undefined : addJigTabs(outline, chord, st0.twistRad, jigBoardY, lowerNotches, jigUMin, ribU1 - 2);
    // Horizontal half-lap slot notch at the rib nose for the 3×5 mm slotted plywood LE former
    if (dbox?.plyLeFormer) {
      outline = notchRibForPlyLeFormer(outline, foil, chord, dbox);
      if (cutOutline) cutOutline = notchRibForPlyLeFormer(cutOutline, foil, chord, dbox);
    }

    const instances = sides.map((side) => ribMatrix(getWingStation3D(cfg, u, side, stress, applyFlex)));
    parts.push({
      id: `rib_${i}`,
      label: i === 0 ? (throughFuse ? 'R0 Root' : 'R0 Center') : `R${i}`,
      kind: 'wing_rib',
      ...resolvePartSpec(cfg, `rib_${i}`, cfg.materials.wingRibs, cfg.ribThickness),
      outline,
      cutOutline,
      holes,
      instances,
    });
  }

  const ribs = parts.splice(0);
  // ---- WING DIHEDRAL JOINER (vertical plate just aft of the main spar; ends flush at a rib) ----
  if (!sparJoin && !tube) {
    const { material } = resolvePartSpec(cfg, 'wing_joiner', cfg.materials.wingJoiner, joiner.thickness);
    const { halfL, height: joinH, x } = joiner;
    const dy = halfL * Math.tan((cfg.dihedralDeg * Math.PI) / 180);
    parts.push({
      id: 'wing_joiner',
      label: `Wing Joiner (${cfg.dihedralDeg}°)`,
      kind: 'wing_joiner',
      material,
      thicknessMm: joiner.thickness,
      outline: [
        [-halfL, dy - joinH / 2],
        [0, -joinH / 2],
        [halfL, dy - joinH / 2],
        [halfL, dy + joinH / 2],
        [0, joinH / 2],
        [-halfL, dy + joinH / 2],
      ],
      holes: [],
      // u = +Z (span), v = +Y (up), w = −X
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(x, joiner.yAt(0), 0))],
    });
  }

  // ---- WING LOCK TABS (one per half; same outline, the left copy mirrored) ----
  if (lock) {
    const { zIn, zOut, zHole, height: h } = lock;
    parts.push({
      id: 'wing_lock_tab',
      label: 'Wing Lock Tab (baut M3)',
      kind: 'wing_joiner',
      material: lock.material,
      thicknessMm: lock.thickness,
      outline: [
        [zIn, lock.yAt(zIn) - h / 2],
        [zOut, lock.yAt(zOut) - h / 2],
        [zOut, lock.yAt(zOut) + h / 2],
        [zIn, lock.yAt(zIn) + h / 2],
      ],
      holes: [{ shape: 'round', cx: zHole, cy: lock.yAt(zHole), w: lock.boltDia, h: lock.boltDia, layer: 'WING_BOLT' }],
      // Right: u = +Z, v = +Y, w = −X. Left: u = −Z, v = +Y, w = +X (mirror, still right-handed)
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(lock.x, 0, 0)), frame(NEG(Z), Y, X, new THREE.Vector3(lock.x, 0, 0))],
    });
  }

  // Flying wing: lock tab against the spar box's back former, bolted into a T-nut below the tunnel
  if (tubeLock) {
    const L = tubeLock;
    const yTop = L.yc + L.h / 2;
    const yLow = L.yc - L.h / 2;
    const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    let outline = unionPolygons(rect(L.zIn, L.zOut, yLow, yTop), [rect(L.zIn, L.zInner - 2, L.yBolt - L.bossR, yTop)]);
    const r = roundCorners(outline, 2);
    if (r.length >= 3) outline = r;
    parts.push({
      id: 'wing_lock_tab',
      label: 'Wing Lock Tab (baut M3 ke spar box)',
      kind: 'wing_joiner',
      material: L.material,
      thicknessMm: L.t,
      outline,
      holes: [{ shape: 'round', cx: L.zBolt, cy: L.yBolt, w: L.boltDia, h: L.boltDia, layer: 'WING_BOLT' }],
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(L.x, 0, 0)), frame(NEG(Z), Y, X, new THREE.Vector3(L.x, 0, 0))],
    });
  }

  // ---- AILERON / ELEVON and FLAP (2× separate cuttable trapezoidal sheet panels each) ----
  // Built-up kits use tapered surface stock (cut list, sticks.ts); the flat sheet panel is for the
  // other styles, where the control surface is cut from the wing panel material.
  const surfacePanel = (z: (typeof zones)[number]): StructuralPart | null => {
    if (stock) return null;
    const { u0, u1 } = z;
    const cf = z.chordPct / 100;
    const gap = 1.5; // hinge clearance (mm)
    const stR0 = getWingStation3D(cfg, u0, 1, stress, applyFlex);
    const stR1 = getWingStation3D(cfg, u1, 1, stress, applyFlex);
    const afH = getAirfoilMidAndHeightAt(foil, 1 - cf);
    const pR0 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, afH.midZ, stR0));
    const pR1 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, afH.midZ, stR1));
    const spanLen = Math.max(12, pR0.distanceTo(pR1));
    const c0 = Math.max(10, stR0.chord * cf - gap);
    const c1 = Math.max(10, stR1.chord * cf - gap);

    // Local 2D trapezoid: u = along hinge span (0..spanLen), v = aft chord (0..c0/c1)
    const outline: Vec2[] = [
      [0, 0],
      [spanLen, 0],
      [spanLen, c1],
      [0, c0],
    ];

    const makeInstance = (side: -1 | 1): THREE.Matrix4 => {
      const s0 = getWingStation3D(cfg, u0, side, stress, applyFlex);
      const s1 = getWingStation3D(cfg, u1, side, stress, applyFlex);
      const h0 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, afH.midZ, s0));
      const h1 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, afH.midZ, s1));
      const te0 = new THREE.Vector3(...airfoilPointToWorld(1, 0, s0));
      const uAxis = new THREE.Vector3().subVectors(h1, h0).normalize();
      const vRaw = new THREE.Vector3().subVectors(te0, h0).normalize();
      const wAxis = new THREE.Vector3().crossVectors(uAxis, vRaw).normalize();
      const vAxis = new THREE.Vector3().crossVectors(wAxis, uAxis).normalize();
      const origin = h0.clone().addScaledVector(vAxis, gap);
      return frame(uAxis, vAxis, wAxis, origin);
    };

    const defMat = cfg.materials.tail;
    const defThick = getMaterial(defMat).thicknessMm;
    // CA hinge position marks along the aileron leading edge (2 for short, 3 for long ailerons)
    const hingeFracs = spanLen > 220 ? [0.16, 0.5, 0.84] : [0.22, 0.78];
    const hingeMarks: PartHole[] = hingeFracs.map((f) => ({
      shape: 'square',
      cx: spanLen * f,
      cy: 3.5,
      w: 14,
      h: 1.2,
      layer: 'HINGE_MARK',
    }));
    const id = z.kind === 'flap' ? 'wing_flap' : 'wing_aileron';
    return {
      id,
      label: z.kind === 'flap' ? 'Flap' : cfg.hasTail ? 'Aileron' : 'Elevon',
      kind: z.kind === 'flap' ? 'wing_flap' : 'wing_aileron',
      ...resolvePartSpec(cfg, id, defMat, defThick),
      outline,
      holes: hingeMarks,
      instances: [makeInstance(-1), makeInstance(1)],
    };
  };
  const ailZone = zones.find((z) => z.kind === 'aileron');
  const flapZone = zones.find((z) => z.kind === 'flap');
  const aileron = ailZone ? surfacePanel(ailZone) : null;
  const flap = flapZone ? surfacePanel(flapZone) : null;

  // Built-up dihedral angle gauge (jig) for setting exact wing dihedral on the building board
  let dihedralGauge: StructuralPart | null = null;
  if (getBuildStyle(cfg) === 'builtup' && Math.abs(cfg.dihedralDeg) >= 0.5) {
    const rad = (Math.abs(cfg.dihedralDeg) * Math.PI) / 180;
    const baseW = 60;
    const footH = 12;
    const tipH = footH + Math.round(baseW * Math.tan(rad) * 10) / 10;
    const gSpec = resolvePartSpec(cfg, 'wing_dihedral_gauge', cfg.materials.wingRibs, cfg.ribThickness);
    dihedralGauge = {
      id: 'wing_dihedral_gauge',
      label: `Mal Sudut Dihedral (${Math.abs(cfg.dihedralDeg)}°)`,
      kind: 'wing_joiner',
      ...gSpec,
      outline: [
        [0, 0],
        [baseW, 0],
        [baseW, tipH],
        [0, footH],
      ],
      holes: [],
      instances: [frame(Z, Y, NEG(X), new THREE.Vector3(joiner.x, joiner.yAt(0) - footH, 12))],
    };
  }

  // Polyfoam 3mm wing skin sheet (flat developed wrap around the leading edge, 2× left/right)
  let wingSkin: StructuralPart | null = null;
  if (cfg.planeType === 'cessna172_foam' && cfg.materials.wingSkin !== 'film_covering') {
    const uRoot = getWingRootU(cfg);
    const stRoot = getWingStation3D(cfg, uRoot, 1, stress, applyFlex);
    const stTip = getWingStation3D(cfg, 1, 1, stress, applyFlex);
    const spanLen = Math.max(40, (1 - uRoot) * (cfg.wingspan / 2));
    const arcLen = (pts: [number, number][]) => {
      let s = 0;
      for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      return Math.max(1, s);
    };
    const arcUp = arcLen(foil.upper as [number, number][]);
    const arcLo = arcLen(foil.lower as [number, number][]);
    const skinMat = getMaterial(cfg.materials.wingSkin);
    const skinSpec = resolvePartSpec(cfg, 'wing_skin', cfg.materials.wingSkin, skinMat.thicknessMm);
    const rootPos = new THREE.Vector3(stRoot.xLE, stRoot.yBase, stRoot.z);
    wingSkin = {
      id: 'wing_skin',
      label: 'Kulit Sayap (lipat di LE)',
      kind: 'wing_skin',
      ...skinSpec,
      outline: [
        [0, -stRoot.chord * arcLo],
        [spanLen, -stTip.chord * arcLo],
        [spanLen, stTip.chord * arcUp],
        [0, stRoot.chord * arcUp],
      ],
      holes: [],
      instances: [frame(Z, X, Y, rootPos), frame(NEG(Z), X, Y, new THREE.Vector3(stRoot.xLE, stRoot.yBase, -stRoot.z))],
    };
  }

  const { dboxSkin, rootSheets, leFormer } = buildWingDboxParts(cfg, foil, stress, applyFlex);

  return {
    ribs,
    joiner: sparJoin || tube ? null : parts[0],
    lockTab: lock ? parts[sparJoin ? 0 : 1] : tubeLock ? parts[0] : null,
    dihedralGauge,
    aileron,
    flap,
    wingSkin,
    dboxSkin,
    rootSheets,
    leFormer,
    servo: servoBays.flatMap((b) => buildWingServoParts(cfg, b)),
  };
}
