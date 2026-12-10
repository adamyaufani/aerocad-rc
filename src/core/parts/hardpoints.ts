import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { getCessnaStations, getFormerStationsX, getFirewallX, getFuseDimsAtX, getFuselagePodLength, getSideWallBotY, isCessnaKit, isCessnaV2, isV2BoxKit } from '../geometry/fuselageShape';
import { getFuseFrame } from '../geometry/fuseFrame';
import { getBatteryShelfPlan, getGearFormerPlan } from './batteryHatch';
import { getFlapSpanU, getWingSurfaceZones } from '../geometry/stations';
import { getTailFrame, getTailHinges } from '../geometry/tailPlanform';
import { getBuildStyle } from '../buildStyle';
import { getFuseInnerWidth, getFuseSideThickness } from './fuseSides';
import { unionPolygons } from './clipper';
import { getServoSize } from '../hardware/componentSizes';
import { getLongeronSize } from './builtupStock';
import { NEG, X, Y, Z, frame } from './frames';
import type { PartHole, StructuralPart, Vec2 } from './types';

// ---------------------------------------------------------------------------
// HARDPOINTS: servo tray, plug-in wing anti-rotation pin, landing-gear plate
// ---------------------------------------------------------------------------

export function hasLandingGear(cfg: PlaneConfig): boolean {
  return (
    cfg.planeType === 'trainer' ||
    cfg.planeType === 'trainer_v2' ||
    cfg.planeType === 'cessna172' ||
    cfg.planeType === 'cessna172_v2' ||
    cfg.planeType === 'cessna172_foam' ||
    cfg.planeType === 'cessna172_chamfer_deck' ||
    cfg.planeType === 'cessna172_chamfer' ||
    cfg.planeType === 'piper_j3' ||
    cfg.planeType === 'aerobatic' ||
    Boolean(cfg.tricycleGear)
  );
}

/** Cessna 172 nose wheel axle station as a fraction of the body length (measured off a full-size model). */
const CESSNA_NOSE_WHEEL_FRAC = 0.096;

/** Main landing gear geometry shared by the gear plate, the 3D legs/wheels and W&B. */
export function getLandingGear(cfg: PlaneConfig) {
  if (!hasLandingGear(cfg)) return null;
  // Where the main legs mount (gear plate centre). Taildragger: just ahead of the wing LE (wheels ahead
  // of the CG). Tricycle: the swept legs mount well behind the LE so the wheels end up behind the CG.
  const xTaildragger = cfg.wingOffsetX - 5;
  const x = cfg.tricycleGear ? Math.max(xTaildragger + 35, cfg.wingOffsetX + cfg.rootChord * 0.42) - 10 : xTaildragger;
  const dims = getFuseDimsAtX(cfg, x);
  const bottomY = dims.zc - dims.h / 2;
  const wheelDia =
    cfg.planeType === 'piper_j3'
      ? Math.round(Math.min(82, Math.max(52, cfg.fuseHeight * 0.64)))
      : Math.round(Math.min(76, Math.max(40, cfg.fuseHeight * 0.55)));
  // Ground low enough for the prop tip to clear by 20 mm at the nose
  const noseY = getFuseDimsAtX(cfg, 0).zc;
  const groundY = Math.min(bottomY - wheelDia * 0.9, noseY - cfg.propulsion.propDiaMm / 2 - 20);
  return {
    x,
    /** Tricycle nose leg station (behind the firewall when a motor box sits ahead of it) */
    // (Cessna copies: the nose wheel at the full size's station, ~9.6 % of the body length)
    noseX: Math.max(
      26,
      getFirewallX(cfg) + 15,
      isCessnaV2(cfg) && cfg.planeType !== 'piper_j3'
        ? Math.min(getFuselagePodLength(cfg) * CESSNA_NOSE_WHEEL_FRAC + 4, cfg.wingOffsetX - 60)
        : Math.min(cfg.noseLength * 0.32, cfg.wingOffsetX - 45)
    ),
    bottomY,
    plateW: Math.max(20, getFuseInnerWidth(cfg, x) - 4),
    /** Main wheel diameter (mm): from the body height, 40…76 mm (bigger Cub wheels on piper_j3) */
    wheelDia,
    /** Tricycle nose wheel diameter (mm) */
    noseWheelDia: Math.round(wheelDia * 0.78),
    /** Taildragger rear tailwheel diameter (mm) */
    tailWheelDia: Math.round(Math.max(16, wheelDia * 0.28)),
    groundY,
    track: Math.round(Math.max(dims.w * 1.6, cfg.wingspan * 0.18)),
    wireDia: cfg.wingspan > 1300 ? 3 : 2.5,
  };
}

/**
 * Tail servo tray layout, shared with the side walls (which cut the slots for its tabs).
 * Null when there is no tail servo.
 */
