import { getWingJoinTube } from '../geometry/joinTube';
import type { MaterialId, PlaneConfig } from '../types';
import { getSparCut } from '../parts/sparJoin';
import { AIRFOIL_META } from '../airfoil/naca';
import { getMaterial, PROCESS_LABEL } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { computeModel } from '../model';
import {
  stickPieceLength,
  type PartKind,
  type StructuralPart,
  type Vec2,
} from '../parts/structuralParts';
import { strokeText, strokeTextWidth } from './strokeFont';
import { offsetPolygonRobust } from '../parts/clipper';

export interface CutHole2D {
  shape: 'round' | 'square' | 'poly';
  /** Closed outline in sheet coordinates for 'poly' holes */
  points?: [number, number][];
  cx: number;
  cy: number;
  w: number;  // diameter or width
  h: number;  // diameter or height
  layer: string;
}

export interface Part2D {
  id: string;
  label: string;
  sublabel: string;
  material: MaterialId;
  dxfLayer: string;
  qty: number;
  x: number;
  y: number;
  w: number;
  h: number;
  outline: [number, number][]; // closed polygon in mm
  holes: CutHole2D[];
  /** Single-stroke part code to laser-engrave (layer ENGRAVE), in sheet coordinates. */
  engrave?: [number, number][][];
  cx: number;
  cy: number;
}

/** Bought strip/tube stock cut to length (not laser parts). */
export interface CutListItem {
  label: string;
  material: string;
  section: string;
  qty: number;
  lengthMm: number;
}

export interface Layout2DSheet {
  parts: Part2D[];
  cutList: CutListItem[];
  /** Sheet Y (mm) where the cut list table starts */
  cutListY: number;
  sheetW: number;
  sheetH: number;
  margin: number;
  title: string;
  subtitle: string;
}

/**
 * Outward (d > 0) or inward (d < 0) offset used for laser kerf compensation. Delegates to Clipper,
 * so concave outlines and narrow lattice openings never self-intersect.
 */
export function offsetPolygon(poly: Vec2[], d: number): Vec2[] {
  return offsetPolygonRobust(poly, d);
}

/** Approximate printed width (mm) of a part's label lines (monospace 3.8 / 3.1 mm). */
export function labelWidthMm(label: string, sublabel: string): number {
  return Math.max(label.length * 3.8 * 0.6, sublabel.length * 3.1 * 0.6) + 2;
}

