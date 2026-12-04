import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { usePlaneStore } from '../../store/usePlaneStore';

/** Orbit controls + camera presets / ViewCube directions. */
export const CameraRig: React.FC<{ centerX: number; span: number }> = ({ centerX, span }) => {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const getThree = useThree((s) => s.get);
  const activeCamera = useThree((s) => s.camera);
  const cameraCommand = usePlaneStore((s) => s.cameraCommand);
  const isOrtho = usePlaneStore((s) => s.isOrtho);
  const autoRotate = usePlaneStore((s) => s.autoRotate);
  const sketchPick = usePlaneStore((s) => s.sketchPick);

  useEffect(() => {
    // Read the camera imperatively (not a render-time value) so the effect may mutate it.
    const camera = getThree().camera;
    const dist = Math.max(span, 900) * 1.45;
    const target = new THREE.Vector3(centerX, 20, 0);
    const pos = new THREE.Vector3();

    if (cameraCommand.dir) {
      // ViewCube: arbitrary face / edge / corner direction in world space
      const d = new THREE.Vector3(...cameraCommand.dir).normalize();
      // Avoid a degenerate look-at when looking straight down/up the Y axis
      if (Math.abs(d.y) > 0.999) d.z += 0.0015;
      pos.copy(target).addScaledVector(d.normalize(), dist);
    } else {
      switch (cameraCommand.view) {
        case 'top':
          pos.set(centerX, dist, 0.1);
          break;
        case 'front':
          pos.set(centerX - dist, 30, 0);
          break;
        case 'right':
          pos.set(centerX, 30, dist);
          break;
        case 'rear':
          pos.set(centerX + dist * 0.72, dist * 0.42, dist * 0.72);
          break;
        case 'iso':
        default:
          pos.set(centerX - dist * 0.65, dist * 0.48, dist * 0.78);
          break;
      }
    }

    camera.up.set(0, 1, 0);
    camera.position.copy(pos);
    camera.lookAt(target);
    if (camera instanceof THREE.OrthographicCamera) {
      camera.zoom = Math.max(0.2, 600 / Math.max(span, 800));
    }
    camera.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.copy(target);
      controlsRef.current.update();
    }
  }, [cameraCommand, isOrtho, centerX, span, getThree, activeCamera]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      // Dragging a sketch box must not orbit the camera
      enabled={!sketchPick}
      enableDamping
      dampingFactor={0.08}
      autoRotate={autoRotate}
      autoRotateSpeed={1.8}
      minDistance={120}
      maxDistance={8000}
    />
  );
};
