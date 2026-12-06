import React, { useMemo, useState } from 'react';
import { Copy, Crosshair, Eye, EyeOff, RotateCcw, Search, Sliders } from 'lucide-react';
import { computeModel } from '../../../core/model';
import { getAutoMotorBoxMm, getTailTaperSide, isCessnaKit } from '../../../core/geometry/fuselageShape';
import { getEffectiveVStabTip, getFinSweepDeg } from '../../../core/geometry/tailPlanform';
import {
  CATEGORY_LABELS,
  COMPONENT_TAXONOMY,
  type ComponentCategory,
  type ComponentTaxonomyEntry,
} from '../../../core/studio/taxonomy';
import { usePlaneStore } from '../../../store/usePlaneStore';
import { SliderControl } from '../controls';

const CATEGORIES: ComponentCategory[] = ['fuselage', 'wing', 'empennage', 'propulsion', 'gear', 'linkage', 'avionics'];

export const StudioTab: React.FC<{ onNotify?: (msg: string) => void }> = ({ onNotify }) => {
  const {
    config: cfg,
    updateConfig,
    controlInput,
    setControlInput,
    resetControlInput,
    selectedPartId,
    setSelectedPartId,
    hiddenPartIds,
    setPartsHidden,
    showAllParts,
    resetToBase,
  } = usePlaneStore();

  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<ComponentCategory | 'all'>('all');
  const [copied, setCopied] = useState(false);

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

  const handleCopyConfig = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(cfg, null, 2));
      setCopied(true);
      onNotify?.('PlaneConfig JSON disalin ke clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.('Gagal menyalin JSON.');
    }
  };

  const td = cfg.turtleDeck;

  return (
    <>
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
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45, marginBottom: 8 }}>
          Kamus komponen standar (English) &amp; kontrol mikro khusus perancang. User biasa tidak melihat tab ini.
        </div>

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

        <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5, paddingRight: 2 }}>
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

      {/* LIVE KINEMATIC LINKAGE TEST */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Live Linkage &amp; Steering Test</span>
          <button className="btn btn-sm" onClick={resetControlInput} title="Kembalikan semua ke posisi netral">
            <RotateCcw size={11} /> Center
          </button>
        </div>
        <SliderControl label="Roll (Aileron / Elevon)" value={Math.round(controlInput.roll * 100)} min={-100} max={100} step={5} unit="%" onChange={(v) => setControlInput({ roll: v / 100 })} />
        <SliderControl label="Pitch (Elevator / Elevon)" value={Math.round(controlInput.pitch * 100)} min={-100} max={100} step={5} unit="%" onChange={(v) => setControlInput({ pitch: v / 100 })} />
        <SliderControl label="Yaw (Rudder + Nose Gear)" value={Math.round(controlInput.yaw * 100)} min={-100} max={100} step={5} unit="%" onChange={(v) => setControlInput({ yaw: v / 100 })} />
        {cfg.flaps?.enabled && (
          <SliderControl label="Flaps" value={Math.round(controlInput.flap * 100)} min={0} max={100} step={5} unit="%" onChange={(v) => setControlInput({ flap: v / 100 })} />
        )}
      </div>

      {/* MICRO-GEOMETRY & SCULPTING */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Micro-Geometry (Fuselage &amp; Cowl)</span>
        </div>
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
        <SliderControl label="Tail Taper Side" value={Number(getTailTaperSide(cfg).toFixed(2))} min={0.15} max={0.9} step={0.02} onChange={(v) => updateConfig({ tailTaperSide: v })} />
        <SliderControl label="Wing Offset X" value={cfg.wingOffsetX} min={40} max={550} step={5} unit=" mm" onChange={(v) => updateConfig({ wingOffsetX: v })} />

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
          </>
        )}
      </div>

      {/* EMPENNAGE & WING MICRO */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Micro-Geometry (Fin &amp; Tip)</span>
        </div>
        {cfg.vStabHeight > 0 && (
          <>
            <SliderControl label="V-Stab Tip Chord" value={getEffectiveVStabTip(cfg)} min={20} max={Math.max(30, cfg.vStabRoot)} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabTip: v })} />
            <SliderControl label="V-Stab Sweep" value={getFinSweepDeg(cfg)} min={0} max={42} step={1} unit="°" onChange={(v) => updateConfig({ vStabSweepDeg: v })} />
          </>
        )}
        {cfg.hasWinglets && (
          <SliderControl label="Winglet Sweep" value={cfg.wingletSweepDeg ?? 0} min={0} max={38} step={1} unit="°" onChange={(v) => updateConfig({ wingletSweepDeg: v })} />
        )}
      </div>

      {/* PRESET / PRODUCTION EXPORT */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Production Export</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} onClick={handleCopyConfig}>
            <Copy size={12} /> {copied ? 'Tersalin!' : 'Copy PlaneConfig JSON'}
          </button>
          <button className="btn" onClick={resetToBase} title="Reset ke nilai base model">
            <RotateCcw size={12} />
          </button>
        </div>
      </div>
    </>
  );
};
