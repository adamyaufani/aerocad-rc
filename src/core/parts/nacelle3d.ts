import * as THREE from 'three';
import type { Nacelle3DConfig, NacelleMountPattern, NacelleProfile, PlaneConfig, PrintFilament } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getEscSize, getMotorSize } from '../hardware/componentSizes';
import { getWingRootU, getWingStation3D } from '../geometry/stations';
import { ribMatrix } from './frames';
import { getTwinNacelle } from './nacelle';

/** Filament densities in g/mm³ (kg/m³ × 1e-6). */
const FILAMENT_DENSITY_G_MM3: Record<PrintFilament, number> = {
  pla: 1.24e-3,
  petg: 1.27e-3,
};

export const DEFAULT_NACELLE_3D: Nacelle3DConfig = {
  profile: 'round',
  filament: 'pla',
  mountPattern: 'universal',
  wallMm: 1.4,
  firewallMm: 4.0,
  noseDiaMm: 0,
  bodyDiaMm: 0,
  aftFairingMm: 75,
  fitClearanceMm: 0.4,
  coolingVents: 4,
  downthrustDeg: 2.0,
  outthrustDeg: 1.5,
};

export interface ResolvedMountSpec {
  pattern: NacelleMountPattern;
  isUniversal: boolean;
  spacingMinMm: number;
  spacingMaxMm: number;
  spacingA: number;
  spacingB: number;
  holeDiaMm: number;
  shaftClearMm: number;
  label: string;
}

/** Resolve motor mount bolt holes / universal radial slots based on pattern and motor size. */
export function resolveNacelleMount(pattern: NacelleMountPattern, motorWeightG: number, motor: ReturnType<typeof getMotorSize>): ResolvedMountSpec {
  if (pattern === '12x12') {
    return { pattern, isUniversal: false, spacingMinMm: 12, spacingMaxMm: 12, spacingA: 12, spacingB: 12, holeDiaMm: 2.4, shaftClearMm: 6, label: '12×12 mm M2 (1404–1804)' };
  }
  if (pattern === '16x16') {
    return { pattern, isUniversal: false, spacingMinMm: 16, spacingMaxMm: 16, spacingA: 16, spacingB: 16, holeDiaMm: 3.3, shaftClearMm: 8, label: '16×16 mm M3 (2207 / 2306 / 2205)' };
  }
  if (pattern === '16x19') {
    return { pattern, isUniversal: false, spacingMinMm: 16, spacingMaxMm: 19, spacingA: 16, spacingB: 19, holeDiaMm: 3.3, shaftClearMm: 8, label: '16×19 mm M3 (2212 / 2216)' };
  }
  if (pattern === '19x25') {
    return { pattern, isUniversal: false, spacingMinMm: 19, spacingMaxMm: 25, spacingA: 19, spacingB: 25, holeDiaMm: 3.3, shaftClearMm: 10, label: '19×25 mm M3 (2814 / 2826)' };
  }
  if (pattern === '25x30') {
    return { pattern, isUniversal: false, spacingMinMm: 25, spacingMaxMm: 30, spacingA: 25, spacingB: 30, holeDiaMm: 3.4, shaftClearMm: 12, label: '25×30 mm M3 (3536 / 3542)' };
  }
  // Universal radial slots auto-scaled to the aircraft's motor weight class
  if (motorWeightG <= 25) {
    return { pattern: 'universal', isUniversal: true, spacingMinMm: 12, spacingMaxMm: 19, spacingA: 12, spacingB: 19, holeDiaMm: 2.6, shaftClearMm: 6, label: 'Universal Slot 12–19 mm (1404 / 1806 / 2207)' };
  }
  if (motorWeightG <= 115) {
    return { pattern: 'universal', isUniversal: true, spacingMinMm: 16, spacingMaxMm: 25, spacingA: 16, spacingB: 25, holeDiaMm: 3.3, shaftClearMm: 8, label: 'Universal Slot 16–25 mm M3 (2207 / 2212 / 2814)' };
  }
  if (motorWeightG <= 220) {
    return { pattern: 'universal', isUniversal: true, spacingMinMm: 16, spacingMaxMm: 30, spacingA: 16, spacingB: 30, holeDiaMm: 3.4, shaftClearMm: 10, label: 'Universal Slot 16–30 mm M3 (2207–3542)' };
  }
  return {
    pattern: 'universal',
    isUniversal: true,
    spacingMinMm: Math.min(25, motor.mount.spacingA),
    spacingMaxMm: Math.max(35, motor.mount.spacingB),
    spacingA: Math.min(25, motor.mount.spacingA),
    spacingB: Math.max(35, motor.mount.spacingB),
    holeDiaMm: 4.3,
    shaftClearMm: Math.max(12, motor.mount.shaftClearMm),
    label: `Universal Slot ${Math.min(25, motor.mount.spacingA)}–${Math.max(35, motor.mount.spacingB)} mm M4 (42xx+)`,
  };
}

