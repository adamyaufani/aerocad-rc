import type { FrameCornerStyle, FuseFrameConfig, PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getCessnaStations, getFuseDimsAtX, getFuselagePodLength } from './fuselageShape';
import { getMaterial } from '../materials/materials';
import { getTailFrame } from './tailPlanform';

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
  tailBox: true,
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

/**
 * The frame config at station x: top caps scaled by the ramp behind the cabin, bottom caps full size; with
 * a tail box both shrink over a fixed run ahead of the box to its sanded corner radius (the ply thickness) and stay so.
 */
export function frameAtX(cfg: PlaneConfig, x: number, f: FuseFrameConfig): FuseFrameConfig {
  const k = frameRampAt(cfg, x);
  let out = k >= 1 ? f : { ...f, topSize: f.topSize * k };
  const box = getFrameTailBox(cfg);
  if (box && x > box.xPrev) {
    const d = getFuseDimsAtX(cfg, x);
    const small = Math.min(1, box.t / Math.max(Math.min(d.w, d.h) / 2, 1));
    const s = Math.min(1, (x - box.xPrev) / Math.max(box.x0 - box.xPrev, 1));
    out = { ...out, topSize: out.topSize + (small - out.topSize) * s, botSize: out.botSize + (small - out.botSize) * s };
  }
  return out;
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

/** Ply of the tail box. */
export const FRAME_TAIL_BOX_MATERIAL = 'plywood_3mm' as const;

const tailBoxCache = new WeakMap<PlaneConfig, { x0: number; xPrev: number; x1: number; t: number } | null>();

/**
 * Tail box of the frame body: from its front former (just ahead of the stab, getTailModuleStations) to the tail post the
 * tail is a ply box (own side walls joined to the main walls with a dovetail seam on the box front, top and bottom
 * plates); its corners are sanded round. The frame caps shrink from full size at F7 to the sanding radius
 * (the ply thickness) at the box front so the stringers run out onto the box corners. Null when off.
 */
export function getFrameTailBox(cfg: PlaneConfig): { x0: number; xPrev: number; x1: number; t: number } | null {
  if (tailBoxCache.has(cfg)) return tailBoxCache.get(cfg)!;
  let res: { x0: number; xPrev: number; x1: number; t: number } | null = null;
  const mod = getTailModuleStations(cfg);
  if (mod) {
    const x0 = mod[0];
    // The caps shrink over a fixed run ahead of the box (one module bay), not up to the previous former, so
    // the box front and the seam on it stay the same whatever the former count
    const xPrev = Math.max(getFuseFrameStartX(cfg), x0 - TAIL_BOX_CAP_RUN_MM);
    res = { x0, xPrev, x1: getFuselagePodLength(cfg), t: getMaterial(FRAME_TAIL_BOX_MATERIAL).thicknessMm };
  }
  tailBoxCache.set(cfg, res);
  return res;
}

/** Gap between the tail box's front former and the stab's leading edge at the wall (mm). */
const TAIL_BOX_AHEAD_OF_STAB_MM = 22;
/** Run ahead of the tail box over which the frame's corner caps shrink to the box's sanding radius (mm). */
const TAIL_BOX_CAP_RUN_MM = 100;

/**
 * Former stations of the tail module (frame body with a ply tail box): [box front, tail post], set by the
 * tail alone so the former count never moves them. The box front stands just ahead of the stab (the whole
 * stab sits in the box); ahead of it the frame (formers + stringers) runs on and the fin's long root
 * fillet rests on the top centre stringer. The former count only spreads the formers ahead of the box.
 * Null when there is no tail box.
 */
export function getTailModuleStations(cfg: PlaneConfig): number[] | null {
  const f = getFuseFrame(cfg);
  if (!f || f.tailBox === false || cfg.fuseProfile !== 'cessna_cabin' || !cfg.hasTail) return null;
  const post = getFuselagePodLength(cfg);
  const x0 = Math.max(getCessnaStations(cfg).rearStepEnd + 60, getTailFrame(cfg).hX - TAIL_BOX_AHEAD_OF_STAB_MM);
  return post - x0 >= 30 ? [x0, post] : null;
}

/** True when station x is inside the tail box (behind its front former). */
export function isTailBoxStation(cfg: PlaneConfig, x: number): boolean {
  const b = getFrameTailBox(cfg);
  return !!b && x > b.x0 + 1;
}
