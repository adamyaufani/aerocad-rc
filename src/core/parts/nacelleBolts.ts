import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateWingAirfoil } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getWingStation3D, wingRibUs } from '../geometry/stations';
import { X, ribMatrix } from './frames';
import { buildNacelle3D, isPrint3DNacelle } from './nacelle3d';
import { NACELLE_BOLT_RIB_CLEAR_MM, getTwinNacelle } from './nacelle';
import { vAt } from './polygon';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Wing hardpoints for the 3D-printed nacelle's two M3 through-bolts (built-up wing).
 *
 * Per bolt and wing half: a 1.5 mm ply pad under the top skin and one over the bottom skin, each
 * spanning the rib bay around the nacelle centre and seated flush in notches in the two bay ribs,
 * plus two ply webs (rib-like, chordwise) either side of the bolt whose tabs lock into slots in both
 * pads. The bolt runs between the webs: the box takes the clamping load so the wing isn't crushed,
 * and carries the nacelle's loads into the ribs.
 */

const PAD_MATERIAL = 'plywood_1_5mm' as const;
/** Half chordwise width of the pads / webs (fits the 6.5 mm clearance left to the spars). */
const PAD_HALF_W = 5.5;
const BOLT_HOLE_MM = 3.4;
/** Clear gap between the two webs, around the bolt. */
const WEB_GAP_MM = 4.4;
const TAB_LEN_MM = 6;

const boltCache = new WeakMap<PlaneConfig, number[]>();

/** Wing-bolt axes of the 3D-printed nacelle, as distances behind the wing LE (mm). */
function nacelleBoltDx(cfg: PlaneConfig): number[] {
  let dx = boltCache.get(cfg);
  if (!dx) {
    dx = buildNacelle3D(cfg, 1)?.wingBoltDxMm ?? [];
    boltCache.set(cfg, dx);
  }
  return dx;
}

export interface NacelleBoltPlan {
  /** Nacelle centre (right wing, mm). */
  zc: number;
  /** Rib indices bounding the bay that holds the bolts. */
  ribIn: number;
  ribOut: number;
  /** World X of each bolt axis at the nacelle centre. */
  xBolts: number[];
  padT: number;
  webT: number;
}

export function getNacelleBoltPlan(cfg: PlaneConfig): NacelleBoltPlan | null {
  if (getBuildStyle(cfg) !== 'builtup' || !isPrint3DNacelle(cfg)) return null;
  const n = getTwinNacelle(cfg);
  if (!n) return null;
  const dxs = nacelleBoltDx(cfg);
  if (dxs.length === 0) return null;
  const halfSpan = cfg.wingspan / 2;
  const ribZs = wingRibUs(cfg).map((u) => u * halfSpan);
  let ribIn = -1;
  for (let i = 0; i < ribZs.length; i++) if (ribZs[i] < n.zc) ribIn = i;
  const ribOut = ribIn + 1;
  if (ribIn < 0 || ribOut >= ribZs.length) return null;
  const webT = getMaterial(cfg.materials.firewall).thicknessMm;
  const webOff = WEB_GAP_MM / 2 + webT / 2;
  const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
  // The two webs must stand clear of the bay ribs (getTwinNacelle keeps NACELLE_BOLT_RIB_CLEAR_MM)
  if (NACELLE_BOLT_RIB_CLEAR_MM <= 0 || n.zc - webOff - webT / 2 < ribZs[ribIn] + tRib / 2 + 0.5) return null;
  if (n.zc + webOff + webT / 2 > ribZs[ribOut] - tRib / 2 - 0.5) return null;
  const st = getWingStation3D(cfg, n.zc / halfSpan, 1, null, false);
  return {
    zc: n.zc,
    ribIn,
    ribOut,
    xBolts: dxs.map((dx) => st.xLE + dx),
    padT: getMaterial(PAD_MATERIAL).thicknessMm,
    webT,
  };
}

export interface NacelleBoltNotch {
  /** Rib-local chordwise window */
  a: number;
  b: number;
  /** Notch depth below the skin line at the window centre */
  depth: number;
}

/** Pad seats to cut into the top and bottom of a bay rib (empty for other ribs). */
export function getNacelleBoltNotches(cfg: PlaneConfig, ribIndex: number, xLE: number): NacelleBoltNotch[] {
  const plan = getNacelleBoltPlan(cfg);
  if (!plan || (ribIndex !== plan.ribIn && ribIndex !== plan.ribOut)) return [];
  const half = PAD_HALF_W + SLOT_CLEARANCE_MM / 2;
  return plan.xBolts.map((x) => ({ a: x - xLE - half, b: x - xLE + half, depth: plan.padT + 0.1 }));
}

