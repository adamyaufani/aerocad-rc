import { getFuseFrame } from '../geometry/fuseFrame';
import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getCessnaStations, getFormerStationsX, getFuseDimsAtX } from '../geometry/fuselageShape';
import { subtractPolygon } from './clipper';
import { X, Y, Z, frame } from './frames';
import { cleanLoop } from './polygon';
import { SLOT_CLEARANCE_MM, type StructuralPart, type Vec2 } from './types';

/**
 * Laser-cut Top & Bottom Fuselage Keels (dorsal/ventral spine strips) for built-up chamfered/oval
 * fuselages (which have no flat box side walls). Each keel follows the exact former-to-former
 * spine curve in the centreline (X, Y) plane and carries half-lap interlocking slots at every
 * former station it crosses — matching classic laser-cut balsa kit construction.
 */
/** Keel cross-section and where the top/bottom keels run; shared with the formers' mating slots. */
export interface KeelSpec {
  t: number;
  depth: number;
  /** Fraction of the keel depth slotted from its inner edge (the former takes the rest from its outer edge) */
  slotFrac: number;
  bottom: [number, number] | null;
  top: [number, number][];
}

export function getKeelSpec(cfg: PlaneConfig, stations: { x: number }[]): KeelSpec | null {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.fuseShape === 'box' || stations.length < 3) return null;
  // Frame fuselage: stringers in the formers' notches take the keels' place
  if (getFuseFrame(cfg)) return null;
  const t = getMaterial(cfg.materials.fuselage).thicknessMm;
  const depth = Math.max(8, Math.min(13, Math.round(cfg.fuseHeight * 0.1)));
  const xStart = stations[0].x;
  const xEnd = stations[stations.length - 1].x;
  if (cfg.planeType === 'cessna172_chamfer') {
    const xTailStart = getCessnaStations(cfg).rearStepEnd;
    const top: [number, number][] = [[Math.max(cfg.wingOffsetX + cfg.rootChord + 2, xTailStart), xEnd]];
    return { t, depth, slotFrac: 0.52, bottom: [xTailStart, xEnd], top: top.filter(([a, b]) => b - a >= 35) };
  }
  const top: [number, number][] =
    cfg.wingMount === 'high'
      ? [
          [xStart, cfg.wingOffsetX - 2],
          [cfg.wingOffsetX + cfg.rootChord + 2, xEnd],
        ]
      : [[xStart, xEnd]];
  return { t, depth, slotFrac: 0.52, bottom: [xStart, xEnd], top: top.filter(([a, b]) => b - a >= 35) };
}

/**
 * Half-lap slot a former at station x needs for the keels (in its local frame: u = span, v = up,
 * centred on the fuselage centre line). The former takes the outer (1 − slotFrac) of the keel depth.
 */
export function keelSlotsForFormer(spec: KeelSpec | null, x: number, h: number): Vec2[][] {
  if (!spec) return [];
  const inside = ([a, b]: [number, number]) => x > a + 4 && x < b - 4;
  const hw = (spec.t + SLOT_CLEARANCE_MM) / 2;
  const d = spec.depth * (1 - spec.slotFrac) + SLOT_CLEARANCE_MM;
  const rect = (v0: number, v1: number): Vec2[] => [
    [-hw, v0],
    [hw, v0],
    [hw, v1],
    [-hw, v1],
  ];
  const out: Vec2[][] = [];
  if (spec.bottom && inside(spec.bottom)) out.push(rect(-h / 2 - 2, -h / 2 + d));
  if (spec.top.some(inside)) out.push(rect(h / 2 - d, h / 2 + 2));
  return out;
}

