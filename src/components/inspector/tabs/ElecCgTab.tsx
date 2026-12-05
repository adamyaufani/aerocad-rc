import React from 'react';
import { Cpu } from 'lucide-react';
import { BATTERY_PRESETS } from '../../../core/aero/battery';
import { getEscSize, getServoSize } from '../../../core/hardware/componentSizes';
import { getWingServoBay } from '../../../core/parts/structuralParts';
import type { BatteryChemistry } from '../../../core/types';
import { SliderControl } from '../controls';
import type { WeightBalanceResult } from '../../../core/aero/weightAndBalance';
import { usePlaneStore } from '../../../store/usePlaneStore';
import { ElectronicsRecCard } from './ElectronicsRecCard';

export const ElecCgTab: React.FC<{ wb: WeightBalanceResult }> = ({ wb }) => {
  const {
    config: cfg,
    updateElectronics,
    updateBattery,
  } = usePlaneStore();
  const cgTrackMin = 0;
  const cgTrackMax = 55;
  const clampPct = (v: number) => Math.max(0, Math.min(100, ((v - cgTrackMin) / (cgTrackMax - cgTrackMin)) * 100));
  const safeLeftPct = clampPct(wb.targetCgMinPercent);
  const safeWidthPct = Math.max(4, clampPct(wb.targetCgMaxPercent) - safeLeftPct);
  const actualMarkerPct = clampPct(wb.actualCgPercentMac);
  const cgColor =
    wb.cgStatus === 'SAFE' ? '#10b981' : wb.cgStatus === 'NOSE_HEAVY' ? '#f59e0b' : '#ef4444';

  return (
    <>
      <ElectronicsRecCard />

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
            const bay = getWingServoBay(cfg);
            const sz = bay?.size ?? getServoSize(cfg.electronics.aileronServos.weightG);
            const ok = !bay || (bay.fitsSpan && bay.fitsHeight);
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
                <div className="mono" style={{ fontSize: 11, margin: '-2px 0 8px', color: ok ? 'var(--text-secondary)' : '#ef4444' }}>
                  {sz.className} • {sz.lengthMm}×{sz.thickMm}×{sz.heightMm} mm
                  {bay && (
                    <>
                      <br />
                      Bay R{bay.ribIn}–R{bay.ribOut} @ {Math.round(bay.uc * 100)}% • lebar {bay.bayWidthMm.toFixed(0)} mm
                      {bay.fitsSpan ? '' : ` — terlalu sempit (perlu ≥ ${(sz.heightMm + 4).toFixed(0)} mm)`}
                      <br />
                      ruang tinggi {bay.headroomMm.toFixed(1)} mm
                      {bay.fitsHeight ? ' • muat' : ` — TIDAK muat (servo ${sz.thickMm} mm)`}
                    </>
                  )}
                </div>
              </>
            );
          })()}
          {cfg.electronics.aileronServos.enabled && (
            <SliderControl
              label="Posisi Span Servo Sayap (di-snap ke tengah bay rib)"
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
  );
};
