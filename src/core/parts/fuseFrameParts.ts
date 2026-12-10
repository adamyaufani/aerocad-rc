import * as THREE from 'three';
import type { FuseFrameConfig, PlaneConfig } from '../types';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { FRAME_BOT_STRINGERS, FRAME_TOP_STRINGERS, frameAtX, frameCornerSizes, frameSection, frameStringers, getFrameTopStartX, getFuseFrame, type FrameStringer } from '../geometry/fuseFrame';
import { getFirewallX } from '../geometry/fuselageShape';
import { offsetPolygonRobust, roundCorners, subtractPolygon, subtractPolygonAll, unionPolygons } from './clipper';
import { cleanLoop, clipV, polyAreaCentroid, polyHole } from './polygon';
import { stationFrame } from './frames';
import { SLOT_CLEARANCE_MM, type PartHole, type StickPart, type Vec2 } from './types';

/** Frame former rim and brace widths (mm). */
const RIM_MM = 6;
const BAR_MM = 6;

/** A rectangle along a stringer's normal: tangent half-width `hw`, from depth `d0` (inward, < 0) to `d1`. */
function stringerRect(s: FrameStringer, hw: number, d0: number, d1: number): Vec2[] {
  const [tu, tv] = [-s.nv, s.nu];
  const at = (a: number, d: number): Vec2 => [s.u + tu * a + s.nu * d, s.v + tv * a + s.nv * d];
  return [at(-hw, d0), at(hw, d0), at(hw, d1), at(-hw, d1)];
}