/** Short code engraved on each part so builders never mix them up. */
export function partCode(part: StructuralPart): string {
  const n = Number(part.id.split('_').pop());
  const side = part.label.endsWith(' L') ? 'L' : part.label.endsWith(' R') ? 'R' : '';
  switch (part.kind) {
    case 'wing_rib':
      return `R${n}`;
    case 'former':
    case 'firewall': {
      if (part.id === 'nose_ring') return 'NR';
      if (part.id.startsWith('motor_box')) return part.id === 'motor_box_plate' ? 'MB' : part.id === 'motor_box_tb' ? 'MBT' : 'MBS';
      const m = part.id.match(/former_(\d+)(_top)?/);
      return m ? `F${Number(m[1]) + 1}${m[2] ? 'T' : ''}` : `F${n + 1}`;
    }
    case 'fuse_side':
      if (part.id === 'battery_door') return 'DOOR';
      return part.id === 'fuse_side_r' ? 'SIDE R' : part.instances.length === 1 ? 'SIDE L' : 'SIDE';
    case 'fuse_sheet':
      if (part.id.startsWith('battery_hatch_rib')) return `BHR${Number(part.id.slice(-1)) + 1}`;
      if (part.id === 'dash_crown') return 'DASH';
      if (part.id === 'crown_skin_hatch') return 'BSKIN';
      if (part.id === 'crown_skin_nose') return 'NSKIN';
      if (part.id === 'battery_hatch') return 'BHATCH';
      if (part.id === 'rear_window_hatch') return 'RWIN';
      if (part.id.startsWith('pod_')) return part.id === 'pod_hatch' ? 'PHATCH' : part.id === 'pod_top' ? 'PTOP' : 'PBOT';
      return part.id === 'fuse_top' ? 'TOP' : part.id === 'fuse_bottom_cabin' ? 'BOTC' : part.id === 'fuse_bottom_nose' ? 'BOTN' : 'BOT';
    case 'battery_tray':
      return 'TRAY';
    case 'wing_joiner':
      return part.id === 'wing_lock_tab' ? 'LOCK' : part.id === 'wing_dihedral_gauge' ? 'DIH' : part.id === 'spar_box_plate' ? 'SBOX' : part.id === 'spar_box_cap' ? 'SCAP' : 'JOIN';
    case 'tail_stab':
      return 'STAB';
    case 'fuse_keel':
      return part.id.includes('bot') ? 'KEEL B' : part.id.includes('fwd') ? 'KEEL TF' : part.id.includes('aft') ? 'KEEL TA' : 'KEEL T';
    case 'wing_aileron':
      return part.label.toUpperCase().startsWith('ELEVON') ? 'ELVN' : 'AIL';
    case 'wing_flap':
      return 'FLAP';
    case 'winglet':
      return 'WLET';
    case 'wing_tip':
      return part.id === 'wing_tip_plate' ? 'TIP' : `TIP ${Number(part.id.slice(-1)) + 1}`;
    case 'tail_elevator':
      return 'ELEV';
    case 'tail_fin':
      return `FIN${side}`;
    case 'tail_rudder':
      return `RUD${side}`;
    case 'wing_servo':
    {
      const f = part.id.startsWith('flap_') ? 'F' : '';
      return f + (part.id.endsWith('servo_bearer') ? 'BRG' : part.id.endsWith('servo_block') ? 'SBLK' : part.id.endsWith('_L') ? 'HATCH L' : 'HATCH R');
    }
    case 'hardpoint':
      return part.id === 'hp_servo_tray' ? 'SERVO' : part.id === 'hp_steer_tray' ? 'STEER' : part.id === 'hp_control_horn' ? 'HORN' : part.id === 'battery_hatch_keeper' ? 'BMAG' : part.id === 'rear_window_keeper' ? 'RMAG' : part.id === 'battery_door_keeper' ? 'DMAG' : part.id === 'pod_hatch_keeper' ? 'PMAG' : part.id === 'nacelle_hatch_keeper' ? 'NMAG' : part.id === 'nacelle_firewall' ? 'NFW' : part.id === 'nacelle_side_in' ? 'NAC-I' : part.id === 'nacelle_side_out' ? 'NAC-O' : part.id === 'nacelle_top' ? 'NAC-T' : part.id === 'nacelle_bot' ? 'NAC-B' : 'GEAR';
  }
}

