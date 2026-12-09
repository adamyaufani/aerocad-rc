import * as THREE from 'three';
import type { Cowl3DConfig, PlaneConfig, PrintFilament } from '../types';
import {
  getCessnaDeckY,
  getFirewallX,
  getFuseDimsAtX,
  getFuselageStartX,
  getMotorBayLen,
  getMotorBoxLen,
  getThrustLineY,
  isCessnaKit,
} from '../geometry/fuselageShape';
import { getMotorSize } from '../hardware/componentSizes';

/** Filament densities in g/mm³ (kg/m³ × 1e-6). */
const FILAMENT_DENSITY_G_MM3: Record<PrintFilament, number> = {
  pla: 1.24e-3,
  petg: 1.27e-3,
};

export const DEFAULT_COWL_3D: Cowl3DConfig = {
  enabled: false,
  filament: 'petg',
  wallMm: 1.6,
  lengthMm: 0, // 0 = auto from motor / nose width
  overlapMm: 12,
  fitClearanceMm: 0.4,
  spinnerDiaMm: 0, // 0 = auto from motor diameter
  coolingVents: true,
  previewExploded: false,
};

export function isPrint3DCowl(cfg: PlaneConfig): boolean {
  return Boolean(cfg.propulsion.cowl3d?.enabled) && cfg.fuseWidth > 18 && cfg.fuseHeight > 18;
}

export interface Cowl3DSpec {
  cfg: Cowl3DConfig;
  hasNoseMotor: boolean;
  /** World X of the rear open rim (slips over the fuselage nose). */
  xBack: number;
  /** World X where the slip-fit collar ends and the forward taper begins. */
  xJoin: number;
  /** World X of the front nose face / tip. */
  xFront: number;
  /** Total axial length of the cowl (xBack − xFront, mm). */
  totalLenMm: number;
  /** Thrust-line / nose-tip centre Y (world Y). */
  yCentre: number;
  /** Front spinner opening diameter (mm, 0 for closed twin-wing nose cone). */
  spinnerDiaMm: number;
  /** Outer width at the rear rim (mm). */
  rearWidthMm: number;
  /** Outer height at the rear rim (mm). */
  rearHeightMm: number;
}

export interface Cowl3DMeshResult {
  spec: Cowl3DSpec;
  /** Raw world-aligned local triangles (x = world X, y = world Y, z = world Z), watertight closed 2-manifold. */
  localTriangles: Float32Array;
  /** Three.js BufferGeometry in world coordinates. */
  worldGeometry: THREE.BufferGeometry;
  volumeMm3: number;
  massG: number;
}

export function getCowl3DSpec(cfg: PlaneConfig): Cowl3DSpec | null {
  if (!isPrint3DCowl(cfg)) return null;
  const user = cfg.propulsion.cowl3d ?? {};
  const hasNoseMotor = cfg.propulsion.mode === 'single_tractor';
  const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);

  const wallMm = Math.min(2.8, Math.max(1.0, user.wallMm ?? DEFAULT_COWL_3D.wallMm));
  const overlapMm = Math.min(28, Math.max(6, user.overlapMm ?? DEFAULT_COWL_3D.overlapMm));
  const fitClearanceMm = Math.min(0.8, Math.max(0.15, user.fitClearanceMm ?? DEFAULT_COWL_3D.fitClearanceMm));
  const filament: PrintFilament = user.filament ?? DEFAULT_COWL_3D.filament;
  const coolingVents = user.coolingVents ?? DEFAULT_COWL_3D.coolingVents;
  const previewExploded = user.previewExploded ?? DEFAULT_COWL_3D.previewExploded;

  const xFw = getFirewallX(cfg);
  const xStart = getFuselageStartX(cfg);
  const bayLen = getMotorBayLen(cfg);
  const boxLen = getMotorBoxLen(cfg);

  // Slip-fit collar sits behind the nose join (or behind the firewall on motor-bay / motor-box kits)
  const xJoin = hasNoseMotor && (bayLen > 0 || boxLen > 0) ? xFw : xStart;
  const xBack = xJoin + overlapMm;
  const dBack = getFuseDimsAtX(cfg, xBack);

  const autoLen = hasNoseMotor
    ? bayLen > 0
      ? Math.max(bayLen + 6, motor.lengthMm + 8)
      : boxLen > 0
        ? Math.max(boxLen + 4, motor.lengthMm + 6)
        : Math.max(28, motor.lengthMm + 6)
    : Math.max(30, Math.min(70, Math.round(Math.max(dBack.w, dBack.h) * 0.58)));

  const lengthMm = Math.min(140, Math.max(18, user.lengthMm && user.lengthMm > 0 ? user.lengthMm : autoLen));
  const xFront = xJoin - lengthMm;

  const autoSpinner = hasNoseMotor ? Math.round(Math.max(20, motor.diaMm + 8)) : 0;
  const maxSpinner = Math.max(18, Math.min(dBack.w, dBack.h) * 0.72);
  const spinnerDiaMm = hasNoseMotor
    ? Math.min(maxSpinner, Math.max(14, user.spinnerDiaMm && user.spinnerDiaMm > 0 ? user.spinnerDiaMm : autoSpinner))
    : 0;

  const yCentre = getThrustLineY(cfg);

  return {
    cfg: {
      enabled: true,
      filament,
      wallMm,
      lengthMm,
      overlapMm,
      fitClearanceMm,
      spinnerDiaMm,
      coolingVents,
      previewExploded,
    },
    hasNoseMotor,
    xBack,
    xJoin,
    xFront,
    totalLenMm: xBack - xFront,
    yCentre,
    spinnerDiaMm,
    rearWidthMm: dBack.w + 2 * (fitClearanceMm + wallMm),
    rearHeightMm: dBack.h + 2 * (fitClearanceMm + wallMm),
  };
}

