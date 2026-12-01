import React, { useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../../../store/usePlaneStore';
import { SavedDesignsPanel } from '../SavedDesignsPanel';
import { PRESET_LIST } from '../../../store/presets';
import { SHEET_MATERIALS, SKIN_MATERIALS } from '../../../core/materials/materials';
import { BUILD_STYLE_INFO, getBuildStyle } from '../../../core/buildStyle';
import type { MaterialId } from '../../../core/types';

export const AirframeTab: React.FC = () => {
  const {
    config: cfg,
    loadPreset,
    setBuildStyle,
    scaleAircraft,
    updateMaterials,
  } = usePlaneStore();
  const [targetWsInput, setTargetWsInput] = useState<string>('');

  return (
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
          <span className="section-title">Pilih Tipe Pesawat ({PRESET_LIST.length} Preset)</span>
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
  );
};
