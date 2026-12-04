import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getWingStation3D, getWingletStation, wingletProfile } from '../geometry/stations';
import { X, Y, Z, frame } from './frames';
import { clipToBox, roundCorners, subtractPolygon, unionPolygons } from './clipper';
import { holeInside } from './polygon';
import { RIB_FOIL_POINTS, SLOT_CLEARANCE_MM, type PartHole, type StickPart, type StructuralPart, type Vec2 } from './types';

/** Dowel pins that key a winglet to its rib (bought rod, cut list). */
export const WINGLET_PIN_DIA = 3;
const PIN_LAYER = 'WINGLET_PIN';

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
 * up. Returns the winglet part and the rib with the matching pin holes (other ribs unchanged).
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
    for (const h of pins) {
      const [wx, wy] = toWorld([h.cx, h.cy]);
      holes.push({ ...h, cx: wx, cy: wy });
    }
    if (pins.length) {
      outRibs = ribs.slice();
      outRibs[ribIdx] = { ...rib, holes: [...rib.holes, ...pins] };
    }
  }

  const r = roundCorners(outline, 3);
  return {
    ribs: outRibs,
    winglets: [
      {
        id: 'winglet',
        label: wl.root ? `Sirip Sayap (di R${wl.ribIndex})` : 'Winglet',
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
