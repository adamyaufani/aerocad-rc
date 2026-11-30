import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MaterialId, PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingRibU, getWingRootU, getWingStation3D } from '../geometry/stations';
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
export type PartKind = 'wing_rib' | 'former' | 'firewall' | 'battery_tray' | 'wing_joiner';

export interface PartHole {
  shape: 'round' | 'square';
  cx: number;
  cy: number;
  w: number; // diameter or width
  h: number; // diameter or height
  layer: string;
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
function addJigTabs(outline: Vec2[], chord: number, twist: number, board: number, avoid: [number, number][]): Vec2[] {
  let { upper, lower } = splitAtLE(outline);
  const vBoard = (u: number) => (board + (u - 0.25 * chord) * Math.sin(twist)) / Math.cos(twist);
  const w = Math.min(JIG_TAB_W, chord * 0.06);
  const clear = (a: number, b: number) => avoid.every(([n0, n1]) => b + 2 < n0 || a - 2 > n1);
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
  const jigBoardY = jigBoardLevel(cfg, foil, ribUs, throughFuse);

  for (let i = 0; i <= halfRibs; i++) {
    const u = ribUs[i];
    const isCentre = i === 0 && !throughFuse;
    // Saddle wing: one centre rib. Through-fuselage wing: a root rib on each fuselage side.
    const sides: (-1 | 1)[] = isCentre ? [1] : [-1, 1];
    const st0 = ribStation(u);
    const chord = st0.chord;
    let outline = cleanLoop(foil.loop.map(([fx, fy]) => [fx * chord, fy * chord] as Vec2));
    const holes: PartHole[] = [];
    const lowerNotches: [number, number][] = [];

    for (const sp of enabledSpars) {
      const uc = (sp.posPercent / 100) * chord;
      const h = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const mount = sp.mount ?? 'through';
      if (mount === 'through') {
        const info = getAirfoilMidAndHeightAt(foil, sp.posPercent / 100);
        holes.push({ shape: sp.shape, cx: uc, cy: info.midZ * chord, w: sp.sizeMm, h, layer: 'SPAR_HOLES' });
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
    const cutOutline = isCentre ? undefined : addJigTabs(outline, chord, st0.twistRad, jigBoardY, lowerNotches);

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
  const fwIdx = getFirewallFormerIndex(cfg);
  const n = Math.max(2, cfg.formerCount);
  for (let i = 0; i < n; i++) {
    const isFirewall = i === fwIdx;
    const material = isFirewall ? cfg.materials.firewall : cfg.materials.fuselage;
    const t = getMaterial(material).thicknessMm;
    // End formers sit fully inside the pod (flush with the nose / tail end), not half outside it.
    const xRaw = (i / (n - 1)) * podLen;
    const x = Math.min(Math.max(xRaw, t / 2), podLen - t / 2);
    const dims = getFuseDimsAtX(cfg, x);
    const outline = getFormerPoly2D(dims.w, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
    const holes: PartHole[] = [];
    const isEdfStation = cfg.propulsion.mode === 'edf' && i >= 2;
    if (isFirewall) {
      holes.push({ shape: 'round', cx: 0, cy: 0, w: 10, h: 10, layer: 'MOTOR_MOUNT' });
    } else if (isEdfStation) {
      const ductDia = Math.min(cfg.propulsion.edfDiaMm, dims.w - 10, dims.h - 10);
      if (ductDia > 16) holes.push({ shape: 'round', cx: 0, cy: 0, w: ductDia, h: ductDia, layer: 'EDF_DUCT' });
    } else if (dims.w > 38 && dims.h > 38) {
      holes.push({ shape: 'square', cx: 0, cy: 0, w: dims.w * 0.55, h: dims.h * 0.55, layer: 'LIGHTENING_HOLES' });
    }
    parts.push({
      id: `former_${i}`,
      label: isFirewall ? `F${i + 1} Firewall` : `F${i + 1} @ X=${Math.round(x)}`,
      kind: isFirewall ? 'firewall' : 'former',
      material,
      thicknessMm: t,
      outline,
      holes,
      instances: [stationFrame(x, dims.zc)],
    });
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

  return parts;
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
    const ha = h.shape === 'round' ? Math.PI * (h.w / 2) * (h.h / 2) : h.w * h.h;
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
    if (h.shape === 'round') {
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
