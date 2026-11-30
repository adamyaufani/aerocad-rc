import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MaterialId, PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingRibU, getWingRootU, getWingStation3D } from '../geometry/stations';
import { getBuildStyle } from '../buildStyle';
import { getMotorSize, getServoSize } from '../hardware/componentSizes';
import {
  FIN_DORSAL_T,
  FIN_TOP_ROUND_T,
  STAB_TIP_ROUND_U,
  finStation,
  getTailFrame,
  spanStations,
  stabStation,
} from '../geometry/tailPlanform';
import { clipU, getLongeronCentres, getLongeronSize, getWingStock, notchedBoxOutline } from './builtupStock';
import type { WingStressResult } from '../structure/wingStress';

/**
 * STRUCTURAL PARTS — the single source of truth for every flat, cut-from-sheet part.
 *
 * Each part is a 2D outline (+ holes) in its own local (u, v) plane, a sheet thickness, and one
 * 3D placement per physical copy. The 3D skeleton extrudes exactly these outlines, the cutting
 * templates lay out exactly these outlines, and W&B weighs exactly these outlines — so what you
 * see in the viewport is what you cut and what you weigh.
 *
 * Local frame per instance: u, v span the sheet; w is the thickness axis, centred (−t/2 … +t/2).
 */

export type Vec2 = [number, number];
export type PartKind =
  | 'wing_rib'
  | 'former'
  | 'firewall'
  | 'battery_tray'
  | 'wing_joiner'
  | 'tail_stab'
  | 'tail_elevator'
  | 'tail_fin'
  | 'tail_rudder'
  | 'hardpoint';

export const TAIL_KINDS: PartKind[] = ['tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder'];

export interface PartHole {
  shape: 'round' | 'square' | 'poly';
  cx: number;
  cy: number;
  w: number; // diameter or width (bounding box for 'poly')
  h: number; // diameter or height (bounding box for 'poly')
  layer: string;
  /** Closed outline for 'poly' holes (lattice openings), in part-local coordinates. */
  points?: Vec2[];
}

/** Polygon opening (e.g. a lattice bay) as a PartHole, with centroid + bbox filled in. */
export function polyHole(points: Vec2[], layer: string): PartHole {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const c = polyAreaCentroid(points);
  return {
    shape: 'poly',
    cx: c.cx,
    cy: c.cy,
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
    layer,
    points,
  };
}

export interface StructuralPart {
  id: string;
  label: string;
  kind: PartKind;
  material: MaterialId;
  thicknessMm: number;
  outline: Vec2[];
  holes: PartHole[];
  /** Outline as cut, when it differs from the finished part (e.g. rib jig tabs removed after gluing). */
  cutOutline?: Vec2[];
  /** Local (u, v, w) → world (mm). One matrix per physical copy; qty = instances.length. */
  instances: THREE.Matrix4[];
}

export interface PartBuildOptions {
  stress?: WingStressResult | null;
  applyFlex?: boolean;
}

/** Airfoil sampling shared by 3D ribs and rib templates. */
export const RIB_FOIL_POINTS = 40;

function cleanLoop(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) out.push(p);
  }
  if (out.length > 2) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-4) out.pop();
  }
  return out;
}

