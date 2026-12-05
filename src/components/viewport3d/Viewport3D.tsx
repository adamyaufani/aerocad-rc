import React, { useEffect, useRef } from 'react';
import { Canvas, type RootState } from '@react-three/fiber';
import { OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { AircraftScene, type Viewport3DProps } from './AircraftScene';
import { PartInspectorCard } from './PartInspectorCard';
import { PartVisibilityMenu } from './PartVisibilityMenu';
import { SketchMenu, SketchPicker } from './SketchPicker';
import { SketchEditor } from '../sketch/SketchEditor';

export const Viewport3D: React.FC<Viewport3DProps> = (props) => {
  const {
    config,
    displayMode,
    isOrtho,
    autoRotate,
    showCG,
    showGrid,
    showBattery,
    showElectronics,
    setDisplayMode,
    toggleOrtho,
    toggleAutoRotate,
    setShowCG,
    setShowGrid,
    setShowBattery,
    setShowElectronics,
    selectedPartId,
    setSelectedPartId,
    togglePartHidden,
    showAllParts,
    triggerCameraView,
    sketchPick,
    sketchDraft,
  } = usePlaneStore();
  const getThree = useRef<(() => RootState) | null>(null);

  // Keyboard shortcuts: H hides the selected part, Shift+H shows all hidden parts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' && !e.shiftKey && selectedPartId) {
        e.preventDefault();
        togglePartHidden(selectedPartId);
      } else if (e.key === 'H' || (e.key === 'h' && e.shiftKey)) {
        e.preventDefault();
        showAllParts();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedPartId, togglePartHidden, showAllParts]);

  return (
    <div className="viewport-wrap">
      <Canvas
        dpr={[1, 2]}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={() => setSelectedPartId(null)}
        onCreated={(state) => {
          getThree.current = state.get;
        }}
      >
        {isOrtho ? (
          <OrthographicCamera makeDefault near={-4000} far={12000} zoom={0.45} />
        ) : (
          <PerspectiveCamera makeDefault fov={38} near={2} far={16000} />
        )}
        <AircraftScene {...props} />
      </Canvas>

      {sketchPick && <SketchPicker getThree={getThree} />}

      {/* Top-Left Navigation Hint */}
      <div className="hud-top-left">
        <div className="hud-pill">
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Orbit:</strong> Drag
          </span>
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Pan:</strong> Right-Drag
          </span>
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Zoom:</strong> Scroll
          </span>
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Pilih:</strong> Klik Part
          </span>
        </div>
        <PartInspectorCard wb={props.wb} />
      </div>

      {/* Top-Right Quick Camera Preset Bar + 360 Spin */}
      <div className="hud-cam-bar">
        {(['iso', 'top', 'front', 'right', 'rear'] as const).map((v) => (
          <button
            key={v}
            className="hud-cam-btn"
            onClick={() => triggerCameraView(v)}
            title={`Switch to ${v.toUpperCase()} view`}
          >
            {v === 'right' ? 'SIDE' : v.toUpperCase()}
          </button>
        ))}
        <div className="hud-divider" />
        <button
          className={`hud-cam-btn ${autoRotate ? 'active' : ''}`}
          onClick={toggleAutoRotate}
          title="Auto-rotate 360°"
        >
          360°
        </button>
        <button
          className={`hud-cam-btn ${isOrtho ? 'active' : ''}`}
          onClick={toggleOrtho}
          title="Toggle Perspective / Orthographic Camera"
        >
          {isOrtho ? 'ORTHO' : 'PERSP'}
        </button>
        <div className="hud-divider" />
        <PartVisibilityMenu />
        <div className="hud-divider" />
        <SketchMenu />
      </div>

      {/* Stress / Aero Legend HUD */}
      {displayMode === 'stress' && (
        <div className="hud-legend">
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            Structural Stress ({config.sim.gLoad}G) — SF {props.stress.minSafetyFactor.toFixed(1)}×
          </div>
          <div className="heatmap-bar" />
          <div
            className="mono"
            style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--text-secondary)' }}
          >
            <span>Aman</span>
            <span>Defleksi: {props.stress.maxTipDeflectionMm.toFixed(1)}mm</span>
            <span>Kritis</span>
          </div>
        </div>
      )}

      {displayMode === 'aero' && (
        <div className="hud-legend">
          <div style={{ fontWeight: 600, color: '#0284c7' }}>
            Aero Lift Distribution (AoA {config.sim.aoaDeg}° @ {config.sim.airspeedKmh} km/h)
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            CL: {props.aero.clTotal.toFixed(2)} • L/D: {props.aero.glideRatioLD.toFixed(1)} • Vstall:{' '}
            {props.aero.stallSpeedKmh.toFixed(0)} km/h
          </div>
        </div>
      )}

      {/* Bottom Fusion-style Display Toolbar */}
      <div className="hud-bottom-bar">
        {(
          [
            ['xray', 'X-Ray'],
            ['solid', 'Solid'],
            ['skeleton', 'Skeleton'],
            ['stress', 'Stress Sim'],
            ['aero', 'Aero Sim'],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            className={`seg-btn ${displayMode === mode ? 'active' : ''}`}
            onClick={() => setDisplayMode(mode)}
          >
            {label}
          </button>
        ))}

        <div className="hud-divider" />

        <label className="hud-check">
          <input type="checkbox" checked={showCG} onChange={(e) => setShowCG(e.target.checked)} />
          CG
        </label>
        <label className="hud-check">
          <input type="checkbox" checked={showBattery} onChange={(e) => setShowBattery(e.target.checked)} />
          Bat
        </label>
        <label className="hud-check">
          <input type="checkbox" checked={showElectronics} onChange={(e) => setShowElectronics(e.target.checked)} />
          Elec
        </label>
        <label className="hud-check">
          <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
          Grid
        </label>
      </div>

      {sketchDraft && <SketchEditor />}
    </div>
  );
};
