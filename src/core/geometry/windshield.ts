import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateWingAirfoil } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { airfoilPointToWorld, getWingRootU, getWingStation3D } from './stations';
import {
  cessnaV2PostCentreX,
  getCessnaDeckY,
  getCessnaStations,
  getCessnaV2WindowXs,
  getFirewallX,
  getFuseDimsAtX,
  isCessnaKit,
} from './fuselageShape';
import { getDashCrownX } from '../parts/batteryHatch';
import { getFuseSideThickness } from '../parts/fuseSides';
import type { Vec2 } from '../parts/types';

/**
 * Cessna copies: the clear windshield as one bent sheet of PET, a ruled surface between two curves the
 * kit glues it to, so it develops into an exact flat pattern (mika) and the 3D glass is that same sheet:
 *
 * - base: from the cowl crown's top at F2 round the crown (the cowl formers' superellipse) to the wall at
 *   the dashboard crown, then along the side wall's top edge (deck line) back to the front window post.
 *   Its plan view (how far back the base sweeps at the corners) follows the full-size windshield,
 *   measured from a 3D model of the C172 (Sketchfab "Cessna 172" by KOG_THORNS, CC-BY-4.0);
 * - top: under the wing, from the F3 face at the centreline straight out to the root rib's LE at the
 *   wall, then along R0's lower surface (the wall's roof lip) back to the post and down the post.
 *
 * Front rulings join the crown base to the line under the wing; side rulings lie in the wall plane and
 * fill the wall's windshield notch. Half sheet (z ≥ 0); the other half is its mirror.
 */
export interface WindshieldShape {
  /** Base points, centre → side end (world, z ≥ 0), matched one to one with `top`. */
  base: THREE.Vector3[];
  top: THREE.Vector3[];
  /** Rulings 0 … nFront − 1 are the front (wrapped) part; the rest lie in the wall plane. */
  nFront: number;
  /** F2 aft face (base centre) and the F3 face (top centre), world X. */
  x0: number;
  xTop: number;
  /** Dashboard crown X: the base reaches the wall here. */
  xWall: number;
  /** Deck line (side wall top edge) and the cowl crown's top, world Y. */
  deckY: number;
  crownTop: number;
  /** The cowl crown runs from the firewall (world X) to the windshield's base. */
  xCrown0: number;
  /** Body half width at stations over the crown, [x, half width], ascending x. */
  halfW: [number, number][];
}

/** Sheet thickness of the windshield (PET / mika). */
export const WINDSHIELD_T_MM = 0.5;
/** Glue overlap added round the developed outline (trim to fit). */
export const WINDSHIELD_FLANGE_MM = 3;

/**
 * Full-size base sweep in plan: fraction of the way back to the wall (0 at the centreline, 1 at the wall)
 * against the fraction of the half width. Most of the sweep happens in the outer third: the base runs
 * nearly straight across, then rounds the corner and meets the side almost tangent to it.
 */
const BASE_SWEEP: [number, number][] = [
  [0, 0],
  [0.32, 0],
  [0.54, 0.0105],
  [0.66, 0.046],
  [0.77, 0.104],
  [0.85, 0.184],
  [0.92, 0.3],
  [0.96, 0.466],
  [0.99, 0.694],
  [1, 1],
];

const lerpTable = (tab: [number, number][], u: number): number => {
  if (u <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    const [a0, b0] = tab[i - 1];
    const [a1, b1] = tab[i];
    if (u <= a1) return b0 + ((u - a0) / Math.max(a1 - a0, 1e-9)) * (b1 - b0);
  }
  return tab[tab.length - 1][1];
};

/** Same superellipse exponent as the cowl formers' crown and the dashboard crown rib. */
const CROWN_E = 2 / 2.6;

/** Crown height over the deck at fraction u = z / half width (1 at the centreline, 0 at the wall). */
const crownFrac = (u: number): number => {
  const c = Math.min(1, Math.abs(u)) ** (1 / CROWN_E);
  return Math.sqrt(Math.max(0, 1 - c * c)) ** CROWN_E;
};

const N_FRONT = 22;
const N_SIDE = 12;

