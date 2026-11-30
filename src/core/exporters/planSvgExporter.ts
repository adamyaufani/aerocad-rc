import type { PlaneConfig } from '../types';
import { AIRFOIL_META } from '../airfoil/naca';
import { getFuseDimsAtX, type WeightBalanceResult } from '../aero/weightAndBalance';

/**
 * Generates a crisp Top-View Engineering Blueprint Plan SVG (WingForge PLAN-style)
 * showing Wing Planform, Fuselage outline, Aileron/Elevon cut lines, Spars, Electronics,
 * CG target line, and exact millimeter dimension callouts.
 */
export function generateTopViewPlanSVG(
  cfg: PlaneConfig,
  wb: WeightBalanceResult
): { svg: string; widthMm: number; heightMm: number } {
  const padX = 120;
  const padY = 85;
  const maxX = Math.max(
    cfg.fuseLength,
    cfg.wingOffsetX + cfg.sweepMm + cfg.tipChord,
    cfg.wingOffsetX + cfg.rootChord
  );
  const widthMm = Math.ceil(cfg.wingspan + padX * 2);
  const heightMm = Math.ceil(maxX + padY * 2 + 55);

  const cx = widthMm / 2;
  const topY = padY + 42; // X=0 (Nose) at topY, +X goes downward (clears title + wingspan dim)
  const halfSpan = cfg.wingspan / 2;
  const foil = AIRFOIL_META[cfg.airfoil];

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${widthMm} ${heightMm}">`
  );
  out.push(`<rect x="0" y="0" width="${widthMm}" height="${heightMm}" fill="#ffffff"/>`);
  out.push(`<rect x="10" y="10" width="${widthMm - 20}" height="${heightMm - 20}" fill="none" stroke="#cbd5e1" stroke-width="1"/>`);

  // Title
  out.push(
    `<text x="${cx}" y="34" text-anchor="middle" font-family="monospace" font-size="18" font-weight="bold" fill="#0f172a">AEROCAD — ${cfg.name.toUpperCase()} PLAN (TOP VIEW)</text>`
  );
  out.push(
    `<text x="${cx}" y="54" text-anchor="middle" font-family="monospace" font-size="11" fill="#475569">WS ${cfg.wingspan}mm | Root ${cfg.rootChord}mm / Tip ${cfg.tipChord}mm | ${foil.name} | AUW ${Math.round(wb.totalMassG)}g | CG ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)}mm from Nose)</text>`
  );

  // Centerline
  out.push(
    `<line x1="${cx}" y1="${topY - 12}" x2="${cx}" y2="${topY + maxX + 22}" stroke="#cbd5e1" stroke-width="0.9" stroke-dasharray="8,5"/>`
  );

  // Wing Planform (Left + Right)
  const rLE = topY + cfg.wingOffsetX;
  const rTE = rLE + cfg.rootChord;
  const tLE = rLE + cfg.sweepMm;
  const tTE = tLE + cfg.tipChord;

  const wingPath = [
    `M ${cx},${rLE}`,
    `L ${cx + halfSpan},${tLE}`,
    `L ${cx + halfSpan},${tTE}`,
    `L ${cx},${rTE}`,
    `L ${cx - halfSpan},${tTE}`,
    `L ${cx - halfSpan},${tLE}`,
    'Z',
  ].join(' ');
  out.push(`<path d="${wingPath}" fill="#f8fafc" stroke="#0f172a" stroke-width="2"/>`);

  // Rib lines
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  for (let i = 1; i < halfRibs; i++) {
    const u = i / halfRibs;
    const xL = cx - u * halfSpan;
    const xR = cx + u * halfSpan;
    const y0 = rLE + cfg.sweepMm * u;
    const y1 = y0 + cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
    out.push(`<line x1="${xL.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${xL.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="#cbd5e1" stroke-width="0.9"/>`);
    out.push(`<line x1="${xR.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${xR.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="#cbd5e1" stroke-width="0.9"/>`);
  }

  // Spars
  for (const sp of cfg.spars) {
    if (!sp.enabled) continue;
    const sf = sp.posPercent / 100;
    const yRoot = rLE + sf * cfg.rootChord;
    const yTip = tLE + sf * cfg.tipChord;
    out.push(
      `<line x1="${cx - halfSpan}" y1="${yTip.toFixed(1)}" x2="${cx}" y2="${yRoot.toFixed(1)}" stroke="#d97706" stroke-width="2.2"/>`
    );
    out.push(
      `<line x1="${cx}" y1="${yRoot.toFixed(1)}" x2="${cx + halfSpan}" y2="${yTip.toFixed(1)}" stroke="#d97706" stroke-width="2.2"/>`
    );
  }

  // Control Surfaces (Aileron / Elevon cutlines!)
  if (cfg.controlSurface.enabled) {
    const u0 = cfg.controlSurface.spanStartPct / 100;
    const u1 = cfg.controlSurface.spanEndPct / 100;
    const cf = cfg.controlSurface.chordPct / 100;
    const c0 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u0;
    const c1 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u1;
    const y0TE = rLE + cfg.sweepMm * u0 + c0;
    const y1TE = rLE + cfg.sweepMm * u1 + c1;
    const y0H = y0TE - c0 * cf;
    const y1H = y1TE - c1 * cf;

    for (const side of [-1, 1]) {
      const p0x = cx + side * u0 * halfSpan;
      const p1x = cx + side * u1 * halfSpan;
      const d = `M ${p0x.toFixed(1)},${y0H.toFixed(1)} L ${p1x.toFixed(1)},${y1H.toFixed(1)} L ${p1x.toFixed(1)},${y1TE.toFixed(1)} L ${p0x.toFixed(1)},${y0TE.toFixed(1)} Z`;
      out.push(`<path d="${d}" fill="#fef3c7" fill-opacity="0.7" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="5,3"/>`);
    }
  }

  // Fuselage Top Profile
  const fusePtsL: string[] = [];
  const fusePtsR: string[] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * cfg.fuseLength;
    const dims = getFuseDimsAtX(cfg, x);
    fusePtsL.push(`${(cx - dims.w / 2).toFixed(1)},${(topY + x).toFixed(1)}`);
    fusePtsR.unshift(`${(cx + dims.w / 2).toFixed(1)},${(topY + x).toFixed(1)}`);
  }
  out.push(`<polygon points="${[...fusePtsL, ...fusePtsR].join(' ')}" fill="#ffffff" fill-opacity="0.88" stroke="#0f172a" stroke-width="1.8"/>`);

  // Tail H-Stab
  if (cfg.hasTail && cfg.hStabSpan > 20) {
    const hY0 = topY + cfg.fuseLength - cfg.hStabChord;
    const hY1 = topY + cfg.fuseLength;
    const hh = cfg.hStabSpan / 2;
    out.push(
      `<polygon points="${cx - hh},${hY0 + 10} ${cx + hh},${hY0 + 10} ${cx + hh},${hY1} ${cx - hh},${hY1}" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.6"/>`
    );
  }

  // Battery Box & Electronics on Top View
  const bat = wb.batteryMetrics;
  out.push(
    `<rect x="${(cx - bat.widthMm / 2).toFixed(1)}" y="${(topY + cfg.battery.posX - bat.lengthMm / 2).toFixed(1)}" width="${bat.widthMm}" height="${bat.lengthMm}" fill="#dcfce7" stroke="#15803d" stroke-width="1.4"/>`
  );
  out.push(
    `<text x="${cx}" y="${(topY + cfg.battery.posX + 3).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="9" font-weight="bold" fill="#166534">BAT</text>`
  );

  // CG Line & Target Circle
  const cgY = topY + wb.actualCgX;
  out.push(
    `<line x1="${cx - halfSpan * 0.55}" y1="${cgY.toFixed(1)}" x2="${cx + halfSpan * 0.55}" y2="${cgY.toFixed(1)}" stroke="#059669" stroke-width="1.4" stroke-dasharray="6,4"/>`
  );
  out.push(`<circle cx="${cx}" cy="${cgY.toFixed(1)}" r="7" fill="#10b981" stroke="#0f172a" stroke-width="1.4"/>`);
  out.push(
    `<text x="${cx + 12}" y="${(cgY - 5).toFixed(1)}" font-family="monospace" font-size="11" font-weight="bold" fill="#047857">CG ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)}mm)</text>`
  );

  // Wingspan Dimension Line (Top — clear of both subtitle and nose tip)
  const dimY = topY - 26;
  out.push(`<line x1="${cx - halfSpan}" y1="${dimY}" x2="${cx + halfSpan}" y2="${dimY}" stroke="#475569" stroke-width="1" stroke-dasharray="3,3"/>`);
  out.push(`<line x1="${cx - halfSpan}" y1="${dimY - 5}" x2="${cx - halfSpan}" y2="${dimY + 5}" stroke="#475569" stroke-width="1"/>`);
  out.push(`<line x1="${cx + halfSpan}" y1="${dimY - 5}" x2="${cx + halfSpan}" y2="${dimY + 5}" stroke="#475569" stroke-width="1"/>`);
  out.push(`<text x="${cx}" y="${dimY - 8}" text-anchor="middle" font-family="monospace" font-size="12" font-weight="bold" fill="#0f172a">WINGSPAN: ${cfg.wingspan} mm</text>`);

  // Tip Chord Dimension (Right side — fits inside padX = 120)
  const dimX = cx + halfSpan + 18;
  out.push(`<line x1="${dimX}" y1="${tLE}" x2="${dimX}" y2="${tTE}" stroke="#475569" stroke-width="1"/>`);
  out.push(`<line x1="${dimX - 4}" y1="${tLE}" x2="${dimX + 4}" y2="${tLE}" stroke="#475569" stroke-width="1"/>`);
  out.push(`<line x1="${dimX - 4}" y1="${tTE}" x2="${dimX + 4}" y2="${tTE}" stroke="#475569" stroke-width="1"/>`);
  out.push(
    `<text x="${dimX + 6}" y="${((tLE + tTE) / 2 + 4).toFixed(1)}" font-family="monospace" font-size="11" fill="#0f172a">Tip ${cfg.tipChord}mm</text>`
  );

  out.push(`</svg>`);
  return { svg: out.join('\n'), widthMm, heightMm };
}

