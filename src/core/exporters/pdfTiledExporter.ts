import type { PlaneConfig } from '../types';
import { buildPackedA4Layout } from './layout2d';

const MM_TO_PT = 72 / 25.4;

/** Liang-Barsky clip of a 2D segment against [xMin..xMax, yMin..yMax]. Returns null if outside. */
function clipSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): [number, number, number, number] | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (clip(-dx, ax - xMin) && clip(dx, xMax - ax) && clip(-dy, ay - yMin) && clip(dy, yMax - ay)) {
    return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
  }
  return null;
}

/**
 * Generates a real 1:1 scale Multi-Page A4 Tiled PDF ready for home printing.
 * Uses 2D bin-packing (large parts first, small parts tucked into gaps), 5 mm bleed outside
 * each 186×273 mm tile border, and corner registration circles + crosshairs for accurate taping.
 */
export async function generateTiledA4PDF(cfg: PlaneConfig): Promise<Uint8Array> {
  const pageWmm = 210;
  const pageHmm = 297;
  const padMm = 12;
  const bleedMm = 5;
  const tileWmm = pageWmm - padMm * 2; // 186 mm
  const tileHmm = pageHmm - padMm * 2; // 273 mm

  const layout = buildPackedA4Layout(cfg, tileWmm, tileHmm);
  const { parts, sheetW, sheetH } = layout;

  const cols = Math.max(1, Math.ceil(sheetW / tileWmm));
  const rows = Math.max(1, Math.ceil(sheetH / tileHmm));

  // pdf-lib is loaded only when a PDF is actually exported (keeps it out of the main bundle)
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const cutColor = rgb(0.78, 0.12, 0.12);
  const plyColor = rgb(0.55, 0.25, 0.05);
  const holeColor = rgb(0.12, 0.35, 0.85);
  const guideColor = rgb(0.55, 0.6, 0.68);
  const darkText = rgb(0.1, 0.12, 0.16);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ox = c * tileWmm;
      const oy = r * tileHmm;
      const xMin = ox - bleedMm;
      const xMax = ox + tileWmm + bleedMm;
      const yMin = oy - bleedMm;
      const yMax = oy + tileHmm + bleedMm;

      const tileParts = parts.filter(
        (p) => !(p.x + p.w < xMin || p.x > xMax || p.y + p.h + 10 < yMin || p.y > yMax),
      );
      if (tileParts.length === 0 && !(r === 0 && c === 0)) continue;

      const page = pdfDoc.addPage([pageWmm * MM_TO_PT, pageHmm * MM_TO_PT]);

      // Convert layout mm (top-down) -> PDF pt (bottom-up) relative to current tile
      const toPdfX = (mmX: number) => (padMm + (mmX - ox)) * MM_TO_PT;
      const toPdfY = (mmY: number) => (pageHmm - padMm - (mmY - oy)) * MM_TO_PT;

      // Subtle outer bleed boundary (5 mm outside trim line)
      page.drawRectangle({
        x: (padMm - bleedMm) * MM_TO_PT,
        y: (padMm - bleedMm) * MM_TO_PT,
        width: (tileWmm + bleedMm * 2) * MM_TO_PT,
        height: (tileHmm + bleedMm * 2) * MM_TO_PT,
        borderColor: rgb(0.84, 0.87, 0.91),
        borderWidth: 0.4,
      });

      // Printable tile trim boundary
      page.drawRectangle({
        x: padMm * MM_TO_PT,
        y: padMm * MM_TO_PT,
        width: tileWmm * MM_TO_PT,
        height: tileHmm * MM_TO_PT,
        borderColor: guideColor,
        borderWidth: 0.6,
        borderDashArray: [4, 3],
      });

      // Corner registration circles (bullseyes) + crosshairs for aligning & taping A4 pages
      const corners = [
        [padMm, padMm],
        [pageWmm - padMm, padMm],
        [padMm, pageHmm - padMm],
        [pageWmm - padMm, pageHmm - padMm],
      ];
      for (const [cx, cy] of corners) {
        page.drawCircle({
          x: cx * MM_TO_PT,
          y: cy * MM_TO_PT,
          size: 3.5 * MM_TO_PT,
          borderColor: darkText,
          borderWidth: 0.6,
        });
        page.drawCircle({
          x: cx * MM_TO_PT,
          y: cy * MM_TO_PT,
          size: 1.5 * MM_TO_PT,
          borderColor: darkText,
          borderWidth: 0.5,
        });
        page.drawLine({
          start: { x: (cx - 5) * MM_TO_PT, y: cy * MM_TO_PT },
          end: { x: (cx + 5) * MM_TO_PT, y: cy * MM_TO_PT },
          color: darkText,
          thickness: 0.5,
        });
        page.drawLine({
          start: { x: cx * MM_TO_PT, y: (cy - 5) * MM_TO_PT },
          end: { x: cx * MM_TO_PT, y: (cy + 5) * MM_TO_PT },
          color: darkText,
          thickness: 0.5,
        });
      }

      // Page Tile Header in top margin
      page.drawText(
        `AeroCAD 1:1 Tiled Print — ${cfg.name} | Page R${r + 1}-C${c + 1} (of ${rows}x${cols}) | Bleed ${bleedMm}mm | Print 100%`,
        {
          x: padMm * MM_TO_PT,
          y: (pageHmm - 5.5) * MM_TO_PT,
          size: 7.5,
          font: fontBold,
          color: darkText,
        }
      );

      // Draw all parts whose bounding box intersects this A4 tile (including 5 mm bleed)
      for (const p of tileParts) {
        const strokeCol = p.material === 'plywood_3mm' ? plyColor : cutColor;
        for (let i = 0; i < p.outline.length; i++) {
          const a = p.outline[i];
          const b = p.outline[(i + 1) % p.outline.length];
          const seg = clipSegment(a[0], a[1], b[0], b[1], xMin, xMax, yMin, yMax);
          if (!seg) continue;
          page.drawLine({
            start: { x: toPdfX(seg[0]), y: toPdfY(seg[1]) },
            end: { x: toPdfX(seg[2]), y: toPdfY(seg[3]) },
            color: strokeCol,
            thickness: 1.0,
          });
        }

        // Engraved part code
        for (const line of p.engrave ?? []) {
          for (let i = 1; i < line.length; i++) {
            const seg = clipSegment(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1], xMin, xMax, yMin, yMax);
            if (!seg) continue;
            page.drawLine({
              start: { x: toPdfX(seg[0]), y: toPdfY(seg[1]) },
              end: { x: toPdfX(seg[2]), y: toPdfY(seg[3]) },
              color: holeColor,
              thickness: 0.6,
            });
          }
        }

        // Holes (Spars, EDF duct, Strap slots)
        for (const h of p.holes) {
          if (h.shape === 'poly' && h.points) {
            for (let i = 0; i < h.points.length; i++) {
              const a = h.points[i];
              const b = h.points[(i + 1) % h.points.length];
              const seg = clipSegment(a[0], a[1], b[0], b[1], xMin, xMax, yMin, yMax);
              if (!seg) continue;
              page.drawLine({
                start: { x: toPdfX(seg[0]), y: toPdfY(seg[1]) },
                end: { x: toPdfX(seg[2]), y: toPdfY(seg[3]) },
                color: strokeCol,
                thickness: 0.9,
              });
            }
            continue;
          }
          if (h.cx < xMin || h.cx > xMax || h.cy < yMin || h.cy > yMax) continue;
          if (h.shape === 'round') {
            page.drawCircle({
              x: toPdfX(h.cx),
              y: toPdfY(h.cy),
              size: (h.w / 2) * MM_TO_PT,
              borderColor: holeColor,
              borderWidth: 0.9,
            });
          } else {
            page.drawRectangle({
              x: toPdfX(h.cx - h.w / 2),
              y: toPdfY(h.cy + h.h / 2),
              width: h.w * MM_TO_PT,
              height: h.h * MM_TO_PT,
              borderColor: holeColor,
              borderWidth: 0.9,
            });
          }
        }

        // Label inside tile
        const lblX = p.x + 2;
        const lblY = p.y + p.h + 4;
        if (lblX >= ox && lblX <= ox + tileWmm - 20 && lblY >= oy && lblY <= oy + tileHmm) {
          page.drawText(`${p.label} [${p.sublabel}]`, {
            x: toPdfX(lblX),
            y: toPdfY(lblY),
            size: 7.5,
            font,
            color: darkText,
          });
        }
      }

      // Draw 100mm Calibration Bar on Page R1-C1 bottom
      if (r === 0 && c === 0) {
        const bx = padMm + 6;
        const by = padMm + 5;
        page.drawRectangle({
          x: bx * MM_TO_PT,
          y: by * MM_TO_PT,
          width: 100 * MM_TO_PT,
          height: 4 * MM_TO_PT,
          borderColor: darkText,
          borderWidth: 0.8,
        });
        for (let k = 0; k < 10; k += 2) {
          page.drawRectangle({
            x: (bx + k * 10) * MM_TO_PT,
            y: by * MM_TO_PT,
            width: 10 * MM_TO_PT,
            height: 4 * MM_TO_PT,
            color: darkText,
          });
        }
        page.drawText('100 mm SCALE CHECK (1:1)', {
          x: (bx + 104) * MM_TO_PT,
          y: (by + 0.8) * MM_TO_PT,
          size: 7.5,
          font: fontBold,
          color: darkText,
        });
      }
    }
  }

  return pdfDoc.save();
}
