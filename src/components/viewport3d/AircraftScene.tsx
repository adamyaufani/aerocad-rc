import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { getWingJoinTube } from '../../core/geometry/joinTube';
import type { ThreeEvent } from '@react-three/fiber';
import { ContactShadows, Edges, GizmoHelper, GizmoViewcube, Grid, Line } from '@react-three/drei';
import { usePlaneStore } from '../../store/usePlaneStore';
import { getMaterial } from '../../core/materials/materials';
import { generateWingAirfoil, getAirfoilMidAndHeightAt } from '../../core/airfoil/naca';
import {
  getFuseDimsAtX,
  getFuselagePodLength,
  getWingBaseZ,
  type WeightBalanceResult,
} from '../../core/aero/weightAndBalance';
import { getMotorMountX, getThrustLineY } from '../../core/geometry/fuselageShape';
import type { WingStressResult } from '../../core/structure/wingStress';
import type { AeroSimResult } from '../../core/aero/aerodynamics';
import {
  airfoilPointToWorld,
  getWingSurfaceZones,
  getWingStation3D,
  stressToRGB,
  type AircraftMeshes,
} from '../../core/geometry/aircraftGeometry';
import { RIB_FOIL_POINTS, getBatteryCentreY, getFuseInnerWidth, getBatteryShelfPlan, getLandingGear, getSteeringServoPlan, getTailServoX, getWingServoBays, getWingServoCentres } from '../../core/parts/structuralParts';
import { getBuildStyle } from '../../core/buildStyle';
import { getTwinEscBay, getTwinMotorMount } from '../../core/parts/nacelle';
import { buildNacelle3D, isPrint3DNacelle } from '../../core/parts/nacelle3d';
import { buildCowl3D, isPrint3DCowl } from '../../core/parts/cowl3d';
import { getLiIonCellLayout } from '../../core/aero/battery';
import {
  getEscSize,
  getMotorSize,
  getServoSize,
  getVtxSize,
} from '../../core/hardware/componentSizes';
import { CameraRig } from './CameraRig';
import { getWindshieldShape } from '../../core/geometry/windshield';
import { Canopy3D, LandingGear3D, Propeller3D, SkinMaterial, StudioEnvironment } from './sceneParts';
import { SelectableParts, SelectableSticks } from './SelectableParts';
import { ControlSurfaces3D } from './ControlSurfaces3D';

const NOOP_RAYCAST: THREE.Object3D['raycast'] = () => {};

export interface Viewport3DProps  {
  meshes: AircraftMeshes;
  wb: WeightBalanceResult;
  stress: WingStressResult;
  aero: AeroSimResult;
}

