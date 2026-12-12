import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getEscSize, getMotorSize } from '../hardware/componentSizes';
import { getWingRootU, getWingStation3D, getWingSurfaceZones, wingRibUs } from '../geometry/stations';
import { getWingStock } from './builtupStock';
import { roundCorners, subtractPolygon } from './clipper';
import { NEG, X, Y, Z, frame, ribMatrix } from './frames';
import { motorMountHoles } from './fuselage';
import { resolvePartSpec } from './overrides';
import { cleanLoop, polyHole, splitAtLE, vAt } from './polygon';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * 3D-printed nacelle: its wing bolts run through a ply web box between two ribs, so the nacelle
 * centre keeps at least this distance from every rib.
 */
export const NACELLE_BOLT_RIB_CLEAR_MM = 9;

/** Prop tip clearance from the body side (mm). */
const PROP_BODY_CLEAR_MM = 12;

/** Hatch magnets & keeper cross-bars inside the nacelle ESC bay. */
const MAGNET_DIA_MM = 6;
const KEEPER_DEPTH_MM = 11;

/**
 * Twin wing motors (built-up): where each nacelle sits and how big its ply crutch box is.
 * Each nacelle uses two 3 mm ply crutch-rib side plates that pierce the LE stock and lock directly
 * onto the main spar, carrying a tabbed ply firewall out ahead of the LE.
 *
 * Position: the nacelle centre is `twinBodyGapMm` out from the body side (default from twinSpanRatio),
 * never so close that the prop tip reaches the body; the firewall's front face is `twinLeadMm` ahead of
 * the LE. Both plates are nudged spanwise clear of the regular ribs. z values are for the right wing.
 */
export function getTwinNacelle(cfg: PlaneConfig) {
  if (cfg.propulsion.mode !== 'twin_wing') return null;
  const halfSpan = cfg.wingspan / 2;
  const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
  const esc = getEscSize(cfg.electronics.esc.weightG);
  const zRoot = getWingRootU(cfg) * halfSpan;
  const propR = cfg.propulsion.propDiaMm / 2;
  const tS = getMaterial(cfg.materials.firewall).thicknessMm;
  const tFw = tS;
  const tRib = getMaterial(cfg.materials.wingRibs).thicknessMm;
  const mm = motor.mount;
  // Inner width between the plates: carries the motor bolt pattern and leaves room for the internal ESC
  const gap = Math.round(Math.max(0.71 * Math.max(mm.spacingA, mm.spacingB) + mm.holeMm + 10, motor.diaMm * 0.85, esc.heightMm + 2));
  const minGapBody = propR + PROP_BODY_CLEAR_MM;
  const bodyGap = Math.max(minGapBody, cfg.propulsion.twinBodyGapMm ?? cfg.propulsion.twinSpanRatio * halfSpan - zRoot);
  let zc = Math.min(zRoot + bodyGap, halfSpan * 0.85);
  // Nudge spanwise so neither plate lands on a rib
  const ribZs = wingRibUs(cfg).map((u) => u * halfSpan);
  const half = gap / 2 + tS / 2;
  const clearOf = (c: number) =>
    cfg.propulsion.nacelleStyle === 'print3d'
      ? ribZs.every((zr) => Math.abs(c - zr) >= NACELLE_BOLT_RIB_CLEAR_MM)
      : [c - half, c + half].every((zp) => ribZs.every((zr) => Math.abs(zp - zr) >= tRib / 2 + tS / 2 + 1.5));
  for (let d = 0; d <= 80; d++) {
    const c = [zc + d, zc - d].find((q) => q - zRoot >= minGapBody && clearOf(q));
    if (c !== undefined) {
      zc = c;
      break;
    }
  }
  const defaultLead = Math.max(Math.round(cfg.rootChord * 0.25), esc.lengthMm + tFw + 8);
  const minLead = cfg.propulsion.nacelleStyle === 'print3d' ? 18 : Math.ceil(motor.lengthMm * 0.5 + 10);
  const lead = Math.max(minLead, cfg.propulsion.twinLeadMm ?? defaultLead);
  const stock = getWingStock(cfg);
  const boxH = Math.round(Math.max(gap, motor.diaMm * 0.85, esc.thickMm + 12, (stock?.leHeightMm ?? 0) + 12));
  return { zc, plateZs: [zc - half, zc + half], gap, boxH, tS, tFw, lead, motor, bodyGap: zc - zRoot };
}

