import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { getControlSurfaceSpanU, getFlapSpanU, getWingRibU, getWingStation3D } from '../geometry/stations';
import { getServoSize, type BoxSize } from '../hardware/componentSizes';
import { getBuildStyle } from '../buildStyle';
import { NEG, X, Y, Z, ribMatrix } from './frames';
import { resolvePartSpec } from './overrides';
import { vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartHole, type StructuralPart, type Vec2 } from './types';

/**
 * WING SERVO BAY (aileron / elevon servos, one per wing half)
 *
 * Real built-up practice for a thin wing: the servo lies flat between two ribs, screwed through its
 * ears into two blocks glued to a hatch cover. The cover is screwed onto two bearers that run rib to
 * rib, seated in notches in the bottom of both bay ribs, so the servo comes out with the cover and the
 * covering never has to be cut again. The extension lead runs inboard through holes in the ribs.
 *
 * Servo orientation in the wing (rib-local u = chordwise, v = up, w = span):
 *   length → chordwise, thickness → vertical, height (case + spline side) → spanwise.
 * The output spline faces the wing root; the arm swings in the chord/vertical plane and exits
 * through a slot in the cover.
 */

export const HATCH_BEARER_W = 8; // chordwise width of each bearer (mm)
const EAR_EXT = 5; // servo ears stick out this far past the case at each end
const COVER_OVERLAP = 10; // from the ears to the bearer's outer edge (keeps bearers clear of the blocks)
const SPLINE_FROM_END = 5.5; // spline axis to the case end it sits near (typical mini/micro servo)
const COVER_T = 1.5; // hatch cover: 1.5 mm ply, flush in the lower skin line

export interface WingServoBay {
  /** Which surface it drives: ids of its parts are prefixed 'flap_' for the flap servo */
  kind: 'aileron' | 'flap';
  size: BoxSize;
  /** Rib indices bounding the bay (half-wing numbering) */
  ribIn: number;
  ribOut: number;
  /** Span fraction of the bay centre — the servo's actual (snapped) span position */
  uc: number;
  /** Clear span width between the two rib faces (mm) */
  bayWidthMm: number;
  /** Requested span fraction before snapping */
  uRequested: number;
  /** Servo centre, chordwise, as a fraction of the local chord */
  chordFrac: number;
  /** Rib-local v of the servo's bottom face (= hatch cover top, = bearer bottoms) at the bay centre */
  vSeat: number;
  /** Free height above the seat over the servo footprint (mm) */
  headroomMm: number;
  fitsSpan: boolean;
  fitsHeight: boolean;
}

function ribThick(cfg: PlaneConfig, i: number): number {
  return resolvePartSpec(cfg, `rib_${i}`, cfg.materials.wingRibs, cfg.ribThickness).thicknessMm;
}

/** The rib bay that holds the aileron servo, with its seat height and fit checks (null when disabled). */
export function getWingServoBay(cfg: PlaneConfig): WingServoBay | null {
  const as = cfg.electronics.aileronServos;
  if (!as.enabled) return null;
  return computeBay(cfg, 'aileron', as.spanPct / 100, as.chordPct / 100, cfg.controlSurface.enabled ? getControlSurfaceSpanU(cfg) : null);
}

/** Flap servo bay: same servo class and chord position as the aileron servo, mid-flap. */
export function getFlapServoBay(cfg: PlaneConfig): WingServoBay | null {
  const zone = getFlapSpanU(cfg);
  if (!zone) return null;
  return computeBay(cfg, 'flap', (zone.u0 + zone.u1) / 2, cfg.electronics.aileronServos.chordPct / 100, zone);
}

/** Every wing servo bay (aileron, flap). */
export function getWingServoBays(cfg: PlaneConfig): WingServoBay[] {
  return [getWingServoBay(cfg), getFlapServoBay(cfg)].filter((b): b is WingServoBay => b != null);
}