export function getServoTrayPlan(cfg: PlaneConfig) {
  const plan = servoTrayPlanBase(cfg);
  if (!plan || !getFuseFrame(cfg) || !plan.tabDepth) return plan;
  // Frame body: the tray drops to just above the side wall band's bottom edge (its tabs still in the wall,
  // 4 mm of sheet under the slots), so the band above it has room for lightening; the servos hanging
  // through it stay 5 mm clear of the belly
  let wallBot = -Infinity;
  for (let k = 0; k <= 8; k++) wallBot = Math.max(wallBot, getSideWallBotY(cfg, plan.x0 + (plan.L * k) / 8));
  const d = getFuseDimsAtX(cfg, plan.x0 + plan.servoU);
  const earDrop = plan.sv.heightMm * 0.27;
  const yTopMin = d.zc - d.h / 2 + 5 + plan.sv.heightMm - earDrop;
  const yTop = Math.max(wallBot + 4 + plan.t, yTopMin);
  return yTop < plan.yMid + plan.t / 2 ? { ...plan, yMid: yTop - plan.t / 2 } : plan;
}

function servoTrayPlanBase(cfg: PlaneConfig) {
  const ts = cfg.electronics.tailServos;
  if (!cfg.hasTail || !ts.enabled) return null;
  const xc = getTailServoX(cfg);
  const sv = getServoSize(ts.weightG);
  const dims = getFuseDimsAtX(cfg, xc);
  // Sit lower in the rear bay so pushrods run straight & level to the low rudder/elevator control horns
  const minCentreY = dims.zc - dims.h / 2 + sv.heightMm / 2 + 5;
  const lowServoY = Math.max(minCentreY, dims.zc - dims.h * 0.16);
  const plan = trayPlanAt(cfg, sv, ts.count, xc, lowServoY);
  // v2 box kits: the tray spans its whole bay, former to former. Cessna 172 v2: the floor of the bay behind
  // the rear window, resting on the low former there and butted against the next one's front face.
  // Trainer v2: butted against both formers' faces.
  if (!isV2BoxKit(cfg) || !plan.tabDepth) return plan;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const formers = getFormerStationsX(cfg);
  const cabinBack =
    (cfg.planeType === 'cessna172_v2' ||
      cfg.planeType === 'cessna172_foam' ||
      cfg.planeType === 'cessna172_chamfer_deck' ||
      cfg.planeType === 'cessna172_chamfer' ||
      cfg.planeType === 'piper_j3') &&
    isCessnaKit(cfg)
      ? getCessnaStations(cfg).cabinBack
      : null;
  const back = cabinBack ?? formers.filter((f) => f < xc - plan.sv.lengthMm / 2).pop() ?? null;
  if (back === null) return plan;
  const next = formers.find((f) => f > back + 1);
  if (next === undefined || xc - plan.sv.lengthMm / 2 < back || xc + plan.sv.lengthMm / 2 > next - tF / 2) return plan;
  const x0 = cabinBack !== null ? back - tF / 2 : back + tF / 2;
  const L = next - tF / 2 - x0;
  return {
    ...plan,
    x0,
    L,
    servoU: xc - x0,
    W0: getFuseInnerWidth(cfg, x0),
    W1: getFuseInnerWidth(cfg, x0 + L),
    tabLen: Math.min(12, L * 0.3),
    tabU: [L * 0.22, L * 0.78],
  };
}

/**
 * Where the tail servos (and their tray) actually sit: the set position, moved to the nearest spot clear
 * of the formers when the tray keys into side walls (a tray can't run through a former).
 */
export function getTailServoX(cfg: PlaneConfig): number {
  const ts = cfg.electronics.tailServos;
  if (!getFuseSideThickness(cfg)) return ts.posX;
  const L = getServoSize(ts.weightG).lengthMm + 16;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const formers = getFormerStationsX(cfg);
  // Cessna 172 v2: the cabin openings run back to the bulkhead behind the rear window, so the tray
  // sits behind it (in the rear-window hatch bay)
  const back =
    (cfg.planeType === 'cessna172_v2' ||
      cfg.planeType === 'cessna172_foam' ||
      cfg.planeType === 'cessna172_chamfer_deck' ||
      cfg.planeType === 'cessna172_chamfer' ||
      cfg.planeType === 'piper_j3') &&
    isCessnaKit(cfg)
      ? getCessnaStations(cfg).cabinBack
      : null;
  const xMin = back !== null ? back + L / 2 + tF / 2 + 3 : -Infinity;
  const clear = (xc: number) => xc >= xMin && formers.every((f) => Math.abs(f - xc) > L / 2 + tF / 2 + 3);
  const x0 = Math.max(ts.posX, xMin);
  for (let d = 0; d <= 120; d += 0.5) for (const xc of [x0 - d, x0 + d]) if (clear(xc)) return xc;
  return ts.posX;
}

