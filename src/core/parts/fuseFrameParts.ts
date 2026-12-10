import * as THREE from 'three';
import type { FuseFrameConfig, PlaneConfig } from '../types';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { FRAME_BOT_STRINGERS, FRAME_TOP_STRINGERS, frameAtX, frameCornerSizes, frameSection, frameStringers, FRAME_TAIL_BOX_MATERIAL, getFrameTailBox, getFrameTopStartX, getFuseFrame, type FrameStringer } from '../geometry/fuseFrame';
import { getFirewallX, getSideWallTopY, getV2RearGlassKnee } from '../geometry/fuselageShape';
import { getFuseInnerWidth } from './fuseSides';
import { offsetPolygonRobust, subtractPolygon, unionPolygons } from './clipper';
import { cleanLoop, clipV, polyAreaCentroid, polyHole } from './polygon';
import { roundCorners } from './clipper';
import { getMaterial } from '../materials/materials';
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
  // With a tail box they end on its front former
  // (square on its front face)
  const xEnd = getFrameTailBox(cfg)?.x0 ?? Infinity;
  const endFace = (xs: number[]) => xs.map((x) => (Math.abs(x - xEnd) < 1 ? xEnd - getMaterial(cfg.materials.fuselage).thicknessMm / 2 : x));
  // (the Chamfer's cabin-end former F4 stops at the window sill: they start on the next one)
  const xsTop = endFace(all.filter((x) => x >= x0 - 1 && x <= xEnd + 1 && !(cfg.planeType === 'cessna172_chamfer' && Math.abs(x - x0) < 1)));
  const xsBot = endFace(all.filter((x) => x >= xFw - 1 && x <= xEnd + 1));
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

/** Box former inside the ply tail box: between its side walls (inner width) and its top / bottom plates. */
export function buildTailBoxFormer(h: number, innerW: number, t: number): { outline: Vec2[]; bandTop: number; bandBot: number } {
  const hv = h / 2 - t;
  const hu = innerW / 2;
  return {
    outline: [
      [-hu, -hv],
      [hu, -hv],
      [hu, hv],
      [-hu, hv],
    ],
    bandTop: hv,
    bandBot: -hv,
  };
}

/**
 * Top and bottom plates of the ply tail box (getFrameTailBox), its front former to the tail post: full body width, resting
 * on the box's side walls (outer face flush with the body's top / bottom line), corners sanded round with the
 * walls. The top one carries slots for the fin's tabs. Each bay between formers gets a rounded lightening
 * opening (not under the fin). Developed outline: u along the top / bottom line from the box front, v across.
 */
export function buildTailBoxPlates(cfg: PlaneConfig, fin: { tabs: number[]; tabLen: number; finT: number }): StructuralPart[] {
  const box = getFrameTailBox(cfg);
  if (!box) return [];
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const formers = getFormerStationsX(cfg).filter((x) => x > box.x0 + 1 && x < box.x1 - 1);
  const out: StructuralPart[] = [];
  for (const which of ['top', 'bot'] as const) {
    const id = which === 'top' ? 'tail_box_top' : 'tail_box_bot';
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, FRAME_TAIL_BOX_MATERIAL, box.t);
    const sgn = which === 'top' ? 1 : -1;
    const yAt = (x: number) => {
      const d = getFuseDimsAtX(cfg, Math.min(x, box.x1 - 0.01));
      return d.zc + (sgn * d.h) / 2;
    };
    const halfAt = (x: number) => getFuseDimsAtX(cfg, Math.min(x, box.x1 - 0.01)).w / 2;
    const n = Math.max(8, Math.ceil((box.x1 - box.x0) / 4));
    const xs = Array.from({ length: n + 1 }, (_, i) => box.x0 + ((box.x1 - box.x0) * i) / n);
    const ys = xs.map(yAt);
    const us = [0];
    for (let i = 1; i <= n; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(n, Math.max(1, from.findIndex((v) => v >= q)));
      const r = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + r * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const outline: Vec2[] = [...us.map((u, i): Vec2 => [u, -halfAt(xs[i])]), ...us.map((u, i): Vec2 => [u, halfAt(xs[i])]).reverse()];
    const holes: PartHole[] = [];
    const c = SLOT_CLEARANCE_MM;
    const finTabs = which === 'top' ? fin.tabs.filter((x) => x > box.x0 + 3 && x < box.x1 - 3) : [];
    for (const x of finTabs) holes.push({ shape: 'square', cx: uAt(x), cy: 0, w: fin.tabLen + c, h: fin.finT + c, layer: 'FIN_TAB_SLOT' });
    // Lightening: one rounded opening per bay, clear of the formers and the side walls' glue land
    const ends = [box.x0, ...formers, box.x1];
    for (let b = 0; b + 1 < ends.length; b++) {
      const [fa, fb] = [ends[b], ends[b + 1]];
      if (finTabs.some((x) => x > fa && x < fb)) continue; // the fin stands here
      const ua = uAt(fa) + tF / 2 + 8;
      const ub = uAt(fb) - (b + 2 === ends.length ? 8 : tF / 2 + 8);
      const hv = Math.min(halfAt(xAt(ua)), halfAt(xAt(ub))) - (t + 6);
      if (ub - ua < 20 || hv < 6) continue;
      const rect: Vec2[] = [
        [ua, -hv],
        [ub, -hv],
        [ub, hv],
        [ua, hv],
      ];
      const r = roundCorners(rect, Math.min(hv, 8));
      if (r.length >= 3) holes.push(polyHole(r, 'LIGHTENING_HOLES'));
    }
    out.push({
      id,
      label: which === 'top' ? 'Tail Box Atas (ply 3 mm, slot sirip)' : 'Tail Box Bawah (ply 3 mm)',
      kind: 'fuse_sheet',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real placement (following the top / bottom line) is `warp`
      instances: [which === 'top' ? frame(X, NEG(Z), Y, new THREE.Vector3(box.x0, ys[0], 0)) : frame(X, Z, NEG(Y), new THREE.Vector3(box.x0, ys[0], 0))],
      warp: (p) => {
        // u along the line, v across (−z on top, +z below), w outward; the outer face is flush with the line
        const x = xAt(p.x);
        const off = -t / 2 + p.z;
        const e = 0.5;
        const slope = (yAt(x + e) - yAt(x - e)) / (2 * e);
        const len = Math.hypot(1, slope);
        return new THREE.Vector3(x + (-slope / len) * sgn * off, yAt(x) + (1 / len) * sgn * off, sgn * -p.y);
      },
    });
  }
  return out;
}