function pointInPoly([x, y]: [number, number], poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const GRAIN_KINDS = new Set<PartKind>([
  'wing_rib',
  'fuse_side',
  'fuse_sheet',
  'tail_stab',
  'tail_elevator',
  'tail_fin',
  'tail_rudder',
  'wing_joiner',
]);

/** Find a spot for the engraved code (+ wood grain arrow on sheet parts) that is fully on material. */
function placeEngraving(
  code: string,
  outline: [number, number][],
  holes: CutHole2D[],
  bx: number,
  by: number,
  bw: number,
  bh: number,
  withGrainArrow = false
) {
  const inHole = (p: [number, number]) =>
    holes.some((h) =>
      h.points
        ? pointInPoly(p, h.points)
        : Math.abs(p[0] - h.cx) <= h.w / 2 + 1 && Math.abs(p[1] - h.cy) <= h.h / 2 + 1
    );
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  // Adaptive grid, tried nearest-to-centre first so the first fit is the best one
  const step = Math.min(6, Math.max(1.5, Math.min(bw, bh) / 25));
  for (const hMm of [4, 3, 2.2]) {
    const w = (strokeTextWidth(code) * hMm) / 6;
    const cands: [number, number, number][] = [];
    for (let y = by + hMm + 1; y <= by + bh - 1; y += step)
      for (let x = bx + 1; x + w <= bx + bw - 1; x += step) cands.push([x, y, Math.hypot(x + w / 2 - cx, y - hMm / 2 - cy)]);
    cands.sort((p, q) => p[2] - q[2]);
    for (const [x, y] of cands) {
      let ok = true;
      for (const fx of [0, 0.5, 1]) {
        for (const fy of [0, 0.5, 1]) {
          const p: [number, number] = [x - 0.8 + fx * (w + 1.6), y + 0.8 - fy * (hMm + 1.6)];
          if (!pointInPoly(p, outline) || inHole(p)) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
      }
      if (ok) {
        const strokes = strokeText(code, x, y, hMm);
        if (withGrainArrow) {
          const arrowLen = Math.max(10, Math.min(18, w + 4));
          const ax0 = x + w / 2 - arrowLen / 2;
          const ax1 = ax0 + arrowLen;
          const ay = y - hMm - 2.4;
          const arrowPts: [number, number][] = [
            [ax0, ay],
            [(ax0 + ax1) / 2, ay],
            [ax1, ay],
            [ax1 - 2.2, ay + 1.1],
            [ax1 - 2.2, ay - 1.1],
          ];
          if (arrowPts.every((p) => pointInPoly(p, outline) && !inHole(p))) {
            strokes.push(
              [
                [ax0, ay],
                [ax1, ay],
              ],
              [
                [ax1 - 2.2, ay + 1.1],
                [ax1, ay],
                [ax1 - 2.2, ay - 1.1],
              ]
            );
          }
        }
        return strokes;
      }
    }
  }
  return undefined;
}

/**
 * Generates an exact 1:1 millimeter 2D cutting layout from the shared structural part model
 * (core/parts/structuralParts) — the very same outlines the 3D skeleton extrudes and W&B weighs.
 * Laser-process materials are kerf-compensated: outlines grow by kerf/2, holes and slots shrink by kerf.
 */
export function build2DCuttingLayout(cfg: PlaneConfig): Layout2DSheet {
  const { parts, sticks } = computeModel(cfg);
  const bat = computeBatteryMetrics(cfg.battery);
  const margin = 15;
  const gap = 14;
  const out: Part2D[] = [];
  const kerfUsed = new Map<MaterialId, number>();

  const place = (part: StructuralPart, x: number, y: number): { w: number; h: number } => {
    const mat = getMaterial(part.material);
    const kerf = mat.process === 'laser' ? mat.kerfMm : 0;
    if (kerf > 0) kerfUsed.set(mat.id, kerf);
    const local = offsetPolygon(part.cutOutline ?? part.outline, kerf / 2);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [u, v] of local) {
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const h = maxV - minV;
    const toSheet = (u: number, v: number): Vec2 => [x + (u - minU), y + (maxV - v)];
    const qty = part.instances.length;
    const sheetOutline = local.map(([u, v]) => toSheet(u, v));
    const sheetHoles: CutHole2D[] = part.holes.map((hole) => {
      const [cx, cy] = toSheet(hole.cx, hole.cy);
      return {
        shape: hole.shape,
        // Openings shrink by half the kerf on every side so the cut lands on the design line
        points: hole.points ? offsetPolygon(hole.points, -kerf / 2).map(([u, v]) => toSheet(u, v)) : undefined,
        cx,
        cy,
        w: Math.max(0.5, hole.w - kerf),
        h: Math.max(0.5, hole.h - kerf),
        layer: hole.layer,
      };
    });
    const nominalW = Math.round(w - kerf);
    const nominalH = Math.round(h - kerf);
    out.push({
      id: part.id,
      label: `${part.label} (${qty}×)`,
      sublabel:
        `${nominalW}×${nominalH}mm • ${mat.shortName}` +
        (part.thicknessMm !== mat.thicknessMm ? ` ${part.thicknessMm}mm` : '') +
        ` • ${PROCESS_LABEL[mat.process]}` +
        (kerf > 0 ? ` (kerf ${kerf})` : '') +
        (part.cutOutline ? ' • +jig tab' : ''),
      material: part.material,
      dxfLayer: mat.dxfLayer,
      qty,
      x,
      y,
      w,
      h,
      outline: sheetOutline,
      holes: sheetHoles,
      engrave: placeEngraving(partCode(part), sheetOutline, sheetHoles, x, y, w, h, GRAIN_KINDS.has(part.kind)),
      cx: x + w / 2,
      cy: y + h / 2,
    });
    return { w, h };
  };

  const columns: PartKind[][] = [
    ['wing_rib', 'wing_tip'],
    ['firewall', 'former', 'fuse_keel'],
    ['battery_tray', 'wing_joiner', 'hardpoint', 'wing_servo'],
    ['wing_aileron', 'wing_flap', 'winglet', 'tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder'],
  ];
  let colX = margin;
  let maxY = 0;
  for (const kinds of columns) {
    const colParts = parts
      .filter((p) => kinds.includes(p.kind))
      .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
    if (colParts.length === 0) continue;
    let y = margin + 28;
    let colW = 0;
    for (const part of colParts) {
      const { w, h } = place(part, colX, y);
      const placed = out[out.length - 1];
      // Labels sit under the part; the column must be wide enough for them too
      colW = Math.max(colW, w, labelWidthMm(placed.label, placed.sublabel));
      y += h + gap + 6;
    }
    maxY = Math.max(maxY, y);
    colX += colW + 28;
  }
  // Long parts (fuselage side walls, tail sheets) go in rows under the columns so the sheet doesn't
  // widen; shorter ones share a row when they fit within the sheet width
  const longParts = parts.filter((p) => p.kind === 'fuse_side' || p.kind === 'fuse_sheet');
  const spanU = (p: StructuralPart) => {
    const us = (p.cutOutline ?? p.outline).map((q) => q[0]);
    return Math.max(...us) - Math.min(...us) + 2;
  };
  const rowLimit = Math.max(colX, ...longParts.map((p) => margin + spanU(p) + 28));
  let rowX = margin;
  let rowH = 0;
  for (const part of longParts) {
    if (rowX > margin && rowX + spanU(part) > rowLimit) {
      maxY += rowH + gap + 6;
      rowX = margin;
      rowH = 0;
    }
    const { w, h } = place(part, rowX, maxY);
    rowX += w + 28;
    rowH = Math.max(rowH, h);
    colX = Math.max(colX, rowX);
  }
  if (rowH > 0) maxY += rowH + gap + 6;

  // ---- Cut list: strip stock and spars, grouped by identical length ----
  const cutList: CutListItem[] = [];
  const addCut = (label: string, material: string, section: string, lengthMm: number) => {
    const L = Math.ceil(lengthMm);
    const hit = cutList.find((c) => c.label === label && c.section === section && c.lengthMm === L);
    if (hit) hit.qty += 1;
    else cutList.push({ label, material, section, qty: 1, lengthMm: L });
  };
  for (const st of sticks) {
    for (const piece of st.pieces) addCut(st.label, getMaterial(st.material).shortName, st.sectionLabel, stickPieceLength(piece));
  }
  for (const sp of cfg.spars.filter((x) => x.enabled)) {
    const mount = sp.mount ?? 'through';
    const where = mount === 'top' ? ' (cap atas)' : mount === 'bottom' ? ' (cap bawah)' : '';
    const section = sp.shape === 'round' ? `Ø${sp.sizeMm}` : `${sp.sizeMm}×${sp.heightMm}`;
    // Spar-joined plug-in wing: the main spar is cut per half, tip to the fuselage centreline
    const cut = getSparCut(cfg, sp);
    const label = cut.perHalf
      ? `${sp.name} (per belahan, ${getWingJoinTube(cfg) ? 'R0 sampai ujung' : 'ujung masuk spar box'})`
      : `${sp.name}${where}`;
    for (let k = 0; k < cut.qty; k++) addCut(label, getMaterial(sp.material).shortName, section, cut.lengthMm);
  }

  const cutListY = maxY + 4;
  const sheetW = Math.ceil(Math.max(colX - 28 + margin + 15, cutList.length ? 260 : 0));
  const sheetH = Math.ceil(maxY + 34 + (cutList.length ? 12 + cutList.length * 5.5 : 0));
  const kerfNote =
    kerfUsed.size > 0
      ? ` • Laser kerf-compensated: ${[...kerfUsed].map(([id, k]) => `${getMaterial(id).shortName} ${k}mm`).join(', ')}`
      : '';

  return {
    parts: out,
    cutList,
    cutListY,
    sheetW,
    sheetH,
    margin,
    title: `AeroCAD 1:1 TEMPLATE — ${cfg.name} (${cfg.planeType.toUpperCase()}) | WS ${cfg.wingspan}mm | ${AIRFOIL_META[cfg.airfoil].name}`,
    subtitle:
      `Scale 1:1 (mm) • Battery: ${bat.label} (${bat.lengthMm}×${bat.widthMm}×${bat.heightMm}mm)${kerfNote}` +
      (parts.some((p) => p.cutOutline) ? ' • +jig tab: rakit di papan datar, potong tab setelah lem kering' : ''),
  };
}
