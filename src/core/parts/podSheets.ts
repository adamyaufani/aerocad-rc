import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getWingJoinTube } from '../geometry/joinTube';
import { finStation, getTailFrame, getTailHinges } from '../geometry/tailPlanform';
import { SLOT_CLEARANCE_MM } from './types';
import { getFuseSideThickness } from './fuseSides';
import { roundCorners } from './clipper';
import { NEG, X, Y, Z, frame } from './frames';
import { polyHole } from './polygon';
import { resolvePartSpec } from './overrides';
import type { PartHole, StructuralPart, Vec2 } from './types';

/** Pod sheet thickness: 2 mm balsa, as the box tail sheets. */
const SHEET_T_MM = 2;
/** Chamfered section: the flat top / bottom spans this fraction of the width (getFormerPoly2D). */
const FLAT_FRAC = 1 - 0.28;
/** Oval section: the sheet wraps the top / bottom out to this angle from the centre line. */
const OVAL_WRAP_RAD = (50 * Math.PI) / 180;
/** Hatch magnets: disc diameter, and the ply keeper block glued under each one. */
const MAGNET_DIA_MM = 6;
const KEEPER_MM = 12;
/** Lightening holes: a few modest slots, clear of the formers, the sheet's glued edges and the keel. */
const HOLE_MARGIN_MM = 8;
const HOLE_MAX_LEN_MM = 60;
const HOLE_MIN_MM = 12;
const HOLE_MAX_W_MM = 24;

/** Arc length along an ellipse (half axes a across, b up) from its top out to angle phi. */
function ellipseArc(a: number, b: number, phi: number): number {
  const n = 24;
  let s = 0;
  for (let k = 0; k < n; k++) {
    const p = ((k + 0.5) / n) * phi;
    s += Math.hypot(a * Math.cos(p), b * Math.sin(p)) * (phi / n);
  }
  return s;
}

/** Angle on the ellipse whose arc length from the top is s (signed). */
function ellipseAngleAt(a: number, b: number, s: number): number {
  const sg = Math.sign(s) || 1;
  let lo = 0;
  let hi = Math.PI / 2;
  for (let k = 0; k < 30; k++) {
    const m = (lo + hi) / 2;
    if (ellipseArc(a, b, m) < Math.abs(s)) lo = m;
    else hi = m;
  }
  return sg * (lo + hi) / 2;
}

/** Former behind the battery where the pod's battery hatch ends (null: no hatch, the top is one sheet). */
function getPodHatchEnd(cfg: PlaneConfig): number | null {
  const tube = getWingJoinTube(cfg);
  const podLen = getFuselagePodLength(cfg);
  const formers = getFormerStationsX(cfg).sort((a, b) => a - b);
  const bat = computeBatteryMetrics(cfg.battery);
  const batEnd = cfg.battery.posX + bat.lengthMm / 2 + 4;
  // (box pods: the wing runs through the side walls below the top, so the hatch may reach over it)
  const wingFront = tube ? tube.plateXs[0] : podLen;
  return formers.find((f) => f >= batEnd && f > 40 && f < wingFront - 5 && f < podLen - 40) ?? null;
}

/**
 * Centre fin on a built-up flying wing pod: it stands on the pod's top sheet (root along the sheet's
 * outer face), keyed by two tabs through slots in the sheet, between formers and behind the battery
 * hatch. On a keeled pod the tabs land on the top keel's edge; on a box pod they reach a little into the bay.
 */
