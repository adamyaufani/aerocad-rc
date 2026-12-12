import * as THREE from 'three';
import type {
  Nacelle3DConfig,
  NacelleFirewallStyle,
  NacelleMountPattern,
  NacelleProfile,
  PlaneConfig,
  PrintFilament,
} from '../types';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getEscSize, getMotorSize } from '../hardware/componentSizes';
import { getWingRootU, getWingStation3D } from '../geometry/stations';
import { getWingStock } from './builtupStock';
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
  firewallStyle: 'detachable',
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
  if (pattern === 'universal_slim') {
    return { pattern: 'universal_slim', isUniversal: true, spacingMinMm: 16, spacingMaxMm: 19, spacingA: 16, spacingB: 19, holeDiaMm: 3.3, shaftClearMm: 8, label: 'Universal Ramping 16–19 mm M3 (2207 / 2306 / 2212 / 2216)' };
  }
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
  /** Radial height of the snap barb above the tongue's outer face (mm, 0 when integrated). */
  snapBarbMm: number;
  /** Free (flexing) length of each snap arm from the centering lip to the catch face (mm). */
  snapArmMm: number;
  /** Actual front firewall flange thickness (mm). */
  fwThickMm: number;
  /** Total axial depth of firewall flange + locking tongues (mm). */
  socketDepthMm: number;
  /** Axial length of the locking tongues inserted inside the nacelle shell (mm). */
  tongueLenMm: number;
}

/**
 * Snap-fit layout of the detachable motor mount (local x from the firewall front face).
 * The left/right tongues are cantilever arms rooted at the centering lip; each ends in a barb whose
 * ramp faces aft (insertion) and whose flat catch face bears on the front edge of a square window in
 * the shell wall. The barb reaches almost to the shell's outer skin so it can be pressed in by finger
 * to release the mount.
 */
function snapGeometry(rNose: number, collarWall: number, slotClear: number, fwT: number, socketDepth: number) {
  const tongueWall = 2.0;
  const rShellIn = Math.max(8, rNose - collarWall);
  const rTongueO = Math.max(7, rShellIn - slotClear);
  const rTongueI = Math.max(5, rTongueO - tongueWall);
  const lipLen = Math.min(3.0, Math.max(1.8, (socketDepth - fwT) * 0.25));
  const xLip = fwT + lipLen;
  // Barb tip sits 0.3 mm below the outer skin: flush enough to press, never proud of the nacelle
  const rBarb = Math.max(rTongueO + 0.8, rNose - 0.3);
  const barbH = rBarb - rTongueO;
  const rampLen = Math.min(Math.max(3.0, barbH * 2.2), (socketDepth - xLip) * 0.4);
  const xCatch = socketDepth - rampLen;
  return { rShellIn, rTongueO, rTongueI, xLip, rBarb, barbH, xCatch };
}

/** True when this aircraft uses 3D-printed twin-wing nacelles instead of plywood boxes. */
export function isPrint3DNacelle(cfg: PlaneConfig): boolean {
  return cfg.propulsion.mode === 'twin_wing' && cfg.propulsion.nacelleStyle === 'print3d';
}