export interface ResolvedNacelle3D {
  cfg: Nacelle3DConfig;
  /** Spanwise station of nacelle centre on right wing (+Z, mm). */
  zc: number;
  /** World X of the firewall front face (mm). */
  xFw: number;
  /** World Y of the nacelle centreline at the wing LE (mm). */
  yMid: number;
  /** Distance from firewall front face (local x = 0) to wing LE (mm). */
  leadMm: number;
  /** Resolved outer nose diameter/width at firewall (mm). */
  noseDiaMm: number;
  /** Resolved outer body diameter/width at wing LE (mm). */
  bodyDiaMm: number;
  /** Total length from firewall front face to rear fairing tip (mm). */
  totalLenMm: number;
  /** Local wing chord at nacelle span station (mm). */
  wingChordMm: number;
  /** Wing max thickness at nacelle span station (mm). */
  wingThickMm: number;
  /** Airfoil LE-relative vertical midpoint offset at nacelle station (mm). */
  wingMidZFrac: number;
  /** Local wing station used to build the airfoil saddle. */
  wingStation: ReturnType<typeof getWingStation3D>;
  /** Motor size spec (for bolt pattern & shaft hole). */
  motor: ReturnType<typeof getMotorSize>;
  /** Resolved motor mount bolt/slot spec. */
  mount: ResolvedMountSpec;
}

/** True when this aircraft uses 3D-printed twin-wing nacelles instead of plywood boxes. */
export function isPrint3DNacelle(cfg: PlaneConfig): boolean {
  return cfg.propulsion.mode === 'twin_wing' && cfg.propulsion.nacelleStyle === 'print3d';
}

