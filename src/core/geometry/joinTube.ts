import type { PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { resolvePartSpec } from '../parts/overrides';
import { getFuseDimsAtX } from './fuselageShape';
import { getWingRootU, getWingStation3D, wingRibUs } from './stations';

/** Clearance (mm) of a tube hole / tunnel over the tube diameter (as SLOT_CLEARANCE_MM). */
const TUBE_CLEARANCE_MM = 0.4;
/** Web left between the joiner tube's hole and a spar hole in the same rib. */
const SPAR_WEB_MM = 4;

/**
 * Built-up flying wing (no tail, plug-in halves on a pod): the wing spars stop at the root ribs so the
 * pod stays clear, and one short straight carbon tube joins the halves instead of a ply joiner: it
 * runs through the left wing's inner ribs, through a ply spar box in the pod, into the right wing's.
 * The box is two pod formers in ply standing just ahead of and behind the tube (getFormerStationsX
 * adds them) with cap strips above and below the tube between them: a tunnel across the pod.
 * Chordwise the tube sits where it stays clear of the (swept) spars over its whole length, between
 * the main and rear spar (or ahead of the main spar). It is level; the halves' dihedral is taken by
 * placing each rib's hole on the tube's line. Null when the wing has no root ribs, no round through
 * main spar, or no room for the tube.
 */
export function getWingJoinTube(cfg: PlaneConfig) {
  // Box pods too: the tube and the lock tab pass through the side walls (fuseSides.ts)
  if (getBuildStyle(cfg) !== 'builtup' || cfg.hasTail !== false) return null;
  const uRoot = getWingRootU(cfg);
  if (uRoot <= 0) return null;
  const through = cfg.spars.filter((s) => s.enabled && (s.mount ?? 'through') === 'through');
  const main = through.find((s) => s.id === 'main' && s.shape === 'round') ?? through.find((s) => s.shape === 'round');
  if (!main) return null;
  const others = through.filter((s) => s !== main);
  const half = cfg.wingspan / 2;
  const d = main.sizeMm;
  const hole = d + TUBE_CLEARANCE_MM;

  // Inner ribs the tube runs through: R0 out to the first rib past ~12% of the span (at least R1)
  const ribZs = wingRibUs(cfg).map((u) => u * half);
  if (ribZs.length < 2) return null;
  const target = Math.min(cfg.wingspan * 0.12, 130);
  const endIdx = Math.max(1, ribZs.findIndex((z) => z >= target * 0.8 && z <= cfg.wingspan * 0.25));
  const ribs = ribZs.slice(0, endIdx + 1);
  const halfL = ribs[ribs.length - 1] + cfg.ribThickness / 2;

  // Chordwise window clear of every spar along the tube's ribs
  const st = (z: number) => getWingStation3D(cfg, z / half, 1, null, false);
  const sparX = (sp: (typeof through)[number], z: number) => st(z).xLE + (sp.posPercent / 100) * st(z).chord;
  const clr = (sp: (typeof through)[number]) => sp.sizeMm / 2 + hole / 2 + SPAR_WEB_MM;
  const foil = generateAirfoil(cfg.airfoil, 60);
  const fits = (x: number) =>
    ribs.every((z) => {
      const s = st(z);
      const fx = (x - s.xLE) / s.chord;
      return fx > 0.06 && fx < 0.7 && getAirfoilMidAndHeightAt(foil, fx).thickness * s.chord >= hole + 4;
    });
  const behindMain = Math.max(...ribs.map((z) => sparX(main, z))) + clr(main);
  const aheadMain = Math.min(...ribs.map((z) => sparX(main, z))) - clr(main);
  const nextAft = others
    .filter((sp) => sp.posPercent > main.posPercent)
    .map((sp) => Math.min(...ribs.map((z) => sparX(sp, z))) - clr(sp));
  const aftLimit = nextAft.length ? Math.min(...nextAft) : Math.min(...ribs.map((z) => st(z).xLE + 0.6 * st(z).chord));
  let x: number | null = null;
  // Prefer between the main and the next spar (nearer the main spar, where the wing is deeper)
  for (const f of [0.25, 0, 0.5, 0.75, 1]) {
    const c = behindMain + (aftLimit - behindMain) * f;
    if (aftLimit >= behindMain && fits(c)) {
      x = c;
      break;
    }
  }
  if (x === null)
    for (let c = aheadMain; c > aheadMain - 60; c -= 2)
      if (fits(c)) {
        x = c;
        break;
      }
  if (x === null) return null;

  // Level tube halfway between the airfoil mid line at R0 and at the outermost rib it passes
  const midY = (z: number) => {
    const s = st(z);
    return s.yBase + getAirfoilMidAndHeightAt(foil, (x! - s.xLE) / s.chord).midZ * s.chord;
  };
  const yc = (midY(ribs[0]) + midY(ribs[ribs.length - 1])) / 2;

  const material = cfg.materials.wingJoiner;
  const t = getMaterial(material).thicknessMm;
  const gap = hole;
  const zPod = ribs[0] - cfg.ribThickness / 2; // pod side (R0's inner face)
  // Caps span the pod inside: between the side walls on a box pod
  const wall = cfg.fuseShape === 'box' ? resolvePartSpec(cfg, 'fuse_side', cfg.materials.fuselage, getMaterial(cfg.materials.fuselage).thicknessMm).thicknessMm : 0;
  const capHalf = Math.min(getFuseDimsAtX(cfg, x).w / 2 - wall, zPod) - 0.5;
  return {
    x,
    yc,
    d,
    hole,
    halfL,
    ribCount: ribs.length,
    zPod,
    /** Side wall thickness on a box pod (0 without side walls). */
    wall,
    capHalf,
    t,
    material,
    gap,
    /** World X of the two ply box formers (ahead of / behind the tube). */
    plateXs: [x - gap / 2 - t / 2, x + gap / 2 + t / 2] as [number, number],
    /** Height of the solid band each box former keeps across the tube (caps + glue land). */
    bandH: gap + 2 * t + 6,
  };
}

/** M3 bolt clearance hole in the lock tab; the T-nut's barrel hole in the box former. */
const LOCK_BOLT_DIA = 3.2;
const LOCK_TNUT_DIA = 4.6;

/**
 * Wing lock of a flying wing half on the joiner tube: a ply tab glued through slots in R0 and R1 runs
 * inboard into the pod, flat against the aft face of the spar box's back former. Inside the pod it
 * reaches down below the tube's tunnel, where one M3 bolt (from behind) runs through the tab into a
 * T-nut pressed into the back former's front face. The halves can't slide off the tube, and the pod
 * stays on. Null when the tab doesn't fit R0/R1.
 */
export function getTubeLock(cfg: PlaneConfig) {
  const jt = getWingJoinTube(cfg);
  if (!jt) return null;
  const t = jt.t;
  const x = jt.plateXs[1] + jt.t / 2 + t / 2 + 0.3;
  const half = cfg.wingspan / 2;
  const ribZs = wingRibUs(cfg).map((u) => u * half);
  const foil = generateAirfoil(cfg.airfoil, 60);
  // Level tab at the tube's height, as tall as R0 and R1 allow (2.5 mm of rib left above and below)
  let hMax = Infinity;
  for (const z of ribZs.slice(0, 2)) {
    const s = getWingStation3D(cfg, z / half, 1, null, false);
    const fx = (x - s.xLE) / s.chord;
    if (fx <= 0.03 || fx >= 0.9) return null;
    const { midZ, thickness } = getAirfoilMidAndHeightAt(foil, fx);
    hMax = Math.min(hMax, 2 * ((thickness * s.chord) / 2 - 2.5 - Math.abs(jt.yc - (s.yBase + midZ * s.chord))));
  }
  const h = Math.min(14, hMax - 0.4);
  if (h < 8) return null;
  // Inner face of the pod side (the side wall's inner face on a box pod)
  const zInner = jt.zPod - jt.wall;
  const zBolt = zInner - 10;
  const yBolt = jt.yc - jt.bandH / 2 - 7;
  return {
    x,
    t,
    material: jt.material,
    yc: jt.yc,
    h,
    zOut: ribZs[1] + cfg.ribThickness / 2,
    zPod: jt.zPod,
    zInner,
    zIn: zBolt - 8,
    zBolt,
    yBolt,
    boltDia: LOCK_BOLT_DIA,
    tnutDia: LOCK_TNUT_DIA,
    /** Solid land around the bolt on the tab and the back former. */
    bossR: 7,
  };
}
