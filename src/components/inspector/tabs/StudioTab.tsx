import React, { useMemo, useState } from 'react';
import { Copy, Crosshair, Download, Eye, EyeOff, RotateCcw, Search, Sliders } from 'lucide-react';
import type { AeroSimResult } from '../../../core/aero/aerodynamics';
import type { WeightBalanceResult } from '../../../core/aero/weightAndBalance';
import {
  getAutoMotorBoxMm,
  getTailTaperSide,
  isCessnaKit,
  setCessnaNoseLength,
  setWingNoseReach,
} from '../../../core/geometry/fuselageShape';
import { getEffectiveVStabTip, getFinSweepDeg, getTailType, getVTailAngleDeg } from '../../../core/geometry/tailPlanform';
import { computeModel } from '../../../core/model';
import {
  CATEGORY_LABELS,
  COMPONENT_TAXONOMY,
  type ComponentCategory,
  type ComponentTaxonomyEntry,
} from '../../../core/studio/taxonomy';
import { formatPresetTsSnippet, formatSpecSheetMarkdown } from '../../../core/studio/releaseExport';
import { isTaillessWing } from '../../../store/presets';
import { usePlaneStore } from '../../../store/usePlaneStore';
import { SliderControl } from '../controls';
import { PlanCodesPanel } from '../PlanCodesPanel';

const CATEGORIES: ComponentCategory[] = ['fuselage', 'wing', 'empennage', 'propulsion', 'gear', 'linkage', 'avionics'];