export function getPodFinPlan(cfg: PlaneConfig) {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.hasTail !== false) return null;
  const tf = getTailFrame(cfg);
  if (!tf.hasFin) return null;
  const podLen = getFuselagePodLength(cfg);
  const formers = getFormerStationsX(cfg).sort((a, b) => a - b);
  if (formers.length < 3 || podLen < 80) return null;
  const sheetT = resolvePartSpec(cfg, 'pod_top', cfg.materials.fuselage, SHEET_T_MM).thicknessMm;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const finT = getMaterial(cfg.materials.tail).thicknessMm;
  // Outer face of the top sheet (the sheet lies on the formers' top line)
  const topAt = (x: number) => {
    const d = getFuseDimsAtX(cfg, Math.min(podLen, Math.max(0, x)));
    return d.zc + d.h / 2 + sheetT;
  };
  const hatchEnd = getPodHatchEnd(cfg) ?? 0;
  const hg = getTailHinges(cfg);
  const finBackX = hg.hasRudder ? hg.xRud : tf.L;
  const a = Math.max(finStation(cfg, tf, 0).xLE, hatchEnd + tF / 2) + 6;
  const b = Math.min(finBackX, podLen) - 6;
  const tabLen = Math.min(14, Math.max(6, (b - a) * 0.2));
  const clear = (x: number) => x - tabLen / 2 >= a && x + tabLen / 2 <= b && formers.every((f) => Math.abs(f - x) > tF / 2 + tabLen / 2 + 1);
  const tabs: number[] = [];
  if (b - a > tabLen)
    for (const f of [0.25, 0.75]) {
      const x0 = a + (b - a) * f;
      for (let k = 0; k < 200; k++) {
        const x = x0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2);
        if (clear(x) && tabs.every((q) => Math.abs(q - x) > tabLen + 4)) {
          tabs.push(x);
          break;
        }
      }
    }
  return { topAt, tabs, tabLen, tabDepth: sheetT + (cfg.fuseShape === 'box' ? 4 : 0), finT };
}

/**
 * Flying wing pod (built-up): solid balsa sheets over the top and bottom of the formers, bent along the
 * pod's top / bottom line, nose to tail. Across the pod they cover the flat top of a chamfered pod, the
 * full width of a box pod (over the side walls' edges), or wrap ±50° round the top of an oval pod. The
 * top sheet ahead of the former behind the battery is a removable battery hatch held by four disc
 * magnets over ply keeper blocks near its ends (box: against the side walls; else at the flat's corners
 * where there is room, or beside the top keel); the rest is glued on.
 */