type P3 = [number, number, number];

function pushTri(buf: number[], a: P3, b: P3, c: P3) {
  buf.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function pushQuad(buf: number[], a: P3, b: P3, c: P3, d: P3) {
  pushTri(buf, a, b, c);
  pushTri(buf, a, c, d);
}

function computeTrianglesVolumeMm3(tris: Float32Array): number {
  let vol6 = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return Math.abs(vol6) / 6;
}

/**
 * Sample N points (z, y) around the fuselage nose contour at station `x`, expanded outward by `offsetMm`.
 * Follows the exact Cessna superellipse crown above deckY + rounded-corner box below, or oval/box for
 * other fuselage shapes. Points wind CCW in (z, y) starting at +Z (theta = 0 -> +Y -> -Z -> -Y).
 */
function sampleFuseRingZY(
  cfg: PlaneConfig,
  x: number,
  offsetMm: number,
  N: number,
): [number, number][] {
  const xClamped = Math.max(0, x);
  const d = getFuseDimsAtX(cfg, xClamped);
  const hw = Math.max(6, d.w / 2 + offsetMm);
  const hh = Math.max(6, d.h / 2 + offsetMm);
  const yBot = d.zc - hh;
  const yTop = d.zc + hh;
  const cessna = isCessnaKit(cfg);
  const deckY = cessna ? Math.min(yTop - 3, Math.max(yBot + 6, getCessnaDeckY(cfg))) : d.zc;

  const pts: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    if (cessna) {
      if (s >= 0) {
        // Upper crown: exact superellipse (e = 2 / 2.6) matching Cessna cowl formers & crown skins
        const e = 2 / 2.6;
        const rise = yTop - deckY;
        const z = hw * Math.sign(c) * Math.pow(Math.abs(c), e);
        const y = deckY + rise * Math.pow(Math.abs(s), e);
        pts.push([z, y]);
      } else {
        // Lower walls & belly: crisp flat sides & bottom with smooth rounded lower corners
        const e = 2 / 5.2;
        const drop = deckY - yBot;
        const z = hw * Math.sign(c) * Math.pow(Math.abs(c), e);
        const y = deckY - drop * Math.pow(Math.abs(s), e);
        pts.push([z, y]);
      }
    } else if (cfg.fuseShape === 'oval') {
      pts.push([hw * c, d.zc + hh * s]);
    } else {
      // Box / chamfer: rounded-corner squircle hugging the rectangular fuselage
      const e = 2 / 5.0;
      const z = hw * Math.sign(c) * Math.pow(Math.abs(c), e);
      const y = d.zc + hh * Math.sign(s) * Math.pow(Math.abs(s), e);
      pts.push([z, y]);
    }
  }
  return pts;
}

/** Sample N points (z, y) around a circle of radius `r` centred at `(0, yc)`. */
function sampleCircleZY(yc: number, r: number, N: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    pts.push([r * Math.cos(th), yc + r * Math.sin(th)]);
  }
  return pts;
}

