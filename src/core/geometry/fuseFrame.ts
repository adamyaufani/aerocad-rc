import type { FrameCornerStyle, FuseFrameConfig, PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getCessnaStations, getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from './fuselageShape';
import { getTailFrame } from './tailPlanform';
import { getMaterial } from '../materials/materials';
import { SLOT_CLEARANCE_MM } from '../parts/types';

/**
 * Built-up frame fuselage (box + chamfer combined). Each former carries the full cross-section: a
 * middle band with straight sides, covered outside by a side-wall strip (the band only, not the
 * full body height), and top / bottom caps whose corners are square, chamfered or rounded. Balsa stringers
 * sit in open notches round the caps (centre line + one per corner) and shape the covering there.
 *
 * Section frame: u = across (+u = +Z), v = up, centred on the body centre line (zc).
 */

export const DEFAULT_FUSE_FRAME: FuseFrameConfig = {
  enabled: true,
  topStyle: 'round',
  topSize: 0.5,
  botStyle: 'round',
  botSize: 0.5,
  stringerW: 5,
  stringerT: 3,
  tailCover: true,
};

/** Points per corner of the section (fixed, so skin stations loft point to point). */
const CORNER_PTS = 7;

/** Active frame-fuselage config, or null. First model: the chamfered Cessna 172 (its tail cone). */
export function getFuseFrame(cfg: PlaneConfig): FuseFrameConfig | null {
  const f = cfg.fuseFrame;
  if (!f?.enabled || getBuildStyle(cfg) !== 'builtup' || cfg.planeType !== 'cessna172_chamfer') return null;
  const clampSize = (s: number) => Math.min(0.9, Math.max(0.15, s));
  return {
    ...DEFAULT_FUSE_FRAME,
    ...f,
    topSize: clampSize(f.topSize ?? DEFAULT_FUSE_FRAME.topSize),
    botSize: clampSize(f.botSize ?? DEFAULT_FUSE_FRAME.botSize),
  };
}

/** World X where the frame construction starts (behind the Cessna cabin); stations past it use it. */
export function getFuseFrameStartX(cfg: PlaneConfig): number {
  return cfg.fuseProfile === 'cessna_cabin' ? getCessnaStations(cfg).rearStepEnd : -Infinity;
}

/** True when station x is built as a frame section. */
export function isFrameStation(cfg: PlaneConfig, x: number): boolean {
  return !!getFuseFrame(cfg) && x > getFuseFrameStartX(cfg) + 1;
}

/**
 * World X where the top caps start growing: the cabin former at the wing's trailing edge (F4). Ahead of
 * it the top stays square (the wing sits on it); from there to the cabin's back former (F6) the caps grow
 * to full size, so F6 is already a full frame section and the tail runs on from it without a kink.
 */
export function getFrameTopStartX(cfg: PlaneConfig): number {
  return cfg.fuseProfile === 'cessna_cabin' ? getCessnaStations(cfg).cabinEnd : -Infinity;
}

/** True when station x carries rounded top caps (behind the top start). */
export function hasFrameTop(cfg: PlaneConfig, x: number): boolean {
  return !!getFuseFrame(cfg) && x > getFrameTopStartX(cfg) + 1;
}

/**
 * Top-cap size factor (0…1) at station x: 0 at the top start (F4), full at the frame start (F6). The bottom
 * caps run full size from the firewall to the tail.
 */
export function frameRampAt(cfg: PlaneConfig, x: number): number {
  const x0 = getFrameTopStartX(cfg);
  const x1 = getFuseFrameStartX(cfg);
  if (!Number.isFinite(x0) || !Number.isFinite(x1)) return 1;
  return Math.min(1, Math.max(0, (x - x0) / Math.max(x1 - x0, 1)));
}

/** The frame config at station x: top caps scaled by the ramp behind the cabin, bottom caps full size. */
export function frameAtX(cfg: PlaneConfig, x: number, f: FuseFrameConfig): FuseFrameConfig {
  const k = frameRampAt(cfg, x);
  return k >= 1 ? f : { ...f, topSize: f.topSize * k };
}

/** Stringer indices in frameStringers order: top centre + top corners, bottom centre + bottom corners. */
export const FRAME_TOP_STRINGERS = [0, 1, 2];
export const FRAME_BOT_STRINGERS = [3, 4, 5];

/** Corner sizes (mm) of the top and bottom caps for a w × h section. */
export function frameCornerSizes(w: number, h: number, f: FuseFrameConfig): { cT: number; cB: number } {
  const m = Math.min(w, h) / 2;
  let cT = f.topSize * m;
  let cB = f.botSize * m;
  // Leave at least a little straight band between the caps
  const over = cT + cB - (h - 4);
  if (over > 0) {
    cT -= over / 2;
    cB -= over / 2;
  }
  return { cT: Math.max(0.5, cT), cB: Math.max(0.5, cB) };
}

/** Top-right corner from the top edge (t = 0) to the side (t = 1), corner at the origin of (hw, hh). */
function cornerPoint(style: FrameCornerStyle, c: number, t: number): [number, number] {
  if (style === 'round') {
    const a = (Math.PI / 2) * (1 - t);
    return [-c + c * Math.cos(a), -c + c * Math.sin(a)];
  }
  if (style === 'chamfer') return [-c + c * t, -c * t];
  return t < 0.5 ? [-c + 2 * c * t, 0] : [0, -c * (2 * t - 1)];
}

/**
 * Frame cross-section (outer skin line), clockwise in (u, v) from the top-left corner's end on the top
 * edge, always 4 × CORNER_PTS points.
 */
export function frameSection(w: number, h: number, vc: number, f: FuseFrameConfig): [number, number][] {
  const hw = w / 2;
  const hh = h / 2;
  const { cT, cB } = frameCornerSizes(w, h, f);
  const corner = (sx: number, sy: number): [number, number][] => {
    const top = sy > 0;
    const style = top ? f.topStyle : f.botStyle;
    const c = Math.min(top ? cT : cB, hw - 0.5);
    const pts = Array.from({ length: CORNER_PTS }, (_, k): [number, number] => {
      const [a, b] = cornerPoint(style, c, k / (CORNER_PTS - 1));
      return [sx * (hw + a), vc + sy * (hh + b)];
    });
    return sx * sy < 0 ? pts.reverse() : pts;
  };
  const tl = corner(-1, 1);
  return [tl[tl.length - 1], ...corner(1, 1), ...corner(1, -1), ...corner(-1, -1), ...tl.slice(0, -1)];
}

/** The side-wall band at station x (world Y of its top and bottom edge). */
export function frameBandAt(cfg: PlaneConfig, x: number, f: FuseFrameConfig): { top: number; bot: number } {
  const d = getFuseDimsAtX(cfg, x);
  const { cT, cB } = frameCornerSizes(d.w, d.h, frameAtX(cfg, x, f));
  return { top: d.zc + d.h / 2 - cT, bot: d.zc - d.h / 2 + cB };
}

/** Stringer stations on a w × h section: point on the skin line and its outward unit normal. */
export interface FrameStringer {
  u: number;
  v: number;
  nu: number;
  nv: number;
}

/** Six stringers: top centre, the two top corners, bottom centre and the two bottom corners. */
export function frameStringers(w: number, h: number, f: FuseFrameConfig): FrameStringer[] {
  const hw = w / 2;
  const hh = h / 2;
  const { cT, cB } = frameCornerSizes(w, h, f);
  const out: FrameStringer[] = [];
  for (const sy of [1, -1]) {
    const style = sy > 0 ? f.topStyle : f.botStyle;
    const c = Math.min(sy > 0 ? cT : cB, hw - 0.5);
    const [a, b] = cornerPoint(style, c, 0.5);
    const r = Math.SQRT1_2;
    out.push({ u: 0, v: sy * hh, nu: 0, nv: sy });
    for (const sx of [-1, 1]) out.push({ u: sx * (hw + a), v: sy * (hh + b), nu: sx * r, nv: sy * r });
  }
  return out;
}

/** Ply of the tail covers. */
export const FRAME_COVER_MATERIAL = 'plywood_1_5mm' as const;

/**
 * Tail covers of the frame body: ply sheets bent over the top and bottom caps (from the side walls' top /
 * bottom edge round the corners) from the second frame former behind the cabin (F8) to the tail post, for
 * a stiff tail where the stab and fin bear. Null when off or without such a former.
 */
export function getFrameTailCover(cfg: PlaneConfig): { x0: number; x1: number; t: number } | null {
  const f = getFuseFrame(cfg);
  if (!f || f.tailCover === false) return null;
  const behind = getFormerStationsX(cfg).filter((s) => s > getFuseFrameStartX(cfg) + 1);
  const x0 = behind[1];
  const x1 = getFuselagePodLength(cfg);
  if (x0 == null || x1 - x0 < 30) return null;
  return { x0, x1, t: getMaterial(FRAME_COVER_MATERIAL).thicknessMm };
}

/**
 * Under the tail cover the side walls stop just below the stab (it passes through the cover, not the
 * walls): the walls' top edge dips from 20 mm ahead of the stab's leading edge. Returns the cap (world Y)
 * for the wall top at x, or Infinity.
 */
export function frameCoverWallTopCap(cfg: PlaneConfig, x: number): number {
  const cov = getFrameTailCover(cfg);
  const tf = getTailFrame(cfg);
  if (!cov || !tf.hasStab) return Infinity;
  const half = (getMaterial(cfg.materials.tail).thicknessMm + SLOT_CLEARANCE_MM) / 2;
  const yCap = tf.hY - half - 3;
  const xa = Math.max(cov.x0 + 5, tf.hX - 20);
  const xb = Math.max(xa + 1, tf.hX - 5);
  if (x <= xa) return Infinity;
  if (x >= xb) return yCap;
  // Blend down from the band's top edge (which is above yCap) over xa…xb
  const top = frameBandAt(cfg, xa, getFuseFrame(cfg)!).top;
  const s = (x - xa) / (xb - xa);
  return Math.max(yCap, top + (yCap - top) * s);
}
