import * as THREE from 'three';
import type { PlaneConfig, SparConfig } from '../types';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { isV2BoxKit } from '../geometry/fuselageShape';
import { getMaterial } from '../materials/materials';
import { airfoilPointToWorld, getWingRootU, getWingStation3D } from '../geometry/stations';
import { getWingJoinTube } from '../geometry/joinTube';
import { getFuseInnerWidth, getFuseSideThickness, type FormerSlot } from './fuseSides';
import { unionPolygons } from './clipper';
import { Y, Z, NEG, X, frame } from './frames';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type StickPart, type StructuralPart, type Vec2 } from './types';

/**
 * Spar joint of a plug-in high wing with struts (built-up, side-walled fuselage, carbon-tube main
 * spar): instead of a ply dihedral joiner, each half's carbon main spar runs on inboard past R0, through
 * the side wall, to the fuselage centreline. Inside, a ply "spar box" holds both stubs: a front and a
 * back plate wall to wall (tabs into the side walls) with cap strips above and below the stubs between
 * them, so the box is a V-shaped tunnel that follows the dihedral (v2 box kits: a straight box). The struts carry most of the lift,
 * the box carries the rest of the root bending and sets the dihedral; the anti-rotation pin and the
 * M3 wing lock stay as they are. Null when the wing uses the ply joiner.
 */
export function getSparJoin(cfg: PlaneConfig) {
  if (getBuildStyle(cfg) !== 'builtup' || !cfg.wingStruts) return null;
  const ts = getFuseSideThickness(cfg);
  if (!ts || getWingRootU(cfg) <= 0) return null;
  const main = cfg.spars.find((s) => s.enabled && s.id === 'main' && s.shape === 'round' && s.material === 'carbon_tube');
  if (!main) return null;
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  const fx = main.posPercent / 100;
  const st = getWingStation3D(cfg, 0, 1, null, false);
  const af = getAirfoilMidAndHeightAt(foil, fx);
  const [x, ycSpar] = airfoilPointToWorld(fx, af.midZ, st);
  const yUp = airfoilPointToWorld(fx, af.zUpper, st)[1];
  const tanSpar = Math.tan((cfg.dihedralDeg * Math.PI) / 180);
  const d = main.sizeMm;
  const material = cfg.materials.wingJoiner;
  const t = getMaterial(material).thicknessMm;
  const zIn = getFuseInnerWidth(cfg, x) / 2;
  // v2 box kits: a straight box (flat plates, level caps) instead of the V tunnel. The tunnel is as
  // much taller as the stubs rise from the centre line to the wall, so each stub (still at the wing's
  // dihedral) bears on the top cap at the wall and on the bottom cap at the centre
  const straight = isV2BoxKit(cfg);
  const riseSpar = zIn * tanSpar;
  const tanD = straight ? 0 : tanSpar;
  const yc = straight ? ycSpar + riseSpar / 2 : ycSpar;
  const gap = d + SLOT_CLEARANCE_MM + (straight ? riseSpar : 0);
  const core = gap / 2 + t; // stub + cap strip, each side of the centre line
  // v2: only 1 mm under the bottom cap, so its wall slots stay clear above the cabin windows' head
  // and the windows keep one straight head line
  const hhBot = straight ? core + 1 : core + 8;
  // The box stays under the wing's top surface (the fuselage top at the root)
  const hhTop = Math.min(core + 8, yUp - yc - 1);
  const tabs: { v0: number; v1: number }[] = [];
  if (straight) tabs.push({ v0: -hhBot, v1: hhTop }); // one full-height tab at each wall end
  else {
    if (hhTop - core - 1 >= 3) tabs.push({ v0: core + 1, v1: hhTop });
    tabs.push({ v0: -hhBot, v1: -core - 1 });
  }
  return { x, yc, tanD, d, gap, t, ts, material, zIn, hhTop, hhBot, tabs, plateX: [x - gap / 2 - t / 2, x + gap / 2 + t / 2] };
}

/**
 * Cut length of a wing spar (bought tube/strip, not laser): it runs tip to tip, stopping where the
 * tip (the rounded tip piece outboard of the tip rib has no spar). When the spar box joins the halves, the main spar is two pieces, each from its
 * tip to the fuselage centre line.
 */
export function getSparCut(cfg: PlaneConfig, sp: SparConfig): { qty: number; lengthMm: number; perHalf: boolean } {
  const span = cfg.wingspan * 0.98;
  // Flying wing on a joiner tube: every spar stops at the root rib (R0's inner face, the pod side)
  const tube = getWingJoinTube(cfg);
  if (tube) return { qty: 2, lengthMm: span / 2 - tube.zPod, perHalf: true };
  if (sp.id === 'main' && getSparJoin(cfg)) return { qty: 2, lengthMm: span / 2 - 0.5, perHalf: true };
  return { qty: 1, lengthMm: span, perHalf: false };
}

