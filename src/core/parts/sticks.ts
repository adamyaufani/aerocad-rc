import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getMaterial } from '../materials/materials';
import { getCessnaStations, getFormerStationsX, getFuseDimsAtX, getFuselagePodLength, getSideWallBotY } from '../geometry/fuselageShape';
import { getFormerPoly2D, getWingRibU, getWingRootU, getWingStation3D, getWingSurfaceZones } from '../geometry/stations';
import { getLongeronCentres, getLongeronSize, getWingStock } from './builtupStock';
import { getWingDbox } from './wingDbox';
import { getFuseInnerWidth } from './fuseSides';
import { getWingPin } from './wing';
import { getTailMountPlan } from './tail';
import { getSteeringServoPlan } from './hardpoints';
import { buildTurtleDeckStringers } from './fuseDeck';
import { buildFrameStringers } from './fuseFrameParts';
import { getFuseFrame } from '../geometry/fuseFrame';
import { getTailFrame } from '../geometry/tailPlanform';
import { ribMatrix, stationFrame } from './frames';
import { vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartBuildOptions, type StickPart, type Vec2 } from './types';

// ---------------------------------------------------------------------------
// STOCK STRIPS (built-up style): LE / TE stock and fuselage longerons.
// Bought as strip, cut to length — they appear in the template's cut list, not as laser parts.
// ---------------------------------------------------------------------------

function ringCentroid(r: THREE.Vector3[]): THREE.Vector3 {
  return r.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / r.length);
}

export function stickPieceLength(rings: THREE.Vector3[][]): number {
  let L = 0;
  for (let i = 1; i < rings.length; i++) L += ringCentroid(rings[i]).distanceTo(ringCentroid(rings[i - 1]));
  return L;
}