/** Resolve all dimensions and placement of the 3D-printed twin-motor nacelle. */
export function resolveNacelle3D(cfg: PlaneConfig): ResolvedNacelle3D | null {
  if (!isPrint3DNacelle(cfg)) return null;
  const base = getTwinNacelle(cfg);
  const motor = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
  const esc = getEscSize(cfg.electronics.esc.weightG);
  const halfSpan = Math.max(1, cfg.wingspan / 2);
  const zRoot = getWingRootU(cfg) * halfSpan;
  const zc = base ? base.zc : Math.min(halfSpan * 0.85, Math.max(zRoot + cfg.propulsion.propDiaMm / 2 + 12, cfg.propulsion.twinSpanRatio * halfSpan));
  const u = Math.min(0.95, zc / halfSpan);
  const st = getWingStation3D(cfg, u, 1, null, false);
  const foil = generateWingAirfoil(cfg, 64);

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
  const firewallStyle: NacelleFirewallStyle = user.firewallStyle ?? DEFAULT_NACELLE_3D.firewallStyle;
  const mountPattern: NacelleMountPattern = user.mountPattern ?? DEFAULT_NACELLE_3D.mountPattern;
  const mount = resolveNacelleMount(mountPattern, cfg.propulsion.motorWeightG, motor);
  const fitClearanceMm = Math.min(1.5, Math.max(0.1, user.fitClearanceMm ?? DEFAULT_NACELLE_3D.fitClearanceMm));
  const coolingVents = user.coolingVents ?? DEFAULT_NACELLE_3D.coolingVents;
  const downthrustDeg = Math.min(6, Math.max(-2, user.downthrustDeg ?? DEFAULT_NACELLE_3D.downthrustDeg));
  const outthrustDeg = Math.min(6, Math.max(0, user.outthrustDeg ?? DEFAULT_NACELLE_3D.outthrustDeg));

  const collarWall = Math.max(wallMm + 0.4, 1.8);
  const skirtWall = 2.0;
  const slotClear = Math.min(0.45, Math.max(0.15, fitClearanceMm));
  const effectiveInset = firewallStyle === 'detachable' ? collarWall + slotClear + skirtWall : wallMm;

  const ovalFactor = profile === 'oval' ? 0.88 : 1;
  const minBoltSpan = Math.ceil(((mount.spacingMaxMm + mount.holeDiaMm + 2.2) / ovalFactor + 2 * effectiveInset) * 2) / 2;
  const autoNoseDia = Math.round(Math.max(motor.diaMm + 3, minBoltSpan) * 2) / 2;
  const noseDiaMm = user.noseDiaMm && user.noseDiaMm > 0 ? Math.max(minBoltSpan, user.noseDiaMm) : autoNoseDia;

  // Body diameter at wing LE: auto stays flush with nose (or wraps wing thickness cleanly);
  // manual override can be set flush with or smaller than the nose for a sleek tapered pod!
  const minWingWrap = Math.ceil(wingThickMm + 2 * (wallMm + fitClearanceMm + 1.0));
  const autoBodyDia = Math.round(Math.max(noseDiaMm, minWingWrap) * 2) / 2;
  const minSafeBody = Math.max(16, Math.ceil(2 * wallMm + 10));
  const bodyDiaMm = user.bodyDiaMm && user.bodyDiaMm > 0 ? Math.max(minSafeBody, user.bodyDiaMm) : autoBodyDia;

  const leadMm = Math.max(
    18,
    base ? base.lead : cfg.propulsion.twinLeadMm ?? Math.max(40, esc.lengthMm + firewallMm + 6),
  );
  const fwThickMm = Math.min(firewallMm, Math.max(2.5, leadMm * 0.25));
  // Leave room behind the tongues for the shell's snap windows + constant collar before the flare
  const maxTongue = Math.max(9.5, leadMm - fwThickMm - 5.0);
  // Snap-fit tongues: 3 mm centering lip + ~18 mm flexing arm + barb ramp. The long arm keeps the
  // bending strain of a ~2 mm barb deflection (1.5·t·δ/L²) under ~2 % (safe for PLA/PETG snap fits).
  const desiredTongue = 3.0 + 18.0 + 4.5;
  const tongueLenMm = firewallStyle === 'detachable' ? Math.min(maxTongue, Math.max(9.5, desiredTongue)) : 0;
  const socketDepthMm = firewallStyle === 'detachable' ? fwThickMm + tongueLenMm : fwThickMm;
  const snap = firewallStyle === 'detachable'
    ? snapGeometry(noseDiaMm / 2, collarWall, slotClear, fwThickMm, socketDepthMm)
    : null;
  const maxAft = Math.max(40, Math.round(st.chord * 1.15));
  const aftFairingMm = Math.min(maxAft, Math.max(20, user.aftFairingMm ?? Math.min(maxAft, Math.round(st.chord * 0.45))));

  // Align nacelle centerline EXACTLY to the wing's world Leading Edge (including washout twist!)
  const leWorld = new THREE.Vector3(0, 0, 0).applyMatrix4(ribMatrix(st));
  const xFw = leWorld.x - leadMm;
  const yMid = leWorld.y;

  return {
    cfg: {
      profile,
      filament,
      firewallStyle,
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
    snapBarbMm: snap ? snap.barbH : 0,
    snapArmMm: snap ? snap.xCatch - snap.xLip : 0,
    fwThickMm,
    socketDepthMm,
    tongueLenMm,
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
  /** Which wing side (+1 right / -1 left). */
  side: 1 | -1;
  /** Resolved geometry specifications. */
  spec: ResolvedNacelle3D;
  /** Watertight triangles of the nacelle shell (or complete 1-piece nacelle when integrated). */
  localTriangles: Float32Array;
  /** Ready-to-render Three.js BufferGeometry of the nacelle shell in aircraft world coordinates. */
  worldGeometry: THREE.BufferGeometry;
  /** Exact world position & quaternion of the firewall front face center (0,0,0 local) following downthrust/outthrust. */
  mountTransform: {
    position: [number, number, number];
    quaternion: [number, number, number, number];
    /** Forward thrust-axis unit vector (-X in local frame, rotated into world space). */
    forwardDir: [number, number, number];
  };
  /** Exact nacelle shell volume (mm³). */
  volumeMm3: number;
  /** Estimated total printed mass per nacelle assembly (shell + separate firewall mount, grams). */
  massG: number;
  /** Wing attachment M3 through-bolts: distance of each bolt axis behind the wing LE (mm). */
  wingBoltDxMm: number[];
  /** Separate removable motor mount plug when firewallStyle === 'detachable'; null when integrated. */
  firewallMount: {
    localTriangles: Float32Array;
    worldGeometry: THREE.BufferGeometry;
    volumeMm3: number;
    massG: number;
  } | null;
}

/** Transform local nacelle triangles into aircraft world space BufferGeometry. */
function buildWorldGeometry(localTriangles: Float32Array, mat: THREE.Matrix4): THREE.BufferGeometry {
  const worldPos = new Float32Array(localTriangles.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < localTriangles.length; i += 3) {
    v.set(localTriangles[i], localTriangles[i + 1], localTriangles[i + 2]).applyMatrix4(mat);
    worldPos[i] = v.x;
    worldPos[i + 1] = v.y;
    worldPos[i + 2] = v.z;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(worldPos, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Build a watertight, closed-manifold 3D-printed twin-motor nacelle mesh wrapping the wing LE.
 *
 * Topology (guaranteed degree-2 manifold edges):
 *  - firewallStyle === 'detachable' (default):
 *    1) Nacelle Shell: open front socket (x = fwT .. socketDepth) with square snap windows at
 *       left/right, an open-front bottom cable slot, hollow ESC bay, and LE-wrapping upper/lower
 *       airfoil fairings.
 *    2) Separate Firewall Mount Plug: perforated front motor-mount plate (universal radial slots
 *       or explicit bolt pattern + shaft hole + cooling vents) + centering lip + 3 tongues; the
 *       left/right tongues are snap arms whose barbs click into the shell windows (no screws).
 *  - firewallStyle === 'integrated': monolithic 1-piece nacelle with integrated front firewall.
 */
export function buildNacelle3D(cfg: PlaneConfig, side: 1 | -1): Nacelle3DMeshResult | null {
  const spec = resolveNacelle3D(cfg);
  if (!spec) return null;

  const {
    profile,
    filament,
    firewallStyle,
    wallMm,
    noseDiaMm,
    bodyDiaMm,
    aftFairingMm,
    fitClearanceMm,
    coolingVents,
  } = spec.cfg;
  const foil = generateWingAirfoil(cfg, 64);

  // N must be divisible by 4 so indices 0 (+Z), 12 (+Y), 24 (-Z), 36 (-Y) sit on cardinal axes!
  const N = 48;
  const HALF = N / 2; // 24
  const idx = (i: number) => ((i % N) + N) % N;

  const rNose = noseDiaMm / 2;
  const rBody = bodyDiaMm / 2;
  const lead = spec.leadMm;
  const fwT = spec.fwThickMm;
  const socketDepth = spec.socketDepthMm;

  // Constant-section collar around the socket (tongues + snap windows) before the flare to the body
  const collarEnd = Math.min(socketDepth + 1.6, lead - 2.4);
  const outerRadiusAt = (x: number) => {
    if (firewallStyle === 'detachable') {
      if (x <= collarEnd) return rNose;
      const t = Math.min(1, Math.max(0, (x - collarEnd) / Math.max(1, lead - collarEnd)));
      return rNose + (rBody - rNose) * easeOut(t);
    }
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

  const emitTubeSegment = (buf: number[], prevO: P3[], curO: P3[], prevI: P3[], curI: P3[]) => {
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      // Outer surface (outward): (prevO[i], curO[i], curO[j], prevO[j])
      pushQuad(buf, prevO[i], curO[i], curO[j], prevO[j]);
      // Inner surface (inward): (prevI[i], prevI[j], curI[j], curI[i])
      pushQuad(buf, prevI[i], prevI[j], curI[j], curI[i]);
    }
  };

  /**
   * Exact surface point (z, y) on `profile` at cardinal axis `k` (0=+Z, N/4=+Y, N/2=-Z, 3N/4=-Y)
   * displaced by exact physical tangential distance `ht` (mm, positive along +theta).
   * Eliminates superellipse angular stretching on `squircle` (and ellipse scaling on `oval`)
   * so Ø2 mm screw holes and the 10×20 mm bottom slot have exact real-mm dimensions!
   */
  const profileAtCardinalOffset = (k: number, ht: number, r: number): [number, number] => {
    const rx = profile === 'oval' ? r * 0.88 : r;
    const ry = profile === 'oval' ? r * 1.12 : r;
    const n = profile === 'squircle' ? 3.6 : 2.0;
    const isSide = k === 0 || k === N / 2;
    if (isSide) {
      const signZ = k === 0 ? 1 : -1;
      const y = Math.max(-ry * 0.96, Math.min(ry * 0.96, signZ * ht));
      const u = Math.min(0.999, Math.pow(Math.abs(y) / Math.max(1e-4, ry), n));
      const z = signZ * rx * Math.pow(Math.max(0, 1 - u), 1 / n);
      return [z, y];
    }
    const signY = k === N / 4 ? 1 : -1;
    const z = Math.max(-rx * 0.96, Math.min(rx * 0.96, -signY * ht));
    const u = Math.min(0.999, Math.pow(Math.abs(z) / Math.max(1e-4, rx), n));
    const y = signY * ry * Math.pow(Math.max(0, 1 - u), 1 / n);
    return [z, y];
  };

  /**
   * Emit a single 12-vertex radial hole patch (4 cols [k-2..k+2] × 2 rows [xA..xM..xB]).
   * Used for the backup Ø2 mm retaining screw holes (shell + tongues), in case a snap barb breaks.
   * When `ovalExtraHalfX > 0`, elongates the hole axially along X into a stadium/oval slot.
   */
  const emitHolePatch = (
    buf: number[],
    rAO: P3[], rMO: P3[], rBO: P3[],
    rAI: P3[], rMI: P3[], rBI: P3[],
    rO: number, rI: number,
    k: number, xM: number, patchHalfX: number,
    holeRad: number, ovalExtraHalfX: number,
  ) => {
    const km2 = idx(k - 2), km1 = idx(k - 1), kp1 = idx(k + 1), kp2 = idx(k + 2);
    const PO: P3[] = [
      rAO[km2], rMO[km2], rBO[km2],
      rBO[km1], rBO[k], rBO[kp1], rBO[kp2],
      rMO[kp2], rAO[kp2],
      rAO[kp1], rAO[k], rAO[km1],
    ];
    const PI: P3[] = [
      rAI[km2], rMI[km2], rBI[km2],
      rBI[km1], rBI[k], rBI[kp1], rBI[kp2],
      rMI[kp2], rAI[kp2],
      rAI[kp1], rAI[k], rAI[km1],
    ];
    const halfArcI = 0.5 * Math.hypot(rMI[kp2][1] - rMI[km2][1], rMI[kp2][2] - rMI[km2][2]);
    const safeR = Math.min(holeRad, halfArcI * 0.72, patchHalfX * 0.78);
    const safeExtraX = Math.max(0, Math.min(ovalExtraHalfX, patchHalfX - safeR - 0.35));
    const refCoords: [number, number][] = [
      [-patchHalfX, -halfArcI],
      [0, -halfArcI],
      [patchHalfX, -halfArcI],
      [patchHalfX, -halfArcI * 0.5],
      [patchHalfX, 0],
      [patchHalfX, halfArcI * 0.5],
      [patchHalfX, halfArcI],
      [0, halfArcI],
      [-patchHalfX, halfArcI],
      [-patchHalfX, halfArcI * 0.5],
      [-patchHalfX, 0],
      [-patchHalfX, -halfArcI * 0.5],
    ];
    const HO: P3[] = [];
    const HI: P3[] = [];
    for (let m = 0; m < 12; m++) {
      const phi = Math.atan2(refCoords[m][1], refCoords[m][0]);
      const cPhi = Math.cos(phi);
      const shiftX = Math.abs(cPhi) < 1e-6 ? 0 : Math.sign(cPhi) * safeExtraX;
      const hx = xM + shiftX + safeR * cPhi;
      const ht = safeR * Math.sin(phi);
      const [zO, yO] = profileAtCardinalOffset(k, ht, rO);
      const [zI, yI] = profileAtCardinalOffset(k, ht, rI);
      HO.push([hx, yO, zO]);
      HI.push([hx, yI, zI]);
    }
    for (let m = 0; m < 12; m++) {
      const mn = (m + 1) % 12;
      pushQuad(buf, PO[m], PO[mn], HO[mn], HO[m]); // Outer wall (outward)
      pushQuad(buf, PI[m], HI[m], HI[mn], PI[mn]); // Inner wall (inward)
      pushQuad(buf, HO[m], HO[mn], HI[mn], HI[m]); // Radial screw/cable hole barrel
    }
  };


  /**
   * Emit a watertight (2R+7)-vertex OPEN-FRONT U-slot (10.0 mm wide × up to 20.0 mm long) on
   * the bottom wall (270° / -Y, 8 columns [32..40]), extending all the way to the front rim
   * `x0` and ending in a smooth rounded semicircular arch at `xEnd`.
   * Matches neighboring tube & front-rim edges 1-to-1 (zero T-junctions, 100% closed 2-manifold).
   */
  const emitOpenFrontBottomSlot = (
    buf: number[],
    ringsO: P3[][], // every shell ring from the front rim x0 to xEnd (must match the shell's x breaks)
    ringsI: P3[][],
    x0: number, xEnd: number,
    r0OVal: number, rEndOVal: number,
    r0IVal: number, rEndIVal: number,
    slotHalfW: number,
  ) => {
    const k = (3 * N) / 4; // 36 (-Y)
    const c = (d: number) => idx(k + d);
    const R = ringsO.length;
    const last = R - 1;

    // 2R+7 open-U perimeter vertices from front-left (r0[32]) around rear (rLast[32..40]) to front-right (r0[40])
    const perimeter = (rings: P3[][]): P3[] => [
      ...rings.map((ring) => ring[c(-4)]),
      ...[-3, -2, -1, 0, 1, 2, 3, 4].map((d) => rings[last][c(d)]),
      ...rings.slice(0, last).reverse().map((ring) => ring[c(4)]),
    ];
    const PO = perimeter(ringsO);
    const PI = perimeter(ringsI);

    const halfArcI = 0.5 * Math.hypot(ringsI[1][c(4)][1] - ringsI[1][c(-4)][1], ringsI[1][c(4)][2] - ringsI[1][c(-4)][2]);
    const rearPad = 0.6;
    const spanX = Math.max(2.0, xEnd - x0 - rearPad);
    const r = Math.min(slotHalfW, halfArcI * 0.8, spanX * 0.45);
    const xRearC = Math.max(x0 + 0.5, xEnd - rearPad - r);
    const rails = Array.from({ length: R }, (_, i) => x0 + ((xRearC - x0) * i) / last);

    const coords: [number, number][] = [
      ...rails.map((x): [number, number] => [x, -r]),
      ...[-67.5, -45, -22.5, 0, 22.5, 45, 67.5].map(
        (deg): [number, number] => [xRearC + r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)],
      ),
      ...[...rails].reverse().map((x): [number, number] => [x, r]),
    ];

    const HO: P3[] = [];
    const HI: P3[] = [];
    for (const [hx, ht] of coords) {
      const f = Math.min(1, Math.max(0, (hx - x0) / Math.max(1e-4, xEnd - x0)));
      const rOAt = r0OVal + (rEndOVal - r0OVal) * f;
      const rIAt = r0IVal + (rEndIVal - r0IVal) * f;
      const [zO, yO] = profileAtCardinalOffset(k, ht, rOAt);
      const [zI, yI] = profileAtCardinalOffset(k, ht, rIAt);
      HO.push([hx, yO, zO]);
      HI.push([hx, yI, zI]);
    }

    const M = PO.length - 1;
    for (let m = 0; m < M; m++) {
      pushQuad(buf, PO[m], PO[m + 1], HO[m + 1], HO[m]); // Outer wall (outward)
      pushQuad(buf, PI[m], HI[m], HI[m + 1], PI[m + 1]); // Inner wall (inward)
      pushQuad(buf, HO[m], HO[m + 1], HI[m + 1], HI[m]); // Open-U slot barrel
    }
    // Close the 2 front-rim ears at x = x0 (normal = -X) matching adjacent front rim quads
    pushQuad(buf, PO[0], HO[0], HI[0], PI[0]);
    pushQuad(buf, HO[M], PO[M], PI[M], HI[M]);
  };

  const emitFirewallPlate = (
    buf: number[],
    rPlateO0: number,
    rPlateO1: number,
    rPlateI1: number,
    bottomEdgeNotchDepth = 0,
  ) => {
    const ringO0 = makeRing(0, rPlateO0);
    const ringO1 = makeRing(fwT, rPlateO1);
    const ringI1 = makeRing(fwT, rPlateI1);

    // Carve an open-bottom rounded-rectangle U-notch (10.0 mm wide × bottomEdgeNotchDepth mm deep)
    // right into the bottom outer edge (270° / -Y) of the front wall so it connects seamlessly
    // with the open-front 10 × 20 mm bottom slot of the nacelle shell!
    if (bottomEdgeNotchDepth > 0.5) {
      const kBot = (3 * N) / 4; // 36 (-Y)
      const applyEdgeNotch = (ring: P3[], rOuter: number) => {
        const yBotRim = rOuter * (profile === 'oval' ? 1.12 : 1);
        const yNotchTop = -yBotRim + bottomEdgeNotchDepth;
        const maxHalfZ = Math.abs(ring[idx(kBot - 4)][2]) * 0.92;
        const halfW = Math.min(5.0, maxHalfZ); // 10.0 mm wide matching nacelle bottom slot
        const cornerW = halfW * 0.85; // smooth rounded-rect upper corners
        const [zL, yL] = profileAtCardinalOffset(kBot, -halfW, rOuter);
        const [zR, yR] = profileAtCardinalOffset(kBot, halfW, rOuter);
        const xCoord = ring[kBot][0];
        ring[idx(kBot - 3)] = [xCoord, yL, zL];
        ring[idx(kBot - 2)] = [xCoord, yNotchTop, -cornerW];
        ring[idx(kBot - 1)] = [xCoord, yNotchTop, -halfW * 0.45];
        ring[kBot] = [xCoord, yNotchTop, 0];
        ring[idx(kBot + 1)] = [xCoord, yNotchTop, halfW * 0.45];
        ring[idx(kBot + 2)] = [xCoord, yNotchTop, cornerW];
        ring[idx(kBot + 3)] = [xCoord, yR, zR];
      };
      applyEdgeNotch(ringO0, rPlateO0);
      applyEdgeNotch(ringO1, rPlateO1);
    }

    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushQuad(buf, ringO0[i], ringO1[i], ringO1[j], ringO0[j]);
    }

    const holes2D: [number, number][][] = [];
    const maxHoleR = Math.min(rPlateI1 * (profile === 'oval' ? 0.88 : 1), rPlateI1) - 1.0;
    const addCircleHole = (cz: number, cy: number, rad: number, segs: number) => {
      if (Math.hypot(cz, cy) + rad >= maxHoleR) return;
      const pts: [number, number][] = [];
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        pts.push([cz + rad * Math.cos(a), cy + rad * Math.sin(a)]);
      }
      holes2D.push(pts);
    };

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
      for (let k = 0; k <= arcSegs; k++) {
        const phi = -Math.PI / 2 + (k / arcSegs) * Math.PI;
        const lr = safeR1 + rad * Math.cos(phi);
        const lt = rad * Math.sin(phi);
        pts.push([lr * ca + lt * nz, lr * sa + lt * ny]);
      }
      for (let k = 0; k <= arcSegs; k++) {
        const phi = Math.PI / 2 + (k / arcSegs) * Math.PI;
        const lr = r0 + rad * Math.cos(phi);
        const lt = rad * Math.sin(phi);
        pts.push([lr * ca + lt * nz, lr * sa + lt * ny]);
      }
      holes2D.push(pts);
    };

    const mount = spec.mount;
    const shaftR = Math.max(3.0, mount.shaftClearMm / 2 + 0.25);
    addCircleHole(0, 0, shaftR, 16);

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

    // Cooling vents (skip bottom 270° where the bottom-edge cable notch sits)
    const ventCount = coolingVents === 2 ? 2 : coolingVents >= 4 ? 4 : 0;
    if (ventCount > 0) {
      const ventDist = Math.max(shaftR + 3.2, Math.min(maxHoleR * 0.72, (mount.spacingMaxMm / 2) * 0.95));
      const ventRad = Math.min(3.4, Math.max(1.5, (maxHoleR - ventDist - 0.9) * 0.7));
      if (ventRad >= 1.5 && ventDist - ventRad > shaftR + 0.8) {
        const angles = ventCount === 2 ? [0, Math.PI] : [0, Math.PI / 2, Math.PI];
        for (const a of angles) {
          addCircleHole(ventDist * Math.cos(a), ventDist * Math.sin(a), ventRad, 12);
        }
      }
    }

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
        const ux = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[1] - a[1], vz = c[2] - a[2];
        const nx = ux * vz - uz * vx;
        const wantNegX = !flipNormal;
        if ((wantNegX && nx < 0) || (!wantNegX && nx > 0)) {
          pushTri(buf, a, b, c);
        } else {
          pushTri(buf, a, c, b);
        }
      }
    };

    triangulateCap(ringO0, 0, false); // Front face at x = 0, normal = -X
    triangulateCap(ringI1, fwT, true); // Inner back face at x = fwT, normal = +X

    for (const h of holes2D) {
      const m = h.length;
      for (let k = 0; k < m; k++) {
        const kn = (k + 1) % m;
        const a0: P3 = [0, h[k][1], h[k][0]];
        const b0: P3 = [0, h[kn][1], h[kn][0]];
        const a1: P3 = [fwT, h[k][1], h[k][0]];
        const b1: P3 = [fwT, h[kn][1], h[kn][0]];
        pushQuad(buf, a0, b0, b1, a1);
      }
    }

    return { ringO1, ringI1 };
  };

  const tris: number[] = [];
  let firewallMountTris: number[] | null = null;
  let prevO: P3[];
  let prevI: P3[];
  let bayStartX: number;

  if (firewallStyle === 'detachable') {
    // -----------------------------------------------------------------------
    // 1A. DETACHABLE MODE (snap fit, no screws):
    //   - Separate Firewall Mount (x = 0 .. socketDepth):
    //       Full-diameter outer flange (r = rNose, flush with nacelle!) with a 10×4 mm
    //       bottom wire exit notch + stepped centering lip (3 mm) + 3 tongues ("lidah") at
    //       Right (0°), Top (90°), Left (180°). Right & Left tongues are cantilever snap arms
    //       ending in a barb (aft-facing ramp, flat forward catch face); Top is a plain guide.
    //   - Nacelle Shell (x = fwT .. totalLenMm):
    //       Starts flush behind the firewall flange (r = rNose), with:
    //         - Left & Right: square snap windows the barbs click into (press barbs to release)
    //         - Bottom: long 10.0 × 20.0 mm rounded open cable slot (no external trench needed!)
    // -----------------------------------------------------------------------
    const botSlotHalfW = 5.0; // 10.0 mm wide bottom cable slot
    const collarWall = Math.max(wallMm + 0.4, 1.8);
    const slotClear = Math.min(0.45, Math.max(0.15, fitClearanceMm));
    const { rShellIn, rTongueO, rTongueI, xLip, rBarb, xCatch } = snapGeometry(
      rNose, collarWall, slotClear, fwT, socketDepth,
    );

    // Backup Ø2 mm retaining screws (Right, Top, Left) near the root of the tongues, ahead of the
    // snap windows: only needed if a barb breaks.
    const rScrew = 1.0;
    const patchHalfX = 2.4;
    const xScrew = xLip + patchHalfX + 1.5;
    const xA = xScrew - patchHalfX;
    const xB = xScrew + patchHalfX;

    // Window front edge = barb catch face (0.05 mm play so the barb can drop in and pull the
    // flange tight against the shell rim); window runs 0.6 mm past the tongue tips.
    const xW0 = xCatch - 0.05;
    const xW1 = Math.min(socketDepth + 0.6, collarEnd - 0.4);
    // Open-front bottom cable slot starts right at x = fwT and extends ~20 mm aft
    const xSlotEnd = Math.min(lead - 1.2, Math.max(collarEnd + 1.2, fwT + 20.6));

    // --- PART A: Nacelle Shell (starts at x = fwT, open-front 10×20 mm bottom cable slot) ---
    const ringO0 = makeRing(fwT, rNose);
    const ringI0 = makeRing(fwT, rShellIn);
    const ringOA = makeRing(xA, rNose);
    const ringIA = makeRing(xA, rShellIn);
    const ringOM = makeRing(xScrew, rNose);
    const ringIM = makeRing(xScrew, rShellIn);
    const ringOB = makeRing(xB, rNose);
    const ringIB = makeRing(xB, rShellIn);
    const ringOW0 = makeRing(xW0, rNose);
    const ringIW0 = makeRing(xW0, rShellIn);
    const ringOW1 = makeRing(xW1, rNose);
    const ringIW1 = makeRing(xW1, rShellIn);
    const ringOC = makeRing(collarEnd, rNose);
    const ringIC = makeRing(collarEnd, rShellIn);
    const rOSlotEnd = outerRadiusAt(xSlotEnd);
    const rISlotEnd = Math.max(6, rOSlotEnd - wallMm);
    const ringOSlotEnd = makeRing(xSlotEnd, rOSlotEnd);
    const ringISlotEnd = makeRing(xSlotEnd, rISlotEnd);

    // Bottom 8 columns [32..39] are reserved for the OPEN-FRONT 10 × 20 mm cable slot (fwT .. xSlotEnd)
    const botCols = new Set<number>();
    for (let d = -4; d <= 3; d++) botCols.add(idx((3 * N) / 4 + d));
    // Snap windows at Right (0) and Left (N/2): same 6 columns as the tongues
    const snapCenters = [0, N / 2];
    const winCols = new Set<number>();
    for (const k of snapCenters) {
      for (let d = -3; d <= 2; d++) winCols.add(idx(k + d));
    }

    const shellSpan = (pO: P3[], cO: P3[], pI: P3[], cI: P3[], skip: Set<number>) => {
      for (let i = 0; i < N; i++) {
        if (botCols.has(i) || skip.has(i)) continue;
        const j = (i + 1) % N;
        pushQuad(tris, pO[i], cO[i], cO[j], pO[j]);
        pushQuad(tris, pI[i], pI[j], cI[j], cI[i]);
      }
    };
    const none = new Set<number>();

    // Front rim annulus (x = fwT)
    for (let i = 0; i < N; i++) {
      if (botCols.has(i)) continue;
      const j = (i + 1) % N;
      pushQuad(tris, ringO0[i], ringO0[j], ringI0[j], ringI0[i]);
    }
    // Screw hole columns at Right (0), Top (N/4), Left (N/2) in band xA..xB
    const screwCenters = [0, N / 4, N / 2];
    const screwCols = new Set<number>();
    for (const k of screwCenters) {
      for (let d = -2; d <= 1; d++) screwCols.add(idx(k + d));
    }
    shellSpan(ringO0, ringOA, ringI0, ringIA, none);
    shellSpan(ringOA, ringOM, ringIA, ringIM, screwCols);
    shellSpan(ringOM, ringOB, ringIM, ringIB, screwCols);
    for (const k of screwCenters) {
      emitHolePatch(
        tris, ringOA, ringOM, ringOB, ringIA, ringIM, ringIB,
        rNose, rShellIn, k, xScrew, patchHalfX, rScrew, 0,
      );
    }
    shellSpan(ringOB, ringOW0, ringIB, ringIW0, none);
    shellSpan(ringOW0, ringOW1, ringIW0, ringIW1, winCols);
    for (const k of snapCenters) {
      for (let d = -3; d <= 2; d++) {
        const ci = idx(k + d);
        const cj = (ci + 1) % N;
        // Window front edge (faces +X: the barb's catch face bears on it)
        pushQuad(tris, ringOW0[ci], ringIW0[ci], ringIW0[cj], ringOW0[cj]);
        // Window aft edge (faces -X)
        pushQuad(tris, ringOW1[ci], ringOW1[cj], ringIW1[cj], ringIW1[ci]);
      }
      const vL = idx(k - 3);
      const vR = idx(k + 3);
      pushQuad(tris, ringOW0[vL], ringOW1[vL], ringIW1[vL], ringIW0[vL]);
      pushQuad(tris, ringOW0[vR], ringIW0[vR], ringIW1[vR], ringOW1[vR]);
    }
    shellSpan(ringOW1, ringOC, ringIW1, ringIC, none);
    // Smooth flare from collar to bay wall
    shellSpan(ringOC, ringOSlotEnd, ringIC, ringISlotEnd, none);
    // OPEN-FRONT 10 × 20 mm bottom cable slot from x = fwT all the way to xSlotEnd!
    emitOpenFrontBottomSlot(
      tris,
      [ringO0, ringOA, ringOM, ringOB, ringOW0, ringOW1, ringOC, ringOSlotEnd],
      [ringI0, ringIA, ringIM, ringIB, ringIW0, ringIW1, ringIC, ringISlotEnd],
      fwT, xSlotEnd, rNose, rOSlotEnd, rShellIn, rISlotEnd, botSlotHalfW,
    );

    prevO = ringOSlotEnd;
    prevI = ringISlotEnd;
    bayStartX = xSlotEnd;

    // --- PART B: Separate Flanged Motor Mount Firewall (10×4 mm open-bottom edge notch + open bottom lip) ---
    const fwBuf: number[] = [];
    const yScale = profile === 'oval' ? 1.12 : 1;
    const edgeNotchDepth = Math.min(4.0, Math.max(2.0, (rNose - rTongueI) * yScale - 0.15));
    const { ringO1: flangeO1, ringI1: flangeI1 } = emitFirewallPlate(
      fwBuf, rNose, rNose, rTongueI, edgeNotchDepth,
    );
    const tongueO1 = makeRing(fwT, rTongueO);

    // 3 mm centering lip (x = fwT .. xLip) OPEN across bottom 6 cols [33..38] so the front
    // bottom-edge 10×4 mm notch connects directly into the nacelle's open-front 10×20 mm bottom slot!
    const lipO = makeRing(xLip, rTongueO);
    const lipI = makeRing(xLip, rTongueI);
    const lipOpenCols = new Set<number>();
    for (let d = -3; d <= 2; d++) lipOpenCols.add(idx((3 * N) / 4 + d));
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      if (lipOpenCols.has(i)) {
        // Open bottom cable channel: connect notched flangeO1 directly to inner bore flangeI1 (normal = +X)
        pushQuad(fwBuf, flangeO1[i], flangeI1[i], flangeI1[j], flangeO1[j]);
      } else {
        // Step-in shoulder + centering lip walls
        pushQuad(fwBuf, flangeO1[i], tongueO1[i], tongueO1[j], flangeO1[j]);
        pushQuad(fwBuf, tongueO1[i], lipO[i], lipO[j], tongueO1[j]);
        pushQuad(fwBuf, flangeI1[i], flangeI1[j], lipI[j], lipI[i]);
      }
    }
    // Close the 2 side walls of the bottom lip opening + radial transition triangles at x = fwT
    const vLipEnd = idx((3 * N) / 4 - 3);
    const vLipStart = idx((3 * N) / 4 + 3);
    pushQuad(fwBuf, tongueO1[vLipEnd], lipO[vLipEnd], lipI[vLipEnd], flangeI1[vLipEnd]);
    pushQuad(fwBuf, tongueO1[vLipStart], flangeI1[vLipStart], lipI[vLipStart], lipO[vLipStart]);
    pushTri(fwBuf, flangeO1[vLipEnd], tongueO1[vLipEnd], flangeI1[vLipEnd]);
    pushTri(fwBuf, flangeO1[vLipStart], flangeI1[vLipStart], tongueO1[vLipStart]);

    // 3 tongues at Right (0°), Top (90°), Left (180°)
    const tongueCenters = [0, N / 4, N / 2];
    const tongueCols = new Set<number>();
    for (const k of tongueCenters) {
      for (let d = -3; d <= 2; d++) tongueCols.add(idx(k + d));
    }
    for (let i = 0; i < N; i++) {
      if (tongueCols.has(i) || lipOpenCols.has(i)) continue;
      const j = (i + 1) % N;
      pushQuad(fwBuf, lipO[i], lipI[i], lipI[j], lipO[j]);
    }

    const tCO = makeRing(xCatch, rTongueO), tCI = makeRing(xCatch, rTongueI);
    const tEndO = makeRing(socketDepth, rTongueO), tEndI = makeRing(socketDepth, rTongueI);
    const barbO = makeRing(xCatch, rBarb);

    const tAO = makeRing(xA, rTongueO), tAI = makeRing(xA, rTongueI);
    const tMO = makeRing(xScrew, rTongueO), tMI = makeRing(xScrew, rTongueI);
    const tBO = makeRing(xB, rTongueO), tBI = makeRing(xB, rTongueI);

    const emitTongueSpan = (
      pO: P3[], cO: P3[], pI: P3[], cI: P3[], k: number, outer: boolean, skipHole = false,
    ) => {
      const vL = idx(k - 3);
      const vR = idx(k + 3);
      for (let d = -3; d <= 2; d++) {
        if (skipHole && d >= -2 && d <= 1) continue;
        const ci = idx(k + d);
        const cj = (ci + 1) % N;
        if (outer) pushQuad(fwBuf, pO[ci], cO[ci], cO[cj], pO[cj]);
        pushQuad(fwBuf, pI[ci], pI[cj], cI[cj], cI[ci]);
      }
      pushQuad(fwBuf, pO[vL], pI[vL], cI[vL], cO[vL]);
      pushQuad(fwBuf, pO[vR], cO[vR], cI[vR], pI[vR]);
    };

    for (const k of tongueCenters) {
      const isSnap = k !== N / 4;
      // Root of every tongue: backup Ø2 mm screw hole matching the shell hole
      emitTongueSpan(lipO, tAO, lipI, tAI, k, true);
      emitTongueSpan(tAO, tMO, tAI, tMI, k, true, true);
      emitTongueSpan(tMO, tBO, tMI, tBI, k, true, true);
      emitHolePatch(
        fwBuf, tAO, tMO, tBO, tAI, tMI, tBI,
        rTongueO, rTongueI, k, xScrew, patchHalfX, rScrew, 0,
      );
      if (!isSnap) {
        emitTongueSpan(tBO, tEndO, tBI, tEndI, k, true);
      } else {
        // Flexing arm: screw band -> catch face
        emitTongueSpan(tBO, tCO, tBI, tCI, k, true);
        // Barb section: catch face -> tip. Outer faces of the 2 edge columns stay plain;
        // the middle 4 columns carry the barb (flat catch face + ramp down to the tip).
        emitTongueSpan(tCO, tEndO, tCI, tEndI, k, false);
        for (let d = -3; d <= 2; d++) {
          const ci = idx(k + d);
          const cj = (ci + 1) % N;
          if (d === -3 || d === 2) {
            pushQuad(fwBuf, tCO[ci], tEndO[ci], tEndO[cj], tCO[cj]);
          } else {
            pushQuad(fwBuf, barbO[ci], barbO[cj], tCO[cj], tCO[ci]); // catch face (-X)
            pushQuad(fwBuf, barbO[ci], tEndO[ci], tEndO[cj], barbO[cj]); // ramp
          }
        }
        const bL = idx(k - 2);
        const bR = idx(k + 2);
        pushTri(fwBuf, barbO[bL], tCO[bL], tEndO[bL]);
        pushTri(fwBuf, barbO[bR], tEndO[bR], tCO[bR]);
      }
      // Tongue tip end cap (+X)
      for (let d = -3; d <= 2; d++) {
        const ci = idx(k + d);
        const cj = (ci + 1) % N;
        pushQuad(fwBuf, tEndO[ci], tEndI[ci], tEndI[cj], tEndO[cj]);
      }
    }

    firewallMountTris = fwBuf;
  } else {
    // -----------------------------------------------------------------------
    // 1B. INTEGRATED MODE: Monolithic 1-piece firewall
    // -----------------------------------------------------------------------
    const rIn1 = Math.max(6, outerRadiusAt(fwT) - wallMm);
    const { ringO1, ringI1 } = emitFirewallPlate(tris, outerRadiusAt(0), outerRadiusAt(fwT), rIn1, 0);
    prevO = ringO1;
    prevI = ringI1;
    bayStartX = fwT;
  }

  // -------------------------------------------------------------------------
  // 2. HOLLOW FORWARD ESC BAY (x = bayStartX .. lead)
  // -------------------------------------------------------------------------
  const M_FWD = 6;
  for (let s = 1; s <= M_FWD; s++) {
    const x = bayStartX + ((lead - bayStartX) * s) / M_FWD;
    const rO = outerRadiusAt(x);
    const rI = Math.max(6, rO - wallMm);
    const curO = makeRing(x, rO);
    const curI = makeRing(x, rI);
    emitTubeSegment(tris, prevO, curO, prevI, curI);
    prevO = curO;
    prevI = curI;
  }

  // At x = lead (Wing LE): prevO[0..N-1] and prevI[0..N-1] are the exact boundary rings!
  const leO = prevO;
  const leI = prevI;

  // -------------------------------------------------------------------------
  // 3. WING-WRAPPING LE FAIRING (x = lead .. lead + aftFairingMm)
  //    Uses cosine-clustered axial sampling (M_AFT = 28) + exact linearly interpolated
  //    airfoil surfaces transformed via ribMatrix(st) so the cutout wraps the rounded
  //    leading edge smoothly with zero V-notch or gap!
  // -------------------------------------------------------------------------
  const M_AFT = 28;
  const chord = spec.wingChordMm;
  const rMat = ribMatrix(spec.wingStation);
  const leWorldY = spec.yMid;

  // Exact linear interpolation along ordered airfoil surface points (x: 0 -> 1)
  const sampleAirfoilY = (pts: [number, number][], fx: number): number => {
    if (fx <= 0) return pts[0][1];
    const last = pts.length - 1;
    if (fx >= pts[last][0]) return pts[last][1];
    for (let i = 0; i < last; i++) {
      const x0 = pts[i][0], x1 = pts[i + 1][0];
      if (fx >= x0 && fx <= x1) {
        const alpha = (fx - x0) / Math.max(1e-7, x1 - x0);
        return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * alpha;
      }
    }
    return 0;
  };

  const tmpVec = new THREE.Vector3();
  const foilUpperY = (dxFromLe: number): number => {
    const fx = Math.min(0.98, Math.max(0, dxFromLe / Math.max(1, chord)));
    if (fx <= 1e-6) return 0;
    const zu = sampleAirfoilY(foil.upper, fx) * chord;
    tmpVec.set(fx * chord, zu, 0).applyMatrix4(rMat);
    const ramp = Math.sqrt(Math.min(1, dxFromLe / 2.0));
    return tmpVec.y - leWorldY + fitClearanceMm * ramp;
  };
  const foilLowerY = (dxFromLe: number): number => {
    const fx = Math.min(0.98, Math.max(0, dxFromLe / Math.max(1, chord)));
    if (fx <= 1e-6) return 0;
    const zl = sampleAirfoilY(foil.lower, fx) * chord;
    tmpVec.set(fx * chord, zl, 0).applyMatrix4(rMat);
    const ramp = Math.sqrt(Math.min(1, dxFromLe / 2.0));
    return tmpVec.y - leWorldY - fitClearanceMm * ramp;
  };

  // Axial samples of the aft fairing: cosine-clustered up to the start of the rounded tail, then
  // a plan-view semicircle (half-width ∝ √(1−u²), samples packed towards the tip) so the hood and
  // belly end in a round nose instead of a square-cut end with sharp corners.
  const baseHalfW = (t: number) => Math.max(wallMm + 2.2, rBody * (1 - 0.48 * smoothstep(t)));
  const tipRoundLen = Math.min(aftFairingMm * 0.45, baseHalfW(1));
  const tipHalfW = wallMm + 0.8;
  const roundStart = aftFairingMm - tipRoundLen;
  const halfWAt = (dx: number) => {
    const base = baseHalfW(dx / aftFairingMm);
    if (dx <= roundStart) return base;
    const u = Math.min(1, (dx - roundStart) / Math.max(1e-6, tipRoundLen));
    return Math.max(tipHalfW, base * Math.sqrt(Math.max(0, 1 - u * u)));
  };

  /** Hood (sign +1) or belly (sign −1) cross-section at `dx` behind the LE. */
  const fairingSection = (dx: number, sign: 1 | -1) => {
    const t = Math.min(1, dx / aftFairingMm);
    const yBase = sign > 0 ? foilUpperY(dx) : foilLowerY(dx);
    const rxO = halfWAt(dx);
    const rxI = Math.max(0.6, rxO - wallMm);
    // Tapers smoothly from full body radius down to a sleek teardrop crest hugging the wing
    const maxStart = Math.max(wallMm + 2.2, rBody * (profile === 'oval' ? 1.12 : 1) - sign * yBase);
    const endH = wallMm + 1.4;
    const hO = Math.max(endH, maxStart * (1 - smoothstep(t)) + endH * smoothstep(t));
    const hI = Math.max(0.8, hO - wallMm);
    return { yBase, rxO, rxI, hO, hI };
  };

  /** Height of the arch above its base at spanwise offset z (inverse of profileZY on the crest side). */
  const archHeight = (z: number, rx: number, h: number): number => {
    if (profile === 'oval') {
      const c = Math.min(1, Math.abs(z) / Math.max(1e-6, rx * 0.88));
      return h * 1.12 * Math.sqrt(1 - c * c);
    }
    if (profile === 'squircle') {
      const c = Math.min(1, Math.abs(z / Math.max(1e-6, rx)) ** 1.8);
      return h * Math.sqrt(1 - c * c) ** (2 / 3.6);
    }
    const c = Math.min(1, Math.abs(z) / Math.max(1e-6, rx));
    return h * Math.sqrt(1 - c * c);
  };

  // --- Wing attachment: 2 M3 through-bolts on the nacelle centreline (front: LE stock → main spar,
  // rear: behind the main spar, ahead of the rounded tail). Each bolt sits in a solid boss that
  // bears on the wing skin; the hood carries a round counterbore for the cap head, the belly a hex
  // pocket for the nut, both flush with the skin.
  const BOLT_HALF = 5.5; // half axial length of the boss patch (mm)
  const BOLT_NC = 5; // arch columns each side of the crest replaced by the boss patch
  const rBoltHole = 1.7; // Ø3.4 M3 clearance
  const rBoss = 4.4;
  const rHead = 3.0; // Ø6.0 counterbore for an M3 cap / pan head
  const headDepth = 3.2;
  const nutApothem = 2.95; // 5.9 mm across flats, M3 hex nut (5.5 mm) + clearance
  const nutDepth = 2.6;
  const RECESS_FLOOR = 1.2; // minimum boss material left under the head/nut recess
  const boltSpars = cfg.spars.filter((s) => s.enabled).sort((a, b) => a.posPercent - b.posPercent);
  const stock = getWingStock(cfg);
  const sparAft = (i: number) => (boltSpars[i] ? (boltSpars[i].posPercent / 100) * chord + boltSpars[i].sizeMm / 2 : null);
  const sparFwd = (i: number) => (boltSpars[i] ? (boltSpars[i].posPercent / 100) * chord - boltSpars[i].sizeMm / 2 : null);
  const boltFits = (dx: number) => {
    // The crest columns of both arches must clear the boss on the inner skin
    const colZ = Math.cos(Math.PI / 2 - (BOLT_NC * Math.PI) / HALF);
    return [1, -1].every((sg) => {
      const sec = fairingSection(dx, sg as 1 | -1);
      const zEdge = (profile === 'oval' ? 0.88 : 1) * sec.rxI * (profile === 'squircle' ? colZ ** (2 / 3.6) : colZ);
      return zEdge > rBoss + 0.6 && sec.hO > RECESS_FLOOR + 1.2;
    });
  };
  const wingBoltDx: number[] = [];
  {
    const frontLo = (stock ? stock.leMm : 3) + BOLT_HALF + 2;
    const frontHi = (sparFwd(0) ?? chord * 0.25) - BOLT_HALF - 1;
    if (frontHi >= frontLo) {
      const dx = (frontLo + frontHi) / 2;
      if (boltFits(dx)) wingBoltDx.push(dx);
    }
    const rearLo = (sparAft(0) ?? chord * 0.25) + BOLT_HALF + 1;
    let rearHi = roundStart - BOLT_HALF - 2;
    const next = sparFwd(1);
    if (next !== null && next - BOLT_HALF - 1 > rearLo) rearHi = Math.min(rearHi, next - BOLT_HALF - 1);
    if (rearHi >= rearLo) {
      const dx = (rearLo + rearHi) / 2;
      if (boltFits(dx)) wingBoltDx.push(dx);
    }
  }

  const aftDx: number[] = [];
  for (let s = 1; s <= M_AFT; s++) {
    const dx = aftFairingMm * (1 - Math.cos((s / M_AFT) * Math.PI * 0.5));
    if (dx >= roundStart) break;
    if (wingBoltDx.some((b) => Math.abs(dx - b) < BOLT_HALF + 1)) continue;
    aftDx.push(dx);
  }
  for (const b of wingBoltDx) aftDx.push(b - BOLT_HALF, b, b + BOLT_HALF);
  const M_TIP = 10;
  for (let j = 0; j <= M_TIP; j++) {
    aftDx.push(roundStart + tipRoundLen * Math.sin(((j / M_TIP) * Math.PI) / 2));
  }
  aftDx.sort((a, b) => a - b);
  const boltRows = wingBoltDx.map((b) => aftDx.findIndex((dx) => Math.abs(dx - b) < 1e-9));

  const buildArch = (sign: 1 | -1, leO2: P3[], leI2: P3[]) => {
    const kc = HALF / 2; // crest column (+Y on the hood, −Y on the belly)
    const k0 = kc - BOLT_NC;
    const k1 = kc + BOLT_NC;
    const rowsO: P3[][] = [];
    const rowsI: P3[][] = [];
    let prevO = leO2;
    let prevI = leI2;
    for (let s = 0; s < aftDx.length; s++) {
      const dx = aftDx[s];
      const x = lead + dx;
      const sec = fairingSection(dx, sign);
      const curO: P3[] = [];
      const curI: P3[] = [];
      for (let k = 0; k <= HALF; k++) {
        // Hood: 0 (+Z) -> π/2 (+Y) -> π (−Z). Belly: π (−Z) -> 3π/2 (−Y) -> 2π (+Z)
        const th = (sign > 0 ? 0 : Math.PI) + (k / HALF) * Math.PI;
        const [zO, yO] = profileZY(th, sec.rxO, sec.hO, profile);
        const [zI, yI] = profileZY(th, sec.rxI, sec.hI, profile);
        const clampY = (y: number) => (sign > 0 ? Math.max(0, y) : Math.min(0, y));
        curO.push([x, sec.yBase + clampY(yO), zO]);
        curI.push([x, sec.yBase + clampY(yI), zI]);
      }
      const inPatch = boltRows.some((r) => s === r || s === r + 1);
      for (let k = 0; k < HALF; k++) {
        if (inPatch && k >= k0 && k < k1) continue;
        pushQuad(tris, prevO[k], curO[k], curO[k + 1], prevO[k + 1]);
        pushQuad(tris, prevI[k], prevI[k + 1], curI[k + 1], curI[k]);
      }
      // Bottom flange lips (faces resting on the wing skin)
      pushQuad(tris, prevO[0], prevI[0], curI[0], curO[0]);
      pushQuad(tris, prevO[HALF], curO[HALF], curI[HALF], prevI[HALF]);
      rowsO.push(curO);
      rowsI.push(curI);
      prevO = curO;
      prevI = curI;
    }
    // Rear end-cap (x = xEnd, normal = +X)
    for (let k = 0; k < HALF; k++) {
      pushQuad(tris, prevO[k], prevI[k], prevI[k + 1], prevO[k + 1]);
    }

    // Bolt bosses: outer-skin recess → floor → bolt hole → wing skin → boss wall → inner skin
    wingBoltDx.forEach((bdx, bi) => {
      const iM = boltRows[bi];
      const [aO, mO, bO] = [rowsO[iM - 1], rowsO[iM], rowsO[iM + 1]];
      const [aI, mI, bI] = [rowsI[iM - 1], rowsI[iM], rowsI[iM + 1]];
      const perim = (A: P3[], M: P3[], B: P3[]): P3[] => {
        const out: P3[] = [A[k0], M[k0], B[k0]];
        for (let k = k0 + 1; k <= k1; k++) out.push(B[k]);
        out.push(M[k1], A[k1]);
        for (let k = k1 - 1; k > k0; k--) out.push(A[k]);
        return out;
      };
      const PO = perim(aO, mO, bO);
      const PI = perim(aI, mI, bI);
      const xb = lead + bdx;
      const phis = PO.map((p) => Math.atan2(p[2], p[0] - xb));
      const secM = fairingSection(bdx, sign);
      const yCrest = secM.yBase + sign * archHeight(0, secM.rxO, secM.hO);
      const recessDepth = sign > 0 ? headDepth : nutDepth;
      // Thin hoods (thick wing in a slim nacelle) get a shallower recess, keeping RECESS_FLOOR under it
      const yFloor = yCrest - sign * Math.max(0.6, Math.min(recessDepth, Math.abs(yCrest - secM.yBase) - RECESS_FLOOR));
      const hexR = (phi: number) => {
        const seg = Math.PI / 3;
        const a = ((phi % seg) + seg) % seg - seg / 2;
        return nutApothem / Math.cos(a);
      };
      const recessR = (phi: number) => (sign > 0 ? rHead : hexR(phi));
      const ring = (rOf: (phi: number) => number, yOf: (x: number, z: number) => number): P3[] =>
        phis.map((phi) => {
          const r = rOf(phi);
          const x = xb + r * Math.cos(phi);
          const z = r * Math.sin(phi);
          return [x, yOf(x, z), z];
        });
      const skinY = (outer: boolean) => (x: number, z: number) => {
        const sec = fairingSection(x - lead, sign);
        return sec.yBase + sign * (outer ? archHeight(z, sec.rxO, sec.hO) : archHeight(z, sec.rxI, sec.hI));
      };
      const wingY = (x: number) => fairingSection(x - lead, sign).yBase;
      const rings: P3[][] = [
        ring(recessR, skinY(true)),
        ring(recessR, () => yFloor),
        ring(() => rBoltHole, () => yFloor),
        ring(() => rBoltHole, (x) => wingY(x)),
        ring(() => rBoss, (x) => wingY(x)),
        ring(() => rBoss, skinY(false)),
      ];
      const n = PO.length;
      const HO = rings[0];
      const HI = rings[rings.length - 1];
      for (let m = 0; m < n; m++) {
        const mn = (m + 1) % n;
        pushQuad(tris, PO[m], PO[mn], HO[mn], HO[m]); // outer skin around the recess
        pushQuad(tris, PI[m], HI[m], HI[mn], PI[mn]); // inner skin around the boss
        for (let r = 0; r + 1 < rings.length; r++) {
          pushQuad(tris, rings[r][m], rings[r][mn], rings[r + 1][mn], rings[r + 1][m]);
        }
      }
    });
  };

  // Upper hood (arch indices 0..HALF) and lower belly (HALF..N−1, 0)
  buildArch(1, leO.slice(0, HALF + 1), leI.slice(0, HALF + 1));
  buildArch(-1, [...leO.slice(HALF, N), leO[0]], [...leI.slice(HALF, N), leI[0]]);

  const localTriangles = new Float32Array(tris);
  const volumeMm3 = computeTrianglesVolumeMm3(localTriangles);
  const shellMassG = volumeMm3 * FILAMENT_DENSITY_G_MM3[filament];

  // Keep the Nacelle Shell locked 0° flush onto the wing LE so the airfoil saddle has zero angular gap!
  // The snap-fit mount sits straight (0°) in the socket; downthrust & outthrust are set with washers
  // under the motor, so they only tilt the 3D motor/propeller about the firewall front-face centre.
  const matShell = new THREE.Matrix4().makeTranslation(spec.xFw, spec.yMid, side * spec.zc);
  const qDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -(spec.cfg.downthrustDeg * Math.PI) / 180);
  const qOut = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (side * spec.cfg.outthrustDeg * Math.PI) / 180);
  const q = qOut.multiply(qDown);
  const matMount = new THREE.Matrix4().multiplyMatrices(matShell, new THREE.Matrix4().makeRotationFromQuaternion(q));

  const worldGeometry = buildWorldGeometry(localTriangles, matShell);

  // Compute exact world-space motor mount front face position & thrust quaternion
  const activeMountMat = firewallStyle === 'detachable' ? matMount : matShell;
  const activeQ = firewallStyle === 'detachable' ? q : new THREE.Quaternion();
  const mountOrigin = new THREE.Vector3(0, 0, 0).applyMatrix4(activeMountMat);
  const forwardVec = new THREE.Vector3(-1, 0, 0).applyQuaternion(activeQ).normalize();
  const mountTransform = {
    position: [mountOrigin.x, mountOrigin.y, mountOrigin.z] as [number, number, number],
    quaternion: [activeQ.x, activeQ.y, activeQ.z, activeQ.w] as [number, number, number, number],
    forwardDir: [forwardVec.x, forwardVec.y, forwardVec.z] as [number, number, number],
  };

  let firewallMount: Nacelle3DMeshResult['firewallMount'] = null;
  if (firewallMountTris) {
    const fwLocal = new Float32Array(firewallMountTris);
    const fwVol = computeTrianglesVolumeMm3(fwLocal);
    const fwMass = fwVol * FILAMENT_DENSITY_G_MM3[filament];
    firewallMount = {
      localTriangles: fwLocal,
      worldGeometry: buildWorldGeometry(fwLocal, matShell),
      volumeMm3: fwVol,
      massG: fwMass,
    };
  }

  const massG = shellMassG + (firewallMount ? firewallMount.massG : 0);
  return {
    side, spec, localTriangles, worldGeometry, mountTransform, volumeMm3, massG, firewallMount,
    wingBoltDxMm: wingBoltDx,
  };
}