/** Depth (mm) the rear-glass former reaches down between the side walls, below their top edge. */
const GLASS_FORMER_DROP_MM = 10;

/**
 * Small former at the rear glass's knee between F4 and F5 (Cessna Chamfer frame body): the top of the frame
 * section there, from just inside the side walls up to the body's top line, carrying the balsa sheet that
 * shapes the rear window's curve. Its shoulders sit on the walls' top edges, its lower edge glues between
 * them (no slots needed); a rim-6 opening lightens it.
 */
export function buildRearGlassFormer(cfg: PlaneConfig): StructuralPart | null {
  const f = getFuseFrame(cfg);
  const knee = getV2RearGlassKnee(cfg);
  if (!f || !knee) return null;
  const x = knee.xK;
  const d = getFuseDimsAtX(cfg, x);
  const wallTop = getSideWallTopY(cfg, x) - d.zc;
  if (d.h / 2 - wallTop < 8) return null;
  const innerW = getFuseInnerWidth(cfg, x);
  // Full section above the wall top; between the walls only below it
  // (recessed by the rear-glass sheet's thickness: the sheet lies on it, flush with the body line)
  const sec = offsetPolygonRobust(frameSection(d.w, d.h, 0, frameAtX(cfg, x, f)).map(([u, v]): Vec2 => [u, v]), -getRearGlassSheetT(cfg));
  const above = cleanLoop(clipV(sec, wallTop, Infinity));
  const below: Vec2[] = [
    [-innerW / 2 + 0.25, wallTop - GLASS_FORMER_DROP_MM],
    [innerW / 2 - 0.25, wallTop - GLASS_FORMER_DROP_MM],
    [innerW / 2 - 0.25, wallTop + 0.5],
    [-innerW / 2 + 0.25, wallTop + 0.5],
  ];
  if (above.length < 3) return null;
  const outline = cleanLoop(unionPolygons(above, [below]));
  const holes: PartHole[] = [];
  const inner = roundCorners(offsetPolygonRobust(outline, -6), 4);
  if (inner.length >= 3 && polyAreaCentroid(inner).area > 100) holes.push(polyHole(inner, 'LIGHTENING_HOLES'));
  const { thicknessMm: t, material } = resolvePartSpec(cfg, 'rear_glass_former', cfg.materials.fuselage, getMaterial(cfg.materials.fuselage).thicknessMm);
  return {
    id: 'rear_glass_former',
    label: `Former Kecil Jendela Belakang @ X=${Math.round(x)} (penopang sheet balsa)`,
    kind: 'former',
    material,
    thicknessMm: t,
    outline,
    holes,
    instances: [stationFrame(x, d.zc)],
  };
}

/** Balsa sheet round the rear window's curve (Cessna Chamfer): default thickness (mm). */
const REAR_GLASS_SHEET_T_MM = 1.5;

function getRearGlassSheetT(cfg: PlaneConfig): number {
  return resolvePartSpec(cfg, 'rear_glass_sheet', 'balsa_3mm', REAR_GLASS_SHEET_T_MM).thicknessMm;
}

