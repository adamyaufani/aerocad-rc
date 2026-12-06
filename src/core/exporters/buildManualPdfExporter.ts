import type { PlaneConfig } from '../types';
import { AIRFOIL_META } from '../airfoil/naca';
import type { WeightBalanceResult } from '../aero/weightAndBalance';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getWingSurfaceZones } from '../geometry/stations';
import { getTailFrame } from '../geometry/tailPlanform';
import { getMaterial } from '../materials/materials';
import { computeModel } from '../model';
import { build2DCuttingLayout } from './layout2d';

/**
 * Generates a multi-page A4 Landscape Build Manual PDF ("Buku Panduan Rakit") directly from
 * AeroCAD's technical geometry:
 *   Page 1: Cover & 2-View Technical Blueprint (Top + Side Profile + CG & Specs)
 *   Page 2: Bill of Materials (Parts per Material + Spar/Strip Cut List + Electronics)
 *   Page 3: Fuselage & Empennage Assembly Guide (Labeled Formers, Firewall, Battery, Tail)
 *   Page 4: Wing Assembly, Control Surface Setup & Pre-Flight CG Checklist
 */
export async function generateBuildManualPDF(
  cfg: PlaneConfig,
  wb: WeightBalanceResult,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 841.89; // A4 Landscape
  const pageH = 595.28;
  const dark = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.4, 0.46, 0.54);
  const lightBorder = rgb(0.82, 0.85, 0.9);
  const accent = rgb(0.88, 0.48, 0.12);
  const red = rgb(0.8, 0.14, 0.14);
  const green = rgb(0.06, 0.55, 0.35);
  const blue = rgb(0.12, 0.36, 0.78);
  const fillSoft = rgb(0.96, 0.97, 0.99);

  const foil = AIRFOIL_META[cfg.airfoil];
  const layout = build2DCuttingLayout(cfg);
  const { parts } = computeModel(cfg);
  const tf = getTailFrame(cfg);
  const formersX = getFormerStationsX(cfg);
  const podLen = getFuselagePodLength(cfg);

  const drawFrame = (page: ReturnType<typeof pdfDoc.addPage>, pageNum: number, subtitle: string) => {
    page.drawRectangle({ x: 20, y: 20, width: pageW - 40, height: pageH - 40, borderColor: lightBorder, borderWidth: 1 });
    page.drawRectangle({ x: 20, y: pageH - 58, width: pageW - 40, height: 38, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
    page.drawText(`BUKU PANDUAN RAKIT — ${cfg.name.toUpperCase()}`, {
      x: 34,
      y: pageH - 40,
      size: 13,
      font: fontBold,
      color: dark,
    });
    page.drawText(subtitle, { x: 34, y: pageH - 52, size: 8.5, font, color: muted });
    page.drawText(`AeroCAD RC • Hal ${pageNum} / 4`, {
      x: pageW - 120,
      y: pageH - 43,
      size: 9,
      font: fontBold,
      color: accent,
    });
  };

  // =========================================================================
  // PAGE 1: COVER & 2-VIEW TECHNICAL BLUEPRINT (TOP + SIDE)
  // =========================================================================
  const p1 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p1, 1, `Spesifikasi Utama & Gambar Teknik 2-Pandangan (Tampak Atas & Samping) • WS ${cfg.wingspan} mm`);

  // Left: Top-View Blueprint
  const maxX = Math.max(cfg.fuseLength, cfg.wingOffsetX + cfg.sweepMm + cfg.tipChord);
  const topBoxW = 460;
  const topBoxH = 420;
  const topScale = Math.min((topBoxW - 40) / Math.max(cfg.wingspan, 300), (topBoxH - 50) / Math.max(maxX, 300));
  const topCx = 250;
  const topY0 = pageH - 95;
  const tX = (zMm: number) => topCx + zMm * topScale;
  const tY = (xMm: number) => topY0 - xMm * topScale;

  p1.drawText('TAMPAK ATAS (TOP VIEW)', { x: 34, y: pageH - 78, size: 9.5, font: fontBold, color: dark });
  p1.drawLine({ start: { x: topCx, y: topY0 + 8 }, end: { x: topCx, y: tY(maxX) - 10 }, color: lightBorder, thickness: 0.8, dashArray: [4, 3] });

  const halfSpan = cfg.wingspan / 2;
  const rLE = cfg.wingOffsetX;
  const rTE = rLE + cfg.rootChord;
  const tLE = rLE + cfg.sweepMm;
  const tTE = tLE + cfg.tipChord;
  for (const side of [-1, 1]) {
    const pts: [number, number][] = [
      [tX(0), tY(rLE)],
      [tX(side * halfSpan), tY(tLE)],
      [tX(side * halfSpan), tY(tTE)],
      [tX(0), tY(rTE)],
    ];
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      p1.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, color: dark, thickness: 1.3 });
    }
  }
  for (const sp of cfg.spars) {
    if (!sp.enabled) continue;
    const sf = sp.posPercent / 100;
    const yRoot = rLE + sf * cfg.rootChord;
    const yTip = tLE + sf * cfg.tipChord;
    p1.drawLine({ start: { x: tX(-halfSpan), y: tY(yTip) }, end: { x: tX(0), y: tY(yRoot) }, color: accent, thickness: 1.6 });
    p1.drawLine({ start: { x: tX(0), y: tY(yRoot) }, end: { x: tX(halfSpan), y: tY(yTip) }, color: accent, thickness: 1.6 });
  }
  for (let i = 0; i < 16; i++) {
    const x0 = (i / 16) * cfg.fuseLength;
    const x1 = ((i + 1) / 16) * cfg.fuseLength;
    const d0 = getFuseDimsAtX(cfg, x0);
    const d1 = getFuseDimsAtX(cfg, x1);
    p1.drawLine({ start: { x: tX(-d0.w / 2), y: tY(x0) }, end: { x: tX(-d1.w / 2), y: tY(x1) }, color: dark, thickness: 1.1 });
    p1.drawLine({ start: { x: tX(d0.w / 2), y: tY(x0) }, end: { x: tX(d1.w / 2), y: tY(x1) }, color: dark, thickness: 1.1 });
  }
  if (tf.hasStab) {
    const hh = tf.hHalf;
    p1.drawRectangle({
      x: tX(-hh),
      y: tY(cfg.fuseLength),
      width: hh * 2 * topScale,
      height: cfg.hStabChord * topScale,
      borderColor: dark,
      borderWidth: 1.1,
    });
  }
  // CG target marker
  p1.drawLine({
    start: { x: tX(-halfSpan * 0.45), y: tY(wb.actualCgX) },
    end: { x: tX(halfSpan * 0.45), y: tY(wb.actualCgX) },
    color: green,
    thickness: 1.2,
    dashArray: [4, 2],
  });
  p1.drawCircle({ x: topCx, y: tY(wb.actualCgX), size: 4, color: green, borderColor: dark, borderWidth: 0.8 });
  p1.drawText(`CG ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)} mm)`, {
    x: topCx + 8,
    y: tY(wb.actualCgX) + 3,
    size: 8,
    font: fontBold,
    color: green,
  });

  // Right-Top: Side-View Profile
  const sideX0 = 505;
  const sideW = 300;
  const sideScale = Math.min((sideW - 20) / Math.max(cfg.fuseLength, 200), 150 / Math.max(cfg.fuseHeight + cfg.vStabHeight, 120));
  const sideCy = pageH - 175;
  const sX = (xMm: number) => sideX0 + 10 + xMm * sideScale;
  const sY = (yMm: number) => sideCy + yMm * sideScale;

  p1.drawText('TAMPAK SAMPING (SIDE VIEW)', { x: sideX0, y: pageH - 78, size: 9.5, font: fontBold, color: dark });
  p1.drawRectangle({ x: sideX0, y: pageH - 275, width: sideW, height: 185, borderColor: lightBorder, borderWidth: 0.7 });
  for (let i = 0; i < 20; i++) {
    const x0 = (i / 20) * podLen;
    const x1 = ((i + 1) / 20) * podLen;
    const d0 = getFuseDimsAtX(cfg, x0);
    const d1 = getFuseDimsAtX(cfg, x1);
    p1.drawLine({ start: { x: sX(x0), y: sY(d0.zc + d0.h / 2) }, end: { x: sX(x1), y: sY(d1.zc + d1.h / 2) }, color: dark, thickness: 1.2 });
    p1.drawLine({ start: { x: sX(x0), y: sY(d0.zc - d0.h / 2) }, end: { x: sX(x1), y: sY(d1.zc - d1.h / 2) }, color: dark, thickness: 1.2 });
  }
  if (tf.hasFin) {
    p1.drawLine({ start: { x: sX(tf.L - cfg.vStabRoot), y: sY(tf.hZ) }, end: { x: sX(tf.L - cfg.vStabTip), y: sY(tf.hZ + cfg.vStabHeight) }, color: dark, thickness: 1.1 });
    p1.drawLine({ start: { x: sX(tf.L - cfg.vStabTip), y: sY(tf.hZ + cfg.vStabHeight) }, end: { x: sX(tf.L), y: sY(tf.hZ + cfg.vStabHeight) }, color: dark, thickness: 1.1 });
    p1.drawLine({ start: { x: sX(tf.L), y: sY(tf.hZ + cfg.vStabHeight) }, end: { x: sX(tf.L), y: sY(tf.hZ) }, color: dark, thickness: 1.1 });
  }

  // Right-Bottom: Spec Sheet Card
  p1.drawRectangle({ x: sideX0, y: 36, width: sideW, height: 265, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
  p1.drawText('SPESIFIKASI DESAIN', { x: sideX0 + 12, y: 282, size: 10, font: fontBold, color: accent });
  const specs = [
    `Model: ${cfg.name} (${cfg.planeType})`,
    `Konstruksi: ${cfg.buildStyle === 'builtup' ? 'Built-up Balsa/Ply' : 'Hybrid Ply + Foam'}`,
    `Tipe Ekor: ${tf.tailType.toUpperCase()}${tf.tailType === 'v_tail' ? ` (${Math.round((tf.vTailAngleRad * 180) / Math.PI)} deg)` : ''}`,
    `Wingspan: ${cfg.wingspan} mm | Chord: ${cfg.rootChord}/${cfg.tipChord} mm`,
    `Airfoil: ${foil.name} | Dihedral: ${cfg.dihedralDeg} deg`,
    `Panjang Body: ${cfg.fuseLength} mm (${formersX.length} former)`,
    `Estimasi AUW: ${Math.round(wb.totalMassG)} g | Wing Load: ${wb.wingLoadingGDm2.toFixed(1)} g/dm2`,
    `CG Target: ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)} mm dr hidung)`,
    `Baterai: ${wb.batteryMetrics.label} (${wb.batteryMetrics.weightG} g)`,
    `Motor: ${cfg.propulsion.motorWeightG} g | Thrust ~${cfg.propulsion.motorThrustG} g`,
    `Propeller: ${cfg.propulsion.propDiaMm} mm | Servo: ${cfg.servoCount}x ${cfg.servoWeightG} g`,
  ];
  specs.forEach((line, idx) => {
    p1.drawText(line, { x: sideX0 + 12, y: 260 - idx * 20, size: 8.5, font, color: dark });
  });

  // =========================================================================
  // PAGE 2: BILL OF MATERIALS (PARTS PER MATERIAL + CUT LIST)
  // =========================================================================
  const p2 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p2, 2, 'Daftar Komponen (BOM), Kebutuhan Bahan, & Daftar Potong Strip/Spar');

  p2.drawText('1. DAFTAR PART LEMBARAN (POTONG POLA 2D)', { x: 34, y: pageH - 78, size: 10, font: fontBold, color: accent });
  let yBom = pageH - 96;
  const byMat = new Map<string, typeof layout.parts>();
  for (const part of layout.parts) {
    const key = getMaterial(part.material).shortName;
    const arr = byMat.get(key) ?? [];
    arr.push(part);
    byMat.set(key, arr);
  }
  for (const [matName, matParts] of byMat.entries()) {
    if (yBom < 70) break;
    p2.drawText(`Material: ${matName} (${matParts.length} jenis part)`, { x: 34, y: yBom, size: 9, font: fontBold, color: dark });
    yBom -= 14;
    for (const mp of matParts.slice(0, 14)) {
      if (yBom < 55) break;
      p2.drawText(`• ${mp.label} (${mp.qty}x) — ${Math.round(mp.w)}x${Math.round(mp.h)} mm`, {
        x: 46,
        y: yBom,
        size: 8,
        font,
        color: dark,
      });
      yBom -= 12;
    }
    if (matParts.length > 14) {
      p2.drawText(`  ...dan ${matParts.length - 14} part lainnya`, { x: 46, y: yBom, size: 8, font, color: muted });
      yBom -= 12;
    }
    yBom -= 6;
  }

  p2.drawText('2. DAFTAR POTONG SPAR & STRIP STOCK', { x: 450, y: pageH - 78, size: 10, font: fontBold, color: accent });
  let yCut = pageH - 96;
  for (const item of layout.cutList.slice(0, 26)) {
    if (yCut < 55) break;
    p2.drawText(`• ${item.label} (${item.qty}x) — ${item.material} ${item.section} x ${item.lengthMm} mm`, {
      x: 450,
      y: yCut,
      size: 8,
      font,
      color: dark,
    });
    yCut -= 13;
  }

  // =========================================================================
  // PAGE 3: FUSELAGE & TAIL ASSEMBLY GUIDE
  // =========================================================================
  const p3 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p3, 3, 'Panduan Rakit Fuselage & Ekor (Urutan Former, Dinding, & Kontrol Ekor)');

  const fScale = Math.min(720 / Math.max(cfg.fuseLength, 200), 170 / Math.max(cfg.fuseHeight + cfg.vStabHeight, 100));
  const fX0 = 55;
  const fCy = pageH - 185;
  const fx = (xMm: number) => fX0 + xMm * fScale;
  const fy = (yMm: number) => fCy + yMm * fScale;

  p3.drawText('DIAGRAM PENOMORAN FORMER & POSISI KOMPONEN BODY', { x: 34, y: pageH - 78, size: 10, font: fontBold, color: accent });
  for (let i = 0; i < 24; i++) {
    const x0 = (i / 24) * podLen;
    const x1 = ((i + 1) / 24) * podLen;
    const d0 = getFuseDimsAtX(cfg, x0);
    const d1 = getFuseDimsAtX(cfg, x1);
    p3.drawLine({ start: { x: fx(x0), y: fy(d0.zc + d0.h / 2) }, end: { x: fx(x1), y: fy(d1.zc + d1.h / 2) }, color: dark, thickness: 1.3 });
    p3.drawLine({ start: { x: fx(x0), y: fy(d0.zc - d0.h / 2) }, end: { x: fx(x1), y: fy(d1.zc - d1.h / 2) }, color: dark, thickness: 1.3 });
  }
  formersX.forEach((xPos, idx) => {
    const d = getFuseDimsAtX(cfg, xPos);
    p3.drawLine({
      start: { x: fx(xPos), y: fy(d.zc - d.h / 2) },
      end: { x: fx(xPos), y: fy(d.zc + d.h / 2) },
      color: blue,
      thickness: 1.1,
    });
    p3.drawText(`F${idx}`, { x: fx(xPos) - 5, y: fy(d.zc + d.h / 2) + 8, size: 8, font: fontBold, color: blue });
  });
  p3.drawRectangle({
    x: fx(cfg.battery.posX - wb.batteryMetrics.lengthMm / 2),
    y: fy(-wb.batteryMetrics.heightMm / 2),
    width: wb.batteryMetrics.lengthMm * fScale,
    height: wb.batteryMetrics.heightMm * fScale,
    borderColor: green,
    borderWidth: 1.2,
  });
  p3.drawText('BAT', { x: fx(cfg.battery.posX) - 8, y: fy(0) - 3, size: 8, font: fontBold, color: green });

  const stepsFuse = [
    'LANGKAH 1 — Siapkan Firewall & Former: Rekatkan lapisan firewall ply (jika berlapis) dan pasang nut/dudukan motor.',
    'LANGKAH 2 — Rakit Rangka Body: Pasang former F0..Fn ke slot sidewall / keel secara tegak lurus (gunakan siku 90 deg).',
    'LANGKAH 3 — Pasang Tray Baterai, ESC & Servo Ekor: Masukkan tray baterai dan servo ekor beserta pushrod sebelum menutup top/bottom wall.',
    'LANGKAH 4 — Tutup Dinding Atas/Bawah & Hatch: Pastikan pintu baterai dan kaca kabin tetap bisa dibuka-tutup rapi.',
    `LANGKAH 5 — Pasang Ekor (${tf.tailType.toUpperCase()}): Pastikan stabilo sejajar sayap (0 deg insidensi) dan fin tegak lurus; pasang engsel CA/selotip.`,
  ];
  p3.drawRectangle({ x: 34, y: 40, width: pageW - 68, height: 170, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
  p3.drawText('URUTAN PERAKITAN FUSELAGE & EKOR', { x: 48, y: 190, size: 10, font: fontBold, color: accent });
  stepsFuse.forEach((st, idx) => {
    p3.drawText(st, { x: 48, y: 165 - idx * 24, size: 9, font, color: dark });
  });

  // =========================================================================
  // PAGE 4: WING ASSEMBLY & PRE-FLIGHT CHECKLIST
  // =========================================================================
  const p4 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p4, 4, 'Panduan Rakit Sayap, Setting Control Surface, & Checklist Sebelum Terbang');

  const wScale = Math.min(720 / Math.max(cfg.wingspan, 300), 170 / Math.max(cfg.rootChord + cfg.sweepMm, 120));
  const wCx = pageW / 2;
  const wTopY = pageH - 105;
  const wx = (zMm: number) => wCx + zMm * wScale;
  const wy = (xMm: number) => wTopY - xMm * wScale;

  p4.drawText('DIAGRAM SAYAP (RIB, SPAR, & BIDANG KENDALI)', { x: 34, y: pageH - 78, size: 10, font: fontBold, color: accent });
  for (const side of [-1, 1]) {
    const pts: [number, number][] = [
      [wx(0), wy(0)],
      [wx(side * halfSpan), wy(cfg.sweepMm)],
      [wx(side * halfSpan), wy(cfg.sweepMm + cfg.tipChord)],
      [wx(0), wy(cfg.rootChord)],
    ];
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      p4.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, color: dark, thickness: 1.3 });
    }
  }
  const ribParts = parts.filter((p) => p.kind === 'wing_rib');
  const halfR = Math.max(1, ribParts.length - 1);
  for (let i = 0; i < ribParts.length; i++) {
    const u = i / halfR;
    const xL = wx(-u * halfSpan);
    const xR = wx(u * halfSpan);
    const y0 = wy(cfg.sweepMm * u);
    const y1 = wy(cfg.sweepMm * u + cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u);
    p4.drawLine({ start: { x: xL, y: y0 }, end: { x: xL, y: y1 }, color: blue, thickness: 0.9 });
    p4.drawLine({ start: { x: xR, y: y0 }, end: { x: xR, y: y1 }, color: blue, thickness: 0.9 });
    if (i % 2 === 0 || i === ribParts.length - 1) {
      p4.drawText(`R${i}`, { x: xR - 4, y: y0 + 5, size: 7.5, font: fontBold, color: blue });
    }
  }
  for (const { kind, u0, u1, chordPct } of getWingSurfaceZones(cfg)) {
    const cf = chordPct / 100;
    const c0 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u0;
    const c1 = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u1;
    const y0TE = cfg.sweepMm * u0 + c0;
    const y1TE = cfg.sweepMm * u1 + c1;
    for (const side of [-1, 1]) {
      p4.drawLine({ start: { x: wx(side * u0 * halfSpan), y: wy(y0TE - c0 * cf) }, end: { x: wx(side * u1 * halfSpan), y: wy(y1TE - c1 * cf) }, color: red, thickness: 1.2, dashArray: [3, 2] });
    }
    p4.drawText(kind.toUpperCase(), { x: wx(((u0 + u1) / 2) * halfSpan) - 14, y: wy((y0TE + y1TE) / 2) - 10, size: 7.5, font: fontBold, color: red });
  }

  const stepsWing = [
    '1. Susun rib R0..Rn di atas papan datar mengikuti spar utama & rear spar (perhatikan jig tab bila ada agar washout presisi).',
    '2. Pasang joiner dihedral ply di tengah (R0-R1) dan kunci sudut dihedral sesuai desain.',
    '3. Pasang servo sayap & tarik kabel ekstensi melalui lubang rib sebelum menutup kulit sayap.',
    '4. Potong jig tab setelah lem benar-benar kering, lalu pasang engsel aileron/flap & control horn.',
    `5. PRE-FLIGHT CHECKLIST: Pastikan CG tepat di ${Math.round(wb.actualCgX)} mm (${wb.actualCgPercentMac.toFixed(1)}% MAC) dari hidung, arah gerak kontrol benar, dan range test radio lolos.`,
  ];
  p4.drawRectangle({ x: 34, y: 40, width: pageW - 68, height: 185, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
  p4.drawText('URUTAN RAKIT SAYAP & CHECKLIST TERBANG', { x: 48, y: 205, size: 10, font: fontBold, color: accent });
  stepsWing.forEach((st, idx) => {
    p4.drawText(st, { x: 48, y: 180 - idx * 27, size: 8.8, font, color: dark });
  });

  return pdfDoc.save();
}
