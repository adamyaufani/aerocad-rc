import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getEffectiveAirfoilMeta } from '../airfoil/naca';
import type { WeightBalanceResult } from '../aero/weightAndBalance';
import { getFormerStationsX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getTailFrame } from '../geometry/tailPlanform';
import { getMaterial } from '../materials/materials';
import { computeModel } from '../model';
import type { PartKind, StickPart, StructuralPart } from '../parts/types';
import { build2DCuttingLayout, partCode } from './layout2d';

interface IsoBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface IsoOptions {
  yawDeg?: number;
  pitchDeg?: number;
  highlightKinds?: PartKind[];
  contextKinds?: PartKind[];
  highlightStickKinds?: StickPart['kind'][];
  /** Fit camera tightly to highlighted parts instead of the whole airframe */
  focusHighlight?: boolean;
  /** Max number of part code callouts to draw on highlighted parts */
  maxCallouts?: number;
}

function projectIso(pt: THREE.Vector3, cosY: number, sinY: number, cosP: number, sinP: number): [number, number] {
  const rx = pt.x * cosY + pt.z * sinY;
  const rz = -pt.x * sinY + pt.z * cosY;
  const ry = pt.y * cosP - rz * sinP;
  return [rx, ry];
}

function partWorldLoops(part: StructuralPart): { pts: THREE.Vector3[]; centroid: THREE.Vector3 }[] {
  const out: { pts: THREE.Vector3[]; centroid: THREE.Vector3 }[] = [];
  if (part.outline.length < 3) return out;
  const step = part.outline.length > 48 ? 2 : 1;
  for (let instIdx = 0; instIdx < part.instances.length; instIdx++) {
    const mat = part.instances[instIdx];
    const pts: THREE.Vector3[] = [];
    const sum = new THREE.Vector3();
    for (let i = 0; i < part.outline.length; i += step) {
      const [u, v] = part.outline[i];
      const local = new THREE.Vector3(u, v, 0);
      const wp = part.warp ? part.warp(local, instIdx) : local.applyMatrix4(mat);
      if (!Number.isFinite(wp.x) || !Number.isFinite(wp.y) || !Number.isFinite(wp.z)) continue;
      pts.push(wp);
      sum.add(wp);
    }
    if (pts.length >= 3) {
      out.push({ pts, centroid: sum.divideScalar(pts.length) });
    }
  }
  return out;
}

function stickCenterlines(stick: StickPart): [THREE.Vector3, THREE.Vector3][] {
  const segs: [THREE.Vector3, THREE.Vector3][] = [];
  for (const piece of stick.pieces) {
    if (piece.length < 2) continue;
    const centers = piece.map((ring) => {
      const c = new THREE.Vector3();
      for (const p of ring) c.add(p);
      return ring.length ? c.divideScalar(ring.length) : c;
    });
    for (let i = 0; i + 1 < centers.length; i++) {
      segs.push([centers[i], centers[i + 1]]);
    }
  }
  return segs;
}

