import * as THREE from 'three';
import type { FuseFrameConfig, PlaneConfig } from '../types';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { FRAME_BOT_STRINGERS, FRAME_TOP_STRINGERS, frameAtX, frameCornerSizes, frameSection, frameStringers, getFrameTopStartX, getFuseFrame, type FrameStringer } from '../geometry/fuseFrame';
import { getFirewallX } from '../geometry/fuselageShape';
import { subtractPolygon, unionPolygons } from './clipper';
import { cleanLoop, clipV } from './polygon';
import { stationFrame } from './frames';
import { SLOT_CLEARANCE_MM, type StickPart, type Vec2 } from './types';

/** A rectangle along a stringer's normal: tangent half-width `hw`, from depth `d0` (inward, < 0) to `d1`. */
function stringerRect(s: FrameStringer, hw: number, d0: number, d1: number): Vec2[] {
  const [tu, tv] = [-s.nv, s.nu];
  const at = (a: number, d: number): Vec2 => [s.u + tu * a + s.nu * d, s.v + tv * a + s.nv * d];
  return [at(-hw, d0), at(hw, d0), at(hw, d1), at(-hw, d1)];
}

/**
 * Frame former at a station (local u across, v up, centred on the body centre line): the full
 * section above and below the side-wall band, narrowed by the wall thickness in the band, open
 * stringer notches round the caps. The caller lightens it like the cabin's back former (rim + X).
 */
export function buildFrameFormer(
  w: number,
  h: number,
  innerW: number,
  f: FuseFrameConfig
): { outline: Vec2[]; bandTop: number; bandBot: number } {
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
  return { outline: cleanLoop(outline), bandTop, bandBot };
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
