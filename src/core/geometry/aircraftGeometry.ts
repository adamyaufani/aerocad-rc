import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt, type AirfoilProfile } from '../airfoil/naca';
import { getFuseDimsAtX, getFuselagePodLength, getWingBaseZ } from '../aero/weightAndBalance';
import type { WingStressResult } from '../structure/wingStress';

export interface AircraftMeshes {
  wingSkin: THREE.BufferGeometry;
  wingRibs: THREE.BufferGeometry;
  wingJoiner: THREE.BufferGeometry;
  winglets: THREE.BufferGeometry | null;
  fuseSkin: THREE.BufferGeometry;
  fuseFormers: THREE.BufferGeometry;
  firewall: THREE.BufferGeometry;
  batteryTray: THREE.BufferGeometry;
  tailSkin: THREE.BufferGeometry | null;
  tailRibs: THREE.BufferGeometry | null;
  vStab: THREE.BufferGeometry | null;   // vertical fin(s), flat sheet
  booms: THREE.BufferGeometry | null;   // twin carbon tail booms
  // Raw triangle buffer for direct Binary STL export
  skinTriangles: Float32Array;
  skeletonTriangles: Float32Array;
}

export const TWIN_BOOM_RADIUS = 5;

/** Spanwise (Three.js Z) offset of each twin tail boom / fin. */
export function getTwinBoomZ(cfg: PlaneConfig): number {
  return cfg.hStabSpan * 0.44;
}

function interpStress(stress: WingStressResult | null, u: number): { ratio: number; flex: number } {
  if (!stress || stress.samples.length === 0) return { ratio: 0, flex: 0 };
  const idxF = u * (stress.samples.length - 1);
  const i0 = Math.floor(idxF);
  const i1 = Math.min(stress.samples.length - 1, i0 + 1);
  const t = idxF - i0;
  const s0 = stress.samples[i0];
  const s1 = stress.samples[i1];
  return {
    ratio: s0.stressRatio + (s1.stressRatio - s0.stressRatio) * t,
    flex: s0.deflectionMm + (s1.deflectionMm - s0.deflectionMm) * t,
  };
}

export function stressToRGB(ratio: number): [number, number, number] {
  // 0.0 -> emerald green (#22c55e), 0.55 -> amber (#f59e0b), >=1.0 -> crimson (#ef4444)
  const r = Math.max(0, Math.min(1.2, ratio));
  if (r < 0.5) {
    const t = r / 0.5;
    return [0.13 + t * 0.83, 0.77 - t * 0.15, 0.37 - t * 0.32];
  }
  const t = Math.min(1, (r - 0.5) / 0.5);
  return [0.96 - t * 0.02, 0.62 - t * 0.36, 0.05 + t * 0.22];
}

export function getFormerPoly2D(w: number, h: number, yCenter: number, shape: PlaneConfig['fuseShape']): [number, number][] {
  const hw = w / 2;
  const hh = h / 2;
  if (shape === 'box') {
    return [
      [-hw, yCenter + hh],
      [hw, yCenter + hh],
      [hw, yCenter - hh],
      [-hw, yCenter - hh],
    ];
  }
  if (shape === 'chamfered') {
    const c = 0.28;
    return [
      [-hw * (1 - c), yCenter + hh],
      [hw * (1 - c), yCenter + hh],
      [hw, yCenter + hh * (1 - c)],
      [hw, yCenter - hh * (1 - c)],
      [hw * (1 - c), yCenter - hh],
      [-hw * (1 - c), yCenter - hh],
      [-hw, yCenter - hh * (1 - c)],
      [-hw, yCenter + hh * (1 - c)],
    ];
  }
  // Oval 32-point profile (fine enough to shade smoothly and to cut as a clean curve)
  const pts: [number, number][] = [];
  const segs = 32;
  for (let i = 0; i < segs; i++) {
    const ang = (i / segs) * Math.PI * 2;
    pts.push([Math.sin(ang) * hw, yCenter + Math.cos(ang) * hh]);
  }
  return pts;
}