export function getWindshieldShape(cfg: PlaneConfig): WindshieldShape | null {
  if (
    !isCessnaKit(cfg) ||
    cfg.planeType === 'piper_j3' ||
    cfg.hasTwinBoom ||
    !getFuseSideThickness(cfg)
  )
    return null;
  const cs = getCessnaStations(cfg);
  if (cs.cabinBack === null) return null;
  const wx = getCessnaV2WindowXs(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const deckY = getCessnaDeckY(cfg);
  const crownTop = cs.cowlTop;
  if (crownTop - deckY < 4) return null;
  const x0 = cs.cowlEnd + tF / 2;
  const xTop = cessnaV2PostCentreX(cfg) - tF / 2;
  const xPost = wx.post;
  const xWall = Math.min(getDashCrownX(cfg), xPost - 10);
  if (xWall <= x0 + 5 || xTop <= xPost) return null;
  const hwAt = (x: number) => getFuseDimsAtX(cfg, x).w / 2;

  // Wing lower surface (world Y) at station X, at span position z (the wing passes over the cabin)
  const foil = generateWingAirfoil(cfg, 40);
  const lower = [...foil.lower].sort((a, b) => a[0] - b[0]);
  const halfSpan = cfg.wingspan / 2;
  const stationAt = (z: number) => getWingStation3D(cfg, Math.min(1, Math.abs(z) / Math.max(halfSpan, 1)), 1, null, false);
  const lowerY = (x: number, z: number): number => {
    const st = stationAt(z);
    const pts = lower.map(([fx, fy]) => airfoilPointToWorld(fx, fy, st));
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (x <= pts[i][0]) {
        const k = (x - pts[i - 1][0]) / Math.max(pts[i][0] - pts[i - 1][0], 1e-9);
        return pts[i - 1][1] + k * (pts[i][1] - pts[i - 1][1]);
      }
    }
    return pts[pts.length - 1][1];
  };

  // Root rib's LE on the wall: the front part's corner under the wing
  const rootSt = getWingStation3D(cfg, getWingRootU(cfg), 1, null, false);
  const [xN, yN] = airfoilPointToWorld(0, 0, rootSt);
  if (xN <= xWall || xN >= xPost) return null;
  const yTopPost = lowerY(xPost, rootSt.z);
  if (yTopPost - deckY < 15) return null;

  const base: THREE.Vector3[] = [];
  const top: THREE.Vector3[] = [];
  // Front: dense towards the corner, where the base rounds the crown
  for (let i = 0; i < N_FRONT; i++) {
    const t = Math.sin((Math.PI / 2) * (i / (N_FRONT - 1)));
    const xb = x0 + (xWall - x0) * lerpTable(BASE_SWEEP, t);
    const hw = hwAt(xb);
    base.push(new THREE.Vector3(xb, deckY + (crownTop - deckY) * crownFrac(t), t * hw));
    const xt = xTop + (xN - xTop) * t;
    const zt = t * hwAt(xN);
    top.push(new THREE.Vector3(xt, i === N_FRONT - 1 ? yN : lowerY(xt, zt), zt));
  }
  // Side (wall plane): base along the deck line, top along R0's lower surface then down the post
  const topSide: THREE.Vector3[] = [];
  for (let k = 0; k <= 8; k++) {
    const x = xN + ((xPost - xN) * k) / 8;
    topSide.push(new THREE.Vector3(x, k === 0 ? yN : lowerY(x, rootSt.z), hwAt(x)));
  }
  for (let k = 1; k <= 6; k++) topSide.push(new THREE.Vector3(xPost, yTopPost + ((deckY - yTopPost) * k) / 6, hwAt(xPost)));
  const cum = [0];
  for (let k = 1; k < topSide.length; k++) cum.push(cum[k - 1] + topSide[k].distanceTo(topSide[k - 1]));
  const topAt = (s: number): THREE.Vector3 => {
    const d = s * cum[cum.length - 1];
    let k = 1;
    while (k < cum.length - 1 && cum[k] < d) k++;
    const f = (d - cum[k - 1]) / Math.max(cum[k] - cum[k - 1], 1e-9);
    return topSide[k - 1].clone().lerp(topSide[k], Math.min(1, Math.max(0, f)));
  };
  for (let j = 1; j <= N_SIDE; j++) {
    const s = j / N_SIDE;
    const x = xWall + (xPost - xWall) * s;
    base.push(new THREE.Vector3(x, deckY, hwAt(x)));
    top.push(topAt(s));
  }
  const xCrown0 = Math.min(getFirewallX(cfg), x0);
  const halfW: [number, number][] = Array.from({ length: 17 }, (_, k) => {
    const x = xCrown0 + ((xWall - xCrown0) * k) / 16;
    return [x, hwAt(x)];
  });
  return { base, top, nFront: N_FRONT, x0, xTop, xWall, deckY, crownTop, xCrown0, halfW };
}