/**
 * Generates a single-page Landscape A4 Overview Blueprint PDF of the Top-View Plan.
 */
export async function generatePlanOverviewPDF(
  cfg: PlaneConfig,
  wb: WeightBalanceResult
): Promise<Uint8Array> {
  // pdf-lib is loaded only when a PDF is actually exported (keeps it out of the main bundle)
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([841.89, 595.28]); // A4 Landscape
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 841.89;
  const pageH = 595.28;
  const maxX = Math.max(cfg.fuseLength, cfg.wingOffsetX + cfg.sweepMm + cfg.tipChord);
  const scale = Math.min((pageW - 140) / Math.max(cfg.wingspan, 300), (pageH - 150) / Math.max(maxX, 300));

  const cx = pageW / 2;
  const topY = pageH - 85;
  const toX = (zMm: number) => cx + zMm * scale;
  const toY = (xMm: number) => topY - xMm * scale;

  const dark = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.42, 0.48, 0.56);
  const amber = rgb(0.85, 0.45, 0.1);
  const red = rgb(0.82, 0.14, 0.14);
  const green = rgb(0.06, 0.55, 0.35);

  page.drawText(`AEROCAD PLAN BLUEPRINT — ${cfg.name.toUpperCase()} (${cfg.planeType.toUpperCase()})`, {
    x: 42,
    y: pageH - 36,
    size: 13,
    font: fontBold,
    color: dark,
  });
  page.drawText(
    `WS ${cfg.wingspan}mm | Root ${cfg.rootChord}mm / Tip ${cfg.tipChord}mm | Airfoil ${AIRFOIL_META[cfg.airfoil].name} | AUW ${Math.round(wb.totalMassG)}g | CG ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)}mm from Nose)`,
    { x: 42, y: pageH - 54, size: 9, font, color: muted }
  );

  // Wing Outline
  const hs = cfg.wingspan / 2;
  const rLE = cfg.wingOffsetX;
  const rTE = rLE + cfg.rootChord;
  const tLE = rLE + cfg.sweepMm;
  const tTE = tLE + cfg.tipChord;

  const wingSegs: [number, number, number, number][] = [
    [0, rLE, hs, tLE],
    [hs, tLE, hs, tTE],
    [hs, tTE, 0, rTE],
    [0, rTE, -hs, tTE],
    [-hs, tTE, -hs, tLE],
    [-hs, tLE, 0, rLE],
  ];
  for (const [z1, x1, z2, x2] of wingSegs) {
    page.drawLine({
      start: { x: toX(z1), y: toY(x1) },
      end: { x: toX(z2), y: toY(x2) },
      color: dark,
      thickness: 1.5,
    });
  }

  // Spars
  for (const sp of cfg.spars) {
    if (!sp.enabled) continue;
    const sf = sp.posPercent / 100;
    const xR = rLE + sf * cfg.rootChord;
    const xT = tLE + sf * cfg.tipChord;
    page.drawLine({ start: { x: toX(-hs), y: toY(xT) }, end: { x: toX(0), y: toY(xR) }, color: amber, thickness: 1.4 });
    page.drawLine({ start: { x: toX(0), y: toY(xR) }, end: { x: toX(hs), y: toY(xT) }, color: amber, thickness: 1.4 });
  }

  // Control Surfaces
  if (cfg.controlSurface.enabled) {
    const u0 = cfg.controlSurface.spanStartPct / 100;
    const u1 = cfg.controlSurface.spanEndPct / 100;
    const cf = cfg.controlSurface.chordPct / 100;
    const c0 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u0;
    const c1 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u1;
    const x0H = rLE + cfg.sweepMm * u0 + c0 * (1 - cf);
    const x1H = rLE + cfg.sweepMm * u1 + c1 * (1 - cf);
    for (const side of [-1, 1]) {
      page.drawLine({
        start: { x: toX(side * u0 * hs), y: toY(x0H) },
        end: { x: toX(side * u1 * hs), y: toY(x1H) },
        color: red,
        thickness: 1.1,
        dashArray: [4, 3],
      });
    }
  }

  // Fuselage
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    const x0 = (i / steps) * cfg.fuseLength;
    const x1 = ((i + 1) / steps) * cfg.fuseLength;
    const d0 = getFuseDimsAtX(cfg, x0);
    const d1 = getFuseDimsAtX(cfg, x1);
    page.drawLine({ start: { x: toX(-d0.w / 2), y: toY(x0) }, end: { x: toX(-d1.w / 2), y: toY(x1) }, color: dark, thickness: 1.2 });
    page.drawLine({ start: { x: toX(d0.w / 2), y: toY(x0) }, end: { x: toX(d1.w / 2), y: toY(x1) }, color: dark, thickness: 1.2 });
  }

  // CG Marker
  page.drawLine({
    start: { x: toX(-hs * 0.6), y: toY(wb.actualCgX) },
    end: { x: toX(hs * 0.6), y: toY(wb.actualCgX) },
    color: green,
    thickness: 1.1,
    dashArray: [5, 4],
  });
  page.drawCircle({ x: toX(0), y: toY(wb.actualCgX), size: 4.5, color: green });
  page.drawText(`CG ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)}mm)`, {
    x: toX(18),
    y: toY(wb.actualCgX) + 5,
    size: 8.5,
    font: fontBold,
    color: green,
  });

  // Footer note
  page.drawText('Note: Overview Blueprint scaled to fit A4 Landscape. Use "PDF A4 Tiled (1:1)" for exact 1:1 cutting templates.', {
    x: 42,
    y: 24,
    size: 8,
    font,
    color: muted,
  });

  return pdfDoc.save();
}
