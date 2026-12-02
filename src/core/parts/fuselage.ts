import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingStation3D } from '../geometry/stations';
import { getMotorSize } from '../hardware/componentSizes';
import { getLongeronCentres, getLongeronSize, notchedBoxOutline } from './builtupStock';
import { NEG, X, Y, Z, frame, stationFrame } from './frames';
import { getServoTrayPlan, getWingHoldDown } from './hardpoints';
import { subtractPolygon, unionPolygons } from './clipper';
import { resolvePartSpec } from './overrides';
import { buildFuseSides, getFuseInnerWidth, getFuseSideThickness, type FormerSlot } from './fuseSides';
import { buildFuseKeels, getKeelSpec, keelSlotsForFormer } from './fuseKeels';
import { buildFuseTopBotWalls } from './fuseTopBot';
import { cleanLoop, clipV, holeInside, vAt } from './polygon';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * Fuselage formers (firewall motor mount, longeron notches, wing saddle, dowel, side-wall tabs),
 * the side walls and the battery tray.
 */

export function getFirewallFormerIndex(cfg: PlaneConfig): number | null {
  if (cfg.propulsion.mode === 'single_tractor') return 0;
  if (cfg.propulsion.mode === 'single_pusher') return cfg.formerCount - 1;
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
  const fwIdx = getFirewallFormerIndex(cfg);
  const longeron = getLongeronSize(cfg);
  const sideT = getFuseSideThickness(cfg);
  const sideSlots: FormerSlot[] = [];
  const stations: { x: number; t: number }[] = [];
  const rawXs = getFormerStationsX(cfg);
  const n = rawXs.length;
  const holdDown = getWingHoldDown(cfg);
  // Front wing dowel goes into the last former ahead of the wing LE
  let dowelIdx = -1;
  if (holdDown) for (let i = 0; i < n; i++) if (rawXs[i] < rootSt.xLE - 4 && i !== fwIdx) dowelIdx = i;
  // Built-up keels (chamfered/oval) half-lap into every former they cross
  const keelSpec = getKeelSpec(cfg, rawXs.map((x) => ({ x })));
  for (let i = 0; i < n; i++) {
    const isFirewall = i === fwIdx;
    const baseMat = isFirewall ? cfg.materials.firewall : cfg.materials.fuselage;
    // Per-part override resolved up front so the side-wall slots below are sized for it too
    const { material, thicknessMm: t } = resolvePartSpec(cfg, `former_${i}`, baseMat, getMaterial(baseMat).thicknessMm);
    // End formers sit fully inside the pod (flush with the nose / tail end), not half outside it.
    const xRaw = rawXs[i];
    const x = Math.min(Math.max(xRaw, t / 2), podLen - t / 2);
    stations.push({ x, t });
    const dims = getFuseDimsAtX(cfg, x);
    // Between the side walls (when present) the former is narrower than the skin line
    const fw = getFuseInnerWidth(cfg, x);
    let outline = getFormerPoly2D(fw, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
    const holes: PartHole[] = [];
    if (longeron) {
      if (cfg.fuseShape === 'box') outline = notchedBoxOutline(fw, dims.h, longeron);
      else
        for (const [cu, cv] of getLongeronCentres(outline, fw, dims.h, cfg.fuseShape, longeron))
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
      const ductDia = Math.min(cfg.propulsion.edfDiaMm, fw - 10, dims.h - 10);
      if (ductDia > 16) holes.push({ shape: 'round', cx: 0, cy: 0, w: ductDia, h: ductDia, layer: 'EDF_DUCT' });
    } else if (fw > 38 && dims.h > 38) {
      holes.push({ shape: 'square', cx: 0, cy: 0, w: fw * 0.55, h: dims.h * 0.55, layer: 'LIGHTENING_HOLES' });
    }
    if (i === dowelIdx && holdDown) {
      const vTop = Math.max(...outline.map((p) => p[1]));
      const vBot = Math.min(...outline.map((p) => p[1]));
      const leMid = rootSt.yBase + getAirfoilMidAndHeightAt(foil, 0.05).midZ * rootSt.chord - dims.zc;
      const r = holdDown.dowelDia / 2;
      const cv = Math.min(Math.max(leMid, vBot + r + 4), vTop - r - (longeron ?? 0) - 2);
      holes.push({ shape: 'round', cx: 0, cy: cv, w: holdDown.dowelDia + 0.2, h: holdDown.dowelDia + 0.2, layer: 'WING_DOWEL' });
    }

    for (const slot of keelSlotsForFormer(keelSpec, x, dims.h)) {
      const res = subtractPolygon(outline, slot);
      if (res.outline.length >= 3) outline = res.outline;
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
    // Side-wall tabs: one per side on each inner former piece, clear of the longeron notches and
    // of the wing (checked across the former's thickness). End formers sit flush with the sheet ends.
    if (sideT && i > 0 && i < n - 1) {
      let wLow = Infinity;
      let wHigh = -Infinity;
      for (const dx of [-t / 2 - 1, 0, t / 2 + 1]) {
        const b = wingBandAt(x + dx);
        if (b) {
          wLow = Math.min(wLow, b.low - dims.zc);
          wHigh = Math.max(wHigh, b.high - dims.zc);
        }
      }
      const edge = dims.h / 2 - (longeron ?? 0) - 2;
      for (const pc of pieces) {
        const ys = pc.outline.map((p) => p[1]);
        let lo = Math.max(-edge, Math.min(...ys) + 1);
        let hi = Math.min(edge, Math.max(...ys) - 1);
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
      // Laminated Plywood 3mm Motor Mount Doubler seated flush behind the firewall for torque & crash strength
      if (isFirewall && !pc.top && getBuildStyle(cfg) === 'builtup') {
        const doublerMat = cfg.materials.firewall;
        const doublerT = getMaterial(doublerMat).thicknessMm;
        const xDoubler = cfg.propulsion.mode === 'single_tractor' ? x + t / 2 + doublerT / 2 : x - t / 2 - doublerT / 2;
        parts.push({
          id: 'firewall_doubler',
          label: `F${i + 1} Motor Mount Doubler`,
          kind: 'firewall',
          material: doublerMat,
          thicknessMm: doublerT,
          outline: pc.outline,
          holes: pc.holes,
          instances: [stationFrame(xDoubler, dims.zc)],
        });
      }
    }
  }

  // Tail servo tray keys into both side walls; keep the truss bay around it solid
  const tray = getServoTrayPlan(cfg);
  const solidX: [number, number][] = [];
  if (tray && tray.tabDepth > 0) {
    for (const u of tray.tabU) sideSlots.push({ x: tray.x0 + u, t: tray.tabLen, yc: tray.yMid, h: tray.t });
    solidX.push([tray.x0, tray.x0 + tray.L]);
  }
  const sides = buildFuseSides(cfg, foil, sideSlots, stations, longeron ?? 0, solidX);
  if (sides) parts.push(sides);
  parts.push(...buildFuseKeels(cfg, stations));
  parts.push(...buildFuseTopBotWalls(cfg, stations));

  // ---- BATTERY TRAY (horizontal plate directly under the pack) ----
  {
    const bat = computeBatteryMetrics(cfg.battery);
    const material = cfg.materials.batteryTray;
    const t = getMaterial(material).thicknessMm;
    const dims = getFuseDimsAtX(cfg, cfg.battery.posX);
    const L = Math.min(Math.max(bat.lengthMm + 24, 95), Math.max(40, podLen - 12));
    const W = Math.max(12, Math.min(Math.max(30, bat.widthMm + 16), getFuseInnerWidth(cfg, cfg.battery.posX) - 6));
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

  return parts;
}
