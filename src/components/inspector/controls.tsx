import React from 'react';
import { usePlaneStore } from '../../store/usePlaneStore';
import { generateAirfoil, generateWingAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import type { AirfoilId } from '../../core/types';

export const SliderControl: React.FC<{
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

export const MiniAirfoilThumb: React.FC<{ id: AirfoilId; active: boolean }> = ({ id, active }) => {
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

export const AirfoilMiniPreview: React.FC = () => {
  const cfg = usePlaneStore((s) => s.config);
  const foil = generateWingAirfoil(cfg, 30);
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
