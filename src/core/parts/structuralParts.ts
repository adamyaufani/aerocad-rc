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

export function buildStructuralParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StructuralPart[] {
  const stress = opts.stress ?? null;
  const applyFlex = opts.applyFlex ?? false;
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const parts: StructuralPart[] = [];

  // ---- WING RIBS ----
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const throughFuse = getWingRootU(cfg) > 0;
  for (let i = 0; i <= halfRibs; i++) {
    const u = getWingRibU(cfg, i, halfRibs);
    // Saddle wing: one centre rib. Through-fuselage wing: a root rib on each fuselage side.
    const sides: (-1 | 1)[] = i === 0 && !throughFuse ? [1] : [-1, 1];
    const sts = sides.map((side) => getWingStation3D(cfg, u, side, stress, applyFlex));
    const chord = sts[0].chord;
    const outline = cleanLoop(foil.loop.map(([fx, fy]) => [fx * chord, fy * chord] as Vec2));
    const holes: PartHole[] = [];
    for (const sp of cfg.spars) {
      if (!sp.enabled) continue;
      const sf = sp.posPercent / 100;
      const info = getAirfoilMidAndHeightAt(foil, sf);
      holes.push({
        shape: sp.shape,
        cx: sf * chord,
        cy: info.midZ * chord,
        w: sp.sizeMm,
        h: sp.shape === 'round' ? sp.sizeMm : sp.heightMm,
        layer: 'SPAR_HOLES',
      });
    }
    // Rib plane: u = chordwise (+X), v = up (+Y), w = span (+Z); washout twist about 25% chord.
    const instances = sts.map((st) =>
      new THREE.Matrix4()
        .makeTranslation(st.xLE + 0.25 * st.chord, st.yBase, st.z)
        .multiply(new THREE.Matrix4().makeRotationZ(-st.twistRad))
        .multiply(new THREE.Matrix4().makeTranslation(-0.25 * st.chord, 0, 0))
    );
    parts.push({
      id: `rib_${i}`,
      label: i === 0 ? (throughFuse ? 'R0 Root' : 'R0 Center') : `R${i}`,
      kind: 'wing_rib',
      material: cfg.materials.wingRibs,
      thicknessMm: cfg.ribThickness,
      outline,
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

  // ---- WING DIHEDRAL JOINER (vertical plate at 30% root chord, spans both wing roots) ----
  {
    const material = cfg.materials.wingJoiner;
    const t = getMaterial(material).thicknessMm;
    const halfL = Math.min(cfg.wingspan * 0.12, 130);
    const af30 = getAirfoilMidAndHeightAt(foil, 0.3);
    const joinH = Math.max(10, af30.thickness * cfg.rootChord * 0.7);
    const dy = halfL * Math.tan((cfg.dihedralDeg * Math.PI) / 180);
    const root = getWingStation3D(cfg, 0, 1, stress, applyFlex);
    parts.push({
      id: 'wing_joiner',
      label: `Wing Joiner (${cfg.dihedralDeg}°)`,
      kind: 'wing_joiner',
      material,
      thicknessMm: t,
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
      instances: [
        frame(Z, Y, NEG(X), new THREE.Vector3(cfg.wingOffsetX + 0.3 * cfg.rootChord, root.yBase + af30.midZ * cfg.rootChord, 0)),
      ],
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
