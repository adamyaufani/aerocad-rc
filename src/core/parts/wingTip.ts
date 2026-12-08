import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { generateWingAirfoil } from '../airfoil/naca';
import { getTipExtMm, getTipPlateLine, getTipStation, getWingStation3D, tipPointToWorld, tipSkinY } from '../geometry/stations';
import { offsetPolygonRobust, roundCorners, subtractPolygonAll } from './clipper';
import { getWingStock } from './builtupStock';
import { cleanLoop, polyAreaCentroid, polyHole, vAt } from './polygon';
import { RIB_FOIL_POINTS, type PartHole, type StructuralPart, type Vec2 } from './types';

/** Frame width of the tip plate (rim and bars under the tip ribs). */
const TIP_FRAME_MM = 6;

/**
 * Built-up rounded wingtip (laser kit), an add-on outboard of the tip rib (getTipExtMm): a flat base
 * plate parallel to the chord at the height of the spar centres (getTipPlateLine), shaped like the
 * rounded tip in plan view (TE straight on from the wing's TE / aileron), with lightening openings
 * between bars; on the bars stand 3–4 small tip ribs running parallel to the main spar, each as tall
 * as the covering above the plate. Plate and tip ribs are butt-glued to the tip rib's outer face.
 * Only for the built-up style with a rounded tip (no tip winglets).
 */