interface StlPlateItem {
  src: Float32Array;
  mirror: boolean;
  xZeroShift: number;
  plateX?: number;
  plateY?: number;
}

/** Encode one or more local nacelle/firewall meshes onto a Z-up Binary STL build plate (flat on Z=0). */
function encodeMultiLocalToSTL(items: StlPlateItem[], header: string): ArrayBuffer {
  const totalTris = items.reduce((sum, it) => sum + Math.floor(it.src.length / 9), 0);
  const buf = new ArrayBuffer(84 + totalTris * 50);
  const view = new DataView(buf);

  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
  }
  view.setUint32(80, totalTris, true);

  let offset = 84;
  for (const { src, mirror, xZeroShift, plateX = 0, plateY = 0 } of items) {
    const sx = mirror ? 1 : -1;
    // Map local (x=aft, y=up, z=span) -> Slicer Z-up build plate (X = -z, Y = y, Z = x - xZeroShift):
    // det = +1 (preserves outward normals!), front mating face lies dead flat on Z = 0!
    for (let i = 0; i + 8 < src.length; i += 9) {
      let ax = sx * src[i + 2] + plateX, ay = src[i + 1] + plateY, az = src[i] - xZeroShift;
      let bx = sx * src[i + 5] + plateX, by = src[i + 4] + plateY, bz = src[i + 3] - xZeroShift;
      let cx = sx * src[i + 8] + plateX, cy = src[i + 7] + plateY, cz = src[i + 6] - xZeroShift;
      if (mirror) {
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
  }

  return buf;
}

/**
 * Generates a print-ready Binary STL for a single 3D-printed nacelle shell (left or right).
 * Oriented upright on the build plate: front rim/firewall flat on Z = 0, fairing growing up along +Z
 * for support-free PLA / PETG printing.
 */
export function generateNacelle3DSTL(cfg: PlaneConfig, side: 1 | -1): ArrayBuffer | null {
  const built = buildNacelle3D(cfg, side);
  if (!built) return null;
  const sideLabel = side === 1 ? 'R' : 'L';
  const kind = built.spec.cfg.firewallStyle === 'detachable' ? 'Shell' : '1pc';
  const header = `AeroCAD 3D-Print Nacelle ${kind} ${sideLabel} (${built.spec.cfg.filament.toUpperCase()} ${built.spec.cfg.wallMm}mm) ${cfg.name}`;
  const xZeroShift = built.spec.cfg.firewallStyle === 'detachable' ? built.spec.fwThickMm : 0;
  return encodeMultiLocalToSTL([{ src: built.localTriangles, mirror: side === -1, xZeroShift }], header);
}

/**
 * Generates a print-ready Binary STL for the separate flanged motor-mount firewall with 3 locking tongues
 * (only when firewallStyle === 'detachable'). Lies flat face-down on Z = 0 with the stepped centering
 * lip and 3 tongues pointing up (+Z) for 100% support-free PLA/PETG printing (print 2× for L & R).
 */
export function generateNacelleFirewallSTL(cfg: PlaneConfig): ArrayBuffer | null {
  const built = buildNacelle3D(cfg, 1);
  if (!built || !built.firewallMount) return null;
  const header = `AeroCAD Flanged Motor Mount (${built.spec.cfg.filament.toUpperCase()}) ${cfg.name}`;
  return encodeMultiLocalToSTL([{ src: built.firewallMount.localTriangles, mirror: false, xZeroShift: 0 }], header);
}

/**
 * Generates a single ready-to-print Z=0 Binary STL build plate bundling both the Nacelle Shell(s)
 * AND matching detachable Wall Motor Mount(s) laid out side-by-side without overlapping.
 * Slicers (Cura / PrusaSlicer / Orca / Bambu) can print directly or "Split to Objects" in 1 click.
 */
export function generateNacellePlateSTL(
  cfg: PlaneConfig,
  mode: 'left' | 'right' | 'all' = 'all',
): ArrayBuffer | null {
  const builtL = mode === 'left' || mode === 'all' ? buildNacelle3D(cfg, -1) : null;
  const builtR = mode === 'right' || mode === 'all' ? buildNacelle3D(cfg, 1) : null;
  const ref = builtR ?? builtL;
  if (!ref) return null;

  const pitch = Math.max(ref.spec.noseDiaMm, ref.spec.bodyDiaMm) + 12;
  const xZeroShift = ref.spec.cfg.firewallStyle === 'detachable' ? ref.spec.fwThickMm : 0;
  const items: StlPlateItem[] = [];

  if (mode === 'all' && builtL && builtR) {
    items.push({ src: builtL.localTriangles, mirror: true, xZeroShift, plateX: -pitch * 0.5, plateY: pitch * 0.5 });
    items.push({ src: builtR.localTriangles, mirror: false, xZeroShift, plateX: pitch * 0.5, plateY: pitch * 0.5 });
    if (builtL.firewallMount) {
      items.push({ src: builtL.firewallMount.localTriangles, mirror: true, xZeroShift: 0, plateX: -pitch * 0.5, plateY: -pitch * 0.5 });
    }
    if (builtR.firewallMount) {
      items.push({ src: builtR.firewallMount.localTriangles, mirror: false, xZeroShift: 0, plateX: pitch * 0.5, plateY: -pitch * 0.5 });
    }
  } else if (builtL) {
    const fwOffset = builtL.firewallMount ? pitch * 0.5 : 0;
    items.push({ src: builtL.localTriangles, mirror: true, xZeroShift, plateX: -fwOffset, plateY: 0 });
    if (builtL.firewallMount) {
      items.push({ src: builtL.firewallMount.localTriangles, mirror: true, xZeroShift: 0, plateX: fwOffset, plateY: 0 });
    }
  } else if (builtR) {
    const fwOffset = builtR.firewallMount ? pitch * 0.5 : 0;
    items.push({ src: builtR.localTriangles, mirror: false, xZeroShift, plateX: -fwOffset, plateY: 0 });
    if (builtR.firewallMount) {
      items.push({ src: builtR.firewallMount.localTriangles, mirror: false, xZeroShift: 0, plateX: fwOffset, plateY: 0 });
    }
  }

  const header = `AeroCAD Nacelle+WallMount Plate (${mode.toUpperCase()} ${ref.spec.cfg.filament.toUpperCase()}) ${cfg.name}`;
  return encodeMultiLocalToSTL(items, header);
}
