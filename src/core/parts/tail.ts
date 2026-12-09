import * as THREE from 'three';
import { getTailSheetTopY } from './fuseSheets';
import { getPodFinPlan } from './podSheets';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import {
  FIN_DORSAL_T,
  finSweepShift,
  getFinSweepTan,
  finStation,
  getTailFrame,
  getTailHinges,
  spanStations,
  stabStation,
  taillessFinProfile,
} from '../geometry/tailPlanform';
import { NEG, X, Y, Z, frame } from './frames';
import { cleanLoop, holeInside, polyAreaCentroid, polyHole } from './polygon';
import { applyVaToTailBays } from './vaMotif';
import { offsetPolygonRobust, roundCorners, subtractPolygon, subtractPolygonAll, unionPolygons } from './clipper';
import { getBuildStyle } from '../buildStyle';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength, isV2BoxKit } from '../geometry/fuselageShape';
import { SLOT_CLEARANCE_MM, type PartHole, type StructuralPart, type Vec2 } from './types';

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

/**
 * Lattice openings with an even frame: each bay's region between front(s) and back(s) is inset by fw
 * at right angles to its edges (a steep or curved leading edge keeps the full frame width, where the
 * horizontal inset of latticeOpenings thins it). Ribs are fw wide, centred on ribS. Fin-plane only
 * (u along x, s up).
 */
function latticeOpeningsEven(sMin: number, sMax: number, front: (s: number) => number, back: (s: number) => number, ribS: number[], fw: number): PartHole[] {
  const holes: PartHole[] = [];
  const cuts = [sMin, ...ribS.filter((r) => r > sMin + fw && r < sMax - fw), sMax];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = i === 0 ? cuts[i] : cuts[i] - fw / 2;
    const b = i === cuts.length - 2 ? cuts[i + 1] : cuts[i + 1] + fw / 2;
    const ss = Array.from({ length: 17 }, (_, k) => a + ((b - a) * k) / 16).filter((x) => back(x) - front(x) > 0.5);
    if (ss.length < 2) continue;
    const region: Vec2[] = [...ss.map((x): Vec2 => [front(x), x]), ...ss.slice().reverse().map((x): Vec2 => [back(x), x])];
    const inner = offsetPolygonRobust(cleanLoop(region), -fw);
    if (inner.length < 3) continue;
    const r = roundCorners(inner, 1.5);
    const pc = r.length >= 3 ? r : inner;
    const us = pc.map(([u]) => u);
    const vs = pc.map(([, v]) => v);
    if (polyAreaCentroid(pc).area > 40 && Math.max(...us) - Math.min(...us) > 6 && Math.max(...vs) - Math.min(...vs) > 6) holes.push(polyHole(pc, 'LATTICE'));
  }
  return holes;
}

/**
 * How the built-up tail is fixed to a single-fin fuselage (null otherwise):
 * - the one-piece stab slides sideways through a slot in each side wall (sets incidence and level);
 *   between the walls its trailing edge is cut back to clear the tail-post former, and any other
 *   former it crosses is split above/below it;
 * - the fin sits on the fuselage top and keys down through it with two tabs into slots in the stab,
 *   which holds the stab down and stands the fin square;
 * - the elevator halves are joined by a U-shaped music wire: the long leg lies in a groove along each
 *   half's leading edge, the bent ends go aft into a slot in each half.
 */
export function getTailMountPlan(cfg: PlaneConfig) {
  if (getBuildStyle(cfg) !== 'builtup' && cfg.planeType !== 'cessna172_foam') return null;
  const hg = getTailHinges(cfg);
  if (!hg.single) return null;
  const tf = getTailFrame(cfg);
  const tS = getMaterial(cfg.materials.tail).thicknessMm;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const xPost = hg.xElev;
  const xStabEnd = xPost - tF - 1;
  const zCut = getFuseDimsAtX(cfg, xPost).w / 2 + 1;
  // Fuselage top the fin sits on: the tail top sheet where there is one
  const topAt = (x: number) => {
    const xc = Math.min(x, xPost);
    const onSheet = getTailSheetTopY(cfg, xc);
    if (onSheet != null) return onSheet;
    const d = getFuseDimsAtX(cfg, xc);
    return d.zc + d.h / 2;
  };
  // Fin tabs: over the stab, between formers
  const a = Math.max(finStation(cfg, tf, 0).xLE, tf.hX) + 6;
  const b = xStabEnd - 6;
  const tabLen = Math.min(12, Math.max(6, (b - a) * 0.2));
  const formerXs = getFormerStationsX(cfg);
  const clear = (x: number) => x - tabLen / 2 >= a && x + tabLen / 2 <= b && formerXs.every((f) => Math.abs(f - x) > tF / 2 + tabLen / 2 + 1);
  const finTabs: number[] = [];
  if (b - a > tabLen)
    for (const f of [0.25, 0.75]) {
      const x0 = a + (b - a) * f;
      for (let k = 0; k < 200; k++) {
        const x = x0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2);
        if (clear(x) && finTabs.every((q) => Math.abs(q - x) > tabLen + 4)) {
          finTabs.push(x);
          break;
        }
      }
    }
  // Elevator joiner wire
  const d = cfg.hStabSpan > 600 ? 2 : 1.5;
  const front = xPost + hg.gap;
  const nh = hg.notchAt(front);
  const run = Math.min(60, Math.max(25, (tf.hHalf - nh) * 0.3));
  const st = stabStation(tf, Math.min(1, nh / Math.max(tf.hHalf, 1)));
  const leg = Math.max(6, Math.min(15, (st.xLE + st.chord - front) * 0.5));
  return {
    tS,
    tF,
    xPost,
    xStabEnd,
    zCut,
    topAt,
    /** Stab band through the side walls / formers: world Y centre and half thickness incl. clearance */
    stab: { y: tf.hY, half: (tS + SLOT_CLEARANCE_MM) / 2, x0: tf.hX, x1: xStabEnd },
    finTabs,
    tabLen,
    wire: { d, groove: d + 0.3, zRun: nh + run, front, leg },
  };
}