export function buildNacelleBoltParts(cfg: PlaneConfig): StructuralPart[] {
  const plan = getNacelleBoltPlan(cfg);
  if (!plan) return [];
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  const halfSpan = cfg.wingspan / 2;
  const ribUs = wingRibUs(cfg);
  const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
  const { padT, webT } = plan;
  const webOff = WEB_GAP_MM / 2 + webT / 2;
  const slot = (cx: number, cy: number, w: number, h: number): PartHole => ({ shape: 'square', cx, cy, w, h, layer: 'SLOTS' });
  const out: StructuralPart[] = [];

  plan.xBolts.forEach((xb, bi) => {
    const n = bi + 1;
    // ---- Pads: flat between the two bay ribs, flush with the skin over the bolt ----
    for (const surf of ['upper', 'lower'] as const) {
      const pads = ([1, -1] as const).map((side) => {
        const seats = [plan.ribIn, plan.ribOut].map((rib) => {
          const st = getWingStation3D(cfg, ribUs[rib], side, null, false);
          const line = (surf === 'upper' ? foil.upper : foil.lower).map(([x, y]) => [x * st.chord, y * st.chord] as Vec2);
          const u = xb - st.xLE;
          const v = vAt(line, u) + (surf === 'upper' ? -padT / 2 : padT / 2);
          return new THREE.Vector3(u, v, 0).applyMatrix4(ribMatrix(st));
        });
        const [a, b] = seats[0].z < seats[1].z ? [seats[0], seats[1]] : [seats[1], seats[0]];
        const spanDir = new THREE.Vector3().subVectors(b, a).normalize();
        const up = new THREE.Vector3().crossVectors(spanDir, X).normalize();
        const origin = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        const zBolt = side * plan.zc;
        const uBolt = (zBolt - origin.z) / Math.max(1e-6, spanDir.z);
        return { matrix: new THREE.Matrix4().makeBasis(spanDir, X, up).setPosition(origin), length: a.distanceTo(b), uBolt };
      });
      // Right-wing geometry for the outline (the left copy is its mirror image in span)
      const { length, uBolt } = pads[0];
      const L = length / 2 + tRib / 2;
      const outline: Vec2[] = [
        [-L, -PAD_HALF_W],
        [L, -PAD_HALF_W],
        [L, PAD_HALF_W],
        [-L, PAD_HALF_W],
      ];
      const holes: PartHole[] = [
        { shape: 'round', cx: uBolt, cy: 0, w: BOLT_HOLE_MM, h: BOLT_HOLE_MM, layer: 'BOLT' },
        slot(uBolt - webOff, 0, webT + SLOT_CLEARANCE_MM, TAB_LEN_MM + SLOT_CLEARANCE_MM),
        slot(uBolt + webOff, 0, webT + SLOT_CLEARANCE_MM, TAB_LEN_MM + SLOT_CLEARANCE_MM),
      ];
      // Left copy: same pad flipped end for end so its bolt hole and slots land on the left nacelle
      const flip = new THREE.Matrix4().makeRotationY(Math.PI);
      const left = pads[1];
      const leftMatrix = left.matrix.clone().multiply(flip);
      out.push({
        id: `nac_bolt_pad_${surf === 'upper' ? 'top' : 'bot'}_${n}`,
        label: `Pad Baut Nacelle ${surf === 'upper' ? 'Atas' : 'Bawah'} ${n}`,
        kind: 'hardpoint',
        material: PAD_MATERIAL,
        thicknessMm: padT,
        outline,
        holes,
        instances: [pads[0].matrix, leftMatrix],
      });
    }

    // ---- Webs: chordwise either side of the bolt, tabs through both pads ----
    const st = getWingStation3D(cfg, plan.zc / halfSpan, 1, null, false);
    const upper = foil.upper.map(([x, y]) => [x * st.chord, y * st.chord] as Vec2);
    const lower = foil.lower.map(([x, y]) => [x * st.chord, y * st.chord] as Vec2);
    const ub = xb - st.xLE;
    const u0 = ub - PAD_HALF_W;
    const u1 = ub + PAD_HALF_W;
    const t0 = ub - TAB_LEN_MM / 2;
    const t1 = ub + TAB_LEN_MM / 2;
    const top = (u: number, tab: boolean) => vAt(upper, u) - (tab ? 0 : padT);
    const bot = (u: number, tab: boolean) => vAt(lower, u) + (tab ? 0 : padT);
    const outline: Vec2[] = [
      [u1, bot(u1, false)],
      [u1, top(u1, false)],
      [t1, top(t1, false)],
      [t1, top(t1, true)],
      [ub, top(ub, true)],
      [t0, top(t0, true)],
      [t0, top(t0, false)],
      [u0, top(u0, false)],
      [u0, bot(u0, false)],
      [t0, bot(t0, false)],
      [t0, bot(t0, true)],
      [ub, bot(ub, true)],
      [t1, bot(t1, true)],
      [t1, bot(t1, false)],
    ];
    const instances = ([1, -1] as const).flatMap((side) =>
      [-webOff, webOff].map((dz) => ribMatrix(getWingStation3D(cfg, (plan.zc + dz) / halfSpan, side, null, false))),
    );
    out.push({
      id: `nac_bolt_web_${n}`,
      label: `Web Baut Nacelle ${n}`,
      kind: 'hardpoint',
      material: cfg.materials.firewall,
      thicknessMm: webT,
      outline,
      holes: [],
      instances,
    });
  });
  return out;
}
