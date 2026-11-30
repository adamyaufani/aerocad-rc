import React, { useMemo, useState } from 'react';
import { Download, FileText, Grid3x3, Map, Scissors, ZoomIn, ZoomOut } from 'lucide-react';
import { usePlaneStore } from '../../store/usePlaneStore';
import { generateTemplateSVG } from '../../core/exporters/svgExporter';
import { generateTopViewPlanSVG } from '../../core/exporters/planSvgExporter';
import type { WeightBalanceResult } from '../../core/aero/weightAndBalance';

interface Template2DViewProps {
  wb: WeightBalanceResult;
  onExportSVG: () => void;
  onExportPDF: () => void;
  onExportPlanPDF: () => void;
  onExportDXF: () => void;
}

export const Template2DView: React.FC<Template2DViewProps> = ({
  wb,
  onExportSVG,
  onExportPDF,
  onExportPlanPDF,
  onExportDXF,
}) => {
  const cfg = usePlaneStore((s) => s.config);
  const [subMode, setSubMode] = useState<'parts' | 'plan'>('parts');
  const [zoom, setZoom] = useState(1.0);
  const [showA4Grid, setShowA4Grid] = useState(true);

  const partsSheet = useMemo(() => generateTemplateSVG(cfg, showA4Grid), [cfg, showA4Grid]);
  const planSheet = useMemo(() => generateTopViewPlanSVG(cfg, wb), [cfg, wb]);

  const a4Cols = Math.ceil(partsSheet.layout.sheetW / 190);
  const a4Rows = Math.ceil(partsSheet.layout.sheetH / 277);
  const totalPages = a4Cols * a4Rows;

  const activeSvg = subMode === 'parts' ? partsSheet.svg : planSheet.svg;
  const displayW =
    subMode === 'parts'
      ? Math.round(partsSheet.layout.sheetW * 2.0 * zoom)
      : Math.round(Math.min(920, planSheet.widthMm * 0.72) * zoom);
  const displayH =
    subMode === 'parts'
      ? Math.round(partsSheet.layout.sheetH * 2.0 * zoom)
      : Math.round(displayW * (planSheet.heightMm / Math.max(planSheet.widthMm, 1)));

  return (
    <div className="template-workspace">
      <div className="template-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented">
            <button
              className={`seg-btn ${subMode === 'parts' ? 'active' : ''}`}
              onClick={() => setSubMode('parts')}
            >
              <Scissors size={12} /> Parts Sheet 1:1
            </button>
            <button
              className={`seg-btn ${subMode === 'plan' ? 'active' : ''}`}
              onClick={() => setSubMode('plan')}
            >
              <Map size={12} /> Top-View Plan
            </button>
          </div>

          {subMode === 'parts' ? (
            <>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {partsSheet.layout.sheetW} × {partsSheet.layout.sheetH} mm ({totalPages} hal A4)
              </span>
              <label className="hud-check" style={{ padding: 0 }}>
                <input
                  type="checkbox"
                  checked={showA4Grid}
                  onChange={(e) => setShowA4Grid(e.target.checked)}
                />
                <Grid3x3 size={13} /> Grid A4
              </label>
            </>
          ) : (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              WS {cfg.wingspan}mm • CG {wb.actualCgPercentMac.toFixed(1)}% MAC ({Math.round(wb.actualCgX)}mm)
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="btn btn-sm btn-icon-only"
            onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))}
            title="Zoom Out"
          >
            <ZoomOut size={13} />
          </button>
          <span className="mono" style={{ width: 42, textAlign: 'center', fontSize: 12 }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="btn btn-sm btn-icon-only"
            onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)))}
            title="Zoom In"
          >
            <ZoomIn size={13} />
          </button>

          <button className="btn btn-sm" onClick={onExportPlanPDF}>
            <Map size={13} /> Plan PDF
          </button>
          <button className="btn btn-sm" onClick={onExportSVG}>
            <Download size={13} /> SVG 1:1
          </button>
          <button className="btn btn-sm" onClick={onExportDXF}>
            <Download size={13} /> DXF Fusion
          </button>
          <button className="btn btn-sm btn-primary" onClick={onExportPDF}>
            <FileText size={13} /> Parts A4 PDF ({totalPages} hal)
          </button>
        </div>
      </div>

      <div className="template-scroll">
        <div
          className="svg-sheet-card"
          style={{ width: displayW, height: displayH }}
          dangerouslySetInnerHTML={{
            __html: activeSvg.replace('<svg ', '<svg style="width:100%;height:100%;display:block;" '),
          }}
        />
      </div>
    </div>
  );
};