const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

/**
 * Hybrid (foam) Cessna 172 v2: the tail surfaces are flat 5 mm foam sheets, cut whole (no ribs, no
 * airfoil, no lattice openings) from the same outlines as the built-up tail.
 */
export function hasFoamTail(cfg: PlaneConfig): boolean {
  return getBuildStyle(cfg) === 'hybrid' && (cfg.planeType === 'cessna172_v2' || cfg.planeType === 'cessna172_foam') && cfg.hasTail;
}

/** Tail parts: the built-up lattice tail, or the solid foam-sheet tail (hasFoamTail). */
export function buildTailParts(cfg: PlaneConfig): StructuralPart[] {
  if (getBuildStyle(cfg) === 'builtup') return buildLatticeTail(cfg);
  if (!hasFoamTail(cfg)) return [];
  return buildLatticeTail(cfg).map((p) => ({
    ...p,
    holes: p.holes.filter((h) => h.layer === 'FIN_TAB_SLOT'),
  }));
}

export function buildLatticeTail(cfg: PlaneConfig): StructuralPart[] {
  const out: StructuralPart[] = [];
  const tf = getTailFrame(cfg);
  const material = cfg.materials.tail;
  const t = getMaterial(material).thicknessMm;
  const hg = getTailHinges(cfg);
  const hingeGap = hg.gap;
  const mp = getTailMountPlan(cfg);

  if (tf.hasStab && tf.tailType === 'v_tail') {
    const theta = tf.vTailAngleRad;
    const vHalf = tf.hHalf / Math.max(0.5, Math.cos(theta));
    const fw = Math.min(8, Math.max(5, tf.c0 * 0.06));
    const xh = hg.xElev - tf.hX;
    const us = spanStations(10, tf.stabRoundU, 10);
    const zs = us.map((u) => u * vHalf);
    const st = (z: number) => stabStation(tf, Math.min(1, Math.max(0, z / Math.max(vHalf, 1))));
    const le = (z: number) => st(z).xLE - tf.hX;
    const te = (z: number) => st(z).xLE + st(z).chord - tf.hX;
    const stabBack0 = (z: number) => Math.max(le(z) + 1, Math.min(te(z), xh));
    const ribZ: number[] = [];
    const n = Math.max(2, Math.round(vHalf / 55));
    for (let k = 0; k <= n; k++) ribZ.push((k / n) * vHalf * Math.max(0.45, tf.stabRoundU));
    const stabOutline = cleanLoop([...zs.map((z) => [le(z), z] as Vec2), ...zs.slice().reverse().map((z) => [stabBack0(z), z] as Vec2)]);
    const stabHoles = latticeOpenings(0, vHalf, le, stabBack0, ribZ, fw, (u, z) => [u, z]);
    const pos = new THREE.Vector3(tf.hX, tf.hY, 0);
    const sin = Math.sin(theta);
    const cos = Math.cos(theta);
    const vRight = frame(X, new THREE.Vector3(0, sin, cos), new THREE.Vector3(0, -cos, sin), pos);
    const vLeft = frame(X, new THREE.Vector3(0, sin, -cos), new THREE.Vector3(0, cos, sin), pos);
    out.push({
      id: 'tail_stab',
      label: 'Stabilo V-Tail',
      kind: 'tail_stab',
      material,
      thicknessMm: t,
      outline: stabOutline,
      holes: stabHoles,
      instances: [vRight, vLeft],
    });
    const front = () => xh + hingeGap;
    const efw = Math.max(4, fw * 0.8);
    const ze = zs.filter((z) => te(z) - (xh + hingeGap) > 6);
    if (ze.length > 2) {
      const elevOutline = cleanLoop([...ze.map((z) => [front(), z] as Vec2), ...ze.slice().reverse().map((z) => [te(z), z] as Vec2)]);
      out.push({
        id: 'tail_elevator',
        label: 'Ruddervator (V-Tail)',
        kind: 'tail_elevator',
        material,
        thicknessMm: t,
        outline: elevOutline,
        holes: latticeOpenings(ze[0], ze[ze.length - 1], front, te, ribZ, efw, (u, z) => [u, z]),
        instances: [vRight, vLeft],
      });
    }
  } else if (tf.hasStab) {
    // Local u = x − hX (aft), v = z (span). Straight hinge line.
    const fw = Math.min(8, Math.max(5, tf.c0 * 0.06));
    const xh = hg.xElev - tf.hX;
    const us = spanStations(10, tf.stabRoundU, 10);
    const zs = [...us.slice(1).reverse().map((u) => -u), ...us].map((u) => u * tf.hHalf);
    const st = (z: number) => stabStation(tf, Math.min(1, Math.abs(z) / Math.max(tf.hHalf, 1)));
    const le = (z: number) => st(z).xLE - tf.hX;
    const te = (z: number) => st(z).xLE + st(z).chord - tf.hX;
    const stabBack0 = (z: number) => Math.max(le(z) + 1, Math.min(te(z), xh));
    // Between the side walls the trailing edge stops short of the tail-post former
    const stabBack = (z: number) => (mp && Math.abs(z) < mp.zCut ? Math.min(stabBack0(z), mp.xStabEnd - tf.hX) : stabBack0(z));
    const ribZ: number[] = [];
    const n = Math.max(2, Math.round(tf.hHalf / 55));
    const zSpanMax = tf.hHalf * Math.max(0.45, tf.stabRoundU);
    if (cfg.lighteningMotif === 'va') {
      // Solid root band covering the fuselage/fin mount + ~30% shoulder outboard, then standard lattice
      const zRoot = Math.min(zSpanMax * 0.35, Math.max((mp?.zCut ?? 0) + 12, tf.hHalf * 0.18));
      ribZ.push(0);
      for (const sgn of [-1, 1] as const) {
        ribZ.push(sgn * zRoot);
        for (let k = 1; k <= n - 1; k++) {
          ribZ.push(sgn * (zRoot + ((zSpanMax - zRoot) * k) / Math.max(1, n - 1)));
        }
      }
      ribZ.sort((a, b) => a - b);
    } else {
      for (let k = -n; k <= n; k++) ribZ.push((k / n) * zSpanMax);
    }
    let stabOutline = cleanLoop([...zs.map((z) => [le(z), z] as Vec2), ...zs.slice().reverse().map((z) => [stabBack0(z), z] as Vec2)]);
    let stabHoles = latticeOpenings(-tf.hHalf, tf.hHalf, le, stabBack, ribZ, fw, (u, z) => [u, z]);
    if (cfg.lighteningMotif === 'va' && stabHoles.length > 0) {
      // Keep the short innermost root bays solid (around the fuselage/fin mount), standard lattice outboard
      const rightBays = stabHoles
        .map((h, idx) => ({ idx, cy: h.cy }))
        .filter((b) => b.cy > 0)
        .sort((a, b) => a.cy - b.cy);
      const leftBays = stabHoles
        .map((h, idx) => ({ idx, cy: h.cy }))
        .filter((b) => b.cy < 0)
        .sort((a, b) => b.cy - a.cy);
      const dropRoot = new Set<number>();
      if (rightBays.length > 1) dropRoot.add(rightBays[0].idx);
      if (leftBays.length > 1) dropRoot.add(leftBays[0].idx);
      stabHoles = stabHoles.filter((_, idx) => !dropRoot.has(idx));
    }
    if (mp) {
      const cut = subtractPolygon(stabOutline, rect(mp.xStabEnd - tf.hX, xh + 50, -mp.zCut, mp.zCut));
      if (cut.outline.length >= 3) stabOutline = cut.outline;
      for (const x of mp.finTabs)
        stabHoles.push({ shape: 'square', cx: x - tf.hX, cy: 0, w: mp.tabLen + SLOT_CLEARANCE_MM, h: t + SLOT_CLEARANCE_MM, layer: 'FIN_TAB_SLOT' });
    }
    const stabFrame = frame(X, Z, NEG(Y), new THREE.Vector3(tf.hX, tf.hY, 0));
    out.push({
      id: 'tail_stab',
      label: 'Stabilo (H-Stab)',
      kind: 'tail_stab',
      material,
      thicknessMm: t,
      outline: stabOutline,
      holes: stabHoles,
      instances: [stabFrame],
    });
    // Elevator: from the hinge (plus gap) to the TE, where it is deep enough to exist
    const front = () => xh + hingeGap;
    const efw = Math.max(4, fw * 0.8);
    const ze = zs.filter((z) => te(z) - (xh + hingeGap) > 6);
    const nh = hg.notchHalf;
    if ((mp || hasFoamTail(cfg)) && nh > 0) {
      // Two halves (one outline, mirrored copy) either side of the rudder gap, joined by the U-wire:
      // groove along the leading edge for its long leg, slot aft for its bent end. The inner edge is
      // slanted along the rudder's sweep (narrow gap at the hinge, wider at the trailing edge).
      const zR = [0, ...ze.filter((z) => z > 0.5)];
      if (zR.length > 2) {
        let outline = cleanLoop([...zR.map((z) => [front(), z] as Vec2), ...zR.slice().reverse().map((z) => [te(z), z] as Vec2)]);
        // Foam halves (no mount plan) have no U-wire groove/slot
        const w = mp?.wire;
        const uF = front();
        const uFar = uF + tf.c0 + 50;
        const zAt = (u: number) => hg.notchAt(u + tf.hX);
        const nhF = zAt(uF);
        for (const c of [
          [[uF - 5, -1], [uF - 5, zAt(uF) - 0.01], [uFar, zAt(uFar)], [uFar, -1]] as Vec2[],
          ...(w ? [rect(uF - 1, uF + w.groove, nhF - 1, w.zRun), rect(uF - 1, uF + w.leg, w.zRun - w.groove, w.zRun)] : []),
        ]) {
          const r = subtractPolygon(outline, c);
          if (r.outline.length >= 3) outline = r.outline;
        }
        const pos = new THREE.Vector3(tf.hX, tf.hY, 0);
        // 2-tab control horn slots matching hp_control_horn (plywood 3mm: front tab 6.4mm, rear tab 6.8mm,
        // 10.75 mm center-to-center). Prefer the solid inner root zone between the rudder notch and U-wire leg.
        const hornU0 = front() + (w?.groove ?? 0) + 2.5;
        const makeHornSlots = (u0: number, v: number): PartHole[] => [
          { shape: 'square', cx: u0 + 3.2, cy: v, w: 6.4 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
          { shape: 'square', cx: u0 + 13.95, cy: v, w: 6.8 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
        ];
        const hornZMin = Math.max(w?.zRun ?? 0, nh);
        const zInnerMid = w && w.zRun > nh + 14 ? (nh + w.zRun) / 2 : nh + 10;
        // Hug the inner root edge (rudder notch) as closely as fits so the pushrod stays tucked near the body
        const zCandidates = [
          nh + 5,
          nh + 6.5,
          nh + 8,
          zInnerMid,
          hornZMin + 5,
        ];
        let hornSlots: PartHole[] = [];
        let hornZUsed: number | null = null;
        for (const zc of zCandidates) {
          if (w && Math.abs(zc - w.zRun) < 5) continue;
          const cand = makeHornSlots(hornU0, zc);
          if (cand.every((s) => holeInside(s, outline))) {
            hornSlots = cand;
            hornZUsed = zc;
            break;
          }
        }
        const latticeStartZ = hornZUsed !== null && hornZUsed > hornZMin ? hornZUsed + 6 : hornZMin;
        const elevHoles = latticeOpenings(latticeStartZ, zR[zR.length - 1], front, te, ribZ, efw, (u, z) => [u, z]);
        if (hornSlots.length > 0) elevHoles.push(...hornSlots);
        out.push({
          id: 'tail_elevator',
          label: 'Elevator',
          kind: 'tail_elevator',
          material,
          thicknessMm: t,
          outline,
          holes: elevHoles,
          instances: [stabFrame, frame(X, NEG(Z), Y, pos)],
        });
      }
    } else if (ze.length > 2) {
      const elevOutline: Vec2[] = cleanLoop([...ze.map((z) => [front(), z] as Vec2), ...ze.slice().reverse().map((z) => [te(z), z] as Vec2)]);
      const hornZ = 7;
      const hornU0 = front() + 2.5;
      const hornSlots: PartHole[] = [
        { shape: 'square', cx: hornU0 + 3.2, cy: hornZ, w: 6.4 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
        { shape: 'square', cx: hornU0 + 13.95, cy: hornZ, w: 6.8 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
      ];
      const hasHornSlot = hornSlots.every((s) => holeInside(s, elevOutline));
      let elevHoles = latticeOpenings(ze[0], ze[ze.length - 1], front, te, ribZ, efw, (u, z) => [u, z]);
      if (hasHornSlot) {
        elevHoles = elevHoles.filter((h) => Math.abs(h.cy - hornZ) > h.h / 2 + (3 + SLOT_CLEARANCE_MM) / 2 + 4);
        elevHoles.push(...hornSlots);
      }
      out.push({
        id: 'tail_elevator',
        label: 'Elevator',
        kind: 'tail_elevator',
        material,
        thicknessMm: t,
        outline: elevOutline,
        holes: elevHoles,
        instances: [stabFrame],
      });
    }
  }

  if (tf.hasFin && !cfg.hasTail) {
    // Tailless flying wing centre fin: sleek winglet-style swept trapezoid, raked lightening bars,
    // and optional straight-axis rudder hinge that stays strictly behind the rounded top-LE curve.
    const tfp = taillessFinProfile(cfg);
    const podLen = getFuselagePodLength(cfg);
    const podFin = getPodFinPlan(cfg);
    const podTopV = (u: number) => {
      if (podFin) return podFin.topAt(u + tf.L) - tf.hZ;
      const d = getFuseDimsAtX(cfg, Math.min(podLen, Math.max(0, u + tf.L)));
      return d.zc + d.h / 2 - tf.hZ;
    };
    const belowPod = (u0: number, u1: number): Vec2[] => {
      const k = 28;
      const line = Array.from({ length: k + 1 }, (_, j): Vec2 => {
        const u = u0 + ((u1 - u0) * j) / k;
        return [u, podTopV(u)];
      });
      return [...line, [u1, -1e3], [u0, -1e3]];
    };

    const fw = Math.min(8, Math.max(5.5, tfp.c0 * 0.05));
    let finBody = cleanLoop(tfp.outline as Vec2[]);
    if (tfp.hasRudder) {
      const aftCut = subtractPolygon(finBody, [
        [tfp.rudHingeU(-80), -80],
        [1e4, -80],
        [1e4, tfp.H + 80],
        [tfp.rudHingeU(tfp.H + 80), tfp.H + 80],
      ]);
      if (aftCut.outline.length >= 3) finBody = aftCut.outline;
    }
    {
      const us = finBody.map(([u]) => u);
      const r = subtractPolygon(finBody, belowPod(Math.min(...us) - 8, Math.max(...us) + 8));
      if (r.outline.length >= 3) finBody = r.outline;
    }

    const vFloor = Math.max(0, podTopV(-tfp.c0 * 0.5), podTopV(tfp.hasRudder ? tfp.uH0 : 0));
    const buildFramedHoles = (body: Vec2[], frameW: number, rakedMidBar: boolean, minFloor: number): PartHole[] => {
      let pieces: Vec2[][] = [offsetPolygonRobust(body, -frameW)].filter((p) => p.length >= 3);
      if (rakedMidBar && tfp.c0 > 80) {
        const p0: Vec2 = [(tfp.uLE(0) + tfp.uTE(0)) / 2, -40];
        const p1: Vec2 = [(tfp.uLE(tfp.H) + tfp.uTE(tfp.H)) / 2, tfp.H + 40];
        const dx = p1[0] - p0[0];
        const dy = p1[1] - p0[1];
        const len = Math.hypot(dx, dy) || 1;
        const ox = (-dy / len) * (frameW / 2);
        const oy = (dx / len) * (frameW / 2);
        const bar: Vec2[] = [[p0[0] + ox, p0[1] + oy], [p1[0] + ox, p1[1] + oy], [p1[0] - ox, p1[1] - oy], [p0[0] - ox, p0[1] - oy]];
        pieces = pieces.flatMap((pc) => subtractPolygonAll(pc, bar));
      }
      if (tfp.H - minFloor > 65) {
        const ym = (minFloor + tfp.H - frameW) / 2;
        const hw = frameW / 2;
        pieces = pieces.flatMap((pc) => subtractPolygonAll(pc, [[-1e4, ym - hw], [1e4, ym - hw], [1e4, ym + hw], [-1e4, ym + hw]]));
      }
      const holes: PartHole[] = [];
      for (const pc of pieces) {
        const rr = roundCorners(pc, 2.2);
        const loop = rr.length >= 3 ? rr : pc;
        const us = loop.map(([u]) => u);
        const vs = loop.map(([, v]) => v);
        if (polyAreaCentroid(loop).area > 50 && Math.max(...us) - Math.min(...us) > 6 && Math.max(...vs) - Math.min(...vs) > 6) {
          holes.push(polyHole(loop, 'LATTICE'));
        }
      }
      return holes;
    };

    const finHoles = buildFramedHoles(finBody, fw, !tfp.hasRudder, vFloor);
    const finOutline =
      podFin && podFin.tabs.length
        ? unionPolygons(
            finBody,
            podFin.tabs.map((x) =>
              rect(x - tf.L - podFin.tabLen / 2, x - tf.L + podFin.tabLen / 2, podTopV(x - tf.L) - podFin.tabDepth, podTopV(x - tf.L) + 1.5)
            )
          )
        : finBody;

    let rudOutline: Vec2[] = [];
    let rudHoles: PartHole[] = [];
    if (tfp.hasRudder) {
      let rudBody = cleanLoop(tfp.outline as Vec2[]);
      const foreCut = subtractPolygon(rudBody, [
        [-1e4, -80],
        [tfp.rudHingeU(-80) + hingeGap, -80],
        [tfp.rudHingeU(tfp.H + 80) + hingeGap, tfp.H + 80],
        [-1e4, tfp.H + 80],
      ]);
      if (foreCut.outline.length >= 3) rudBody = foreCut.outline;
      const rudFloor = Math.max(0, podTopV(tfp.uH0), podTopV(0)) + 2;
      const botCut = subtractPolygon(rudBody, rect(-1e4, 1e4, -1e4, rudFloor));
      if (botCut.outline.length >= 3) {
        rudOutline = botCut.outline;
        rudHoles = buildFramedHoles(rudOutline, Math.max(4.5, fw * 0.8), false, rudFloor);
      }
    }

    tf.finZ.forEach((zOff, fi) => {
      const fFrame = frame(X, Y, Z, new THREE.Vector3(tf.L, tf.hZ, zOff));
      const suffix = tf.finZ.length > 1 ? (fi === 0 ? ' L' : ' R') : '';
      out.push({
        id: `tail_fin_${fi}`,
        label: `Sirip Tengah (Fin)${suffix}`,
        kind: 'tail_fin',
        material,
        thicknessMm: t,
        outline: finOutline,
        holes: finHoles,
        instances: [fFrame],
      });
      if (rudOutline.length >= 3) {
        out.push({
          id: `tail_rudder_${fi}`,
          label: `Rudder${suffix}`,
          kind: 'tail_rudder',
          material,
          thicknessMm: t,
          outline: rudOutline,
          holes: rudHoles,
          instances: [fFrame],
        });
      }
    });
  } else if (tf.hasFin) {
    // Local u = x − L (≤ 0), v = y − hZ (up).
    const fw = Math.min(8, Math.max(5, cfg.vStabRoot * 0.05));
    const H = cfg.vStabHeight;
    const xr = hg.xRud - tf.L;
    // Sweep: hinge line and TE lean back by sw(y) (0 on an upright fin)
    const sw = (y: number) => finSweepShift(cfg, tf, y);
    const hingeU = (y: number) => xr + sw(y);
    // Swept fin: denser samples along the dorsal fillet, so its curve meets the straight LE without a corner
    const evenLattice = getFinSweepTan(cfg) > 0 || isV2BoxKit(cfg) || !cfg.hasTail;
    const dorsalTs = evenLattice ? Array.from({ length: 12 }, (_, k) => (k * FIN_DORSAL_T) / 12) : [0, 0.05, 0.1, 0.15, 0.2, 0.25];
    const ts = [...dorsalTs, ...spanStations(10, tf.finRoundT, 10).filter((x) => x >= FIN_DORSAL_T)];
    const le = (y: number) => finStation(cfg, tf, Math.min(1, Math.max(0, y / H))).xLE - tf.L;
    const finBack = (y: number) => Math.max(le(y) + 1, hingeU(y));
    let ys = ts.map((x) => x * H).filter((y) => le(y) < hingeU(y) - 2);
    // Swept fin (Cessna 172 v2): the rounded LE runs on to where it meets the hinge line, so the fin's top
    // flows into the rudder's (no flat step at the hinge)
    const swept = getFinSweepTan(cfg) > 0;
    // Same on a tailless wing's centre fin: its top meets the rudder's with no step
    if (swept || !cfg.hasTail) {
      let lo = ys[ys.length - 1];
      let hi = H;
      if (le(hi) >= hingeU(hi)) {
        for (let k = 0; k < 40; k++) {
          const m = (lo + hi) / 2;
          if (le(m) < hingeU(m)) lo = m;
          else hi = m;
        }
        const extra = Array.from({ length: 4 }, (_, k) => ys[ys.length - 1] + ((lo - ys[ys.length - 1]) * (k + 1)) / 4);
        ys = [...ys, ...extra];
      }
    }
    const yTopFin = ys[ys.length - 1];
    let finOutline = cleanLoop([...ys.map((y) => [Math.min(le(y), hingeU(y)), y] as Vec2), [hingeU(yTopFin), yTopFin], [hingeU(0), 0]]);
    let finFloor = 0;
    if (mp) {
      // The fin sits on the fuselage top (its root follows the top line), keyed by tabs into the stab
      const rootV = (u: number) => mp.topAt(u + tf.L) - tf.hZ;
      const u0 = le(0) - 5;
      const u1 = xr + 5;
      const k = 24;
      const line = Array.from({ length: k + 1 }, (_, j): Vec2 => {
        const u = u0 + ((u1 - u0) * j) / k;
        return [u, rootV(u)];
      });
      finFloor = Math.max(...line.filter(([u]) => u >= le(0) && u <= xr).map(([, v]) => v), 0);
      const r = subtractPolygon(finOutline, [...line, [u1, -1e3], [u0, -1e3]]);
      if (r.outline.length >= 3) finOutline = r.outline;
      const vBot = tf.hY - tf.hZ - mp.tS / 2;
      finOutline = unionPolygons(
        finOutline,
        mp.finTabs.map((x) => rect(x - tf.L - mp.tabLen / 2, x - tf.L + mp.tabLen / 2, vBot, rootV(x - tf.L) + 1))
      );
    }
    const podFin = mp ? null : getPodFinPlan(cfg);
    // Flying wing pod: the root follows the top sheet's outer face, keyed by tabs through the sheet
    const podRootV = podFin ? (u: number) => podFin.topAt(u + tf.L) - tf.hZ : null;
    const below = (f: (u: number) => number, u0: number, u1: number, lift: number): Vec2[] => {
      const k = 24;
      const line = Array.from({ length: k + 1 }, (_, j): Vec2 => {
        const u = u0 + ((u1 - u0) * j) / k;
        return [u, f(u) + lift];
      });
      return [...line, [u1, -1e3], [u0, -1e3]];
    };
    if (podFin && podRootV) {
      const u0 = Math.min(...finOutline.map(([u]) => u)) - 5;
      const u1 = xr + 5;
      const r = subtractPolygon(finOutline, below(podRootV, u0, u1, 0));
      if (r.outline.length >= 3) finOutline = r.outline;
      finFloor = Math.max(0, ...Array.from({ length: 13 }, (_, j) => podRootV(le(0) + ((xr - le(0)) * j) / 12)));
      finOutline = unionPolygons(
        finOutline,
        podFin.tabs.map((x) => rect(x - tf.L - podFin.tabLen / 2, x - tf.L + podFin.tabLen / 2, podRootV(x - tf.L) - podFin.tabDepth, podRootV(x - tf.L) + 1))
      );
    }
    const ribY: number[] = [];
    const n = Math.max(1, Math.round(H / 45));
    for (let k = 1; k <= n; k++) ribY.push(finFloor + (k / (n + 1)) * (yTopFin - finFloor));
    // Below the stab a swept hinge line runs forward of the tail post: there the rudder's front edge
    // stays behind the post (it is aft of the axis, so it swings clear)
    const rudFront = (y: number) => Math.max(Math.max(hingeU(y), xr) + hingeGap, le(y));
    // Single-fin tail: down to the bottom of the tail post, notched where the elevator wire crosses
    const rudAngleTan = cfg.rudderAngleDeg ? Math.tan((cfg.rudderAngleDeg * Math.PI) / 180) : 0;
    const rudTopFrac = Math.min(1, Math.max(0, (cfg.rudderTopRoundPct ?? cfg.rudderTeRoundPct ?? 0) / 100));
    const rudBotFrac = Math.min(1, Math.max(0, (cfg.rudderBotRoundPct ?? cfg.rudderTeRoundPct ?? 0) / 100));
    const rudRounded = rudTopFrac > 0 || rudBotFrac > 0;
    const rudTopCap = tf.tailType === 't_tail' ? Math.max(hg.rudBottom + 8, H - 8) : H;
    const rudSpan = Math.max(1, rudTopCap - hg.rudBottom);
    const rudBack = (y: number) => {
      const base = sw(y) + rudAngleTan * (y - hg.rudBottom);
      if (!rudRounded) return base;
      const t = Math.min(1, Math.max(0, (y - hg.rudBottom) / rudSpan));
      let f = 1;
      if (rudTopFrac > 0) {
        const rTop = 0.5 * rudTopFrac;
        if (t > 1 - rTop) {
          const s = Math.min(1, (t - (1 - rTop)) / Math.max(1e-4, rTop));
          f = Math.min(f, Math.max(0.02, Math.sqrt(Math.max(0, 1 - s * s))));
        }
      }
      if (rudBotFrac > 0) {
        const rBot = 0.5 * rudBotFrac;
        if (t < rBot) {
          const s = Math.min(1, (rBot - t) / Math.max(1e-4, rBot));
          f = Math.min(f, Math.max(0.02, Math.sqrt(Math.max(0, 1 - s * s))));
        }
      }
      const front = rudFront(y);
      return front + Math.max(0, base - front) * f;
    };
    const roundSamples: number[] = [];
    if (rudBotFrac > 0) {
      const rBot = 0.5 * rudBotFrac;
      for (let k = 0; k <= 10; k++) {
        const t = rBot * (1 - Math.cos((Math.PI / 2) * (k / 10)));
        roundSamples.push(hg.rudBottom + t * rudSpan);
      }
    }
    if (rudTopFrac > 0) {
      const rTop = 0.5 * rudTopFrac;
      for (let k = 0; k <= 10; k++) {
        const t = 1 - rTop + rTop * Math.sin((Math.PI / 2) * (k / 10));
        roundSamples.push(hg.rudBottom + t * rudSpan);
      }
    }
    const minChord = rudRounded ? 0.5 : 4;
    const yr = [
      ...new Set([
        hg.rudBottom,
        hg.rudBottom / 2,
        ...ts.map((x) => x * H),
        ...roundSamples,
        ...(tf.tailType === 't_tail' ? [rudTopCap] : []),
        ...(swept || !cfg.hasTail ? ys.slice(-5) : []),
      ]),
    ]
      .filter((y) => y >= hg.rudBottom - 0.01 && y <= rudTopCap + 0.01 && rudBack(y) - rudFront(y) > minChord)
      .sort((a, b) => a - b);
    let rudOutline = cleanLoop([...yr.map((y) => [rudFront(y), y] as Vec2), ...yr.slice().reverse().map((y) => [rudBack(y), y] as Vec2)]);
    let rudFloor = yr[0];
    if (mp) {
      const vw = tf.hY - tf.hZ;
      const hh = mp.wire.d / 2 + 2.5;
      const r = subtractPolygon(rudOutline, rect(xr - 1, xr + hingeGap + mp.wire.d + 3, vw - hh, vw + hh));
      if (r.outline.length >= 3) rudOutline = r.outline;
      rudFloor = Math.max(rudFloor, vw + hh);
    }
    if (podRootV) {
      // The rudder swings clear of the top sheet
      const us = rudOutline.map(([u]) => u);
      const r = subtractPolygon(rudOutline, below(podRootV, Math.min(...us) - 5, Math.max(...us) + 5, 1.5));
      if (r.outline.length >= 3) rudOutline = r.outline;
      rudFloor = Math.max(rudFloor, ...us.map((u) => podRootV(u) + 1.5));
    }
    tf.finZ.forEach((zOff, fi) => {
      const fFrame = frame(X, Y, Z, new THREE.Vector3(tf.L, tf.hZ, zOff));
      const suffix = tf.finZ.length > 1 ? (fi === 0 ? ' L' : ' R') : '';
      let finHoles = evenLattice
        ? latticeOpeningsEven(finFloor, yTopFin, le, finBack, ribY, fw)
        : latticeOpenings(finFloor, yTopFin, le, finBack, ribY, fw, (u, y) => [u, y]);
      if (cfg.lighteningMotif === 'va' && finHoles.length > 0) {
        // Replace the 2nd bay from bottom (index 1, fallback 0 if only 1 bay) with the VA motif
        finHoles = applyVaToTailBays(finHoles, [Math.min(1, finHoles.length - 1)]);
      }
      out.push({
        id: `tail_fin_${fi}`,
        label: `Sirip (Fin)${suffix}`,
        kind: 'tail_fin',
        material,
        thicknessMm: t,
        outline: finOutline,
        holes: finHoles,
        instances: [fFrame],
      });
      if (yr.length > 2) {
        // 2-tab control horn slots (matching 3mm ply hp_control_horn): prefer below the elevator line
        // (between rudder bottom and U-wire notch) for a straight hidden pushrod; fallback above if no lower tab.
        const vw = tf.hY - tf.hZ;
        const hh = mp ? mp.wire.d / 2 + 2.5 : 0;
        const rudBelowMid = mp && vw - hh - yr[0] >= 10 ? (yr[0] + (vw - hh)) / 2 : null;
        const rudHornCandidates = [
          ...(rudBelowMid !== null ? [rudBelowMid, yr[0] + 7, vw - hh - 6] : []),
          rudFloor + 8,
        ];
        let rudHornSlots: PartHole[] = [];
        let rudHornYUsed: number | null = null;
        for (const yc of rudHornCandidates) {
          const u0 = rudFront(yc) + 2.5;
          const cand: PartHole[] = [
            { shape: 'square', cx: u0 + 3.2, cy: yc, w: 6.4 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
            { shape: 'square', cx: u0 + 13.95, cy: yc, w: 6.8 + SLOT_CLEARANCE_MM, h: 3 + SLOT_CLEARANCE_MM, layer: 'HORN_SLOT' },
          ];
          if (cand.every((s) => holeInside(s, rudOutline))) {
            rudHornSlots = cand;
            rudHornYUsed = yc;
            break;
          }
        }
        const rudLatticeStart = rudHornYUsed !== null && rudHornYUsed >= rudFloor ? rudHornYUsed + 6 : rudFloor;
        const rudHoles = evenLattice
          ? latticeOpeningsEven(rudLatticeStart, yr[yr.length - 1], rudFront, rudBack, ribY, Math.max(4, fw * 0.8))
          : latticeOpenings(rudLatticeStart, yr[yr.length - 1], rudFront, rudBack, ribY, Math.max(4, fw * 0.8), (u, y) => [u, y]);
        if (rudHornSlots.length > 0) rudHoles.push(...rudHornSlots);
        out.push({
          id: `tail_rudder_${fi}`,
          label: `Rudder${suffix}`,
          kind: 'tail_rudder',
          material,
          thicknessMm: t,
          outline: rudOutline,
          holes: rudHoles,
          instances: [fFrame],
        });
      }
    });
  }
  return out;
}
