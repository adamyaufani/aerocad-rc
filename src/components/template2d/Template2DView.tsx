import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, Eye, EyeOff, FileText, Grid3x3, Map, RotateCcw, RotateCw, Save, Scissors, ZoomIn, ZoomOut } from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import {
  applyLayout2DOverrides,
  build2DCuttingLayout,
  buildPackedA4Layout,
  countActiveA4Pages,
  type Part2D,
} from '../../core/exporters/layout2d';
import { generateTopViewPlanSVG } from '../../core/exporters/planSvgExporter';
import type { WeightBalanceResult } from '../../core/aero/weightAndBalance';

interface Template2DViewProps {
  wb: WeightBalanceResult;
  onExportSVG: () => void;
  onExportPDF: () => void;
  onExportPlanPDF: () => void;
  onExportManualPDF: () => void;
  onExportDXF: () => void;
}

const TILE_W = 186;
const TILE_H = 273;

export const Template2DView: React.FC<Template2DViewProps> = ({
  wb,
  onExportSVG,
  onExportPDF,
  onExportPlanPDF,
  onExportManualPDF,
  onExportDXF,
}) => {
  const cfg = usePlaneStore((s) => s.config);
  const updateConfig = usePlaneStore((s) => s.updateConfig);
  const isDirty = usePlaneStore(selectIsDirty);
  const activeDesignId = usePlaneStore((s) => s.activeDesignId);
  const saveDesign = usePlaneStore((s) => s.saveDesign);
  const saveDesignAs = usePlaneStore((s) => s.saveDesignAs);
  const [subMode, setSubMode] = useState<'parts' | 'plan'>('parts');
  const [packMode, setPackMode] = useState(true);
  const [zoom, setZoom] = useState(1.0);
  const [showA4Grid, setShowA4Grid] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    dxMm: number;
    dyMm: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeLayout = useMemo(() => {
    const base = packMode ? buildPackedA4Layout(cfg, TILE_W, TILE_H) : applyLayout2DOverrides(build2DCuttingLayout(cfg), cfg, TILE_W, TILE_H);
    return base;
  }, [cfg, packMode]);

  const planSheet = useMemo(() => generateTopViewPlanSVG(cfg, wb), [cfg, wb]);
  const planSrc = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(planSheet.svg)}`, [planSheet.svg]);

  const a4Cols = Math.max(1, Math.ceil(activeLayout.sheetW / TILE_W));
  const a4Rows = Math.max(1, Math.ceil(activeLayout.sheetH / TILE_H));
  const totalPages = countActiveA4Pages(activeLayout, TILE_W, TILE_H, 5);

  const hiddenCount = useMemo(
    () => Object.values(cfg.layout2dOverrides ?? {}).filter((o) => o.hidden).length,
    [cfg.layout2dOverrides],
  );
  const hasOverrides = Object.keys(cfg.layout2dOverrides ?? {}).length > 0;

  const selectedPart = useMemo(
    () => activeLayout.parts.find((p) => p.id === selectedId) ?? null,
    [activeLayout.parts, selectedId],
  );

  const setPartOverride = (part: Part2D, patch: Partial<{ x: number; y: number; rotDeg: number; hidden: boolean }>) => {
    const prev = cfg.layout2dOverrides ?? {};
    const cur = prev[part.id] ?? { x: part.x, y: part.y, rotDeg: 0 };
    updateConfig({
      layout2dOverrides: {
        ...prev,
        [part.id]: { ...cur, ...patch },
      },
    });
  };

  const rotateSelected = (deltaDeg: number) => {
    if (!selectedPart) return;
    const cur = cfg.layout2dOverrides?.[selectedPart.id]?.rotDeg ?? 0;
    setPartOverride(selectedPart, { rotDeg: ((cur + deltaDeg) % 360 + 360) % 360 });
  };

  const hideSelected = () => {
    if (!selectedPart) return;
    setPartOverride(selectedPart, { hidden: true });
    setSelectedId(null);
  };

  const showAllHidden = () => {
    if (!cfg.layout2dOverrides) return;
    const next: NonNullable<typeof cfg.layout2dOverrides> = {};
    for (const [k, v] of Object.entries(cfg.layout2dOverrides)) {
      if (!v.hidden) next[k] = v;
      else if (v.x !== undefined || v.rotDeg) next[k] = { ...v, hidden: false };
    }
    updateConfig({ layout2dOverrides: Object.keys(next).length ? next : undefined });
  };

  const resetLayout = () => {
    setSelectedId(null);
    updateConfig({ layout2dOverrides: undefined });
  };

  useEffect(() => {
    if (subMode !== 'parts' || !selectedPart) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        const cur = cfg.layout2dOverrides?.[selectedPart.id]?.rotDeg ?? 0;
        setPartOverride(selectedPart, { rotDeg: (cur + 90) % 360 });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setPartOverride(selectedPart, { hidden: true });
        setSelectedId(null);
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        setPartOverride(selectedPart, {
          x: Math.max(0, +(selectedPart.x + dx).toFixed(1)),
          y: Math.max(0, +(selectedPart.y + dy).toFixed(1)),
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const displayW =
    subMode === 'parts'
      ? Math.round(activeLayout.sheetW * 2.0 * zoom)
      : Math.round(Math.min(920, planSheet.widthMm * 0.72) * zoom);
  const displayH =
    subMode === 'parts'
      ? Math.round(activeLayout.sheetH * 2.0 * zoom)
      : Math.round(displayW * (planSheet.heightMm / Math.max(planSheet.widthMm, 1)));

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const mmPerPx = activeLayout.sheetW / Math.max(rect.width, 1);
    const dxMm = Math.round((e.clientX - drag.startX) * mmPerPx * 2) / 2;
    const dyMm = Math.round((e.clientY - drag.startY) * mmPerPx * 2) / 2;
    setDrag((prev) => (prev ? { ...prev, dxMm, dyMm } : null));
  };

  const onPointerUp = () => {
    if (!drag) return;
    const part = activeLayout.parts.find((p) => p.id === drag.id);
    if (part && (Math.abs(drag.dxMm) > 0.2 || Math.abs(drag.dyMm) > 0.2)) {
      setPartOverride(part, {
        x: Math.max(0, +(drag.origX + drag.dxMm).toFixed(1)),
        y: Math.max(0, +(drag.origY + drag.dyMm).toFixed(1)),
      });
    }
    setDrag(null);
  };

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
                {activeLayout.sheetW} × {activeLayout.sheetH} mm ({totalPages} hal A4)
              </span>
              <label className="hud-check" style={{ padding: 0 }} title="Susun otomatis hemat kertas A4 (186×273 mm)">
                <input
                  type="checkbox"
                  checked={packMode}
                  onChange={(e) => setPackMode(e.target.checked)}
                />
                A4 Pack
              </label>
              <label className="hud-check" style={{ padding: 0 }}>
                <input
                  type="checkbox"
                  checked={showA4Grid}
                  onChange={(e) => setShowA4Grid(e.target.checked)}
                />
                <Grid3x3 size={13} /> Grid A4
              </label>
              {selectedPart && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, background: 'rgba(228,126,37,0.14)', padding: '2px 7px', borderRadius: 5 }}>
                  <span className="mono" style={{ fontSize: 11, color: '#f59e0b', fontWeight: 600 }}>
                    {selectedPart.label} ({Math.round(selectedPart.w)}×{Math.round(selectedPart.h)}mm)
                  </span>
                  <button className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => rotateSelected(90)} title="Putar 90° (R)">
                    <RotateCw size={11} /> 90°
                  </button>
                  <button className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => rotateSelected(15)} title="Putar 15°">
                    15°
                  </button>
                  <button className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={hideSelected} title="Sembunyikan part (Del)">
                    <EyeOff size={11} />
                  </button>
                </div>
              )}
              {hiddenCount > 0 && (
                <button className="btn btn-sm" onClick={showAllHidden} title="Tampilkan semua part tersembunyi">
                  <Eye size={12} /> +{hiddenCount}
                </button>
              )}
              {hasOverrides && (
                <button className="btn btn-sm" onClick={resetLayout} title="Kembalikan posisi & rotasi otomatis">
                  <RotateCcw size={12} /> Reset
                </button>
              )}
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

          <button
            className="btn btn-sm"
            disabled={!!activeDesignId && !isDirty}
            onClick={() => {
              if (!saveDesign()) saveDesignAs(cfg.name);
            }}
            title="Simpan perubahan (Cmd/Ctrl+S)"
          >
            <Save size={13} /> {isDirty || !activeDesignId ? 'Simpan*' : 'Tersimpan'}
          </button>
          <button className="btn btn-sm" onClick={onExportManualPDF} title="Buku Panduan Rakit PDF (4 halaman: blueprint, BOM, rakit body & sayap)">
            <BookOpen size={13} /> Panduan PDF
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
        {subMode === 'parts' ? (
          <div className="svg-sheet-card" style={{ width: displayW, height: displayH, userSelect: 'none' }}>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${activeLayout.sheetW} ${activeLayout.sheetH}`}
              style={{ width: '100%', height: '100%', display: 'block', background: '#ffffff' }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              onClick={(e) => {
                if (e.target === svgRef.current) setSelectedId(null);
              }}
            >
              {/* A4 Tile Grid & Registration Circles */}
              {showA4Grid &&
                Array.from({ length: a4Rows }, (_, r) =>
                  Array.from({ length: a4Cols }, (_, c) => {
                    const ox = c * TILE_W;
                    const oy = r * TILE_H;
                    const corners: [number, number][] = [
                      [ox, oy],
                      [ox + TILE_W, oy],
                      [ox, oy + TILE_H],
                      [ox + TILE_W, oy + TILE_H],
                    ];
                    return (
                      <g key={`tile_${r}_${c}`} pointerEvents="none">
                        <rect
                          x={ox}
                          y={oy}
                          width={TILE_W}
                          height={TILE_H}
                          fill="none"
                          stroke="#94a3b8"
                          strokeWidth={0.5}
                          strokeDasharray="3 2.5"
                        />
                        {corners.map(([cx, cy], idx) => (
                          <g key={idx}>
                            <circle cx={cx} cy={cy} r={3.5} fill="none" stroke="#475569" strokeWidth={0.45} />
                            <circle cx={cx} cy={cy} r={1.5} fill="none" stroke="#475569" strokeWidth={0.4} />
                          </g>
                        ))}
                        <text x={ox + 4} y={oy + 7} fontSize={5.5} fill="#64748b" fontFamily="monospace">
                          R{r + 1}-C{c + 1}
                        </text>
                      </g>
                    );
                  }),
                )}

              {/* Interactive Draggable/Rotatable Parts */}
              {activeLayout.parts.map((p) => {
                const isSel = p.id === selectedId;
                const isDragging = drag?.id === p.id;
                const tx = isDragging ? drag.dxMm : 0;
                const ty = isDragging ? drag.dyMm : 0;
                const stroke = isSel ? '#e47e25' : p.material === 'plywood_3mm' ? '#8b4513' : '#c81e1e';
                const fill = isSel ? 'rgba(228,126,37,0.12)' : p.material === 'plywood_3mm' ? 'rgba(245,158,11,0.14)' : 'rgba(226,232,240,0.28)';
                const pts = p.outline.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
                return (
                  <g
                    key={p.id}
                    transform={`translate(${tx}, ${ty})`}
                    style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedId(p.id);
                      setDrag({
                        id: p.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: p.x,
                        origY: p.y,
                        dxMm: 0,
                        dyMm: 0,
                      });
                    }}
                  >
                    <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={isSel ? 1.1 : 0.7} />
                    {p.holes.map((h, hi) => {
                      if (h.shape === 'poly' && h.points) {
                        const hp = h.points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
                        return <polygon key={hi} points={hp} fill="#ffffff" stroke={stroke} strokeWidth={0.65} />;
                      }
                      if (h.shape === 'round') {
                        return <circle key={hi} cx={h.cx} cy={h.cy} r={h.w / 2} fill="#ffffff" stroke="#1d4ed8" strokeWidth={0.6} />;
                      }
                      return (
                        <rect
                          key={hi}
                          x={h.cx - h.w / 2}
                          y={h.cy - h.h / 2}
                          width={h.w}
                          height={h.h}
                          fill="#ffffff"
                          stroke="#1d4ed8"
                          strokeWidth={0.6}
                        />
                      );
                    })}
                    {p.engrave?.map((line, li) => (
                      <polyline
                        key={li}
                        points={line.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}
                        fill="none"
                        stroke="#7c3aed"
                        strokeWidth={0.55}
                        pointerEvents="none"
                      />
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <div className="svg-sheet-card" style={{ width: displayW, height: displayH }}>
            {/* An <img> never runs script inside the SVG, whatever text the design carries */}
            <img src={planSrc} alt="Top-View Plan" draggable={false} style={{ width: '100%', height: '100%', display: 'block' }} />
          </div>
        )}
      </div>
    </div>
  );
};