/** A straight bar of width `w` from a to b, run on past both ends. */
function bar(a: Vec2, b: Vec2, w: number): Vec2[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [dx, dy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const [nx, ny] = [-dy * (w / 2), dx * (w / 2)];
  const [ex, ey] = [dx * 10, dy * 10];
  return [
    [a[0] - ex + nx, a[1] - ey + ny],
    [b[0] + ex + nx, b[1] + ey + ny],
    [b[0] + ex - nx, b[1] + ey - ny],
    [a[0] - ex - nx, a[1] - ey - ny],
  ];
}

/**
 * Frame former at a station (local u across, v up, centred on the body centre line): the full
 * section above and below the side-wall band, narrowed by the wall thickness in the band, open
 * stringer notches round the caps. Lightened (unless `solid`) to a 6 mm rim with a bar along each band
 * edge, a centre post in each cap and an X across the band.
 */
export function buildFrameFormer(
  w: number,
  h: number,
  innerW: number,
  f: FuseFrameConfig,
  solid: boolean
): { outline: Vec2[]; holes: PartHole[]; bandTop: number; bandBot: number } {
  const { cT, cB } = frameCornerSizes(w, h, f);
  const bandTop = h / 2 - cT;
  const bandBot = -h / 2 + cB;
  let outline: Vec2[] = frameSection(w, h, 0, f).map(([u, v]): Vec2 => [u, v]);
  // The side walls cover the band: the former steps in by their thickness there
  for (const s of [-1, 1]) {
    const strip: Vec2[] = [
      [(s * innerW) / 2, bandBot],
      [s * (w / 2 + 5), bandBot],
      [s * (w / 2 + 5), bandTop],
      [(s * innerW) / 2, bandTop],
    ];
    const res = subtractPolygon(outline, strip);
    if (res.outline.length >= 3) outline = res.outline;
  }
  const stringers = frameStringers(w, h, f);
  const c = SLOT_CLEARANCE_MM;
  for (const s of stringers) {
    const res = subtractPolygon(outline, stringerRect(s, (f.stringerW + c) / 2, -(f.stringerT + c / 2), 5));
    if (res.outline.length >= 3) outline = res.outline;
  }
  outline = cleanLoop(outline);
  const holes: PartHole[] = [];
  if (solid) return { outline, holes, bandTop, bandBot };

  const inner = offsetPolygonRobust(outline, -RIM_MM);
  if (inner.length < 3) return { outline, holes, bandTop, bandBot };
  const xs = inner.map(([u]) => u);
  const [u0, u1] = [Math.min(...xs), Math.max(...xs)];
  const cuts: Vec2[][] = [
    bar([u0, bandTop], [u1, bandTop], BAR_MM),
    bar([u0, bandBot], [u1, bandBot], BAR_MM),
    bar([0, bandTop], [0, h / 2], BAR_MM),
    bar([0, bandBot], [0, -h / 2], BAR_MM),
  ];
  // X across the band (only where it is tall enough to be worth bracing)
  const bi = innerW / 2 - RIM_MM;
  if (bandTop - bandBot > 3 * BAR_MM) {
    cuts.push(bar([-bi, bandBot], [bi, bandTop], BAR_MM), bar([-bi, bandTop], [bi, bandBot], BAR_MM));
  }
  // Solid land round every stringer notch
  for (const s of stringers) cuts.push(stringerRect(s, f.stringerW / 2 + 4, -(f.stringerT + RIM_MM), 6));
  let pieces = [inner];
  for (const cut of cuts) pieces = pieces.flatMap((pc) => (pc.length >= 3 ? subtractPolygonAll(pc, cut) : []));
  for (const pc of pieces) {
    const r = roundCorners(pc, 2.5);
    const loop = r.length >= 3 ? r : pc;
    if (polyAreaCentroid(loop).area > 60) holes.push(polyHole(loop, 'LIGHTENING_HOLES'));
  }
  return { outline, holes, bandTop, bandBot };
}

/**
 * Caps on a box former ahead of the frame tail: below the side walls' bottom edge (firewall to cabin back)
 * and, with `withTop`, above their top edge (behind the wing, F4 to F6) the former runs out to the skin line
 * with rounded / chamfered corners and open notches for the cap's three stringers; between the walls the box
 * outline stays as it is.
 */
export function applyFrameCaps(
  outline: Vec2[],
  w: number,
  h: number,
  f: FuseFrameConfig,
  withTop: boolean
): { outline: Vec2[]; bandBot: number; bandTop: number } {
  const { cT, cB } = frameCornerSizes(w, h, f);
  const bandBot = -h / 2 + cB;
  const bandTop = withTop ? h / 2 - cT : Infinity;
  const sec = frameSection(w, h, 0, f).map(([u, v]): Vec2 => [u, v]);
  // Caps = the section beyond the band's edges (overlapping 0.5 mm so the union welds); box = the rest
  const caps = [clipV(sec, -Infinity, bandBot + 0.5), ...(withTop ? [clipV(sec, bandTop - 0.5, Infinity)] : [])];
  const box = clipV(outline, bandBot, bandTop);
  if (box.length < 3 || caps.some((c) => c.length < 3)) return { outline, bandBot, bandTop };
  let out = unionPolygons(box, caps);
  const stringers = frameStringers(w, h, f);
  const c = SLOT_CLEARANCE_MM;
  for (const k of withTop ? [...FRAME_TOP_STRINGERS, ...FRAME_BOT_STRINGERS] : FRAME_BOT_STRINGERS) {
    const res = subtractPolygon(out, stringerRect(stringers[k], (f.stringerW + c) / 2, -(f.stringerT + c / 2), 5));
    if (res.outline.length >= 3) out = res.outline;
  }
  return { outline: cleanLoop(out), bandBot, bandTop };
}

/**
 * The frame's balsa stringers (cut list): six strips, flush with the skin line in the formers' open
 * notches, to the tail post: the three top ones from the cabin former at the wing's trailing edge, the
 * three bottom ones from the firewall.
 */
export function buildFrameStringers(cfg: PlaneConfig): StickPart | null {
  const f = getFuseFrame(cfg);
  if (!f) return null;
  const podLen = getFuselagePodLength(cfg);
  const x0 = getFrameTopStartX(cfg);
  // Top stringers from the wing's trailing-edge former, bottom ones from the firewall
  const all = getFormerStationsX(cfg).map((x) => Math.min(Math.max(x, 0.5), podLen - 0.5));
  const xFw = getFirewallX(cfg);
  const xsTop = all.filter((x) => x >= x0 - 1);
  const xsBot = all.filter((x) => x >= xFw - 1);
  if (xsTop.length < 2 || xsBot.length < 2) return null;
  const W = f.stringerW;
  const T = f.stringerT;
  const pieces: THREE.Vector3[][][] = Array.from({ length: 6 }, () => []);
  for (const [xs, ks] of [
    [xsTop, FRAME_TOP_STRINGERS],
    [xsBot, FRAME_BOT_STRINGERS],
  ] as const) {
    for (const x of xs) {
      const d = getFuseDimsAtX(cfg, x);
      const m = stationFrame(x, d.zc);
      const st = frameStringers(d.w, d.h, frameAtX(cfg, x, f));
      // Where the caps are still small (the top corners at the wing's trailing edge) the strip's edges would
      // stand proud of the square box corner: its end is sanded flush with the box sides and top
      const hw = d.w / 2;
      const hh = d.h / 2;
      const flush = ([u, v]: Vec2): Vec2 => [Math.max(-hw, Math.min(hw, u)), Math.max(-hh, Math.min(hh, v))];
      for (const k of ks)
        pieces[k].push(stringerRect(st[k], W / 2, -T, 0).map((p) => flush(p)).map(([u, v]) => new THREE.Vector3(u, v, 0).applyMatrix4(m)));
    }
  }
  return {
    id: 'frame_stringer',
    label: 'Stringer Rangka Badan',
    kind: 'stringer',
    material: 'balsa_strip',
    sectionLabel: `${T}×${W}`,
    sectionArea: W * T,
    pieces,
  };
}
