import type { PlaneConfig } from '../types';
import { build2DCuttingLayout } from './layout2d';

const MM_TO_PT = 72 / 25.4;

/**
 * Generates a real 1:1 scale Multi-Page A4 Tiled PDF ready for home printing.
 * Each A4 page (210 x 297 mm) uses a 190 x 277 mm printable tile with 10mm margins,
 * alignment crosshairs, page grid labels (R1-C1, R1-C2...), and a 100mm calibration bar.
 */
export async function generateTiledA4PDF(cfg: PlaneConfig): Promise<Uint8Array> {
  const layout = build2DCuttingLayout(cfg);
  const { parts, sheetW, sheetH } = layout;

  const pageWmm = 210;
  const pageHmm = 297;
  const padMm = 10;
  const tileWmm = pageWmm - padMm * 2; // 190 mm
  const tileHmm = pageHmm - padMm * 2; // 277 mm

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
      const page = pdfDoc.addPage([pageWmm * MM_TO_PT, pageHmm * MM_TO_PT]);
      const ox = c * tileWmm;
      const oy = r * tileHmm;

      // Convert layout mm (top-down) -> PDF pt (bottom-up) relative to current tile
      const toPdfX = (mmX: number) => (padMm + (mmX - ox)) * MM_TO_PT;
      const toPdfY = (mmY: number) => (pageHmm - padMm - (mmY - oy)) * MM_TO_PT;

      // Printable tile boundary & corner alignment marks
      page.drawRectangle({
        x: padMm * MM_TO_PT,
        y: padMm * MM_TO_PT,
        width: tileWmm * MM_TO_PT,
        height: tileHmm * MM_TO_PT,
        borderColor: guideColor,
        borderWidth: 0.6,
        borderDashArray: [4, 3],
      });

      // Corner crosshairs for taping A4 pages together accurately
      const corners = [
        [padMm, padMm],
        [pageWmm - padMm, padMm],
        [padMm, pageHmm - padMm],
        [pageWmm - padMm, pageHmm - padMm],
      ];
      for (const [cx, cy] of corners) {
        page.drawLine({
          start: { x: (cx - 4) * MM_TO_PT, y: cy * MM_TO_PT },
          end: { x: (cx + 4) * MM_TO_PT, y: cy * MM_TO_PT },
          color: darkText,
          thickness: 0.5,
        });
        page.drawLine({
          start: { x: cx * MM_TO_PT, y: (cy - 4) * MM_TO_PT },
          end: { x: cx * MM_TO_PT, y: (cy + 4) * MM_TO_PT },
          color: darkText,
          thickness: 0.5,
        });
      }

      // Page Tile Header in top margin
      page.drawText(
        `AeroCAD 1:1 Tiled Print — ${cfg.name} | Page R${r + 1}-C${c + 1} (of ${rows}x${cols}) | Print at 100% Actual Size`,
        {
          x: padMm * MM_TO_PT,
          y: (pageHmm - 7.2) * MM_TO_PT,
          size: 7.5,
          font: fontBold,
          color: darkText,
        }
      );

      // Draw all parts whose bounding box intersects this A4 tile
      for (const p of parts) {
        if (p.x + p.w < ox - 5 || p.x > ox + tileWmm + 5 || p.y + p.h < oy - 5 || p.y > oy + tileHmm + 5) {
          continue;
        }
        const strokeCol = p.material === 'plywood_3mm' ? plyColor : cutColor;
        for (let i = 0; i < p.outline.length; i++) {
          const a = p.outline[i];
          const b = p.outline[(i + 1) % p.outline.length];
          // Only draw segments inside/near tile
          if (
            (a[0] < ox - 10 && b[0] < ox - 10) ||
            (a[0] > ox + tileWmm + 10 && b[0] > ox + tileWmm + 10) ||
            (a[1] < oy - 10 && b[1] < oy - 10) ||
            (a[1] > oy + tileHmm + 10 && b[1] > oy + tileHmm + 10)
          ) {
            continue;
          }
          page.drawLine({
            start: { x: toPdfX(a[0]), y: toPdfY(a[1]) },
            end: { x: toPdfX(b[0]), y: toPdfY(b[1]) },
            color: strokeCol,
            thickness: 1.0,
          });
        }

        // Engraved part code
        for (const line of p.engrave ?? []) {
          for (let i = 1; i < line.length; i++) {
            page.drawLine({
              start: { x: toPdfX(line[i - 1][0]), y: toPdfY(line[i - 1][1]) },
              end: { x: toPdfX(line[i][0]), y: toPdfY(line[i][1]) },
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
              page.drawLine({
                start: { x: toPdfX(a[0]), y: toPdfY(a[1]) },
                end: { x: toPdfX(b[0]), y: toPdfY(b[1]) },
                color: strokeCol,
                thickness: 0.9,
              });
            }
            continue;
          }
          if (h.cx < ox - 15 || h.cx > ox + tileWmm + 15 || h.cy < oy - 15 || h.cy > oy + tileHmm + 15) continue;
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
        const lblX = p.id.startsWith('rib_') ? p.x + p.w * 0.42 : p.x + 2;
        const lblY = p.id.startsWith('rib_') ? p.cy : p.y + p.h + 4;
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