/** Inset a closed CCW (z, y) polygon inward by `dist` along vertex miter/average normals. */
function insetRingZY(ring: [number, number][], dist: number): [number, number][] {
  const n = ring.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const pPrev = ring[(i - 1 + n) % n];
    const pCur = ring[i];
    const pNext = ring[(i + 1) % n];
    const e1z = pCur[0] - pPrev[0], e1y = pCur[1] - pPrev[1];
    const e2z = pNext[0] - pCur[0], e2y = pNext[1] - pCur[1];
    const l1 = Math.hypot(e1z, e1y) || 1;
    const l2 = Math.hypot(e2z, e2y) || 1;
    // CCW in (z, y) -> inward normal is (-dy, dz)
    const n1z = -e1y / l1, n1y = e1z / l1;
    const n2z = -e2y / l2, n2y = e2z / l2;
    let nz = n1z + n2z;
    let ny = n1y + n2y;
    const nl = Math.hypot(nz, ny) || 1;
    nz /= nl;
    ny /= nl;
    // Clamp miter factor so tight corners never fold over
    const dot = Math.max(0.5, nz * n1z + ny * n1y);
    const scale = Math.min(1.4, 1 / dot) * dist;
    out.push([pCur[0] + nz * scale, pCur[1] + ny * scale]);
  }
  return out;
}

/**
 * Build a 100% watertight, 3D-print-ready nose cowl (single-tractor) or aerodynamic nose cone
 * (twin-wing / no nose motor) hugging the exact fuselage nose contour.
 */
