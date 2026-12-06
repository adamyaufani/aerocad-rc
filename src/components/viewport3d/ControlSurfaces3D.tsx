import React, { useMemo } from 'react';
import { FLAP_MAX_DEG } from '../../core/aero/aerodynamics';
import * as THREE from 'three';
import { Edges } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import { airfoilPointToWorld, getWingStation3D } from '../../core/geometry/aircraftGeometry';
import { getWingSurfaceZones } from '../../core/geometry/stations';
import { getTailFrame, getTailHinges } from '../../core/geometry/tailPlanform';
import { getFuseDimsAtX } from '../../core/geometry/fuselageShape';
import { getServoSize } from '../../core/hardware/componentSizes';
import { getTailServoX, getWingServoBays, getWingServoCentres } from '../../core/parts/structuralParts';
import type { WingStressResult } from '../../core/structure/wingStress';

/** Simple cylindrical rod between two 3D points (pushrods, servo horns, control horns). */
const LinkageRod: React.FC<{ a: THREE.Vector3; b: THREE.Vector3; r: number; color: string }> = ({ a, b, r, color }) => {
  const { pos, quat, len } = useMemo(() => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const l = Math.max(0.5, dir.length());
    return {
      pos: new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5),
      quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
      len: l,
    };
  }, [a, b]);
  return (
    <mesh position={pos} quaternion={quat}>
      <cylinderGeometry args={[r, r, len, 8]} />
      <meshStandardMaterial color={color} metalness={0.3} roughness={0.4} />
    </mesh>
  );
};

/**
 * Helper: renders a hinged 3D control surface flap pivoting around the line from `h0` to `h1`.
 * The flap extends aft by `chordMm` along `aftDir` and has thickness `thickMm`, rotated by `angleDeg`
 * around the hinge axis (h1 - h0).
 */
const HingedFlap: React.FC<{
  h0: THREE.Vector3;
  h1: THREE.Vector3;
  aftDir: THREE.Vector3;
  chordMm: number;
  thickMm: number;
  angleDeg: number;
  active: boolean;
}> = ({ h0, h1, aftDir, chordMm, thickMm, angleDeg, active }) => {
  const { pos, quat, spanLen } = useMemo(() => {
    const mid = new THREE.Vector3().addVectors(h0, h1).multiplyScalar(0.5);
    const axisZ = new THREE.Vector3().subVectors(h1, h0);
    const len = Math.max(4, axisZ.length());
    axisZ.normalize();
    // Orthonormal frame: local +Z = hinge axis, local +X = aft direction, local +Y = normal
    const axisY = new THREE.Vector3().crossVectors(axisZ, aftDir).normalize();
    const axisX = new THREE.Vector3().crossVectors(axisY, axisZ).normalize();
    const rotMat = new THREE.Matrix4().makeBasis(axisX, axisY, axisZ);
    const q = new THREE.Quaternion().setFromRotationMatrix(rotMat);
    const deflect = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (angleDeg * Math.PI) / 180);
    q.multiply(deflect);
    return { pos: mid, quat: q, spanLen: len };
  }, [h0, h1, aftDir, angleDeg]);

  return (
    <group position={pos} quaternion={quat}>
      <mesh position={[chordMm / 2, 0, 0]}>
        <boxGeometry args={[chordMm, thickMm, spanLen]} />
        <meshStandardMaterial
          color={active ? '#f97316' : '#ef4444'}
          emissive={active ? '#ea580c' : '#000000'}
          emissiveIntensity={active ? 0.35 : 0}
          transparent
          opacity={active ? 0.86 : 0.38}
          roughness={0.45}
        />
        <Edges color={active ? '#fff7ed' : '#fca5a5'} />
      </mesh>
    </group>
  );
};

/**
 * Interactive 3D Control Surfaces (Ailerons / Elevons, Elevator, Rudder) that deflect live
 * in response to Roll / Pitch / Yaw inputs from the Sim tab.
 */