function computeBay(cfg: PlaneConfig, kind: WingServoBay['kind'], uReq: number, req: number, zone: { u0: number; u1: number } | null): WingServoBay {
  const size = getServoSize(cfg.electronics.aileronServos.weightG);
  const half = cfg.wingspan / 2;
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const us = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
  // Bay containing the requested span position (clamped to the bays that exist)
  let k = us.findIndex((u, i) => i < us.length - 1 && uReq >= u && uReq < us[i + 1]);
  if (k < 0) k = uReq < us[0] ? 0 : us.length - 2;
  // The servo must sit in line with its surface, so the pushrod runs straight aft to the
  // horn: keep it in a bay inside the surface's rib-to-rib span,
  // the one nearest the requested position.
  if (zone) {
    const { u0: uStart, u1: uEnd } = zone;
    const inZone = (i: number) => us[i] >= uStart - 1e-6 && us[i + 1] <= uEnd + 1e-6;
    if (!inZone(k)) {
      const bays = us.slice(0, -1).map((_, i) => i).filter(inZone);
      if (bays.length) k = bays.reduce((a, b) => (Math.abs((us[b] + us[b + 1]) / 2 - uReq) < Math.abs((us[a] + us[a + 1]) / 2 - uReq) ? b : a));
    }
  }
  const uc = (us[k] + us[k + 1]) / 2;
  const bayWidthMm = (us[k + 1] - us[k]) * half - (ribThick(cfg, k) + ribThick(cfg, k + 1)) / 2;

  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const st = getWingStation3D(cfg, uc, 1, null, false);
  const c = st.chord;
  const lower = foil.lower.map(([x, y]) => [x * c, y * c] as Vec2);
  const upper = foil.upper.map(([x, y]) => [x * c, y * c] as Vec2);
  const tB = bearerThickness(cfg);
  const tC = COVER_T;
  const span = size.lengthMm / 2 + EAR_EXT + COVER_OVERLAP;
  // Seat: the cover's top face under the servo (the cover lies flush in the lower skin line)
  const seatFor = (cf: number) => vAt(lower, cf * c) + tC;
  // Spars run straight through the bay: nudge the servo chordwise until neither the bearers nor the
  // case (+ blocks) cross a spar's section, the way a builder would shift the hatch on the plan.
  const clashes = (cf: number) => {
    const cu = cf * c;
    const seat = seatFor(cf);
    return cfg.spars
      .filter((sp) => sp.enabled)
      .some((sp) => {
        const su = (sp.posPercent / 100) * c;
        const sh = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
        const mount = sp.mount ?? 'through';
        const sBot =
          mount === 'bottom'
            ? vAt(lower, su)
            : mount === 'top'
              ? vAt(upper, su) - sh
              : getAirfoilMidAndHeightAt(foil, sp.posPercent / 100).midZ * c - sh / 2;
        const near = (u: number, half: number) => Math.abs(u - su) < half + sp.sizeMm / 2 + 1.5;
        const bearerHit = [cu - span + HATCH_BEARER_W / 2, cu + span - HATCH_BEARER_W / 2].some(
          (ub) => near(ub, HATCH_BEARER_W / 2) && sBot < vAt(lower, ub) + tC + tB + 1
        );
        const caseHit = near(cu, size.lengthMm / 2 + 0.5 + 2 * tB) && sBot < seat + size.thickMm + 1;
        // The cover lies in the skin line over its whole chord: a cap on the bottom skin blocks it
        const coverHit = mount === 'bottom' && near(cu, span);
        return bearerHit || caseHit || coverHit;
      });
  };
  const tries = [0, ...Array.from({ length: 12 }, (_, k) => (k % 2 ? -1 : 1) * 0.015 * Math.ceil((k + 1) / 2))];
  const chordFrac = tries.map((d) => req + d).find((cf) => cf > 0.15 && cf < 0.75 && !clashes(cf)) ?? req;
  const vSeat = seatFor(chordFrac);
  let headroomMm = Infinity;
  for (let j = 0; j <= 8; j++) {
    const u = chordFrac * c - size.lengthMm / 2 + (size.lengthMm * j) / 8;
    headroomMm = Math.min(headroomMm, vAt(upper, u) - vSeat);
  }
  return {
    kind,
    size,
    ribIn: k,
    ribOut: k + 1,
    uc,
    bayWidthMm,
    uRequested: uReq,
    chordFrac,
    vSeat,
    headroomMm,
    fitsSpan: bayWidthMm >= size.heightMm + 4,
    fitsHeight: headroomMm >= size.thickMm + 1,
  };
}