/** Resolve all dimensions and placement of the 3D-printed twin-motor nacelle. */
export function resolveNacelle3D(cfg: PlaneConfig): ResolvedNacelle3D | null {
  if (!isPrint3DNacelle(cfg)) return null;
  const base = getTwinNacelle(cfg);
  const motor = getMotorSize(cfg.propulsion.motorWeightG);
  const esc = getEscSize(cfg.electronics.esc.weightG);
  const halfSpan = Math.max(1, cfg.wingspan / 2);
  const zRoot = getWingRootU(cfg) * halfSpan;
  const zc = base ? base.zc : Math.min(halfSpan * 0.85, Math.max(zRoot + cfg.propulsion.propDiaMm / 2 + 12, cfg.propulsion.twinSpanRatio * halfSpan));
  const u = Math.min(0.95, zc / halfSpan);
  const st = getWingStation3D(cfg, u, 1, null, false);
  const foil = generateAirfoil(cfg.airfoil, 32);

  // Measure actual airfoil max thickness at nacelle station
  let maxThickFrac = 0.12;
  let midSum = 0;
  let midCount = 0;
  for (let i = 1; i <= 10; i++) {
    const fx = i * 0.08;
    const m = getAirfoilMidAndHeightAt(foil, fx);
    if (m.thickness > maxThickFrac) maxThickFrac = m.thickness;
    if (fx <= 0.4) {
      midSum += m.midZ;
      midCount++;
    }
  }
  const wingThickMm = maxThickFrac * st.chord;
  const wingMidZFrac = midCount > 0 ? midSum / midCount : 0;

  const user = cfg.propulsion.nacelle3d ?? {};
  const wallMm = Math.min(2.6, Math.max(0.8, user.wallMm ?? DEFAULT_NACELLE_3D.wallMm));
  const firewallMm = Math.min(6.0, Math.max(2.5, user.firewallMm ?? DEFAULT_NACELLE_3D.firewallMm));
  const profile: NacelleProfile = user.profile ?? DEFAULT_NACELLE_3D.profile;
  const filament: PrintFilament = user.filament ?? DEFAULT_NACELLE_3D.filament;
  const mountPattern: NacelleMountPattern = user.mountPattern ?? DEFAULT_NACELLE_3D.mountPattern;
  const mount = resolveNacelleMount(mountPattern, cfg.propulsion.motorWeightG, motor);
  const fitClearanceMm = Math.min(1.5, Math.max(0.1, user.fitClearanceMm ?? DEFAULT_NACELLE_3D.fitClearanceMm));
  const coolingVents = user.coolingVents ?? DEFAULT_NACELLE_3D.coolingVents;
  const downthrustDeg = Math.min(6, Math.max(-2, user.downthrustDeg ?? DEFAULT_NACELLE_3D.downthrustDeg));
  const outthrustDeg = Math.min(6, Math.max(0, user.outthrustDeg ?? DEFAULT_NACELLE_3D.outthrustDeg));

  const ovalFactor = profile === 'oval' ? 0.88 : 1;
  const minBoltSpan = Math.ceil((mount.spacingMaxMm + mount.holeDiaMm + 3.6) / ovalFactor + 2 * wallMm + 1.5);
  const autoNoseDia = Math.round(Math.max(motor.diaMm + 6, minBoltSpan, esc.heightMm + 2 * wallMm + 3));
  const noseDiaMm = user.noseDiaMm && user.noseDiaMm > 0 ? Math.max(minBoltSpan, user.noseDiaMm) : autoNoseDia;

  // Body diameter at wing LE must wrap cleanly above & below the airfoil with full wall thickness
  const minBodyForWing = Math.ceil(wingThickMm + 2 * (wallMm + fitClearanceMm + 3.5));
  const autoBodyDia = Math.round(Math.max(noseDiaMm + 4, minBodyForWing));
  const bodyDiaMm = user.bodyDiaMm && user.bodyDiaMm > 0 ? Math.max(minBodyForWing, user.bodyDiaMm) : autoBodyDia;

  const leadMm = base ? base.lead : Math.max(motor.lengthMm * 0.5 + 14, cfg.propulsion.twinLeadMm ?? Math.max(40, esc.lengthMm + firewallMm + 6));
  const maxAft = Math.max(40, Math.round(st.chord * 1.15));
  const aftFairingMm = Math.min(maxAft, Math.max(20, user.aftFairingMm ?? Math.min(maxAft, Math.round(st.chord * 0.45))));

  const xFw = st.xLE - leadMm;
  const yc = getAirfoilMidAndHeightAt(foil, 0.1).midZ * st.chord;
  const yMid = new THREE.Vector3(0, yc, 0).applyMatrix4(ribMatrix(st)).y;

  return {
    cfg: {
      profile,
      filament,
      mountPattern,
      wallMm,
      firewallMm,
      noseDiaMm,
      bodyDiaMm,
      aftFairingMm,
      fitClearanceMm,
      coolingVents,
      downthrustDeg,
      outthrustDeg,
    },
    zc,
    xFw,
    yMid,
    leadMm,
    noseDiaMm,
    bodyDiaMm,
    totalLenMm: leadMm + aftFairingMm,
    wingChordMm: st.chord,
    wingThickMm,
    wingMidZFrac,
    wingStation: st,
    motor,
    mount,
  };
}

type P3 = [number, number, number];

/** Profile-shaped (z, y) point at angle theta in [0, 2π). theta=0 -> +Z, theta=π/2 -> +Y. */
function profileZY(theta: number, rx: number, ry: number, profile: NacelleProfile): [number, number] {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  if (profile === 'oval') {
    return [rx * 0.88 * c, ry * 1.12 * s];
  }
  if (profile === 'squircle') {
    // Superellipse exponent n = 3.6: smooth rounded box with strong corner stiffness
    const p = 2 / 3.6;
    return [rx * Math.sign(c) * Math.abs(c) ** p, ry * Math.sign(s) * Math.abs(s) ** p];
  }
  return [rx * c, ry * s];
}