/** Triangles of the half sheet as index triples into [base…, top…] (base i → i, top i → n + i). */
function stripTriangles(n: number): [number, number, number][] {
  const tris: [number, number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    tris.push([i, n + i, n + i + 1]);
    tris.push([i, n + i + 1, i + 1]);
  }
  return tris;
}

/** Place c in 2D from its distances to a and b, on the side of ab opposite to `away`. */
function placeThird(a: Vec2, b: Vec2, da: number, db: number, away: Vec2 | null, side: 1 | -1): Vec2 {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (L < 1e-9) return [a[0] + da, a[1]];
  const ex = dx / L;
  const ey = dy / L;
  const along = (da * da - db * db + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(0, da * da - along * along));
  const p1: Vec2 = [a[0] + ex * along - ey * h, a[1] + ey * along + ex * h];
  const p2: Vec2 = [a[0] + ex * along + ey * h, a[1] + ey * along - ex * h];
  if (away) {
    const s = (p: Vec2) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    return s(p1) !== s(away) ? p1 : p2;
  }
  return side > 0 ? p2 : p1;
}

export interface WindshieldDevelopment {
  /** Developed half sheet, u ≥ 0 (centre ruling on u = 0, base at v = 0), same indexing as the 3D points. */
  flat: Vec2[];
  pts: THREE.Vector3[];
  tris: [number, number, number][];
}

/** Unfold the half sheet's triangle strip (each triangle keeps its edge lengths: the exact flat pattern). */
export function developWindshield(shape: WindshieldShape): WindshieldDevelopment {
  const n = shape.base.length;
  const pts = [...shape.base, ...shape.top];
  const flat: Vec2[] = new Array(2 * n);
  flat[0] = [0, 0];
  flat[n] = [0, shape.base[0].distanceTo(shape.top[0])];
  for (let i = 0; i < n - 1; i++) {
    const b = i;
    const t = n + i;
    // T(i+1) from B(i) and T(i): to the +u side of the ruling (base → top)
    flat[t + 1] = placeThird(flat[b], flat[t], pts[b].distanceTo(pts[t + 1]), pts[t].distanceTo(pts[t + 1]), i === 0 ? null : flat[b - 1], 1);
    // B(i+1) from B(i) and T(i+1): away from T(i)
    flat[b + 1] = placeThird(flat[b], flat[t + 1], pts[b].distanceTo(pts[b + 1]), pts[t + 1].distanceTo(pts[b + 1]), flat[t], 1);
  }
  return { flat, pts, tris: stripTriangles(n) };
}