function bearerChords(bay: WingServoBay, chord: number): [number, number] {
  const cu = bay.chordFrac * chord;
  const half = bay.size.lengthMm / 2 + EAR_EXT + COVER_OVERLAP - HATCH_BEARER_W / 2;
  return [cu - half, cu + half];
}

interface BaySeat {
  rib: number;
  lower: Vec2[];
  st: ReturnType<typeof getWingStation3D>;
  /** Rib-local chordwise position of each bearer */
  uBearers: [number, number];
  /** Rib-local v of the cover's top face under the servo at this rib */
  seat: number;
  /** World point of the seat at this rib (chord position irrelevant: x = 0) */
  world: THREE.Vector3;
}

/**
 * Hatch geometry for one wing half. Each bay rib gets its own seat (the higher of its two bearer
 * bottoms, so nothing pokes out below the rib); the hatch plane runs straight from one rib's seat to
 * the other's, so it follows dihedral and taper exactly like a bearer glued rib to rib would.
 * Returns the world frame of that plane: u = span (toward +Z), v = world X, w = up, origin at x = 0.
 */
function bayFrame(cfg: PlaneConfig, bay: WingServoBay, side: 1 | -1) {
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const stC = getWingStation3D(cfg, bay.uc, side, null, false);
  const [cb0, cb1] = bearerChords(bay, stC.chord);
  const xBearers: [number, number] = [stC.xLE + cb0, stC.xLE + cb1];
  const xServo = stC.xLE + bay.chordFrac * stC.chord;
  const seats: BaySeat[] = [bay.ribIn, bay.ribOut].map((rib) => {
    const st = getWingStation3D(cfg, getWingRibU(cfg, rib, halfRibs), side, null, false);
    const lower = foil.lower.map(([x, y]) => [x * st.chord, y * st.chord] as Vec2);
    const uBearers: [number, number] = [xBearers[0] - st.xLE, xBearers[1] - st.xLE];
    const uS = xServo - st.xLE;
    const seat = vAt(lower, uS) + COVER_T;
    const w = new THREE.Vector3(uS, seat, 0).applyMatrix4(ribMatrix(st));
    return { rib, st, uBearers, seat, lower, world: new THREE.Vector3(0, w.y, w.z) };
  });
  const [a, b] = seats[0].world.z < seats[1].world.z ? [seats[0], seats[1]] : [seats[1], seats[0]];
  const spanDir = new THREE.Vector3().subVectors(b.world, a.world).normalize();
  const up = new THREE.Vector3().crossVectors(spanDir, X).normalize();
  const origin = new THREE.Vector3().addVectors(a.world, b.world).multiplyScalar(0.5);
  const basis = new THREE.Matrix4().makeBasis(spanDir, X, up).setPosition(origin);
  const at = (u: number, v: number, w: number) => basis.clone().multiply(new THREE.Matrix4().makeTranslation(u, v, w));
  /** World point on rib `s` at world X = x, `dv` above the lower skin line there */
  const onRib = (s: (typeof seats)[number], x: number, dv: number) =>
    new THREE.Vector3(x - s.st.xLE, vAt(s.lower, x - s.st.xLE) + dv, 0).applyMatrix4(ribMatrix(s.st));
  return { seats, ribs: [a, b] as const, onRib, xBearers, xServo, spanDir, up, origin, at, length: a.world.distanceTo(b.world) };
}