/** The body's top chain at station x above the side walls' top edge, from −Z to +Z (station frame u, v). */
function topChain(cfg: PlaneConfig, f: FuseFrameConfig, x: number): { pts: Vec2[]; s: number[] } {
  const d = getFuseDimsAtX(cfg, x);
  const vw = getSideWallTopY(cfg, x) - d.zc;
  const loop = frameSection(d.w, d.h, 0, frameAtX(cfg, x, f)).map(([u, v]): Vec2 => [u, v]);
  // Start at the lowest point so the chain above the wall top is one run
  const lo = loop.reduce((b, p, i) => (p[1] < loop[b][1] ? i : b), 0);
  const ring = [...loop.slice(lo), ...loop.slice(0, lo), loop[lo]];
  const pts: Vec2[] = [];
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = [ring[i - 1], ring[i]];
    if ((a[1] - vw) * (b[1] - vw) < 0) {
      const k = (vw - a[1]) / (b[1] - a[1]);
      pts.push([a[0] + (b[0] - a[0]) * k, vw]);
    }
    if (b[1] > vw && i < ring.length - 1) pts.push(b);
  }
  if (pts.length && pts[0][0] > pts[pts.length - 1][0]) pts.reverse();
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, s };
}

/**
 * Cessna Chamfer: balsa sheet (1.5 mm) wrapped over the top of the body from the rear-glass former to F5,
 * shaping the curve below the rear window. It lies on the recessed glass former, its edges on the side
 * walls' top edges, and butts against F5's front face (F5 keeps the full line: the top stringers start
 * there). Bent: u = across the top (arc length), v = along x.
 */
export function buildRearGlassSheet(cfg: PlaneConfig): StructuralPart | null {
  const f = getFuseFrame(cfg);
  const knee = getV2RearGlassKnee(cfg);
  if (!f || !knee) return null;
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const xF5 = getFormerStationsX(cfg).find((x) => x > knee.xK + 1);
  if (xF5 == null) return null;
  const x0 = knee.xK - tF / 2;
  const x1 = xF5 - tF / 2;
  if (x1 - x0 < 10) return null;
  const spec = resolvePartSpec(cfg, 'rear_glass_sheet', 'balsa_3mm', REAR_GLASS_SHEET_T_MM);
  const t = spec.thicknessMm;
  const cache = new Map<number, ReturnType<typeof topChain>>();
  const chain = (x: number) => {
    const key = Math.round(x * 4) / 4;
    let c = cache.get(key);
    if (!c) cache.set(key, (c = topChain(cfg, f, key)));
    return c;
  };
  const n = Math.max(2, Math.ceil((x1 - x0) / 8));
  const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
  const half = xs.map((x) => chain(x).s[chain(x).s.length - 1] / 2);
  if (half.some((h) => !(h > 5))) return null;
  const outline: Vec2[] = [...xs.map((x, i): Vec2 => [half[i], x - x0]), ...xs.map((x, i): Vec2 => [-half[i], x - x0]).reverse()];
  const warp = (p: THREE.Vector3) => {
    const x = Math.min(x1, Math.max(x0, x0 + p.y));
    const { pts, s } = chain(x);
    const L = s[s.length - 1];
    const target = Math.min(L, Math.max(0, p.x + L / 2));
    let k = 1;
    while (k < pts.length - 1 && s[k] < target) k++;
    const fr = (target - s[k - 1]) / Math.max(1e-9, s[k] - s[k - 1]);
    const [a, b] = [pts[k - 1], pts[k]];
    const u = a[0] + (b[0] - a[0]) * fr;
    const v = a[1] + (b[1] - a[1]) * fr;
    const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // Outward normal of the chain (it runs −u → +u over the top): the tangent turned +90°
    const nu = -(b[1] - a[1]) / tl;
    const nv = (b[0] - a[0]) / tl;
    // Outer face on the body line, inner face t below
    const off = -t / 2 + p.z;
    const d = getFuseDimsAtX(cfg, x);
    // Station frame: u → −Z, v → +Y
    return new THREE.Vector3(x0 + p.y, d.zc + v + nv * off, -(u + nu * off));
  };
  const d0 = getFuseDimsAtX(cfg, x0);
  return {
    id: 'rear_glass_sheet',
    label: 'Sheet Balsa Lekukan Jendela Belakang',
    kind: 'fuse_sheet',
    material: spec.material,
    thicknessMm: t,
    outline,
    holes: [],
    // Nominal flat placement (qty); the bent placement is `warp`. u = −Z, v = +X, w = +Y
    instances: [frame(NEG(Z), X, Y, new THREE.Vector3(x0, d0.zc + d0.h / 2, 0))],
    warp: (p) => warp(p),
  };
}
