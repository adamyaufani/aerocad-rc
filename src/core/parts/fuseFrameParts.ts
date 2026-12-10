import * as THREE from 'three';
import type { FuseFrameConfig, PlaneConfig } from '../types';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { FRAME_BOT_STRINGERS, FRAME_TOP_STRINGERS, frameAtX, frameCornerSizes, frameSection, frameStringers, FRAME_COVER_MATERIAL, getFrameTailCover, getFrameTopStartX, getFuseFrame, type FrameStringer } from '../geometry/fuseFrame';
import { getFirewallX, getSideWallBotY, getSideWallTopY } from '../geometry/fuselageShape';
import { subtractPolygon, unionPolygons } from './clipper';
import { cleanLoop, clipV, polyHole } from './polygon';
import { NEG, X, Y, Z, frame, stationFrame } from './frames';
import { resolvePartSpec } from './overrides';
import { SLOT_CLEARANCE_MM, type PartHole, type StickPart, type StructuralPart, type Vec2 } from './types';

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

/**
 * Arc of a tail cover at station x, in the section frame (u across = +Z, v up from the centre line): the
 * skin line beyond the side walls' edge, ordered so the sheet's local v runs right → left over the top and
 * left → right under the bottom (right-handed with w outward). Cumulative length `s` per point.
 */
function coverArc(cfg: PlaneConfig, f: FuseFrameConfig, x: number, which: 'top' | 'bot') {
  const d = getFuseDimsAtX(cfg, x);
  const sec = frameSection(d.w, d.h, 0, frameAtX(cfg, x, f));
  const hw = d.w / 2;
  const top = which === 'top';
  const e = (top ? getSideWallTopY(cfg, x) : getSideWallBotY(cfg, x)) - d.zc;
  const inner = sec.filter(([, v]) => (top ? v > e + 1e-6 : v < e - 1e-6));
  const ang = ([u, v]: [number, number]) => Math.atan2(v, u);
  inner.sort((a, b) => ang(a) - ang(b));
  const pts: [number, number][] = top ? [[hw, e], ...inner, [-hw, e]] : [[-hw, e], ...inner, [hw, e]];
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, s, total: s[s.length - 1], zc: d.zc };
}

/** Point and outward normal at arc length q along a cover arc. */
function arcAt(arc: ReturnType<typeof coverArc>, q: number): { p: [number, number]; n: [number, number] } {
  const { pts, s } = arc;
  const qc = Math.min(arc.total, Math.max(0, q));
  let k = 1;
  while (k < pts.length - 1 && s[k] < qc) k++;
  const [a, b] = [pts[k - 1], pts[k]];
  const L = s[k] - s[k - 1] || 1;
  const t = (qc - s[k - 1]) / L;
  const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  let n: [number, number] = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
  if (n[0] * p[0] + n[1] * p[1] < 0) n = [-n[0], -n[1]];
  return { p, n };
}

/** Arc lengths where a cover arc crosses height v (on its first and second half: right and left on the top). */
function arcCrossings(arc: ReturnType<typeof coverArc>, v: number): number[] {
  const out: number[] = [];
  const { pts, s } = arc;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1][1], pts[i][1]];
    if ((a - v) * (b - v) <= 0 && a !== b) out.push(s[i - 1] + ((v - a) / (b - a)) * (s[i] - s[i - 1]));
  }
  return out;
}

/**
 * Ply tail covers of the frame body (getFrameTailCover): one bent over the top caps with a slot each side
 * where the stab passes and slots for the fin's tabs, one under the bottom caps. Developed outline: u along
 * the body from the cover's front, v across (arc length from the centre line).
 */