function pushTri(buf: number[], a: P3, b: P3, c: P3) {
  buf.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function pushQuad(buf: number[], a: P3, b: P3, c: P3, d: P3) {
  pushTri(buf, a, b, c);
  pushTri(buf, a, c, d);
}

/** Smooth 0..1 ease-out curve. */
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/** Smooth 0..1 S-curve. */
const smoothstep = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** Exact closed-mesh signed volume (mm³) via tetrahedra from origin. */
export function computeTrianglesVolumeMm3(tris: Float32Array): number {
  let vol6 = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  return Math.abs(vol6) / 6;
}

export interface Nacelle3DMeshResult {
  /** Resolved geometry specifications. */
  spec: ResolvedNacelle3D;
  /** Watertight triangles in nacelle-local coordinates (x=0 firewall front -> +X aft, +Y up, +Z span). */
  localTriangles: Float32Array;
  /** Ready-to-render Three.js BufferGeometry placed in aircraft world coordinates. */
  worldGeometry: THREE.BufferGeometry;
  /** Exact mesh volume (mm³). */
  volumeMm3: number;
  /** Estimated printed mass per nacelle (grams) at 100% solid shell (thin-wall PLA/PETG). */
  massG: number;
}

/**
 * Build a watertight, closed-manifold 3D-printed twin-motor nacelle mesh wrapping the wing LE.
 *
 * Topology (guaranteed degree-2 manifold edges):
 *  - x = 0 .. fwT: Solid perforated firewall (motor bolt pattern + shaft hole + cooling vents)
 *  - x = fwT .. leadMm: Hollow aerodynamic ESC bay shell (outer ring + inner ring)
 *  - x = leadMm .. totalLenMm: Split seamlessly at the wing LE equator into Upper Hood + Lower Belly
 *    fairings whose open inner mouth tracks the exact local NACA airfoil upper & lower surfaces!
 */
export function buildNacelle3D(cfg: PlaneConfig, side: 1 | -1): Nacelle3DMeshResult | null {
  const spec = resolveNacelle3D(cfg);
  if (!spec) return null;

  const { profile, filament, wallMm, firewallMm, noseDiaMm, bodyDiaMm, aftFairingMm, fitClearanceMm, coolingVents } = spec.cfg;
  const foil = generateAirfoil(cfg.airfoil, 32);

  // N must be divisible by 4 so indices 0 (+Z) and N/2 (-Z) sit exactly on the horizontal equator!
  const N = 48;
  const HALF = N / 2; // 24

  const rNose = noseDiaMm / 2;
  const rBody = bodyDiaMm / 2;
  const lead = spec.leadMm;
  const fwT = Math.min(firewallMm, lead * 0.4);

  const outerRadiusAt = (x: number) => {
    const t = Math.min(1, Math.max(0, x / Math.max(1, lead)));
    return rNose + (rBody - rNose) * easeOut(t);
  };

  const makeRing = (x: number, r: number): P3[] => {
    const ring: P3[] = [];
    for (let i = 0; i < N; i++) {
      const th = (i / N) * Math.PI * 2;
      const [z, y] = profileZY(th, r, r, profile);
      ring.push([x, y, z]);
    }
    return ring;
  };

  const tris: number[] = [];

  // -------------------------------------------------------------------------
  // 1. FRONT FIREWALL (x = 0 .. fwT) with motor bolt holes, shaft hole & cooling vents
  // -------------------------------------------------------------------------
  const ringO0 = makeRing(0, outerRadiusAt(0));
  const ringO1 = makeRing(fwT, outerRadiusAt(fwT));
  const rIn1 = Math.max(6, outerRadiusAt(fwT) - wallMm);
  const ringI1 = makeRing(fwT, rIn1);

  // Outer wall of firewall plate (x = 0 -> fwT)
  // Note: as i increases (theta: 0 -> π/2), (+Z -> +Y). Cross(dTheta, +X) points OUTWARD!
  // Let's verify: at theta=0, pos=(0,0,r), dTheta=(0,+1,0), +X=(1,0,0).
  // (b-a) = (0,1,0), (c-a) = (1,0,0) -> (0,1,0)×(1,0,0) = (0,0,-1) INWARD!
  // So outward winding for outer tube from x0 to x1 is: (O0[i], O1[i], O1[j], O0[j])!
  // Check: (O1[i]-O0[i]) = (+1,0,0), (O0[j]-O0[i]) = (0,+1,0) -> (+1,0,0)×(0,+1,0) = (0,0,+1) OUTWARD!
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    pushQuad(tris, ringO0[i], ringO1[i], ringO1[j], ringO0[j]);
  }

  // Build planar 2D loops in (u = z, v = y) for firewall holes (kept strictly inside ringI1)
  const holes2D: [number, number][][] = [];
  const maxHoleR = Math.min(rIn1 * (profile === 'oval' ? 0.88 : 1), rIn1) - 1.6;
  const addCircleHole = (cz: number, cy: number, rad: number, segs: number) => {
    if (Math.hypot(cz, cy) + rad >= maxHoleR) return;
    const pts: [number, number][] = [];
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      pts.push([cz + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
    holes2D.push(pts);
  };

  /** Add a radial stadium/capsule slot along `angleRad` from `r0` to `r1` with half-width `rad`. */
  const addRadialSlotHole = (angleRad: number, r0: number, r1: number, rad: number) => {
    const safeR1 = Math.min(r1, maxHoleR - rad - 0.1);
    if (safeR1 <= r0 + 0.4) {
      addCircleHole(((r0 + safeR1) / 2) * Math.cos(angleRad), ((r0 + safeR1) / 2) * Math.sin(angleRad), rad, 12);
      return;
    }
    const ca = Math.cos(angleRad), sa = Math.sin(angleRad);
    const nz = -sa, ny = ca;
    const arcSegs = 6;
    const pts: [number, number][] = [];
    // Outer semicircle centered at r1 (from -π/2 to +π/2 in local slot frame)
    for (let k = 0; k <= arcSegs; k++) {
      const phi = -Math.PI / 2 + (k / arcSegs) * Math.PI;
      const lr = safeR1 + rad * Math.cos(phi);
      const lt = rad * Math.sin(phi);
      pts.push([lr * ca + lt * nz, lr * sa + lt * ny]);
    }
    // Inner semicircle centered at r0 (from +π/2 to 3π/2 in local slot frame)
    for (let k = 0; k <= arcSegs; k++) {
      const phi = Math.PI / 2 + (k / arcSegs) * Math.PI;
      const lr = r0 + rad * Math.cos(phi);
      const lt = rad * Math.sin(phi);
      pts.push([lr * ca + lt * nz, lr * sa + lt * ny]);
    }
    holes2D.push(pts);
  };

  // Center shaft relief hole
  const mount = spec.mount;
  const shaftR = Math.max(3.0, mount.shaftClearMm / 2 + 0.25);
  addCircleHole(0, 0, shaftR, 16);

  // Motor mount holes on 45° diagonals (universal radial stadium slots OR exact fixed cross-mount)
  const boltR = mount.holeDiaMm / 2;
  const diag = Math.SQRT1_2;
  if (mount.isUniversal) {
    const rStart = Math.max(shaftR + boltR + 1.1, mount.spacingMinMm / 2);
    const rEnd = Math.max(rStart, mount.spacingMaxMm / 2);
    for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
      addRadialSlotHole(a, rStart, rEnd, boltR);
    }
  } else {
    const rA = mount.spacingA / 2;
    const rB = mount.spacingB / 2;
    addCircleHole(rA * diag, rA * diag, boltR, 12);
    addCircleHole(-rA * diag, -rA * diag, boltR, 12);
    addCircleHole(-rB * diag, rB * diag, boltR, 12);
    addCircleHole(rB * diag, -rB * diag, boltR, 12);
  }

  // Cooling intake vents at cardinal axes (0°, 90°, 180°, 270° — clear of 45° bolts/slots!)
  const ventCount = coolingVents === 2 ? 2 : coolingVents >= 4 ? 4 : 0;
  if (ventCount > 0) {
    const ventDist = Math.max(shaftR + 4.5, Math.min(maxHoleR * 0.68, (mount.spacingMaxMm / 2) * 0.95));
    const ventRad = Math.min(3.6, Math.max(1.8, (maxHoleR - ventDist - 1.2) * 0.7));
    if (ventRad >= 1.8) {
      const angles = ventCount === 2 ? [0, Math.PI] : [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
      for (const a of angles) {
        addCircleHole(ventDist * Math.cos(a), ventDist * Math.sin(a), ventRad, 12);
      }
    }
  }

  // Triangulate Front Cap at x = 0 (normal = -X)
  // In 2D (u=z, v=y): CCW ring is theta increasing (0 -> π/2 -> π -> 3π/2).
  // For normal -X: cross((0, v1-v0, u1-u0), (0, v2-v0, u2-u0)) has x-component = (v1-v0)(u2-u0) - (u1-u0)(v2-v0) = -(2D cross)!
  // So CCW triangle (a, b, c) in (u=z, v=y) gives normal (-X) directly in (x, y, z)!
  const triangulateCap = (outerRing: P3[], xCoord: number, flipNormal: boolean) => {
    const contour = outerRing.map((p) => new THREE.Vector2(p[2], p[1]));
    const holeVecs = holes2D.map((h) => h.map(([z, y]) => new THREE.Vector2(z, y)));
    const allPts: P3[] = [
      ...outerRing,
      ...holes2D.flatMap((h) => h.map(([z, y]): P3 => [xCoord, y, z])),
    ];
    const faces = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
    for (const [ia, ib, ic] of faces) {
      const a = allPts[ia], b = allPts[ib], c = allPts[ic];
      // Verify normal x-direction explicitly so winding is 100% deterministic
      const ux = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[1] - a[1], vz = c[2] - a[2];
      // cross(b-a, c-a).x = (by-ay)(cz-az) - (bz-az)(cy-ay)
      const nx = ux * vz - uz * vx;
      const wantNegX = !flipNormal;
      if ((wantNegX && nx < 0) || (!wantNegX && nx > 0)) {
        pushTri(tris, a, b, c);
      } else {
        pushTri(tris, a, c, b);
      }
    }
  };

  triangulateCap(ringO0, 0, false); // Front face at x = 0, normal = -X
  triangulateCap(ringI1, fwT, true); // Inner back face at x = fwT, normal = +X

  // Extrude hole barrels from x = 0 to x = fwT (inward-facing normals into each circular hole!)
  for (const h of holes2D) {
    const m = h.length;
    for (let k = 0; k < m; k++) {
      const kn = (k + 1) % m;
      const a0: P3 = [0, h[k][1], h[k][0]];
      const b0: P3 = [0, h[kn][1], h[kn][0]];
      const a1: P3 = [fwT, h[k][1], h[k][0]];
      const b1: P3 = [fwT, h[kn][1], h[kn][0]];
      // h is CCW in (u=z, v=y). On front cap (normal -X), hole boundary runs CW -> edge (b0 -> a0).
      // So barrel twin edge must run (a0 -> b0): quad (a0, b0, b1, a1)!
      pushQuad(tris, a0, b0, b1, a1);
    }
  }

  // -------------------------------------------------------------------------
  // 2. HOLLOW FORWARD ESC BAY (x = fwT .. lead)
  // -------------------------------------------------------------------------
  const M_FWD = 8;
  let prevO = ringO1;
  let prevI = ringI1;
  for (let s = 1; s <= M_FWD; s++) {
    const x = fwT + ((lead - fwT) * s) / M_FWD;
    const rO = outerRadiusAt(x);
    const rI = Math.max(6, rO - wallMm);
    const curO = makeRing(x, rO);
    const curI = makeRing(x, rI);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      // Outer surface (outward): (prevO[i], curO[i], curO[j], prevO[j])
      pushQuad(tris, prevO[i], curO[i], curO[j], prevO[j]);
      // Inner surface (inward): (prevI[i], prevI[j], curI[j], curI[i])
      pushQuad(tris, prevI[i], prevI[j], curI[j], curI[i]);
    }
    prevO = curO;
    prevI = curI;
  }

  // At x = lead (Wing LE): prevO[0..N-1] and prevI[0..N-1] are the exact boundary rings!
  const leO = prevO;
  const leI = prevI;

  // -------------------------------------------------------------------------
  // 3. WING-WRAPPING LE FAIRING (x = lead .. lead + aftFairingMm)
  //    Splits cleanly at equator indices 0 (+Z) and HALF (-Z) into Upper Hood + Lower Belly!
  // -------------------------------------------------------------------------
  const M_AFT = 12;
  const chord = spec.wingChordMm;
  const midOffY = spec.wingMidZFrac * chord;

  // Sample exact NACA airfoil upper & lower Y relative to nacelle centerline (y=0 at LE)
  const foilUpperY = (dxFromLe: number): number => {
    const fx = Math.min(0.95, Math.max(0, dxFromLe / Math.max(1, chord)));
    if (fx <= 1e-4) return 0;
    const m = getAirfoilMidAndHeightAt(foil, fx);
    const ramp = Math.min(1, dxFromLe / 2.5);
    return (m.midZ + m.thickness / 2) * chord - midOffY * ramp + fitClearanceMm * ramp;
  };
  const foilLowerY = (dxFromLe: number): number => {
    const fx = Math.min(0.95, Math.max(0, dxFromLe / Math.max(1, chord)));
    if (fx <= 1e-4) return 0;
    const m = getAirfoilMidAndHeightAt(foil, fx);
    const ramp = Math.min(1, dxFromLe / 2.5);
    return (m.midZ - m.thickness / 2) * chord - midOffY * ramp - fitClearanceMm * ramp;
  };

  // Build Upper Hood (arch indices 0..HALF, i.e. 25 vertices along top half)
  let prevUpO: P3[] = leO.slice(0, HALF + 1);
  let prevUpI: P3[] = leI.slice(0, HALF + 1);

  for (let s = 1; s <= M_AFT; s++) {
    const t = s / M_AFT;
    const dx = aftFairingMm * t;
    const x = lead + dx;
    const yBase = foilUpperY(dx);
    // Outer hood tapers smoothly from full body radius down to a sleek teardrop crest hugging the wing
    const rxO = rBody * (1 - 0.52 * smoothstep(t));
    const rxI = Math.max(2.5, rxO - wallMm);
    const maxRiseStart = Math.max(wallMm + 3, rBody * (profile === 'oval' ? 1.12 : 1) - yBase);
    const endRise = wallMm + 1.8;
    const riseO = Math.max(endRise, maxRiseStart * (1 - smoothstep(t)) + endRise * smoothstep(t));
    const riseI = Math.max(0.8, riseO - wallMm);

    const curO: P3[] = [];
    const curI: P3[] = [];
    for (let k = 0; k <= HALF; k++) {
      const th = (k / HALF) * Math.PI; // 0 (+Z) -> π/2 (+Y) -> π (-Z)
      const [zO, yO] = profileZY(th, rxO, riseO, profile);
      const [zI, yI] = profileZY(th, rxI, riseI, profile);
      curO.push([x, yBase + Math.max(0, yO), zO]);
      curI.push([x, yBase + Math.max(0, yI), zI]);
    }

    // Outer & inner arch strips
    for (let k = 0; k < HALF; k++) {
      pushQuad(tris, prevUpO[k], curO[k], curO[k + 1], prevUpO[k + 1]);
      pushQuad(tris, prevUpI[k], prevUpI[k + 1], curI[k + 1], curI[k]);
    }
    // Bottom flange lips (gluing face onto upper wing surface, normal = -Y)
    // Right edge (k = 0, +Z): outer strip has (prevO[0] -> curO[0]), inner has (curI[0] -> prevI[0])
    // So flange quad matching both twins is (prevUpO[0], prevUpI[0], curI[0], curO[0])!
    pushQuad(tris, prevUpO[0], prevUpI[0], curI[0], curO[0]);
    // Left edge (k = HALF, -Z): outer strip has (curO[HALF] -> prevO[HALF]), inner has (prevI[HALF] -> curI[HALF])
    // So flange quad is (prevUpO[HALF], curO[HALF], curI[HALF], prevUpI[HALF])!
    pushQuad(tris, prevUpO[HALF], curO[HALF], curI[HALF], prevUpI[HALF]);

    prevUpO = curO;
    prevUpI = curI;
  }
  // Rear end-cap of Upper Hood (x = xEnd, normal = +X)
  for (let k = 0; k < HALF; k++) {
    pushQuad(tris, prevUpO[k], prevUpI[k], prevUpI[k + 1], prevUpO[k + 1]);
  }

  // Build Lower Belly (arch indices HALF..N-1, 0 -> 25 vertices along bottom half)
  let prevLoO: P3[] = [...leO.slice(HALF, N), leO[0]];
  let prevLoI: P3[] = [...leI.slice(HALF, N), leI[0]];

  for (let s = 1; s <= M_AFT; s++) {
    const t = s / M_AFT;
    const dx = aftFairingMm * t;
    const x = lead + dx;
    const yBase = foilLowerY(dx);
    const rxO = rBody * (1 - 0.52 * smoothstep(t));
    const rxI = Math.max(2.5, rxO - wallMm);
    const maxDropStart = Math.max(wallMm + 3, rBody * (profile === 'oval' ? 1.12 : 1) + yBase);
    const endDrop = wallMm + 1.8;
    const dropO = Math.max(endDrop, maxDropStart * (1 - smoothstep(t)) + endDrop * smoothstep(t));
    const dropI = Math.max(0.8, dropO - wallMm);

    const curO: P3[] = [];
    const curI: P3[] = [];
    for (let k = 0; k <= HALF; k++) {
      const th = Math.PI + (k / HALF) * Math.PI; // π (-Z) -> 3π/2 (-Y) -> 2π (+Z)
      const [zO, yO] = profileZY(th, rxO, dropO, profile);
      const [zI, yI] = profileZY(th, rxI, dropI, profile);
      curO.push([x, yBase + Math.min(0, yO), zO]);
      curI.push([x, yBase + Math.min(0, yI), zI]);
    }

    for (let k = 0; k < HALF; k++) {
      pushQuad(tris, prevLoO[k], curO[k], curO[k + 1], prevLoO[k + 1]);
      pushQuad(tris, prevLoI[k], prevLoI[k + 1], curI[k + 1], curI[k]);
    }
    // Top flange lips (gluing face onto lower wing surface, normal = +Y)
    // k = 0 is index HALF (-Z): (prevLoO[0], prevLoI[0], curI[0], curO[0])
    pushQuad(tris, prevLoO[0], prevLoI[0], curI[0], curO[0]);
    // k = HALF is index 0 (+Z): (prevLoO[HALF], curO[HALF], curI[HALF], prevLoI[HALF])
    pushQuad(tris, prevLoO[HALF], curO[HALF], curI[HALF], prevLoI[HALF]);

    prevLoO = curO;
    prevLoI = curI;
  }
  // Rear end-cap of Lower Belly (x = xEnd, normal = +X)
  for (let k = 0; k < HALF; k++) {
    pushQuad(tris, prevLoO[k], prevLoI[k], prevLoI[k + 1], prevLoO[k + 1]);
  }

  const localTriangles = new Float32Array(tris);
  const volumeMm3 = computeTrianglesVolumeMm3(localTriangles);
  const massG = volumeMm3 * FILAMENT_DENSITY_G_MM3[filament];

  // Build Three.js BufferGeometry placed in aircraft world coordinates
  // Apply subtle motor downthrust (pitch nose down around Z) & outthrust (yaw nose outward around Y)
  const worldPos = new Float32Array(localTriangles.length);
  const mat = new THREE.Matrix4();
  const qDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -(spec.cfg.downthrustDeg * Math.PI) / 180);
  const qOut = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (side * spec.cfg.outthrustDeg * Math.PI) / 180);
  const q = qOut.multiply(qDown);
  // Pivot thrust rotation around the wing LE (x = lead) so the airfoil saddle stays dead-on the wing!
  const mPivot = new THREE.Matrix4().makeTranslation(spec.xFw + lead, spec.yMid, side * spec.zc);
  const mRot = new THREE.Matrix4().makeRotationFromQuaternion(q);
  const mUnpivot = new THREE.Matrix4().makeTranslation(-lead, 0, 0);
  mat.multiplyMatrices(mPivot, mRot).multiply(mUnpivot);

  const v = new THREE.Vector3();
  for (let i = 0; i < localTriangles.length; i += 3) {
    v.set(localTriangles[i], localTriangles[i + 1], localTriangles[i + 2]).applyMatrix4(mat);
    worldPos[i] = v.x;
    worldPos[i + 1] = v.y;
    worldPos[i + 2] = v.z;
  }

  const worldGeometry = new THREE.BufferGeometry();
  worldGeometry.setAttribute('position', new THREE.BufferAttribute(worldPos, 3));
  worldGeometry.computeVertexNormals();

  return { spec, localTriangles, worldGeometry, volumeMm3, massG };
}