export function buildPodSheets(cfg: PlaneConfig): StructuralPart[] {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.hasTail !== false) return [];
  const shape = cfg.fuseShape;
  const tube = getWingJoinTube(cfg);
  const podLen = getFuselagePodLength(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const sideT = getFuseSideThickness(cfg) ?? 0;
  const formers = getFormerStationsX(cfg).sort((a, b) => a - b);
  if (formers.length < 3 || podLen < 80) return [];
  const dimsAt = (x: number) => getFuseDimsAtX(cfg, x);
  // Sheet half width across the pod (developed) at x
  const sheetHalf = (x: number) => {
    const d = dimsAt(x);
    if (shape === 'box') return d.w / 2;
    if (shape === 'chamfered') return (d.w / 2) * FLAT_FRAC;
    return ellipseArc(d.w / 2, d.h / 2, OVAL_WRAP_RAD);
  };
  // Room inside the pod under the sheet's edge (keeper blocks must stay inside the walls / flats)
  const innerHalf = (x: number) => {
    const d = dimsAt(x);
    if (shape === 'box') return d.w / 2 - sideT;
    if (shape === 'chamfered') return (d.w / 2) * FLAT_FRAC;
    return (d.w / 2) * Math.sin(OVAL_WRAP_RAD * 0.7); // the flatter part of the oval's top
  };
  const hasTopKeel = shape !== 'box';

  // Hatch: from the nose to the first former behind the battery, ahead of the wing's joiner
  const hatchEnd = getPodHatchEnd(cfg);
  const fin = getPodFinPlan(cfg);
  const segs: { which: 'top' | 'bot'; id: string; label: string; x0: number; x1: number }[] = [
    { which: 'bot', id: 'pod_bottom', label: 'Pod Bottom Sheet', x0: 0, x1: podLen },
  ];
  if (hatchEnd != null) {
    segs.push({ which: 'top', id: 'pod_hatch', label: 'Pod Battery Hatch (4 magnet Ø6)', x0: 0, x1: hatchEnd });
    segs.push({ which: 'top', id: 'pod_top', label: 'Pod Top Sheet', x0: hatchEnd, x1: podLen });
  } else segs.push({ which: 'top', id: 'pod_top', label: 'Pod Top Sheet', x0: 0, x1: podLen });

  // Keeper blocks under the hatch, one pair near each end: from the end former inward, the first spot
  // where a block fits out at the sheet's edge (box: glued against the side wall; chamfered: under the
  // flat's corner, against the former), else on a keeled pod beside the top keel
  const kT = getMaterial(cfg.materials.batteryTray).thicknessMm;
  const keepers: { xc: number; v: number }[] = [];
  if (hatchEnd != null) {
    const kr = KEEPER_MM / 2;
    const minV = (hasTopKeel ? tF / 2 + 2 : 4) + kr;
    const vk = tF / 2 + 0.3 + kr;
    const place = (xc: number): number | null => {
      const room = Math.min(innerHalf(xc - kr), innerHalf(xc + kr)) - (shape === 'box' ? 0.3 : 1.5);
      if (room - kr >= minV) return room - kr;
      if (hasTopKeel && room >= vk + kr) return vk;
      return null;
    };
    const x0 = Math.max(formers[0], 0) + tF / 2 + kr + 0.3;
    const x1 = hatchEnd - tF / 2 - kr - 0.3;
    const reach = (x1 - x0) * 0.5;
    for (const [from, dir] of [
      [x0, 1],
      [x1, -1],
    ] as const)
      for (let d = 0; d <= reach; d += 2) {
        const xc = from + dir * d;
        const v = place(xc);
        if (v !== null) {
          keepers.push({ xc, v });
          break;
        }
      }
  }

  const out: StructuralPart[] = [];
  for (const { which, id, label, x0, x1 } of segs) {
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, cfg.materials.fuselage, SHEET_T_MM);
    const sgn = which === 'top' ? 1 : -1;
    const yAt = (x: number) => {
      const d = dimsAt(x);
      return d.zc + (sgn * d.h) / 2;
    };
    const n = Math.max(8, Math.ceil((x1 - x0) / 4));
    const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
    const ys = xs.map(yAt);
    // Developed length along the side-view line
    const us = [0];
    for (let i = 1; i <= n; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(n, Math.max(1, from.findIndex((f) => f >= q)));
      const s = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + s * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const half = xs.map(sheetHalf);
    const outline: Vec2[] = [...us.map((u, i): Vec2 => [u, -half[i]]), ...us.map((u, i): Vec2 => [u, half[i]]).reverse()];
    const md = MAGNET_DIA_MM + 0.2;
    // Magnet over each keeper: across the sheet at the developed distance of the keeper's centre
    const across = (x: number, z: number) => {
      if (shape !== 'oval') return z;
      const d = dimsAt(x);
      return ellipseArc(d.w / 2, d.h / 2, Math.asin(Math.min(1, z / (d.w / 2))));
    };
    const holes: PartHole[] =
      id === 'pod_hatch'
        ? keepers.flatMap((k) => [-1, 1].map((s): PartHole => ({ shape: 'round', cx: uAt(k.xc), cy: s * across(k.xc, k.v), w: md, h: md, layer: 'MAGNET' })))
        : [];
    if (id !== 'pod_hatch') {
      // A slot (two on a keeled pod, either side of the keel) per bay between formers, except the nose bay
      // under the bottom (landing loads) and the narrow bays of the wing joiner's spar box
      const inSeg = formers.filter((f) => f >= x0 - 1 && f <= x1 + 1);
      const ends = [x0, ...inSeg.filter((f) => f > x0 + 1 && f < x1 - 1), x1];
      for (let b = 0; b + 1 < ends.length; b++) {
        const [fa, fb] = [ends[b], ends[b + 1]];
        if (which === 'bot' && fa < 1) continue;
        if (tube && fb > tube.plateXs[0] + 1 && fa < tube.plateXs[tube.plateXs.length - 1] - 1) continue;
        if (which === 'top' && fin?.tabs.some((x) => x > fa && x < fb)) continue; // the fin stands here
        const ua = uAt(fa) + tF / 2 + HOLE_MARGIN_MM;
        const ub = uAt(fb) - tF / 2 - HOLE_MARGIN_MM;
        const len = Math.min(ub - ua, HOLE_MAX_LEN_MM, (ub - ua) * 0.6 + 2 * HOLE_MARGIN_MM);
        if (len < HOLE_MIN_MM) continue;
        const um = (ua + ub) / 2;
        const xsB = Array.from({ length: 5 }, (_, j) => xAt(um - len / 2 + (len * j) / 4));
        // (beside a keel the webs are narrower, so a slender pod still gets a pair of slots)
        const edge = Math.min(...xsB.map(sheetHalf)) - (shape === 'box' ? sideT + HOLE_MARGIN_MM : 6);
        const inner = hasTopKeel ? tF / 2 + 5 : 0;
        const spans: [number, number][] = hasTopKeel
          ? [
              [inner, Math.min(edge, inner + HOLE_MAX_W_MM * 0.75)],
              [-Math.min(edge, inner + HOLE_MAX_W_MM * 0.75), -inner],
            ]
          : [[-Math.min(edge * 0.6, HOLE_MAX_W_MM / 2), Math.min(edge * 0.6, HOLE_MAX_W_MM / 2)]];
        for (const [v0, v1] of spans) {
          if (v1 - v0 < (hasTopKeel ? 9 : HOLE_MIN_MM)) continue;
          const r = Math.min(len, v1 - v0) / 2 - 0.5;
          const rect: Vec2[] = [
            [um - len / 2, v0],
            [um + len / 2, v0],
            [um + len / 2, v1],
            [um - len / 2, v1],
          ];
          holes.push(polyHole(roundCorners(rect, r), 'LIGHTENING_HOLES'));
        }
      }
    }
    if (id === 'pod_top' && fin)
      for (const x of fin.tabs)
        if (x > x0 && x < x1)
          holes.push({ shape: 'square', cx: uAt(x), cy: 0, w: fin.tabLen + SLOT_CLEARANCE_MM, h: fin.finT + SLOT_CLEARANCE_MM, layer: 'FIN_TAB_SLOT' });
    out.push({
      id,
      label,
      kind: 'fuse_sheet',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real, bent placement is `warp`.
      instances: [which === 'top' ? frame(X, NEG(Z), Y, new THREE.Vector3(x0, ys[0], 0)) : frame(X, Z, NEG(Y), new THREE.Vector3(x0, ys[0], 0))],
      warp: (p) => {
        // u along the line, v across (−z on top, +z below), w outward from the body
        const x = xAt(p.x);
        const off = t / 2 + p.z;
        if (shape === 'oval') {
          // Wrapped round the oval: v is the arc length from the centre line
          const d = dimsAt(x);
          const a = d.w / 2;
          const b = d.h / 2;
          const phi = ellipseAngleAt(a, b, p.y);
          const pz = a * Math.sin(phi);
          const py = b * Math.cos(phi);
          const nl = Math.hypot(pz / (a * a), py / (b * b)) || 1;
          return new THREE.Vector3(x, d.zc + sgn * (py + ((py / (b * b)) / nl) * off), sgn * -(pz + ((pz / (a * a)) / nl) * off));
        }
        const e = 0.5;
        const slope = (yAt(x + e) - yAt(x - e)) / (2 * e);
        const len = Math.hypot(1, slope);
        return new THREE.Vector3(x + (-slope / len) * sgn * off, yAt(x) + (1 / len) * sgn * off, sgn * -p.y);
      },
    });
  }

  if (keepers.length) {
    // Block top face against the sheet's underside above it (on an oval, at the block's outer edge)
    const yUnder = (x: number, z: number) => {
      const d = dimsAt(x);
      if (shape !== 'oval') return d.zc + d.h / 2;
      const zz = Math.min(d.w / 2 - 0.1, Math.abs(z) + KEEPER_MM / 2);
      return d.zc + (d.h / 2) * Math.sqrt(1 - (zz / (d.w / 2)) ** 2);
    };
    const r = KEEPER_MM / 2;
    out.push({
      id: 'pod_hatch_keeper',
      label: 'Pod Hatch Magnet Block (ply)',
      kind: 'hardpoint',
      material: cfg.materials.batteryTray,
      thicknessMm: kT,
      outline: [
        [-r, -r],
        [r, -r],
        [r, r],
        [-r, r],
      ],
      holes: [{ shape: 'round', cx: 0, cy: 0, w: MAGNET_DIA_MM + 0.2, h: MAGNET_DIA_MM + 0.2, layer: 'MAGNET' }],
      // Flat under the hatch: u = +X, v = −Z, w = +Y
      instances: keepers.flatMap((k) => [-k.v, k.v].map((v) => frame(X, NEG(Z), Y, new THREE.Vector3(k.xc, yUnder(k.xc, v) - kT / 2, -v)))),
    });
  }
  return out;
}