/** Developed outline of the whole sheet (both halves, no flange): base right → left… as one loop. */
export function windshieldFlatOutline(dev: WindshieldDevelopment): Vec2[] {
  const n = dev.flat.length / 2;
  const baseR = dev.flat.slice(0, n);
  const topR = dev.flat.slice(n);
  const mirror = ([u, v]: Vec2): Vec2 => [-u, v];
  const loop: Vec2[] = [
    ...baseR.slice(1).reverse().map(mirror),
    ...baseR,
    ...topR.slice().reverse(),
    ...topR.slice(1).map(mirror),
  ];
  // Drop repeats (the last side ruling closes to a point at the post's foot)
  return loop.filter((p, i) => {
    const q = loop[(i + 1) % loop.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3;
  });
}

/**
 * Flat (u, v) → world for the developed sheet: barycentric in the nearest triangle (extrapolated just
 * outside, for the glue flange), the other half mirrored in Z, plus w along the sheet's outward normal.
 */
export function windshieldWarp(dev: WindshieldDevelopment, cfg: PlaneConfig): (local: THREE.Vector3) => THREE.Vector3 {
  const normals = dev.tris.map(([a, b, c]) => {
    const pa = dev.pts[a];
    const nrm = new THREE.Vector3().subVectors(dev.pts[b], pa).cross(new THREE.Vector3().subVectors(dev.pts[c], pa));
    if (nrm.lengthSq() < 1e-12) return new THREE.Vector3(0, 1, 0);
    nrm.normalize();
    // Outward: up and forward over the cowl, sideways towards the walls
    const zc = (pa.z + dev.pts[b].z + dev.pts[c].z) / 3;
    const hw = getFuseDimsAtX(cfg, pa.x).w / 2;
    if (nrm.dot(new THREE.Vector3(-0.5, 1, (2 * zc) / Math.max(hw, 1))) < 0) nrm.negate();
    return nrm;
  });
  const bary = (p: Vec2, [a, b, c]: [number, number, number]): [number, number, number] => {
    const [ax, ay] = dev.flat[a];
    const [bx, by] = dev.flat[b];
    const [cx, cy] = dev.flat[c];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) return [-1e9, -1e9, -1e9];
    const l1 = ((by - cy) * (p[0] - cx) + (cx - bx) * (p[1] - cy)) / det;
    const l2 = ((cy - ay) * (p[0] - cx) + (ax - cx) * (p[1] - cy)) / det;
    return [l1, l2, 1 - l1 - l2];
  };
  // Usable triangles (the side fan closes to a point at the post's foot: skip slivers)
  const area2 = ([a, b, c]: [number, number, number]) =>
    Math.abs((dev.flat[b][0] - dev.flat[a][0]) * (dev.flat[c][1] - dev.flat[a][1]) - (dev.flat[c][0] - dev.flat[a][0]) * (dev.flat[b][1] - dev.flat[a][1]));
  const usable = dev.tris.map((_, k) => k).filter((k) => area2(dev.tris[k]) > 1);
  const segDist = (p: Vec2, a: Vec2, b: Vec2) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-12)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  return (local: THREE.Vector3) => {
    const mir = local.x < 0;
    const p: Vec2 = [Math.abs(local.x), local.y];
    // The triangle holding the point, else the nearest one (extrapolated, for the glue flange)
    let best = usable[0];
    let bestD = Infinity;
    let bestL: [number, number, number] = [1, 0, 0];
    for (const k of usable) {
      const l = bary(p, dev.tris[k]);
      if (Math.min(l[0], l[1], l[2]) >= -1e-9) {
        best = k;
        bestL = l;
        bestD = 0;
        break;
      }
      const [a, b, c] = dev.tris[k].map((i) => dev.flat[i]);
      const d = Math.min(segDist(p, a, b), segDist(p, b, c), segDist(p, c, a));
      if (d < bestD) {
        bestD = d;
        best = k;
        bestL = l;
      }
    }
    const [a, b, c] = dev.tris[best];
    const q = new THREE.Vector3()
      .addScaledVector(dev.pts[a], bestL[0])
      .addScaledVector(dev.pts[b], bestL[1])
      .addScaledVector(dev.pts[c], bestL[2])
      .addScaledVector(normals[best], local.z);
    if (mir) q.z = -q.z;
    return q;
  };
}

/**
 * 3D skin under the windshield (world Y cap at station x, span z), or null where the windshield leaves
 * the skin alone: under the glass the skin sinks below it; ahead of the glass's base (cowl crown deck
 * between F2 and the dashboard crown) it follows the crown down to the side walls' deck line.
 */
