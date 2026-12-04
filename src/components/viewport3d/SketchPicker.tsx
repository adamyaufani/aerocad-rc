import React, { useRef, useState } from 'react';
import * as THREE from 'three';
import type { RootState } from '@react-three/fiber';
import { usePlaneStore } from '../../store/usePlaneStore';
import { snapAxis, toView, viewBasis, viewLabel } from '../../core/sketch';
import type { SketchSheet, SketchView } from '../../core/types';

type GetThree = () => RootState;

/** Camera right/up snapped to signed world axes, and how squarely the camera looks along one. */
function cameraView(camera: THREE.Camera): { view: SketchView; squareness: number } {
  const r = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const u = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const right = snapAxis(r);
  const up = snapAxis(u, [right]);
  const view = { right, up };
  const toward = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  return { view, squareness: toward.dot(viewBasis(view).D) };
}

/**
 * Transparent layer over the 3D canvas while "Gambar Area" is on: drag a box, and the box (projected
 * onto the plane through the orbit target, square to the nearest axis view) opens a new sketch sheet.
 */
export const SketchPicker: React.FC<{ getThree: React.RefObject<GetThree | null> }> = ({ getThree }) => {
  const openSketch = usePlaneStore((s) => s.openSketch);
  const setSketchPick = usePlaneStore((s) => s.setSketchPick);
  const sheets = usePlaneStore((s) => s.config.sketches);
  const layer = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const local = (e: React.PointerEvent) => {
    const r = layer.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const finish = (box: { x0: number; y0: number; x1: number; y1: number }) => {
    const get = getThree.current;
    if (!get || Math.abs(box.x1 - box.x0) < 8 || Math.abs(box.y1 - box.y0) < 8) return;
    const { camera, gl, controls } = get();
    const { view } = cameraView(camera);
    const { D } = viewBasis(view);
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? new THREE.Vector3(0, 0, 0);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(D, target);
    const canvas = gl.domElement.getBoundingClientRect();
    const own = layer.current!.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    const pts: [number, number][] = [];
    for (const [x, y] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
      const ndc = new THREE.Vector2(
        ((x + own.left - canvas.left) / canvas.width) * 2 - 1,
        -((y + own.top - canvas.top) / canvas.height) * 2 + 1
      );
      ray.setFromCamera(ndc, camera);
      const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
      if (!hit) return;
      const [a, b] = toView(hit, view);
      pts.push([a, b]);
    }
    const as = pts.map((p) => p[0]);
    const bs = pts.map((p) => p[1]);
    const n = (sheets?.length ?? 0) + 1;
    const sheet: SketchSheet = {
      id: `sk_${Date.now().toString(36)}`,
      name: `Sketsa ${n} (${viewLabel(view)})`,
      view,
      region: [Math.min(...as), Math.min(...bs), Math.max(...as), Math.max(...bs)].map((v) => Math.round(v)) as SketchSheet['region'],
      items: [],
    };
    openSketch(sheet);
  };

  const cam = getThree.current?.().camera;
  const squareness = cam ? cameraView(cam).squareness : 1;

  return (
    <div
      ref={layer}
      className="sketch-pick-layer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        const p = local(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = local(e);
        setDrag({ ...drag, x1: p.x, y1: p.y });
      }}
      onPointerUp={() => {
        if (drag) finish(drag);
        setDrag(null);
      }}
      onKeyDown={(e) => e.key === 'Escape' && setSketchPick(false)}
      tabIndex={-1}
    >
      <div className="sketch-pick-hint">
        Seret kotak di area yang mau digambar.{' '}
        {squareness < 0.97 ? (
          <strong style={{ color: 'var(--warn)' }}>Pakai tampilan SIDE / TOP / FRONT (ORTHO) supaya pas.</strong>
        ) : (
          <span>Tampilan lurus ✓</span>
        )}{' '}
        <button className="btn btn-sm" onClick={() => setSketchPick(false)} onPointerDown={(e) => e.stopPropagation()}>
          Batal
        </button>
      </div>
      {drag && (
        <div
          className="sketch-pick-box"
          style={{
            left: Math.min(drag.x0, drag.x1),
            top: Math.min(drag.y0, drag.y1),
            width: Math.abs(drag.x1 - drag.x0),
            height: Math.abs(drag.y1 - drag.y0),
          }}
        />
      )}
    </div>
  );
};

/** HUD menu of saved sketch sheets. */
export const SketchMenu: React.FC = () => {
  const sheets = usePlaneStore((s) => s.config.sketches) ?? [];
  const sketchPick = usePlaneStore((s) => s.sketchPick);
  const setSketchPick = usePlaneStore((s) => s.setSketchPick);
  const openSketch = usePlaneStore((s) => s.openSketch);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={`hud-cam-btn ${sketchPick ? 'active' : ''}`}
        onClick={() => setSketchPick(!sketchPick)}
        title="Gambar langsung: seret kotak di area 3D, lalu gambar di tampilan 2D-nya"
      >
        ✏️ GAMBAR
      </button>
      {sheets.length > 0 && (
        <div style={{ position: 'relative' }}>
          <button className={`hud-cam-btn ${open ? 'active' : ''}`} onClick={() => setOpen(!open)} title="Buka sketsa tersimpan">
            SKETSA ({sheets.length}) ▾
          </button>
          {open && (
            <div className="sketch-menu">
              {sheets.map((s) => (
                <button
                  key={s.id}
                  className="sketch-menu-item"
                  onClick={() => {
                    setOpen(false);
                    openSketch(s);
                  }}
                >
                  <span>{s.name}</span>
                  <span className="mono" style={{ color: 'var(--text-muted)' }}>
                    {s.items.length} item
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
};