export const ControlSurfaces3D: React.FC<{ stress: WingStressResult; applyFlex: boolean }> = ({
  stress,
  applyFlex,
}) => {
  const cfg = usePlaneStore((s) => s.config);
  const showElectronics = usePlaneStore((s) => s.showElectronics);
  const { roll, pitch, yaw, flap } = usePlaneStore((s) => s.controlInput);
  const foil = useMemo(() => generateAirfoil(cfg.airfoil, 18), [cfg.airfoil]);

  const anyActive = Math.abs(roll) > 0.01 || Math.abs(pitch) > 0.01 || Math.abs(yaw) > 0.01 || flap > 0.01;
  // Only render the 3D flap geometry when deflected (or always show subtle flaps when any control is moved)
  // Ailerons / elevons and flaps (flaps: both sides trailing edge down together)
  const ailerons = useMemo(() => {
    return getWingSurfaceZones(cfg).flatMap(({ kind, u0, u1, chordPct }) => {
    const cf = chordPct / 100;
    const af = getAirfoilMidAndHeightAt(foil, 1 - cf);

    return ([-1, 1] as const).map((side) => {
      const st0 = getWingStation3D(cfg, u0, side, stress, applyFlex);
      const st1 = getWingStation3D(cfg, u1, side, stress, applyFlex);
      const p0 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, af.midZ, st0));
      const p1 = new THREE.Vector3(...airfoilPointToWorld(1 - cf, af.midZ, st1));
      // Keep hinge axis consistently pointing +Z so positive rotation deflects TE down on both wings
      const h0 = side === 1 ? p0 : p1;
      const h1 = side === 1 ? p1 : p0;
      const avgChord = ((st0.chord + st1.chord) / 2) * cf;
      const thick = Math.max(3, Math.min(8, af.thickness * ((st0.chord + st1.chord) / 2) * 0.65));
      // Tailless aircraft use elevon mixing (pitch + roll); tailed aircraft use differential ailerons
      const deg =
        kind === 'flap' ? -flap * FLAP_MAX_DEG : cfg.hasTail ? side * roll * 25 : Math.max(-28, Math.min(28, (-pitch + side * roll) * 24));
      return { key: `${kind}_${side}`, kind, side, h0, h1, chordMm: avgChord, thickMm: thick, deg };
    });
    });
  }, [cfg, foil, stress, applyFlex, roll, pitch, flap]);

  // Wing servo horn -> pushrod -> control horn linkages (live kinematics with deflection)
  const wingLinkages = useMemo(() => {
    if (!showElectronics) return [];
    const bays = getWingServoBays(cfg);
    const out: { key: string; servoBase: THREE.Vector3; servoTip: THREE.Vector3; hornBase: THREE.Vector3; hornTip: THREE.Vector3 }[] = [];
    for (const bay of bays) {
      const centres = getWingServoCentres(cfg, bay);
      for (let idx = 0; idx < centres.length; idx++) {
        const sc = centres[idx];
        const side = sc.z >= 0 ? 1 : -1;
        const surf = ailerons.find((a) => a.kind === bay.kind && a.side === side);
        if (!surf) continue;
        // Project servo span z onto the hinge line segment h0..h1
        const hz = Math.max(Math.min(surf.h0.z, surf.h1.z), Math.min(Math.max(surf.h0.z, surf.h1.z), sc.z));
        const t = Math.abs(surf.h1.z - surf.h0.z) > 1e-3 ? (hz - surf.h0.z) / (surf.h1.z - surf.h0.z) : 0.5;
        const hingePt = new THREE.Vector3().lerpVectors(surf.h0, surf.h1, t);
        const rad = (surf.deg * Math.PI) / 180;
        const hornLen = 14;
        const hornOff = 8;
        // Control horn sticks down from the flap, rotating around +Z with surface deflection
        const hxLocal = hornOff;
        const hyLocal = -hornLen;
        const hornTip = new THREE.Vector3(
          hingePt.x + hxLocal * Math.cos(rad) - hyLocal * Math.sin(rad),
          hingePt.y + hxLocal * Math.sin(rad) + hyLocal * Math.cos(rad),
          hingePt.z
        );
        const hornBase = new THREE.Vector3(
          hingePt.x + hornOff * Math.cos(rad),
          hingePt.y + hornOff * Math.sin(rad),
          hingePt.z
        );
        const servoBase = new THREE.Vector3(sc.x, sc.y - 3, sc.z);
        const servoTip = new THREE.Vector3(
          servoBase.x - hornLen * Math.sin(rad),
          servoBase.y - hornLen * Math.cos(rad),
          servoBase.z
        );
        out.push({ key: `link_${bay.kind}_${side}_${idx}`, servoBase, servoTip, hornBase, hornTip });
      }
    }
    return out;
  }, [cfg, showElectronics, ailerons]);

  const tail = useMemo(() => getTailFrame(cfg), [cfg]);

  const hinges = useMemo(() => getTailHinges(cfg), [cfg]);
  const elevHingeX = hinges.xElev;
  const elevChord = Math.max(8, tail.L - elevHingeX);
  const elevHalf = Math.max(20, tail.hHalf * 0.92);

  const rudMidV = (hinges.rudVMin + hinges.rudVMax) / 2;
  const rudChord = hinges.rudChordAt(rudMidV);
  const rudY0 = tail.hZ + (hinges.single ? hinges.rudBottom : hinges.rudFloor);
  const rudHingeY0 = tail.hZ + hinges.rudVMin;
  const rudHingeY1 = tail.hZ + hinges.rudVMax;
  // Elevator halves either side of the rudder gap (one span when there is no gap)
  const elevSpans = useMemo<[number, number][]>(
    () => (hinges.notchHalf > 0 ? [[-elevHalf, -hinges.notchHalf], [hinges.notchHalf, elevHalf]] : [[-elevHalf, elevHalf]]),
    [hinges.notchHalf, elevHalf]
  );
  const finZs = tail.finZ;

  // Tail servo horn -> pushrod -> elevator/rudder control horn linkages
  const tailLinkages = useMemo(() => {
    if (!showElectronics || !cfg.electronics.tailServos.enabled) return [];
    const out: { key: string; servoBase: THREE.Vector3; servoTip: THREE.Vector3; hornBase: THREE.Vector3; hornTip: THREE.Vector3 }[] = [];
    const ts = cfg.electronics.tailServos;
    const sv = getServoSize(ts.weightG);
    const sx = getTailServoX(cfg);
    const sy = getFuseDimsAtX(cfg, sx).zc;
    const hornLen = 13;

    // 1. Elevator linkage (pitch)
    if (tail.hasStab && elevSpans.length > 0) {
      const zServo = ts.count >= 2 ? -(sv.thickMm / 2 + 3) : 0;
      const [z0, z1] = elevSpans[0];
      const zHorn = Math.abs(z0) < Math.abs(z1) ? z0 - (z0 < 0 ? 10 : -10) : (z0 + z1) / 2;
      const pRad = (-pitch * 25 * Math.PI) / 180;
      const servoBase = new THREE.Vector3(sx, sy + sv.heightMm * 0.4, zServo);
      const servoTip = new THREE.Vector3(
        servoBase.x - hornLen * Math.sin(pRad),
        servoBase.y + hornLen * Math.cos(pRad),
        servoBase.z
      );
      const hornOff = 8;
      const hornBase = new THREE.Vector3(
        elevHingeX + hornOff * Math.cos(pRad),
        tail.hY + hornOff * Math.sin(pRad),
        zHorn
      );
      const hornTip = new THREE.Vector3(
        elevHingeX + hornOff * Math.cos(pRad) - hornLen * Math.sin(pRad),
        tail.hY + hornOff * Math.sin(pRad) + hornLen * Math.cos(pRad),
        zHorn
      );
      out.push({ key: 'link_elev', servoBase, servoTip, hornBase, hornTip });
    }

    // 2. Rudder linkage (yaw) on single-fin or tailless centre-fin aircraft
    if (tail.hasFin && hinges.hasRudder && finZs.length === 1) {
      const zOff = finZs[0];
      const zServo = ts.count >= 2 ? sv.thickMm / 2 + 3 : 0;
      const yRad = (yaw * 28 * Math.PI) / 180;
      const servoBase = new THREE.Vector3(sx, sy + sv.heightMm * 0.4, zServo);
      const servoTip = new THREE.Vector3(
        servoBase.x - hornLen * Math.sin(yRad),
        servoBase.y + hornLen * 0.25,
        servoBase.z + hornLen * Math.cos(yRad)
      );
      const rudMidV2 = (hinges.rudVMin + hinges.rudVMax) * 0.35;
      const hingeX = hinges.rudHingeAt(rudMidV2) + hinges.gap / 2;
      const hornY = tail.hZ + rudMidV2;
      const hornOff = 8;
      const hornBase = new THREE.Vector3(
        hingeX + hornOff * Math.cos(yRad),
        hornY,
        zOff + hornOff * Math.sin(yRad)
      );
      const hornTip = new THREE.Vector3(
        hingeX + hornOff * Math.cos(yRad) - hornLen * Math.sin(yRad),
        hornY,
        zOff + hornOff * Math.sin(yRad) + hornLen * Math.cos(yRad)
      );
      out.push({ key: 'link_rud', servoBase, servoTip, hornBase, hornTip });
    }

    return out;
  }, [showElectronics, cfg, tail, elevSpans, elevHingeX, pitch, hinges, finZs, yaw]);

  // Build 3D CA Hinges (15×20×0.8mm mylar tabs) bridging the 1.5mm hinge gap on Ailerons, Elevator & Rudder
  const caHinges = useMemo(() => {
    const items: { key: string; pos: THREE.Vector3; quat: THREE.Quaternion }[] = [];
    const addHingesAlong = (prefix: string, h0: THREE.Vector3, h1: THREE.Vector3, aftDir: THREE.Vector3) => {
      const span = h0.distanceTo(h1);
      if (span < 25) return;
      const fracs = span > 220 ? [0.16, 0.5, 0.84] : [0.22, 0.78];
      const axisZ = new THREE.Vector3().subVectors(h1, h0).normalize();
      const axisY = new THREE.Vector3().crossVectors(axisZ, aftDir).normalize();
      const axisX = new THREE.Vector3().crossVectors(axisY, axisZ).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(axisX, axisY, axisZ));
      fracs.forEach((f, i) => {
        const pos = new THREE.Vector3().lerpVectors(h0, h1, f);
        items.push({ key: `${prefix}_${i}`, pos, quat: q });
      });
    };

    const aft = new THREE.Vector3(1, 0, 0);
    for (const a of ailerons) addHingesAlong(`hinge_${a.key}`, a.h0, a.h1, aft);
    if (tail.hasStab) {
      elevSpans.forEach(([z0, z1], k) =>
        addHingesAlong(`hinge_elev_${k}`, new THREE.Vector3(elevHingeX, tail.hY, z0), new THREE.Vector3(elevHingeX, tail.hY, z1), aft)
      );
    }
    if (tail.hasFin && hinges.hasRudder) {
      const halfGap = hinges.gap / 2;
      finZs.forEach((zOff, idx) => {
        addHingesAlong(
          `hinge_rud_${idx}`,
          new THREE.Vector3(hinges.rudHingeAt(hinges.rudVMin) + halfGap, rudHingeY0, zOff),
          new THREE.Vector3(hinges.rudHingeAt(hinges.rudVMax) + halfGap, rudHingeY1, zOff),
          aft
        );
      });
    }
    return items;
  }, [ailerons, tail, elevHingeX, elevSpans, hinges, rudHingeY0, rudHingeY1, finZs]);

  return (
    <group>
      {/* 3D CA Hinges (Mylar/Fiber tabs bridging the hinge line) */}
      {caHinges.map((h) => (
        <mesh key={h.key} position={h.pos} quaternion={h.quat}>
          <boxGeometry args={[18, 1.0, 14]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.4} metalness={0.1} />
        </mesh>
      ))}

      {/* Live 3D Wing & Tail Servo Horn -> Pushrod -> Control Horn Linkages */}
      {[...wingLinkages, ...tailLinkages].map((l) => (
        <group key={l.key}>
          <LinkageRod a={l.servoBase} b={l.servoTip} r={1.3} color="#f8fafc" />
          <LinkageRod a={l.hornBase} b={l.hornTip} r={1.3} color="#f59e0b" />
          <LinkageRod a={l.servoTip} b={l.hornTip} r={0.85} color="#cbd5e1" />
        </group>
      ))}

      {/* Wing Ailerons / Elevons (animated when deflected) */}
      {anyActive &&
        ailerons.map((a) => (
          <HingedFlap
            key={a.key}
            h0={a.h0}
            h1={a.h1}
            aftDir={new THREE.Vector3(1, 0, 0)}
            chordMm={a.chordMm}
            thickMm={a.thickMm}
            angleDeg={a.deg}
            active={Math.abs(a.deg) > 0.5}
          />
        ))}

      {/* Elevator (H-Stab) */}
      {anyActive &&
        tail.hasStab &&
        elevSpans.map(([z0, z1]) => (
          <HingedFlap
            key={`elev_${z0}`}
            h0={new THREE.Vector3(elevHingeX, tail.hY, z0)}
            h1={new THREE.Vector3(elevHingeX, tail.hY, z1)}
            aftDir={new THREE.Vector3(1, 0, 0)}
            chordMm={elevChord}
            thickMm={4.5}
            angleDeg={-pitch * 25}
            active={Math.abs(pitch) > 0.01}
          />
        ))}

      {/* Rudder(s) (V-Stab) */}
      {anyActive &&
        tail.hasFin &&
        hinges.hasRudder &&
        finZs.map((zOff, idx) => (
          <HingedFlap
            key={`rud_${idx}`}
            h0={new THREE.Vector3(hinges.rudHingeAt(rudY0 - tail.hZ) + hinges.gap / 2, rudY0, zOff)}
            h1={new THREE.Vector3(hinges.rudHingeAt(hinges.rudVMax) + hinges.gap / 2, rudHingeY1, zOff)}
            aftDir={new THREE.Vector3(1, 0, 0)}
            chordMm={rudChord}
            thickMm={4.5}
            angleDeg={yaw * 28}
            active={Math.abs(yaw) > 0.01}
          />
        ))}
    </group>
  );
};
