import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  ContactShadows,
  Edges,
  Environment,
  Lightformer,
  GizmoHelper,
  GizmoViewcube,
  Grid,
  Line,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { usePlaneStore } from '../../store/usePlaneStore';
import { getMaterial } from '../../core/materials/materials';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import {
  getFuseDimsAtX,
  getFuselagePodLength,
  getWingBaseZ,
  type WeightBalanceResult,
} from '../../core/aero/weightAndBalance';
import type { WingStressResult } from '../../core/structure/wingStress';
import type { AeroSimResult } from '../../core/aero/aerodynamics';
import {
  airfoilPointToWorld,
  getTipBlendStartU,
  getWingStation3D,
  stressToRGB,
  type AircraftMeshes,
} from '../../core/geometry/aircraftGeometry';
import { RIB_FOIL_POINTS, getLandingGear } from '../../core/parts/structuralParts';
import { getBuildStyle } from '../../core/buildStyle';
import { getLiIonCellLayout } from '../../core/aero/battery';
import {
  getEscSize,
  getMotorSize,
  getServoSize,
  getVtxSize,
  getWingServoFit,
  type MotorSize,
} from '../../core/hardware/componentSizes';
import { buildCanopyGeometry, buildPropellerGeometry, buildSpinnerGeometry } from './partsGeometry';

interface Viewport3DProps {
  meshes: AircraftMeshes;
  wb: WeightBalanceResult;
  stress: WingStressResult;
  aero: AeroSimResult;
}

const CameraRig: React.FC<{ centerX: number; span: number }> = ({ centerX, span }) => {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const getThree = useThree((s) => s.get);
  const activeCamera = useThree((s) => s.camera);
  const cameraCommand = usePlaneStore((s) => s.cameraCommand);
  const isOrtho = usePlaneStore((s) => s.isOrtho);
  const autoRotate = usePlaneStore((s) => s.autoRotate);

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
      enableDamping
      dampingFactor={0.08}
      autoRotate={autoRotate}
      autoRotateSpeed={1.8}
      minDistance={120}
      maxDistance={8000}
    />
  );
};

const Propeller3D: React.FC<{
  position: [number, number, number];
  diaMm: number;
  motor: MotorSize;
  direction?: 1 | -1;
}> = ({ position, diaMm, motor, direction = 1 }) => {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (ref.current) {
      ref.current.rotation.x += delta * 14 * direction;
    }
  });

  const bellR = motor.diaMm / 2;
  const mountLen = motor.lengthMm * 0.3;
  const bellLen = motor.lengthMm - mountLen;
  // Spinner at least covers the bell, like a real backplate sized to the motor
  const spinnerR = Math.max(THREE.MathUtils.clamp(diaMm * 0.075, 13, 30), bellR * 0.95);
  const propGeo = useMemo(() => buildPropellerGeometry(diaMm, spinnerR * 0.55), [diaMm, spinnerR]);
  const spinnerGeo = useMemo(() => buildSpinnerGeometry(spinnerR), [spinnerR]);
  useEffect(() => () => propGeo.dispose(), [propGeo]);
  useEffect(() => () => spinnerGeo.dispose(), [spinnerGeo]);

  return (
    <group position={position}>
      {/* Brushless outrunner: stator mount + rotating bell, flush to firewall at x=0 */}
      <mesh rotation={[0, 0, Math.PI / 2]} position={[-mountLen / 2, 0, 0]}>
        <cylinderGeometry args={[bellR * 0.85, bellR * 0.92, mountLen, 28]} />
        <meshStandardMaterial color="#2a2f37" metalness={0.7} roughness={0.35} />
      </mesh>
      <mesh rotation={[0, 0, Math.PI / 2]} position={[-mountLen - bellLen / 2, 0, 0]}>
        <cylinderGeometry args={[bellR, bellR, bellLen, 32]} />
        <meshPhysicalMaterial color="#9aa3ad" metalness={0.9} roughness={0.28} clearcoat={0.4} />
      </mesh>
      {/* Spinning group: ogive spinner + twisted two-blade prop (mirrored for counter-rotation) */}
      <group ref={ref} position={[-motor.lengthMm - 1, 0, 0]} scale={[1, 1, direction]}>
        <mesh geometry={spinnerGeo}>
          <meshPhysicalMaterial color="#e47e25" metalness={0.25} roughness={0.3} clearcoat={0.8} clearcoatRoughness={0.15} />
        </mesh>
        <mesh geometry={propGeo} position={[-spinnerR * 0.45, 0, 0]}>
          <meshPhysicalMaterial
            color="#1b1f25"
            roughness={0.38}
            metalness={0.05}
            clearcoat={0.6}
            clearcoatRoughness={0.3}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh rotation={[0, Math.PI / 2, 0]} position={[-spinnerR * 0.45, 0, 0]}>
          <ringGeometry args={[spinnerR, diaMm / 2, 48]} />
          <meshBasicMaterial color="#e47e25" transparent opacity={0.05} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </group>
    </group>
  );
};

