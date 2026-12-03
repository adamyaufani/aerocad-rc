import React from 'react';
import { getMotorSize } from '../../../core/hardware/componentSizes';
import { getAutoMotorBoxMm, getCessnaStations, isCessnaKit, setCessnaNoseLength } from '../../../core/geometry/fuselageShape';
import type { PropulsionMode } from '../../../core/types';
import { SliderControl } from '../controls';
import { usePlaneStore } from '../../../store/usePlaneStore';

export const FuselageTab: React.FC = () => {
  const {
    config: cfg,
    updateConfig,
    updatePropulsion,
  } = usePlaneStore();

  return (
    <>
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Fuselage & Formers</span>
        </div>
        <SliderControl label="Panjang Fuselage" value={cfg.fuseLength} min={280} max={1800} step={10} unit=" mm" onChange={(v) => updateConfig({ fuseLength: v })} />
        <SliderControl label="Lebar Fuselage" value={cfg.fuseWidth} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseWidth: v })} />
        <SliderControl label="Tinggi Fuselage" value={cfg.fuseHeight} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseHeight: v })} />
        <SliderControl label="Panjang Nose" value={cfg.noseLength} min={60} max={380} step={5} unit=" mm" onChange={(v) =>
            cfg.fuseProfile === 'cessna_cabin' ? updateConfig(setCessnaNoseLength(cfg, v)) : updateConfig({ noseLength: v })
          }
        />
        {isCessnaKit(cfg) && cfg.propulsion.mode === 'single_tractor' && (
          <SliderControl
            label="Motor Box (untuk cowl custom; 0 = tanpa)"
            value={cfg.motorBoxMm ?? getAutoMotorBoxMm(cfg)}
            min={0}
            max={Math.max(20, Math.round(getCessnaStations(cfg).cowlEnd - 20))}
            step={1}
            unit=" mm"
            onChange={(v) => updateConfig({ motorBoxMm: v })}
          />
        )}
        <SliderControl label="Jumlah Formers" value={cfg.formerCount} min={4} max={14} step={1} unit=" pcs" onChange={(v) => updateConfig({ formerCount: v })} />
        <SliderControl label="Tail Taper" value={cfg.tailTaper} min={0.18} max={0.75} step={0.02} onChange={(v) => updateConfig({ tailTaper: v })} />
        <SliderControl label="Ukuran Cowling" value={cfg.noseCowlScale ?? 0.48} min={0.4} max={0.95} step={0.01} onChange={(v) => updateConfig({ noseCowlScale: v })} />
        <SliderControl label="Tail Upsweep" value={cfg.tailUpsweep ?? 0.36} min={0} max={1} step={0.02} onChange={(v) => updateConfig({ tailUpsweep: v })} />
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
        <div className="select-row">
          <label>Profil Bodi (Samping)</label>
          <div className="pill-group" style={{ width: 190 }}>
            {(['standard', 'cessna_cabin'] as const).map((pf) => (
              <button
                key={pf}
                className={`pill-btn ${(cfg.fuseProfile ?? 'standard') === pf ? 'active' : ''}`}
                onClick={() => updateConfig({ fuseProfile: pf })}
              >
                {pf === 'standard' ? 'Standard' : 'Cessna Cabin'}
              </button>
            ))}
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', marginTop: 4 }}>
          <input
            type="checkbox"
            checked={Boolean(cfg.tricycleGear)}
            onChange={(e) => updateConfig({ tricycleGear: e.target.checked })}
            style={{ accentColor: '#e47e25' }}
          />
          Tricycle Gear + Wheel Pants (Roda Hidung)
        </label>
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
  );
};
