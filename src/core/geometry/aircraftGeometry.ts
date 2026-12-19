import { frameAtX, frameSection, getFuseFrame } from './fuseFrame';
import * as THREE from 'three';
import { getWindshieldShape, windshieldSkinCapY } from './windshield';
import { getMaterial } from '../materials/materials';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlaneConfig } from '../types';
import { generateAirfoil, generateWingAirfoil, getAirfoilMidAndHeightAt, type AirfoilProfile } from '../airfoil/naca';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength, getWingFairingXs } from './fuselageShape';
import {
  TWIN_BOOM_RADIUS,
  airfoilPointToWorld,
  getFormerPoly2D,
  getTipExtMm,
  getTipPlateLine,
  getTipStation,
  getTwinBoomZ,
  getWingStation3D,
  getWingletStation,
  tipPointToWorld,
  tipSkinY,
  wingletProfile,
} from './stations';

export {
  TWIN_BOOM_RADIUS,
  airfoilPointToWorld,
  getControlSurfaceSpanU,
  getWingSurfaceZones,
  getFormerPoly2D,
  getTipExtMm,
  getTwinBoomZ,
  getWingRibU,
  getWingStation3D,
} from './stations';
import type { WingStressResult } from '../structure/wingStress';
import { computeModel } from '../model';
import { getBuildStyle } from '../buildStyle';
import { getTurtleDeckPlan } from '../parts/fuseSheets';
import {
  FIN_DORSAL_T,
  finStation,
  getTailFrame,
  spanStations,
  stabStation,
} from './tailPlanform';
import {
  buildPartsGeometry,
  buildStickParts,
  buildSticksGeometry,
  buildStructuralParts,
  TAIL_KINDS,
  type PartKind,
  type StickPart,
  type StructuralPart,
} from '../parts/structuralParts';

export interface PartMeshItem {
  part: StructuralPart;
  geometry: THREE.BufferGeometry;
}

export interface StickMeshItem {
  stick: StickPart;
  geometry: THREE.BufferGeometry;
}

export interface AircraftMeshes {
  wingSkin: THREE.BufferGeometry;
  winglets: THREE.BufferGeometry | null;
  fuseSkin: THREE.BufferGeometry;
  tailSkin: THREE.BufferGeometry | null;
  tailRibs: THREE.BufferGeometry | null;
  vStab: THREE.BufferGeometry | null;   // vertical fin(s), flat sheet
  booms: THREE.BufferGeometry | null;   // twin carbon tail booms
  struts: THREE.BufferGeometry | null;  // bush-plane wing struts (external, always shown)
  /** Individual structural parts (ribs, formers, firewall, trays, joiner, built-up tail), extruded once. */
  partMeshes: PartMeshItem[];
  /** Individual internal strip stock (LE/TE strips, longerons), built once. */
  stickMeshes: StickMeshItem[];
  // Raw triangle buffer for direct Binary STL export
  skinTriangles: Float32Array;
  skeletonTriangles: Float32Array;
}