/** World-space servo case centre on each side (right, left), for 3D and W&B. */
export function getWingServoCentres(cfg: PlaneConfig, bay: WingServoBay): THREE.Vector3[] {
  return ([1, -1] as const).map((side) => {
    const f = bayFrame(cfg, bay, side);
    return new THREE.Vector3(0, f.xServo, bay.size.thickMm / 2).applyMatrix4(f.at(0, 0, 0));
  });
}

export interface HatchNotch {
  /** Rib-local chordwise centre */
  u: number;
  /** Rib-local v of the notch floor (bearer top + clearance) */
  vCeil: number;
}

/** Bearer seats to cut into the bottom of a bay rib (empty for other ribs). Built-up style only. */
export function getHatchNotches(cfg: PlaneConfig, bay: WingServoBay | null, ribIndex: number): HatchNotch[] {
  if (!bay || getBuildStyle(cfg) !== 'builtup' || (ribIndex !== bay.ribIn && ribIndex !== bay.ribOut)) return [];
  const t = bearerThickness(cfg);
  const seat = bayFrame(cfg, bay, 1).seats.find((s) => s.rib === ribIndex)!;
  return seat.uBearers.map((u) => ({ u, vCeil: vAt(seat.lower, u) + COVER_T + t + 0.1 }));
}

function bearerThickness(cfg: PlaneConfig): number {
  return getMaterial(cfg.materials.batteryTray).thicknessMm;
}

/** Rib-local centres of the servo-lead holes (ribs from the root out to the servo bay). */
export function getServoLeadHole(bay: WingServoBay | null, ribIndex: number, chord: number, midV: number): PartHole | null {
  if (!bay || ribIndex > bay.ribIn) return null;
  return { shape: 'round', cx: bay.chordFrac * chord, cy: midV, w: 7, h: 7, layer: 'SERVO_LEAD' };
}