/**
 * Generates an illustrated 5-page A4 Landscape Build Manual PDF ("Buku Panduan Rakit"):
 *   Page 1: Cover, Full 3D Isometric Skeleton, Top-View Blueprint & Specs
 *   Page 2: Bill of Materials (Part Codes per Material) & Spar/Strip Cut List
 *   Page 3: Tahap 1 — Rangka Body / Fuselage (1a, 1b, 1c with 3D step diagrams)
 *   Page 4: Tahap 2 — Sayap / Wing (2a, 2b, 2c with 3D step diagrams)
 *   Page 5: Tahap 3 — Ekor / Empennage & Finalisasi CG (3a, 3b with 3D step diagrams)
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
  const muted = rgb(0.42, 0.48, 0.56);
  const lightBorder = rgb(0.82, 0.85, 0.9);
  const ghostStroke = rgb(0.76, 0.8, 0.85);
  const accent = rgb(0.88, 0.45, 0.1);
  const red = rgb(0.78, 0.14, 0.14);
  const blue = rgb(0.14, 0.38, 0.78);
  const fillSoft = rgb(0.96, 0.97, 0.99);

  const foil = getEffectiveAirfoilMeta(cfg);
  const layout = build2DCuttingLayout(cfg);
  const { parts, sticks } = computeModel(cfg);
  const tf = getTailFrame(cfg);
  const formersX = getFormerStationsX(cfg);
  const podLen = getFuselagePodLength(cfg);

  const drawFrame = (page: ReturnType<typeof pdfDoc.addPage>, pageNum: number, subtitle: string) => {
    page.drawRectangle({ x: 20, y: 20, width: pageW - 40, height: pageH - 40, borderColor: lightBorder, borderWidth: 1 });
    page.drawRectangle({ x: 20, y: pageH - 56, width: pageW - 40, height: 36, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
    page.drawText(`BUKU PANDUAN RAKIT — ${cfg.name.toUpperCase()}`, {
      x: 34,
      y: pageH - 38,
      size: 12.5,
      font: fontBold,
      color: dark,
    });
    page.drawText(subtitle, { x: 34, y: pageH - 50, size: 8.5, font, color: muted });
    page.drawText(`AeroCAD RC • Hal ${pageNum} / 5`, {
      x: pageW - 115,
      y: pageH - 41,
      size: 9,
      font: fontBold,
      color: accent,
    });
  };

  /** Draw a crisp 3D isometric skeleton view from actual StructuralPart + StickPart geometry. */
  const drawIso3DView = (
    page: ReturnType<typeof pdfDoc.addPage>,
    box: IsoBox,
    opts: IsoOptions = {},
  ) => {
    const yaw = ((opts.yawDeg ?? 36) * Math.PI) / 180;
    const pitch = ((opts.pitchDeg ?? 22) * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const hiSet = opts.highlightKinds ? new Set(opts.highlightKinds) : null;
    const ctxSet = opts.contextKinds ? new Set(opts.contextKinds) : null;
    const stickHiSet = opts.highlightStickKinds ? new Set(opts.highlightStickKinds) : null;

    const proj = (v: THREE.Vector3) => projectIso(v, cosY, sinY, cosP, sinP);

    const partLoops = parts
      .filter((part) => part.kind !== 'wing_skin')
      .map((part) => ({
      part,
      isHi: hiSet ? hiSet.has(part.kind) : true,
      isCtx: ctxSet ? ctxSet.has(part.kind) : !hiSet,
      loops: partWorldLoops(part),
    }));

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const expand = (px: number, py: number) => {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    };

    for (const item of partLoops) {
      if (opts.focusHighlight && !item.isHi) continue;
      if (!item.isHi && !item.isCtx) continue;
      for (const lp of item.loops) {
        for (const p of lp.pts) {
          const [px, py] = proj(p);
          expand(px, py);
        }
      }
    }
    if (!Number.isFinite(minX)) {
      for (const item of partLoops) {
        for (const lp of item.loops) {
          for (const p of lp.pts) {
            const [px, py] = proj(p);
            expand(px, py);
          }
        }
      }
    }
    if (!Number.isFinite(minX)) return;

    const spanX = Math.max(10, maxX - minX);
    const spanY = Math.max(10, maxY - minY);
    const pad = 16;
    const scale = Math.min((box.w - pad * 2) / spanX, (box.h - pad * 2) / spanY);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const toScreen = (v: THREE.Vector3): [number, number] => {
      const [px, py] = proj(v);
      return [cx + (px - midX) * scale, cy + (py - midY) * scale];
    };

    // Pass 1: Context / ghosted parts
    for (const item of partLoops) {
      if (item.isHi || !item.isCtx) continue;
      for (const lp of item.loops) {
        for (let i = 0; i < lp.pts.length; i++) {
          const [ax, ay] = toScreen(lp.pts[i]);
          const [bx, by] = toScreen(lp.pts[(i + 1) % lp.pts.length]);
          if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
          page.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, color: ghostStroke, thickness: 0.45 });
        }
      }
    }

    // Pass 2: Stick parts (spars, longerons, stringers)
    for (const st of sticks) {
      const hiStick = stickHiSet ? stickHiSet.has(st.kind) : !hiSet;
      if (!hiStick && ctxSet && ctxSet.size === 0) continue;
      for (const [a, b] of stickCenterlines(st)) {
        const [ax, ay] = toScreen(a);
        const [bx, by] = toScreen(b);
        if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
        page.drawLine({
          start: { x: ax, y: ay },
          end: { x: bx, y: by },
          color: hiStick ? accent : ghostStroke,
          thickness: hiStick ? 1.1 : 0.45,
        });
      }
    }

    // Pass 3: Highlighted parts + callout badges
    const callouts: { code: string; x: number; y: number }[] = [];
    for (const item of partLoops) {
      if (!item.isHi) continue;
      const col = item.part.material === 'plywood_3mm' ? red : blue;
      for (const lp of item.loops) {
        for (let i = 0; i < lp.pts.length; i++) {
          const [ax, ay] = toScreen(lp.pts[i]);
          const [bx, by] = toScreen(lp.pts[(i + 1) % lp.pts.length]);
          if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
          page.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, color: col, thickness: 0.95 });
        }
      }
      if (item.loops.length > 0 && callouts.length < (opts.maxCallouts ?? 8)) {
        const [lx, ly] = toScreen(item.loops[0].centroid);
        if (lx > box.x + 8 && lx < box.x + box.w - 18 && ly > box.y + 8 && ly < box.y + box.h - 10) {
          const code = partCode(item.part);
          if (!callouts.some((c) => c.code === code || Math.hypot(c.x - lx, c.y - ly) < 16)) {
            callouts.push({ code, x: lx, y: ly });
          }
        }
      }
    }
    for (const c of callouts) {
      const tw = c.code.length * 4.5 + 5;
      page.drawRectangle({ x: c.x - 2, y: c.y - 3, width: tw, height: 9.5, color: rgb(1, 1, 1), borderColor: accent, borderWidth: 0.6 });
      page.drawText(c.code, { x: c.x + 0.5, y: c.y - 0.5, size: 6.5, font: fontBold, color: dark });
    }
  };

  // =========================================================================
  // PAGE 1: COVER + FULL 3D SKELETON + SPECS
  // =========================================================================
  const p1 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p1, 1, `Cover, Rangka 3D Isometrik, & Spesifikasi Desain • WS ${cfg.wingspan} mm`);

  p1.drawText('GAMBAR RANGKA 3D (ISOMETRIK SKELETON)', { x: 34, y: pageH - 76, size: 9.5, font: fontBold, color: accent });
  p1.drawRectangle({ x: 34, y: 36, width: 470, height: pageH - 120, borderColor: lightBorder, borderWidth: 0.8 });
  drawIso3DView(p1, { x: 38, y: 42, w: 462, h: pageH - 132 }, { yawDeg: 38, pitchDeg: 24, maxCallouts: 10 });

  // Right: Spec Sheet Card
  const spX = 520;
  const spW = 288;
  p1.drawRectangle({ x: spX, y: 36, width: spW, height: pageH - 120, color: fillSoft, borderColor: lightBorder, borderWidth: 0.8 });
  p1.drawText('SPESIFIKASI TEKNIS', { x: spX + 14, y: pageH - 86, size: 10, font: fontBold, color: accent });
  const specs = [
    `Model: ${cfg.name} (${cfg.planeType})`,
    `Konstruksi: ${cfg.buildStyle === 'builtup' ? 'Built-up Balsa/Ply' : 'Hybrid Ply + Foam'}`,
    `Tipe Ekor: ${tf.tailType.toUpperCase()}${tf.tailType === 'v_tail' ? ` (${Math.round((tf.vTailAngleRad * 180) / Math.PI)} deg)` : ''}`,
    `Wingspan: ${cfg.wingspan} mm`,
    `Root / Tip Chord: ${cfg.rootChord} / ${cfg.tipChord} mm`,
    `Airfoil: ${foil.name} | Dihedral: ${cfg.dihedralDeg} deg`,
    `Panjang Body: ${cfg.fuseLength} mm (${formersX.length} former)`,
    `Estimasi AUW: ${Math.round(wb.totalMassG)} g`,
    `Wing Loading: ${wb.wingLoadingGDm2.toFixed(1)} g/dm2`,
    `CG Target: ${wb.actualCgPercentMac.toFixed(1)}% MAC (${Math.round(wb.actualCgX)} mm dr hidung)`,
    `Baterai: ${wb.batteryMetrics.label} (${wb.batteryMetrics.weightG} g)`,
    `Motor: ${cfg.propulsion.motorWeightG} g | Thrust ~${cfg.propulsion.motorThrustG} g`,
    `Propeller: ${cfg.propulsion.propDiaMm} mm | Servo: ${cfg.servoCount}x ${cfg.servoWeightG} g`,
  ];
  specs.forEach((line, idx) => {
    p1.drawText(line, { x: spX + 14, y: pageH - 112 - idx * 22, size: 8.5, font, color: dark });
  });
  p1.drawText('Legenda Warna 3D:', { x: spX + 14, y: 98, size: 8.5, font: fontBold, color: dark });
  p1.drawText('• Biru = Part Foam/Balsa aktif', { x: spX + 18, y: 82, size: 8, font, color: blue });
  p1.drawText('• Merah = Part Plywood (titik keras)', { x: spX + 18, y: 68, size: 8, font, color: red });
  p1.drawText('• Oranye = Spar / Strip & Kode Part', { x: spX + 18, y: 54, size: 8, font, color: accent });

  // =========================================================================
  // PAGE 2: BILL OF MATERIALS (PART CODES + CUT LIST)
  // =========================================================================
  const p2 = pdfDoc.addPage([pageW, pageH]);
  drawFrame(p2, 2, 'Indeks Kode Part, Daftar Material (BOM), & Daftar Potong Strip/Spar');

  p2.drawText('1. INDEKS KODE PART LEMBARAN', { x: 34, y: pageH - 76, size: 10, font: fontBold, color: accent });
  let yBom = pageH - 94;
  const byMat = new Map<string, typeof layout.parts>();
  for (const part of layout.parts) {
    const key = getMaterial(part.material).shortName;
    const arr = byMat.get(key) ?? [];
    arr.push(part);
    byMat.set(key, arr);
  }
  for (const [matName, matParts] of byMat.entries()) {
    if (yBom < 65) break;
    p2.drawText(`${matName} (${matParts.length} jenis)`, { x: 34, y: yBom, size: 9, font: fontBold, color: dark });
    yBom -= 14;
    for (const mp of matParts.slice(0, 15)) {
      if (yBom < 50) break;
      const raw = parts.find((q) => q.id === mp.id);
      const code = raw ? partCode(raw) : mp.id;
      p2.drawText(`[${code}] ${mp.label} (${mp.qty}x) — ${Math.round(mp.w)}x${Math.round(mp.h)} mm`, {
        x: 44,
        y: yBom,
        size: 8,
        font,
        color: dark,
      });
      yBom -= 12;
    }
    yBom -= 6;
  }

  p2.drawText('2. DAFTAR POTONG SPAR & STRIP STOCK', { x: 450, y: pageH - 76, size: 10, font: fontBold, color: accent });
  let yCut = pageH - 94;
  for (const item of layout.cutList.slice(0, 28)) {
    if (yCut < 50) break;
    p2.drawText(`• ${item.label} (${item.qty}x) — ${item.material} ${item.section} x ${item.lengthMm} mm`, {
      x: 450,
      y: yCut,
      size: 8,
      font,
      color: dark,
    });
    yCut -= 13;
  }

  /** Helper to render a 3-card numbered step page (e.g. 1a, 1b, 1c) with 3D skeleton diagrams. */
  const drawStepPage = (
    pageNum: number,
    subtitle: string,
    steps: {
      code: string;
      title: string;
      desc: string[];
      iso: IsoOptions;
    }[],
  ) => {
    const pg = pdfDoc.addPage([pageW, pageH]);
    drawFrame(pg, pageNum, subtitle);
    const cardW = (pageW - 68 - (steps.length - 1) * 14) / steps.length;
    const cardH = pageH - 92;
    steps.forEach((st, idx) => {
      const cx0 = 34 + idx * (cardW + 14);
      const cy0 = 32;
      pg.drawRectangle({ x: cx0, y: cy0, width: cardW, height: cardH, borderColor: lightBorder, borderWidth: 0.9 });
      pg.drawRectangle({ x: cx0, y: cy0 + cardH - 26, width: cardW, height: 26, color: fillSoft, borderColor: lightBorder, borderWidth: 0.7 });
      pg.drawText(`${st.code} ${st.title}`, { x: cx0 + 10, y: cy0 + cardH - 17, size: 9.5, font: fontBold, color: accent });

      // 3D Skeleton Diagram box
      const diagH = cardH - 125;
      drawIso3DView(pg, { x: cx0 + 6, y: cy0 + 92, w: cardW - 12, h: diagH }, st.iso);

      // Step instructions at bottom of card
      pg.drawLine({ start: { x: cx0 + 8, y: cy0 + 86 }, end: { x: cx0 + cardW - 8, y: cy0 + 86 }, color: lightBorder, thickness: 0.7 });
      st.desc.forEach((line, li) => {
        pg.drawText(line, { x: cx0 + 10, y: cy0 + 70 - li * 14, size: 8, font, color: dark });
      });
    });
  };

  // =========================================================================
  // PAGE 3: TAHAP 1 — FUSELAGE (1a, 1b, 1c)
  // =========================================================================
  drawStepPage(3, 'Tahap 1 — Perakitan Rangka Body / Fuselage (1a, 1b, 1c)', [
    {
      code: '1a.',
      title: 'Firewall & Motor Mount',
      desc: [
        '• Siapkan part F0/F1 (plywood) sebagai firewall.',
        '• Jika firewall 2 lapis, laminasi dengan lem epoxy.',
        '• Pasang blind-nut / dudukan motor sebelum dirakit.',
        `• Panjang pod body: ${Math.round(podLen)} mm.`,
      ],
      iso: {
        yawDeg: 42,
        pitchDeg: 20,
        highlightKinds: ['former'],
        contextKinds: ['fuse_side'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
    {
      code: '1b.',
      title: 'Former (F0..Fn) -> Sidewall',
      desc: [
        '• Pasang former F1..Fn ke slot sidewall (SIDE L/R).',
        '• Pastikan sudut former tegak lurus 90 deg.',
        '• Bila memakai keel, kunci slot keel atas & bawah.',
        '• Cek kelurusan sumbu body dari hidung ke ekor.',
      ],
      iso: {
        yawDeg: 32,
        pitchDeg: 22,
        highlightKinds: ['fuse_side', 'fuse_keel'],
        contextKinds: ['former'],
        highlightStickKinds: ['longeron'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
    {
      code: '1c.',
      title: 'Tray Baterai, Servo & Tutup Wall',
      desc: [
        '• Pasang tray baterai (BTR) & servo tray (STRAY).',
        '• Masukkan pushrod ekor sebelum menutup body.',
        '• Tempelkan top wall (TOP) & bottom wall (BOT).',
        '• Uji buka-tutup pintu baterai / hatch kabin.',
      ],
      iso: {
        yawDeg: 36,
        pitchDeg: 24,
        highlightKinds: ['battery_tray', 'hardpoint', 'fuse_sheet'],
        contextKinds: ['fuse_side', 'former'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
  ]);

  // =========================================================================
  // PAGE 4: TAHAP 2 — SAYAP (2a, 2b, 2c)
  // =========================================================================
  drawStepPage(4, 'Tahap 2 — Perakitan Sayap & Bidang Kendali (2a, 2b, 2c)', [
    {
      code: '2a.',
      title: 'Susun Rib (R0..Rn) ke Spar',
      desc: [
        '• Tata rib R0..Rn di atas papan datar mengikuti spar.',
        '• Perhatikan kode R0 (root) sampai tip agar urut.',
        '• Bila ada +jig tab, dudukkan tab rata di papan.',
        '• Lem rib setelah jarak antar-rib sesuai plan.',
      ],
      iso: {
        yawDeg: 35,
        pitchDeg: 26,
        highlightKinds: ['wing_rib'],
        contextKinds: ['wing_joiner'],
        highlightStickKinds: ['le', 'te', 'spar_joiner'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
    {
      code: '2b.',
      title: 'Joiner Dihedral (J1) & Root',
      desc: [
        '• Masukkan joiner ply (J1) ke slot tengah R0 & R1.',
        `• Kunci sudut dihedral sayap (${cfg.dihedralDeg} deg/sisi).`,
        '• Lapisi lem epoxy di area sambungan R0-J1.',
        '• Pasang pin anti-rotasi / baut pengunci sayap.',
      ],
      iso: {
        yawDeg: 22,
        pitchDeg: 18,
        highlightKinds: ['wing_joiner'],
        contextKinds: ['wing_rib'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
    {
      code: '2c.',
      title: 'Servo, Kulit & Aileron/Flap',
      desc: [
        '• Pasang servo di bay sayap & tarik kabel ke R0.',
        '• Tutup kulit sayap, lalu potong +jig tab jika ada.',
        '• Pasang engsel aileron/flap, winglet & horn.',
        '• Pastikan gerak aileron kanan-kiri berlawanan.',
      ],
      iso: {
        yawDeg: 38,
        pitchDeg: 24,
        highlightKinds: ['wing_servo', 'wing_aileron', 'wing_flap', 'winglet'],
        contextKinds: ['wing_rib', 'wing_joiner'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
  ]);

  // =========================================================================
  // PAGE 5: TAHAP 3 — EKOR & FINALISASI (3a, 3b)
  // =========================================================================
  drawStepPage(5, 'Tahap 3 — Perakitan Ekor & Finalisasi Pre-Flight (3a, 3b)', [
    {
      code: '3a.',
      title: `Rakit Ekor (${tf.tailType.toUpperCase()})`,
      desc: [
        `• Tipe ekor: ${tf.tailType.toUpperCase()}${tf.tailType === 'v_tail' ? ` (sudut ${Math.round((tf.vTailAngleRad * 180) / Math.PI)} deg)` : ''}.`,
        '• Pasang H-Stab / V-Stab sejajar sayap (0 deg insidensi).',
        '• Pasang Fin tegak lurus terhadap H-Stab.',
        '• Pasang engsel elevator/rudder, U-wire, & control horn.',
      ],
      iso: {
        yawDeg: 40,
        pitchDeg: 22,
        highlightKinds: ['tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder'],
        contextKinds: ['fuse_side', 'fuse_sheet'],
        highlightStickKinds: ['elev_joiner'],
        focusHighlight: true,
        maxCallouts: 6,
      },
    },
    {
      code: '3b.',
      title: 'Pasang Sayap & Cek CG Terbang',
      desc: [
        '• Pasang sayap ke body (karet/baut) secara simetris.',
        `• Posisi CG: ${Math.round(wb.actualCgX)} mm (${wb.actualCgPercentMac.toFixed(1)}% MAC) dr hidung.`,
        '• Geser baterai bila hidung terlalu ringan/berat.',
        '• Cek arah gerak Aileron, Elevator, Rudder & Range Test.',
      ],
      iso: {
        yawDeg: 35,
        pitchDeg: 22,
        maxCallouts: 8,
      },
    },
  ]);

  return pdfDoc.save();
}