type TrayPlan = ReturnType<typeof trayPlanAt>;

function trayPlanAt(cfg: PlaneConfig, sv: ReturnType<typeof getServoSize>, count: number, posX: number, servoCentreY?: number) {
  const ts = { count, posX };
  const dims = getFuseDimsAtX(cfg, ts.posX);
  const t = getMaterial(cfg.materials.batteryTray).thicknessMm;
  const L = sv.lengthMm + 16;
  const inner = getFuseInnerWidth(cfg, ts.posX);
  // Wall to wall (glued to the skin/side sheet); tabs only where there are side walls to key into
  const W = Math.max(sv.thickMm * ts.count + 14, inner);
  const sideT = getFuseSideThickness(cfg) ?? 0;
  const earDrop = sv.heightMm * 0.27;
  const yTop = (servoCentreY ?? dims.zc) + sv.heightMm / 2 - earDrop;
  const tabLen = Math.min(12, L * 0.3);
  return {
    sv,
    x0: ts.posX - L / 2,
    L,
    W,
    yMid: yTop - t / 2,
    t,
    /** Servo centre along the tray (u) */
    servoU: L / 2,
    /** Width at the front / back end (a tray spanning two formers follows the tapering walls) */
    W0: W,
    W1: W,
    zOffs: ts.count >= 2 ? [-(sv.thickMm / 2 + 3), sv.thickMm / 2 + 3] : [0],
    tabLen,
    tabDepth: sideT,
    tabU: [L * 0.22, L * 0.78],
  };
}

/**
 * Tricycle nose-wheel steering servo (its own servo, same class as the tail servos) on a tray like the
 * tail servo's, mounted low (just above the floor) right behind the nose leg, clear of the formers; the
 * ESC rides above it. A short music-wire pushrod runs forward from its arm to the steering arm on the
 * nose leg. Null without tricycle gear or when no place fits.
 */
export function getSteeringServoPlan(cfg: PlaneConfig) {
  const lg = getLandingGear(cfg);
  if (!lg || !cfg.tricycleGear) return null;
  const sv = getServoSize(cfg.electronics.tailServos.weightG);
  const L = sv.lengthMm + 16;
  const legX = lg.noseX + 6;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const formers = getFormerStationsX(cfg);
  const clear = (xc: number) => formers.every((f) => Math.abs(f - xc) > L / 2 + tF / 2 + 3);
  for (let xc = legX + 10 + L / 2; xc < cfg.wingOffsetX + cfg.rootChord * 0.3; xc += 1) {
    if (!clear(xc)) continue;
    // Servo body just above the floor (inside of the bottom sheet / longerons), over its whole length
    // (the floor rises toward the nose under a chin)
    const floor =
      Math.max(...[-L / 2, 0, L / 2].map((dx) => {
        const d = getFuseDimsAtX(cfg, xc + dx);
        return d.zc - d.h / 2;
      })) + (getLongeronSize(cfg) ?? 0) + 3;
    const plan = trayPlanAt(cfg, sv, 1, xc, floor + sv.heightMm / 2);
    const armY = plan.yMid + plan.t / 2 + sv.heightMm * 0.27 + 4; // top of the servo, arm just above it
    return { ...plan, xc, legX, armY, servoY: floor + sv.heightMm / 2 };
  }
  return null;
}