/** Cylinder between two points (wire legs, axles). */
const Rod: React.FC<{ a: THREE.Vector3; b: THREE.Vector3; r: number; color: string }> = ({ a, b, r, color }) => {
  const dir = new THREE.Vector3().subVectors(b, a);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  return (
    <mesh position={mid} quaternion={quat}>
      <cylinderGeometry args={[r, r, dir.length(), 10]} />
      <meshStandardMaterial color={color} metalness={0.8} roughness={0.3} />
    </mesh>
  );
};

const LandingGear3D: React.FC<{ gear: NonNullable<ReturnType<typeof getLandingGear>> }> = ({ gear }) => {
  const r = gear.wheelDia / 2;
  const axleY = gear.groundY + r;
  return (
    <group>
      {([-1, 1] as const).map((s) => {
        const top = new THREE.Vector3(gear.x, gear.bottomY, s * (gear.plateW / 2 - 7));
        const knee = new THREE.Vector3(gear.x - 6, axleY, s * (gear.track / 2 - 6));
        const axleEnd = new THREE.Vector3(gear.x - 6, axleY, s * (gear.track / 2 + r * 0.45));
        return (
          <group key={s}>
            <Rod a={top} b={knee} r={gear.wireDia / 2} color="#9ca3af" />
            <Rod a={knee} b={axleEnd} r={gear.wireDia / 2} color="#9ca3af" />
            <mesh position={[gear.x - 6, axleY, s * (gear.track / 2 + r * 0.2)]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[r, r, r * 0.55, 28]} />
              <meshStandardMaterial color="#1f2328" roughness={0.85} />
            </mesh>
            <mesh position={[gear.x - 6, axleY, s * (gear.track / 2 + r * 0.2)]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[r * 0.42, r * 0.42, r * 0.6, 20]} />
              <meshStandardMaterial color="#d1d5db" metalness={0.4} roughness={0.4} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};

/** Tinted canopy / windshield on top of the fuselage for cabin-style airframes. */
const Canopy3D: React.FC<{ ghost: boolean }> = ({ ghost }) => {
  const cfg = usePlaneStore((s) => s.config);
  const geo = useMemo(() => {
    const hasCabin = ['trainer', 'aerobatic', 'glider', 'jet_edf'].includes(cfg.planeType);
    if (!hasCabin || cfg.hasTwinBoom) return null;
    const L = cfg.fuseLength;
    const top = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return { yTop: d.zc + d.h / 2, w: d.w, h: d.h };
    };

    if (cfg.wingMount === 'high') {
      // Cabin windshield: rises from the nose deck and tucks under the wing leading edge
      const xEnd = cfg.wingOffsetX + cfg.rootChord * 0.12;
      const len = Math.min(cfg.noseLength * 0.85, L * 0.2, xEnd - 10);
      if (len < 30) return null;
      const xStart = xEnd - len;
      const hMax = Math.max(12, cfg.rootChord * 0.1);
      return buildCanopyGeometry((t) => {
        const x = xStart + len * t;
        const f = top(x);
        const p = Math.sin((Math.PI / 2) * Math.min(1, t / 0.85));
        return { x, yBase: f.yTop - f.h * 0.08, halfW: f.w * 0.37 * (0.55 + 0.45 * p), h: hMax * p };
      });
    }

    // Bubble canopy: teardrop, steeper windscreen, long tapering tail
    const xStart = cfg.noseLength * (cfg.planeType === 'jet_edf' ? 0.55 : 0.75);
    const len = Math.min(L * 0.3, Math.max(140, cfg.rootChord * 0.9));
    const hMax = Math.min(cfg.fuseHeight * 0.45, 60);
    return buildCanopyGeometry((t) => {
      const x = xStart + len * t;
      const f = top(x);
      const p = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.65))), 0.8);
      return { x, yBase: f.yTop - f.h * 0.08, halfW: f.w * 0.34 * Math.pow(p, 0.55), h: hMax * p };
    });
  }, [cfg]);
  useEffect(() => () => geo?.dispose(), [geo]);
  if (!geo) return null;

  return (
    <mesh geometry={geo}>
      <meshPhysicalMaterial
        color="#0c1724"
        roughness={0.06}
        metalness={0.3}
        clearcoat={1}
        clearcoatRoughness={0.04}
        transparent
        opacity={ghost ? 0.3 : 0.9}
        depthWrite={!ghost}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};

/** Painted/laminated airframe skin: soft clearcoat sheen when solid, see-through ghost in X-Ray. */
const SkinMaterial: React.FC<{ color?: string; ghost: boolean; ghostOpacity: number; vertexColors?: boolean }> = ({
  color,
  ghost,
  ghostOpacity,
  vertexColors,
}) => (
  <meshPhysicalMaterial
    color={color}
    vertexColors={vertexColors}
    transparent={ghost}
    opacity={ghost ? ghostOpacity : 1}
    depthWrite={!ghost}
    roughness={0.42}
    metalness={0}
    clearcoat={ghost ? 0 : 0.55}
    clearcoatRoughness={0.22}
    side={THREE.DoubleSide}
  />
);

/** Local studio environment (no network fetch): soft key, fill strips and a rim light for reflections. */
const StudioEnvironment: React.FC = () => (
  <Environment resolution={256} frames={1} environmentIntensity={0.55}>
    <Lightformer form="rect" intensity={2.2} position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[12, 6, 1]} />
    <Lightformer form="rect" intensity={1.1} position={[-6, 1.5, 4]} rotation={[0, -Math.PI / 3, 0]} scale={[8, 2, 1]} />
    <Lightformer form="rect" intensity={1.1} position={[6, 1.5, -4]} rotation={[0, (2 * Math.PI) / 3, 0]} scale={[8, 2, 1]} />
    <Lightformer form="ring" color="#ffd7b0" intensity={1.6} position={[0, 3, -9]} scale={4} />
  </Environment>
);

