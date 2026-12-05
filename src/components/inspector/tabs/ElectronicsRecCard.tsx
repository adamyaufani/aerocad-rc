import React, { useMemo, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { balanceBattery } from '../../../core/balance';
import { buildRecommendationPatches } from '../../../core/hardware/applyRecommendation';
import {
  batteryMaxContinuousA,
  deriveFlyingStyle,
  recommendElectronics,
} from '../../../core/hardware/recommend';
import type { ControlSurfaceRole, FlyingStyle } from '../../../core/hardware/electronicsDb';
import { usePlaneStore } from '../../../store/usePlaneStore';

const STYLE_LABELS: Record<FlyingStyle, string> = {
  trainer: 'Trainer / Skala',
  sport: 'Sport',
  aerobatic: 'Aerobatik / 3D',
  fpv_efficiency: 'FPV / Efisiensi',
  edf_jet: 'Jet EDF',
};

const SURFACE_ROLE_LABELS: Record<ControlSurfaceRole, string> = {
  aileron: 'Aileron',
  elevon: 'Elevon',
  flap: 'Flap',
  elevator: 'Elevator',
  rudder: 'Rudder',
  steering: 'Kemudi Hidung',
};

export const ElectronicsRecCard: React.FC = () => {
  const {
    config: cfg,
    updatePropulsion,
    updateBattery,
    updateElectronics,
    updateConfig,
  } = usePlaneStore();

  const [styleOverride, setStyleOverride] = useState<FlyingStyle | 'auto'>('auto');
  const [ignoreCurrentBattery, setIgnoreCurrentBattery] = useState(false);
  const [applied, setApplied] = useState(false);

  const derivedStyle = useMemo(() => deriveFlyingStyle(cfg), [cfg]);

  const rec = useMemo(
    () =>
      recommendElectronics(cfg, {
        ...(styleOverride === 'auto' ? {} : { flyingStyle: styleOverride }),
        ignoreCurrentBattery,
      }),
    [cfg, styleOverride, ignoreCurrentBattery],
  );

  const battContinuousA = batteryMaxContinuousA(rec.battery);
  const battPct = Math.round((rec.battery.weightG.typical / Math.max(rec.auwG, 1)) * 100);

  const handleApply = () => {
    const patches = buildRecommendationPatches(cfg, rec);
    updatePropulsion(patches.propulsion);
    updateBattery(patches.battery);
    updateElectronics(patches.electronics);
    updateConfig(patches.config);

    // Re-trim battery X position so CG stays inside the safe band after weight changes
    const updatedCfg = usePlaneStore.getState().config;
    const balanced = balanceBattery(updatedCfg);
    if (balanced.battery.posX !== updatedCfg.battery.posX) {
      updateBattery({ posX: balanced.battery.posX });
    }

    setApplied(true);
    window.setTimeout(() => setApplied(false), 1800);
  };

  return (
    <div className="panel-section">
      <div className="section-header">
        <span className="section-title">
          <Sparkles size={12} style={{ display: 'inline', marginRight: 5 }} />
          Rekomendasi Elektronik
        </span>
        <span className="section-sub mono">
          AUW ~{Math.round(rec.auwG)} g • T/W {rec.estThrustToWeight.toFixed(2)}
        </span>
      </div>

      {/* Optional flying-style override & battery preference */}
      <div className="select-row">
        <label>Gaya Terbang</label>
        <select
          className="cad-select"
          style={{ maxWidth: 195 }}
          value={styleOverride}
          onChange={(e) => setStyleOverride(e.target.value as FlyingStyle | 'auto')}
        >
          <option value="auto">Otomatis ({STYLE_LABELS[derivedStyle]})</option>
          {(Object.keys(STYLE_LABELS) as FlyingStyle[]).map((st) => (
            <option key={st} value={st}>
              {STYLE_LABELS[st]}
            </option>
          ))}
        </select>
      </div>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 11.5,
          color: 'var(--text-secondary)',
          marginBottom: 8,
          cursor: 'pointer',
        }}
      >
        <input
          type="checkbox"
          checked={ignoreCurrentBattery}
          onChange={(e) => setIgnoreCurrentBattery(e.target.checked)}
          style={{ accentColor: 'var(--accent)' }}
        />
        Abaikan kimia &amp; jumlah sel baterai saat ini
      </label>

      {/* Core power-train recommendation */}
      <div className="spar-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="metric-grid">
          <div className="metric-cell">
            <span className="metric-k">Berat Rangka</span>
            <span className="metric-v">{Math.round(rec.airframeMassG)} g</span>
          </div>
          <div className="metric-cell">
            <span className="metric-k">Est. AUW</span>
            <span className="metric-v">{Math.round(rec.auwG)} g</span>
          </div>
        </div>

        <table className="mass-table" style={{ marginTop: 2 }}>
          <tbody>
            <tr>
              <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                Motor{rec.motorCount > 1 ? ` (×${rec.motorCount})` : ''}
              </td>
              <td style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 600 }}>{rec.motor.label}</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                  {rec.motor.sizeClass} • dorong {rec.motor.thrustG.min}–{rec.motor.thrustG.max} g • maks{' '}
                  {rec.motor.maxCurrentA.max} A • {rec.motor.weightG.typical} g
                </div>
              </td>
            </tr>
            <tr>
              <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                {rec.prop.fanDiaMm !== undefined ? 'Kipas EDF' : 'Baling-Baling'}
              </td>
              <td style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 600 }}>{rec.prop.label}</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                  {rec.prop.fanDiaMm !== undefined
                    ? `Ø ${rec.prop.fanDiaMm} mm • ${rec.prop.blades} bilah`
                    : `Ø ${rec.prop.diameterMm?.typical ?? 0} mm • ${rec.prop.blades} bilah`}
                </div>
              </td>
            </tr>
            <tr>
              <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                ESC{rec.motorCount > 1 ? ` (×${rec.motorCount})` : ''}
              </td>
              <td style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 600 }}>
                  {rec.esc.label} ({rec.esc.sizeClass})
                </div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                  {rec.esc.cellsS.join('/')}S • BEC {rec.esc.bec} • {rec.esc.weightG.typical} g
                </div>
              </td>
            </tr>
            <tr>
              <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>Baterai</td>
              <td style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 600 }}>{rec.battery.label}</div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                  {rec.battery.capacityMah.typical} mAh • kontinu {battContinuousA.toFixed(0)} A •{' '}
                  {rec.battery.weightG.typical} g ({battPct}% AUW)
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Servo breakdown */}
      <div className="spar-card">
        <div className="section-header" style={{ marginBottom: 4 }}>
          <span style={{ fontSize: 11.5, fontWeight: 600 }}>
            Servo ({rec.totalServoCount} buah)
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            Utama: {rec.servos.label}
          </span>
        </div>
        <table className="mass-table">
          <tbody>
            {rec.servoBreakdown.map((s) => (
              <tr key={s.role}>
                <td style={{ color: 'var(--text-secondary)' }}>
                  {SURFACE_ROLE_LABELS[s.role]} (×{s.servoCount})
                </td>
                <td style={{ textAlign: 'right' }}>
                  <span>{s.servo.label}</span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginLeft: 5 }}>
                    (min {s.requiredTorqueKgCm.toFixed(1)} kg·cm)
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* FPV kit (shown when active for flying wings / FPV builds) */}
      {rec.fpv && (
        <div className="spar-card">
          <div className="section-header" style={{ marginBottom: 4 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600 }}>Paket FPV</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              ~{rec.fpv.totalWeightG.typical} g
            </span>
          </div>
          <table className="mass-table">
            <tbody>
              <tr>
                <td style={{ color: 'var(--text-secondary)' }}>FC</td>
                <td style={{ textAlign: 'right' }}>
                  {rec.fpv.fc.label}{' '}
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    ({rec.fpv.fc.weightG.typical} g)
                  </span>
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-secondary)' }}>VTX</td>
                <td style={{ textAlign: 'right' }}>
                  {rec.fpv.vtx.label}{' '}
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    ({rec.fpv.vtx.sizeClass} • {rec.fpv.vtx.weightG.typical} g)
                  </span>
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-secondary)' }}>Kamera</td>
                <td style={{ textAlign: 'right' }}>
                  {rec.fpv.camera.label}{' '}
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    ({rec.fpv.camera.weightG.typical} g)
                  </span>
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-secondary)' }}>Receiver</td>
                <td style={{ textAlign: 'right' }}>
                  {rec.fpv.rx.label}{' '}
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    ({rec.fpv.rx.weightG.typical} g)
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Indonesian engineering notes */}
      {rec.notes.length > 0 && (
        <ul
          style={{
            margin: '4px 0 10px',
            paddingLeft: 16,
            fontSize: 11,
            color: 'var(--text-secondary)',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
          }}
        >
          {rec.notes.map((note, idx) => (
            <li key={idx}>{note}</li>
          ))}
        </ul>
      )}

      <button
        type="button"
        className="btn btn-primary"
        style={{ width: '100%', justifyContent: 'center' }}
        onClick={handleApply}
      >
        {applied ? (
          <>
            <Check size={14} />
            Berat Komponen Diterapkan
          </>
        ) : (
          <>
            <Sparkles size={14} />
            Terapkan Berat Rekomendasi ke Desain
          </>
        )}
      </button>
    </div>
  );
};
