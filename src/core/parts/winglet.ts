import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getWingStation3D, getWingletStation, wingletCorners, wingletProfile } from '../geometry/stations';
import { X, Y, Z, frame } from './frames';
import { clipToBox, offsetPolygonRobust, roundCorners, subtractPolygon, subtractPolygonAll, unionPolygons } from './clipper';
import { holeInside, polyAreaCentroid, polyHole } from './polygon';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type PartHole, type StickPart, type StructuralPart, type Vec2 } from './types';

/** Dowel pins that key a winglet to its rib (bought rod, cut list). */
export const WINGLET_PIN_DIA = 3;
const PIN_LAYER = 'WINGLET_PIN';
/** Removable winglets: a disc magnet pair (one in the winglet tab, one in the rib) holds it on the pins. */
export const WINGLET_MAGNET_DIA = 6;
/** Frame and bar width around the winglet's lightening openings (laser-cut sheet only). */
const LIGHT_FRAME_MM = 6;

const rect = (u0: number, u1: number, v0: number, v1: number): Vec2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

/**
 * Winglets as kit parts, seated on a rib (getWingletStation: the tip rib, or near the body the rib
 * closest to the chosen gap): a flat sheet in the tail material (balsa for the built-up kit, foam for the
 * hybrid) glued face to face against the rib's outer face. Below the wing surface the sheet carries a tab
 * shaped like the rib (clear of the spars) for glue area, and two dowel pins through tab and rib line it
 * up. Removable (cfg.wingletRemovable): the pins are glued in the rib only and a disc magnet pair (winglet
 * tab + rib) holds the winglet on them, so the wing can be film-covered with the winglet off. Laser-cut
 * winglets get lightening openings above the wing surface (frame + raked bars; near the body also one
 * horizontal stiffener).
 * Returns the winglet part and the rib with the matching holes (other ribs unchanged).
 * Local u = world x, v = world y; one copy per side.
 */