const AircraftScene: React.FC<Viewport3DProps> = ({ meshes, wb, stress, aero }) => {
  const cfg = usePlaneStore((s) => s.config);
  const displayMode = usePlaneStore((s) => s.displayMode);
  const theme = usePlaneStore((s) => s.theme);
  const showCG = usePlaneStore((s) => s.showCG);
  const showGrid = usePlaneStore((s) => s.showGrid);
  const showBattery = usePlaneStore((s) => s.showBattery);
  const showElectronics = usePlaneStore((s) => s.showElectronics);

  const isLight = theme === 'light';
  const skinMatSpec = getMaterial(cfg.materials.wingSkin);
  const ribMatSpec = getMaterial(cfg.materials.wingRibs);
  const fuseMatSpec = getMaterial(cfg.materials.fuselage);
  const fuseSkinSpec = getMaterial(cfg.materials.fuseSkin ?? cfg.materials.fuselage);
  const stripSpec = getMaterial('balsa_strip');
  const fwMatSpec = getMaterial(cfg.materials.firewall);
  const trayMatSpec = getMaterial(cfg.materials.batteryTray);
  const joinerMatSpec = getMaterial(cfg.materials.wingJoiner);
  const tailMatSpec = getMaterial(cfg.materials.tail);

  const showSkin = displayMode !== 'skeleton';
  const showInternal = displayMode !== 'solid';
  const isXray = displayMode === 'xray' || displayMode === 'aero';
  const isStress = displayMode === 'stress';
  const showSkinEdges = displayMode !== 'solid';
  const applyFlex = isStress && cfg.sim.showWingFlex;

  const foil = useMemo(() => generateAirfoil(cfg.airfoil, 18), [cfg.airfoil]);
  // Same sampling as the rib cut outlines, so spars sit exactly in their holes / notches
  const sparFoil = useMemo(() => generateAirfoil(cfg.airfoil, RIB_FOIL_POINTS), [cfg.airfoil]);

  const triggerCameraDirection = usePlaneStore((s) => s.triggerCameraDirection);
  const handleViewCubeClick = (e: ThreeEvent<MouseEvent>): null => {
    e.stopPropagation();
    const obj = e.object;
    // Face cube sits at the origin -> use the clicked face normal; edge/corner cubes -> their offset
    const dir =
      obj.position.lengthSq() < 1e-6 && e.face ? e.face.normal.clone() : obj.position.clone();
    if (dir.lengthSq() > 1e-6) triggerCameraDirection(dir.normalize().toArray() as [number, number, number]);
    return null;
  };

  // 3D Spar segments — sampled along the span so they follow wing flex & show the stress heatmap
  const sparSegments = useMemo(() => {
    const segs: {
      key: string;
      pos: [number, number, number];
      quat: THREE.Quaternion;
      length: number;
      shape: 'round' | 'square';
      sizeMm: number;
      heightMm: number;
      color: string;
    }[] = [];

    const upVec = new THREE.Vector3(0, 1, 0);
    const N = isStress ? 10 : 1;
    const uMax = Math.min(0.98, getTipBlendStartU(cfg));

    for (const sp of cfg.spars) {
      if (!sp.enabled) continue;
      const mat = getMaterial(sp.material);
      const fx = sp.posPercent / 100;
      const afInfo = getAirfoilMidAndHeightAt(sparFoil, fx);
      const mount = sp.mount ?? 'through';
      const capH = sp.shape === 'round' ? sp.sizeMm : sp.heightMm;
      // Section centre (chord fraction) — through: mid-camber; caps: flush under the skin line
      const fyAt = (chord: number) =>
        mount === 'top'
          ? afInfo.zUpper - capH / 2 / chord
          : mount === 'bottom'
            ? afInfo.zLower + capH / 2 / chord
            : afInfo.midZ;
      for (const side of [-1, 1] as const) {
        for (let k = 0; k < N; k++) {
          const ua = (k / N) * uMax;
          const ub = ((k + 1) / N) * uMax;
          const st0 = getWingStation3D(cfg, ua, side, stress, applyFlex);
          const st1 = getWingStation3D(cfg, ub, side, stress, applyFlex);
          const p0 = new THREE.Vector3(...airfoilPointToWorld(fx, fyAt(st0.chord), st0));
          const p1 = new THREE.Vector3(...airfoilPointToWorld(fx, fyAt(st1.chord), st1));
          const dir = new THREE.Vector3().subVectors(p1, p0);
          const len = dir.length();
          const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
          const quat = new THREE.Quaternion().setFromUnitVectors(upVec, dir.clone().normalize());
          let color = mat.colorHex;
          if (isStress) {
            const [r, g, b] = stressToRGB((st0.stressRatio + st1.stressRatio) / 2);
            color = `#${new THREE.Color(r, g, b).getHexString()}`;
          }
          segs.push({
            key: `${sp.id}_${side}_${k}`,
            pos: [mid.x, mid.y, mid.z],
            quat,
            // Small overlap hides seams between segments
            length: len + (N > 1 ? 1 : 0),
            shape: sp.shape,
            sizeMm: sp.sizeMm,
            heightMm: sp.heightMm,
            color,
          });
        }
      }
    }
    return segs;
  }, [cfg, sparFoil, stress, applyFlex, isStress]);

  // Control Surface (Aileron / Elevon) 3D Cut Outline on both wings — sampled so it follows flex & washout
  const controlSurfaceOutlines = useMemo(() => {
    if (!cfg.controlSurface.enabled) return [];
    const u0 = cfg.controlSurface.spanStartPct / 100;
    const u1 = Math.min(cfg.controlSurface.spanEndPct / 100, getTipBlendStartU(cfg));
    const cf = cfg.controlSurface.chordPct / 100;
    const af = getAirfoilMidAndHeightAt(foil, 1 - cf);
    const yLift = 1.5;
    const steps = 8;
    const lines: [number, number, number][][] = [];

    for (const side of [-1, 1] as const) {
      const hinge: [number, number, number][] = [];
      const te: [number, number, number][] = [];
      for (let k = 0; k <= steps; k++) {
        const u = u0 + ((u1 - u0) * k) / steps;
        const st = getWingStation3D(cfg, u, side, stress, applyFlex);
        const h = airfoilPointToWorld(1 - cf, af.zUpper, st);
        const t = airfoilPointToWorld(1, 0, st);
        hinge.push([h[0], h[1] + yLift, h[2]]);
        te.push([t[0], t[1] + yLift, t[2]]);
      }
      lines.push([...hinge, ...te.reverse(), hinge[0]]);
    }
    return lines;
  }, [cfg, foil, stress, applyFlex]);

  // Wing-mounted Aileron/Elevon Servo 3D positions
  const ailServoPositions = useMemo(() => {
    if (!cfg.electronics.aileronServos.enabled) return [];
    const u = cfg.electronics.aileronServos.spanPct / 100;
    const cf = cfg.electronics.aileronServos.chordPct / 100;
    const af = getAirfoilMidAndHeightAt(foil, cf);
    return ([-1, 1] as const).map((side) => {
      const st = getWingStation3D(cfg, u, side, stress, applyFlex);
      return {
        side,
        pos: [st.xLE + cf * st.chord, st.yBase + af.midZ * st.chord, st.z] as [number, number, number],
      };
    });
  }, [cfg, foil, stress, applyFlex]);

  // Aero Lift Distribution 3D Curve
  const liftCurves = useMemo(() => {
    if (displayMode !== 'aero') return null;
    const maxLift = Math.max(1, ...aero.samples.map((s) => s.localLiftNPerM));
    const curves: [number, number, number][][] = [];
    for (const side of [-1, 1] as const) {
      const pts: [number, number, number][] = [];
      for (const s of aero.samples) {
        const st = getWingStation3D(cfg, s.u, side, null, false);
        const liftH = (s.localLiftNPerM / maxLift) * 140;
        pts.push([st.xLE + st.chord * 0.25, st.yBase + 25 + liftH, st.z]);
      }
      curves.push(pts);
    }
    return curves;
  }, [displayMode, aero, cfg]);

  // Airflow Streamlines
  const streamlines = useMemo(() => {
    if (displayMode !== 'aero' || !cfg.sim.showStreamlines) return null;
    const lines: [number, number, number][][] = [];
    const aoaRad = (cfg.sim.aoaDeg * Math.PI) / 180;
    const spanFracs = [-0.85, -0.5, -0.2, 0.2, 0.5, 0.85];
    for (const sf of spanFracs) {
      const side = sf >= 0 ? 1 : -1;
      const st = getWingStation3D(cfg, Math.abs(sf), side, null, false);
      const pts: [number, number, number][] = [];
      for (let k = -2; k <= 8; k++) {
        const x = st.xLE - 140 + k * 70;
        const relX = (x - st.xLE) / Math.max(st.chord, 1);
        let dy = 0;
        if (relX >= -0.2 && relX <= 1.2) {
          dy =
            Math.sin(Math.min(1, Math.max(0, relX)) * Math.PI) * st.chord * 0.14 -
            Math.max(0, relX - 0.5) * Math.sin(aoaRad) * 90;
        } else if (relX > 1.2) {
          dy = -(relX - 0.5) * Math.sin(aoaRad) * 90;
        }
        pts.push([x, st.yBase + 16 + dy, st.z]);
      }
      lines.push(pts);
    }
    return lines;
  }, [displayMode, cfg]);

  const bat = wb.batteryMetrics;
  const motorSize = getMotorSize(cfg.propulsion.motorWeightG);
  const servoFit = getWingServoFit(cfg);
  const ailServo = servoFit.size;
  const tailServo = getServoSize(cfg.electronics.tailServos.weightG);
  const escSize = getEscSize(cfg.electronics.esc.weightG);
  const vtxSize = getVtxSize(cfg.electronics.vtx.weightG);
  const cellLayout = getLiIonCellLayout(cfg.battery);
  const fuseAtBat = getFuseDimsAtX(cfg, cfg.battery.posX);
  const batY = fuseAtBat.zc + cfg.battery.posZ;
  const wingY = getWingBaseZ(cfg);

  const twinNacelles = useMemo(() => {
    if (cfg.propulsion.mode !== 'twin_wing') return [];
    return ([-1, 1] as const).map((side) => {
      const st = getWingStation3D(cfg, cfg.propulsion.twinSpanRatio, side, stress, applyFlex);
      return { side, x: st.xLE - 24, y: st.yBase - 4, z: st.z };
    });
  }, [cfg, stress, applyFlex]);


  const cgColor =
    wb.cgStatus === 'SAFE' ? '#10b981' : wb.cgStatus === 'NOSE_HEAVY' ? '#f59e0b' : '#ef4444';

  const gear = getLandingGear(cfg);
  const floorY = gear ? gear.groundY : -cfg.fuseHeight * 0.9 - 30;
  const elec = cfg.electronics;

  return (
    <>
      <color attach="background" args={[isLight ? '#eef1f5' : '#14171b']} />
      <StudioEnvironment />
      <ambientLight intensity={isLight ? 0.3 : 0.15} />
      <hemisphereLight args={[isLight ? '#ffffff' : '#dce6f2', isLight ? '#cbd5e1' : '#1c2027', 0.25]} />
      <directionalLight position={[900, 1400, 1000]} intensity={1.0} />
      <directionalLight position={[-800, 500, -900]} intensity={0.45} color="#cfe0ff" />

      {/* Soft ground contact shadow — anchors the model in space */}
      <ContactShadows
        position={[cfg.fuseLength * 0.45, floorY + 0.5, 0]}
        scale={Math.max(cfg.wingspan, cfg.fuseLength) * 1.6}
        resolution={1024}
        far={Math.max(400, cfg.fuseHeight * 4 + cfg.vStabHeight * 2)}
        blur={2.4}
        opacity={isLight ? 0.35 : 0.6}
        color={isLight ? '#334155' : '#000000'}
      />

      <CameraRig centerX={cfg.fuseLength * 0.45} span={Math.max(cfg.wingspan, cfg.fuseLength)} />

      {/* CAD Reference Floor Grid */}
      {showGrid && (
        <Grid
          position={[cfg.fuseLength * 0.45, floorY, 0]}
          args={[3200, 3200]}
          cellSize={50}
          cellThickness={0.5}
          cellColor={isLight ? '#d5dce6' : '#252b34'}
          sectionSize={250}
          sectionThickness={1}
          sectionColor={isLight ? '#b2becd' : '#36404e'}
          fadeDistance={3600}
          fadeStrength={1.2}
        />
      )}

      {/* === WING SKIN === */}
      {showSkin && (
        <mesh geometry={meshes.wingSkin}>
          {isStress ? (
            <SkinMaterial vertexColors ghost ghostOpacity={0.55} />
          ) : (
            <SkinMaterial
              color={isLight && skinMatSpec.id.startsWith('polyfoam') ? '#cbd5e1' : skinMatSpec.colorHex}
              ghost={isXray}
              ghostOpacity={0.28}
            />
          )}
          {!isStress && showSkinEdges && <Edges threshold={24} color={isLight ? '#475569' : '#64748b'} />}
        </mesh>
      )}

      {/* === AILERON / ELEVON CUT LINES ON 3D WING === */}
      {controlSurfaceOutlines.map((pts, idx) => (
        <Line
          key={`cs_${idx}`}
          points={pts}
          color="#ef4444"
          lineWidth={1.8}
          dashed
          dashSize={8}
          gapSize={5}
        />
      ))}

      {/* === WING RIBS & PLYWOOD JOINER === */}
      {showInternal && (
        <>
          <mesh geometry={meshes.wingRibs}>
            <meshStandardMaterial color={ribMatSpec.colorHex} roughness={0.65} />
            <Edges threshold={25} color="#475569" />
          </mesh>
          <mesh geometry={meshes.wingJoiner}>
            <meshStandardMaterial color={joinerMatSpec.colorHex} roughness={0.6} />
          </mesh>
        </>
      )}

      {/* === BUILT-UP STRIP STOCK: LE / TE and fuselage longerons === */}
      {showInternal && meshes.wingStock && (
        <mesh geometry={meshes.wingStock}>
          <meshStandardMaterial color={stripSpec.colorHex} roughness={0.7} side={THREE.DoubleSide} />
        </mesh>
      )}
      {showInternal && meshes.longerons && (
        <mesh geometry={meshes.longerons}>
          <meshStandardMaterial color={stripSpec.colorHex} roughness={0.7} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* === WINGLETS === */}
      {meshes.winglets && (
        <mesh geometry={meshes.winglets}>
          <SkinMaterial
            color={isLight && tailMatSpec.id.startsWith('polyfoam') ? '#cbd5e1' : tailMatSpec.colorHex}
            ghost={isXray}
            ghostOpacity={0.5}
          />
          {showSkinEdges && <Edges threshold={25} color="#475569" />}
        </mesh>
      )}

      {/* === MULTI-SPARS === */}
      {showInternal &&
        sparSegments.map((sp) => (
          <mesh key={sp.key} position={sp.pos} quaternion={sp.quat}>
            {sp.shape === 'round' ? (
              <cylinderGeometry args={[sp.sizeMm / 2, sp.sizeMm / 2, sp.length, 12]} />
            ) : (
              <boxGeometry args={[sp.sizeMm, sp.length, sp.heightMm]} />
            )}
            <meshStandardMaterial color={sp.color} metalness={0.35} roughness={0.4} />
          </mesh>
        ))}

      {/* === FUSELAGE SKIN & INTERNAL FORMERS === */}
      {showSkin && (
        <mesh geometry={meshes.fuseSkin}>
          <SkinMaterial
            color={isLight && fuseSkinSpec.id.startsWith('polyfoam') ? '#cbd5e1' : fuseSkinSpec.colorHex}
            ghost={isXray || isStress}
            ghostOpacity={0.22}
          />
          {showSkinEdges && <Edges threshold={22} color={isLight ? '#475569' : '#64748b'} />}
        </mesh>
      )}

      {showInternal && (
        <>
          <mesh geometry={meshes.fuseFormers}>
            <meshStandardMaterial color={fuseMatSpec.colorHex} roughness={0.65} />
            <Edges threshold={25} color="#475569" />
          </mesh>
          <mesh geometry={meshes.firewall}>
            <meshStandardMaterial color={fwMatSpec.colorHex} roughness={0.55} />
            <Edges threshold={20} color="#78350f" />
          </mesh>
          <mesh geometry={meshes.batteryTray}>
            <meshStandardMaterial color={trayMatSpec.colorHex} roughness={0.6} />
            <Edges threshold={20} color="#78350f" />
          </mesh>
        </>
      )}

      {/* === CANOPY === */}
      {showSkin && <Canopy3D ghost={isXray || isStress} />}

      {/* === TAIL (EMPENNAGE) === */}
      {meshes.tailSkin && showSkin && (
        <mesh geometry={meshes.tailSkin}>
          <SkinMaterial
            color={
              getBuildStyle(cfg) === 'builtup'
                ? getMaterial('film_covering').colorHex
                : isLight && tailMatSpec.id.startsWith('polyfoam')
                  ? '#cbd5e1'
                  : tailMatSpec.colorHex
            }
            ghost={isXray}
            ghostOpacity={0.32}
          />
          {showSkinEdges && <Edges threshold={24} color="#475569" />}
        </mesh>
      )}
      {meshes.tailRibs && showInternal && (
        <mesh geometry={meshes.tailRibs}>
          <meshStandardMaterial color={ribMatSpec.colorHex} roughness={0.65} />
        </mesh>
      )}

      {/* === VERTICAL FIN(S): flat sheet, visible in every mode so the empennage never floats === */}
      {meshes.vStab && (
        <mesh geometry={meshes.vStab}>
          <SkinMaterial
            color={isLight && tailMatSpec.id.startsWith('polyfoam') ? '#cbd5e1' : tailMatSpec.colorHex}
            ghost={isXray}
            ghostOpacity={0.45}
          />
          {showSkinEdges && <Edges threshold={24} color={isLight ? '#475569' : '#94a3b8'} />}
        </mesh>
      )}

      {/* === TWIN CARBON BOOMS (wing -> fin root) === */}
      {meshes.booms && (
        <mesh geometry={meshes.booms}>
          <meshStandardMaterial
            color={isLight ? '#334155' : '#5b6675'}
            metalness={0.45}
            roughness={0.35}
          />
          <Edges threshold={40} color={isLight ? '#0f172a' : '#cbd5e1'} />
        </mesh>
      )}

      {/* === 3D BATTERY PACK === */}
      {showBattery && (
        <group position={[cfg.battery.posX, batY, 0]}>
          {cfg.battery.chemistry === 'lipo' ? (
            <mesh>
              <boxGeometry args={[bat.lengthMm, bat.heightMm, bat.widthMm]} />
              <meshStandardMaterial
                color={wb.batteryFits ? '#22c55e' : '#ef4444'}
                roughness={0.4}
                metalness={0.15}
                transparent={!wb.batteryFits}
                opacity={wb.batteryFits ? 0.88 : 0.72}
              />
              <Edges color={wb.batteryFits ? '#14532d' : '#ffffff'} />
            </mesh>
          ) : (
            <group>
              <mesh>
                <boxGeometry args={[bat.lengthMm, bat.heightMm, bat.widthMm]} />
                <meshStandardMaterial
                  color={wb.batteryFits ? '#0ea5e9' : '#ef4444'}
                  transparent
                  opacity={0.32}
                />
                <Edges color={wb.batteryFits ? '#0284c7' : '#ffffff'} />
              </mesh>
              {cellLayout?.cells.map((pos, ci) => (
                <mesh key={ci} position={pos} rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[cellLayout.diaMm / 2, cellLayout.diaMm / 2, cellLayout.lenMm, 18]} />
                  <meshStandardMaterial
                    color={cfg.battery.chemistry === 'liion_21700' ? '#10b981' : '#ec4899'}
                    metalness={0.25}
                    roughness={0.35}
                  />
                </mesh>
              ))}
            </group>
          )}
        </group>
      )}

      {/* === FULL 3D ELECTRONICS (WingForge ELEC style: Servos, ESC, VTX, FPV Cam) === */}
      {showElectronics && (
        <group>
          {/* Aileron / Elevon Servos in Wings (Blue) */}
          {ailServoPositions.map((s) => (
            <mesh key={`ail_srv_${s.side}`} position={s.pos}>
              {/* Lying flat in the wing: length chordwise, thickness vertical, height spanwise */}
              <boxGeometry args={[ailServo.lengthMm, ailServo.thickMm, ailServo.heightMm]} />
              <meshStandardMaterial color={servoFit.fits ? '#0ea5e9' : '#ef4444'} roughness={0.35} />
              <Edges color={servoFit.fits ? '#e0f2fe' : '#ffffff'} />
            </mesh>
          ))}

          {/* Tail Servos in Fuselage (Blue) */}
          {elec.tailServos.enabled && cfg.hasTail && (
            <group position={[elec.tailServos.posX, getFuseDimsAtX(cfg, elec.tailServos.posX).zc, 0]}>
              <mesh position={[0, 0, elec.tailServos.count >= 2 ? -(tailServo.thickMm / 2 + 3) : 0]}>
                <boxGeometry args={[tailServo.lengthMm, tailServo.heightMm, tailServo.thickMm]} />
                <meshStandardMaterial color="#0284c7" roughness={0.35} />
                <Edges color="#bae6fd" />
              </mesh>
              {elec.tailServos.count >= 2 && (
                <mesh position={[0, 0, tailServo.thickMm / 2 + 3]}>
                  <boxGeometry args={[tailServo.lengthMm, tailServo.heightMm, tailServo.thickMm]} />
                  <meshStandardMaterial color="#0284c7" roughness={0.35} />
                  <Edges color="#bae6fd" />
                </mesh>
              )}
            </group>
          )}

          {/* ESC Block (Teal) */}
          <mesh position={[elec.esc.posX, getFuseDimsAtX(cfg, elec.esc.posX).zc - 10, 0]}>
            <boxGeometry args={[escSize.lengthMm, escSize.thickMm, escSize.heightMm]} />
            <meshStandardMaterial color="#14b8a6" roughness={0.4} />
            <Edges color="#ccfbf1" />
          </mesh>

          {/* FPV VTX + Antenna (Orange-Red) */}
          {elec.vtx.enabled && (
            <group position={[elec.vtx.posX, getFuseDimsAtX(cfg, elec.vtx.posX).zc + 14, 0]}>
              <mesh>
                <boxGeometry args={[vtxSize.lengthMm, vtxSize.thickMm, vtxSize.heightMm]} />
                <meshStandardMaterial color="#f97316" roughness={0.35} />
                <Edges color="#ffedd5" />
              </mesh>
              {/* VTX Whip Antenna */}
              <mesh position={[0, vtxSize.thickMm / 2 + 25, 0]}>
                <cylinderGeometry args={[1.6, 1.6, 50, 8]} />
                <meshStandardMaterial color="#1e293b" />
              </mesh>
            </group>
          )}

          {/* FPV Nose Camera (Dark Cube + Lens Ring) */}
          {elec.fpvCam.enabled && (
            <group position={[elec.fpvCam.posX, getFuseDimsAtX(cfg, elec.fpvCam.posX).zc + 16, 0]}>
              <mesh>
                <boxGeometry args={[20, 19, 19]} />
                <meshStandardMaterial color="#1e293b" roughness={0.3} />
                <Edges color="#94a3b8" />
              </mesh>
              <mesh rotation={[0, 0, Math.PI / 2]} position={[-13, 0, 0]}>
                <cylinderGeometry args={[7, 7, 10, 16]} />
                <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.2} />
              </mesh>
            </group>
          )}
        </group>
      )}

      {/* === MAIN LANDING GEAR (wire legs + wheels) === */}
      {gear && <LandingGear3D gear={gear} />}

      {/* === PROPULSION === */}
      {cfg.propulsion.mode === 'single_tractor' && (
        <Propeller3D position={[0, getFuseDimsAtX(cfg, 0).zc, 0]} diaMm={cfg.propulsion.propDiaMm} motor={motorSize} />
      )}

      {cfg.propulsion.mode === 'single_pusher' && (() => {
        const podLen = getFuselagePodLength(cfg);
        const isDorsalPylon = cfg.hasTail && !cfg.hasTwinBoom;
        if (isDorsalPylon) {
          const pylonX = cfg.wingOffsetX + cfg.rootChord * 0.85;
          const pylonH = Math.max(36, cfg.propulsion.propDiaMm * 0.52 + 12);
          const motorY = wingY + pylonH;
          return (
            <group>
              {/* Dorsal Motor Pylon */}
              <mesh position={[pylonX - 10, wingY + pylonH / 2, 0]}>
                <boxGeometry args={[28, pylonH, 10]} />
                <meshStandardMaterial color={fwMatSpec.colorHex} roughness={0.55} />
              </mesh>
              <group position={[pylonX + 4, motorY, 0]} rotation={[0, Math.PI, 0]}>
                <Propeller3D position={[0, 0, 0]} diaMm={cfg.propulsion.propDiaMm} motor={motorSize} />
              </group>
            </group>
          );
        }
        const rearX = Math.max(podLen, cfg.hasTwinBoom ? podLen : cfg.wingOffsetX + cfg.rootChord + 4);
        const rearY = getFuseDimsAtX(cfg, podLen).zc;
        return (
          <group position={[rearX, rearY, 0]} rotation={[0, Math.PI, 0]}>
            <Propeller3D position={[0, 0, 0]} diaMm={cfg.propulsion.propDiaMm} motor={motorSize} />
          </group>
        );
      })()}

      {cfg.propulsion.mode === 'twin_wing' &&
        twinNacelles.map((nac) => (
          <group key={nac.side} position={[nac.x, nac.y, nac.z]}>
            <mesh rotation={[0, 0, Math.PI / 2]} position={[38, 0, 0]}>
              <cylinderGeometry args={[16, 14, 76, 16]} />
              <meshStandardMaterial color={fuseMatSpec.colorHex} roughness={0.5} />
              <Edges threshold={25} color="#475569" />
            </mesh>
            <Propeller3D position={[0, 0, 0]} diaMm={cfg.propulsion.propDiaMm} motor={motorSize} direction={nac.side} />
          </group>
        ))}

      {cfg.propulsion.mode === 'edf' && (
        <group position={[cfg.fuseLength * 0.65, getFuseDimsAtX(cfg, cfg.fuseLength * 0.65).zc, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry
              args={[cfg.propulsion.edfDiaMm / 2, cfg.propulsion.edfDiaMm * 0.44, cfg.fuseLength * 0.64, 24, 1, true]}
            />
            <meshStandardMaterial color="#38bdf8" transparent opacity={0.28} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[cfg.propulsion.edfDiaMm / 2 + 2, cfg.propulsion.edfDiaMm / 2 + 2, 46, 24]} />
            <meshStandardMaterial color="#1f2937" metalness={0.5} roughness={0.35} />
          </mesh>
          <mesh rotation={[0, 0, -Math.PI / 2]} position={[cfg.fuseLength * 0.35, 0, 0]}>
            <coneGeometry args={[cfg.propulsion.edfDiaMm * 0.38, 65, 20]} />
            <meshBasicMaterial color="#f97316" transparent opacity={0.4} />
          </mesh>
        </group>
      )}

      {/* === CG MARKER & SAFE CG TARGET ZONE === */}
      {showCG && (
        <group>
          <mesh position={[(wb.targetCgMinX + wb.targetCgMaxX) / 2, wingY + 28, 0]}>
            <boxGeometry
              args={[Math.max(4, wb.targetCgMaxX - wb.targetCgMinX), 6, Math.min(cfg.wingspan * 0.25, 220)]}
            />
            <meshBasicMaterial color="#10b981" transparent opacity={0.42} />
          </mesh>
          <mesh position={[wb.actualCgX, wingY + 28, 0]}>
            <sphereGeometry args={[12, 20, 20]} />
            <meshStandardMaterial color={cgColor} emissive={cgColor} emissiveIntensity={0.45} />
          </mesh>
          <Line
            points={[
              [wb.actualCgX, floorY, 0],
              [wb.actualCgX, wingY + 70, 0],
            ]}
            color={cgColor}
            lineWidth={1.6}
            dashed
            dashSize={8}
            gapSize={5}
          />
        </group>
      )}

      {/* === AERO OVERLAYS === */}
      {liftCurves &&
        liftCurves.map((pts, idx) => <Line key={`lift_${idx}`} points={pts} color="#0284c7" lineWidth={2.6} />)}

      {streamlines &&
        streamlines.map((pts, idx) => (
          <Line key={`flow_${idx}`} points={pts} color="#3b82f6" lineWidth={1.2} transparent opacity={0.55} />
        ))}

      {/* Fusion 360 Interactive ViewCube (aircraft axes: nose at -X, tail at +X) */}
      <GizmoHelper alignment="top-right" margin={[62, 62]}>
        <GizmoViewcube
          faces={['Rear', 'Front', 'Top', 'Bottom', 'Right', 'Left']}
          color={isLight ? '#e2e8f0' : '#262c36'}
          strokeColor={isLight ? '#94a3b8' : '#4b5563'}
          textColor={isLight ? '#0f172a' : '#eef1f5'}
          hoverColor="#e47e25"
          opacity={0.95}
          onClick={handleViewCubeClick}
        />
      </GizmoHelper>
    </>
  );
};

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
    triggerCameraView,
  } = usePlaneStore();

  return (
    <div className="viewport-wrap">
      <Canvas dpr={[1, 2]} gl={{ antialias: true, preserveDrawingBuffer: true }}>
        {isOrtho ? (
          <OrthographicCamera makeDefault near={-4000} far={12000} zoom={0.45} />
        ) : (
          <PerspectiveCamera makeDefault fov={38} near={2} far={16000} />
        )}
        <AircraftScene {...props} />
      </Canvas>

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
        </div>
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
    </div>
  );
};