/** World position of the firewall's front face centre (the motor's mount face) on the right wing. */
export function getTwinMotorMount(cfg: PlaneConfig): { x: number; y: number; z: number } | null {
  const n = getTwinNacelle(cfg);
  if (!n) return null;
  const st = getWingStation3D(cfg, n.zc / (cfg.wingspan / 2), 1, null, false);
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  // Thrust line at the nacelle centre's chord line near the nose; straight ahead in world X
  const yc = getAirfoilMidAndHeightAt(foil, 0.1).midZ * st.chord;
  const p = new THREE.Vector3(0, yc, 0).applyMatrix4(ribMatrix(st));
  return { x: st.xLE - n.lead, y: p.y, z: st.z };
}

/** World floor position & clear bay dimensions for each nacelle's internal ESC (right wing; mirror z for left). */
export function getTwinEscBay(cfg: PlaneConfig): { x: number; floorY: number; z: number; bayLenMm: number; bayWidthMm: number; bayHeightMm: number } | null {
  const n = getTwinNacelle(cfg);
  const mount = getTwinMotorMount(cfg);
  if (!n || !mount) return null;
  const halfSpan = cfg.wingspan / 2;
  const xLEMin = Math.min(...n.plateZs.map((z) => getWingStation3D(cfg, z / halfSpan, 1, null, false).xLE));
  const x0 = mount.x + n.tFw;
  const bayLenMm = Math.max(10, xLEMin - x0);
  return {
    x: (x0 + xLEMin) / 2,
    floorY: mount.y - n.boxH / 2,
    z: mount.z,
    bayLenMm,
    bayWidthMm: n.gap,
    bayHeightMm: n.boxH,
  };
}