/** Bearers, hatch covers (L/R) and servo mounting blocks for both wing halves. Built-up style only. */
export function buildWingServoParts(cfg: PlaneConfig, bay: WingServoBay | null): StructuralPart[] {
  if (!bay || getBuildStyle(cfg) !== 'builtup') return [];
  const out: StructuralPart[] = [];
  const ply = cfg.materials.batteryTray;
  const tB = bearerThickness(cfg);
  const coverMat = 'plywood_1_5mm' as const;
  const tC = COVER_T;
  const { size } = bay;
  const pre = bay.kind === 'flap' ? 'flap_' : '';
  const what = bay.kind === 'flap' ? 'Flap ' : '';
  const sides = [1, -1] as const;
  const frames = sides.map((s) => bayFrame(cfg, bay, s));

  // Bearers: rib centre to rib centre along the hatch plane, plus half a rib each end (outer faces)
  const bearerLen = frames[0].length + (ribThick(cfg, bay.ribIn) + ribThick(cfg, bay.ribOut)) / 2;
  out.push({
    id: `${pre}servo_bearer`,
    label: `${what}Servo Hatch Bearer`,
    kind: 'wing_servo',
    material: ply,
    thicknessMm: tB,
    outline: [
      [-bearerLen / 2, -HATCH_BEARER_W / 2],
      [bearerLen / 2, -HATCH_BEARER_W / 2],
      [bearerLen / 2, HATCH_BEARER_W / 2],
      [-bearerLen / 2, HATCH_BEARER_W / 2],
    ],
    holes: [],
    // Each bearer runs straight rib to rib on the cover's top face at its own chord position
    instances: frames.flatMap((f) =>
      f.xBearers.map((x) => {
        const [a, b] = f.ribs.map((r) => f.onRib(r, x, COVER_T + tB / 2));
        const u = b.clone().sub(a).normalize();
        const w = new THREE.Vector3().crossVectors(u, X).normalize();
        const v = new THREE.Vector3().crossVectors(w, u).normalize();
        return new THREE.Matrix4().makeBasis(u, v, w).setPosition(a.clone().add(b).multiplyScalar(0.5));
      })
    ),
  });

  // Hatch cover under the bearers: spans the clear bay, lips over both bearers; spline faces the root
  const Wc = bay.bayWidthMm - 1;
  frames.forEach((f, k) => {
    const side = sides[k];
    const xc = (f.xBearers[0] + f.xBearers[1]) / 2;
    const Lc = f.xBearers[1] - f.xBearers[0] + HATCH_BEARER_W;
    const splineSpan = -side * (size.heightMm / 2 + 2.5); // toward the root: −Z on the right wing
    const splineChord = f.xServo + size.lengthMm / 2 - SPLINE_FROM_END - xc;
    // Part frame: u = chord (aft, world X), v = across the bay (world −Z), w = up. The cover is bent
    // along u to the lower airfoil (the curve midway between the bay ribs) and straight along v, so its
    // outer face lies on the skin line; a pure sweep, as the STEP export builds smooth.
    const V = f.spanDir.clone().negate();
    const mid = (x: number) => {
      const [a, b] = f.ribs.map((r) => f.onRib(r, x, tC / 2));
      return a.lerp(b, 0.5);
    };
    const normal = (x: number) => {
      const tng = mid(x + 0.5).sub(mid(x - 0.5)).normalize();
      return new THREE.Vector3().crossVectors(tng, V).normalize();
    };
    const holes: PartHole[] = [];
    for (const su of [-1, 1])
      for (const sv of [-1, 1])
        holes.push({ shape: 'round', cx: sv * (Lc / 2 - HATCH_BEARER_W / 2), cy: su * (Wc / 2 - 6), w: 1.6, h: 1.6, layer: 'SCREW_PILOT' });
    holes.push({ shape: 'square', cx: splineChord, cy: -splineSpan, w: 16, h: 5, layer: 'SERVO_ARM_SLOT' });
    const c0 = mid(xc);
    out.push({
      id: `${pre}servo_hatch_${side === 1 ? 'R' : 'L'}`,
      label: `${what}Servo Hatch Cover ${side === 1 ? 'R' : 'L'}`,
      kind: 'wing_servo',
      material: coverMat,
      thicknessMm: tC,
      outline: [
        [-Lc / 2, -Wc / 2],
        [Lc / 2, -Wc / 2],
        [Lc / 2, Wc / 2],
        [-Lc / 2, Wc / 2],
      ],
      holes,
      // Nominal flat placement; the real, bent placement is `warp`
      instances: [new THREE.Matrix4().makeBasis(X, V, normal(xc)).setPosition(c0)],
      warp: (p) => {
        const x = xc + p.x;
        return mid(x).addScaledVector(V, p.y).addScaledVector(normal(x), p.z);
      },
    });
  });

  // Mounting blocks: two 3 mm ply laminations at each end of the case; the ears screw into them.
  // Vertical plates across the span: part u = span, v = up, w = −X.
  const blockH = size.thickMm;
  const blockAt = (f: (typeof frames)[number], x: number) =>
    f.at(0, x, 0).multiply(new THREE.Matrix4().makeBasis(X, Z, NEG(Y)));
  out.push({
    id: `${pre}servo_block`,
    label: `${what}Servo Mount Block (${size.className})`,
    kind: 'wing_servo',
    material: ply,
    thicknessMm: tB,
    outline: [
      [-size.heightMm / 2, 0],
      [size.heightMm / 2, 0],
      [size.heightMm / 2, blockH],
      [-size.heightMm / 2, blockH],
    ],
    holes: [],
    instances: frames.flatMap((f) =>
      [-1, 1].flatMap((dir) => {
        const x0 = f.xServo + dir * (size.lengthMm / 2 + 0.5 + tB / 2);
        return [blockAt(f, x0), blockAt(f, x0 + dir * tB)];
      })
    ),
  });
  return out;
}