export function buildWinglets(cfg: PlaneConfig, ribs: StructuralPart[]): { winglets: StructuralPart[]; ribs: StructuralPart[] } {
  if (!cfg.hasWinglets || cfg.wingletHeight <= 10) return { winglets: [], ribs };
  const wl = getWingletStation(cfg);
  const st = getWingStation3D(cfg, wl.u, 1, null, false);
  const profile = wingletProfile(cfg, st) as Vec2[];
  const material = cfg.materials.tail;
  const t = getMaterial(material).thicknessMm;
  const ribIdx = ribs.findIndex((p) => p.id === `rib_${wl.ribIndex}`);
  const rib = ribIdx >= 0 ? ribs[ribIdx] : null;
  const ribM = rib?.instances.find((m) => m.elements[14] > 0) ?? rib?.instances[0];

  let outline = profile;
  const holes: PartHole[] = [];
  let outRibs = ribs;
  if (rib && ribM) {
    const toWorld = (p: Vec2): Vec2 => {
      const w = new THREE.Vector3(p[0], p[1], 0).applyMatrix4(ribM);
      return [w.x, w.y];
    };
    // Tab: the rib's own shape under the winglet's base, notched clear of the spars
    const xs = profile.map(([x]) => x);
    let tab = clipToBox(rib.outline.map(toWorld), Math.min(...xs), Math.max(...xs), -1e4, 1e4);
    for (const h of rib.holes.filter((h) => h.layer === 'SPAR_HOLES')) {
      const [cx, cy] = toWorld([h.cx, h.cy]);
      const r = subtractPolygon(tab, rect(cx - h.w / 2 - 1, cx + h.w / 2 + 1, cy - h.h / 2 - 1, cy + h.h / 2 + 1));
      if (r.outline.length >= 3) tab = r.outline;
    }
    if (tab.length >= 3) {
      const u = unionPolygons(profile, [tab]);
      if (u.length >= 3) outline = u;
    }

    // Two dowel pins along the airfoil mean line inside the tab, clear of the rib's other holes
    const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
    const d = WINGLET_PIN_DIA + SLOT_CLEARANCE_MM;
    const ok: PartHole[] = [];
    for (let k = 0; k <= 24; k++) {
      const fx = 0.08 + (0.84 * k) / 24;
      const cu = fx * st.chord;
      const h: PartHole = { shape: 'round', cx: cu, cy: getAirfoilMidAndHeightAt(foil, fx).midZ * st.chord, w: d, h: d, layer: PIN_LAYER };
      const tooThin = getAirfoilMidAndHeightAt(foil, fx).thickness * st.chord < d + 4;
      const clear = rib.holes.every((o) => Math.abs(o.cx - h.cx) > (o.w + d) / 2 + 2 || Math.abs(o.cy - h.cy) > (o.h + d) / 2 + 2);
      const [wx, wy] = toWorld([h.cx, h.cy]);
      if (!tooThin && clear && holeInside(h, rib.outline) && holeInside({ ...h, cx: wx, cy: wy }, outline)) ok.push(h);
    }
    const pins = ok.length >= 2 && ok[ok.length - 1].cx - ok[0].cx >= 20 ? [ok[0], ok[ok.length - 1]] : ok.slice(0, 1);
    const ribHoles: PartHole[] = [...pins];
    // Removable: one magnet on the mean line between the pins (or behind a single pin), clear of them
    if (cfg.wingletRemovable && pins.length) {
      const md = WINGLET_MAGNET_DIA + 0.2;
      const cands: PartHole[] = [];
      for (let k = 0; k <= 48; k++) {
        const fx = 0.06 + (0.88 * k) / 48;
        const g = getAirfoilMidAndHeightAt(foil, fx);
        const h: PartHole = { shape: 'round', cx: fx * st.chord, cy: g.midZ * st.chord, w: md, h: md, layer: 'MAGNET' };
        if (g.thickness * st.chord < md + 3) continue;
        const clear = [...rib.holes, ...pins].every((o) => Math.hypot(o.cx - h.cx, o.cy - h.cy) > (Math.max(o.w, o.h) + md) / 2 + 2);
        const [wx, wy] = toWorld([h.cx, h.cy]);
        if (clear && holeInside(h, rib.outline) && holeInside({ ...h, cx: wx, cy: wy }, outline)) cands.push(h);
      }
      const mid = pins.reduce((a, p) => a + p.cx, 0) / pins.length;
      const mag = cands.sort((a, b) => Math.abs(a.cx - mid) - Math.abs(b.cx - mid))[0];
      if (mag) ribHoles.push(mag);
    }
    for (const h of ribHoles) {
      const [wx, wy] = toWorld([h.cx, h.cy]);
      holes.push({ ...h, cx: wx, cy: wy });
    }
    if (ribHoles.length) {
      outRibs = ribs.slice();
      outRibs[ribIdx] = { ...rib, holes: [...rib.holes, ...ribHoles] };
    }
  }

  // Lightening openings above the wing's top surface: the outline inset by the frame, split by bars
  // raked like the winglet's leading and trailing edges
  if (getMaterial(material).process === 'laser') {
    const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
    const yTop = st.yBase + Math.max(...foil.upper.map(([, y]) => y)) * st.chord + LIGHT_FRAME_MM;
    const yMax = Math.max(...profile.map(([, y]) => y));
    let pieces: Vec2[][] = [clipToBox(offsetPolygonRobust(profile, -LIGHT_FRAME_MM), -1e4, 1e4, yTop, 1e4)].filter((p) => p.length >= 3);
    const [a0, b0, b1, a1] = wingletCorners(cfg, st) as Vec2[]; // LE base, TE base, TE top, LE top
    const lerp = (p: Vec2, q: Vec2, f: number): Vec2 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    const midW = Math.hypot(...([0, 1].map((i) => lerp(b0, b1, 0.5)[i] - lerp(a0, a1, 0.5)[i]) as [number, number]));
    const n = yMax - yTop > 20 ? Math.max(1, Math.round(midW / 45)) : 1;
    for (let k = 1; k < n; k++) {
      const p = lerp(a0, b0, k / n);
      const q = lerp(a1, b1, k / n);
      const d = [q[0] - p[0], q[1] - p[1]];
      const l = Math.hypot(d[0], d[1]) || 1;
      const o: Vec2 = [(-d[1] / l) * (LIGHT_FRAME_MM / 2), (d[0] / l) * (LIGHT_FRAME_MM / 2)];
      const e = [(d[0] / l) * 20, (d[1] / l) * 20];
      const bar: Vec2[] = [
        [p[0] - e[0] + o[0], p[1] - e[1] + o[1]],
        [q[0] + e[0] + o[0], q[1] + e[1] + o[1]],
        [q[0] + e[0] - o[0], q[1] + e[1] - o[1]],
        [p[0] - e[0] - o[0], p[1] - e[1] - o[1]],
      ];
      pieces = pieces.flatMap((pc) => subtractPolygonAll(pc, bar));
    }
    // Near the body (twin fins, taller and more exposed): one horizontal stiffener across the openings
    if (wl.root) {
      const ym = (yTop + yMax - LIGHT_FRAME_MM) / 2;
      const hw = LIGHT_FRAME_MM / 2;
      pieces = pieces.flatMap((pc) => subtractPolygonAll(pc, [[-1e4, ym - hw], [1e4, ym - hw], [1e4, ym + hw], [-1e4, ym + hw]]));
    }
    for (const pc of pieces) {
      const r = roundCorners(pc, 3);
      const loop = r.length >= 3 ? r : pc;
      if (polyAreaCentroid(loop).area > 80) holes.push(polyHole(loop, 'LIGHTENING_HOLES'));
    }
  }

  const r = roundCorners(outline, 3);
  return {
    ribs: outRibs,
    winglets: [
      {
        id: 'winglet',
        label: `${wl.root ? `Sirip Sayap (di R${wl.ribIndex})` : 'Winglet'}${cfg.wingletRemovable ? ' (lepas pasang, magnet Ø6)' : ''}`,
        kind: 'winglet',
        material,
        thicknessMm: t,
        outline: r.length >= 3 ? r : outline,
        holes,
        instances: [-1, 1].map((side) => frame(X, Y, Z, new THREE.Vector3(0, 0, side * wl.planeZ))),
      },
    ],
  };
}

