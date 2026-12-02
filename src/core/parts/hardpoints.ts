import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getWingAttach } from '../types';
import { generateAirfoil } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { getFuseDimsAtX } from '../geometry/fuselageShape';
import { getFuseInnerWidth, getFuseSideThickness } from './fuseSides';
import { unionPolygons } from './clipper';
import { getWingStation3D } from '../geometry/stations';
import { getServoSize } from '../hardware/componentSizes';
import { getLongeronSize } from './builtupStock';
import { NEG, X, Y, Z, frame } from './frames';
import { vAt } from './polygon';
import type { PartHole, StructuralPart, Vec2 } from './types';

// ---------------------------------------------------------------------------
// HARDPOINTS: servo tray, wing hold-down (dowel + bolt plate), landing-gear plate
// ---------------------------------------------------------------------------

export function hasLandingGear(cfg: PlaneConfig): boolean {
  return cfg.planeType === 'trainer' || cfg.planeType === 'cessna172' || cfg.planeType === 'aerobatic' || Boolean(cfg.tricycleGear);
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
    plateW: Math.max(20, getFuseInnerWidth(cfg, x) - 4),
    wheelDia,
    groundY,
    track: Math.round(Math.max(dims.w * 1.6, cfg.wingspan * 0.18)),
    wireDia: cfg.wingspan > 1300 ? 3 : 2.5,
  };
}

/**
 * Wing hold-down for one-piece saddle-mounted high wings: front dowel + rear bolt plate.
 * Twin-boom aircraft qualify too: the wing sits on the central pod, whose formers carry the dowel and plate
 * (the booms only hold the tail). Low-wing hold-down and mid-wing wing tubes are not implemented yet.
 */
export function getWingHoldDown(cfg: PlaneConfig) {
  if (cfg.wingMount !== 'high' || getWingAttach(cfg) !== 'one_piece') return null;
  const root = getWingStation3D(cfg, 0, 1, null, false);
  return {
    dowelDia: cfg.wingspan > 1300 ? 8 : 6,
    boltHole: cfg.wingspan >= 1000 ? 5.2 : 4.2, // M5 / M4 nylon
    boltX: root.xLE + root.chord * 0.78,
    root,
  };
}

/**
 * Tail servo tray layout, shared with the side walls (which cut the slots for its tabs).
 * Null when there is no tail servo.
 */
export function getServoTrayPlan(cfg: PlaneConfig) {
  const ts = cfg.electronics.tailServos;
  if (!cfg.hasTail || !ts.enabled) return null;
  const sv = getServoSize(ts.weightG);
  const dims = getFuseDimsAtX(cfg, ts.posX);
  const t = getMaterial(cfg.materials.batteryTray).thicknessMm;
  const L = sv.lengthMm + 16;
  const inner = getFuseInnerWidth(cfg, ts.posX);
  // Wall to wall (glued to the skin/side sheet); tabs only where there are side walls to key into
  const W = Math.max(sv.thickMm * ts.count + 14, inner);
  const sideT = getFuseSideThickness(cfg) ?? 0;
  const earDrop = sv.heightMm * 0.27;
  const yTop = dims.zc + sv.heightMm / 2 - earDrop;
  const tabLen = Math.min(12, L * 0.3);
  return {
    sv,
    x0: ts.posX - L / 2,
    L,
    W,
    yMid: yTop - t / 2,
    t,
    zOffs: ts.count >= 2 ? [-(sv.thickMm / 2 + 3), sv.thickMm / 2 + 3] : [0],
    tabLen,
    tabDepth: sideT,
    tabU: [L * 0.22, L * 0.78],
  };
}

export function buildHardpoints(cfg: PlaneConfig, foil: ReturnType<typeof generateAirfoil>): StructuralPart[] {
  const out: StructuralPart[] = [];
  const ply = cfg.materials.batteryTray;
  const t = getMaterial(ply).thicknessMm;
  const horiz = (x0: number, yMid: number) => frame(X, NEG(Z), Y, new THREE.Vector3(x0, yMid, 0));

  // Servo tray: servos stand through rectangular cutouts, screwed down through their ears.
  // On a side-walled box fuselage it spans wall to wall and keys into both walls with two tabs.
  const tp = getServoTrayPlan(cfg);
  if (tp) {
    const { sv, L, W, tabLen, tabDepth } = tp;
    const holes: PartHole[] = [];
    for (const z of tp.zOffs) {
      const v = -z;
      holes.push({ shape: 'square', cx: L / 2, cy: v, w: sv.lengthMm + 0.6, h: sv.thickMm + 0.6, layer: 'SERVO_CUTOUT' });
      for (const sx of [-1, 1])
        holes.push({ shape: 'round', cx: L / 2 + sx * (sv.lengthMm / 2 + 2.8), cy: v, w: 1.6, h: 1.6, layer: 'SCREW_PILOT' });
    }
    const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    let outline = rect(0, L, -W / 2, W / 2);
    if (tabDepth > 0)
      outline = unionPolygons(
        outline,
        tp.tabU.flatMap((u) => [
          rect(u - tabLen / 2, u + tabLen / 2, W / 2 - 0.05, W / 2 + tabDepth),
          rect(u - tabLen / 2, u + tabLen / 2, -W / 2 - tabDepth, -W / 2 + 0.05),
        ])
      );
    out.push({
      id: 'hp_servo_tray',
      label: `Servo Tray (${sv.className})`,
      kind: 'hardpoint',
      material: ply,
      thicknessMm: t,
      outline,
      holes,
      instances: [horiz(tp.x0, tp.yMid)],
    });
  }

  // Rear wing bolt plate: under the wing's rear, nylon bolts come down through the wing into it
  const hd = getWingHoldDown(cfg);
  if (hd) {
    const fx = Math.min(1, Math.max(0, (hd.boltX - hd.root.xLE) / hd.root.chord));
    const yWingLow = hd.root.yBase + vAt(foil.lower as Vec2[], fx) * hd.root.chord;
    const dims = getFuseDimsAtX(cfg, hd.boltX);
    const W = Math.max(24, getFuseInnerWidth(cfg, hd.boltX) - 4);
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
