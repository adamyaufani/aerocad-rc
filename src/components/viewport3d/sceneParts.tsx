import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { getFuseDimsAtX } from '../../core/aero/weightAndBalance';
import { getFuselageStartX } from '../../core/geometry/fuselageShape';
import { getLandingGear } from '../../core/parts/structuralParts';
import type { MotorSize } from '../../core/hardware/componentSizes';
import { buildCanopyGeometry, buildPropellerGeometry, buildSpinnerGeometry } from './partsGeometry';

/** Reusable 3D scene pieces: propeller, landing gear, canopy, skin material, studio lighting. */
export const Propeller3D: React.FC<{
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
export const Rod: React.FC<{ a: THREE.Vector3; b: THREE.Vector3; r: number; color: string }> = ({ a, b, r, color }) => {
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

/** Streamlined Cessna-style wheel fairing (wheel pant) wrapping the upper half of a tire. */
const WheelPant: React.FC<{ pos: [number, number, number]; r: number; ghost?: boolean }> = ({ pos, r }) => (
  <group position={pos}>
    {/* Tire peeking cleanly below the fairing */}
    <mesh rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[r, r, r * 0.5, 28]} />
      <meshStandardMaterial color="#1f2328" roughness={0.85} />
    </mesh>
    {/* Elongated teardrop wheel pant */}
    <mesh position={[r * 0.12, r * 0.28, 0]} scale={[2.35, 1.02, 0.72]}>
      <sphereGeometry args={[r * 0.96, 20, 14]} />
      <meshPhysicalMaterial color="#f1f5f9" roughness={0.32} metalness={0.05} clearcoat={0.7} />
    </mesh>
    {/* Accent stripe on wheel pant */}
    <mesh position={[r * 0.14, r * 0.24, 0]} scale={[2.38, 0.22, 0.74]}>
      <sphereGeometry args={[r * 0.96, 18, 8]} />
      <meshStandardMaterial color="#e47e25" roughness={0.4} />
    </mesh>
  </group>
);

export const LandingGear3D: React.FC<{ gear: NonNullable<ReturnType<typeof getLandingGear>> }> = ({ gear }) => {
  const cfg = usePlaneStore((s) => s.config);
  const r = gear.wheelDia / 2;
  const axleY = gear.groundY + r;

  if (cfg.tricycleGear) {
    // Tricycle landing gear (Cessna 172 style): swept-back main gear behind CG + steerable nose gear
    const mainX = Math.max(gear.x + 35, cfg.wingOffsetX + cfg.rootChord * 0.42);
    const mainDims = getFuseDimsAtX(cfg, mainX);
    const mainBottomY = mainDims.zc - mainDims.h / 2 + 2;

    // Nose leg mounts on the body, behind the firewall when a motor box sits ahead of it
    const noseX = Math.max(26, getFuselageStartX(cfg) + 15, Math.min(cfg.noseLength * 0.32, gear.x - 40));
    const noseDims = getFuseDimsAtX(cfg, noseX);
    const noseBottomY = noseDims.zc - noseDims.h / 2 + 2;
    const rNose = r * 0.78;
    const noseAxleY = gear.groundY + rNose;

    const noseTop = new THREE.Vector3(noseX + 6, noseBottomY, 0);
    const noseAxle = new THREE.Vector3(noseX - 4, noseAxleY, 0);

    return (
      <group>
        {/* Main gear: spring-steel swept legs + wheel pants */}
        {([-1, 1] as const).map((s) => {
          const top = new THREE.Vector3(mainX - 10, mainBottomY, s * (mainDims.w * 0.36));
          const knee = new THREE.Vector3(mainX + 16, axleY, s * (gear.track / 2 - 4));
          const axleEnd = new THREE.Vector3(mainX + 16, axleY, s * (gear.track / 2 + r * 0.3));
          return (
            <group key={s}>
              <Rod a={top} b={knee} r={Math.max(2.6, gear.wireDia * 0.72)} color="#cbd5e1" />
              <Rod a={knee} b={axleEnd} r={gear.wireDia / 2} color="#9ca3af" />
              <WheelPant pos={[mainX + 16, axleY, s * (gear.track / 2 + r * 0.16)]} r={r} />
            </group>
          );
        })}

        {/* Nose gear: oleo strut + steerable nose wheel with fairing */}
        <Rod a={noseTop} b={noseAxle} r={Math.max(2.4, gear.wireDia * 0.65)} color="#cbd5e1" />
        <WheelPant pos={[noseX - 4, noseAxleY, 0]} r={rNose} />
      </group>
    );
  }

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
export const Canopy3D: React.FC<{ ghost: boolean }> = ({ ghost }) => {
  const cfg = usePlaneStore((s) => s.config);
  const isCessna = cfg.fuseProfile === 'cessna_cabin';

  const geo = useMemo(() => {
    const hasCabin = ['trainer', 'cessna172', 'aerobatic', 'glider', 'jet_edf'].includes(cfg.planeType) || isCessna;
    if (!hasCabin || cfg.hasTwinBoom) return null;
    const L = cfg.fuseLength;
    const top = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return { yTop: d.zc + d.h / 2, w: d.w, h: d.h };
    };

    if (isCessna) {
      // Flush wrap-around Cessna 172 front windshield sitting on the stepped cowl-to-roof ramp
      const nose = Math.min(cfg.noseLength, L * 0.45);
      const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
      const cowlEnd = Math.max(24, Math.min(nose * 0.78, wingStart - 42));
      const xStart = cowlEnd - 4;
      const xEnd = wingStart + 10;
      const len = Math.max(24, xEnd - xStart);
      return buildCanopyGeometry((t) => {
        const x = xStart + len * t;
        const f = top(x);
        // Slightly proud of the fuselage skin so it reads as flush tinted acrylic glass
        const bulge = Math.sin(Math.PI * t) * 4.5 + 1.8;
        return { x, yBase: f.yTop - f.h * 0.22, halfW: f.w * 0.46, h: f.h * 0.22 + bulge };
      });
    }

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
  }, [cfg, isCessna]);

  // Rear Omni-Vision window for Cessna 172 cabin profile
  const rearWinGeo = useMemo(() => {
    if (!isCessna || cfg.hasTwinBoom) return null;
    const L = cfg.fuseLength;
    const nose = Math.min(cfg.noseLength, L * 0.45);
    const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
    const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + cfg.rootChord * 0.88, L * 0.62));
    const rearStepEnd = Math.max(cabinEnd + 45, Math.min(cabinEnd + Math.max(68, cfg.rootChord * 0.44), L * 0.78));
    const xStart = cabinEnd - 6;
    const len = Math.max(24, rearStepEnd - xStart - 4);
    return buildCanopyGeometry((t) => {
      const x = xStart + len * t;
      const f = getFuseDimsAtX(cfg, x);
      const yTop = f.zc + f.h / 2;
      const bulge = Math.sin(Math.PI * t) * 3.2 + 1.4;
      return { x, yBase: yTop - f.h * 0.2, halfW: f.w * 0.43, h: f.h * 0.2 + bulge };
    });
  }, [cfg, isCessna]);

  useEffect(() => () => geo?.dispose(), [geo]);
  useEffect(() => () => rearWinGeo?.dispose(), [rearWinGeo]);
  if (!geo) return null;

  // Side cabin window dimensions (Cessna 172)
  const L = cfg.fuseLength;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
  const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + cfg.rootChord * 0.88, L * 0.62));
  const sideWinLen = Math.max(36, (cabinEnd - wingStart) * 0.82);
  const sideWinX = (wingStart + cabinEnd) / 2;
  const sideWinH = cfg.fuseHeight * 0.34;
  const sideWinY = cfg.fuseHeight * 0.22;
  const sideWinZ = cfg.fuseWidth / 2 + 0.8;

  const glassMat = (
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
  );

  return (
    <group>
      <mesh geometry={geo}>{glassMat}</mesh>
      {rearWinGeo && <mesh geometry={rearWinGeo}>{glassMat}</mesh>}
      {isCessna && !cfg.hasTwinBoom && ([-1, 1] as const).map((s) => (
        <mesh key={s} position={[sideWinX, sideWinY, s * sideWinZ]}>
          <boxGeometry args={[sideWinLen, sideWinH, 1.4]} />
          {glassMat}
        </mesh>
      ))}
    </group>
  );
};

/** Painted/laminated airframe skin: soft clearcoat sheen when solid, see-through ghost in X-Ray. */
export const SkinMaterial: React.FC<{ color?: string; ghost: boolean; ghostOpacity: number; vertexColors?: boolean }> = ({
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
export const StudioEnvironment: React.FC = () => (
  <Environment resolution={256} frames={1} environmentIntensity={0.55}>
    <Lightformer form="rect" intensity={2.2} position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[12, 6, 1]} />
    <Lightformer form="rect" intensity={1.1} position={[-6, 1.5, 4]} rotation={[0, -Math.PI / 3, 0]} scale={[8, 2, 1]} />
    <Lightformer form="rect" intensity={1.1} position={[6, 1.5, -4]} rotation={[0, (2 * Math.PI) / 3, 0]} scale={[8, 2, 1]} />
    <Lightformer form="ring" color="#ffd7b0" intensity={1.6} position={[0, 3, -9]} scale={4} />
  </Environment>
);
