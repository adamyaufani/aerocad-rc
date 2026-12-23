import type { PlaneConfig } from '../types';
import { applyLayout2DOverrides, build2DCuttingLayout, type Layout2DSheet } from './layout2d';
import { escapeXml } from './escapeXml';

const MAT_FILL: Record<string, string> = {
  polyfoam_5mm: '#f1f5f9',
  polyfoam_3mm: '#f8fafc',
  plywood_3mm: '#fde68a',
  balsa_3mm: '#fed7aa',
  foamboard_5mm: '#e7e5e4',
  lw_pla: '#dbeafe',
};

const MAT_STROKE: Record<string, string> = {
  polyfoam_5mm: '#dc2626',
  polyfoam_3mm: '#dc2626',
  plywood_3mm: '#92400e',
  balsa_3mm: '#c2410c',
  foamboard_5mm: '#b91c1c',
  lw_pla: '#1d4ed8',
};

export function generateTemplateSVG(
  cfg: PlaneConfig,
  showA4Grid = false
): { svg: string; layout: Layout2DSheet } {
  const layout = applyLayout2DOverrides(build2DCuttingLayout(cfg), cfg);
  const { parts, sheetW, sheetH, margin, title, subtitle } = layout;

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}mm" height="${sheetH}mm" viewBox="0 0 ${sheetW} ${sheetH}">`
  );
  out.push(`<rect x="0" y="0" width="${sheetW}" height="${sheetH}" fill="#ffffff"/>`);

  // Optional A4 printable tile grid overlay (190 x 277 mm printable area per A4 portrait page)
  if (showA4Grid) {
    const tileW = 190;
    const tileH = 277;
    const cols = Math.ceil(sheetW / tileW);
    const rows = Math.ceil(sheetH / tileH);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = c * tileW;
        const ty = r * tileH;
        out.push(
          `<rect x="${tx}" y="${ty}" width="${tileW}" height="${tileH}" fill="none" stroke="#94a3b8" stroke-width="0.4" stroke-dasharray="4,3"/>`
        );
        out.push(
          `<text x="${tx + 4}" y="${ty + 8}" font-family="monospace" font-size="4.5" fill="#94a3b8" fill-opacity="0.8">A4 Page R${r + 1}-C${c + 1}</text>`
        );
      }
    }
  }

  // Outer sheet border
  out.push(
    `<rect x="4" y="4" width="${sheetW - 8}" height="${sheetH - 8}" fill="none" stroke="#cbd5e1" stroke-width="0.4"/>`
  );

  // Header
  out.push(
    `<text x="${margin}" y="16" font-family="monospace" font-size="5.6" font-weight="bold" fill="#0f172a">${escapeXml(title)}</text>`
  );
  out.push(
    `<text x="${margin}" y="22.5" font-family="monospace" font-size="3.9" fill="#475569">${escapeXml(subtitle)}</text>`
  );

  // Parts
  for (const p of parts) {
    const fill = MAT_FILL[p.material] ?? '#f1f5f9';
    const stroke = MAT_STROKE[p.material] ?? '#dc2626';
    const d =
      p.outline.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(' ') + ' Z';
    out.push(`<path d="${d}" fill="${fill}" fill-opacity="0.65" stroke="${stroke}" stroke-width="0.45"/>`);

    for (const h of p.holes) {
      if (h.shape === 'poly' && h.points) {
        const hd = h.points.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(' ') + ' Z';
        out.push(`<path d="${hd}" fill="#ffffff" stroke="${stroke}" stroke-width="0.45"/>`);
        continue;
      }
      if (h.shape === 'round') {
        out.push(
          `<circle cx="${h.cx.toFixed(2)}" cy="${h.cy.toFixed(2)}" r="${(h.w / 2).toFixed(2)}" fill="#ffffff" stroke="#2563eb" stroke-width="0.4"/>`
        );
      } else {
        out.push(
          `<rect x="${(h.cx - h.w / 2).toFixed(2)}" y="${(h.cy - h.h / 2).toFixed(2)}" width="${h.w.toFixed(2)}" height="${h.h.toFixed(2)}" fill="#ffffff" stroke="#2563eb" stroke-width="0.4"/>`
        );
      }
      // Crosshair
      const ch = Math.max(2, h.w * 0.65);
      out.push(
        `<line x1="${(h.cx - ch).toFixed(2)}" y1="${h.cy.toFixed(2)}" x2="${(h.cx + ch).toFixed(2)}" y2="${h.cy.toFixed(2)}" stroke="#2563eb" stroke-width="0.2"/>`
      );
      out.push(
        `<line x1="${h.cx.toFixed(2)}" y1="${(h.cy - ch).toFixed(2)}" x2="${h.cx.toFixed(2)}" y2="${(h.cy + ch).toFixed(2)}" stroke="#2563eb" stroke-width="0.2"/>`
      );
    }

    // Laser-engraved part code (single stroke)
    for (const line of p.engrave ?? []) {
      out.push(
        `<polyline points="${line.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}" fill="none" stroke="#7c3aed" stroke-width="0.35" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }

    // Labels
    // Labels under every part (never over the engraving), with a white halo so grid text can't hide them
    const lblY = p.y + p.h + 4.8;
    const lblX = p.x;
    const halo = 'stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round" paint-order="stroke"';
    out.push(
      `<text x="${lblX.toFixed(2)}" y="${lblY.toFixed(2)}" font-family="monospace" font-size="3.8" font-weight="bold" fill="#0f172a" ${halo}>${escapeXml(p.label)}</text>`
    );
    out.push(
      `<text x="${lblX.toFixed(2)}" y="${(lblY + 4.2).toFixed(2)}" font-family="monospace" font-size="3.1" fill="#475569" ${halo}>${escapeXml(p.sublabel)}</text>`
    );
  }

  // Cut list (strip stock & spars, bought and cut to length)
  if (layout.cutList.length) {
    let y = layout.cutListY + 5;
    out.push(
      `<text x="${margin}" y="${y}" font-family="monospace" font-size="4.4" font-weight="bold" fill="#0f172a">CUT LIST — strip &amp; spar (beli jadi, potong sesuai panjang)</text>`
    );
    for (const c of layout.cutList) {
      y += 5.5;
      out.push(
        `<text x="${margin}" y="${y}" font-family="monospace" font-size="3.8" fill="#334155">${c.qty}× ${c.lengthMm} mm — ${escapeXml(c.label)} — ${escapeXml(c.material)} ${escapeXml(c.section)}</text>`
      );
    }
  }

  // 100mm Calibration Bar
  const barY = sheetH - 16;
  out.push(`<rect x="${margin}" y="${barY}" width="100" height="4.5" fill="none" stroke="#0f172a" stroke-width="0.4"/>`);
  for (let i = 0; i < 10; i++) {
    if (i % 2 === 0) {
      out.push(`<rect x="${margin + i * 10}" y="${barY}" width="10" height="4.5" fill="#0f172a"/>`);
    }
  }
  out.push(
    `<text x="${margin + 104}" y="${barY + 3.6}" font-family="monospace" font-size="4.0" font-weight="bold" fill="#0f172a">100 mm CALIBRATION BAR — Cek skala 1:1 dengan penggaris sebelum potong</text>`
  );

  out.push(`</svg>`);
  return { svg: out.join('\n'), layout };
}