function concatFloat32(arrays: (Float32Array | number[])[]): Float32Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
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
  const foil = generateWingAirfoil(cfg, 40);
  const foilSym = generateAirfoil('0012', 24);

  const wingSkinPos: number[] = [];
  const wingSkinCol: number[] = [];
  const wingletPos: number[] = [];
  const fuseSkinPos: number[] = [];
  const tailSkinPos: number[] = [];
  const tailRibsPos: number[] = [];
  const vStabPos: number[] = [];
  const boomPos: number[] = [];

  // 1. WING SKIN (with Stress Heatmap vertex colors & optional Wing Flex)
  // Ribbed wing root → tip rib (u = 1), then the rounded tip piece outboard of it (getTipStation)
  const tipSegs = getTipExtMm(cfg) > 0 ? 12 : 0;
  const tipFrac = (k: number) => (k <= 24 ? 0 : Math.sin((Math.PI / 2) * ((k - 24) / tipSegs)));
  const wingStation = (k: number, side: -1 | 1) =>
    k <= 24 ? getWingStation3D(cfg, k / 24, side, stress, applyFlex) : getTipStation(cfg, tipFrac(k), side, stress, applyFlex);
  // Tip sections: built-up covering closes onto the kit's base plate (tipSkinY)
  const plate = getTipPlateLine(cfg);
  const nUp = foil.upper.length;
  const sectionPts = (k: number, st: ReturnType<typeof getWingStation3D>) =>
    foil.loop.map(([fx, fy], i) =>
      k <= 24
        ? airfoilPointToWorld(fx, fy, st)
        : tipPointToWorld(cfg, st, st.xLE + fx * st.chord, tipSkinY(plate, st, tipFrac(k), fx, fy, i < nUp))
    );
  for (const side of [-1, 1] as const) {
    for (let s = 0; s < 24 + tipSegs; s++) {
      const st0 = wingStation(s, side);
      const st1 = wingStation(s + 1, side);
      const col0 = stressToRGB(st0.stressRatio);
      const col1 = stressToRGB(st1.stressRatio);

      const pts0 = sectionPts(s, st0);
      const pts1 = sectionPts(s + 1, st1);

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
    const stTip = wingStation(24 + tipSegs, side);
    const colTip = stressToRGB(stTip.stressRatio);
    const N = foil.upper.length - 1;
    const kEnd = 24 + tipSegs;
    const ptEnd = (fx: number, fy: number, upper: boolean) =>
      kEnd <= 24
        ? airfoilPointToWorld(fx, fy, stTip)
        : tipPointToWorld(cfg, stTip, stTip.xLE + fx * stTip.chord, tipSkinY(plate, stTip, 1, fx, fy, upper));
    const up = foil.upper.map(([fx, fy]) => ptEnd(fx, fy, true));
    const lo = foil.lower.map(([fx, fy]) => ptEnd(fx, fy, false));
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

  // 2–3. STRUCTURAL SHEET PARTS (ribs, joiner, formers, firewall, battery tray)
  // Built from the same part definitions as the cutting templates and W&B.
  // Flexed (stress view) parts are a one-off build; otherwise reuse the shared model
  const parts = applyFlex ? buildStructuralParts(cfg, { stress, applyFlex }) : computeModel(cfg).parts;
  const ofKind = (...kinds: PartKind[]) => parts.filter((p) => kinds.includes(p.kind));

  // 4. WINGLETS (for Plank & Swept Flying Wing)
  if (cfg.hasWinglets && cfg.wingletHeight > 10) {
    for (const side of [-1, 1] as const) {
      const wl = getWingletStation(cfg);
      const st = getWingStation3D(cfg, wl.u, side, stress, applyFlex);
      const t = getMaterial(cfg.materials.tail).thicknessMm;
      const prof = wingletProfile(cfg, st); // counter-clockwise in (x, y)
      // Mid-plane against the rib's outer face (getWingletStation), as the kit part
      const zW = side * wl.planeZ;
      const zA = zW - t / 2;
      const zB = zW + t / 2;
      const A = prof.map(([x, y]): [number, number, number] => [x, y, zA]);
      const Bv = prof.map(([x, y]): [number, number, number] => [x, y, zB]);
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(prof.map(([x, y]) => new THREE.Vector2(x, y)), [])) {
        const ccw = (prof[j][0] - prof[i][0]) * (prof[k][1] - prof[i][1]) - (prof[j][1] - prof[i][1]) * (prof[k][0] - prof[i][0]) > 0;
        const [p, q] = ccw ? [j, k] : [k, j];
        pushTri(wingletPos, A[i], A[p], A[q]);
        pushTri(wingletPos, Bv[i], Bv[q], Bv[p]);
      }
      for (let i = 0; i < prof.length; i++) {
        const n = (i + 1) % prof.length;
        pushQuad(wingletPos, A[i], Bv[i], Bv[n], A[n]);
      }
    }
  }

  // 5. FUSELAGE SKIN
  const podLen = getFuselagePodLength(cfg);

  // Fuselage skin lofting.
  // Built-up: covering film is stretched straight between formers/longerons, so loft through the
  // physical former stations (skin hugs the skeleton). Hybrid/foam: the skin is a smooth shell, so
  // sample the body densely to keep the nose bulb and tail cone as continuous curves.
  const SMOOTH_SKIN_STATIONS = 48;
  // Turtle deck: the film runs from the box's top edges over the stringers and flat across the top. Its
  // front is a step (stations just ahead of and at its start); it runs out at the fin.
  const deck = getBuildStyle(cfg) === 'builtup' ? getTurtleDeckPlan(cfg) : null;
  // Cessna copies: the skin sinks under the clear windshield (and follows the cowl crown ahead of it),
  // sampled densely across the windshield bay so the glass always shows
  const windshield = getWindshieldShape(cfg);
  const wsXs: number[] = [];
  if (windshield) {
    const x1 = Math.max(...windshield.top.map((p) => p.x));
    wsXs.push(windshield.xCrown0, windshield.x0 - 0.01);
    for (let x = windshield.x0; x < x1; x += 4) wsXs.push(x);
    wsXs.push(x1);
  }
  const skinXs = [
    ...new Set([
      ...(getBuildStyle(cfg) === 'builtup'
        ? [...getFormerStationsX(cfg), ...getWingFairingXs(cfg), ...(deck ? [deck.x0 - 0.01, deck.x0, deck.x1] : [])]
        : Array.from({ length: SMOOTH_SKIN_STATIONS + 1 }, (_, i) => (i / SMOOTH_SKIN_STATIONS) * podLen)),
      ...wsXs,
    ]),
  ].sort((a, b) => a - b);
  const fuseFrame = getFuseFrame(cfg);
  const skinStations: { x: number; zc: number; poly3: [number, number, number][] }[] = [];
  for (const x of skinXs) {
    const dims = getFuseDimsAtX(cfg, x);
    // Frame fuselage: rounded bottom caps all along, top caps faired in behind the cabin (same point count)
    let poly2 = fuseFrame
      ? frameSection(dims.w, dims.h, dims.zc, frameAtX(cfg, x, fuseFrame))
      : getFormerPoly2D(dims.w, dims.h, dims.zc, cfg.fuseShape);
    if (deck) {
      // Box corners: [-hw, top], [hw, top], [hw, bot], [-hw, bot] → the deck goes between the top two
      const on = x >= deck.x0 && x <= deck.x1;
      const yTop = dims.zc + dims.h / 2;
      const y = on ? deck.baseAt(x) + deck.heightAt(x) : yTop;
      const th = deck.topHalfAt(x);
      poly2 = [poly2[0], [-th, y], [th, y], ...poly2.slice(1)];
    }
    // Windshield: every edge split the same way at every station (rings keep one point count), so the
    // skin can bend under the glass and over the crown
    if (windshield) {
      const K = 8;
      poly2 = poly2.flatMap((p, i) => {
        const q = poly2[(i + 1) % poly2.length];
        return Array.from({ length: K }, (_, k): [number, number] => [p[0] + ((q[0] - p[0]) * k) / K, p[1] + ((q[1] - p[1]) * k) / K]);
      });
    }
    const poly3 = poly2.map(([pz, py]) => {
      const cap = windshield ? windshieldSkinCapY(windshield, x, pz) : null;
      return [x, cap === null ? py : Math.min(py, cap), pz] as [number, number, number];
    });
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
  const lastDims = getFuseDimsAtX(cfg, podLen);

  // 7. TAIL (H-Stab + V-Stab, or center Fin for Delta/Plank)
  const tf = getTailFrame(cfg);
  const { hZ, hY, hX, hHalf, c0, c1 } = tf;
  void lastDims;
  // Tail cut as flat parts (built-up lattice, or foam sheets): no airfoil skin or ribs drawn here
  const builtupTail = parts.some((p) => TAIL_KINDS.includes(p.kind));

  if (tf.hasStab && !builtupTail) {
    const uRh = tf.stabRoundU;
    const hUs = spanStations(8, uRh, 10);
    const isVTail = tf.tailType === 'v_tail';
    const sinV = isVTail ? Math.sin(tf.vTailAngleRad) : 0;
    const cosV = isVTail ? Math.cos(tf.vTailAngleRad) : 1;
    const spanHalf = isVTail ? hHalf / Math.max(0.5, cosV) : hHalf;
    const hSection = (u: number, side: -1 | 1) => {
      const { xLE, chord: c } = stabStation(tf, u);
      const s = u * spanHalf;
      return foilSym.loop.map(([fx, fy]) => {
        const yOff = fy * c;
        return [
          xLE + fx * c,
          hY + s * sinV + yOff * cosV,
          side * (s * cosV - yOff * sinV),
        ] as [number, number, number];
      });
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
    if (!isVTail) {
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
  }

  // Vertical Stabilizer(s): vertical rudder hinge line, dorsal fillet at the root, rounded top.
  if (tf.hasFin && !builtupTail) {
    const dorsalH = FIN_DORSAL_T;
    const vTs = [0, 0.04, 0.09, 0.15, 0.22, ...spanStations(8, tf.finRoundT, 10).filter((t) => t > dorsalH)];
    if (!vTs.includes(dorsalH)) vTs.splice(5, 0, dorsalH);

    for (const zOff of tf.finZ) {
      const ring = (t: number) => {
        const { xLE, chord: c, thickRef } = finStation(cfg, tf, t);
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

  // Build each structural part geometry ONCE (reused by 3D clickable viewport & Binary STL export)
  const partMeshes: PartMeshItem[] = parts
    .filter((part) => part.kind !== 'wing_skin')
    .map((part) => ({
      part,
      geometry: buildPartsGeometry([part]),
    }));

  // Built-up tail film covering plates (outline without lattice openings)
  const tailParts = ofKind(...TAIL_KINDS);
  const tailCoverGeo = tailParts.length
    ? buildPartsGeometry(tailParts.map((p) => ({ ...p, holes: [], thicknessMm: p.thicknessMm + 0.4 })))
    : null;

  const sticks = applyFlex ? buildStickParts(cfg, { stress, applyFlex }) : computeModel(cfg).sticks;
  const strutSticks = sticks.filter((s) => s.kind === 'strut');
  const strutGeo = strutSticks.length ? buildSticksGeometry(strutSticks) : null;
  const stickMeshes: StickMeshItem[] = sticks
    .filter((s) => s.kind !== 'strut')
    .map((stick) => ({ stick, geometry: buildSticksGeometry([stick]) }));

  const posArr = (g: THREE.BufferGeometry) => g.getAttribute('position').array as Float32Array;

  // Combine STL triangle arrays directly into Float32Arrays (no intermediate JS array copies)
  const skinChunks: (Float32Array | number[])[] = [wingSkinPos, wingletPos, fuseSkinPos, tailSkinPos];
  if (tailCoverGeo) skinChunks.push(posArr(tailCoverGeo));

  const skelChunks: (Float32Array | number[])[] = [
    ...partMeshes.map((m) => posArr(m.geometry)),
    tailRibsPos,
    vStabPos,
    boomPos,
    ...stickMeshes.map((m) => posArr(m.geometry)),
  ];
  if (strutGeo) skelChunks.push(posArr(strutGeo));

  return {
    wingSkin: makeGeo(wingSkinPos, wingSkinCol, true),
    winglets: wingletPos.length > 0 ? makeGeo(wingletPos) : null,
    fuseSkin: makeGeo(fuseSkinPos, undefined, true),
    tailSkin: tailCoverGeo ?? (tailSkinPos.length > 0 ? makeGeo(tailSkinPos, undefined, true) : null),
    tailRibs: tailRibsPos.length > 0 ? makeGeo(tailRibsPos) : null,
    vStab: vStabPos.length > 0 ? makeGeo(vStabPos, undefined, true) : null,
    booms: boomPos.length > 0 ? makeGeo(boomPos) : null,
    struts: strutGeo,
    partMeshes,
    stickMeshes,
    skinTriangles: concatFloat32(skinChunks),
    skeletonTriangles: concatFloat32(skelChunks),
  };
}
