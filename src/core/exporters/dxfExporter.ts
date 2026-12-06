import type { PlaneConfig } from '../types';
import { applyLayout2DOverrides, build2DCuttingLayout } from './layout2d';

/**
 * Generates an AutoCAD R12 ASCII DXF file in exact millimeters ($INSUNITS = 4)
 * with separate layers per material (POLYFOAM_5MM_CUT, PLYWOOD_3MM_CUT, BALSA_3MM_CUT,
 * SPAR_HOLES, EDF_DUCT, STRAP_SLOTS). Opens directly in Fusion 360 (Insert -> Insert DXF) and LightBurn.
 */
export function generateFusionDXF(cfg: PlaneConfig): string {
  const layout = applyLayout2DOverrides(build2DCuttingLayout(cfg), cfg);
  const { parts, sheetH } = layout;

  const out: string[] = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS', '70', '4', // Millimeters
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
  ];

  const addLine = (x1: number, y1: number, x2: number, y2: number, layer: string) => {
    out.push(
      '0', 'LINE',
      '8', layer,
      '10', x1.toFixed(4), '20', (sheetH - y1).toFixed(4), '30', '0.0',
      '11', x2.toFixed(4), '21', (sheetH - y2).toFixed(4), '31', '0.0'
    );
  };

  const addCircle = (cx: number, cy: number, r: number, layer: string) => {
    out.push(
      '0', 'CIRCLE',
      '8', layer,
      '10', cx.toFixed(4), '20', (sheetH - cy).toFixed(4), '30', '0.0',
      '40', r.toFixed(4)
    );
  };

  const addRect = (cx: number, cy: number, w: number, h: number, layer: string) => {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const y0 = cy - h / 2;
    const y1 = cy + h / 2;
    addLine(x0, y0, x1, y0, layer);
    addLine(x1, y0, x1, y1, layer);
    addLine(x1, y1, x0, y1, layer);
    addLine(x0, y1, x0, y0, layer);
  };

  for (const p of parts) {
    for (let i = 0; i < p.outline.length; i++) {
      const a = p.outline[i];
      const b = p.outline[(i + 1) % p.outline.length];
      addLine(a[0], a[1], b[0], b[1], p.dxfLayer);
    }
    for (const line of p.engrave ?? []) {
      for (let i = 1; i < line.length; i++) addLine(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1], 'ENGRAVE');
    }
    for (const h of p.holes) {
      if (h.shape === 'poly' && h.points) {
        for (let i = 0; i < h.points.length; i++) {
          const a = h.points[i];
          const b = h.points[(i + 1) % h.points.length];
          addLine(a[0], a[1], b[0], b[1], h.layer);
        }
        continue;
      }
      if (h.shape === 'round') {
        addCircle(h.cx, h.cy, h.w / 2, h.layer);
      } else {
        addRect(h.cx, h.cy, h.w, h.h, h.layer);
      }
    }
  }

  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n');
}