export function buildWingTipParts(cfg: PlaneConfig): StructuralPart[] {
  const ext = getTipExtMm(cfg);
  const plate = getTipPlateLine(cfg);
  if (getBuildStyle(cfg) !== 'builtup' || ext <= 0 || !plate) return [];
  const material = cfg.materials.wingRibs;
  const t = getMaterial(material).thicknessMm;
  const foil = generateWingAirfoil(cfg, RIB_FOIL_POINTS);
  const half = cfg.wingspan / 2;
  const dih = (cfg.dihedralDeg * Math.PI) / 180;
  const zFace = cfg.ribThickness / 2; // tip rib's outer face, outboard of u = 1
  const len = (ext - zFace) / Math.cos(dih); // plate length along the span (in its tilted plane)
  if (len < 15) return [];

  // Section at distance v (along the plate) from the tip rib's face
  const sAt = (v: number) => Math.min(1, (zFace + v * Math.cos(dih)) / ext);
  const station = (v: number) => getTipStation(cfg, sAt(v), 1);
  const st0 = station(0);
  // Plate mid-plane: level at height plate.at() above the tip rib's chord line, in the tip rib's own
  // (washout-twisted) frame, following the dihedral outward
  const yc = plate.at(0);
  const twist = getWingStation3D(cfg, 1, 1, null, false).twistRad;
  const z0 = getWingStation3D(cfg, 1, 1, null, false).z + zFace;
  const uRaw = new THREE.Vector3(Math.cos(twist), -Math.sin(twist), 0); // the tip rib's chord direction
  // Plate axes: v along the span in the dihedral plane, u along the rib's chord (orthogonalised
  // against v), up = the plate normal pointing up
  const axes = (side: -1 | 1) => {
    const v = new THREE.Vector3(0, Math.sin(dih), side * Math.cos(dih));
    const u = uRaw.clone().addScaledVector(v, -uRaw.dot(v)).normalize();
    const w = new THREE.Vector3().crossVectors(u, v);
    const up = w.y >= 0 ? w.clone() : w.clone().negate();
    return { u, v, w, up };
  };
  const ux = axes(1).u.dot(uRaw); // plate u per unit of untwisted x (u = x * ux)
  // Point on the plate's mid-plane at untwisted x on the tip rib's face
  const onPlate = (x: number, side: -1 | 1) => {
    const [wx, wy] = tipPointToWorld(cfg, { ...st0, z: 0 }, x, yc);
    return new THREE.Vector3(wx, wy, side * z0);
  };

  const plateFrame = (side: -1 | 1) => {
    const { u, v, w } = axes(side);
    return new THREE.Matrix4().makeBasis(u, v, w).setPosition(onPlate(0, side));
  };


  // Plan outline in plate coordinates (u = world x, v = along the span from the rib face)
  const n = 16;
  const vs = Array.from({ length: n + 1 }, (_, k) => len * Math.sin((k / n) * (Math.PI / 2)));
  const le = vs.map((v): Vec2 => [station(v).xLE * ux, v]);
  const te = vs.map((v): Vec2 => [(station(v).xLE + station(v).chord) * ux, v]);
  let outline = cleanLoop([...te, ...le.slice().reverse()]);
  // Front cut flat along the LE stock's back face (like the ribs' noses), parallel to the wing's LE
  const leCut = getWingStock(cfg)?.leMm ?? 0;
  if (leCut > 0) {
    const xc0 = st0.xLE + leCut;
    const xc1 = xc0 + (cfg.sweepMm / Math.max(half, 1)) * Math.cos(dih) * (len + 10);
    const front: Vec2[] = [
      [-1e4, -10],
      [-1e4, len + 10],
      [xc1 * ux, len + 10],
      [(xc0 - (cfg.sweepMm / Math.max(half, 1)) * 10) * ux, -10],
    ];
    const cut = subtractPolygonAll(outline, front).sort((a, b) => polyAreaCentroid(b).area - polyAreaCentroid(a).area)[0];
    if (cut && cut.length >= 3) outline = cleanLoop(cut);
  }

  // Tip ribs parallel to the main spar (its x moves by `slope` per mm of span), evenly over the chord
  const sparF = (cfg.spars.find((s) => s.id === 'main' && s.enabled) ?? cfg.spars.find((s) => s.enabled))?.posPercent ?? 25;
  const slope = (cfg.sweepMm + (sparF / 100) * (cfg.tipChord - cfg.rootChord)) / Math.max(half, 1);
  const count = st0.chord >= 200 ? 4 : 3;
  const upper = foil.upper as Vec2[];
  const webs = Array.from({ length: count }, (_, i) => {
    const f = 0.12 + (0.6 * i) / (count - 1); // the rearmost still tall enough above the plate
    const xa = st0.xLE + f * st0.chord;
    const dirU = slope * Math.cos(dih); // x change per mm along the plate
    const prof: Vec2[] = [];
    let vEnd = 0;
    for (let k = 0; k <= 48; k++) {
      const v = (len * k) / 48;
      const st = station(v);
      const x = xa + dirU * v;
      const fx = (x - st.xLE) / Math.max(st.chord, 1e-6);
      if (fx < 0.01 || fx > 0.99) break;
      const h = tipSkinY(plate, st, sAt(v), fx, vAt(upper, fx), true) - (yc + t / 2);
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
    const x0 = (w.xa - w.dirU * 5) * ux;
    const x1 = (w.xa + w.dirU * (len + 5)) * ux;
    const bar: Vec2[] = [
      [x0 - hw, -5],
      [x1 - hw, len + 5],
      [x1 + hw, len + 5],
      [x0 + hw, -5],
    ];
    pieces = pieces.flatMap((p) => subtractPolygonAll(p, bar));
  }
  // Solid behind the rearmost tip rib: the TE part is sanded to the airfoil
  const last = webs[webs.length - 1];
  if (last) {
    const hw = TIP_FRAME_MM / 2;
    const aft: Vec2[] = [
      [(last.xa - last.dirU * 5) * ux + hw, -10],
      [1e4, -10],
      [1e4, len + 10],
      [(last.xa + last.dirU * (len + 10)) * ux + hw, len + 10],
    ];
    pieces = pieces.flatMap((p) => subtractPolygonAll(p, aft));
  }
  for (const p of pieces) {
    const r = roundCorners(p, 3);
    const pc = r.length >= 3 ? r : p;
    if (polyAreaCentroid(pc).area > 60) holes.push(polyHole(pc, 'LIGHTENING_HOLES'));
  }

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
    const kl = Math.hypot(1, w.dirU);
    const webOutline = cleanLoop([[0, 0], ...w.prof.map(([v, h]): Vec2 => [v * kl, h]), [w.vEnd * kl, 0]]);
    const instances = ([-1, 1] as const).map((side) => {
      const { u, v, up } = axes(side);
      const dir = v.clone().addScaledVector(u, w.dirU).normalize();
      const origin = onPlate(w.xa, side).addScaledVector(up, t / 2);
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