export function getWingStation3D(
  cfg: PlaneConfig,
  u: number,
  side: -1 | 1,
  stress: WingStressResult | null,
  applyFlex: boolean
) {
  const halfSpan = cfg.wingspan / 2;
  const z = side * u * halfSpan; // Spanwise along Three.js Z
  const chord = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
  const xLE = cfg.wingOffsetX + cfg.sweepMm * u;
  const dihRad = (cfg.dihedralDeg * Math.PI) / 180;
  const st = interpStress(stress, u);
  const flexY = applyFlex ? st.flex : 0;
  const yBase = getWingBaseZ(cfg) + Math.abs(z) * Math.tan(dihRad) + flexY;
  const twistRad = ((cfg.washoutDeg * u) * Math.PI) / 180;
  return { u, side, z, chord, xLE, yBase, twistRad, stressRatio: st.ratio };
}

export function airfoilPointToWorld(
  fx: number,
  fy: number,
  st: ReturnType<typeof getWingStation3D>
): [number, number, number] {
  // Rotate around 25% chord for washout twist
  const dx = (fx - 0.25) * st.chord;
  const dy = fy * st.chord;
  const cosT = Math.cos(st.twistRad);
  const sinT = Math.sin(st.twistRad);
  const rx = dx * cosT + dy * sinT + 0.25 * st.chord;
  const ry = -dx * sinT + dy * cosT;
  return [st.xLE + rx, st.yBase + ry, st.z];
}

/**
 * Spanwise fraction where the rounded wingtip block starts (1 = square tip, no blend).
 * The block is a sanded foam/balsa tip outboard of the last rib; span stays exactly cfg.wingspan.
 */
export function getTipBlendStartU(cfg: PlaneConfig): number {
  if (cfg.hasWinglets || (cfg.tipStyle ?? 'rounded') === 'square') return 1;
  const half = cfg.wingspan / 2;
  const len = Math.min(cfg.tipChord * 0.5, half * 0.07);
  return Math.max(0.8, 1 - len / Math.max(half, 1));
}

/** Spanwise fraction of half-wing rib i (the outermost rib sits where the tip block begins). */
export function getWingRibU(cfg: PlaneConfig, i: number, halfRibs: number): number {
  return Math.min(i / Math.max(1, halfRibs), getTipBlendStartU(cfg));
}

/** Raked elliptical tip: chord shrinks to ~0 at u=1, mostly from the leading edge (aileron hinge line stays). */
function applyTipBlend(st: ReturnType<typeof getWingStation3D>, uR: number): ReturnType<typeof getWingStation3D> {
  if (uR >= 1 || st.u <= uR) return st;
  const s = Math.min(1, (st.u - uR) / (1 - uR));
  const f = Math.max(0.04, Math.sqrt(1 - s * s));
  const cut = st.chord * (1 - f);
  return { ...st, chord: st.chord * f, xLE: st.xLE + cut * 0.8 };
}

/** Planform of a rounded-tip surface: chord factor and LE set-back for fraction s of the blend zone. */
function roundedTipFactor(u: number, uR: number): number {
  if (u <= uR) return 1;
  const s = Math.min(1, (u - uR) / (1 - uR));
  return Math.max(0.04, Math.sqrt(1 - s * s));
}

/** Station list: uniform to the blend start, then sine-spaced (dense at the very tip). */
function spanStations(segs: number, uR: number, tipSegs: number): number[] {
  const us: number[] = [];
  const uEnd = uR < 1 ? uR : 1;
  for (let k = 0; k <= segs; k++) us.push((k / segs) * uEnd);
  if (uR < 1) for (let k = 1; k <= tipSegs; k++) us.push(uR + (1 - uR) * Math.sin((Math.PI / 2) * (k / tipSegs)));
  return us;
}

function pushTri(arr: number[], a: [number, number, number], b: [number, number, number], c: [number, number, number]) {
  arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function pushTriCol(
  arr: number[],
  cols: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  ca: [number, number, number],
  cb: [number, number, number],
  cc: [number, number, number]
) {
  arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  cols.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
}

function pushQuad(
  arr: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number]
) {
  pushTri(arr, p0, p1, p2);
  pushTri(arr, p0, p2, p3);
}

/** Skins are shaded smoothly across facets, but keep hard edges sharper than this (TE, box corners, caps). */
const SKIN_CREASE_RAD = (35 * Math.PI) / 180;

function makeGeo(positions: number[], colors?: number[], smooth = false): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colors && colors.length === positions.length) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  if (smooth) return toCreasedNormals(geo, SKIN_CREASE_RAD);
  geo.computeVertexNormals();
  return geo;
}