export function buildCowl3D(cfg: PlaneConfig): Cowl3DMeshResult | null {
  const spec = getCowl3DSpec(cfg);
  if (!spec) return null;

  const { wallMm, fitClearanceMm, filament, coolingVents } = spec.cfg;
  const { hasNoseMotor, xBack, xJoin, xFront, yCentre, spinnerDiaMm } = spec;

  const N = 64;
  const tris: number[] = [];

  // Reference fuselage cross-section at xJoin (inner face = fuse + fitClearanceMm, outer = + wallMm)
  const collarStations = 4;
  const noseStations = 18;

  const outerRings: P3[][] = [];
  const innerRings: P3[][] = [];

  // 1) Slip-fit rear overlap collar (xBack -> xJoin): follows the real fuselage taper
  for (let s = 0; s <= collarStations; s++) {
    const f = s / collarStations;
    const x = xBack + (xJoin - xBack) * f;
    const zyO = sampleFuseRingZY(cfg, x, fitClearanceMm + wallMm, N);
    const zyI = sampleFuseRingZY(cfg, x, fitClearanceMm, N);
    outerRings.push(zyO.map(([z, y]): P3 => [x, y, z]));
    innerRings.push(zyI.map(([z, y]): P3 => [x, y, z]));
  }

  const joinOZY = sampleFuseRingZY(cfg, xJoin, fitClearanceMm + wallMm, N);
  const joinRMin = Math.min(
    ...joinOZY.map(([z, y]) => Math.hypot(z, y - yCentre)),
  );

  if (hasNoseMotor) {
    // 2A) OPEN-FRONT MOTOR COWL: smooth loft from fuselage contour -> rounded nose face + spinner hole + twin cheek vents
    const frontWallMm = Math.min(3.2, Math.max(2.0, wallMm * 1.4));
    const rSpinner = spinnerDiaMm / 2;
    const rFrontO = Math.min(joinRMin * 0.94, Math.max(rSpinner + wallMm + 4.5, joinRMin * 0.68));
    const frontOZY = sampleCircleZY(yCentre, rFrontO, N);

    for (let s = 1; s <= noseStations; s++) {
      const t = s / noseStations;
      // Smooth Cessna-style nose loft: stays full near fuselage, curves gently into spinner face
      const ease = 1 - Math.pow(1 - t, 2.15);
      const xO = xJoin + (xFront - xJoin) * t;
      const xI = xJoin + (xFront + frontWallMm - xJoin) * t;
      const zyO: [number, number][] = [];
      for (let i = 0; i < N; i++) {
        const z = joinOZY[i][0] * (1 - ease) + frontOZY[i][0] * ease;
        const y = joinOZY[i][1] * (1 - ease) + frontOZY[i][1] * ease;
        zyO.push([z, y]);
      }
      const zyI = insetRingZY(zyO, wallMm);
      outerRings.push(zyO.map(([z, y]): P3 => [xO, y, z]));
      innerRings.push(zyI.map(([z, y]): P3 => [xI, y, z]));
    }

    // Emit outer & inner lofted walls (note: rings advance in -X, so CCW in (z,y) gives outward normals!)
    for (let s = 0; s < outerRings.length - 1; s++) {
      const A = outerRings[s], B = outerRings[s + 1];
      const AI = innerRings[s], BI = innerRings[s + 1];
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        pushQuad(tris, A[i], A[j], B[j], B[i]); // Outer wall (outward)
        pushQuad(tris, AI[i], BI[i], BI[j], AI[j]); // Inner wall (inward)
      }
    }

    // Rear open rim annulus at x = xBack (normal = +X, lies flat on Z = 0 in STL)
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushQuad(tris, outerRings[0][i], innerRings[0][i], innerRings[0][j], outerRings[0][j]);
    }

    // Front face holes: central spinner opening + optional Cessna-style twin cheek cooling intakes
    const holes2D: [number, number][][] = [];
    const lastO = outerRings[outerRings.length - 1];
    const lastI = innerRings[innerRings.length - 1];
    const rFrontI = Math.min(...lastI.map((p) => Math.hypot(p[2], p[1] - yCentre)));

    const safeSpinnerR = Math.min(rSpinner, Math.max(4, rFrontI - 2.2));
    const spinSegs = 32;
    const spinHole: [number, number][] = [];
    for (let k = 0; k < spinSegs; k++) {
      const a = (k / spinSegs) * Math.PI * 2;
      spinHole.push([safeSpinnerR * Math.cos(a), yCentre + safeSpinnerR * Math.sin(a)]);
    }
    holes2D.push(spinHole);

    if (coolingVents) {
      // Twin cheek cooling intakes flanking the spinner opening if radial room permits
      const radialRoom = rFrontI - safeSpinnerR;
      const ventR = Math.min(4.2, (radialRoom - 3.6) * 0.45);
      if (ventR >= 2.0) {
        const dist = safeSpinnerR + radialRoom * 0.52;
        for (const sgn of [-1, 1] as const) {
          const cz = sgn * dist * 0.88;
          const cy = yCentre - dist * 0.35;
          if (Math.hypot(cz, cy - yCentre) + ventR < rFrontI - 1.2 && Math.hypot(cz, cy - yCentre) - ventR > safeSpinnerR + 1.2) {
            const vh: [number, number][] = [];
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * Math.PI * 2;
              vh.push([cz + ventR * Math.cos(a), cy + ventR * 0.78 * Math.sin(a)]);
            }
            holes2D.push(vh);
          }
        }
      }
    }

    const triangulateFrontCap = (ring: P3[], xCoord: number, wantPosX: boolean) => {
      const contour = ring.map((p) => new THREE.Vector2(p[2], p[1]));
      const holeVecs = holes2D.map((h) => h.map(([z, y]) => new THREE.Vector2(z, y)));
      const allPts: P3[] = [...ring, ...holes2D.flatMap((h) => h.map(([z, y]): P3 => [xCoord, y, z]))];
      const faces = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
      for (const [ia, ib, ic] of faces) {
        const a = allPts[ia], b = allPts[ib], c = allPts[ic];
        const ux = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[1] - a[1], vz = c[2] - a[2];
        // Normal X component of (b - a) x (c - a) = uy * vz - uz * vy
        const nx = ux * vz - uz * vx;
        if ((wantPosX && nx > 0) || (!wantPosX && nx < 0)) {
          pushTri(tris, a, b, c);
        } else {
          pushTri(tris, a, c, b);
        }
      }
    };

    triangulateFrontCap(lastO, xFront, false); // Outer front face (normal = -X)
    triangulateFrontCap(lastI, xFront + frontWallMm, true); // Inner front bulkhead (normal = +X)

    // Connect hole barrels from xFront to xFront + frontWallMm (normals pointing into hole axis)
    for (const h of holes2D) {
      const m = h.length;
      for (let k = 0; k < m; k++) {
        const kn = (k + 1) % m;
        const a0: P3 = [xFront, h[k][1], h[k][0]];
        const b0: P3 = [xFront, h[kn][1], h[kn][0]];
        const a1: P3 = [xFront + frontWallMm, h[k][1], h[k][0]];
        const b1: P3 = [xFront + frontWallMm, h[kn][1], h[kn][0]];
        pushQuad(tris, a0, b0, b1, a1);
      }
    }
  } else {
    // 2B) CLOSED AERODYNAMIC NOSE CONE (twin-wing / no nose motor): smooth hollow ogive nose
    const tipWallMm = Math.max(wallMm, 2.0);
    const tipO = sampleCircleZY(yCentre, 3.2, N);
    const tipI = sampleCircleZY(yCentre, 1.4, N);

    for (let s = 1; s <= noseStations; s++) {
      const t = s / noseStations;
      // Elliptical ogive taper (full near fuselage, smooth rounded nose tip)
      const scale = Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.0)));
      const xO = xJoin + (xFront - xJoin) * t;
      const xI = xJoin + (xFront + tipWallMm - xJoin) * t;
      const zyO: [number, number][] = [];
      for (let i = 0; i < N; i++) {
        const z = tipO[i][0] + (joinOZY[i][0] - tipO[i][0]) * scale;
        const y = tipO[i][1] + (joinOZY[i][1] - tipO[i][1]) * scale;
        zyO.push([z, y]);
      }
      const zyI: [number, number][] =
        s === noseStations
          ? tipI
          : insetRingZY(zyO, wallMm).map(([z, y], i): [number, number] => {
              // Blend smoothly into tipI near the apex so the inner wall never self-intersects
              const b = Math.pow(t, 3);
              return [z * (1 - b) + tipI[i][0] * b, y * (1 - b) + tipI[i][1] * b];
            });
      outerRings.push(zyO.map(([z, y]): P3 => [xO, y, z]));
      innerRings.push(zyI.map(([z, y]): P3 => [xI, y, z]));
    }

    for (let s = 0; s < outerRings.length - 1; s++) {
      const A = outerRings[s], B = outerRings[s + 1];
      const AI = innerRings[s], BI = innerRings[s + 1];
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        pushQuad(tris, A[i], A[j], B[j], B[i]); // Outer wall (outward)
        pushQuad(tris, AI[i], BI[i], BI[j], AI[j]); // Inner wall (inward)
      }
    }

    // Rear open rim annulus at x = xBack (normal = +X)
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushQuad(tris, outerRings[0][i], innerRings[0][i], innerRings[0][j], outerRings[0][j]);
    }

    // Close nose apex caps cleanly (outer normal = -X, inner normal = +X)
    const lastO = outerRings[outerRings.length - 1];
    const lastI = innerRings[innerRings.length - 1];
    const apexO: P3 = [xFront - 0.6, yCentre, 0];
    const apexI: P3 = [xFront + tipWallMm, yCentre, 0];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushTri(tris, apexO, lastO[i], lastO[j]);
      pushTri(tris, apexI, lastI[j], lastI[i]);
    }
  }

  const localTriangles = new Float32Array(tris);
  const volumeMm3 = computeTrianglesVolumeMm3(localTriangles);
  const massG = volumeMm3 * FILAMENT_DENSITY_G_MM3[filament];

  const worldGeometry = new THREE.BufferGeometry();
  worldGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(localTriangles), 3));
  worldGeometry.computeVertexNormals();

  return { spec, localTriangles, worldGeometry, volumeMm3, massG };
}