export const StudioTab: React.FC<{
  wb: WeightBalanceResult;
  aero: AeroSimResult;
  onNotify?: (msg: string) => void;
}> = ({ wb, aero, onNotify }) => {
  const {
    config: cfg,
    updateConfig,
    updateControlSurface,
    selectedPartId,
    setSelectedPartId,
    hiddenPartIds,
    setPartsHidden,
    showAllParts,
    resetToBase,
  } = usePlaneStore();

  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<ComponentCategory | 'all'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const model = useMemo(() => computeModel(cfg), [cfg]);
  const hiddenSet = useMemo(() => new Set(hiddenPartIds), [hiddenPartIds]);

  const matchingPartIds = (entry: ComponentTaxonomyEntry): string[] => {
    const ids: string[] = [];
    for (const m of entry.partMatchers) {
      if (m.startsWith('skin:') || m === 'battery') {
        ids.push(m);
      } else if (m.startsWith('stick:')) {
        const sk = m.slice(6);
        for (const st of model.sticks) if (st.id.startsWith(sk)) ids.push(`stick:${st.id}`);
      } else if (m === 'spar:') {
        for (const sp of cfg.spars) if (sp.enabled) ids.push(`spar:${sp.id}`);
      } else {
        for (const p of model.parts) if (p.id.startsWith(m)) ids.push(p.id);
      }
    }
    return Array.from(new Set(ids));
  };

  const q = query.trim().toLowerCase();
  const filteredEntries = useMemo(
    () =>
      COMPONENT_TAXONOMY.filter((e) => {
        if (catFilter !== 'all' && e.category !== catFilter) return false;
        if (!q) return true;
        return (
          e.name.toLowerCase().includes(q) ||
          e.id.toLowerCase().includes(q) ||
          e.labelId.toLowerCase().includes(q) ||
          e.params.some((p) => p.toLowerCase().includes(q))
        );
      }),
    [catFilter, q]
  );

  const copyText = async (key: string, text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.(msg);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      onNotify?.('Gagal menyalin ke clipboard.');
    }
  };

  const handleDownloadConfig = () => {
    const slug = cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'rc-plane';
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.studio.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.(`Exported ${slug}.studio.json`);
  };

  const td = cfg.turtleDeck;
  const tailless = isTaillessWing(cfg.planeType);

  return (
    <>
      {/* LIVE TELEMETRY SUMMARY */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">
            <Sliders size={12} style={{ display: 'inline', marginRight: 5 }} />
            Designer Studio Mode
          </span>
          {hiddenPartIds.length > 0 && (
            <button className="btn btn-sm" onClick={showAllParts} title="Tampilkan semua komponen 3D">
              Show All ({hiddenPartIds.length})
            </button>
          )}
        </div>
        <div className="metric-grid" style={{ marginBottom: 8 }}>
          <div className="metric-cell">
            <span className="metric-k">AUW</span>
            <span className="metric-v">{Math.round(wb.totalMassG)} g</span>
          </div>
          <div className="metric-cell">
            <span className="metric-k">CG (% MAC)</span>
            <span className="metric-v" style={{ color: wb.cgStatus === 'SAFE' ? 'var(--safe)' : 'var(--warn)' }}>
              {wb.actualCgPercentMac.toFixed(1)}% ({wb.cgStatus})
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-k">Wing Loading</span>
            <span className="metric-v">{wb.wingLoadingGDm2.toFixed(1)} g/dm²</span>
          </div>
          <div className="metric-cell">
            <span className="metric-k">Vstall / L:D</span>
            <span className="metric-v">{aero.stallSpeedKmh.toFixed(0)} km/h · {aero.glideRatioLD.toFixed(1)}</span>
          </div>
        </div>

        {/* TAXONOMY OUTLINER */}
        <div style={{ position: 'relative', marginBottom: 8 }}>
          <Search size={12} style={{ position: 'absolute', left: 9, top: 9, opacity: 0.55 }} />
          <input
            type="text"
            className="text-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari komponen (aileron, firewall, steering...)"
            style={{ paddingLeft: 26, width: '100%' }}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
          <button
            className={`pill-btn ${catFilter === 'all' ? 'active' : ''}`}
            style={{ flex: '0 0 auto', padding: '3px 7px', fontSize: 10 }}
            onClick={() => setCatFilter('all')}
          >
            All
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c}
              className={`pill-btn ${catFilter === c ? 'active' : ''}`}
              style={{ flex: '0 0 auto', padding: '3px 7px', fontSize: 10 }}
              onClick={() => setCatFilter(c)}
            >
              {CATEGORY_LABELS[c].split(' ')[0]}
            </button>
          ))}
        </div>

        <div style={{ maxHeight: 205, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5, paddingRight: 2 }}>
          {filteredEntries.map((entry) => {
            const matched = matchingPartIds(entry);
            const allHidden = matched.length > 0 && matched.every((id) => hiddenSet.has(id));
            const isSelected = selectedPartId ? matched.includes(selectedPartId) : false;
            return (
              <div
                key={entry.id}
                style={{
                  border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  borderRadius: 'var(--radius-sm)',
                  padding: '6px 8px',
                  background: 'var(--bg-input)',
                  fontSize: 11,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{entry.name}</div>
                    <div className="mono" style={{ fontSize: 9.5, color: 'var(--accent)', opacity: 0.9 }}>
                      {entry.id} · {entry.labelId}
                    </div>
                  </div>
                  {matched.length > 0 && (
                    <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                      <button
                        className="btn btn-sm btn-icon-only"
                        title={`Pilih di 3D (${matched[0]})`}
                        onClick={() => setSelectedPartId(isSelected ? null : matched[0])}
                      >
                        <Crosshair size={11} />
                      </button>
                      <button
                        className="btn btn-sm btn-icon-only"
                        title={allHidden ? 'Tampilkan komponen' : 'Sembunyikan komponen'}
                        onClick={() => setPartsHidden(matched, !allHidden)}
                      >
                        {allHidden ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>{entry.description}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* MICRO-GEOMETRY: FUSELAGE & CANOPY */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Micro-Geometry: Fuselage &amp; Nose</span>
        </div>
        <div className="select-row">
          <label>Nose Tip Style</label>
          <div className="pill-group" style={{ width: 170 }}>
            {(['rounded', 'square'] as const).map((t) => (
              <button
                key={t}
                className={`pill-btn ${(cfg.noseTipStyle ?? 'rounded') === t ? 'active' : ''}`}
                onClick={() => updateConfig({ noseTipStyle: t })}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <SliderControl
          label="Nose-to-Wing (Hidung Fisik)"
          value={isCessnaKit(cfg) ? cfg.noseLength : cfg.wingOffsetX}
          min={60}
          max={500}
          step={5}
          unit=" mm"
          onChange={(v) =>
            updateConfig(isCessnaKit(cfg) ? setCessnaNoseLength(cfg, v) : setWingNoseReach(cfg, v))
          }
        />
        <SliderControl label="Nose Curve Zone" value={cfg.noseLength} min={40} max={360} step={5} unit=" mm" onChange={(v) => updateConfig({ noseLength: v })} />
        <SliderControl
          label="Nose Taper (Plan/Top)"
          value={Number((cfg.noseTaperPlan ?? cfg.noseCowlScale ?? 0.48).toFixed(2))}
          min={0.2}
          max={1}
          step={0.02}
          onChange={(v) => updateConfig({ noseTaperPlan: v })}
        />
        <SliderControl
          label="Nose Top Taper (Side)"
          value={Number((cfg.noseTopTaper ?? cfg.noseCowlScale ?? 0.48).toFixed(2))}
          min={-0.8}
          max={1}
          step={0.02}
          onChange={(v) => updateConfig({ noseTopTaper: v })}
        />
        <SliderControl
          label="Nose Bottom Taper (Side)"
          value={Number((cfg.noseBotTaper ?? cfg.noseCowlScale ?? 0.48).toFixed(2))}
          min={-0.8}
          max={1}
          step={0.02}
          onChange={(v) => updateConfig({ noseBotTaper: v })}
        />
        <SliderControl label="Nose Cowl Scale" value={Number((cfg.noseCowlScale ?? 0.48).toFixed(2))} min={0.35} max={0.95} step={0.02} onChange={(v) => updateConfig({ noseCowlScale: v })} />
        {isCessnaKit(cfg) && (
          <SliderControl
            label="Motor Box Length"
            value={cfg.motorBoxMm ?? getAutoMotorBoxMm(cfg)}
            min={0}
            max={60}
            step={2}
            unit=" mm"
            onChange={(v) => updateConfig({ motorBoxMm: v })}
          />
        )}
        <SliderControl label="Tail Taper (Plan)" value={Number(cfg.tailTaper.toFixed(2))} min={0.18} max={0.9} step={0.02} onChange={(v) => updateConfig({ tailTaper: v })} />
        <SliderControl label="Tail Taper (Side)" value={Number(getTailTaperSide(cfg).toFixed(2))} min={0.15} max={0.9} step={0.02} onChange={(v) => updateConfig({ tailTaperSide: v })} />
        <SliderControl label="Tail Upsweep" value={Number((cfg.tailUpsweep ?? 0.5).toFixed(2))} min={0} max={1} step={0.05} onChange={(v) => updateConfig({ tailUpsweep: v })} />
        <SliderControl label="Wing Offset X" value={cfg.wingOffsetX} min={40} max={550} step={5} unit=" mm" onChange={(v) => updateConfig({ wingOffsetX: v })} />
        {!['flying_wing', 'plank', 'delta'].includes(cfg.planeType) && !cfg.hasTwinBoom && (
          <>
            <SliderControl
              label="Canopy Height Scale"
              value={Number((cfg.canopyHeightScale ?? 1).toFixed(2))}
              min={0.5}
              max={1.6}
              step={0.05}
              onChange={(v) => updateConfig({ canopyHeightScale: v })}
            />
            <SliderControl
              label="Canopy Length Scale"
              value={Number((cfg.canopyLengthScale ?? 1).toFixed(2))}
              min={0.6}
              max={1.5}
              step={0.05}
              onChange={(v) => updateConfig({ canopyLengthScale: v })}
            />
          </>
        )}

        <div className="select-row" style={{ marginTop: 6 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={!!td?.enabled}
              onChange={(e) =>
                updateConfig({
                  turtleDeck: e.target.checked
                    ? { enabled: true, heightMm: td?.heightMm ?? 32, topWidthPct: td?.topWidthPct ?? 45, stringerMm: td?.stringerMm ?? 4 }
                    : td
                      ? { ...td, enabled: false }
                      : undefined,
                })
              }
              style={{ accentColor: '#e47e25' }}
            />
            Turtle Deck &amp; Stringers
          </label>
        </div>
        {td?.enabled && (
          <>
            <SliderControl label="Deck Height" value={td.heightMm} min={12} max={80} step={2} unit=" mm" onChange={(v) => updateConfig({ turtleDeck: { ...td, heightMm: v } })} />
            <SliderControl label="Deck Top Width" value={td.topWidthPct} min={20} max={80} step={2} unit="%" onChange={(v) => updateConfig({ turtleDeck: { ...td, topWidthPct: v } })} />
            <SliderControl label="Deck Stringer Size" value={td.stringerMm} min={3} max={8} step={0.5} unit=" mm" onChange={(v) => updateConfig({ turtleDeck: { ...td, stringerMm: v } })} />
          </>
        )}
      </div>

      {/* MICRO-GEOMETRY: WING, TIP & SURFACES */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Micro-Geometry: Wing, Tip &amp; Surfaces</span>
        </div>
        <div className="select-row">
          <label>Wingtip Style</label>
          <div className="pill-group" style={{ width: 170 }}>
            {(['rounded', 'square'] as const).map((t) => (
              <button
                key={t}
                className={`pill-btn ${(cfg.tipStyle ?? 'rounded') === t ? 'active' : ''}`}
                onClick={() => updateConfig({ tipStyle: t })}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="select-row">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={cfg.hasWinglets}
              onChange={(e) => updateConfig({ hasWinglets: e.target.checked })}
              style={{ accentColor: '#e47e25' }}
            />
            Winglets
          </label>
        </div>
        {cfg.hasWinglets && (
          <>
            <SliderControl label="Winglet Height" value={cfg.wingletHeight} min={40} max={180} step={5} unit=" mm" onChange={(v) => updateConfig({ wingletHeight: v })} />
            <SliderControl label="Winglet Sweep" value={cfg.wingletSweepDeg ?? 0} min={0} max={38} step={1} unit="°" onChange={(v) => updateConfig({ wingletSweepDeg: v })} />
          </>
        )}
        {cfg.controlSurface.enabled && (
          <>
            <SliderControl label="Aileron Span Start" value={cfg.controlSurface.spanStartPct} min={10} max={70} step={2} unit="%" onChange={(v) => updateControlSurface({ spanStartPct: Math.min(v, cfg.controlSurface.spanEndPct - 10) })} />
            <SliderControl label="Aileron Chord" value={cfg.controlSurface.chordPct} min={14} max={38} step={1} unit="% C" onChange={(v) => updateControlSurface({ chordPct: v })} />
          </>
        )}
      </div>

      {/* MICRO-GEOMETRY: EMPENNAGE */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Micro-Geometry: Empennage (Fin &amp; Tail)</span>
        </div>
        {cfg.hasTail && (
          <>
            {!cfg.hasTwinBoom && (
              <div className="select-row">
                <label>Tail Type</label>
                <div className="pill-group" style={{ width: 178 }}>
                  {([
                    ['conventional', 'CONV'],
                    ['t_tail', 'T-TAIL'],
                    ['v_tail', 'V-TAIL'],
                  ] as const).map(([tt, lbl]) => (
                    <button
                      key={tt}
                      className={`pill-btn ${getTailType(cfg) === tt ? 'active' : ''}`}
                      onClick={() => updateConfig({ tailType: tt })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <SliderControl label={getTailType(cfg) === 'v_tail' ? 'V-Tail Span (Proj)' : 'H-Stab Span'} value={cfg.hStabSpan} min={160} max={750} step={10} unit=" mm" onChange={(v) => updateConfig({ hStabSpan: v })} />
            <SliderControl label={getTailType(cfg) === 'v_tail' ? 'V-Tail Chord' : 'H-Stab Chord'} value={cfg.hStabChord} min={60} max={240} step={5} unit=" mm" onChange={(v) => updateConfig({ hStabChord: v })} />
            {getTailType(cfg) === 'v_tail' && (
              <SliderControl label="V-Tail Angle" value={getVTailAngleDeg(cfg)} min={20} max={55} step={1} unit="°" onChange={(v) => updateConfig({ vTailAngleDeg: v })} />
            )}
          </>
        )}
        {cfg.vStabHeight > 0 && getTailType(cfg) !== 'v_tail' && (
          <>
            <SliderControl label="V-Stab Height" value={cfg.vStabHeight} min={40} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabHeight: v })} />
            <SliderControl label="V-Stab Root" value={cfg.vStabRoot} min={50} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabRoot: v, vStabTip: Math.min(v, getEffectiveVStabTip(cfg)) })} />
            <SliderControl label="V-Stab Tip" value={getEffectiveVStabTip(cfg)} min={20} max={Math.max(30, cfg.vStabRoot)} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabTip: Math.min(cfg.vStabRoot, v) })} />
            <SliderControl label="V-Stab Sweep" value={getFinSweepDeg(cfg)} min={0} max={42} step={1} unit="°" onChange={(v) => updateConfig({ vStabSweepDeg: v })} />
            {tailless && (
              <SliderControl label="Rudder Chord" value={cfg.vStabRudderPct ?? 32} min={20} max={45} step={1} unit="% C" onChange={(v) => updateConfig({ vStabRudderPct: v })} />
            )}
          </>
        )}
      </div>

      {/* PRESET / PRODUCTION EXPORT */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Base Design &amp; Release Export</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 6 }}>
          <button
            className="btn btn-primary"
            style={{ justifyContent: 'center' }}
            onClick={() => copyText('preset', formatPresetTsSnippet(cfg), 'Kode Preset TS disalin ke clipboard!')}
            title="Salin blok PresetMeta TypeScript untuk src/store/presets.ts"
          >
            <Copy size={12} /> {copiedKey === 'preset' ? 'Tersalin!' : 'Copy Preset TS'}
          </button>
          <button
            className="btn btn-primary"
            style={{ justifyContent: 'center' }}
            onClick={() => copyText('spec', formatSpecSheetMarkdown(cfg, wb, aero), 'Spec Sheet & BOM disalin!')}
            title="Salin spesifikasi pesawat, rekomendasi elektronik, & cut list (Markdown)"
          >
            <Copy size={12} /> {copiedKey === 'spec' ? 'Tersalin!' : 'Copy Spec Sheet'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="btn"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => copyText('json', JSON.stringify(cfg, null, 2), 'PlaneConfig JSON disalin ke clipboard.')}
          >
            <Copy size={12} /> {copiedKey === 'json' ? 'Tersalin!' : 'Copy JSON'}
          </button>
          <button className="btn" onClick={handleDownloadConfig} title="Unduh .studio.json">
            <Download size={12} /> JSON
          </button>
          <button className="btn" onClick={resetToBase} title="Reset ke nilai base model">
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

      <PlanCodesPanel onNotify={onNotify} />
    </>
  );
};