export function buildFuseKeels(
  cfg: PlaneConfig,
  stations: { x: number; t: number }[]
): StructuralPart[] {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.fuseShape === 'box') return [];
  if (stations.length < 3) return [];
  const spec = getKeelSpec(cfg, stations);
  if (!spec) return [];

  const material = cfg.materials.fuselage;
  const t = getMaterial(material).thicknessMm;
  const depth = Math.max(8, Math.min(13, Math.round(cfg.fuseHeight * 0.1)));
  const xs = getFormerStationsX(cfg);
  if (xs.length < 3) return [];

  const makeKeel = (
    id: string,
    label: string,
    xMin: number,
    xMax: number,
    side: 'top' | 'bottom'
  ): StructuralPart | null => {
    // Sample at the former stations inside [xMin, xMax] plus the endpoints so the keel hugs the skeleton
    const ptsX = Array.from(
      new Set([xMin, ...xs.filter((x) => x > xMin + 2 && x < xMax - 2), xMax])
    ).sort((a, b) => a - b);
    if (ptsX.length < 2 || xMax - xMin < 35) return null;

    const outer: Vec2[] = [];
    const inner: Vec2[] = [];
    for (const x of ptsX) {
      const d = getFuseDimsAtX(cfg, x);
      const yOut = side === 'top' ? d.zc + d.h / 2 : d.zc - d.h / 2;
      const yIn = side === 'top' ? yOut - depth : yOut + depth;
      outer.push([x, yOut]);
      inner.push([x, yIn]);
    }

    let outline = cleanLoop([...outer, ...inner.reverse()]);
    if (outline.length < 3) return null;

    // Cut half-lap interlocking slots on the inner edge at every intermediate former station
    for (const st of stations) {
      if (st.x <= xMin + 4 || st.x >= xMax - 4) continue;
      const d = getFuseDimsAtX(cfg, st.x);
      const yOut = side === 'top' ? d.zc + d.h / 2 : d.zc - d.h / 2;
      const hw = (st.t + SLOT_CLEARANCE_MM) / 2;
      const slotDepth = depth * 0.52;
      const y0 = side === 'top' ? yOut - depth - 2 : yOut + depth - slotDepth;
      const y1 = side === 'top' ? yOut - depth + slotDepth : yOut + depth + 2;
      const notch: Vec2[] = [
        [st.x - hw, y0],
        [st.x + hw, y0],
        [st.x + hw, y1],
        [st.x - hw, y1],
      ];
      const cut = subtractPolygon(outline, notch);
      if (cut.outline.length >= 3) outline = cut.outline;
    }

    return {
      id,
      label,
      kind: 'fuse_keel',
      material,
      thicknessMm: t,
      outline,
      holes: [],
      // u = +X (aft), v = +Y (up), w = +Z (thickness centred on fuselage centreline z = 0)
      instances: [frame(X, Y, Z, new THREE.Vector3(0, 0, 0))],
    };
  };

  const out: StructuralPart[] = [];
  if (spec.bottom) {
    const botKeel = makeKeel('fuse_keel_bot', 'Bottom Keel (Lunas Bawah)', spec.bottom[0], spec.bottom[1], 'bottom');
    if (botKeel) out.push(botKeel);
  }

  // 2. Top Keel: on high-wing planes, split around the wing saddle so it never collides with the wing
  if (cfg.wingMount === 'high') {
    const xStart = stations[0].x;
    const xEnd = stations[stations.length - 1].x;
    const fwdEnd = cfg.wingOffsetX - 2;
    const aftStart = Math.max(cfg.wingOffsetX + cfg.rootChord + 2, spec.bottom ? spec.bottom[0] : xStart);
    const topFwd = cfg.planeType === 'cessna172_chamfer' ? null : makeKeel('fuse_keel_top_fwd', 'Top Keel Depan (Cowl)', xStart, fwdEnd, 'top');
    const topAft = makeKeel('fuse_keel_top_aft', 'Top Keel Belakang (Spine)', aftStart, xEnd, 'top');
    if (topFwd) out.push(topFwd);
    if (topAft) out.push(topAft);
  } else if (spec.top.length > 0) {
    const topKeel = makeKeel('fuse_keel_top', 'Top Keel (Punggung Atas)', spec.top[0][0], spec.top[0][1], 'top');
    if (topKeel) out.push(topKeel);
  }

  return out;
}