/** Side-wall slots for the spar box plates' tabs. */
export function sparBoxSlots(cfg: PlaneConfig): FormerSlot[] {
  const sj = getSparJoin(cfg);
  if (!sj) return [];
  const yWall = sj.yc + sj.zIn * sj.tanD;
  return sj.plateX.flatMap((px) => sj.tabs.map((tb) => ({ x: px, t: sj.t, yc: yWall + (tb.v0 + tb.v1) / 2, h: tb.v1 - tb.v0, layer: 'SPAR_BOX_SLOT' })));
}

export function buildSparBox(cfg: PlaneConfig): StructuralPart[] {
  const sj = getSparJoin(cfg);
  if (!sj) return [];
  const { zIn, tanD, hhTop, hhBot, t, ts, gap } = sj;
  const rise = zIn * tanD;
  const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ];
  let plate: Vec2[] = [
    [-zIn, rise - hhBot],
    [0, -hhBot],
    [zIn, rise - hhBot],
    [zIn, rise + hhTop],
    [0, hhTop],
    [-zIn, rise + hhTop],
  ];
  plate = unionPolygons(
    plate,
    sj.tabs.flatMap((tb) => [rect(zIn - 0.05, zIn + ts, rise + tb.v0, rise + tb.v1), rect(-zIn - ts, -zIn + 0.05, rise + tb.v0, rise + tb.v1)])
  );
  // Cap strips: one above and one below each stub, wall to centre along the dihedral line
  const cosD = 1 / Math.hypot(1, tanD);
  const sinD = tanD * cosD;
  const off = gap / 2 + t / 2;
  const caps: THREE.Matrix4[] = [];
  for (const side of [1, -1]) {
    const U = new THREE.Vector3(0, sinD, side * cosD);
    const V = new THREE.Vector3(side, 0, 0);
    const W = new THREE.Vector3().crossVectors(U, V); // points up for both sides
    for (const s of [1, -1]) {
      const p = new THREE.Vector3(sj.x, sj.yc, 0).addScaledVector(W, s * off);
      caps.push(new THREE.Matrix4().makeBasis(U, V, W).setPosition(p));
    }
  }
  return [
    {
      id: 'spar_box_plate',
      label: `Spar Box: Plat Depan/Belakang (${Math.round(sj.d)} mm carbon)`,
      kind: 'wing_joiner',
      material: sj.material,
      thicknessMm: t,
      outline: plate,
      holes: [],
      // u = +Z (span), v = +Y, w = −X
      instances: sj.plateX.map((px) => frame(Z, Y, NEG(X), new THREE.Vector3(px, sj.yc, 0))),
    },
    {
      id: 'spar_box_cap',
      label: 'Spar Box: Cap Atas/Bawah',
      kind: 'wing_joiner',
      material: sj.material,
      thicknessMm: t,
      outline: rect(0, zIn / cosD, -gap / 2, gap / 2),
      holes: [],
      instances: caps,
    },
  ];
}

/**
 * Flying wing joiner tube's spar box caps: a ply strip above and one below the tube, across the pod
 * between the two ply box formers (getWingJoinTube), closing the tunnel the tube slides through.
 */
export function buildJoinTubeBox(cfg: PlaneConfig): StructuralPart[] {
  const jt = getWingJoinTube(cfg);
  if (!jt) return [];
  const off = jt.gap / 2 + jt.t / 2;
  return [
    {
      id: 'spar_box_cap',
      label: `Spar Box: Cap Atas/Bawah (tube Ø${jt.d})`,
      kind: 'wing_joiner',
      material: jt.material,
      thicknessMm: jt.t,
      outline: [
        [-jt.capHalf, -jt.gap / 2],
        [jt.capHalf, -jt.gap / 2],
        [jt.capHalf, jt.gap / 2],
        [-jt.capHalf, jt.gap / 2],
      ],
      holes: [],
      // u = +Z (span), v = +X, w = +Y
      instances: [1, -1].map((s) => frame(Z, X, Y, new THREE.Vector3(jt.x, jt.yc + s * off, 0))),
    },
  ];
}

/** The flying wing's joiner tube (bought carbon tube, cut list): one piece through both wings' inner ribs and the pod. */
export function joinTubeSticks(cfg: PlaneConfig): StickPart[] {
  const jt = getWingJoinTube(cfg);
  if (!jt) return [];
  const r = jt.d / 2;
  const ring = (z: number) =>
    Array.from({ length: 12 }, (_, k) => {
      const a = (k / 12) * Math.PI * 2;
      return new THREE.Vector3(jt.x + r * Math.cos(a), jt.yc + r * Math.sin(a), z);
    });
  const rIn = Math.max(0.5, r - 1);
  return [
    {
      id: 'wing_joiner_tube',
      label: 'Joiner Spar Sayap (tube)',
      kind: 'spar_joiner',
      material: 'carbon_tube',
      sectionLabel: `Ø${jt.d} tube`,
      sectionArea: Math.PI * (r * r - rIn * rIn),
      pieces: [[ring(-jt.halfL), ring(jt.halfL)]],
    },
  ];
}