function buildExtrudedAirfoilPlate(
  out: number[],
  foil: AirfoilProfile,
  st: ReturnType<typeof getWingStation3D>,
  thickMm: number
) {
  const halfT = thickMm / 2;
  const N = foil.upper.length - 1;
  const upL: [number, number, number][] = [];
  const loL: [number, number, number][] = [];
  const upR: [number, number, number][] = [];
  const loR: [number, number, number][] = [];

  for (let i = 0; i <= N; i++) {
    const pU = airfoilPointToWorld(foil.upper[i][0], foil.upper[i][1], st);
    const pL = airfoilPointToWorld(foil.lower[i][0], foil.lower[i][1], st);
    upL.push([pU[0], pU[1], pU[2] - halfT]);
    loL.push([pL[0], pL[1], pL[2] - halfT]);
    upR.push([pU[0], pU[1], pU[2] + halfT]);
    loR.push([pL[0], pL[1], pL[2] + halfT]);
  }

  for (let i = 0; i < N; i++) {
    if (i === 0) {
      pushTri(out, upL[0], upL[1], loL[1]);
      pushTri(out, upR[0], loR[1], upR[1]);
    } else if (i === N - 1) {
      pushTri(out, upL[i], upL[i + 1], loL[i]);
      pushTri(out, upR[i], loR[i], upR[i + 1]);
    } else {
      pushQuad(out, upL[i], upL[i + 1], loL[i + 1], loL[i]);
      pushQuad(out, upR[i], loR[i], loR[i + 1], upR[i + 1]);
    }
    // Edge strips
    pushQuad(out, upL[i], upR[i], upR[i + 1], upL[i + 1]);
    pushQuad(out, loL[i + 1], loR[i + 1], loR[i], loL[i]);
  }
}