/**
 * Generate a print-ready Binary STL for the 3D-printed nose cowl / nose cone.
 * Oriented upright on the build plate: rear open rim flat on Z = 0, nose tapering up along +Z
 * for 100% support-free PLA / PETG printing.
 */
export function generateCowl3DSTL(cfg: PlaneConfig): ArrayBuffer | null {
  const built = buildCowl3D(cfg);
  if (!built) return null;

  const { localTriangles: src, spec } = built;
  const triCount = Math.floor(src.length / 9);
  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);

  const kind = spec.hasNoseMotor ? 'Cowl' : 'NoseCone';
  const header = `AeroCAD 3D-Print ${kind} (${spec.cfg.filament.toUpperCase()} ${spec.cfg.wallMm}mm) ${cfg.name}`;
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  // Map world (x = aft, y = up, z = span) -> Slicer Z-up build plate:
  //   X = z, Y = y - yCentre, Z = xBack - x
  // Determinant of [[0,0,1],[0,1,0],[-1,0,0]] = +1 (preserves outward normals!),
  // and the rear open rim (x = xBack) lies dead flat on Z = 0!
  const { xBack, yCentre } = spec;
  for (let i = 0; i + 8 < src.length; i += 9) {
    const ax = src[i + 2], ay = src[i + 1] - yCentre, az = xBack - src[i];
    const bx = src[i + 5], by = src[i + 4] - yCentre, bz = xBack - src[i + 3];
    const cx = src[i + 8], cy = src[i + 7] - yCentre, cz = xBack - src[i + 6];

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;

    view.setFloat32(offset, ax, true); offset += 4;
    view.setFloat32(offset, ay, true); offset += 4;
    view.setFloat32(offset, az, true); offset += 4;

    view.setFloat32(offset, bx, true); offset += 4;
    view.setFloat32(offset, by, true); offset += 4;
    view.setFloat32(offset, bz, true); offset += 4;

    view.setFloat32(offset, cx, true); offset += 4;
    view.setFloat32(offset, cy, true); offset += 4;
    view.setFloat32(offset, cz, true); offset += 4;

    view.setUint16(offset, 0, true); offset += 2;
  }

  return buf;
}
