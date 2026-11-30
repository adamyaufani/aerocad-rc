import type { MaterialId, PlaneConfig } from '../types';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getFuseDimsAtX } from '../aero/weightAndBalance';
import { getFormerPoly2D, getWingRibU } from '../geometry/aircraftGeometry';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';

export interface CutHole2D {
  shape: 'round' | 'square';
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
  cx: number;
  cy: number;
}

export interface Layout2DSheet {
  parts: Part2D[];
  sheetW: number;
  sheetH: number;
  margin: number;
  title: string;
  subtitle: string;
}

/**
 * Generates an exact 1:1 millimeter 2D cutting layout for all aircraft parts:
 * Wing Ribs (with exact round/square spar cutouts), Fuselage Formers (with EDF duct cutout for Jet),
 * Plywood Firewall, Plywood Battery Tray, and Plywood Wing Joiner.
 */
export function build2DCuttingLayout(cfg: PlaneConfig): Layout2DSheet {
  const foil = generateAirfoil(cfg.airfoil, 32);
  const bat = computeBatteryMetrics(cfg.battery);
  const margin = 15;
  const gap = 14;
  const parts: Part2D[] = [];

  // ---- Column 1: Wing Ribs ----
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const ribMat = getMaterial(cfg.materials.wingRibs);
  let curY = margin + 28;
  let maxCol1W = 0;

  for (let i = 0; i <= halfRibs; i++) {
    const u = getWingRibU(cfg, i, halfRibs);
    const chord = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, fy] of foil.loop) {
      minY = Math.min(minY, fy * chord);
      maxY = Math.max(maxY, fy * chord);
    }
    const ribH = maxY - minY;
    const outline: [number, number][] = foil.loop.map(([fx, fy]) => [
      margin + fx * chord,
      curY + maxY - fy * chord,
    ]);

    const holes: CutHole2D[] = [];
    for (const sp of cfg.spars) {
      if (!sp.enabled) continue;
      const sf = sp.posPercent / 100;
      const info = getAirfoilMidAndHeightAt(foil, sf);
      holes.push({
        shape: sp.shape,
        cx: margin + sf * chord,
        cy: curY + maxY - info.midZ * chord,
        w: sp.sizeMm,
        h: sp.shape === 'round' ? sp.sizeMm : sp.heightMm,
        layer: 'SPAR_HOLES',
      });
    }

    const qty = i === 0 ? 1 : 2;
    parts.push({
      id: `rib_${i}`,
      label: i === 0 ? `R0 Center (${qty}×)` : `R${i} (${qty}×)`,
      sublabel: `${Math.round(chord)}mm • ${ribMat.shortName}`,
      material: cfg.materials.wingRibs,
      dxfLayer: ribMat.dxfLayer,
      qty,
      x: margin,
      y: curY,
      w: chord,
      h: ribH,
      outline,
      holes,
      cx: margin + chord * 0.45,
      cy: curY + ribH * 0.55,
    });

    maxCol1W = Math.max(maxCol1W, chord);
    curY += ribH + gap + 4;
  }

  // ---- Column 2: Fuselage Formers & Firewall ----
  const col2X = margin + maxCol1W + 28;
  let fY = margin + 28;
  let maxCol2W = 0;
  const fuseMat = getMaterial(cfg.materials.fuselage);
  const fwMat = getMaterial(cfg.materials.firewall);

  for (let i = 0; i < cfg.formerCount; i++) {
    const xPos = (i / Math.max(1, cfg.formerCount - 1)) * cfg.fuseLength;
    const dims = getFuseDimsAtX(cfg, xPos);
    const poly2 = getFormerPoly2D(dims.w, dims.h, 0, cfg.fuseShape);
    const cx = col2X + dims.w / 2;
    const cy = fY + dims.h / 2;
    const outline: [number, number][] = poly2.map(([pz, py]) => [cx + pz, cy - py]);

    const holes: CutHole2D[] = [];
    const isFirewall = i === 0;
    const isEdfStation = cfg.propulsion.mode === 'edf' && i >= 2;

    if (isEdfStation) {
      const ductDia = Math.min(cfg.propulsion.edfDiaMm, dims.w - 10, dims.h - 10);
      if (ductDia > 16) {
        holes.push({ shape: 'round', cx, cy, w: ductDia, h: ductDia, layer: 'EDF_DUCT' });
      }
    } else if (!isFirewall && dims.w > 38 && dims.h > 38) {
      // Weight-saving internal cutout
      holes.push({
        shape: 'square',
        cx,
        cy,
        w: dims.w * 0.55,
        h: dims.h * 0.55,
        layer: 'LIGHTENING_HOLES',
      });
    } else if (isFirewall) {
      // Center motor shaft hole
      holes.push({ shape: 'round', cx, cy, w: 10, h: 10, layer: 'MOTOR_MOUNT' });
    }

    const mat = isFirewall ? fwMat : fuseMat;
    parts.push({
      id: `former_${i}`,
      label: isFirewall ? `F1 Firewall (1×)` : `F${i + 1} @ X=${Math.round(xPos)}`,
      sublabel: `${Math.round(dims.w)}×${Math.round(dims.h)}mm • ${mat.shortName}`,
      material: mat.id,
      dxfLayer: mat.dxfLayer,
      qty: 1,
      x: col2X,
      y: fY,
      w: dims.w,
      h: dims.h,
      outline,
      holes,
      cx,
      cy,
    });

    maxCol2W = Math.max(maxCol2W, dims.w);
    fY += dims.h + gap + 8;
  }

  // ---- Column 3: Plywood Structural Parts (Battery Tray + Wing Joiner) ----
  const col3X = col2X + maxCol2W + 28;
  let c3Y = margin + 28;
  let maxCol3W = 0;

  // Battery Tray
  const trayMat = getMaterial(cfg.materials.batteryTray);
  const trayL = Math.max(bat.lengthMm + 24, 95);
  const trayW = Math.max(30, Math.min(cfg.fuseWidth - 10, bat.widthMm + 16));
  const trayHoles: CutHole2D[] = [
    { shape: 'square', cx: col3X + trayL * 0.25, cy: c3Y + 5, w: 18, h: 3.5, layer: 'STRAP_SLOTS' },
    { shape: 'square', cx: col3X + trayL * 0.25, cy: c3Y + trayW - 5, w: 18, h: 3.5, layer: 'STRAP_SLOTS' },
    { shape: 'square', cx: col3X + trayL * 0.75, cy: c3Y + 5, w: 18, h: 3.5, layer: 'STRAP_SLOTS' },
    { shape: 'square', cx: col3X + trayL * 0.75, cy: c3Y + trayW - 5, w: 18, h: 3.5, layer: 'STRAP_SLOTS' },
  ];
  parts.push({
    id: 'battery_tray',
    label: `Battery Tray (1×)`,
    sublabel: `${Math.round(trayL)}×${Math.round(trayW)}mm • ${trayMat.shortName}`,
    material: trayMat.id,
    dxfLayer: trayMat.dxfLayer,
    qty: 1,
    x: col3X,
    y: c3Y,
    w: trayL,
    h: trayW,
    outline: [
      [col3X, c3Y],
      [col3X + trayL, c3Y],
      [col3X + trayL, c3Y + trayW],
      [col3X, c3Y + trayW],
    ],
    holes: trayHoles,
    cx: col3X + trayL / 2,
    cy: c3Y + trayW / 2,
  });
  maxCol3W = Math.max(maxCol3W, trayL);
  c3Y += trayW + gap + 12;

  // Plywood Wing Joiner (with exact Dihedral angle!)
  const joinerMat = getMaterial(cfg.materials.wingJoiner);
  const halfJLen = Math.min(cfg.wingspan * 0.14, 130);
  const joinH = Math.max(10, cfg.rootChord * foil.meta.thicknessRatio * 0.68);
  const dihRad = (cfg.dihedralDeg * Math.PI) / 180;
  const dyTip = halfJLen * Math.tan(dihRad);
  const jTopY = c3Y + Math.max(0, dyTip);
  const jMidX = col3X + halfJLen;
  const jOutline: [number, number][] = [
    [col3X, jTopY - dyTip],
    [jMidX, jTopY],
    [col3X + halfJLen * 2, jTopY - dyTip],
    [col3X + halfJLen * 2, jTopY - dyTip + joinH],
    [jMidX, jTopY + joinH],
    [col3X, jTopY - dyTip + joinH],
  ];
  parts.push({
    id: 'wing_joiner',
    label: `Wing Dihedral Joiner (${cfg.dihedralDeg}°) (1×)`,
    sublabel: `${Math.round(halfJLen * 2)}×${Math.round(joinH)}mm • ${joinerMat.shortName}`,
    material: joinerMat.id,
    dxfLayer: joinerMat.dxfLayer,
    qty: 1,
    x: col3X,
    y: c3Y,
    w: halfJLen * 2,
    h: joinH + Math.abs(dyTip),
    outline: jOutline,
    holes: [],
    cx: jMidX,
    cy: jTopY + joinH / 2,
  });
  maxCol3W = Math.max(maxCol3W, halfJLen * 2);
  c3Y += joinH + Math.abs(dyTip) + gap + 12;

  const sheetW = Math.ceil(col3X + maxCol3W + margin + 15);
  const sheetH = Math.ceil(Math.max(curY, fY, c3Y) + 34);

  return {
    parts,
    sheetW,
    sheetH,
    margin,
    title: `AeroCAD 1:1 TEMPLATE — ${cfg.name} (${cfg.planeType.toUpperCase()}) | WS ${cfg.wingspan}mm | ${foil.meta.name}`,
    subtitle: `Scale 1:1 (mm) • Polyfoam + Plywood/Balsa Mixed Build • Battery: ${bat.label} (${bat.lengthMm}×${bat.widthMm}×${bat.heightMm}mm)`,
  };
}
