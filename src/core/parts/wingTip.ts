import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { generateAirfoil } from '../airfoil/naca';
import { getTipBlendStartU, getWingStation3D, tipBlendStation } from '../geometry/stations';
import { offsetPolygonRobust, roundCorners, subtractPolygonAll } from './clipper';
import { cleanLoop, polyAreaCentroid, polyHole, vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartHole, type StructuralPart, type Vec2 } from './types';

/** Frame width of the tip plate (rim and bars under the webs). */
const TIP_FRAME_MM = 6;
/** Chord fractions (at the last rib) where the tip webs start; they run out toward the tip. */
const WEB_FRACS = [0.16, 0.42, 0.7];

/**
 * Built-up rounded wingtip, laser cut in rib balsa (like a classic laser kit): a flat tip plate lying on
 * the bottom of the wing outboard of the last rib, shaped like the rounded tip in plan view, with
 * lightening openings between bars; on the bars stand tapered webs (one per WEB_FRACS) that carry the
 * covering from the last rib's top surface down to the plate edge. Butt-glued to the last rib's outer
 * face. Only for the built-up style with a rounded tip (no tip winglets).
 */
export function buildWingTipParts(cfg: PlaneConfig): StructuralPart[] {
  const uR = getTipBlendStartU(cfg);
  if (getBuildStyle(cfg) !== 'builtup' || uR >= 1) return [];
  const t = cfg.ribThickness;
  const material = cfg.materials.wingRibs;
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const half = cfg.wingspan / 2;
  const dih = (cfg.dihedralDeg * Math.PI) / 180;
  const stR = getWingStation3D(cfg, uR, 1, null, false);
  const z0 = stR.z + t / 2; // last rib's outer face
  const sLen = (half - z0) / Math.cos(dih); // plate length along the span (in its tilted plane)
  if (sLen < 15) return [];

  // Plate: bottom at the lowest point of the root-of-tip section, following the dihedral
  const lowMin = Math.min(...foil.lower.map(([, y]) => y));
  const yBot0 = stR.yBase + lowMin * stR.chord;
  const station = (s: number) => {
    const z = z0 + s * Math.cos(dih);
    return tipBlendStation(getWingStation3D(cfg, Math.min(1, z / half), 1, null, false), uR);
  };
  const plateTopY = (s: number) => yBot0 + t + s * Math.sin(dih);

  // Plan outline in plate coordinates (u = world x, v = s along the span from the rib face)
  const n = 16;
  const ss = Array.from({ length: n + 1 }, (_, k) => sLen * Math.sin((k / n) * (Math.PI / 2)));
  const le = ss.map((s): Vec2 => [station(s).xLE, s]);
  const te = ss.map((s): Vec2 => [station(s).xLE + station(s).chord, s]);
  const outline = cleanLoop([...te, ...le.slice().reverse()]);

  // Webs: straight lines from the rib face toward the tip; height = upper skin above the plate top
  const upper = foil.upper as Vec2[];
  const webs = WEB_FRACS.map((f, i) => {
    const xa = stR.xLE + f * stR.chord;
    const sb = sLen * 0.92;
    const stb = station(sb);
    const xb = stb.xLE + f * stb.chord;
    const dirU = (xb - xa) / sb; // x change per mm of span
    const prof: Vec2[] = [];
    let sEnd = 0;
    for (let k = 0; k <= 40; k++) {
      const s = (sLen * k) / 40;
      const st = station(s);
      const x = xa + dirU * s;
      const fx = (x - st.xLE) / Math.max(st.chord, 1e-6);
      if (fx < 0.005 || fx > 0.995) break;
      const h = st.yBase + vAt(upper, fx) * st.chord - plateTopY(s);
      if (h < 1.5) break;
      prof.push([s, h]);
      sEnd = s;
    }
    return { i, xa, dirU, prof, sEnd };
  }).filter((w) => w.prof.length >= 3 && w.sEnd > 12);

  // Openings: the plate inset by the frame width, split by bars under the webs
  const holes: PartHole[] = [];
  let pieces: Vec2[][] = [offsetPolygonRobust(outline, -TIP_FRAME_MM)].filter((p) => p.length >= 3);
  for (const w of webs) {
    const x0 = w.xa;
    const x1 = w.xa + w.dirU * (w.sEnd + 30);
    const s1 = w.sEnd + 30;
    const nx = -s1;
    const ny = x1 - x0;
    const nl = Math.hypot(nx, ny) || 1;
    const hw = TIP_FRAME_MM / 2;
    const ox = (nx / nl) * hw;
    const oy = (ny / nl) * hw;
    const bar: Vec2[] = [
      [x0 + ox, -5 + oy],
      [x1 + ox, s1 + oy],
      [x1 - ox, s1 - oy],
      [x0 - ox, -5 - oy],
    ];
    pieces = pieces.flatMap((p) => subtractPolygonAll(p, bar));
  }
  for (const p of pieces) {
    const r = roundCorners(p, 3);
    const pc = r.length >= 3 ? r : p;
    if (polyAreaCentroid(pc).area > 60) holes.push(polyHole(pc, 'LIGHTENING_HOLES'));
  }

  // Plate frames: u = X, v = along the span in the dihedral plane, w = u × v (right-handed)
  const plateFrame = (side: -1 | 1) => {
    const v = new THREE.Vector3(0, Math.sin(dih), side * Math.cos(dih));
    const u = new THREE.Vector3(1, 0, 0);
    const w = new THREE.Vector3().crossVectors(u, v);
    // the plate's mid-plane sits t/2 above its bottom
    const origin = new THREE.Vector3(0, yBot0 + t / 2, side * z0);
    return new THREE.Matrix4().makeBasis(u, v, w).setPosition(origin);
  };

  const parts: StructuralPart[] = [
    {
      id: 'wing_tip_plate',
      label: 'Pelat Ujung Sayap',
      kind: 'wing_tip',
      material,
      thicknessMm: t,
      outline,
      holes,
      instances: [plateFrame(-1), plateFrame(1)],
    },
  ];

  // Web frames: u along the web's line in the plate plane, v = the plate's up normal, w = u × v
  for (const w of webs) {
    const webOutline = cleanLoop([[0, 0], ...w.prof.map(([s, h]): Vec2 => [s * Math.hypot(1, w.dirU), h]), [w.sEnd * Math.hypot(1, w.dirU), 0]]);
    const instances = ([-1, 1] as const).map((side) => {
      const span = new THREE.Vector3(0, Math.sin(dih), side * Math.cos(dih));
      const dir = new THREE.Vector3(w.dirU, 0, 0).add(span).normalize();
      const up = new THREE.Vector3(0, Math.cos(dih), -side * Math.sin(dih));
      const nrm = new THREE.Vector3().crossVectors(dir, up);
      const origin = new THREE.Vector3(w.xa, yBot0 + t, side * z0);
      return new THREE.Matrix4().makeBasis(dir, up, nrm).setPosition(origin);
    });
    parts.push({
      id: `wing_tip_web_${w.i}`,
      label: `Sirip Ujung Sayap ${w.i + 1}`,
      kind: 'wing_tip',
      material,
      thicknessMm: t,
      outline: webOutline,
      holes: [],
      instances,
    });
  }
  return parts;
}