export const AircraftScene: React.FC<Viewport3DProps> = ({ meshes, wb, stress, aero }) => {
  const cfg = usePlaneStore((s) => s.config);
  const displayMode = usePlaneStore((s) => s.displayMode);
  const theme = usePlaneStore((s) => s.theme);
  const showCG = usePlaneStore((s) => s.showCG);
  const showGrid = usePlaneStore((s) => s.showGrid);
  const showBattery = usePlaneStore((s) => s.showBattery);
  const showElectronics = usePlaneStore((s) => s.showElectronics);
  const selectedPartId = usePlaneStore((s) => s.selectedPartId);
  const setSelectedPartId = usePlaneStore((s) => s.setSelectedPartId);
  const hiddenPartIds = usePlaneStore((s) => s.hiddenPartIds);
  const hiddenSet = useMemo(() => new Set(hiddenPartIds), [hiddenPartIds]);

  const isLight = theme === 'light';
  const skinMatSpec = getMaterial(cfg.materials.wingSkin);
  const ribMatSpec = getMaterial(cfg.materials.wingRibs);
  const fuseMatSpec = getMaterial(cfg.materials.fuselage);
  const fuseSkinSpec = getMaterial(cfg.materials.fuseSkin ?? cfg.materials.fuselage);
  const fwMatSpec = getMaterial(cfg.materials.firewall);
  const tailMatSpec = getMaterial(cfg.materials.tail);

  const showSkin = displayMode !== 'skeleton';
  const showInternal = displayMode !== 'solid';
  const isXray = displayMode === 'xray' || displayMode === 'aero';
  const isStress = displayMode === 'stress';
  const showSkinEdges = displayMode !== 'solid';
  const applyFlex = isStress && cfg.sim.showWingFlex;

  const foil = useMemo(
    () => generateWingAirfoil({ airfoil: cfg.airfoil, airfoilThicknessPct: cfg.airfoilThicknessPct }, 18),
    [cfg.airfoil, cfg.airfoilThicknessPct],
  );
  // Same sampling as the rib cut outlines, so spars sit exactly in their holes / notches
  const sparFoil = useMemo(
    () => generateWingAirfoil({ airfoil: cfg.airfoil, airfoilThicknessPct: cfg.airfoilThicknessPct }, RIB_FOIL_POINTS),
    [cfg.airfoil, cfg.airfoilThicknessPct],
  );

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
      sparId: string;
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
    const uMax = 0.98;
    // Flying wing on a joiner tube: the spars start at the root ribs (the pod side), not across the pod
    const tube = getWingJoinTube(cfg);
    const uMin = tube ? tube.zPod / (cfg.wingspan / 2) : 0;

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
          const ua = uMin + (k / N) * (uMax - uMin);
          const ub = uMin + ((k + 1) / N) * (uMax - uMin);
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
            sparId: sp.id,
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
    const lines: [number, number, number][][] = [];
    for (const z of getWingSurfaceZones(cfg)) {
    const u0 = z.u0;
    const u1 = z.u1;
    const cf = z.chordPct / 100;
    const af = getAirfoilMidAndHeightAt(foil, 1 - cf);
    const yLift = 1.5;
    const steps = 8;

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
    }
    return lines;
  }, [cfg, foil, stress, applyFlex]);

  // Wing-mounted Aileron/Elevon Servo 3D positions
  // Servo sits on its hatch cover in the middle of a rib bay (same placement the parts are built for)
  const servoBays = useMemo(() => getWingServoBays(cfg), [cfg]);
  const servoBay = servoBays.find((b) => b.kind === 'aileron') ?? null;
  // Aileron and flap servos, each on its hatch
  const ailServoPositions = useMemo(
    () =>
      servoBays.flatMap((bay) =>
        getWingServoCentres(cfg, bay).map((p, k) => ({
          key: `${bay.kind}_${k}`,
          fits: bay.fitsSpan && bay.fitsHeight,
          pos: p.toArray() as [number, number, number],
        }))
      ),
    [cfg, servoBays]
  );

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
  const motorSize = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
  const ailServo = servoBay?.size ?? getServoSize(cfg.electronics.aileronServos.weightG);
  const tailServo = getServoSize(cfg.electronics.tailServos.weightG);
  const steerServo = useMemo(() => getSteeringServoPlan(cfg), [cfg]);
  const tailServoX = getTailServoX(cfg);
  const shelf = useMemo(() => getBatteryShelfPlan(cfg), [cfg]);
  const escUnderShelf = !!shelf && cfg.electronics.esc.posX > shelf.x0 && cfg.electronics.esc.posX < shelf.x1;
  const escZ = (() => {
    if (!escUnderShelf || !steerServo) return 0;
    const esc = getEscSize(cfg.electronics.esc.weightG);
    if (Math.abs(cfg.electronics.esc.posX - steerServo.xc) >= (steerServo.L + esc.lengthMm) / 2) return 0;
    return Math.max(0, getFuseInnerWidth(cfg, cfg.electronics.esc.posX) / 2 - 3 - esc.heightMm / 2);
  })();
  const escY = (() => {
    const d = getFuseDimsAtX(cfg, cfg.electronics.esc.posX);
    const base = d.zc - 10;
    const esc = getEscSize(cfg.electronics.esc.weightG);
    // Under the battery shelf: flat on the floor (beside the steering servo, see escZ)
    if (escUnderShelf) return d.zc - d.h / 2 + 3 + esc.thickMm / 2;
    if (!steerServo) return base;
    const overlap = Math.abs(cfg.electronics.esc.posX - steerServo.xc) < (steerServo.L + esc.lengthMm) / 2;
    return overlap ? Math.max(base, steerServo.armY + 8 + esc.thickMm / 2) : base;
  })();
  const escSize = getEscSize(cfg.electronics.esc.weightG);
  const vtxSize = getVtxSize(cfg.electronics.vtx.weightG);
  const cellLayout = getLiIonCellLayout(cfg.battery);
  const batY = getBatteryCentreY(cfg);
  const wingY = getWingBaseZ(cfg);

  const twinNacelles = useMemo(() => {
    if (cfg.propulsion.mode !== 'twin_wing') return [];
    // Motor mount face on the nacelle firewall (built-up: the ply nacelle box is drawn from the parts)
    const m = getTwinMotorMount(cfg);
    if (!m) return [];
    return ([-1, 1] as const).map((side) => ({ side, x: m.x, y: m.y, z: side * m.z }));
  }, [cfg]);
  const twinEscBay = useMemo(() => getTwinEscBay(cfg), [cfg]);
  const print3dCowl = useMemo(() => (isPrint3DCowl(cfg) ? buildCowl3D(cfg) : null), [cfg]);
  useEffect(() => {
    return () => {
      print3dCowl?.worldGeometry.dispose();
    };
  }, [print3dCowl]);

  const print3dNacelles = useMemo(() => {
    if (!isPrint3DNacelle(cfg)) return [];
    const left = buildNacelle3D(cfg, -1);
    const right = buildNacelle3D(cfg, 1);
    return [left, right].filter((x): x is NonNullable<typeof x> => !!x);
  }, [cfg]);
  useEffect(() => {
    return () => {
      for (const n of print3dNacelles) {
        n.worldGeometry.dispose();
        n.firewallMount?.worldGeometry.dispose();
      }
    };
  }, [print3dNacelles]);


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
      {showSkin && !hiddenSet.has('skin:wing') && (
        <mesh geometry={meshes.wingSkin} raycast={isXray || isStress ? NOOP_RAYCAST : undefined}>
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

      {/* === AILERON / ELEVON CUT LINES & LIVE 3D DEFLECTION === */}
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
      <ControlSurfaces3D stress={stress} applyFlex={applyFlex} />

      {/* === CLICKABLE STRUCTURAL PARTS (Ribs, Formers, Firewall, Trays, Joiner, Built-up Tail) === */}
      {showInternal && <SelectableParts items={meshes.partMeshes} />}

      {/* === BUILT-UP STRIP STOCK (clickable): LE / TE and fuselage longerons === */}
      {showInternal && <SelectableSticks items={meshes.stickMeshes} />}

      {/* === WING STRUTS (external: shown in every view) === */}
      {meshes.struts && (
        <mesh geometry={meshes.struts}>
          <meshStandardMaterial color={isLight ? '#94a3b8' : '#cbd5e1'} roughness={0.45} metalness={0.3} side={THREE.DoubleSide} />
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

      {/* === MULTI-SPARS (clickable) === */}
      {showInternal &&
        sparSegments.map((sp) => {
          if (hiddenSet.has(`spar:${sp.sparId}`)) return null;
          const isSel = selectedPartId === `spar:${sp.sparId}`;
          return (
            <mesh
              key={sp.key}
              position={sp.pos}
              quaternion={sp.quat}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedPartId(isSel ? null : `spar:${sp.sparId}`);
              }}
            >
              {sp.shape === 'round' ? (
                <cylinderGeometry args={[sp.sizeMm / 2, sp.sizeMm / 2, sp.length, 12]} />
              ) : (
                <boxGeometry args={[sp.sizeMm, sp.length, sp.heightMm]} />
              )}
              <meshStandardMaterial
                color={isSel ? '#f97316' : sp.color}
                emissive={isSel ? '#ea580c' : '#000000'}
                emissiveIntensity={isSel ? 0.4 : 0}
                metalness={0.35}
                roughness={0.4}
              />
            </mesh>
          );
        })}

      {/* === FUSELAGE SKIN === */}
      {showSkin && !hiddenSet.has('skin:fuse') && cfg.planeType !== 'cessna172_foam' && (
        <mesh geometry={meshes.fuseSkin} raycast={isXray || isStress ? NOOP_RAYCAST : undefined}>
          <SkinMaterial
            color={isLight && fuseSkinSpec.id.startsWith('polyfoam') ? '#cbd5e1' : fuseSkinSpec.colorHex}
            ghost={isXray || isStress}
            ghostOpacity={0.22}
          />
          {showSkinEdges && <Edges threshold={22} color={isLight ? '#475569' : '#64748b'} />}
        </mesh>
      )}

      {/* === CANOPY === (hidden on the Cessna cabin profile until its glazing is redesigned to fit, and on
          Trainer v2, whose cabin is a closed box) */}
      {showSkin && !hiddenSet.has('skin:fuse') && (cfg.fuseProfile !== 'cessna_cabin' || !!getWindshieldShape(cfg)) && cfg.planeType !== 'trainer_v2' && <Canopy3D ghost={isXray || isStress} />}

      {/* === TAIL (EMPENNAGE) === */}
      {meshes.tailSkin && showSkin && !hiddenSet.has('skin:tail') && (
        <mesh geometry={meshes.tailSkin} raycast={isXray || isStress ? NOOP_RAYCAST : undefined}>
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
      {meshes.tailRibs && showInternal && getBuildStyle(cfg) !== 'builtup' && (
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

      {/* === 3D BATTERY PACK (clickable) === */}
      {showBattery && !hiddenSet.has('battery') && (
        <group
          position={[cfg.battery.posX, batY, 0]}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedPartId(selectedPartId === 'battery' ? null : 'battery');
          }}
        >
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
            <mesh key={`wing_srv_${s.key}`} position={s.pos}>
              {/* Lying flat in the wing: length chordwise, thickness vertical, height spanwise */}
              <boxGeometry args={[ailServo.lengthMm, ailServo.thickMm, ailServo.heightMm]} />
              <meshStandardMaterial color={s.fits ? '#0ea5e9' : '#ef4444'} roughness={0.35} />
              <Edges color={s.fits ? '#e0f2fe' : '#ffffff'} />
            </mesh>
          ))}

          {/* Tail Servos in Fuselage (Blue) */}
          {elec.tailServos.enabled && cfg.hasTail && (
            <group position={[tailServoX, getFuseDimsAtX(cfg, tailServoX).zc, 0]}>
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

          {/* Nose-wheel steering servo (Blue) on its tray behind the nose leg */}
          {steerServo && (
            <mesh position={[steerServo.xc, steerServo.servoY, 0]}>
              <boxGeometry args={[steerServo.sv.lengthMm, steerServo.sv.heightMm, steerServo.sv.thickMm]} />
              <meshStandardMaterial color="#0284c7" roughness={0.35} />
              <Edges color="#bae6fd" />
            </mesh>
          )}

          {/* ESC Block (Teal): twin nacelles house one ESC per motor bay; single/pusher sits in the fuselage */}
          {twinEscBay ? (
            ([-1, 1] as const).map((side) => {
              const fits =
                escSize.lengthMm <= twinEscBay.bayLenMm + 2 &&
                escSize.heightMm <= twinEscBay.bayWidthMm + 1 &&
                escSize.thickMm <= twinEscBay.bayHeightMm - 4;
              return (
                <mesh
                  key={`nac_esc_${side}`}
                  position={[twinEscBay.x, twinEscBay.floorY + escSize.thickMm / 2 + 0.5, side * twinEscBay.z]}
                >
                  <boxGeometry args={[escSize.lengthMm, escSize.thickMm, escSize.heightMm]} />
                  <meshStandardMaterial color={fits ? '#14b8a6' : '#ef4444'} roughness={0.4} />
                  <Edges color={fits ? '#ccfbf1' : '#ffffff'} />
                </mesh>
              );
            })
          ) : (
            <mesh position={[elec.esc.posX, escY, escZ]}>
              <boxGeometry args={[escSize.lengthMm, escSize.thickMm, escSize.heightMm]} />
              <meshStandardMaterial color="#14b8a6" roughness={0.4} />
              <Edges color="#ccfbf1" />
            </mesh>
          )}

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
        <Propeller3D position={[getMotorMountX(cfg), getThrustLineY(cfg), 0]} diaMm={cfg.propulsion.propDiaMm} motor={motorSize} />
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

      {print3dCowl && (
        <mesh
          geometry={print3dCowl.worldGeometry}
          position={[print3dCowl.spec.cfg.previewExploded ? -32 : 0, 0, 0]}
        >
          <meshStandardMaterial
            color={print3dCowl.spec.cfg.filament === 'petg' ? '#475569' : '#334155'}
            roughness={print3dCowl.spec.cfg.filament === 'petg' ? 0.32 : 0.48}
            metalness={0.08}
          />
        </mesh>
      )}

      {cfg.propulsion.mode === 'twin_wing' &&
        print3dNacelles.map((nac, idx) => {
          const exploded = !!cfg.propulsion.nacelle3d?.previewExploded && !!nac.firewallMount;
          const [fx, fy, fz] = nac.mountTransform.forwardDir;
          const shift = exploded ? 26 : 0;
          const [mx, my, mz] = nac.mountTransform.position;
          return (
            <group key={`nac3d_${idx}`}>
              <mesh geometry={nac.worldGeometry}>
                <meshStandardMaterial
                  color={nac.spec.cfg.filament === 'petg' ? '#475569' : '#334155'}
                  roughness={nac.spec.cfg.filament === 'petg' ? 0.32 : 0.48}
                  metalness={0.08}
                />
                <Edges threshold={28} color={isLight ? '#0f172a' : '#94a3b8'} />
              </mesh>
              {nac.firewallMount && (
                <mesh
                  geometry={nac.firewallMount.worldGeometry}
                  position={[fx * shift, fy * shift, fz * shift]}
                >
                  <meshStandardMaterial
                    color="#d97706"
                    roughness={0.36}
                    metalness={0.12}
                  />
                  <Edges threshold={28} color={isLight ? '#451a03' : '#fde68a'} />
                </mesh>
              )}
              {!cfg.propulsion.nacelle3d?.hideMotorPreview && (
                <group
                  position={[mx + fx * shift, my + fy * shift, mz + fz * shift]}
                  quaternion={nac.mountTransform.quaternion}
                >
                  <Propeller3D
                    position={[0, 0, 0]}
                    diaMm={cfg.propulsion.propDiaMm}
                    motor={motorSize}
                    direction={nac.side}
                  />
                </group>
              )}
            </group>
          );
        })}

      {cfg.propulsion.mode === 'twin_wing' &&
        !isPrint3DNacelle(cfg) &&
        twinNacelles.map((nac) => (
          <group key={nac.side} position={[nac.x, nac.y, nac.z]}>
            {getBuildStyle(cfg) !== 'builtup' && (
              <mesh rotation={[0, 0, Math.PI / 2]} position={[38, 0, 0]}>
                <cylinderGeometry args={[16, 14, 76, 16]} />
                <meshStandardMaterial color={fuseMatSpec.colorHex} roughness={0.5} />
                <Edges threshold={25} color="#475569" />
              </mesh>
            )}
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