function pointInPoly([x, y]: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Check that a hole stays strictly inside `poly` with at least `margin` mm of surrounding material. */
function holeFitsInPoly(h: PartHole, poly: Vec2[], margin = 1.5): boolean {
  const rx = h.w / 2 + margin;
  const ry = h.h / 2 + margin;
  const pts: Vec2[] =
    h.points
      ? h.points
      : h.shape === 'round'
        ? Array.from({ length: 12 }, (_, k): Vec2 => [h.cx + rx * Math.cos((k * Math.PI) / 6), h.cy + ry * Math.sin((k * Math.PI) / 6)])
        : [
            [h.cx - rx, h.cy - ry],
            [h.cx + rx, h.cy - ry],
            [h.cx + rx, h.cy + ry],
            [h.cx - rx, h.cy + ry],
          ];
  return pts.every((p) => pointInPoly(p, poly));
}

export function buildNacelleParts(cfg: PlaneConfig, foil: ReturnType<typeof generateWingAirfoil>): StructuralPart[] {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.propulsion.nacelleStyle === 'print3d') return [];
  const n = getTwinNacelle(cfg);
  if (!n) return [];
  const halfSpan = cfg.wingspan / 2;
  const stock = getWingStock(cfg);
  const spars = cfg.spars.filter((s) => s.enabled);
  const zones = getWingSurfaceZones(cfg);
  const material = cfg.materials.firewall;
  const H = n.boxH;
  const tabLen = Math.max(6, Math.round(H / 4));
  // The front motor box is laid out in world space (firewall square to the flight direction, ESC bay
  // ceiling and floor level), whatever the sweep, taper, dihedral or washout at each plate; each plate
  // maps it into its own rib frame and locks onto the LE stock and main spar inside the wing.
  const mount = getTwinMotorMount(cfg)!;
  const Xf = mount.x;
  const Yc = mount.y;
  const out: StructuralPart[] = [];

  const sortedSpars = [...spars].sort((a, b) => a.posPercent - b.posPercent);
  const mainSpar = spars.find((s) => s.id === 'main') ?? sortedSpars[0];
  const xLEMin = Math.min(...n.plateZs.map((z) => getWingStation3D(cfg, z / halfSpan, 1, null, false).xLE));

  // Plate edges in world (x, y) and where each plate's fairing merges onto the wing nose skin
  const edges: { top: Vec2[]; bot: Vec2[]; xTopFairEnd: number; xBotFairEnd: number }[] = [];

  n.plateZs.forEach((z, k) => {
    const u = z / halfSpan;
    const st = getWingStation3D(cfg, u, 1, null, false);
    const c = st.chord;
    const M = ribMatrix(st);
    const toLocal = M.clone().invert();
    const L = (wx: number, wy: number): Vec2 => {
      const q = new THREE.Vector3(wx, wy, st.z).applyMatrix4(toLocal);
      return [q.x, q.y];
    };
    const W = ([pu, pv]: Vec2): Vec2 => {
      const q = new THREE.Vector3(pu, pv, 0).applyMatrix4(M);
      return [q.x, q.y];
    };

    const { upper, lower } = splitAtLE(cleanLoop(foil.loop.map(([fx, fy]) => [fx * c, fy * c] as Vec2)));
    const zone = zones.find((zz) => u > zz.u0 && u < zz.u1);
    const uMax = Math.min(c - (stock?.teWidthMm ?? 0) - 6, zone ? c * (1 - zone.chordPct / 100) - 6 : c);
    const uSparFront = mainSpar ? (mainSpar.posPercent / 100) * c - mainSpar.sizeMm / 2 : 0.26 * c;
    const uSparBack = mainSpar ? (mainSpar.posPercent / 100) * c + mainSpar.sizeMm / 2 : 0.32 * c;
    // Crutch tail wraps past the main spar with a solid 14–18 mm plywood web, staying compact inside the wing
    const uEnd = Math.min(uMax, uSparBack + Math.max(14, Math.round(0.075 * c)));

    // Keep the motor/ESC box level past the LE stock slot, then fair smoothly onto the airfoil ahead of the main spar
    const uFlatEnd = (stock?.leMm ?? 0) + 2;
    const uFair = Math.min(uEnd - 3, Math.max(uFlatEnd + 18, uSparFront));
    const fLo = L(Xf, Yc - H / 2);
    const fHi = L(Xf, Yc + H / 2);
    const bLo = L(st.xLE + uFlatEnd, Yc - H / 2);
    const bHi = L(st.xLE + uFlatEnd, Yc + H / 2);

    const slopeAt = (line: Vec2[], q: number) => vAt(line, q + 0.5) - vAt(line, q - 0.5);
    const hermite = (p0: Vec2, m0: number, p1: Vec2, m1: number) => (q: number) => {
      const dx = Math.max(1e-3, p1[0] - p0[0]);
      const t = Math.min(1, Math.max(0, (q - p0[0]) / dx));
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * p0[1] + (t3 - 2 * t2 + t) * dx * m0 + (-2 * t3 + 3 * t2) * p1[1] + (t3 - t2) * dx * m1;
    };
    const hTop = hermite(bHi, (bHi[1] - fHi[1]) / (bHi[0] - fHi[0]), [uFair, vAt(upper, uFair)], slopeAt(upper, uFair));
    const hBot = hermite(bLo, (bLo[1] - fLo[1]) / (bLo[0] - fLo[0]), [uFair, vAt(lower, uFair)], slopeAt(lower, uFair));

    const N = 28;
    const usTop = Array.from({ length: N + 1 }, (_, j) => bHi[0] + ((uEnd - bHi[0]) * j) / N);
    const usBot = Array.from({ length: N + 1 }, (_, j) => bLo[0] + ((uEnd - bLo[0]) * j) / N);
    const topY = (q: number) => (q >= uFair ? vAt(upper, q) : Math.max(hTop(q), vAt(upper, q)));
    const botY = (q: number) => (q >= uFair ? vAt(lower, q) : Math.min(hBot(q), vAt(lower, q)));
    const topPts = usTop.map((q): Vec2 => [q, topY(q)]);
    const botPts = usBot.map((q): Vec2 => [q, botY(q)]);

    // Find where the raised motor-box cheek finishes merging into the wing nose contour (so covers stop right there)
    let uTopMerge = bHi[0];
    let uBotMerge = bLo[0];
    for (let q = bHi[0]; q <= uFair; q += 1) {
      if (topY(q) - vAt(upper, q) > 0.35) uTopMerge = q;
    }
    for (let q = bLo[0]; q <= uFair; q += 1) {
      if (vAt(lower, q) - botY(q) > 0.35) uBotMerge = q;
    }
    edges.push({
      top: [fHi, ...topPts].map(W),
      bot: [fLo, ...botPts].map(W),
      xTopFairEnd: W([Math.min(uEnd, uTopMerge + 3), topY(Math.min(uEnd, uTopMerge + 3))])[0],
      xBotFairEnd: W([Math.min(uEnd, uBotMerge + 3), botY(Math.min(uEnd, uBotMerge + 3))])[0],
    });

    let loop = cleanLoop([fHi, ...topPts, ...botPts.slice().reverse(), fLo]);
    const holes: PartHole[] = [];

    // 1. Firewall tab slots, open at the front edge
    for (const sg of [-1, 1]) {
      const Ym = Yc + (sg * H) / 4;
      const h2 = tabLen / 2 + SLOT_CLEARANCE_MM / 2;
      const r = subtractPolygon(loop, [
        L(Xf - 1, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym - h2),
        L(Xf + n.tFw + SLOT_CLEARANCE_MM, Ym + h2),
        L(Xf - 1, Ym + h2),
      ]);
      if (r.outline.length >= 3) loop = r.outline;
    }

    // 2. Surface spar-cap notches (when main/forward spar uses top/bottom cap strips instead of a through spar)
    for (const sp of spars) {
      const uc = (sp.posPercent / 100) * c;
      if (uc + sp.sizeMm / 2 > uEnd - 5) continue;
      const spMount = sp.mount ?? 'through';
      if (spMount === 'through') continue;
      const capH = (sp.shape === 'round' ? sp.sizeMm : sp.heightMm) + SLOT_CLEARANCE_MM / 2;
      const w2 = sp.sizeMm / 2 + SLOT_CLEARANCE_MM / 2;
      if (spMount === 'top') {
        const ySurf = topY(uc);
        const r = subtractPolygon(loop, [[uc - w2, ySurf - capH], [uc + w2, ySurf - capH], [uc + w2, ySurf + 20], [uc - w2, ySurf + 20]]);
        if (r.outline.length >= 3) loop = r.outline;
      } else {
        const ySurf = botY(uc);
        const r = subtractPolygon(loop, [[uc - w2, ySurf - 20], [uc + w2, ySurf - 20], [uc + w2, ySurf + capH], [uc - w2, ySurf + capH]]);
        if (r.outline.length >= 3) loop = r.outline;
      }
    }

    // 3. Leading-Edge (LE) stock pass-through slot so the continuous LE strip locks straight through the crutch
    if (stock) {
      const vHi = vAt(upper, stock.leMm);
      const vLo = vAt(lower, stock.leMm);
      const leHole: PartHole = {
        shape: 'square',
        cx: stock.leMm / 2,
        cy: (vHi + vLo) / 2,
        w: stock.leMm + SLOT_CLEARANCE_MM,
        h: Math.max(4, vHi - vLo + 0.6) + SLOT_CLEARANCE_MM,
        layer: 'SPAR_HOLES',
      };
      if (holeFitsInPoly(leHole, loop, 2)) holes.push(leHole);
    }

    // 4. Through-spar holes (locks the nacelle crutch directly onto the main spar)
    for (const sp of spars) {
      if ((sp.mount ?? 'through') !== 'through') continue;
      const uc = (sp.posPercent / 100) * c;
      if (uc + sp.sizeMm / 2 > uEnd - 5) continue;
      const info = getAirfoilMidAndHeightAt(foil, sp.posPercent / 100);
      const h = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      const sparHole: PartHole = {
        shape: sp.shape,
        cx: uc,
        cy: info.midZ * c,
        w: sp.sizeMm + SLOT_CLEARANCE_MM,
        h: h + SLOT_CLEARANCE_MM,
        layer: 'SPAR_HOLES',
      };
      if (holeFitsInPoly(sparHole, loop, 2)) holes.push(sparHole);
    }

    // 5. Inboard crutch plate (`k === 0`): ESC power & throttle lead exit hole into the wing D-box
    if (k === 0) {
      const u0 = (stock?.leMm ?? 0) + 5;
      const u1 = uSparFront - 5;
      if (u1 - u0 >= 9) {
        const cx = (u0 + u1) / 2;
        const af = getAirfoilMidAndHeightAt(foil, cx / c);
        const d = Math.min(12, u1 - u0, af.thickness * c * 0.5);
        if (d >= 7.5) {
          const wireHole: PartHole = { shape: 'round', cx, cy: af.midZ * c, w: d, h: d, layer: 'SERVO_LEAD' };
          if (
            holeFitsInPoly(wireHole, loop, 2.2) &&
            holes.every((o) => Math.hypot(o.cx - wireHole.cx, o.cy - wireHole.cy) > (o.w + d) / 2 + 2.5)
          ) {
            holes.push(wireHole);
          }
        }
      }
    }

    out.push({
      id: `nacelle_side_${k === 0 ? 'in' : 'out'}`,
      label: `Nacelle Motor: Crutch ${k === 0 ? 'Dalam' : 'Luar'} (ply, kunci spar)`,
      kind: 'hardpoint',
      material,
      thicknessMm: n.tS,
      outline: loop,
      holes,
      instances: ([1, -1] as const).map((side) => ribMatrix(getWingStation3D(cfg, u, side, null, false))),
    });
  });

  // Top removable ESC hatch + keepers + bottom ventilated ESC floor
  const { covers, tTop } = buildNacelleCoversAndKeepers(cfg, n, Xf, Yc, H, mount.z, edges, xLEMin);
  out.push(...covers);

  // Firewall between the plates, tabs through their slots; top edge rises flush with `nacelle_top`
  // so propwash cannot catch under the front edge of the removable ESC hatch.
  const g = n.gap / 2;
  const reach = g + n.tS + 0.5;
  const topCap = H / 2 + tTop;
  const fw: Vec2[] = [
    [-g, -H / 2],
    [g, -H / 2],
    [g, -H / 4 - tabLen / 2],
    [reach, -H / 4 - tabLen / 2],
    [reach, -H / 4 + tabLen / 2],
    [g, -H / 4 + tabLen / 2],
    [g, H / 4 - tabLen / 2],
    [reach, H / 4 - tabLen / 2],
    [reach, H / 4 + tabLen / 2],
    [g, H / 4 + tabLen / 2],
    [g, H / 2],
    [g + n.tS, H / 2],
    [g + n.tS, topCap],
    [-(g + n.tS), topCap],
    [-(g + n.tS), H / 2],
    [-g, H / 2],
    [-g, H / 4 + tabLen / 2],
    [-reach, H / 4 + tabLen / 2],
    [-reach, H / 4 - tabLen / 2],
    [-g, H / 4 - tabLen / 2],
    [-g, -H / 4 + tabLen / 2],
    [-reach, -H / 4 + tabLen / 2],
    [-reach, -H / 4 - tabLen / 2],
    [-g, -H / 4 - tabLen / 2],
  ];
  out.push({
    id: 'nacelle_firewall',
    label: 'Nacelle Motor: Firewall (ply)',
    kind: 'hardpoint',
    material,
    thicknessMm: n.tFw,
    outline: fw,
    holes: motorMountHoles(cfg),
    // u across the span, v up, w forward; centred half its thickness behind the mount face
    instances: ([1, -1] as const).map((side) => frame(Z, Y, NEG(X), new THREE.Vector3(Xf + n.tFw / 2, Yc, side * mount.z))),
  });
  return out;
}

