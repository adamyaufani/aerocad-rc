import React, { useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Box,
  Cpu,
  Layers,
  Maximize2,
  Plane,
  Plus,
  Scissors,
  Trash2,
  Wind,
} from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import { SavedDesignsPanel } from './SavedDesignsPanel';
import { PRESET_LIST } from '../../store/presets';
import { SHEET_MATERIALS, SKIN_MATERIALS, SPAR_MATERIALS } from '../../core/materials/materials';
import { BUILD_STYLE_INFO, getBuildStyle } from '../../core/buildStyle';
import { AIRFOIL_META, generateAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import { BATTERY_PRESETS } from '../../core/aero/battery';
import { getEscSize, getMotorSize, getServoSize, getWingServoFit } from '../../core/hardware/componentSizes';
import type { WeightBalanceResult } from '../../core/aero/weightAndBalance';
import type { WingStressResult } from '../../core/structure/wingStress';
import type { AeroSimResult } from '../../core/aero/aerodynamics';
import type { AirfoilId, BatteryChemistry, MaterialId, PropulsionMode } from '../../core/types';

interface InspectorPanelProps {
  isOpen: boolean;
  onClose: () => void;
  wb: WeightBalanceResult;
  stress: WingStressResult;
  aero: AeroSimResult;
}

const SliderControl: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, unit = '', onChange }) => {
  // Preset / scaled values (e.g. a 254 mm = 10" prop) may sit between slider steps. A native range input
  // would silently snap its thumb to the nearest step, so the label and the thumb disagree. For off-grid
  // values we temporarily allow any step, and snap only once the user actually drags the slider.
  const k = (value - min) / step;
  const onGrid = Math.abs(k - Math.round(k)) < 1e-6;
  const decimals = Number.isInteger(step) ? 0 : (String(step).split('.')[1]?.length ?? 1);
  const snap = (raw: number) => {
    const v = min + Math.round((raw - min) / step) * step;
    return Number(Math.max(min, Math.min(max, v)).toFixed(decimals));
  };
  return (
    <div className="slider-row">
      <div className="slider-top">
        <span className="slider-label">{label}</span>
        <span className="slider-val">
          {Number.isInteger(step) ? Math.round(value) : value.toFixed(1)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={onGrid ? step : 'any'}
        value={value}
        onChange={(e) => onChange(snap(parseFloat(e.target.value)))}
      />
    </div>
  );
};

const MiniAirfoilThumb: React.FC<{ id: AirfoilId; active: boolean }> = ({ id, active }) => {
  const foil = generateAirfoil(id, 22);
  const d =
    foil.loop
      .map(([fx, fy], i) => `${i === 0 ? 'M' : 'L'}${(4 + fx * 52).toFixed(1)},${(15 - fy * 52).toFixed(1)}`)
      .join(' ') + ' Z';
  return (
    <svg viewBox="0 0 60 28" style={{ width: 60, height: 28, flexShrink: 0 }}>
      <path
        d={d}
        fill={active ? 'rgba(228,126,37,0.25)' : 'rgba(148,163,184,0.16)'}
        stroke={active ? '#e47e25' : '#94a3b8'}
        strokeWidth="1.4"
      />
    </svg>
  );
};

const AirfoilMiniPreview: React.FC = () => {
  const cfg = usePlaneStore((s) => s.config);
  const foil = generateAirfoil(cfg.airfoil, 30);
  const W = 280;
  const H = 74;
  const padX = 16;
  const drawW = W - padX * 2;
  const cy = H * 0.56;

  const d =
    foil.loop
      .map(([fx, fy], i) => `${i === 0 ? 'M' : 'L'}${(padX + fx * drawW).toFixed(1)},${(cy - fy * drawW).toFixed(1)}`)
      .join(' ') + ' Z';

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{
        width: '100%',
        height: 74,
        background: 'var(--bg-input)',
        borderRadius: 5,
        border: '1px solid var(--border-subtle)',
        display: 'block',
      }}
    >
      <line x1={padX} y1={cy} x2={padX + drawW} y2={cy} stroke="var(--border-subtle)" strokeDasharray="4,3" strokeWidth="1" />
      <path d={d} fill="rgba(228,126,37,0.18)" stroke="#e47e25" strokeWidth="1.7" />
      {cfg.spars
        .filter((s) => s.enabled)
        .map((sp) => {
          const sf = sp.posPercent / 100;
          const info = getAirfoilMidAndHeightAt(foil, sf);
          const sx = padX + sf * drawW;
          const sy = cy - info.midZ * drawW;
          const r = Math.max(2.5, (sp.sizeMm / Math.max(cfg.rootChord, 80)) * drawW * 0.5);
          return sp.shape === 'round' ? (
            <circle key={sp.id} cx={sx} cy={sy} r={r} fill="var(--text-primary)" stroke="var(--bg-canvas)" strokeWidth="1" />
          ) : (
            <rect
              key={sp.id}
              x={sx - r}
              y={sy - r}
              width={r * 2}
              height={r * 2}
              fill="#d4a76a"
              stroke="var(--bg-canvas)"
              strokeWidth="1"
            />
          );
        })}
    </svg>
  );
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({ isOpen, wb, stress, aero }) => {
  const {
    config: cfg,
    inspectorTab,
    setInspectorTab,
    displayMode,
    setDisplayMode,
    loadPreset,
    setBuildStyle,
    scaleAircraft,
    updateConfig,
    updateControlSurface,
    updateElectronics,
    updateMaterials,
    updateBattery,
    updatePropulsion,
    updateSim,
    updateSpar,
    addSpar,
    removeSpar,
  } = usePlaneStore();

  const [afFilter, setAfFilter] = useState<string>('ALL');
  const [targetWsInput, setTargetWsInput] = useState<string>('');

  const cgTrackMin = 0;
  const cgTrackMax = 55;
  const clampPct = (v: number) => Math.max(0, Math.min(100, ((v - cgTrackMin) / (cgTrackMax - cgTrackMin)) * 100));
  const safeLeftPct = clampPct(wb.targetCgMinPercent);
  const safeWidthPct = Math.max(4, clampPct(wb.targetCgMaxPercent) - safeLeftPct);
  const actualMarkerPct = clampPct(wb.actualCgPercentMac);
  const cgColor =
    wb.cgStatus === 'SAFE' ? '#10b981' : wb.cgStatus === 'NOSE_HEAVY' ? '#f59e0b' : '#ef4444';

  const allAirfoils = Object.values(AIRFOIL_META);
  const filteredAirfoils = afFilter === 'ALL' ? allAirfoils : allAirfoils.filter((a) => a.group === afFilter);

  return (
    <aside className={`inspector-sidebar ${isOpen ? 'open' : ''}`}>
      {/* 5 Focused CAD Category Tabs */}
      <div className="inspector-tabs">
        {(
          [
            ['airframe', 'Plane', Plane],
            ['wing', 'Wing', Layers],
            ['fuselage', 'Body', Box],
            ['battery', 'Elec/CG', BatteryCharging],
            ['sim', 'Sim', Activity],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            className={`insp-tab ${inspectorTab === id ? 'active' : ''}`}
            onClick={() => setInspectorTab(id)}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="inspector-scroll">
        {/* ================= TAB 1: AIRFRAME, GLOBAL SCALE & MIXED MATERIALS ================= */}
        {inspectorTab === 'airframe' && (
          <>
            <SavedDesignsPanel />

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Gaya Konstruksi</span>
              </div>
              <div className="preset-grid">
                {(['builtup', 'hybrid'] as const).map((st) => (
                  <button
                    key={st}
                    className={`preset-card ${getBuildStyle(cfg) === st ? 'active' : ''}`}
                    onClick={() => setBuildStyle(st)}
                  >
                    <div className="preset-card-title">{BUILD_STYLE_INFO[st].title}</div>
                    <div className="preset-card-desc">{BUILD_STYLE_INFO[st].desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Pilih Tipe Pesawat (9 Preset)</span>
              </div>
              <div className="preset-grid">
                {PRESET_LIST.map((p) => (
                  <button
                    key={p.type}
                    className={`preset-card ${cfg.planeType === p.type ? 'active' : ''}`}
                    onClick={() => {
                      const st = usePlaneStore.getState();
                      if (
                        st.activeDesignId &&
                        selectIsDirty(st) &&
                        !window.confirm('Perubahan pada desain tersimpan belum disimpan dan akan hilang. Lanjut ganti preset?')
                      )
                        return;
                      loadPreset(p.type);
                    }}
                  >
                    <span className="preset-card-title">{p.title}</span>
                    <span className="preset-card-desc">{p.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* GLOBAL SCALE (WingForge SCALE style) */}
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">
                  <Maximize2 size={12} style={{ display: 'inline', marginRight: 5 }} />
                  Global Scale (Skala Proporsional)
                </span>
                <span className="section-sub mono">WS {cfg.wingspan}mm</span>
              </div>
              <div className="pill-group">
                {[0.75, 0.85, 1.15, 1.25, 1.5].map((f) => (
                  <button
                    key={f}
                    className="pill-btn"
                    onClick={() => scaleAircraft(f)}
                    title={`Skala seluruh pesawat ${Math.round(f * 100)}%`}
                  >
                    {Math.round(f * 100)}%
                  </button>
                ))}
              </div>
              <div className="select-row">
                <input
                  className="cad-input mono"
                  style={{ flex: 1 }}
                  type="number"
                  min={450}
                  max={2800}
                  placeholder={`Target WS (mm), saat ini ${cfg.wingspan}`}
                  value={targetWsInput}
                  onChange={(e) => setTargetWsInput(e.target.value)}
                />
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    const target = parseFloat(targetWsInput);
                    if (target >= 450 && target <= 2800) {
                      scaleAircraft(target / cfg.wingspan);
                      setTargetWsInput('');
                    }
                  }}
                >
                  Terapkan
                </button>
              </div>
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Kombinasi Material per Bagian</span>
                <span className="section-sub">Default dari gaya konstruksi</span>
              </div>

              {(
                [
                  ['wingSkin', 'Wing Skin'],
                  ['wingRibs', 'Wing Ribs'],
                  ['fuselage', getBuildStyle(cfg) === 'builtup' ? 'Formers Fuselage' : 'Fuselage & Formers'],
                  ...(getBuildStyle(cfg) === 'builtup' ? ([['fuseSkin', 'Kulit Fuselage']] as const) : []),
                  ['firewall', 'Firewall Motor'],
                  ['batteryTray', 'Battery Tray'],
                  ['wingJoiner', 'Wing Joiner'],
                  ['tail', 'Tail / Fins'],
                ] as const
              ).map(([key, lbl]) => (
                <div key={key} className="select-row">
                  <label>{lbl}</label>
                  <select
                    className="cad-select"
                    value={cfg.materials[key] ?? cfg.materials.fuselage}
                    onChange={(e) => updateMaterials({ [key]: e.target.value as MaterialId })}
                  >
                    {(key === 'wingSkin' || key === 'fuseSkin' ? SKIN_MATERIALS : SHEET_MATERIALS).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName} ({m.densityKgM3} kg/m³)
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ================= TAB 2: WING, AIRFOIL CARDS (KFm/MH60/NACA), CUT & SPARS ================= */}
        {inspectorTab === 'wing' && (
          <>
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Airfoil Library (KFm / MH60 / NACA)</span>
                <span className="section-sub mono">{AIRFOIL_META[cfg.airfoil].name}</span>
              </div>
              <AirfoilMiniPreview />
              <div className="pill-group">
                {[
                  ['ALL', 'Semua'],
                  ['Polyfoam KFm', 'KFm'],
                  ['Flying Wing / Reflex', 'Reflex'],
                  ['Glider / Racer', 'Glider'],
                  ['NACA Classic', 'NACA'],
                ].map(([val, lbl]) => (
                  <button
                    key={val}
                    className={`pill-btn ${afFilter === val ? 'active' : ''}`}
                    onClick={() => setAfFilter(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="airfoil-card-list">
                {filteredAirfoils.map((af) => {
                  const active = cfg.airfoil === af.id;
                  return (
                    <button
                      key={af.id}
                      className={`airfoil-card ${active ? 'active' : ''}`}
                      onClick={() => updateConfig({ airfoil: af.id })}
                    >
                      <MiniAirfoilThumb id={af.id} active={active} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {af.name}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.25 }}>
                          {af.tag}
                        </div>
                        <div className="af-tags">
                          {af.tags.map((t) => (
                            <span key={t} className="af-tag">
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Geometri Sayap & Ribs</span>
                <span className="section-sub mono">Spasi {wb.ribSpacingMm.toFixed(0)}mm</span>
              </div>

              <SliderControl label="Wingspan (WS)" value={cfg.wingspan} min={450} max={2600} step={10} unit=" mm" onChange={(v) => updateConfig({ wingspan: v })} />
              <SliderControl label="Root Chord" value={cfg.rootChord} min={90} max={500} step={5} unit=" mm" onChange={(v) => updateConfig({ rootChord: v })} />
              <SliderControl label="Tip Chord" value={cfg.tipChord} min={50} max={340} step={5} unit=" mm" onChange={(v) => updateConfig({ tipChord: v })} />
              <SliderControl label="Jumlah Ribs Total" value={cfg.ribCount} min={5} max={31} step={2} unit=" pcs" onChange={(v) => updateConfig({ ribCount: v })} />
              <SliderControl label="Tebal Rib" value={cfg.ribThickness} min={1.5} max={6} step={0.5} unit=" mm" onChange={(v) => updateConfig({ ribThickness: v })} />
              <SliderControl label="Dihedral Angle" value={cfg.dihedralDeg} min={-3} max={12} step={0.5} unit="°" onChange={(v) => updateConfig({ dihedralDeg: v })} />
              <SliderControl label="Wing Sweep (- = Forward)" value={cfg.sweepMm} min={-120} max={420} step={5} unit=" mm" onChange={(v) => updateConfig({ sweepMm: v })} />
              <SliderControl label="Washout (Tip Twist)" value={cfg.washoutDeg} min={-5} max={2} step={0.5} unit="°" onChange={(v) => updateConfig({ washoutDeg: v })} />
              <SliderControl label="Posisi X Sayap" value={cfg.wingOffsetX} min={40} max={550} step={5} unit=" mm" onChange={(v) => updateConfig({ wingOffsetX: v })} />

              <div className="select-row">
                <label>Mount Sayap</label>
                <div className="pill-group" style={{ width: 170 }}>
                  {(['high', 'mid', 'low'] as const).map((m) => (
                    <button
                      key={m}
                      className={`pill-btn ${cfg.wingMount === m ? 'active' : ''}`}
                      onClick={() => updateConfig({ wingMount: m })}
                    >
                      {m.toUpperCase()}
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
                  Tip Winglets (Plank / Flying Wing)
                </label>
                {cfg.hasWinglets && <span className="mono" style={{ fontSize: 11.5 }}>{cfg.wingletHeight}mm</span>}
              </div>
              {!cfg.hasWinglets && (
                <div className="select-row">
                  <label>Ujung Sayap</label>
                  <div className="pill-group" style={{ width: 170 }}>
                    {(['rounded', 'square'] as const).map((t) => (
                      <button
                        key={t}
                        className={`pill-btn ${(cfg.tipStyle ?? 'rounded') === t ? 'active' : ''}`}
                        onClick={() => updateConfig({ tipStyle: t })}
                      >
                        {t === 'rounded' ? 'ROUNDED' : 'SQUARE'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {cfg.hasWinglets && (
                <SliderControl label="Tinggi Winglet" value={cfg.wingletHeight} min={40} max={180} step={5} unit=" mm" onChange={(v) => updateConfig({ wingletHeight: v })} />
              )}
            </div>

            {/* CONTROL SURFACE (AILERON / ELEVON CUT) */}
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">
                  <Scissors size={12} style={{ display: 'inline', marginRight: 5 }} />
                  Potongan Aileron / Elevon (CUT)
                </span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={cfg.controlSurface.enabled}
                    onChange={(e) => updateControlSurface({ enabled: e.target.checked })}
                    style={{ accentColor: '#e47e25' }}
                  />
                  Aktif
                </label>
              </div>
              {cfg.controlSurface.enabled && (
                <>
                  <SliderControl label="Mulai Span (%)" value={cfg.controlSurface.spanStartPct} min={10} max={70} step={2} unit="%" onChange={(v) => updateControlSurface({ spanStartPct: Math.min(v, cfg.controlSurface.spanEndPct - 10) })} />
                  <SliderControl label="Akhir Span (%)" value={cfg.controlSurface.spanEndPct} min={30} max={98} step={2} unit="%" onChange={(v) => updateControlSurface({ spanEndPct: Math.max(v, cfg.controlSurface.spanStartPct + 10) })} />
                  <SliderControl label="Lebar Chord Control" value={cfg.controlSurface.chordPct} min={14} max={38} step={1} unit="% C" onChange={(v) => updateControlSurface({ chordPct: v })} />
                </>
              )}
            </div>

            {/* MULTI-SPAR BUILDER */}
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Multi-Spar System</span>
                {cfg.spars.length < 3 && (
                  <button className="btn btn-sm" onClick={addSpar}>
                    <Plus size={12} /> Tambah Spar
                  </button>
                )}
              </div>

              {cfg.spars.map((sp) => (
                <div key={sp.id} className="spar-card">
                  <div className="section-header">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={sp.enabled}
                        onChange={(e) => updateSpar(sp.id, { enabled: e.target.checked })}
                        style={{ accentColor: '#e47e25' }}
                      />
                      {sp.name}
                    </label>
                    {cfg.spars.length > 1 && (
                      <button className="btn btn-sm btn-icon-only" onClick={() => removeSpar(sp.id)} title="Hapus Spar">
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {sp.enabled && (
                    <>
                      <div className="select-row">
                        <label>Material</label>
                        <select
                          className="cad-select"
                          value={sp.material}
                          onChange={(e) => updateSpar(sp.id, { material: e.target.value as MaterialId })}
                        >
                          {SPAR_MATERIALS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.shortName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="select-row">
                        <label>Profil</label>
                        <div className="pill-group" style={{ width: 150 }}>
                          <button className={`pill-btn ${sp.shape === 'round' ? 'active' : ''}`} onClick={() => updateSpar(sp.id, { shape: 'round' })}>
                            Bulat (Tube)
                          </button>
                          <button className={`pill-btn ${sp.shape === 'square' ? 'active' : ''}`} onClick={() => updateSpar(sp.id, { shape: 'square' })}>
                            Kotak
                          </button>
                        </div>
                      </div>
                      <div className="select-row">
                        <label>Dudukan</label>
                        <div className="pill-group" style={{ width: 170 }}>
                          {(
                            [
                              ['through', 'Tembus'],
                              ['top', 'Atas'],
                              ['bottom', 'Bawah'],
                            ] as const
                          ).map(([m, lbl]) => (
                            <button
                              key={m}
                              className={`pill-btn ${(sp.mount ?? 'through') === m ? 'active' : ''}`}
                              onClick={() => updateSpar(sp.id, { mount: m })}
                              title={m === 'through' ? 'Spar lewat lubang di tengah rib' : 'Takikan terbuka di kulit rib; spar jadi cap rata permukaan'}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <SliderControl label="Posisi Chord" value={sp.posPercent} min={15} max={75} step={1} unit="% C" onChange={(v) => updateSpar(sp.id, { posPercent: v })} />
                      <SliderControl label={sp.shape === 'round' ? 'Diameter Spar' : 'Ukuran Spar'} value={sp.sizeMm} min={3} max={14} step={0.5} unit=" mm" onChange={(v) => updateSpar(sp.id, { sizeMm: v, heightMm: v })} />
                    </>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        {/* ================= TAB 3: FUSELAGE, TAIL & PROPULSION ================= */}
        {inspectorTab === 'fuselage' && (
          <>
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Fuselage & Formers</span>
              </div>
              <SliderControl label="Panjang Fuselage" value={cfg.fuseLength} min={280} max={1800} step={10} unit=" mm" onChange={(v) => updateConfig({ fuseLength: v })} />
              <SliderControl label="Lebar Fuselage" value={cfg.fuseWidth} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseWidth: v })} />
              <SliderControl label="Tinggi Fuselage" value={cfg.fuseHeight} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseHeight: v })} />
              <SliderControl label="Panjang Nose" value={cfg.noseLength} min={60} max={380} step={5} unit=" mm" onChange={(v) => updateConfig({ noseLength: v })} />
              <SliderControl label="Jumlah Formers" value={cfg.formerCount} min={4} max={14} step={1} unit=" pcs" onChange={(v) => updateConfig({ formerCount: v })} />
              <SliderControl label="Tail Taper" value={cfg.tailTaper} min={0.18} max={0.75} step={0.02} onChange={(v) => updateConfig({ tailTaper: v })} />
              <div className="select-row">
                <label>Profil Cross-Section</label>
                <div className="pill-group" style={{ width: 190 }}>
                  {(['box', 'chamfered', 'oval'] as const).map((sh) => (
                    <button key={sh} className={`pill-btn ${cfg.fuseShape === sh ? 'active' : ''}`} onClick={() => updateConfig({ fuseShape: sh })}>
                      {sh === 'box' ? 'Box' : sh === 'chamfered' ? 'Chamfer' : 'Oval'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Sistem Propulsi (Motor / Twin / EDF)</span>
              </div>
              <div className="select-row">
                <label>Konfigurasi</label>
                <select
                  className="cad-select"
                  value={cfg.propulsion.mode}
                  onChange={(e) => updatePropulsion({ mode: e.target.value as PropulsionMode })}
                >
                  <option value="single_tractor">Single Tractor (Depan)</option>
                  <option value="single_pusher">Single Pusher (Belakang)</option>
                  <option value="twin_wing">Twin Motor (Sayap Kiri-Kanan)</option>
                  <option value="edf">Jet EDF (Ducted Fan)</option>
                </select>
              </div>

              {cfg.propulsion.mode === 'edf' ? (
                <div className="select-row">
                  <label>Diameter EDF</label>
                  <div className="pill-group" style={{ width: 185 }}>
                    {[50, 64, 70, 80].map((d) => (
                      <button key={d} className={`pill-btn ${cfg.propulsion.edfDiaMm === d ? 'active' : ''}`} onClick={() => updatePropulsion({ edfDiaMm: d, propDiaMm: d })}>
                        {d}mm
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <SliderControl label="Diameter Propeller" value={cfg.propulsion.propDiaMm} min={100} max={360} step={5} unit=" mm" onChange={(v) => updatePropulsion({ propDiaMm: v })} />
              )}

              {cfg.propulsion.mode === 'twin_wing' && (
                <SliderControl label="Posisi Nacelle di Sayap" value={Math.round(cfg.propulsion.twinSpanRatio * 100)} min={22} max={55} step={1} unit="% WS" onChange={(v) => updatePropulsion({ twinSpanRatio: v / 100 })} />
              )}

              <SliderControl label="Berat Motor / EDF (per unit)" value={cfg.propulsion.motorWeightG} min={20} max={260} step={2} unit=" g" onChange={(v) => updatePropulsion({ motorWeightG: v })} />
              {cfg.propulsion.mode !== 'edf' && (() => {
                const m = getMotorSize(cfg.propulsion.motorWeightG);
                return (
                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '-2px 0 8px' }}>
                    Kelas motor: {m.className} • Ø{m.diaMm}×{m.lengthMm} mm • mount {m.mount.spacingA}/{m.mount.spacingB} mm {m.mount.screw} (cek motormu)
                  </div>
                );
              })()}
              <SliderControl label="Thrust Maks (per unit)" value={cfg.propulsion.motorThrustG} min={250} max={2800} step={50} unit=" g" onChange={(v) => updatePropulsion({ motorThrustG: v })} />
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Empennage (Ekor / Fin)</span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                  <input type="checkbox" checked={cfg.hasTail} onChange={(e) => updateConfig({ hasTail: e.target.checked })} style={{ accentColor: '#e47e25' }} />
                  H-Stab
                </label>
              </div>
              {cfg.hasTail && (
                <>
                  <SliderControl label="H-Stab Span" value={cfg.hStabSpan} min={160} max={750} step={10} unit=" mm" onChange={(v) => updateConfig({ hStabSpan: v })} />
                  <SliderControl label="H-Stab Chord" value={cfg.hStabChord} min={60} max={240} step={5} unit=" mm" onChange={(v) => updateConfig({ hStabChord: v })} />
                </>
              )}
              <SliderControl label="V-Stab / Fin Height" value={cfg.vStabHeight} min={0} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabHeight: v })} />
              {cfg.vStabHeight > 0 && (
                <SliderControl label="V-Stab Root Chord" value={cfg.vStabRoot} min={50} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabRoot: v })} />
              )}
            </div>
          </>
        )}

        {/* ================= TAB 4: BATTERY BAY, 3D ELECTRONICS (ELEC) & CG CALCULATOR ================= */}
        {inspectorTab === 'battery' && (
          <>
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Battery Bay (LiPo / Li-Ion)</span>
                <span className="section-sub mono">
                  {wb.batteryMetrics.nominalVoltageV.toFixed(1)}V • {wb.batteryMetrics.energyWh.toFixed(0)}Wh
                </span>
              </div>

              <div className="select-row">
                <label>Preset Cepat</label>
                <select
                  className="cad-select"
                  style={{ maxWidth: 205 }}
                  value=""
                  onChange={(e) => {
                    const pr = BATTERY_PRESETS.find((x) => x.id === e.target.value);
                    if (pr) {
                      updateBattery({
                        chemistry: pr.chemistry,
                        cellsS: pr.cellsS,
                        parallelP: pr.parallelP,
                        mah: pr.mah,
                        manualOverride: false,
                      });
                    }
                  }}
                >
                  <option value="">Pilih preset baterai...</option>
                  {BATTERY_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pill-group">
                {(
                  [
                    ['lipo', 'LiPo'],
                    ['liion_18650', 'Li-Ion 18650'],
                    ['liion_21700', 'Li-Ion 21700'],
                  ] as [BatteryChemistry, string][]
                ).map(([chem, lbl]) => (
                  <button key={chem} className={`pill-btn ${cfg.battery.chemistry === chem ? 'active' : ''}`} onClick={() => updateBattery({ chemistry: chem, manualOverride: false })}>
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="select-row">
                <label>Cell Seri (S)</label>
                <div className="pill-group" style={{ width: 200 }}>
                  {[2, 3, 4, 5, 6].map((s) => (
                    <button key={s} className={`pill-btn ${cfg.battery.cellsS === s ? 'active' : ''}`} onClick={() => updateBattery({ cellsS: s, manualOverride: false })}>
                      {s}S
                    </button>
                  ))}
                </div>
              </div>

              {cfg.battery.chemistry !== 'lipo' && (
                <div className="select-row">
                  <label>Konfigurasi Paralel (P)</label>
                  <div className="pill-group" style={{ width: 130 }}>
                    {[1, 2].map((p) => (
                      <button
                        key={p}
                        className={`pill-btn ${cfg.battery.parallelP === p ? 'active' : ''}`}
                        onClick={() =>
                          updateBattery({
                            parallelP: p,
                            mah: (cfg.battery.chemistry === 'liion_21700' ? 4500 : 3000) * p,
                            manualOverride: false,
                          })
                        }
                      >
                        {p}P
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <SliderControl label="Kapasitas (mAh)" value={cfg.battery.mah} min={450} max={10000} step={50} unit=" mAh" onChange={(v) => updateBattery({ mah: v, manualOverride: false })} />

              <div className="metric-grid">
                <div className="metric-cell">
                  <span className="metric-k">Ukuran Fisik (P×L×T)</span>
                  <span className="metric-v">
                    {wb.batteryMetrics.lengthMm}×{wb.batteryMetrics.widthMm}×{wb.batteryMetrics.heightMm}
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Berat Baterai</span>
                  <span className="metric-v">{wb.batteryMetrics.weightG} g</span>
                </div>
              </div>

              <SliderControl label="Geser Posisi X Baterai (Balancing CG!)" value={cfg.battery.posX} min={40} max={Math.max(180, cfg.fuseLength - 90)} step={5} unit=" mm" onChange={(v) => updateBattery({ posX: v })} />
              <SliderControl label="Posisi Vertikal Z Baterai" value={cfg.battery.posZ} min={-40} max={40} step={2} unit=" mm" onChange={(v) => updateBattery({ posZ: v })} />

              <div className={`status-box ${wb.batteryFits ? 'safe' : 'danger'}`}>{wb.batteryClearanceMsg}</div>
            </div>

            {/* FULL 3D ELECTRONICS PLACEMENT (WingForge ELEC style) */}
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">
                  <Cpu size={12} style={{ display: 'inline', marginRight: 5 }} />
                  Penempatan Elektronik 3D (ELEC)
                </span>
                <span className="section-sub">Masuk CG otomatis</span>
              </div>

              {/* Aileron Servos */}
              <div className="spar-card">
                <div className="section-header">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={cfg.electronics.aileronServos.enabled}
                      onChange={(e) =>
                        updateElectronics({
                          aileronServos: { ...cfg.electronics.aileronServos, enabled: e.target.checked },
                        })
                      }
                      style={{ accentColor: '#0ea5e9' }}
                    />
                    Servo Aileron / Elevon (×2 di Sayap)
                  </label>
                  <span className="mono" style={{ fontSize: 11 }}>{cfg.electronics.aileronServos.weightG * 2}g</span>
                </div>
                {cfg.electronics.aileronServos.enabled && (() => {
                  const fit = getWingServoFit(cfg);
                  return (
                    <>
                      <SliderControl
                        label="Berat Servo (per unit)"
                        value={cfg.electronics.aileronServos.weightG}
                        min={3.5}
                        max={45}
                        step={0.5}
                        unit=" g"
                        onChange={(v) => updateElectronics({ aileronServos: { ...cfg.electronics.aileronServos, weightG: v } })}
                      />
                      <div className="mono" style={{ fontSize: 11, margin: '-2px 0 8px', color: fit.fits ? 'var(--text-secondary)' : '#ef4444' }}>
                        {fit.size.className} • {fit.size.lengthMm}×{fit.size.thickMm}×{fit.size.heightMm} mm •{' '}
                        {fit.fits
                          ? `muat (tebal sayap ${fit.wingThickMm.toFixed(1)} mm)`
                          : `TIDAK muat: tebal sayap cuma ${fit.wingThickMm.toFixed(1)} mm`}
                      </div>
                    </>
                  );
                })()}
                {cfg.electronics.aileronServos.enabled && (
                  <SliderControl
                    label="Posisi Span Servo Sayap"
                    value={cfg.electronics.aileronServos.spanPct}
                    min={20}
                    max={75}
                    step={2}
                    unit="% WS"
                    onChange={(v) =>
                      updateElectronics({
                        aileronServos: { ...cfg.electronics.aileronServos, spanPct: v },
                      })
                    }
                  />
                )}
              </div>

              {/* Tail Servos */}
              {cfg.hasTail && (
                <div className="spar-card">
                  <div className="section-header">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={cfg.electronics.tailServos.enabled}
                        onChange={(e) =>
                          updateElectronics({
                            tailServos: { ...cfg.electronics.tailServos, enabled: e.target.checked },
                          })
                        }
                        style={{ accentColor: '#0284c7' }}
                      />
                      Servo Tail (Elev/Rudder)
                    </label>
                    <span className="mono" style={{ fontSize: 11 }}>
                      {cfg.electronics.tailServos.weightG * cfg.electronics.tailServos.count}g
                    </span>
                  </div>
                  {cfg.electronics.tailServos.enabled && (
                    <>
                      <SliderControl
                        label="Berat Servo Tail (per unit)"
                        value={cfg.electronics.tailServos.weightG}
                        min={3.5}
                        max={45}
                        step={0.5}
                        unit=" g"
                        onChange={(v) => updateElectronics({ tailServos: { ...cfg.electronics.tailServos, weightG: v } })}
                      />
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '-2px 0 8px' }}>
                        {(() => {
                          const t = getServoSize(cfg.electronics.tailServos.weightG);
                          return `${t.className} • ${t.lengthMm}×${t.thickMm}×${t.heightMm} mm`;
                        })()}
                      </div>
                    </>
                  )}
                  {cfg.electronics.tailServos.enabled && (
                    <SliderControl
                      label="Posisi X Servo Tail"
                      value={cfg.electronics.tailServos.posX}
                      min={100}
                      max={Math.max(250, cfg.fuseLength - 120)}
                      step={10}
                      unit=" mm"
                      onChange={(v) =>
                        updateElectronics({ tailServos: { ...cfg.electronics.tailServos, posX: v } })
                      }
                    />
                  )}
                </div>
              )}

              {/* ESC */}
              <SliderControl
                label={`Posisi X ESC (${cfg.electronics.esc.weightG}g • ${getEscSize(cfg.electronics.esc.weightG).className})`}
                value={cfg.electronics.esc.posX}
                min={35}
                max={Math.max(200, cfg.fuseLength - 80)}
                step={5}
                unit=" mm"
                onChange={(v) => updateElectronics({ esc: { ...cfg.electronics.esc, posX: v } })}
              />

              {/* FPV VTX & Camera toggles */}
              <div className="spar-card">
                <div className="section-header">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={cfg.electronics.vtx.enabled}
                      onChange={(e) => updateElectronics({ vtx: { ...cfg.electronics.vtx, enabled: e.target.checked } })}
                      style={{ accentColor: '#f97316' }}
                    />
                    FPV VTX + Antena ({cfg.electronics.vtx.weightG}g)
                  </label>
                </div>
                {cfg.electronics.vtx.enabled && (
                  <SliderControl
                    label="Posisi X VTX"
                    value={cfg.electronics.vtx.posX}
                    min={50}
                    max={Math.max(200, cfg.fuseLength - 70)}
                    step={5}
                    unit=" mm"
                    onChange={(v) => updateElectronics({ vtx: { ...cfg.electronics.vtx, posX: v } })}
                  />
                )}
              </div>

              <div className="spar-card">
                <div className="section-header">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={cfg.electronics.fpvCam.enabled}
                      onChange={(e) =>
                        updateElectronics({ fpvCam: { ...cfg.electronics.fpvCam, enabled: e.target.checked } })
                      }
                      style={{ accentColor: '#e47e25' }}
                    />
                    FPV Camera Nose ({cfg.electronics.fpvCam.weightG}g)
                  </label>
                </div>
                {cfg.electronics.fpvCam.enabled && (
                  <SliderControl
                    label="Posisi X Camera"
                    value={cfg.electronics.fpvCam.posX}
                    min={20}
                    max={Math.max(150, cfg.noseLength + 80)}
                    step={5}
                    unit=" mm"
                    onChange={(v) => updateElectronics({ fpvCam: { ...cfg.electronics.fpvCam, posX: v } })}
                  />
                )}
              </div>
            </div>

            {/* REAL-TIME CG CALCULATOR */}
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">CG & Weight/Balance Calculator</span>
                <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: cgColor }}>
                  {wb.actualCgPercentMac.toFixed(1)}% MAC
                </span>
              </div>

              <div>
                <div className="cg-track">
                  <div className="cg-safe-zone" style={{ left: `${safeLeftPct}%`, width: `${safeWidthPct}%` }} />
                  <div className="cg-marker" style={{ left: `${actualMarkerPct}%`, background: cgColor }} />
                </div>
                <div
                  className="mono"
                  style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 4 }}
                >
                  <span>0% (Nose)</span>
                  <span style={{ color: '#10b981' }}>Safe {wb.targetCgMinPercent}–{wb.targetCgMaxPercent}%</span>
                  <span>SM {wb.staticMarginPercent.toFixed(1)}%</span>
                </div>
              </div>

              <div className={`status-box ${wb.cgStatus === 'SAFE' ? 'safe' : wb.cgStatus === 'NOSE_HEAVY' ? 'warn' : 'danger'}`}>
                {wb.cgAdvice}
              </div>

              <div className="metric-grid">
                <div className="metric-cell">
                  <span className="metric-k">Total Berat (AUW)</span>
                  <span className="metric-v">{Math.round(wb.totalMassG)} g</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Est. Flight Time</span>
                  <span className="metric-v">{wb.estFlightTimeMin.toFixed(1)} min</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Wing Loading / WCL</span>
                  <span className="metric-v">
                    {wb.wingLoadingGDm2.toFixed(0)} g/dm² ({wb.wingCubeLoading.toFixed(1)})
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Thrust : Weight</span>
                  <span className="metric-v">{wb.thrustToWeight.toFixed(2)} : 1</span>
                </div>
              </div>

              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                Kategori Beban Sayap: <strong style={{ color: 'var(--text-primary)' }}>{wb.wclCategory}</strong>
              </div>

              <table className="mass-table">
                <tbody>
                  {wb.items.map((it) => (
                    <tr key={it.id}>
                      <td style={{ color: 'var(--text-secondary)' }}>{it.name}</td>
                      <td>{Math.round(it.massG)} g</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ================= TAB 5: SIMULASI STRUKTUR & AERODINAMIKA ================= */}
        {inspectorTab === 'sim' && (
          <>
            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">Simulasi Kekuatan Struktur Sayap</span>
                <button
                  className={`btn btn-sm ${displayMode === 'stress' ? 'btn-primary' : ''}`}
                  onClick={() => setDisplayMode('stress')}
                >
                  Heatmap 3D
                </button>
              </div>

              <SliderControl
                label="Beban Manuver (G-Load)"
                value={cfg.sim.gLoad}
                min={1}
                max={10}
                step={0.5}
                unit=" G"
                onChange={(v) => {
                  updateSim({ gLoad: v });
                  setDisplayMode('stress');
                }}
              />

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={cfg.sim.showWingFlex}
                  onChange={(e) => updateSim({ showWingFlex: e.target.checked })}
                  style={{ accentColor: '#e47e25' }}
                />
                Aktifkan Visual Wing Flex (Lendutan 3D)
              </label>

              <div className="metric-grid">
                <div className="metric-cell">
                  <span className="metric-k">Min Safety Factor</span>
                  <span
                    className="metric-v"
                    style={{
                      color: stress.status === 'SAFE' ? '#10b981' : stress.status === 'CAUTION' ? '#f59e0b' : '#ef4444',
                    }}
                  >
                    {stress.minSafetyFactor.toFixed(2)}×
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Defleksi Ujung Sayap</span>
                  <span className="metric-v">{stress.maxTipDeflectionMm.toFixed(1)} mm</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Root Bending Moment</span>
                  <span className="metric-v">{stress.rootMomentNm.toFixed(2)} Nm</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Beban Total ({cfg.sim.gLoad}G)</span>
                  <span className="metric-v">{((wb.totalMassG * cfg.sim.gLoad) / 1000).toFixed(2)} kgf</span>
                </div>
              </div>

              <svg
                viewBox="0 0 280 68"
                style={{ width: '100%', height: 68, background: 'var(--bg-input)', borderRadius: 5, border: '1px solid var(--border-subtle)' }}
              >
                <line x1="12" y1="54" x2="268" y2="54" stroke="var(--border-subtle)" strokeWidth="1" />
                <line x1="12" y1="16" x2="268" y2="16" stroke="rgba(239,68,68,0.45)" strokeDasharray="3,3" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2"
                  points={stress.samples
                    .map((s) => `${(12 + s.u * 256).toFixed(1)},${(54 - Math.min(1.2, s.stressRatio) * 36).toFixed(1)}`)
                    .join(' ')}
                />
                <text x="14" y="13" fontSize="8.5" fill="var(--text-secondary)" fontFamily="monospace">
                  Stress Ratio Root → Tip (Garis merah = 100% Yield)
                </text>
              </svg>

              <div className={`status-box ${stress.status === 'SAFE' ? 'safe' : stress.status === 'CAUTION' ? 'warn' : 'danger'}`}>
                {stress.advice}
              </div>
            </div>

            <div className="panel-section">
              <div className="section-header">
                <span className="section-title">
                  <Wind size={13} style={{ display: 'inline', marginRight: 5 }} />
                  Simulasi Aerodinamika (Lifting-Line)
                </span>
                <button
                  className={`btn btn-sm ${displayMode === 'aero' ? 'btn-primary' : ''}`}
                  onClick={() => setDisplayMode('aero')}
                >
                  Lift 3D
                </button>
              </div>

              <SliderControl
                label="Angle of Attack (AoA)"
                value={cfg.sim.aoaDeg}
                min={-4}
                max={16}
                step={0.5}
                unit="°"
                onChange={(v) => {
                  updateSim({ aoaDeg: v });
                  setDisplayMode('aero');
                }}
              />
              <SliderControl label="Airspeed (Kecepatan Udara)" value={cfg.sim.airspeedKmh} min={15} max={180} step={2} unit=" km/h" onChange={(v) => updateSim({ airspeedKmh: v })} />

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={cfg.sim.showStreamlines}
                  onChange={(e) => updateSim({ showStreamlines: e.target.checked })}
                  style={{ accentColor: '#e47e25' }}
                />
                Tampilkan Garis Aliran Udara (Streamlines)
              </label>

              <div className="metric-grid">
                <div className="metric-cell">
                  <span className="metric-k">Stall Speed (Vstall)</span>
                  <span className="metric-v">{aero.stallSpeedKmh.toFixed(1)} km/h</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Optimal Cruise</span>
                  <span className="metric-v">{aero.cruiseSpeedKmh.toFixed(1)} km/h</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">Glide Ratio (L/D)</span>
                  <span className="metric-v">{aero.glideRatioLD.toFixed(1)} : 1</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-k">CL / CD Total</span>
                  <span className="metric-v">
                    {aero.clTotal.toFixed(2)} / {aero.cdTotal.toFixed(3)}
                  </span>
                </div>
              </div>

              <svg
                viewBox="0 0 280 68"
                style={{ width: '100%', height: 68, background: 'var(--bg-input)', borderRadius: 5, border: '1px solid var(--border-subtle)' }}
              >
                <line x1="12" y1="56" x2="268" y2="56" stroke="var(--border-subtle)" strokeWidth="1" />
                {(() => {
                  const maxL = Math.max(1, ...aero.samples.map((s) => s.localLiftNPerM));
                  const pts = aero.samples
                    .map((s) => `${(12 + s.u * 256).toFixed(1)},${(56 - (s.localLiftNPerM / maxL) * 38).toFixed(1)}`)
                    .join(' ');
                  return <polyline fill="none" stroke="#0284c7" strokeWidth="2" points={pts} />;
                })()}
                <text x="14" y="13" fontSize="8.5" fill="var(--text-secondary)" fontFamily="monospace">
                  Spanwise Lift Distribution • Min Sink {aero.minSinkRateMs.toFixed(2)} m/s
                </text>
              </svg>

              <div className={`status-box ${aero.tipStallRisk === 'LOW' ? 'safe' : aero.tipStallRisk === 'MODERATE' ? 'warn' : 'danger'}`}>
                {aero.tipStallAdvice}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