/**
 * Generates a print-ready Binary STL for a single 3D-printed nacelle (left or right).
 * Oriented upright on the build plate: firewall flat on Z = 0, fairing growing up along +Z
 * for support-free PLA / PETG printing.
 */
export function generateNacelle3DSTL(cfg: PlaneConfig, side: 1 | -1): ArrayBuffer | null {
  const built = buildNacelle3D(cfg, side);
  if (!built) return null;

  const src = built.localTriangles;
  const triCount = Math.floor(src.length / 9);
  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);

  const sideLabel = side === 1 ? 'R' : 'L';
  const header = `AeroCAD 3D-Print Nacelle ${sideLabel} (${built.spec.cfg.filament.toUpperCase()} ${built.spec.cfg.wallMm}mm) ${cfg.name}`;
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  // Map local (x=aft, y=up, z=span) -> Slicer Z-up build plate (X = -z, Y = y, Z = x):
  // det = +1 (preserves outward normals!), firewall front face lies flat on Z = 0!
  // For left nacelle (side = -1), mirror X and swap winding so left/right match symmetrically.
  const mirror = side === -1;
  for (let i = 0; i + 8 < src.length; i += 9) {
    const sx = mirror ? 1 : -1;
    let ax = sx * src[i + 2], ay = src[i + 1], az = src[i];
    let bx = sx * src[i + 5], by = src[i + 4], bz = src[i + 3];
    let cx = sx * src[i + 8], cy = src[i + 7], cz = src[i + 6];
    if (mirror) {
      // Swap b and c to keep outward normals when mirroring
      const tx = bx, ty = by, tz = bz;
      bx = cx; by = cy; bz = cz;
      cx = tx; cy = ty; cz = tz;
    }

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