export function windshieldSkinCapY(shape: WindshieldShape, x: number, z: number, clearMm = 0.6): number | null {
  let az = Math.abs(z);
  const n = shape.base.length;
  const xMax = Math.max(...shape.top.slice(0, shape.nFront).map((p) => p.x));
  const crownY = () => {
    const hw = lerpTable(shape.halfW, x);
    return shape.deckY + (shape.crownTop - shape.deckY) * crownFrac(az / Math.max(hw, 1)) - clearMm;
  };
  if (x < shape.xCrown0 - 0.01 || x > xMax) return null;
  // Cowl deck, firewall to F2: the crown ribs and their balsa skins
  if (x < shape.x0 - 0.01) return crownY();
  // The skin's side (the wall plane, width easing out along the bay) at the front part's last ruling,
  // between the base's corner and the root LE: held onto that ruling
  const B = shape.base[shape.nFront - 1];
  const T = shape.top[shape.nFront - 1];
  if (x >= B.x && x <= T.x) {
    const zLim = B.z + ((x - B.x) / Math.max(T.x - B.x, 1e-9)) * (T.z - B.z);
    if (az > zLim - 0.01) az = zLim - 0.01;
  }
  // Under the front part (plan view)
  const pts = [...shape.base, ...shape.top];
  for (let i = 0; i < shape.nFront - 1; i++) {
    for (const [a, b, c] of [
      [i, n + i, n + i + 1],
      [i, n + i + 1, i + 1],
    ] as const) {
      const A = pts[a];
      const B = pts[b];
      const C = pts[c];
      const det = (B.z - C.z) * (A.x - C.x) + (C.x - B.x) * (A.z - C.z);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((B.z - C.z) * (x - C.x) + (C.x - B.x) * (az - C.z)) / det;
      const l2 = ((C.z - A.z) * (x - C.x) + (A.x - C.x) * (az - C.z)) / det;
      const l3 = 1 - l1 - l2;
      if (Math.min(l1, l2, l3) >= -1e-3) return l1 * A.y + l2 * B.y + l3 * C.y - clearMm;
    }
  }
  // Behind the glass's top edge (under the wing): the skin stays under the wing's lower surface
  const zN = shape.top[shape.nFront - 1].z;
  if (az <= zN) {
    let k = 1;
    while (k < shape.nFront - 1 && shape.top[k].z < az) k++;
    const a = shape.top[k - 1];
    const b = shape.top[k];
    const f = Math.min(1, Math.max(0, (az - a.z) / Math.max(b.z - a.z, 1e-9)));
    if (x >= a.x + f * (b.x - a.x)) return a.y + f * (b.y - a.y) - clearMm;
  }
  // Ahead of the base, on the crown deck (crown to the dashboard rib, the wall's deck line behind it)
  if (x <= shape.xWall) {
    // Base X at this z
    let bx = shape.xWall;
    for (let i = 1; i < shape.nFront; i++) {
      if (az <= shape.base[i].z) {
        const k = (az - shape.base[i - 1].z) / Math.max(shape.base[i].z - shape.base[i - 1].z, 1e-9);
        bx = shape.base[i - 1].x + k * (shape.base[i].x - shape.base[i - 1].x);
        break;
      }
    }
    if (x <= bx + 0.01) return crownY();
  }
  return null;
}

/**
 * 3D glass for the viewport: the sheet's triangles, both halves, pushed `offsetMm` outward along the
 * averaged normals (clear of the skin and the structure it is glued to).
 */
export function windshieldGlassGeometry(cfg: PlaneConfig, shape: WindshieldShape, offsetMm: number): THREE.BufferGeometry {
  const dev = developWindshield(shape);
  const n = dev.pts.length;
  const vn = Array.from({ length: n }, () => new THREE.Vector3());
  for (const [a, b, c] of dev.tris) {
    const pa = dev.pts[a];
    const nrm = new THREE.Vector3().subVectors(dev.pts[b], pa).cross(new THREE.Vector3().subVectors(dev.pts[c], pa));
    if (nrm.lengthSq() < 1e-12) continue;
    const hw = getFuseDimsAtX(cfg, pa.x).w / 2;
    const zc = (pa.z + dev.pts[b].z + dev.pts[c].z) / 3;
    if (nrm.dot(new THREE.Vector3(-0.5, 1, (2 * zc) / Math.max(hw, 1))) < 0) nrm.negate();
    for (const k of [a, b, c]) vn[k].add(nrm);
  }
  const off = dev.pts.map((p, k) => p.clone().addScaledVector(vn[k].lengthSq() > 0 ? vn[k].normalize() : new THREE.Vector3(0, 1, 0), offsetMm));
  const pos: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const o = pos.length / 3;
    for (const p of off) pos.push(p.x, p.y, side * p.z);
    for (const [a, b, c] of dev.tris) idx.push(o + a, o + (side > 0 ? b : c), o + (side > 0 ? c : b));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
