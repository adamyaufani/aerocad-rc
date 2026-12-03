import React from 'react';
import { FLAP_MAX_DEG } from '../../../core/aero/aerodynamics';
import { getFlapSpanU } from '../../../core/geometry/stations';
import { Wind } from 'lucide-react';
import { SliderControl } from '../controls';
import type { WeightBalanceResult } from '../../../core/aero/weightAndBalance';
import type { WingStressResult } from '../../../core/structure/wingStress';
import type { AeroSimResult } from '../../../core/aero/aerodynamics';
import { usePlaneStore } from '../../../store/usePlaneStore';

export const SimTab: React.FC<{ wb: WeightBalanceResult; stress: WingStressResult; aero: AeroSimResult }> = ({ wb, stress, aero }) => {
  const {
    config: cfg,
    displayMode,
    setDisplayMode,
    updateSim,
    controlInput,
    setControlInput,
    resetControlInput,
  } = usePlaneStore();

  const isTailless = !cfg.hasTail;

  return (
    <>
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Uji Gerak Control Surface (3D)</span>
          <button className="btn btn-sm" onClick={resetControlInput}>
            Center (0°)
          </button>
        </div>
        <SliderControl
          label={isTailless ? 'Roll (Elevon Mix)' : 'Roll (Aileron)'}
          value={Math.round(controlInput.roll * 25)}
          min={-25}
          max={25}
          step={1}
          unit="°"
          onChange={(v) => setControlInput({ roll: v / 25 })}
        />
        <SliderControl
          label={isTailless ? 'Pitch (Elevon Mix)' : 'Pitch (Elevator)'}
          value={Math.round(controlInput.pitch * 25)}
          min={-25}
          max={25}
          step={1}
          unit="°"
          onChange={(v) => setControlInput({ pitch: v / 25 })}
        />
        {cfg.vStabHeight > 20 && (
          <SliderControl
            label="Yaw (Rudder)"
            value={Math.round(controlInput.yaw * 28)}
            min={-28}
            max={28}
            step={1}
            unit="°"
            onChange={(v) => setControlInput({ yaw: v / 28 })}
          />
        )}
        {getFlapSpanU(cfg) && (
          <SliderControl
            label="Flap (turun)"
            value={Math.round(controlInput.flap * FLAP_MAX_DEG)}
            min={0}
            max={FLAP_MAX_DEG}
            step={5}
            unit="°"
            onChange={(v) => setControlInput({ flap: v / FLAP_MAX_DEG })}
          />
        )}
      </div>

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
          {aero.stallSpeedFlapKmh != null && (
            <div className="metric-cell">
              <span className="metric-k">Vstall Flap Penuh ({FLAP_MAX_DEG}°)</span>
              <span className="metric-v">{aero.stallSpeedFlapKmh.toFixed(1)} km/h</span>
            </div>
          )}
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
  );
};