/** Dowel pins keying the winglets to their rib (cut list): one per pin hole, through winglet and rib. */
export function wingletPinSticks(cfg: PlaneConfig, parts: StructuralPart[]): StickPart[] {
  const w = parts.find((p) => p.kind === 'winglet');
  const pins = w?.holes.filter((h) => h.layer === PIN_LAYER) ?? [];
  if (!w || !pins.length) return [];
  const r = WINGLET_PIN_DIA / 2;
  const len = w.thicknessMm + cfg.ribThickness;
  const ring = (c: THREE.Vector3) =>
    Array.from({ length: 8 }, (_, k) => {
      const th = (k / 8) * Math.PI * 2;
      return new THREE.Vector3(c.x + r * Math.cos(th), c.y + r * Math.sin(th), c.z);
    });
  return [
    {
      id: 'winglet_pin',
      label: 'Pin Winglet',
      kind: 'pin',
      material: 'carbon_tube',
      sectionLabel: `Ø${WINGLET_PIN_DIA} rod`,
      sectionArea: Math.PI * r * r,
      pieces: w.instances.flatMap((m) => {
        const side = Math.sign(m.elements[14]) || 1;
        const zOut = m.elements[14] + (side * w.thicknessMm) / 2;
        return pins.map((h) => [ring(new THREE.Vector3(h.cx, h.cy, zOut)), ring(new THREE.Vector3(h.cx, h.cy, zOut - side * len))]);
      }),
    },
  ];
}