/** Basis-change matrix: local u, v, w axes (world directions) + origin. Axes must be right-handed. */
function frame(u: THREE.Vector3, v: THREE.Vector3, w: THREE.Vector3, origin: THREE.Vector3): THREE.Matrix4 {
  return new THREE.Matrix4().makeBasis(u, v, w).setPosition(origin);
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const NEG = (v: THREE.Vector3) => v.clone().negate();

/** Former / firewall plane at fuselage station x: u = −Z (span), v = +Y (up), w = +X (aft). */
function stationFrame(x: number, zc: number): THREE.Matrix4 {
  return frame(NEG(Z), Y, X, new THREE.Vector3(x, zc, 0));
}

export function getFirewallFormerIndex(cfg: PlaneConfig): number | null {
  if (cfg.propulsion.mode === 'single_tractor') return 0;
  if (cfg.propulsion.mode === 'single_pusher') return cfg.formerCount - 1;
  return null;
}

/** Keep the part of a polygon with a ≤ v ≤ b. */
function clipV(poly: Vec2[], a: number, b: number): Vec2[] {
  const sw = (p: Vec2[]) => p.map(([u, v]) => [v, u] as Vec2);
  return sw(clipU(sw(poly), a, b));
}

function pointInside([x, y]: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when a hole's bounding box lies entirely on the piece (so it can still be cut). */
function holeInside(h: PartHole, poly: Vec2[]): boolean {
  const pts: Vec2[] = h.points ?? [
    [h.cx - h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy - h.h / 2],
    [h.cx + h.w / 2, h.cy + h.h / 2],
    [h.cx - h.w / 2, h.cy + h.h / 2],
  ];
  return pts.every((p) => pointInside(p, poly));
}

/** Extra width/height given to every slot over the mating sheet's nominal size (mm). */
export const SLOT_CLEARANCE_MM = 0.2;

/** Rib local (u, v, w) → world: u chordwise, v up, w span; washout twist about 25% chord. */
function ribMatrix(st: ReturnType<typeof getWingStation3D>): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(st.xLE + 0.25 * st.chord, st.yBase, st.z)
    .multiply(new THREE.Matrix4().makeRotationZ(-st.twistRad))
    .multiply(new THREE.Matrix4().makeTranslation(-0.25 * st.chord, 0, 0));
}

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
function planJoiner(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>, ribZs: number[]): JoinerPlan {
  const thickness = getMaterial(cfg.materials.wingJoiner).thicknessMm;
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

function splitAtLE(poly: Vec2[]): { upper: Vec2[]; lower: Vec2[] } {
  let le = 0;
  for (let i = 1; i < poly.length; i++) if (poly[i][0] < poly[le][0]) le = i;
  return { upper: poly.slice(0, le + 1), lower: poly.slice(le) };
}

/** Linear interpolation of v at u along a polyline that is monotonic in u (either direction). */
function vAt(line: Vec2[], u: number): number {
  for (let i = 0; i < line.length - 1; i++) {
    const [u0, v0] = line[i];
    const [u1, v1] = line[i + 1];
    if ((u - u0) * (u - u1) <= 0 && u0 !== u1) return v0 + ((u - u0) / (u1 - u0)) * (v1 - v0);
  }
  return line[Math.abs(line[0][0] - u) < Math.abs(line[line.length - 1][0] - u) ? 0 : line.length - 1][1];
}

/**
 * Cut an open rectangular notch [a, b] into the upper or lower skin line of an airfoil loop
 * (loop runs TE → upper → LE → lower → TE). Depth is measured from the surface at the notch centre.
 */
function notchSurface(poly: Vec2[], a: number, b: number, depth: number, surface: 'upper' | 'lower'): Vec2[] {
  const { upper, lower } = splitAtLE(poly);
  const mid = (a + b) / 2;
  if (surface === 'upper') {
    const floor = vAt(upper, mid) - depth;
    const newUpper: Vec2[] = [
      ...upper.filter(([u]) => u > b),
      [b, vAt(upper, b)],
      [b, floor],
      [a, floor],
      [a, vAt(upper, a)],
      ...upper.filter(([u]) => u < a),
    ];
    return [...newUpper, ...lower.slice(1)];
  }
  const ceil = vAt(lower, mid) + depth;
  const newLower: Vec2[] = [
    ...lower.filter(([u]) => u < a),
    [a, vAt(lower, a)],
    [a, ceil],
    [b, ceil],
    [b, vAt(lower, b)],
    ...lower.filter(([u]) => u > b),
  ];
  return [...upper.slice(0, -1), ...newLower];
}

const JIG_TAB_W = 6;
const JIG_TAB_MIN = 4;

/** Height of a rib-local point above the (untwisted) building board frame. */
function boardY(u: number, v: number, chord: number, twist: number): number {
  return -(u - 0.25 * chord) * Math.sin(twist) + v * Math.cos(twist);
}

/** Common board level for one wing half: JIG_TAB_MIN below the lowest rib point. */
function jigBoardLevel(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>, ribUs: number[], throughFuse: boolean): number {
  let lowest = Infinity;
  ribUs.forEach((u, i) => {
    if (i === 0 && !throughFuse) return;
    const st = getWingStation3D(cfg, u, 1, null, false);
    for (const [fx, fy] of foil.lower) lowest = Math.min(lowest, boardY(fx * st.chord, fy * st.chord, st.chord, st.twistRad));
  });
  return Number.isFinite(lowest) ? lowest - JIG_TAB_MIN : 0;
}

/** Two break-off tabs (near LE and TE) that stand the rib on a flat board at the correct twist. */
function addJigTabs(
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
    const fc = [0, 0.04, -0.04, 0.08, -0.08].map((d) => target + d).find((f) => clear(f * chord - w / 2, f * chord + w / 2));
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

export function buildStructuralParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StructuralPart[] {
  const stress = opts.stress ?? null;
  const applyFlex = opts.applyFlex ?? false;
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const parts: StructuralPart[] = [];

  // ---- WING RIBS (+ joiner slot, spar notches, jig tabs) ----
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const throughFuse = getWingRootU(cfg) > 0;
  const ribUs = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
  // Stress-free stations define cut geometry (slots/tabs); flexed stations only move the 3D copies.
  const ribStation = (u: number) => getWingStation3D(cfg, u, 1, null, false);
  const joiner = planJoiner(cfg, foil, ribUs.map((u) => ribStation(u).z));
  const enabledSpars = cfg.spars.filter((sp) => sp.enabled);
  const stock = getWingStock(cfg);
  const jigBoardY = jigBoardLevel(cfg, foil, ribUs, throughFuse);

  for (let i = 0; i <= halfRibs; i++) {
    const u = ribUs[i];
    const isCentre = i === 0 && !throughFuse;
    // Saddle wing: one centre rib. Through-fuselage wing: a root rib on each fuselage side.
    const sides: (-1 | 1)[] = isCentre ? [1] : [-1, 1];
    const st0 = ribStation(u);
    const chord = st0.chord;
    let outline = cleanLoop(foil.loop.map(([fx, fy]) => [fx * chord, fy * chord] as Vec2));
    // Built-up: rib stops behind the LE stock and ahead of the TE stock
    const ribU0 = stock ? stock.leMm : 0;
    const ribU1 = stock ? chord - Math.min(stock.teWidthMm, chord * 0.3) : chord;
    if (stock) outline = cleanLoop(clipU(outline, ribU0, ribU1));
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

    if (Math.abs(st0.z) <= joiner.halfL + 0.5) {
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

    // Jig tabs reach a common flat building board, so washout is built in automatically.
    const cutOutline = isCentre ? undefined : addJigTabs(outline, chord, st0.twistRad, jigBoardY, lowerNotches, ribU0 + 2, ribU1 - 2);

    const instances = sides.map((side) => ribMatrix(getWingStation3D(cfg, u, side, stress, applyFlex)));
    parts.push({
      id: `rib_${i}`,
      label: i === 0 ? (throughFuse ? 'R0 Root' : 'R0 Center') : `R${i}`,
      kind: 'wing_rib',
      material: cfg.materials.wingRibs,
      thicknessMm: cfg.ribThickness,
      outline,
      cutOutline,
      holes,
      instances,
    });
  }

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
  const fwIdx = getFirewallFormerIndex(cfg);
  const longeron = getLongeronSize(cfg);
  const n = Math.max(2, cfg.formerCount);
  const holdDown = getWingHoldDown(cfg);
  // Front wing dowel goes into the last former ahead of the wing LE
  let dowelIdx = -1;
  if (holdDown) for (let i = 0; i < n; i++) if ((i / (n - 1)) * podLen < rootSt.xLE - 4 && i !== fwIdx) dowelIdx = i;
  for (let i = 0; i < n; i++) {
    const isFirewall = i === fwIdx;
    const material = isFirewall ? cfg.materials.firewall : cfg.materials.fuselage;
    const t = getMaterial(material).thicknessMm;
    // End formers sit fully inside the pod (flush with the nose / tail end), not half outside it.
    const xRaw = (i / (n - 1)) * podLen;
    const x = Math.min(Math.max(xRaw, t / 2), podLen - t / 2);
    const dims = getFuseDimsAtX(cfg, x);
    let outline = getFormerPoly2D(dims.w, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
    const holes: PartHole[] = [];
    if (longeron) {
      if (cfg.fuseShape === 'box') outline = notchedBoxOutline(dims.w, dims.h, longeron);
      else
        for (const [cu, cv] of getLongeronCentres(outline, dims.w, dims.h, cfg.fuseShape, longeron))
          holes.push({ shape: 'square', cx: cu, cy: cv, w: longeron + SLOT_CLEARANCE_MM, h: longeron + SLOT_CLEARANCE_MM, layer: 'LONGERON_SLOT' });
    }
    const isEdfStation = cfg.propulsion.mode === 'edf' && i >= 2;
    if (isFirewall) {
      // Cross ("X") motor mount: shaft/circlip clearance + two bolt pairs on the diagonals
      const mm = getMotorSize(cfg.propulsion.motorWeightG).mount;
      holes.push({ shape: 'round', cx: 0, cy: 0, w: mm.shaftClearMm, h: mm.shaftClearMm, layer: 'MOTOR_MOUNT' });
      const d = Math.SQRT1_2;
      for (const [spacing, dx, dy] of [
        [mm.spacingA, d, d],
        [mm.spacingB, d, -d],
      ] as const) {
        for (const sgn of [-1, 1]) {
          holes.push({
            shape: 'round',
            cx: sgn * dx * (spacing / 2),
            cy: sgn * dy * (spacing / 2),
            w: mm.holeMm,
            h: mm.holeMm,
            layer: 'MOTOR_MOUNT',
          });
        }
      }
    } else if (isEdfStation) {
      const ductDia = Math.min(cfg.propulsion.edfDiaMm, dims.w - 10, dims.h - 10);
      if (ductDia > 16) holes.push({ shape: 'round', cx: 0, cy: 0, w: ductDia, h: ductDia, layer: 'EDF_DUCT' });
    } else if (dims.w > 38 && dims.h > 38) {
      holes.push({ shape: 'square', cx: 0, cy: 0, w: dims.w * 0.55, h: dims.h * 0.55, layer: 'LIGHTENING_HOLES' });
    }
    if (i === dowelIdx && holdDown) {
      const vTop = Math.max(...outline.map((p) => p[1]));
      const vBot = Math.min(...outline.map((p) => p[1]));
      const leMid = rootSt.yBase + getAirfoilMidAndHeightAt(foil, 0.05).midZ * rootSt.chord - dims.zc;
      const r = holdDown.dowelDia / 2;
      const cv = Math.min(Math.max(leMid, vBot + r + 4), vTop - r - (longeron ?? 0) - 2);
      holes.push({ shape: 'round', cx: 0, cy: cv, w: holdDown.dowelDia + 0.2, h: holdDown.dowelDia + 0.2, layer: 'WING_DOWEL' });
    }

    // Wing saddle: a former inside the wing chord is cut where the wing passes, leaving a lower
    // piece (and an upper "turtle deck" piece when the wing goes through the fuselage).
    const band = isFirewall ? null : wingBandAt(x);
    const pieces: { outline: Vec2[]; holes: PartHole[]; top: boolean }[] = [];
    const top = Math.max(...outline.map((p) => p[1]));
    const bot = Math.min(...outline.map((p) => p[1]));
    if (band && band.low - dims.zc < top && band.high - dims.zc > bot) {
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
        if (holes.some((h) => h.layer === 'LIGHTENING_HOLES') && pw > 38 && ph > 38) {
          const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
          kept.push({ shape: 'square', cx: 0, cy, w: pw * 0.55, h: ph * 0.5, layer: 'LIGHTENING_HOLES' });
        }
        pieces.push({ outline: pc, holes: kept, top: isTop });
      }
    } else {
      pieces.push({ outline, holes, top: false });
    }
    for (const pc of pieces) {
      parts.push({
        id: pc.top ? `former_${i}_top` : `former_${i}`,
        label: isFirewall ? `F${i + 1} Firewall` : `F${i + 1}${pc.top ? ' atas' : ''} @ X=${Math.round(x)}`,
        kind: isFirewall ? 'firewall' : 'former',
        material,
        thicknessMm: t,
        outline: pc.outline,
        holes: pc.holes,
        instances: [stationFrame(x, dims.zc)],
      });
    }
  }

  // ---- BATTERY TRAY (horizontal plate directly under the pack) ----
  {
    const bat = computeBatteryMetrics(cfg.battery);
    const material = cfg.materials.batteryTray;
    const t = getMaterial(material).thicknessMm;
    const dims = getFuseDimsAtX(cfg, cfg.battery.posX);
    const L = Math.min(Math.max(bat.lengthMm + 24, 95), Math.max(40, podLen - 12));
    const W = Math.max(12, Math.min(Math.max(30, bat.widthMm + 16), dims.w - 6));
    const x0 = Math.min(Math.max(cfg.battery.posX - L / 2, 6), Math.max(6, podLen - L - 6));
    const yTop = dims.zc + cfg.battery.posZ - bat.heightMm / 2;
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

  // ---- HARDPOINTS (ply): servo tray, wing bolt plate, landing-gear plate ----
  parts.push(...buildHardpoints(cfg, foil));

  // ---- WING DIHEDRAL JOINER (vertical plate just aft of the main spar; ends flush at a rib) ----
  {
    const material = cfg.materials.wingJoiner;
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

  if (getBuildStyle(cfg) === 'builtup') parts.push(...buildLatticeTail(cfg));

  return parts;
}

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

function buildLatticeTail(cfg: PlaneConfig): StructuralPart[] {
  const out: StructuralPart[] = [];
  const tf = getTailFrame(cfg);
  const material = cfg.materials.tail;
  const t = getMaterial(material).thicknessMm;
  const hingeGap = 1.5;

  if (tf.hasStab) {
    // Local u = x − hX (aft), v = z (span). Hinge line straight at 70% root chord.
    const fw = Math.min(8, Math.max(5, tf.c0 * 0.06));
    const xh = tf.c0 * 0.7;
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
      const elevOutline: Vec2[] = [...ze.map((z) => [front(z), z] as Vec2), ...ze.slice().reverse().map((z) => [te(z), z] as Vec2)];
      out.push({
        id: 'tail_elevator',
        label: 'Elevator',
        kind: 'tail_elevator',
        material,
        thicknessMm: t,
        outline: cleanLoop(elevOutline),
        holes: latticeOpenings(ze[0], ze[ze.length - 1], front, te, ribZ, Math.max(4, fw * 0.8), (u, z) => [u, z]),
        instances: [stabFrame],
      });
    }
  }

  if (tf.hasFin) {
    // Local u = x − L (≤ 0), v = y − hZ (up). Rudder hinge at 35% of the base root chord.
    const fw = Math.min(8, Math.max(5, cfg.vStabRoot * 0.05));
    const H = cfg.vStabHeight;
    const xr = -cfg.vStabRoot * 0.35;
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
    const yr = ts.map((x) => x * H).filter((y) => -rudFront(y) > 4);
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

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

function polyAreaCentroid(poly: Vec2[]): { area: number; cx: number; cy: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const cr = x0 * y1 - x1 * y0;
    a += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) return { area: 0, cx: poly[0]?.[0] ?? 0, cy: poly[0]?.[1] ?? 0 };
  return { area: Math.abs(a), cx: cx / (6 * a), cy: cy / (6 * a) };
}

/** Net face area (outline minus holes, mm²) and its centroid in local (u, v). */
export function partAreaCentroid(part: StructuralPart): { area: number; cu: number; cv: number } {
  const o = polyAreaCentroid(part.outline);
  let area = o.area;
  let mu = o.area * o.cx;
  let mv = o.area * o.cy;
  for (const h of part.holes) {
    const ha =
      h.shape === 'poly' && h.points
        ? polyAreaCentroid(h.points).area
        : h.shape === 'round'
          ? Math.PI * (h.w / 2) * (h.h / 2)
          : h.w * h.h;
    area -= ha;
    mu -= ha * h.cx;
    mv -= ha * h.cy;
  }
  area = Math.max(0, area);
  return area > 0 ? { area, cu: mu / area, cv: mv / area } : { area: 0, cu: o.cx, cv: o.cy };
}

/** Total mass (g) of all copies and the mass-weighted world X of their centroids. */
export function partsMass(parts: StructuralPart[]): { massG: number; xMm: number } {
  let m = 0;
  let mx = 0;
  for (const p of parts) {
    const mat = getMaterial(p.material);
    const { area, cu, cv } = partAreaCentroid(p);
    const each = area * p.thicknessMm * mat.densityKgM3 * 1e-6;
    for (const inst of p.instances) {
      const x = new THREE.Vector3(cu, cv, 0).applyMatrix4(inst).x;
      m += each;
      mx += each * x;
    }
  }
  return { massG: m, xMm: m > 0 ? mx / m : 0 };
}

// ---------------------------------------------------------------------------
// 3D: extrude the exact cut outlines
// ---------------------------------------------------------------------------

export function partToShape(part: StructuralPart): THREE.Shape {
  const shape = new THREE.Shape(part.outline.map(([u, v]) => new THREE.Vector2(u, v)));
  for (const h of part.holes) {
    const path = new THREE.Path();
    if (h.shape === 'poly' && h.points) {
      path.setFromPoints(h.points.map(([u, v]) => new THREE.Vector2(u, v)));
      path.closePath();
    } else if (h.shape === 'round') {
      path.absellipse(h.cx, h.cy, h.w / 2, h.h / 2, 0, Math.PI * 2, true, 0);
    } else {
      path.moveTo(h.cx - h.w / 2, h.cy - h.h / 2);
      path.lineTo(h.cx - h.w / 2, h.cy + h.h / 2);
      path.lineTo(h.cx + h.w / 2, h.cy + h.h / 2);
      path.lineTo(h.cx + h.w / 2, h.cy - h.h / 2);
      path.closePath();
    }
    shape.holes.push(path);
  }
  return shape;
}

/** One merged, non-indexed BufferGeometry with every copy of every given part, extruded to thickness. */
export function buildPartsGeometry(parts: StructuralPart[]): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    if (part.outline.length < 3 || part.instances.length === 0) continue;
    const base = new THREE.ExtrudeGeometry(partToShape(part), {
      depth: part.thicknessMm,
      bevelEnabled: false,
      curveSegments: 20,
    });
    base.translate(0, 0, -part.thicknessMm / 2);
    base.deleteAttribute('uv');
    for (const inst of part.instances) pieces.push(base.clone().applyMatrix4(inst));
    base.dispose();
  }
  if (pieces.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    return empty;
  }
  const merged = mergeGeometries(pieces.map((g) => (g.index ? g.toNonIndexed() : g)), false) ?? new THREE.BufferGeometry();
  for (const g of pieces) g.dispose();
  return merged;
}

// ---------------------------------------------------------------------------
// STOCK STRIPS (built-up style): LE / TE stock and fuselage longerons.
// Bought as strip, cut to length — they appear in the template's cut list, not as laser parts.
// ---------------------------------------------------------------------------

export type StickKind = 'le' | 'te' | 'longeron';

export interface StickPart {
  id: string;
  label: string;
  kind: StickKind;
  material: MaterialId;
  /** Human-readable section, e.g. "6×6" or "▲ 20×6" */
  sectionLabel: string;
  /** Cross-section area (mm²) */
  sectionArea: number;
  /** One entry per physical piece: world-space section rings along its length (same point count each). */
  pieces: THREE.Vector3[][][];
}

function ringCentroid(r: THREE.Vector3[]): THREE.Vector3 {
  return r.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / r.length);
}

export function stickPieceLength(rings: THREE.Vector3[][]): number {
  let L = 0;
  for (let i = 1; i < rings.length; i++) L += ringCentroid(rings[i]).distanceTo(ringCentroid(rings[i - 1]));
  return L;
}

export function buildStickParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StickPart[] {
  const sticks: StickPart[] = [];
  const stress = opts.stress ?? null;
  const applyFlex = opts.applyFlex ?? false;
  const stock = getWingStock(cfg);

  if (stock) {
    const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
    const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
    const throughFuse = getWingRootU(cfg) > 0;
    const us = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
    if (!throughFuse) us[0] = 0;
    const upper = foil.upper;
    const lower = foil.lower;
    const vAtFoil = (line: [number, number][], fx: number) => vAt(line as Vec2[], fx);
    const le = stock.leMm;
    const teW = stock.teWidthMm;

    const leRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      const vc = getAirfoilMidAndHeightAt(foil, Math.min(0.2, le / 2 / st.chord)).midZ * st.chord;
      return ([[0, vc - le / 2], [le, vc - le / 2], [le, vc + le / 2], [0, vc + le / 2]] as Vec2[]).map(([u, v]) =>
        new THREE.Vector3(u, v, 0).applyMatrix4(m)
      );
    };
    const teRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      const w = Math.min(teW, st.chord * 0.3);
      const fx = 1 - w / st.chord;
      const vU = vAtFoil(upper, fx) * st.chord;
      const vL = vAtFoil(lower, fx) * st.chord;
      const vT = ((upper[upper.length - 1][1] + lower[lower.length - 1][1]) / 2) * st.chord;
      return ([[st.chord - w, vL], [st.chord, vT], [st.chord - w, vU]] as Vec2[]).map(([u, v]) =>
        new THREE.Vector3(u, v, 0).applyMatrix4(m)
      );
    };
    const half = (side: -1 | 1, ring: (st: ReturnType<typeof getWingStation3D>) => THREE.Vector3[]) =>
      us.map((u) => ring(getWingStation3D(cfg, u, side, stress, applyFlex)));
    const rootH = getAirfoilMidAndHeightAt(foil, 1 - teW / cfg.rootChord).thickness * cfg.rootChord;

    sticks.push({
      id: 'le_stock',
      label: 'Leading Edge',
      kind: 'le',
      material: 'balsa_strip',
      sectionLabel: `${le}×${le}`,
      sectionArea: le * le,
      pieces: [half(-1, leRing), half(1, leRing)],
    });
    sticks.push({
      id: 'te_stock',
      label: 'Trailing Edge (segitiga)',
      kind: 'te',
      material: 'balsa_strip',
      sectionLabel: `▲ ${teW}×${Math.max(3, Math.round(rootH))}`,
      sectionArea: 0.5 * teW * Math.max(3, rootH),
      pieces: [half(-1, teRing), half(1, teRing)],
    });
  }

  const s = getLongeronSize(cfg);
  if (s) {
    const podLen = getFuselagePodLength(cfg);
    const n = Math.max(2, cfg.formerCount);
    const stations = Array.from({ length: n }, (_, i) => Math.min(Math.max((i / (n - 1)) * podLen, 0.5), podLen - 0.5));
    const pieces: THREE.Vector3[][][] = [[], [], [], []];
    for (const x of stations) {
      const dims = getFuseDimsAtX(cfg, x);
      const outline = getFormerPoly2D(dims.w, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
      const m = stationFrame(x, dims.zc);
      getLongeronCentres(outline, dims.w, dims.h, cfg.fuseShape, s).forEach(([cu, cv], k) => {
        pieces[k].push(
          ([[cu - s / 2, cv - s / 2], [cu + s / 2, cv - s / 2], [cu + s / 2, cv + s / 2], [cu - s / 2, cv + s / 2]] as Vec2[]).map(
            ([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m)
          )
        );
      });
    }
    sticks.push({
      id: 'longeron',
      label: 'Longeron Fuselage',
      kind: 'longeron',
      material: 'balsa_strip',
      sectionLabel: `${s}×${s}`,
      sectionArea: s * s,
      pieces,
    });
  }
  return sticks;
}

/** Mass (g) and mass-weighted world X of stick parts. */
export function sticksMass(sticks: StickPart[]): { massG: number; xMm: number } {
  let m = 0;
  let mx = 0;
  for (const st of sticks) {
    const rho = getMaterial(st.material).densityKgM3 * 1e-6;
    for (const rings of st.pieces) {
      for (let i = 1; i < rings.length; i++) {
        const a = ringCentroid(rings[i - 1]);
        const b = ringCentroid(rings[i]);
        const seg = a.distanceTo(b) * st.sectionArea * rho;
        m += seg;
        mx += seg * (a.x + b.x) / 2;
      }
    }
  }
  return { massG: m, xMm: m > 0 ? mx / m : 0 };
}

/** Lofted 3D geometry for stick parts (flat-shaded prisms with end caps). */
export function buildSticksGeometry(sticks: StickPart[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (const st of sticks) {
    for (const rings of st.pieces) {
      if (rings.length < 2) continue;
      const K = rings[0].length;
      for (let i = 0; i < rings.length - 1; i++) {
        for (let k = 0; k < K; k++) {
          const kn = (k + 1) % K;
          tri(rings[i][k], rings[i][kn], rings[i + 1][kn]);
          tri(rings[i][k], rings[i + 1][kn], rings[i + 1][k]);
        }
      }
      for (const r of [rings[0], rings[rings.length - 1]]) for (let k = 1; k < K - 1; k++) tri(r[0], r[k], r[k + 1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// HARDPOINTS: servo tray, wing hold-down (dowel + bolt plate), landing-gear plate
// ---------------------------------------------------------------------------

export function hasLandingGear(cfg: PlaneConfig): boolean {
  return cfg.planeType === 'trainer' || cfg.planeType === 'aerobatic';
}

/** Main landing gear geometry shared by the gear plate, the 3D legs/wheels and W&B. */
export function getLandingGear(cfg: PlaneConfig) {
  if (!hasLandingGear(cfg)) return null;
  const x = cfg.wingOffsetX - 5; // main wheels just ahead of the wing LE (ahead of the CG)
  const dims = getFuseDimsAtX(cfg, x);
  const bottomY = dims.zc - dims.h / 2;
  const wheelDia = Math.round(Math.min(76, Math.max(40, cfg.fuseHeight * 0.55)));
  // Ground low enough for the prop tip to clear by 20 mm at the nose
  const noseY = getFuseDimsAtX(cfg, 0).zc;
  const groundY = Math.min(bottomY - wheelDia * 0.9, noseY - cfg.propulsion.propDiaMm / 2 - 20);
  return {
    x,
    bottomY,
    plateW: Math.max(20, dims.w - 4),
    wheelDia,
    groundY,
    track: Math.round(Math.max(dims.w * 1.6, cfg.wingspan * 0.18)),
    wireDia: cfg.wingspan > 1300 ? 3 : 2.5,
  };
}

/** Wing hold-down for saddle-mounted high wings: front dowel + rear bolt plate. */
export function getWingHoldDown(cfg: PlaneConfig) {
  if (cfg.wingMount !== 'high' || cfg.hasTwinBoom) return null;
  const root = getWingStation3D(cfg, 0, 1, null, false);
  return {
    dowelDia: cfg.wingspan > 1300 ? 8 : 6,
    boltHole: cfg.wingspan >= 1000 ? 5.2 : 4.2, // M5 / M4 nylon
    boltX: root.xLE + root.chord * 0.78,
    root,
  };
}

function buildHardpoints(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>): StructuralPart[] {
  const out: StructuralPart[] = [];
  const ply = cfg.materials.batteryTray;
  const t = getMaterial(ply).thicknessMm;
  const horiz = (x0: number, yMid: number) => frame(X, NEG(Z), Y, new THREE.Vector3(x0, yMid, 0));

  // Servo tray: servos stand through rectangular cutouts, screwed down through their ears
  const ts = cfg.electronics.tailServos;
  if (cfg.hasTail && ts.enabled) {
    const sv = getServoSize(ts.weightG);
    const dims = getFuseDimsAtX(cfg, ts.posX);
    const L = sv.lengthMm + 16;
    const W = Math.max(sv.thickMm * ts.count + 14, dims.w - 4);
    const earDrop = sv.heightMm * 0.27;
    const yTop = dims.zc + sv.heightMm / 2 - earDrop;
    const zOffs = ts.count >= 2 ? [-(sv.thickMm / 2 + 3), sv.thickMm / 2 + 3] : [0];
    const holes: PartHole[] = [];
    for (const z of zOffs) {
      const v = -z;
      holes.push({ shape: 'square', cx: L / 2, cy: v, w: sv.lengthMm + 0.6, h: sv.thickMm + 0.6, layer: 'SERVO_CUTOUT' });
      for (const sx of [-1, 1])
        holes.push({ shape: 'round', cx: L / 2 + sx * (sv.lengthMm / 2 + 2.8), cy: v, w: 1.6, h: 1.6, layer: 'SCREW_PILOT' });
    }
    out.push({
      id: 'hp_servo_tray',
      label: `Servo Tray (${sv.className})`,
      kind: 'hardpoint',
      material: ply,
      thicknessMm: t,
      outline: [
        [0, -W / 2],
        [L, -W / 2],
        [L, W / 2],
        [0, W / 2],
      ],
      holes,
      instances: [horiz(ts.posX - L / 2, yTop - t / 2)],
    });
  }

  // Rear wing bolt plate: under the wing's rear, nylon bolts come down through the wing into it
  const hd = getWingHoldDown(cfg);
  if (hd) {
    const fx = Math.min(1, Math.max(0, (hd.boltX - hd.root.xLE) / hd.root.chord));
    const yWingLow = hd.root.yBase + vAt(foil.lower as Vec2[], fx) * hd.root.chord;
    const dims = getFuseDimsAtX(cfg, hd.boltX);
    const W = Math.max(24, dims.w - 4);
    const L = 30;
    const sp = Math.min(W / 2 - 8, 25);
    out.push({
      id: 'hp_wing_bolt',
      label: 'Wing Bolt Plate',
      kind: 'hardpoint',
      material: ply,
      thicknessMm: t,
      outline: [
        [0, -W / 2],
        [L, -W / 2],
        [L, W / 2],
        [0, W / 2],
      ],
      holes: [-sp, sp].map((v) => ({ shape: 'round', cx: L / 2, cy: v, w: hd.boltHole, h: hd.boltHole, layer: 'WING_BOLT' })),
      instances: [horiz(hd.boltX - L / 2, Math.min(yWingLow, dims.zc + dims.h / 2) - 0.5 - t / 2)],
    });
  }

  // Landing-gear plate on the fuselage floor: wire gear held by nylon straps (4 screw holes)
  const lg = getLandingGear(cfg);
  if (lg) {
    const L = 40;
    const W = lg.plateW;
    const holes: PartHole[] = [];
    for (const u of [L / 2 - 12, L / 2 + 12])
      for (const v of [-(W / 2 - 7), W / 2 - 7]) holes.push({ shape: 'round', cx: u, cy: v, w: 2, h: 2, layer: 'SCREW_PILOT' });
    const lon = getLongeronSize(cfg) ?? 0;
    out.push({
      id: 'hp_gear_plate',
      label: 'Landing Gear Plate',
      kind: 'hardpoint',
      material: ply,
      thicknessMm: t,
      outline: [
        [0, -W / 2],
        [L, -W / 2],
        [L, W / 2],
        [0, W / 2],
      ],
      holes,
      instances: [horiz(lg.x - L / 2, lg.bottomY + lon + t / 2)],
    });
  }
  return out;
}
