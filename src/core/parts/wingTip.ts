import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { generateAirfoil } from '../airfoil/naca';
import { getTipExtMm, getTipStation, getWingStation3D } from '../geometry/stations';
import { offsetPolygonRobust, roundCorners, subtractPolygonAll } from './clipper';
import { cleanLoop, polyAreaCentroid, polyHole, vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartHole, type StructuralPart, type Vec2 } from './types';

/** Frame width of the tip plate (rim and bars under the tip ribs). */
const TIP_FRAME_MM = 6;

/**
 * Built-up rounded wingtip (laser kit), an add-on outboard of the tip rib (getTipExtMm): a horizontal
 * base plate on the chord line, shaped like the rounded tip in plan view, with lightening openings
 * between bars; on the bars stand 3–4 small tip ribs running parallel to the main spar, each as tall
 * as the covering above the plate. Plate and tip ribs are butt-glued to the tip rib's outer face.
 * Only for the built-up style with a rounded tip (no tip winglets).
 */
export function buildWingTipParts(cfg: PlaneConfig): StructuralPart[] {
  const ext = getTipExtMm(cfg);
  if (getBuildStyle(cfg) !== 'builtup' || ext <= 0) return [];
  const material = cfg.materials.wingRibs;
  const t = getMaterial(material).thicknessMm;
  const foil = generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS);
  const half = cfg.wingspan / 2;
  const dih = (cfg.dihedralDeg * Math.PI) / 180;
  const zFace = cfg.ribThickness / 2; // tip rib's outer face, outboard of u = 1
  const len = (ext - zFace) / Math.cos(dih); // plate length along the span (in its tilted plane)
  if (len < 15) return [];

  // Section at distance v (along the plate) from the tip rib's face
  const station = (v: number) => getTipStation(cfg, (zFace + v * Math.cos(dih)) / ext, 1);
  const st0 = station(0);
  // Plate bottom on the chord line, following the dihedral
  const yBot0 = st0.yBase;
  const plateTopY = (v: number) => yBot0 + t + v * Math.sin(dih);

  // Plan outline in plate coordinates (u = world x, v = along the span from the rib face)
  const n = 16;
  const vs = Array.from({ length: n + 1 }, (_, k) => len * Math.sin((k / n) * (Math.PI / 2)));
  const le = vs.map((v): Vec2 => [station(v).xLE, v]);
  const te = vs.map((v): Vec2 => [station(v).xLE + station(v).chord, v]);
  const outline = cleanLoop([...te, ...le.slice().reverse()]);

  // Tip ribs parallel to the main spar (its x moves by `slope` per mm of span), evenly over the chord
  const sparF = (cfg.spars.find((s) => s.id === 'main' && s.enabled) ?? cfg.spars.find((s) => s.enabled))?.posPercent ?? 25;
  const slope = (cfg.sweepMm + (sparF / 100) * (cfg.tipChord - cfg.rootChord)) / Math.max(half, 1);
  const count = st0.chord >= 200 ? 4 : 3;
  const upper = foil.upper as Vec2[];
  const webs = Array.from({ length: count }, (_, i) => {
    const f = 0.14 + (0.72 * i) / (count - 1);
    const xa = st0.xLE + f * st0.chord;
    const dirU = slope * Math.cos(dih); // x change per mm along the plate
    const prof: Vec2[] = [];
    let vEnd = 0;
    for (let k = 0; k <= 48; k++) {
      const v = (len * k) / 48;
      const st = station(v);
      const fx = (xa + dirU * v - st.xLE) / Math.max(st.chord, 1e-6);
      if (fx < 0.01 || fx > 0.99) break;
      const h = st.yBase + vAt(upper, fx) * st.chord - plateTopY(v);
      if (h < 1.5) break;
      prof.push([v, h]);
      vEnd = v;
    }
    return { i, xa, dirU, prof, vEnd };
  }).filter((w) => w.prof.length >= 3 && w.vEnd > 8);

  // Openings: the plate inset by the frame width, split by bars under the tip ribs
  const holes: PartHole[] = [];
  let pieces: Vec2[][] = [offsetPolygonRobust(outline, -TIP_FRAME_MM)].filter((p) => p.length >= 3);
  for (const w of webs) {
    const hw = TIP_FRAME_MM / 2;
    const x0 = w.xa - w.dirU * 5;
    const x1 = w.xa + w.dirU * (len + 5);
    const bar: Vec2[] = [
      [x0 - hw, -5],
      [x1 - hw, len + 5],
      [x1 + hw, len + 5],
      [x0 + hw, -5],
    ];
    pieces = pieces.flatMap((p) => subtractPolygonAll(p, bar));
  }
  for (const p of pieces) {
    const r = roundCorners(p, 3);
    const pc = r.length >= 3 ? r : p;
    if (polyAreaCentroid(pc).area > 60) holes.push(polyHole(pc, 'LIGHTENING_HOLES'));
  }

  const z0 = getWingStation3D(cfg, 1, 1, null, false).z + zFace;
  const spanDir = (side: -1 | 1) => new THREE.Vector3(0, Math.sin(dih), side * Math.cos(dih));
  const upDir = (side: -1 | 1) => new THREE.Vector3(0, Math.cos(dih), -side * Math.sin(dih));

  // Plate frames: u = X, v = along the span in the dihedral plane, w = u × v (right-handed); mid-plane t/2 above the chord line
  const plateFrame = (side: -1 | 1) => {
    const u = new THREE.Vector3(1, 0, 0);
    const v = spanDir(side);
    const origin = new THREE.Vector3(0, yBot0, side * z0).addScaledVector(upDir(side), t / 2);
    return new THREE.Matrix4().makeBasis(u, v, new THREE.Vector3().crossVectors(u, v)).setPosition(origin);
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

  // Tip rib frames: u along the rib's line in the plate plane, v = the plate's up normal, w = u × v
  for (const w of webs) {
    const k = Math.hypot(1, w.dirU);
    const webOutline = cleanLoop([[0, 0], ...w.prof.map(([v, h]): Vec2 => [v * k, h]), [w.vEnd * k, 0]]);
    const instances = ([-1, 1] as const).map((side) => {
      const dir = new THREE.Vector3(w.dirU, 0, 0).add(spanDir(side)).normalize();
      const up = upDir(side);
      const origin = new THREE.Vector3(w.xa, yBot0, side * z0).addScaledVector(up, t);
      return new THREE.Matrix4().makeBasis(dir, up, new THREE.Vector3().crossVectors(dir, up)).setPosition(origin);
    });
    parts.push({
      id: `wing_tip_web_${w.i}`,
      label: `Rib Ujung Sayap ${w.i + 1}`,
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