export function buildAircraftMeshes(
  cfg: PlaneConfig,
  stress: WingStressResult | null,
  applyFlex: boolean
): AircraftMeshes {
  const foil = generateAirfoil(cfg.airfoil, 40);
  const foilSym = generateAirfoil('0012', 24);

  const wingSkinPos: number[] = [];
  const wingSkinCol: number[] = [];
  const wingRibsPos: number[] = [];
  const wingJoinerPos: number[] = [];
  const wingletPos: number[] = [];
  const fuseSkinPos: number[] = [];
  const fuseFormersPos: number[] = [];
  const firewallPos: number[] = [];
  const batteryTrayPos: number[] = [];
  const tailSkinPos: number[] = [];
  const tailRibsPos: number[] = [];
  const vStabPos: number[] = [];
  const boomPos: number[] = [];

  // 1. WING SKIN (with Stress Heatmap vertex colors & optional Wing Flex)
  const uTip = getTipBlendStartU(cfg);
  const wingUs = spanStations(24, uTip, 12);
  for (const side of [-1, 1] as const) {
    for (let s = 0; s < wingUs.length - 1; s++) {
      const st0 = applyTipBlend(getWingStation3D(cfg, wingUs[s], side, stress, applyFlex), uTip);
      const st1 = applyTipBlend(getWingStation3D(cfg, wingUs[s + 1], side, stress, applyFlex), uTip);
      const col0 = stressToRGB(st0.stressRatio);
      const col1 = stressToRGB(st1.stressRatio);

      const pts0 = foil.loop.map(([fx, fy]) => airfoilPointToWorld(fx, fy, st0));
      const pts1 = foil.loop.map(([fx, fy]) => airfoilPointToWorld(fx, fy, st1));

      for (let j = 0; j < pts0.length - 1; j++) {
        if (side === 1) {
          pushTriCol(wingSkinPos, wingSkinCol, pts0[j], pts0[j + 1], pts1[j + 1], col0, col0, col1);
          pushTriCol(wingSkinPos, wingSkinCol, pts0[j], pts1[j + 1], pts1[j], col0, col1, col1);
        } else {
          pushTriCol(wingSkinPos, wingSkinCol, pts0[j + 1], pts0[j], pts1[j], col0, col0, col1);
          pushTriCol(wingSkinPos, wingSkinCol, pts0[j + 1], pts1[j], pts1[j + 1], col0, col1, col1);
        }
      }
    }

    // Wingtip cap
    const stTip = applyTipBlend(getWingStation3D(cfg, 1, side, stress, applyFlex), uTip);
    const colTip = stressToRGB(stTip.stressRatio);
    const N = foil.upper.length - 1;
    const up = foil.upper.map(([fx, fy]) => airfoilPointToWorld(fx, fy, stTip));
    const lo = foil.lower.map(([fx, fy]) => airfoilPointToWorld(fx, fy, stTip));
    for (let i = 0; i < N; i++) {
      if (side === 1) {
        if (i === 0) pushTriCol(wingSkinPos, wingSkinCol, up[0], lo[1], up[1], colTip, colTip, colTip);
        else if (i === N - 1) pushTriCol(wingSkinPos, wingSkinCol, up[i], lo[i], up[i + 1], colTip, colTip, colTip);
        else {
          pushTriCol(wingSkinPos, wingSkinCol, up[i], lo[i], lo[i + 1], colTip, colTip, colTip);
          pushTriCol(wingSkinPos, wingSkinCol, up[i], lo[i + 1], up[i + 1], colTip, colTip, colTip);
        }
      } else {
        if (i === 0) pushTriCol(wingSkinPos, wingSkinCol, up[0], up[1], lo[1], colTip, colTip, colTip);
        else if (i === N - 1) pushTriCol(wingSkinPos, wingSkinCol, up[i], up[i + 1], lo[i], colTip, colTip, colTip);
        else {
          pushTriCol(wingSkinPos, wingSkinCol, up[i], up[i + 1], lo[i + 1], colTip, colTip, colTip);
          pushTriCol(wingSkinPos, wingSkinCol, up[i], lo[i + 1], lo[i], colTip, colTip, colTip);
        }
      }
    }
  }

  // 2. WING RIBS
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const stCenter = getWingStation3D(cfg, 0, 1, stress, applyFlex);
  buildExtrudedAirfoilPlate(wingRibsPos, foil, stCenter, cfg.ribThickness);
  for (let i = 1; i <= halfRibs; i++) {
    const u = getWingRibU(cfg, i, halfRibs);
    buildExtrudedAirfoilPlate(wingRibsPos, foil, getWingStation3D(cfg, u, 1, stress, applyFlex), cfg.ribThickness);
    buildExtrudedAirfoilPlate(wingRibsPos, foil, getWingStation3D(cfg, u, -1, stress, applyFlex), cfg.ribThickness);
  }

  // 3. PLYWOOD WING JOINER (inner 24% of wingspan at 30% chord)
  {
    const uJoin = 0.24;
    const jThick = 3.5;
    const stL = getWingStation3D(cfg, uJoin, -1, stress, applyFlex);
    const stC = getWingStation3D(cfg, 0, 1, stress, applyFlex);
    const stR = getWingStation3D(cfg, uJoin, 1, stress, applyFlex);
    const afAt30 = getAirfoilMidAndHeightAt(foil, 0.30);
    const makeJoinerSec = (st: ReturnType<typeof getWingStation3D>) => {
      const x = st.xLE + 0.30 * st.chord;
      const h2 = afAt30.thickness * st.chord * 0.35;
      const yc = st.yBase + afAt30.midZ * st.chord;
      return [
        [x - jThick / 2, yc + h2, st.z] as [number, number, number],
        [x + jThick / 2, yc + h2, st.z] as [number, number, number],
        [x + jThick / 2, yc - h2, st.z] as [number, number, number],
        [x - jThick / 2, yc - h2, st.z] as [number, number, number],
      ];
    };
    const secL = makeJoinerSec(stL);
    const secC = makeJoinerSec(stC);
    const secR = makeJoinerSec(stR);
    for (const [A, B] of [[secL, secC], [secC, secR]]) {
      for (let k = 0; k < 4; k++) {
        const kn = (k + 1) % 4;
        pushQuad(wingJoinerPos, A[k], A[kn], B[kn], B[k]);
      }
    }
  }

  // 4. WINGLETS (for Plank & Swept Flying Wing)
  if (cfg.hasWinglets && cfg.wingletHeight > 10) {
    for (const side of [-1, 1] as const) {
      const st = getWingStation3D(cfg, 1, side, stress, applyFlex);
      const t = 4;
      const x0 = st.xLE + st.chord * 0.08;
      const x1 = st.xLE + st.chord * 1.05;
      const xTop0 = st.xLE + st.chord * 0.48;
      const xTop1 = st.xLE + st.chord * 1.08;
      const y0 = st.yBase - st.chord * 0.06;
      const y1 = st.yBase + cfg.wingletHeight;
      const zA = st.z - t / 2;
      const zB = st.z + t / 2;
      const a0: [number, number, number] = [x0, y0, zA];
      const a1: [number, number, number] = [x1, y0, zA];
      const a2: [number, number, number] = [xTop1, y1, zA];
      const a3: [number, number, number] = [xTop0, y1, zA];
      const b0: [number, number, number] = [x0, y0, zB];
      const b1: [number, number, number] = [x1, y0, zB];
      const b2: [number, number, number] = [xTop1, y1, zB];
      const b3: [number, number, number] = [xTop0, y1, zB];
      pushQuad(wingletPos, a0, a1, a2, a3);
      pushQuad(wingletPos, b0, b3, b2, b1);
      pushQuad(wingletPos, a0, b0, b1, a1);
      pushQuad(wingletPos, a1, b1, b2, a2);
      pushQuad(wingletPos, a2, b2, b3, a3);
      pushQuad(wingletPos, a3, b3, b0, a0);
    }
  }

  // 5. FUSELAGE FORMERS & SKIN
  const podLen = getFuselagePodLength(cfg);
  const fStations: { x: number; dims: { w: number; h: number; zc: number }; poly3: [number, number, number][] }[] = [];
  for (let i = 0; i < cfg.formerCount; i++) {
    const x = (i / Math.max(1, cfg.formerCount - 1)) * podLen;
    const dims = getFuseDimsAtX(cfg, x);
    const poly2 = getFormerPoly2D(dims.w, dims.h, dims.zc, cfg.fuseShape);
    // poly2 is [zSpan, yUp] -> world [x, yUp, zSpan]
    const poly3 = poly2.map(([pz, py]) => [x, py, pz] as [number, number, number]);
    fStations.push({ x, dims, poly3 });

    const isFirewall =
      cfg.propulsion.mode === 'single_tractor'
        ? i === 0
        : cfg.propulsion.mode === 'single_pusher'
          ? i === cfg.formerCount - 1
          : false;
    const targetArr = isFirewall ? firewallPos : fuseFormersPos;
    const t2 = (isFirewall ? 3.5 : cfg.ribThickness) / 2;
    const n = poly2.length;
    for (let k = 0; k < n; k++) {
      const pA = poly2[k];
      const pB = poly2[(k + 1) % n];
      pushTri(targetArr, [x - t2, dims.zc, 0], [x - t2, pB[1], pB[0]], [x - t2, pA[1], pA[0]]);
      pushTri(targetArr, [x + t2, dims.zc, 0], [x + t2, pA[1], pA[0]], [x + t2, pB[1], pB[0]]);
      pushQuad(
        targetArr,
        [x - t2, pA[1], pA[0]],
        [x - t2, pB[1], pB[0]],
        [x + t2, pB[1], pB[0]],
        [x + t2, pA[1], pA[0]]
      );
    }
  }

  // Fuselage Skin lofting — sampled densely along the body (independent of the physical former count)
  // so the nose bulb and tail cone read as continuous curves. Formers sit on this same surface.
  const SKIN_STATIONS = 48;
  const skinStations: { x: number; zc: number; poly3: [number, number, number][] }[] = [];
  for (let i = 0; i <= SKIN_STATIONS; i++) {
    const x = (i / SKIN_STATIONS) * podLen;
    const dims = getFuseDimsAtX(cfg, x);
    const poly3 = getFormerPoly2D(dims.w, dims.h, dims.zc, cfg.fuseShape).map(
      ([pz, py]) => [x, py, pz] as [number, number, number]
    );
    skinStations.push({ x, zc: dims.zc, poly3 });
  }
  for (let i = 0; i < skinStations.length - 1; i++) {
    const A = skinStations[i].poly3;
    const B = skinStations[i + 1].poly3;
    const n = A.length;
    for (let k = 0; k < n; k++) {
      const kn = (k + 1) % n;
      pushQuad(fuseSkinPos, A[k], A[kn], B[kn], B[k]);
    }
  }
  // End caps
  const firstS = skinStations[0];
  const lastS = skinStations[skinStations.length - 1];
  for (let k = 0; k < firstS.poly3.length; k++) {
    const kn = (k + 1) % firstS.poly3.length;
    pushTri(fuseSkinPos, [firstS.x, firstS.zc, 0], firstS.poly3[kn], firstS.poly3[k]);
    pushTri(fuseSkinPos, [lastS.x, lastS.zc, 0], lastS.poly3[k], lastS.poly3[kn]);
  }
  const lastF = fStations[fStations.length - 1];

  // 6. BATTERY TRAY (Plywood plate inside fuselage under battery)
  {
    const dims = getFuseDimsAtX(cfg, cfg.battery.posX);
    const trayL = Math.min(podLen * 0.35, 130);
    const trayW = Math.max(24, dims.w - 10);
    const trayT = 3;
    const x0 = Math.max(12, cfg.battery.posX - trayL / 2);
    const x1 = Math.min(podLen - 16, cfg.battery.posX + trayL / 2);
    const yTop = dims.zc + cfg.battery.posZ - 16;
    const yBot = yTop - trayT;
    const z0 = -trayW / 2;
    const z1 = trayW / 2;
    const p000: [number, number, number] = [x0, yBot, z0];
    const p100: [number, number, number] = [x1, yBot, z0];
    const p110: [number, number, number] = [x1, yTop, z0];
    const p010: [number, number, number] = [x0, yTop, z0];
    const p001: [number, number, number] = [x0, yBot, z1];
    const p101: [number, number, number] = [x1, yBot, z1];
    const p111: [number, number, number] = [x1, yTop, z1];
    const p011: [number, number, number] = [x0, yTop, z1];
    pushQuad(batteryTrayPos, p010, p110, p111, p011); // top
    pushQuad(batteryTrayPos, p000, p001, p101, p100); // bottom
    pushQuad(batteryTrayPos, p000, p100, p110, p010);
    pushQuad(batteryTrayPos, p001, p011, p111, p101);
    pushQuad(batteryTrayPos, p000, p010, p011, p001);
    pushQuad(batteryTrayPos, p100, p101, p111, p110);
  }

  // 7. TAIL (H-Stab + V-Stab, or center Fin for Delta/Plank)
  const tailDims = lastF.dims;
  const hZ = tailDims.zc + tailDims.h * 0.25;

  if (cfg.hasTail && cfg.hStabSpan > 20 && cfg.hStabChord > 20) {
    const hX = cfg.fuseLength - cfg.hStabChord;
    const hHalf = cfg.hStabSpan / 2;
    const hY = cfg.hasTwinBoom ? hZ + cfg.vStabHeight * 0.85 : hZ;

    const c0 = cfg.hStabChord;
    const c1 = cfg.hStabChord * 0.82;
    const uRh = 0.78; // elevator-tip rounding starts here
    const hUs = spanStations(8, uRh, 10);
    const hSection = (u: number, side: -1 | 1) => {
      const cBase = c0 + (c1 - c0) * u;
      const xBase = hX + (c0 - cBase) * 0.55;
      const f = roundedTipFactor(u, uRh);
      const c = cBase * f;
      const xLE = xBase + cBase * (1 - f) * 0.75; // hinge line mostly kept, LE sweeps back
      return foilSym.loop.map(([fx, fy]) => [xLE + fx * c, hY + fy * c, side * u * hHalf] as [number, number, number]);
    };
    for (const side of [-1, 1] as const) {
      for (let k = 0; k < hUs.length - 1; k++) {
        const pA = hSection(hUs[k], side);
        const pB = hSection(hUs[k + 1], side);
        for (let j = 0; j < pA.length - 1; j++) {
          if (side === 1) pushQuad(tailSkinPos, pA[j], pA[j + 1], pB[j + 1], pB[j]);
          else pushQuad(tailSkinPos, pA[j + 1], pA[j], pB[j], pB[j + 1]);
        }
      }
    }
    // H-stab ribs (outermost sits where the rounded tip begins)
    for (const f of [-uRh, -uRh / 2, 0, uRh / 2, uRh]) {
      const c = c0 + (c1 - c0) * Math.abs(f);
      const x0 = hX + (c0 - c) * 0.55;
      const stFake = {
        u: Math.abs(f),
        side: (f >= 0 ? 1 : -1) as -1 | 1,
        z: f * hHalf,
        chord: c,
        xLE: x0,
        yBase: hY,
        twistRad: 0,
        stressRatio: 0,
      };
      buildExtrudedAirfoilPlate(tailRibsPos, foilSym, stFake, 3);
    }
  }

  // Vertical Stabilizer(s): vertical rudder hinge line, dorsal fillet at the root, rounded top.
  const finZOffsets = cfg.hasTwinBoom ? [-getTwinBoomZ(cfg), getTwinBoomZ(cfg)] : [0];
  if (cfg.vStabHeight > 20 && cfg.vStabRoot > 20) {
    const L = cfg.fuseLength;
    const tR = 0.72; // top rounding starts here
    const dorsalH = 0.3; // dorsal fillet height fraction
    const dorsalLen = cfg.vStabRoot * 0.5;
    const vTs = [0, 0.04, 0.09, 0.15, 0.22, ...spanStations(8, tR, 10).filter((t) => t > dorsalH)];
    if (!vTs.includes(dorsalH)) vTs.splice(5, 0, dorsalH);

    for (const zOff of finZOffsets) {
      const ring = (t: number) => {
        const cBase = cfg.vStabRoot + (cfg.vStabTip - cfg.vStabRoot) * t;
        const f = roundedTipFactor(t, tR);
        const thickRef = cBase * f;
        const fillet = t < dorsalH ? dorsalLen * (1 - t / dorsalH) ** 2 : 0;
        const c = thickRef + fillet;
        const xLE = L - c;
        const y = hZ + cfg.vStabHeight * t;
        return foilSym.loop.map(([fx, fy]) => [xLE + fx * c, y, zOff + fy * thickRef] as [number, number, number]);
      };
      const rings = vTs.map(ring);
      for (let k = 0; k < rings.length - 1; k++) {
        const pA = rings[k];
        const pB = rings[k + 1];
        for (let j = 0; j < pA.length - 1; j++) pushQuad(vStabPos, pA[j], pA[j + 1], pB[j + 1], pB[j]);
      }
      // Root cap so the fin reads as a closed part
      const pA = rings[0];
      const n = pA.length - 1;
      for (let j = 1; j < n - 1; j++) pushTri(vStabPos, pA[0], pA[j + 1], pA[j]);
    }
  }

  // 8. TWIN CARBON BOOMS (wing spar area -> fin root), structural
  if (cfg.hasTwinBoom) {
    const boomZ = getTwinBoomZ(cfg);
    const uBoom = Math.min(1, boomZ / Math.max(1, cfg.wingspan / 2));
    for (const side of [-1, 1] as const) {
      const st = getWingStation3D(cfg, uBoom, side, stress, applyFlex);
      const afMid = getAirfoilMidAndHeightAt(foil, 0.3);
      const p0 = new THREE.Vector3(st.xLE + st.chord * 0.15, st.yBase + afMid.midZ * st.chord, side * boomZ);
      const p1 = new THREE.Vector3(cfg.fuseLength - cfg.vStabRoot * 0.05, hZ, side * boomZ);
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const cyl = new THREE.CylinderGeometry(TWIN_BOOM_RADIUS, TWIN_BOOM_RADIUS, dir.length(), 12, 1, false);
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
      cyl.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
      const flat = cyl.toNonIndexed();
      const arr = flat.getAttribute('position').array as Float32Array;
      for (let i = 0; i < arr.length; i++) boomPos.push(arr[i]);
      cyl.dispose();
      flat.dispose();
    }
  }

  // Combine STL triangle arrays
  const allSkin = [...wingSkinPos, ...wingletPos, ...fuseSkinPos, ...tailSkinPos];
  const allSkel = [
    ...wingRibsPos,
    ...wingJoinerPos,
    ...fuseFormersPos,
    ...firewallPos,
    ...batteryTrayPos,
    ...tailRibsPos,
    ...vStabPos,
    ...boomPos,
  ];

  return {
    wingSkin: makeGeo(wingSkinPos, wingSkinCol, true),
    wingRibs: makeGeo(wingRibsPos),
    wingJoiner: makeGeo(wingJoinerPos),
    winglets: wingletPos.length > 0 ? makeGeo(wingletPos) : null,
    fuseSkin: makeGeo(fuseSkinPos, undefined, true),
    fuseFormers: makeGeo(fuseFormersPos),
    firewall: makeGeo(firewallPos),
    batteryTray: makeGeo(batteryTrayPos),
    tailSkin: tailSkinPos.length > 0 ? makeGeo(tailSkinPos, undefined, true) : null,
    tailRibs: tailRibsPos.length > 0 ? makeGeo(tailRibsPos) : null,
    vStab: vStabPos.length > 0 ? makeGeo(vStabPos, undefined, true) : null,
    booms: boomPos.length > 0 ? makeGeo(boomPos) : null,
    skinTriangles: new Float32Array(allSkin),
    skeletonTriangles: new Float32Array(allSkel),
  };
}