/** Linear interpolation of y over x along a polyline sorted by x. */
function yAtX(line: Vec2[], x: number): number {
  const k = Math.min(line.length - 1, Math.max(1, line.findIndex(([px]) => px >= x)));
  const [x0, y0] = line[k - 1];
  const [x1, y1] = line[k];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
}

/**
 * Short nacelle nose covers over the ESC bay (ahead of the wing LE, tapering cleanly onto the wing nose):
 * - `nacelle_top`: Removable ESC access hatch sitting behind the firewall's top lip, held by Ø6 mm disc
 *   magnets onto ply cross-bar keepers (`nacelle_hatch_keeper`), with twin exhaust cooling slots.
 * - `nacelle_bot`: Fixed ESC floor glued under the firewall and side plates, with twin air-intake &
 *   velcro-strap slots flanking a solid central bridge where the ESC rests.
 */
function buildNacelleCoversAndKeepers(
  cfg: PlaneConfig,
  n: NonNullable<ReturnType<typeof getTwinNacelle>>,
  Xf: number,
  Yc: number,
  H: number,
  mountZ: number,
  edges: { top: Vec2[]; bot: Vec2[]; xTopFairEnd: number; xBotFairEnd: number }[],
  xLEMin: number
): { covers: StructuralPart[]; tTop: number } {
  if (edges.length !== 2) return { covers: [], tTop: 0 };
  const half = n.gap / 2 + n.tS / 2; // plate centre planes from the nacelle centre
  const Wh = n.gap / 2 + n.tS; // cover half width: over both plate edges
  const covers: StructuralPart[] = [];

  // Cross-bar magnet keepers under the flat front section of `nacelle_top` (between firewall and wing LE)
  const keeperSpec = resolvePartSpec(cfg, 'nacelle_hatch_keeper', cfg.materials.batteryTray, getMaterial(cfg.materials.batteryTray).thicknessMm);
  const kW = n.gap - 0.4; // snug spanwise fit between the two side plates (doubles as box squaring brace)
  const kD = KEEPER_DEPTH_MM;
  const xHatch0 = Xf + n.tFw + 0.4;
  const xFlatLimit = xLEMin - 1.5;
  const kX0 = xHatch0 + 0.4 + kD / 2;
  const kX1 = xFlatLimit - kD / 2;
  const keeperXs: number[] =
    kW >= MAGNET_DIA_MM + 6
      ? kX1 - kX0 >= kD + 4
        ? [kX0, kX1]
        : kX1 >= kX0
          ? [(kX0 + kX1) / 2]
          : []
      : [];

  let tTopOut = 2;

  for (const which of ['top', 'bot'] as const) {
    const id = `nacelle_${which}`;
    const defaultMat = which === 'top' ? 'plywood_1_5mm' : cfg.materials.fuselage;
    const defaultThick = getMaterial(defaultMat).thicknessMm || 2;
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, defaultMat, defaultThick);
    if (which === 'top') tTopOut = t;

    const [eIn, eOut] = edges.map((e) => e[which]);
    const maxEdgeX = Math.min(eIn[eIn.length - 1][0], eOut[eOut.length - 1][0]) - 0.5;
    const fairTargetX = Math.max(
      xLEMin + 6,
      ...(which === 'top' ? edges.map((e) => e.xTopFairEnd) : edges.map((e) => e.xBotFairEnd))
    );
    const xStart = which === 'top' ? xHatch0 : Xf;
    const xEnd = Math.min(maxEdgeX, Math.max(xStart + 18, fairTargetX));

    const yAt = (x: number, tz: number) => yAtX(eIn, x) * (1 - tz) + yAtX(eOut, x) * tz;
    const N = Math.max(8, Math.ceil((xEnd - xStart) / 2.5));
    const xs = Array.from({ length: N + 1 }, (_, i) => xStart + ((xEnd - xStart) * i) / N);
    const ys = xs.map((x) => yAt(x, 0.5));
    const us = [0];
    for (let i = 1; i <= N; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(N, Math.max(1, from.findIndex((f) => f >= q)));
      const s = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + s * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const uLen = us[N];
    const outline: Vec2[] = [
      [0, -Wh],
      [uLen, -Wh],
      [uLen, Wh],
      [0, Wh],
    ];

    const holes: PartHole[] = [];
    if (which === 'top') {
      // Magnet holes aligned over the cross-bar keepers
      for (const kx of keeperXs) {
        const mh: PartHole = { shape: 'round', cx: uAt(kx), cy: 0, w: MAGNET_DIA_MM, h: MAGNET_DIA_MM, layer: 'MAGNET' };
        if (holeFitsInPoly(mh, outline, 2)) holes.push(mh);
      }
      // Twin exhaust cooling slots flanking the central magnet spine over the ESC bay
      const xVent0 = keeperXs.length >= 1 ? keeperXs[0] + kD / 2 + 3.5 : xStart + 6;
      const xVent1 = keeperXs.length >= 2 ? keeperXs[1] - kD / 2 - 3.5 : Math.min(xEnd, xLEMin) - 5;
      const uA = uAt(xVent0);
      const uB = uAt(xVent1);
      const slotW = Math.min(4.8, (n.gap / 2 - 5.5) * 0.75);
      const slotCy = Math.max(MAGNET_DIA_MM / 2 + slotW / 2 + 2, n.gap * 0.25);
      if (uB - uA >= 10 && slotW >= 3 && slotCy + slotW / 2 <= n.gap / 2 - 2) {
        for (const sgnV of [-1, 1]) {
          const pts = roundCorners(
            [
              [uA, sgnV * slotCy - slotW / 2],
              [uB, sgnV * slotCy - slotW / 2],
              [uB, sgnV * slotCy + slotW / 2],
              [uA, sgnV * slotCy + slotW / 2],
            ],
            Math.min(2, slotW / 2 - 0.2)
          );
          const vh = polyHole(pts, 'LIGHTENING_HOLES');
          if (holeFitsInPoly(vh, outline, 2)) holes.push(vh);
        }
      }
    } else {
      // Bottom floor: twin cooling intake + velcro-strap slots with a solid centre bridge supporting the ESC
      const uA = uAt(Xf + n.tFw + 6);
      const uB = uAt(Math.min(xEnd - 6, xLEMin - 5));
      const slotW = Math.min(5.5, (n.gap / 2 - 4.5) * 0.78);
      const slotCy = Math.max(slotW / 2 + 3.2, n.gap * 0.24);
      if (uB - uA >= 12 && slotW >= 3.2 && slotCy + slotW / 2 <= n.gap / 2 - 2) {
        for (const sgnV of [-1, 1]) {
          const pts = roundCorners(
            [
              [uA, sgnV * slotCy - slotW / 2],
              [uB, sgnV * slotCy - slotW / 2],
              [uB, sgnV * slotCy + slotW / 2],
              [uA, sgnV * slotCy + slotW / 2],
            ],
            Math.min(2.2, slotW / 2 - 0.2)
          );
          const vh = polyHole(pts, 'LIGHTENING_HOLES');
          if (holeFitsInPoly(vh, outline, 2)) holes.push(vh);
        }
      }
    }

    const sgn = which === 'top' ? 1 : -1;
    covers.push({
      id,
      label:
        which === 'top'
          ? `Nacelle Motor: Hatch Atas ESC (${keeperXs.length ? `${keeperXs.length} magnet Ø${MAGNET_DIA_MM}` : 'lepas-pasang'})`
          : 'Nacelle Motor: Lantai Bawah & Ventilasi ESC',
      kind: 'hardpoint',
      material,
      thicknessMm: t,
      outline,
      holes,
      instances: [1, -1].map((side) => frame(X, which === 'top' ? NEG(Z) : Z, which === 'top' ? Y : NEG(Y), new THREE.Vector3(xStart, ys[0], side * n.zc))),
      warp: (p, inst) => {
        const x = xAt(p.x);
        const dz = which === 'top' ? -p.y : p.y;
        const tz = Math.min(1, Math.max(0, (dz + half) / (2 * half)));
        const tzL = inst === 0 ? tz : 1 - tz;
        const e = 0.5;
        const slope = (yAt(x + e, tzL) - yAt(x - e, tzL)) / (2 * e);
        const len = Math.hypot(1, slope);
        const off = t / 2 + p.z;
        const zRight = n.zc + dz;
        const z = inst === 0 ? zRight : -n.zc + dz;
        const y = yAt(x, tzL) + (1 / len) * sgn * off;
        return new THREE.Vector3(x + (-slope / len) * sgn * off, y, z);
      },
    });
  }

  if (keeperXs.length > 0) {
    const kT = keeperSpec.thicknessMm;
    const kOutline: Vec2[] = [
      [-kW / 2, -kD / 2],
      [kW / 2, -kD / 2],
      [kW / 2, kD / 2],
      [-kW / 2, kD / 2],
    ];
    covers.push({
      id: 'nacelle_hatch_keeper',
      label: `Nacelle Motor: Dudukan Magnet Hatch (Ø${MAGNET_DIA_MM})`,
      kind: 'hardpoint',
      material: keeperSpec.material,
      thicknessMm: kT,
      outline: kOutline,
      holes: [{ shape: 'round', cx: 0, cy: 0, w: MAGNET_DIA_MM, h: MAGNET_DIA_MM, layer: 'MAGNET' }],
      // u = +Z (across nacelle inner width), v = +X (chordwise), w = +Y (up against hatch underside)
      instances: ([1, -1] as const).flatMap((side) =>
        keeperXs.map((kx) => frame(Z, X, Y, new THREE.Vector3(kx, Yc + H / 2 - kT / 2, side * mountZ)))
      ),
    });
  }

  return { covers, tTop: tTopOut };
}