export function buildHardpoints(cfg: PlaneConfig): StructuralPart[] {
  const out: StructuralPart[] = [];
  const ply = cfg.materials.batteryTray;
  const t = getMaterial(ply).thicknessMm;
  const horiz = (x0: number, yMid: number) => frame(X, NEG(Z), Y, new THREE.Vector3(x0, yMid, 0));

  // Servo tray: servos stand through rectangular cutouts, screwed down through their ears.
  // On a side-walled box fuselage it spans wall to wall and keys into both walls with two tabs.
  const trays: [string, string, TrayPlan | null][] = [
    ['hp_servo_tray', 'Servo Tray', getServoTrayPlan(cfg)],
    ['hp_steer_tray', 'Steering Servo Tray', getSteeringServoPlan(cfg)],
  ];
  for (const [trayId, trayLabel, tp] of trays) {
    if (!tp) continue;
    const { sv, L, W0, W1, tabLen, tabDepth, servoU } = tp;
    const halfW = (u: number) => (W0 + ((W1 - W0) * u) / L) / 2;
    const holes: PartHole[] = [];
    for (const z of tp.zOffs) {
      const v = -z;
      holes.push({ shape: 'square', cx: servoU, cy: v, w: sv.lengthMm + 0.6, h: sv.thickMm + 0.6, layer: 'SERVO_CUTOUT' });
      for (const sx of [-1, 1])
        holes.push({ shape: 'round', cx: servoU + sx * (sv.lengthMm / 2 + 2.8), cy: v, w: 1.6, h: 1.6, layer: 'SCREW_PILOT' });
    }
    const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    let outline: Vec2[] = [
      [0, -W0 / 2],
      [L, -W1 / 2],
      [L, W1 / 2],
      [0, W0 / 2],
    ];
    if (tabDepth > 0)
      outline = unionPolygons(
        outline,
        tp.tabU.flatMap((u) => {
          const hw = halfW(u);
          return [
            rect(u - tabLen / 2, u + tabLen / 2, hw - 0.5, hw + tabDepth),
            rect(u - tabLen / 2, u + tabLen / 2, -hw - tabDepth, -hw + 0.5),
          ];
        })
      );
    out.push({
      id: trayId,
      label: `${trayLabel} (${sv.className})`,
      kind: 'hardpoint',
      material: ply,
      thicknessMm: t,
      outline,
      holes,
      instances: [horiz(tp.x0, tp.yMid)],
    });
  }

  // Landing-gear plate on the fuselage floor: wire gear held by nylon straps (4 screw holes)
  const lg = getLandingGear(cfg);
  // Frame body with the cabin floor: the main-gear former (fuselage.ts) carries the wire instead
  if (lg && !getGearFormerPlan(cfg)) {
    const L = 40;
    // Frame fuselage: the side walls stop above the rounded belly, so the plate is a doubler glued under
    // the battery shelf (keyed into both walls) when it runs over the gear, else it spans the walls' bottom
    const shelf = getFuseFrame(cfg) ? getBatteryShelfPlan(cfg) : null;
    const onShelf = shelf && lg.x - L / 2 >= shelf.x0 - 0.1 && lg.x + L / 2 <= shelf.x1 + 0.1 ? shelf : null;
    const W = onShelf ? (onShelf.floor ? Math.min(onShelf.W - 12, lg.plateW) : onShelf.W) : lg.plateW;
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
      instances: [
        horiz(
          lg.x - L / 2,
          onShelf ? onShelf.yTop - onShelf.t - t / 2 : getFuseFrame(cfg) ? getSideWallBotY(cfg, lg.x) + t / 2 : lg.bottomY + lon + t / 2
        ),
      ],
    });
  }

  // Laser-cut plywood control horns (built-up): one per active control surface (ailerons, flaps, elevator, rudder)
  if (getBuildStyle(cfg) === 'builtup') {
    const zones = getWingSurfaceZones(cfg);
    const tf = getTailFrame(cfg);
    const hg = getTailHinges(cfg);
    const hornCount =
      (zones.some((z) => z.kind === 'aileron') ? 2 : 0) +
      (zones.some((z) => z.kind === 'flap') && getFlapSpanU(cfg) ? 2 : 0) +
      (tf.hasStab ? 1 : 0) +
      (tf.hasFin && hg.hasRudder ? 1 : 0);
    if (hornCount > 0) {
      const hornMat = 'plywood_3mm' as const;
      const hornT = getMaterial(hornMat).thicknessMm;
      const baseX = cfg.wingOffsetX + cfg.rootChord * 0.65;
      const baseY = getFuseDimsAtX(cfg, baseX).zc;
      const hornInstances = Array.from({ length: hornCount }, (_, idx) =>
        frame(X, Y, Z, new THREE.Vector3(baseX, baseY, (idx - (hornCount - 1) / 2) * (hornT + 4)))
      );
      out.push({
        id: 'hp_control_horn',
        label: 'Control Horn (ply 3mm, 2-tab colok, 3 lubang clevis)',
        kind: 'hardpoint',
        material: hornMat,
        thicknessMm: hornT,
        // Classic swept laser-cut control horn (90° CW from vertical reference):
        // 2 plug-in locking tabs along the bottom (17.5 mm total span × 4 mm deep, fits 18.2×3.2 mm HORN_SLOT),
        // front arm aligned over the hinge line with 3 clevis holes, and swept spine aft.
        outline: [
          [0, 0],
          [2.0, 0],
          [2.5, -4.0],
          [8.0, -4.0],
          [8.5, 0],
          [12.5, 0],
          [13.0, -4.0],
          [19.0, -4.0],
          [19.5, 0],
          [21.5, 0],
          [21.5, 1.5],
          [3.5, 19.5],
          [-1.0, 19.5],
          [-2.5, 17.5],
          [-2.5, 4.0],
        ],
        holes: [9.5, 13.0, 16.5].map((cy) => ({ shape: 'round' as const, cx: 0.5, cy, w: 1.6, h: 1.6, layer: 'SCREW_PILOT' })),
        instances: hornInstances,
      });
    }
  }
  return out;
}
