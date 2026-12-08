import React, { useMemo } from 'react';
import { FLAP_MAX_DEG } from '../../core/aero/aerodynamics';
import * as THREE from 'three';
import { Edges } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import { airfoilPointToWorld, getWingStation3D } from '../../core/geometry/aircraftGeometry';
import { getWingSurfaceZones } from '../../core/geometry/stations';
import { getTailFrame, getTailHinges } from '../../core/geometry/tailPlanform';
import type { WingStressResult } from '../../core/structure/wingStress';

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
  tipRoundPct?: number;
  startRoundPct?: number;
  endRoundPct?: number;
  inboardAngleDeg?: number;
  outboardAngleDeg?: number;
}> = ({ h0, h1, aftDir, chordMm, thickMm, angleDeg, active, tipRoundPct = 0, startRoundPct, endRoundPct, inboardAngleDeg = 0, outboardAngleDeg = 0 }) => {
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

  const shapedGeo = useMemo(() => {
    const sPct = startRoundPct ?? tipRoundPct;
    const ePct = endRoundPct ?? tipRoundPct;
    if (!sPct && !ePct && !inboardAngleDeg && !outboardAngleDeg) return null;
    const sFrac = Math.min(1, Math.max(0, sPct / 100));
    const eFrac = Math.min(1, Math.max(0, ePct / 100));
    const n = 24;
    const half = spanLen / 2;
    const shape = new THREE.Shape();
    shape.moveTo(0, -half);
    for (let i = 0; i <= n; i++) {
      const s = i / n;
      const z = -half + spanLen * s;
      let f = 1;
      if (sFrac > 0) {
        const r = 0.5 * sFrac;
        if (s < r) {
          const t = (r - s) / Math.max(1e-4, r);
          f = Math.min(f, Math.max(0.03, Math.sqrt(Math.max(0, 1 - t * t))));
        }
      }
      if (eFrac > 0) {
        const r = 0.5 * eFrac;
        if (s > 1 - r) {
          const t = (s - (1 - r)) / Math.max(1e-4, r);
          f = Math.min(f, Math.max(0.03, Math.sqrt(Math.max(0, 1 - t * t))));
        }
      }
      if (inboardAngleDeg !== 0) {
        const dxIn = Math.tan((inboardAngleDeg * Math.PI) / 180) * chordMm;
        const dIn = s * spanLen;
        if (dxIn > 0 && dIn < dxIn) f = Math.min(f, Math.max(0.06, dIn / Math.max(1, dxIn)));
      }
      if (outboardAngleDeg !== 0) {
        const dxOut = Math.tan((outboardAngleDeg * Math.PI) / 180) * chordMm;
        const dOut = (1 - s) * spanLen;
        if (dxOut > 0 && dOut < dxOut) f = Math.min(f, Math.max(0.06, dOut / Math.max(1, dxOut)));
      }
      shape.lineTo(Math.max(1.2, chordMm * f), z);
    }
    shape.lineTo(0, half);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickMm, bevelEnabled: false });
    // Shape is in (X=aft, Y=span), extruded along +Z (thickness). Rotate so Y->Z (span) and Z->Y (thickness).
    geo.translate(0, 0, -thickMm / 2);
    geo.rotateX(Math.PI / 2);
    return geo;
  }, [spanLen, chordMm, thickMm, tipRoundPct, startRoundPct, endRoundPct, inboardAngleDeg, outboardAngleDeg]);

  return (
    <group position={pos} quaternion={quat}>
      {shapedGeo ? (
        <mesh geometry={shapedGeo}>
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
      ) : (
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
      )}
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
  const { roll, pitch, yaw, flap } = usePlaneStore((s) => s.controlInput);
  const foil = useMemo(
    () => generateWingAirfoil({ airfoil: cfg.airfoil, airfoilThicknessPct: cfg.airfoilThicknessPct }, 18),
    [cfg.airfoil, cfg.airfoilThicknessPct],
  );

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

  const tail = useMemo(() => getTailFrame(cfg), [cfg]);

  const hinges = useMemo(() => getTailHinges(cfg), [cfg]);
  const elevHingeX = hinges.xElev;
  const elevChord = Math.max(8, tail.hX + tail.c0 - elevHingeX);
  const elevHalf = Math.max(20, tail.hHalf * 0.92);
  const isVTail = tail.tailType === 'v_tail';
  const vTailSin = isVTail ? Math.sin(tail.vTailAngleRad) : 0;
  const vTailCos = isVTail ? Math.cos(tail.vTailAngleRad) : 1;
  const vTailSpan = isVTail ? elevHalf / Math.max(0.5, vTailCos) : elevHalf;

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
      if (isVTail) {
        for (const side of [-1, 1] as const) {
          const p0 = new THREE.Vector3(elevHingeX, tail.hY + 4 * vTailSin, side * 4 * vTailCos);
          const p1 = new THREE.Vector3(elevHingeX, tail.hY + vTailSpan * vTailSin, side * vTailSpan * vTailCos);
          addHingesAlong(`hinge_vtail_${side}`, side === 1 ? p0 : p1, side === 1 ? p1 : p0, aft);
        }
      } else {
        elevSpans.forEach(([z0, z1], k) =>
          addHingesAlong(`hinge_elev_${k}`, new THREE.Vector3(elevHingeX, tail.hY, z0), new THREE.Vector3(elevHingeX, tail.hY, z1), aft)
        );
      }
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
  }, [ailerons, tail, elevHingeX, elevSpans, hinges, rudHingeY0, rudHingeY1, finZs, isVTail, vTailSin, vTailCos, vTailSpan]);

  return (
    <group>
      {/* 3D CA Hinges (Mylar/Fiber tabs bridging the hinge line) */}
      {caHinges.map((h) => (
        <mesh key={h.key} position={h.pos} quaternion={h.quat}>
          <boxGeometry args={[18, 1.0, 14]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.4} metalness={0.1} />
        </mesh>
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
            tipRoundPct={a.kind === 'aileron' ? cfg.controlSurface.tipRoundPct ?? 0 : 0}
            inboardAngleDeg={a.kind === 'aileron' ? (a.side === 1 ? cfg.controlSurface.inboardAngleDeg ?? 0 : cfg.controlSurface.outboardAngleDeg ?? 0) : 0}
            outboardAngleDeg={a.kind === 'aileron' ? (a.side === 1 ? cfg.controlSurface.outboardAngleDeg ?? 0 : cfg.controlSurface.inboardAngleDeg ?? 0) : 0}
          />
        ))}

      {/* Elevator (H-Stab) or Ruddervators (V-Tail) */}
      {anyActive &&
        tail.hasStab &&
        (isVTail
          ? ([-1, 1] as const).map((side) => {
              const p0 = new THREE.Vector3(elevHingeX, tail.hY + 4 * vTailSin, side * 4 * vTailCos);
              const p1 = new THREE.Vector3(elevHingeX, tail.hY + vTailSpan * vTailSin, side * vTailSpan * vTailCos);
              const deg = Math.max(-28, Math.min(28, -pitch * 22 + side * yaw * 22));
              return (
                <HingedFlap
                  key={`vtail_${side}`}
                  h0={side === 1 ? p0 : p1}
                  h1={side === 1 ? p1 : p0}
                  aftDir={new THREE.Vector3(1, 0, 0)}
                  chordMm={elevChord}
                  thickMm={4.5}
                  angleDeg={deg}
                  active={Math.abs(deg) > 0.25}
                />
              );
            })
          : elevSpans.map(([z0, z1]) => (
              <HingedFlap
                key={`elev_${z0}`}
                h0={new THREE.Vector3(elevHingeX, tail.hY, z0)}
                h1={new THREE.Vector3(elevHingeX, tail.hY, z1)}
                aftDir={new THREE.Vector3(1, 0, 0)}
                chordMm={elevChord}
                thickMm={4.5}
                angleDeg={-pitch * 25}
                active={Math.abs(pitch) > 0.01}
                tipRoundPct={cfg.elevatorTeRoundPct ?? 0}
              />
            )))}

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
            startRoundPct={cfg.rudderBotRoundPct ?? cfg.rudderTeRoundPct ?? 0}
            endRoundPct={cfg.rudderTopRoundPct ?? cfg.rudderTeRoundPct ?? 0}
            outboardAngleDeg={cfg.rudderAngleDeg ?? 0}
          />
        ))}
    </group>
  );
};