export function buildStickParts(cfg: PlaneConfig, opts: PartBuildOptions = {}): StickPart[] {
  const sticks: StickPart[] = [];
  const stress = opts.stress ?? null;
  const applyFlex = opts.applyFlex ?? false;
  const stock = getWingStock(cfg);

  if (stock) {
    const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
    const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
    const throughFuse = getWingRootU(cfg) > 0;
    const us = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
    if (!throughFuse) us[0] = 0;
    const upper = foil.upper;
    const lower = foil.lower;
    const vAtFoil = (line: [number, number][], fx: number) => vAt(line as Vec2[], fx);
    const leW = stock.leMm;
    const leH = stock.leHeightMm;
    const teW = stock.teWidthMm;

    // LE as finished: the bought strip sanded to the airfoil nose (u = 0 … leW) at every station
    const NOSE_N = 10;
    const noseSection = (chord: number): Vec2[] => {
      const up = upper.map(([x, y]) => [x * chord, y * chord] as Vec2);
      const lo = lower.map(([x, y]) => [x * chord, y * chord] as Vec2);
      // Cosine spacing packs points into the round nose
      const nu = Array.from({ length: NOSE_N + 1 }, (_, k) => leW * (1 - Math.cos((Math.PI / 2) * (k / NOSE_N))));
      return [
        ...nu.slice().reverse().map((u): Vec2 => [u, vAt(up, u)]),
        ...nu.slice(1).map((u): Vec2 => [u, vAt(lo, u)]),
      ];
    };
    const leRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      return noseSection(st.chord).map(([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m));
    };
    const polyArea = (p: Vec2[]) =>
      Math.abs(p.reduce((a, [x0, y0], i) => a + x0 * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y0, 0)) / 2;
    const teRing = (st: ReturnType<typeof getWingStation3D>) => {
      const m = ribMatrix(st);
      const w = Math.min(teW, st.chord * 0.3);
      const fx = 1 - w / st.chord;
      const vU = vAtFoil(upper, fx) * st.chord;
      const vL = vAtFoil(lower, fx) * st.chord;
      const vT = ((upper[upper.length - 1][1] + lower[lower.length - 1][1]) / 2) * st.chord;
      return ([[st.chord - w, vL], [st.chord, vT], [st.chord - w, vU]] as Vec2[]).map(([u, v]) =>
        new THREE.Vector3(u, v, 0).applyMatrix4(m)
      );
    };
    const half = (side: -1 | 1, ring: (st: ReturnType<typeof getWingStation3D>) => THREE.Vector3[]) =>
      us.map((u) => ring(getWingStation3D(cfg, u, side, stress, applyFlex)));
    const rootH = getAirfoilMidAndHeightAt(foil, 1 - teW / cfg.rootChord).thickness * cfg.rootChord;

    // Aileron/elevon and flap zones run rib to rib: TE stock stops at each zone's two bounding ribs, the
    // hinge spar and the surface stock fit between their inner faces (butt-glued, no slots).
    const dRib = cfg.ribThickness / 2 / Math.max(1, cfg.wingspan / 2);
    const zones = getWingSurfaceZones(cfg).map((z) => ({
      ...z,
      inner: [z.u0 + dRib, ...us.filter((u) => u > z.u0 + 1e-6 && u < z.u1 - 1e-6), z.u1 - dRib],
    }));
    const halfAt = (side: -1 | 1, uList: number[], ring: (st: ReturnType<typeof getWingStation3D>) => THREE.Vector3[]) =>
      uList.map((u) => ring(getWingStation3D(cfg, u, side, stress, applyFlex)));
    // Plain trailing edge between the zones (ribs not strictly inside any zone, in runs)
    const teSegments: number[][] = [];
    {
      let run: number[] = [];
      for (let k = 0; k < us.length; k++) {
        const u = us[k];
        run.push(u);
        const next = us[k + 1];
        // A zone starting here ends the run (its stock takes over up to the next rib)
        const breaks = next == null || zones.some((z) => u >= z.u0 - 1e-6 && next <= z.u1 + 1e-6);
        if (breaks) {
          if (run.length >= 2) teSegments.push(run);
          run = [];
        }
      }
    }

    const dbox = getWingDbox(cfg);
    if (!dbox?.plyLeFormer) {
      sticks.push({
        id: 'le_stock',
        label: 'Leading Edge',
        kind: 'le',
        material: stock.leMaterial,
        // Bought size in the cut list; mass from the sanded nose at the mean chord
        sectionLabel: `${leW}×${leH} (amplas ikut profil)`,
        sectionArea: polyArea(noseSection((cfg.rootChord + cfg.tipChord) / 2)),
        pieces: [half(-1, leRing), half(1, leRing)],
      });
    }
    // Full-span ailerons leave no plain trailing edge to stock
    if (teSegments.length) sticks.push({
      id: 'te_stock',
      label: 'Trailing Edge (segitiga)',
      kind: 'te',
      material: 'balsa_strip',
      sectionLabel: `▲ ${teW}×${Math.max(3, Math.round(rootH))}`,
      sectionArea: 0.5 * teW * Math.max(3, rootH),
      pieces: ([-1, 1] as const).flatMap((side) => teSegments.map((seg) => halfAt(side, seg, teRing))),
    });

    for (const z of zones) {
      const cf = z.chordPct / 100;
      const isFlap = z.kind === 'flap';
      const fxH = 1 - cf;
      const subW = 3;
      const gap = 1.5; // hinge gap between spar and aileron
      // Sub-TE (false) spar: ribs in the zone stop at its front face; its back face is the hinge line
      const hingeRing = (st: ReturnType<typeof getWingStation3D>) => {
        const m = ribMatrix(st);
        const vU = vAtFoil(upper, fxH) * st.chord;
        const vL = vAtFoil(lower, fxH) * st.chord;
        const x1 = fxH * st.chord;
        return ([[x1 - subW, vL], [x1, vL], [x1, vU], [x1 - subW, vU]] as Vec2[]).map(([u, v]) =>
          new THREE.Vector3(u, v, 0).applyMatrix4(m)
        );
      };
      // Aileron stock: tapered balsa wedge from the hinge (full wing depth) to the trailing edge.
      // When custom rounding/ovality or edge angles are set on the aileron, sample densely and shape the TE.
      const ailRound = !isFlap ? Math.min(1, Math.max(0, (cfg.controlSurface.tipRoundPct ?? 0) / 100)) : 0;
      const ailInAng = !isFlap ? cfg.controlSurface.inboardAngleDeg ?? 0 : 0;
      const ailOutAng = !isFlap ? cfg.controlSurface.outboardAngleDeg ?? 0 : 0;
      const customAilShape = ailRound > 0 || ailInAng !== 0 || ailOutAng !== 0;
      const aileronRing = (st: ReturnType<typeof getWingStation3D>, sFrac = 0.5) => {
        const m = ribMatrix(st);
        const xh = fxH * st.chord + gap;
        const fxh = xh / st.chord;
        const vU = vAtFoil(upper, fxh) * st.chord;
        const vL = vAtFoil(lower, fxh) * st.chord;
        const vT = ((upper[upper.length - 1][1] + lower[lower.length - 1][1]) / 2) * st.chord;
        let xTe = st.chord;
        if (customAilShape) {
          const baseW = Math.max(2, st.chord - xh);
          let f = 1;
          if (ailRound > 0) {
            const r = 0.5 * ailRound;
            if (sFrac < r) {
              const t = (r - sFrac) / Math.max(1e-4, r);
              f = Math.min(f, Math.max(0.08, Math.sqrt(Math.max(0, 1 - t * t))));
            }
            if (sFrac > 1 - r) {
              const t = (sFrac - (1 - r)) / Math.max(1e-4, r);
              f = Math.min(f, Math.max(0.08, Math.sqrt(Math.max(0, 1 - t * t))));
            }
          }
          const spanMm = Math.max(10, (z.u1 - z.u0) * (cfg.wingspan / 2));
          if (ailInAng !== 0) {
            const dxIn = Math.tan((ailInAng * Math.PI) / 180) * baseW;
            const dFromIn = sFrac * spanMm;
            if (dxIn > 0 && dFromIn < dxIn) f = Math.min(f, Math.max(0.08, dFromIn / Math.max(1, dxIn)));
            else if (dxIn < 0 && dFromIn < -dxIn) f = Math.max(f, 1 + (1 - dFromIn / Math.max(1, -dxIn)) * 0.2);
          }
          if (ailOutAng !== 0) {
            const dxOut = Math.tan((ailOutAng * Math.PI) / 180) * baseW;
            const dFromOut = (1 - sFrac) * spanMm;
            if (dxOut > 0 && dFromOut < dxOut) f = Math.min(f, Math.max(0.08, dFromOut / Math.max(1, dxOut)));
            else if (dxOut < 0 && dFromOut < -dxOut) f = Math.max(f, 1 + (1 - dFromOut / Math.max(1, -dxOut)) * 0.2);
          }
          xTe = xh + Math.max(2, baseW * f);
        }
        return ([[xh, vL], [xTe, vT], [xh, vU]] as Vec2[]).map(([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m));
      };
      const cAvg = (cfg.rootChord + cfg.tipChord) / 2;
      const hH = getAirfoilMidAndHeightAt(foil, fxH).thickness * cAvg;
      const aW = cAvg * cf - gap;
      sticks.push({
        id: isFlap ? 'flap_hinge_spar' : 'ail_hinge_spar',
        label: isFlap ? 'Flap Hinge Spar (Sub-TE)' : 'Aileron Hinge Spar (Sub-TE)',
        kind: 'te',
        material: 'balsa_strip',
        sectionLabel: `${subW}×${Math.max(4, Math.round(hH))}`,
        sectionArea: subW * Math.max(4, hH),
        pieces: ([-1, 1] as const).map((side) => halfAt(side, z.inner, hingeRing)),
      });
      const ailUs = customAilShape
        ? Array.from({ length: 17 }, (_, k) => {
            const t = k / 16;
            // Sine-biased endpoints for crisp oval curves
            const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
            return z.u0 + (z.u1 - z.u0) * s;
          })
        : z.inner;
      sticks.push({
        id: isFlap ? 'flap_stock' : 'aileron_stock',
        label: isFlap ? 'Flap (balsa baji)' : cfg.hasTail ? 'Aileron (balsa baji)' : 'Elevon (balsa baji)',
        kind: isFlap ? 'flap' : 'aileron',
        material: 'balsa_strip',
        sectionLabel: `▲ ${Math.round(aW)}×${Math.max(3, Math.round(hH))}`,
        sectionArea: 0.5 * aW * Math.max(3, hH),
        pieces: ([-1, 1] as const).map((side) =>
          ailUs.map((u) => {
            const sFrac = (u - z.u0) / Math.max(1e-4, z.u1 - z.u0);
            return aileronRing(getWingStation3D(cfg, u, side, null, false), sFrac);
          })
        ),
      });
    }
  }

  // Frame fuselage: stringers replace the tail longerons
  const s = getFuseFrame(cfg) ? null : getLongeronSize(cfg);
  if (s) {
    const podLen = getFuselagePodLength(cfg);
    const allStations = getFormerStationsX(cfg).map((x) => Math.min(Math.max(x, 0.5), podLen - 0.5));
    const stations =
      cfg.planeType === 'cessna172_chamfer'
        ? allStations.filter((x) => x >= getCessnaStations(cfg).rearStepEnd - 1)
        : allStations;
    const pieces: THREE.Vector3[][][] = [[], [], [], []];
    for (const x of stations) {
      const dims = getFuseDimsAtX(cfg, x);
      const fw = getFuseInnerWidth(cfg, x);
      const outline = getFormerPoly2D(fw, dims.h, 0, cfg.fuseShape).map(([pz, py]) => [pz, py] as Vec2);
      const m = stationFrame(x, dims.zc);
      getLongeronCentres(outline, fw, dims.h, cfg.fuseShape, s).forEach(([cu, cv], k) => {
        pieces[k].push(
          ([[cu - s / 2, cv - s / 2], [cu + s / 2, cv - s / 2], [cu + s / 2, cv + s / 2], [cu - s / 2, cv + s / 2]] as Vec2[]).map(
            ([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m)
          )
        );
      });
    }
    sticks.push({
      id: 'longeron',
      label: 'Longeron Fuselage',
      kind: 'longeron',
      material: 'balsa_strip',
      sectionLabel: `${s}×${s}`,
      sectionArea: s * s,
      pieces,
    });
  }
  const strut = strutStick(cfg);
  if (strut) sticks.push(strut);
  const pin = wingPinStick(cfg);
  if (pin) sticks.push(pin);
  const frameStringers = buildFrameStringers(cfg);
  if (frameStringers) sticks.push(frameStringers);
  const deck = buildTurtleDeckStringers(cfg);
  if (deck) sticks.push(deck);
  const joiner = elevatorJoinerStick(cfg);
  if (joiner) sticks.push(joiner);
  const steer = steeringPushrodStick(cfg);
  if (steer) sticks.push(steer);
  return sticks;
}

/** Nose-wheel steering pushrod (music wire): steering servo arm forward to the arm on the nose leg. */
function steeringPushrodStick(cfg: PlaneConfig): StickPart | null {
  const sp = getSteeringServoPlan(cfg);
  if (!sp) return null;
  const d = 1.5;
  const r = d / 2;
  // Cut length includes ~10 mm at each end for the Z-bends
  const x0 = sp.xc - sp.sv.lengthMm * 0.25 + 10;
  const x1 = sp.legX + 8 - 10;
  const ring = (x: number) =>
    Array.from({ length: 8 }, (_, k) => {
      const th = (k / 8) * Math.PI * 2;
      return new THREE.Vector3(x, sp.armY + r * Math.cos(th), 6 + r * Math.sin(th));
    });
  return {
    id: 'steer_pushrod',
    label: 'Pushrod Steering Roda Hidung (incl. Z-bend)',
    kind: 'steer_pushrod',
    material: 'music_wire',
    sectionLabel: `Ø${d}`,
    sectionArea: Math.PI * r * r,
    pieces: [[ring(x1), ring(x0)]],
  };
}

/**
 * Elevator joiner: one music wire bent into a flat U. The long leg runs along the elevator hinge line
 * (in the leading-edge groove of both halves, across the rudder gap); the bent ends go aft into the
 * slot in each half, so both halves always move together.
 */
function elevatorJoinerStick(cfg: PlaneConfig): StickPart | null {
  const mp = getTailMountPlan(cfg);
  if (!mp) return null;
  const tf = getTailFrame(cfg);
  const w = mp.wire;
  const r = w.d / 2;
  const x = w.front + w.groove / 2;
  const z = w.zRun - w.groove / 2;
  const xb = w.front + w.leg - 0.5;
  const path = [new THREE.Vector3(xb, tf.hY, -z), new THREE.Vector3(x, tf.hY, -z), new THREE.Vector3(x, tf.hY, z), new THREE.Vector3(xb, tf.hY, z)];
  const rings = path.map((c, i) => {
    const prev = path[Math.max(0, i - 1)];
    const next = path[Math.min(path.length - 1, i + 1)];
    const dir = next.clone().sub(prev).normalize();
    const n1 = new THREE.Vector3(0, 1, 0);
    const n2 = new THREE.Vector3().crossVectors(dir, n1).normalize();
    return Array.from({ length: 8 }, (_, k) => {
      const th = (k / 8) * Math.PI * 2;
      return c.clone().addScaledVector(n1, r * Math.cos(th)).addScaledVector(n2, r * Math.sin(th));
    });
  });
  return {
    id: 'elev_joiner',
    label: `Kawat U Joiner Elevator (lurus ${Math.round(2 * z)} mm, kaki ${Math.round(xb - x)} mm)`,
    kind: 'elev_joiner',
    material: 'music_wire',
    sectionLabel: `Ø${w.d}`,
    sectionArea: Math.PI * r * r,
    pieces: [rings],
  };
}

/**
 * Plug-in wing anti-rotation pins (carbon rod, one per half): from R1's outer face, through R0 and
 * the side wall, 6 mm into the fuselage.
 */
function wingPinStick(cfg: PlaneConfig): StickPart | null {
  const pin = getWingPin(cfg, generateWingAirfoil(cfg, RIB_FOIL_POINTS));
  if (!pin) return null;
  const r = pin.dia / 2;
  return {
    id: 'wing_pin',
    label: 'Pin Anti-putar Sayap',
    kind: 'pin',
    material: 'carbon_tube',
    sectionLabel: `Ø${pin.dia} rod`,
    sectionArea: Math.PI * r * r,
    pieces: ([-1, 1] as const).map((side) => {
      const p0 = pin.at(pin.uR0, side);
      const p1 = pin.at(pin.uR1, side);
      const d = p1.clone().sub(p0);
      const pointAtZ = (zAbs: number) => p0.clone().addScaledVector(d, (side * zAbs - p0.z) / d.z);
      const a = pointAtZ(getFuseInnerWidth(cfg, p0.x) / 2 - 6);
      const b = pointAtZ(Math.abs(p1.z) + cfg.ribThickness / 2);
      const dir = d.clone().normalize();
      const n1 = new THREE.Vector3(1, 0, 0).addScaledVector(dir, -dir.x).normalize();
      const n2 = new THREE.Vector3().crossVectors(dir, n1);
      const ring = (c: THREE.Vector3) =>
        Array.from({ length: 8 }, (_, k) => {
          const th = (k / 8) * Math.PI * 2;
          return c.clone().addScaledVector(n1, r * Math.cos(th)).addScaledVector(n2, r * Math.sin(th));
        });
      return [ring(a), ring(b)];
    }),
  };
}

/**
 * Wing struts (bush-plane V-struts): a front and a rear strut per side, from a fitting at the
 * fuselage bottom to the wing's lower surface under the spars at ~58% semispan.
 * Streamlined (lens) section; bought strip, cut to length.
 */
export function getWingStrutGeometry(cfg: PlaneConfig) {
  if (!cfg.wingStruts || cfg.wingMount !== 'high') return null;
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  const root = getWingStation3D(cfg, 0, 1, null, false);
  const xFit = root.xLE + root.chord * 0.38;
  const dims = getFuseDimsAtX(cfg, xFit);
  const chordMm = Math.max(8, Math.round(cfg.wingspan * 0.009));
  const thickMm = Math.max(3, Math.round(chordMm / 3));
  const sparPct = (id: string, fallback: number) => (cfg.spars.find((s) => s.id === id && s.enabled)?.posPercent ?? fallback) / 100;
  const fxs = [sparPct('main', 25), sparPct('rear', 65)];
  const struts: { a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  for (const side of [-1, 1] as const) {
    const st = getWingStation3D(cfg, 0.58, side, null, false);
    fxs.forEach((fx, k) => {
      const b = new THREE.Vector3(st.xLE + fx * st.chord, st.yBase + vAt(foil.lower as Vec2[], fx) * st.chord - thickMm / 2, st.z);
      // The fitting bolts to the side wall near its bottom edge (above the rounded belly of a frame body)
      const a = new THREE.Vector3(xFit + (k === 0 ? -5 : 5), getSideWallBotY(cfg, xFit) + 8, side * (dims.w / 2 + thickMm / 2));
      struts.push({ a, b });
    });
  }
  return { struts, chordMm, thickMm };
}

function strutStick(cfg: PlaneConfig): StickPart | null {
  const g = getWingStrutGeometry(cfg);
  if (!g) return null;
  const ring = (p: THREE.Vector3, d: THREE.Vector3) => {
    const cAx = new THREE.Vector3(1, 0, 0).addScaledVector(d, -d.x).normalize();
    const tAx = new THREE.Vector3().crossVectors(d, cAx).normalize();
    return Array.from({ length: 8 }, (_, i) => {
      const th = (i / 8) * Math.PI * 2;
      return p.clone().addScaledVector(cAx, (g.chordMm / 2) * Math.cos(th)).addScaledVector(tAx, (g.thickMm / 2) * Math.sin(th));
    });
  };
  return {
    id: 'wing_strut',
    label: 'Wing Strut',
    kind: 'strut',
    material: 'balsa_strip',
    sectionLabel: `${g.chordMm}×${g.thickMm} streamline`,
    sectionArea: 0.8 * g.chordMm * g.thickMm,
    pieces: g.struts.map(({ a, b }) => {
      const d = b.clone().sub(a).normalize();
      return [ring(a, d), ring(b, d)];
    }),
  };
}

/** Mass (g) and mass-weighted world X of stick parts. */
export function sticksMass(sticks: StickPart[]): { massG: number; xMm: number } {
  let m = 0;
  let mx = 0;
  for (const st of sticks) {
    const rho = getMaterial(st.material).densityKgM3 * 1e-6;
    for (const rings of st.pieces) {
      for (let i = 1; i < rings.length; i++) {
        const a = ringCentroid(rings[i - 1]);
        const b = ringCentroid(rings[i]);
        const seg = a.distanceTo(b) * st.sectionArea * rho;
        m += seg;
        mx += seg * (a.x + b.x) / 2;
      }
    }
  }
  return { massG: m, xMm: m > 0 ? mx / m : 0 };
}

/** Lofted 3D geometry for stick parts (flat-shaded prisms with end caps). */
export function buildSticksGeometry(sticks: StickPart[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (const st of sticks) {
    for (const rings of st.pieces) {
      if (rings.length < 2) continue;
      const K = rings[0].length;
      for (let i = 0; i < rings.length - 1; i++) {
        for (let k = 0; k < K; k++) {
          const kn = (k + 1) % K;
          tri(rings[i][k], rings[i][kn], rings[i + 1][kn]);
          tri(rings[i][k], rings[i + 1][kn], rings[i + 1][k]);
        }
      }
      for (const r of [rings[0], rings[rings.length - 1]]) for (let k = 1; k < K - 1; k++) tri(r[0], r[k], r[k + 1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