export function buildFrameTailCovers(
  cfg: PlaneConfig,
  opts: { finTabs: number[]; tabLen: number; finT: number; stab: { y: number; half: number; xa: number; xb: number } | null }
): StructuralPart[] {
  const f = getFuseFrame(cfg);
  const cov = getFrameTailCover(cfg);
  if (!f || !cov) return [];
  const out: StructuralPart[] = [];
  const n = Math.max(8, Math.ceil((cov.x1 - cov.x0) / 4));
  const xs = Array.from({ length: n + 1 }, (_, i) => cov.x0 + ((cov.x1 - cov.x0) * i) / n);
  for (const which of ['top', 'bot'] as const) {
    const id = which === 'top' ? 'frame_cover_top' : 'frame_cover_bot';
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, FRAME_COVER_MATERIAL, cov.t);
    const cache = new Map<number, ReturnType<typeof coverArc>>();
    const arcOf = (x: number) => {
      const key = Math.round(x * 4) / 4;
      let a = cache.get(key);
      if (!a) {
        a = coverArc(cfg, f, Math.min(cov.x1 - 0.5, Math.max(cov.x0, key)), which);
        cache.set(key, a);
      }
      return a;
    };
    const half = xs.map((x) => arcOf(x).total / 2);
    const outline: Vec2[] = [...xs.map((x, i): Vec2 => [x - cov.x0, -half[i]]), ...xs.map((x, i): Vec2 => [x - cov.x0, half[i]]).reverse()];
    const holes: PartHole[] = [];
    if (which === 'top') {
      const c = SLOT_CLEARANCE_MM;
      for (const x of opts.finTabs)
        if (x > cov.x0 + 3 && x < cov.x1 - 3)
          holes.push({ shape: 'square', cx: x - cov.x0, cy: 0, w: opts.tabLen + c, h: opts.finT + c, layer: 'FIN_TAB_SLOT' });
      // The stab passes through the cover's sides: a slot between the arc's crossings of its lower and
      // upper face, from its leading edge at the body to the tail post
      const sb = opts.stab;
      if (sb) {
        const xa = Math.max(cov.x0 + 2, sb.xa);
        const xb = Math.min(cov.x1 - 1, sb.xb);
        if (xb - xa > 5) {
          const m = Math.max(4, Math.ceil((xb - xa) / 3));
          const sx = Array.from({ length: m + 1 }, (_, i) => xa + ((xb - xa) * i) / m);
          for (const side of [0, 1]) {
            const lo: Vec2[] = [];
            const hi: Vec2[] = [];
            for (const x of sx) {
              const arc = arcOf(x);
              const cLo = arcCrossings(arc, sb.y - sb.half - arc.zc);
              const cHi = arcCrossings(arc, sb.y + sb.half - arc.zc);
              if (cLo.length < 2 || cHi.length < 2) continue;
              const pick = (cs: number[]) => (side === 0 ? cs[0] : cs[cs.length - 1]) - arc.total / 2;
              lo.push([x - cov.x0, pick(cLo)]);
              hi.push([x - cov.x0, pick(cHi)]);
            }
            if (lo.length >= 2) holes.push(polyHole([...lo, ...hi.reverse()], 'STAB_SLOT'));
          }
        }
      }
    }
    const d0 = getFuseDimsAtX(cfg, cov.x0);
    out.push({
      id,
      label: which === 'top' ? 'Penutup Ekor Atas (ply, slot stab & sirip)' : 'Penutup Ekor Bawah (ply)',
      kind: 'fuse_sheet',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real, bent placement is `warp`
      instances: [which === 'top' ? frame(X, NEG(Z), Y, new THREE.Vector3(cov.x0, d0.zc + d0.h / 2, 0)) : frame(X, Z, NEG(Y), new THREE.Vector3(cov.x0, d0.zc - d0.h / 2, 0))],
      warp: (p) => {
        const x = cov.x0 + p.x;
        const arc = arcOf(x);
        const { p: q, n: nn } = arcAt(arc, arc.total / 2 + p.y);
        const off = t / 2 + p.z;
        return new THREE.Vector3(x, arc.zc + q[1] + nn[1] * off, q[0] + nn[0] * off);
      },
      warpStepMm: 4,
    });
  }
  return out;
}
