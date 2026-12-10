import { getTwinMotorMount } from '../parts/nacelle';
import { buildNacelle3D, isPrint3DNacelle } from '../parts/nacelle3d';
import { buildCowl3D, isPrint3DCowl } from '../parts/cowl3d';
import { getWingJoinTube } from '../geometry/joinTube';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics, type BatteryMetrics } from './battery';
import { generateWingAirfoil } from '../airfoil/naca';
import { getFuseDimsAtX, getFuselagePodLength, getMotorMountX } from '../geometry/fuselageShape';
import { getMotorSize } from '../hardware/componentSizes';
import { computeModel } from '../model';
import {
  TAIL_KINDS,
  getLandingGear,
  getSteeringServoPlan,
  getFlapServoBay,
  getTailServoX,
  getWingServoBay,
  getWingServoCentres,
  partAreaCentroid,
  partsMass,
  sticksMass,
  type PartKind,
} from '../parts/structuralParts';

// Re-exported for existing callers; the shape now lives in core/geometry/fuselageShape.
export { getFuseDimsAtX, getWingBaseZ, getFuselagePodLength } from '../geometry/fuselageShape';

export interface MassItem {
  id: string;
  name: string;
  massG: number;
  xMm: number;
  category: 'structure' | 'power' | 'battery' | 'avionics';
}

export interface WeightBalanceResult {
  items: MassItem[];
  airframeMassG: number;
  electronicsMassG: number;
  batteryMassG: number;
  totalMassG: number;

  wingAreaDm2: number;
  aspectRatio: number;
  taperRatio: number;
  macMm: number;
  yMacMm: number;
  xMacLeMm: number;
  ribSpacingMm: number;

  actualCgX: number;
  actualCgPercentMac: number;
  targetCgMinPercent: number;
  targetCgMaxPercent: number;
  targetCgMinX: number;
  targetCgMaxX: number;
  neutralPointX: number;
  staticMarginPercent: number;
  cgStatus: 'SAFE' | 'NOSE_HEAVY' | 'TAIL_HEAVY';
  cgAdvice: string;

  tailVolumeH: number;
  tailVolumeV: number;
  wingLoadingGDm2: number;
  wingCubeLoading: number;
  wclCategory: string;
  totalThrustG: number;
  thrustToWeight: number;
  estFlightTimeMin: number;
  batteryMetrics: BatteryMetrics;

  batteryFits: boolean;
  batteryClearanceMsg: string;
}

export function computeWeightAndBalance(cfg: PlaneConfig): WeightBalanceResult {
  const batteryMetrics = computeBatteryMetrics(cfg.battery);
  const foil = generateWingAirfoil(cfg, 18);

  const b = cfg.wingspan;
  const cr = cfg.rootChord;
  const ct = cfg.tipChord;
  const taperRatio = ct / Math.max(cr, 1);
  const wingAreaMm2 = ((cr + ct) / 2) * b;
  const wingAreaDm2 = wingAreaMm2 / 10000;
  const aspectRatio = (b * b) / Math.max(wingAreaMm2, 1);

  const macMm = (2 / 3) * cr * ((1 + taperRatio + taperRatio * taperRatio) / (1 + taperRatio));
  const yMacMm = (b / 6) * ((1 + 2 * taperRatio) / (1 + taperRatio));
  const xMacLeMm = cfg.wingOffsetX + cfg.sweepMm * (yMacMm / (b / 2));
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const ribSpacingMm = (b / 2) / halfRibs;

  const skinMat = getMaterial(cfg.materials.wingSkin);
  const ribMat = getMaterial(cfg.materials.wingRibs);
  const fuseMat = getMaterial(cfg.materials.fuselage);
  const fuseSkinMat = getMaterial(cfg.materials.fuseSkin ?? cfg.materials.fuselage);
  const fwMat = getMaterial(cfg.materials.firewall);
  const trayMat = getMaterial(cfg.materials.batteryTray);
  const joinerMat = getMaterial(cfg.materials.wingJoiner);
  const tailMat = getMaterial(cfg.materials.tail);

  // 1. Wing Skin mass (KFm stepped foam uses ~1.55x layers instead of 2.08x hollow wrap)
  const skinThick = skinMat.id === 'lw_pla' ? 0.85 : Math.min(skinMat.thicknessMm, 3.0);
  const skinFactor = foil.meta.isStepped ? 1.65 : 2.08;
  const wingSkinMassG = wingAreaMm2 * skinFactor * skinThick * (skinMat.densityKgM3 * 1e-6);
  const wingCentroidX = xMacLeMm + 0.42 * macMm;

  // 2. Sheet parts (ribs, joiner, formers, firewall, tray) weighed from the exact cut outlines
  const { parts, sticks } = computeModel(cfg);
  const ofKind = (k: PartKind) => parts.filter((p) => p.kind === k);
  // Ribs plus the built-up rounded-tip plate and webs (same rib balsa)
  const ribs = partsMass([...ofKind('wing_rib'), ...ofKind('wing_tip')]);
  // Built-up stock strips (LE/TE, longerons)
  const wingStock = sticksMass(sticks.filter((s) => s.kind === 'le' || s.kind === 'te'));
  const struts = sticksMass(sticks.filter((s) => s.kind === 'strut'));
  const wingPins = sticksMass(sticks.filter((s) => s.kind === 'pin'));
  const elevJoiner = sticksMass(sticks.filter((s) => s.kind === 'elev_joiner' || s.kind === 'steer_pushrod'));
  const longerons = sticksMass(sticks.filter((s) => s.kind === 'longeron'));
  const stringers = sticksMass(sticks.filter((s) => s.kind === 'stringer' && s.id !== 'frame_stringer'));
  const frameStringers = sticksMass(sticks.filter((s) => s.id === 'frame_stringer'));
  const hardpoints = partsMass(ofKind('hardpoint'));
  // Control surfaces: tapered aileron stock (built-up) or the flat sheet panel (other styles)
  const ailStock = sticksMass(sticks.filter((s) => s.kind === 'aileron'));
  const ailSheet = partsMass(ofKind('wing_aileron'));
  const ctrlMassG = ailStock.massG + ailSheet.massG;
  const ctrlX = ctrlMassG > 0 ? (ailStock.massG * ailStock.xMm + ailSheet.massG * ailSheet.xMm) / ctrlMassG : 0;
  const flapStock = sticksMass(sticks.filter((s) => s.kind === 'flap'));
  const flapSheet = partsMass(ofKind('wing_flap'));
  const flapMassG = flapStock.massG + flapSheet.massG;
  const flapX = flapMassG > 0 ? (flapStock.massG * flapStock.xMm + flapSheet.massG * flapSheet.xMm) / flapMassG : 0;
  const hatch = partsMass(ofKind('wing_servo'));
  const dboxSkin = partsMass(ofKind('wing_skin').filter((p) => p.id === 'wing_dbox_skin'));
  const rootSheet = partsMass(ofKind('wing_skin').filter((p) => p.id.startsWith('wing_root_sheet_')));
  const nac3d = isPrint3DNacelle(cfg) ? buildNacelle3D(cfg, 1) : null;
  const cowl3d = isPrint3DCowl(cfg) ? buildCowl3D(cfg) : null;
  const gear = getLandingGear(cfg);
  let gearMassG = 0;
  if (gear) {
    const legLen = gear.bottomY - (gear.groundY + gear.wheelDia / 2) + gear.track / 2;
    const wireG = 2 * Math.PI * (gear.wireDia / 2) ** 2 * legLen * 7.85e-3; // steel wire
    gearMassG = wireG + 2 * gear.wheelDia * 0.28; // + two foam/rubber wheels
  }
  const stickItems: MassItem[] = [
    ...(ctrlMassG > 0
      ? [{ id: 'control_surfaces', name: cfg.hasTail ? 'Aileron ×2' : 'Elevon ×2', massG: ctrlMassG, xMm: ctrlX, category: 'structure' as const }]
      : []),
    ...(flapMassG > 0 ? [{ id: 'flaps', name: 'Flap ×2', massG: flapMassG, xMm: flapX, category: 'structure' as const }] : []),
    ...(hatch.massG > 0
      ? [{ id: 'servo_hatch', name: 'Servo Hatch Sayap (bearer, tutup, blok)', massG: hatch.massG, xMm: hatch.xMm, category: 'structure' as const }]
      : []),
    ...(dboxSkin.massG > 0
      ? [{ id: 'wing_dbox_skin', name: `Kulit D-Box Balsa ×2 (${cfg.wingDbox?.chordPct ?? 20}% LE)`, massG: dboxSkin.massG, xMm: dboxSkin.xMm, category: 'structure' as const }]
      : []),
    ...(rootSheet.massG > 0
      ? [{ id: 'wing_root_sheet', name: 'Kulit Root Balsa R0–R1 (Atas+Bawah ×2)', massG: rootSheet.massG, xMm: rootSheet.xMm, category: 'structure' as const }]
      : []),
    ...(hardpoints.massG > 0
      ? [{ id: 'hardpoints', name: `Hardpoint Ply (servo tray / gear plate${ofKind('hardpoint').some((p) => p.id.startsWith('nacelle')) ? ' / nacelle motor' : ''})`, massG: hardpoints.massG, xMm: hardpoints.xMm, category: 'structure' as const }]
      : []),
    ...(cowl3d
      ? [{
          id: 'cowl_3d',
          name: `${cowl3d.spec.hasNoseMotor ? 'Cowl Hidung' : 'Nose Cone'} 3D Print (${cowl3d.spec.cfg.filament.toUpperCase()})`,
          massG: cowl3d.massG,
          xMm: (cowl3d.spec.xFront + cowl3d.spec.xBack) / 2,
          category: 'structure' as const,
        }]
      : []),
    ...(nac3d
      ? [{
          id: 'nacelle_3dprint',
          name: `Nacelle 3D-Print ×2 (${nac3d.spec.cfg.filament.toUpperCase()} ${nac3d.spec.cfg.wallMm}mm)`,
          massG: nac3d.massG * 2,
          xMm: nac3d.spec.xFw + nac3d.spec.leadMm * 0.65,
          category: 'structure' as const,
        }]
      : []),
    ...(gear ? [{ id: 'landing_gear', name: `Landing Gear (kawat Ø${gear.wireDia} + roda ${gear.wheelDia}mm)`, massG: gearMassG, xMm: gear.x, category: 'structure' as const }] : []),
    ...(wingStock.massG > 0
      ? [{ id: 'wing_stock', name: 'LE/TE Stock (Balsa Strip)', massG: wingStock.massG, xMm: wingStock.xMm, category: 'structure' as const }]
      : []),
    ...(wingPins.massG > 0
      ? [{ id: 'wing_pins', name: 'Pin Anti-putar Sayap ×2 (carbon)', massG: wingPins.massG, xMm: wingPins.xMm, category: 'structure' as const }]
      : []),
    ...(elevJoiner.massG > 0
      ? [{ id: 'elev_joiner', name: 'Music Wire (joiner elevator / pushrod steering)', massG: elevJoiner.massG, xMm: elevJoiner.xMm, category: 'structure' as const }]
      : []),
    ...(struts.massG > 0
      ? [{ id: 'wing_struts', name: 'Wing Strut ×4 (Balsa Strip)', massG: struts.massG, xMm: struts.xMm, category: 'structure' as const }]
      : []),
    ...(longerons.massG > 0
      ? [{ id: 'longerons', name: 'Longeron ×4 (Balsa Strip)', massG: longerons.massG, xMm: longerons.xMm, category: 'structure' as const }]
      : []),
    ...(stringers.massG > 0
      ? [{ id: 'deck_stringers', name: 'Stringer Turtle Deck ×2 (Balsa Strip)', massG: stringers.massG, xMm: stringers.xMm, category: 'structure' as const }]
      : []),
    ...(frameStringers.massG > 0
      ? [{ id: 'frame_stringers', name: 'Stringer Rangka Badan ×6 (Balsa Strip)', massG: frameStringers.massG, xMm: frameStringers.xMm, category: 'structure' as const }]
      : []),
  ];
  const ribCopies = ofKind('wing_rib').reduce((n, p) => n + p.instances.length, 0);
  const wingRibsMassG = ribs.massG;

  // 3. Spars mass
  const tube = getWingJoinTube(cfg);
  let sparsMassG = 0;
  let sparMomentX = 0;
  for (const sp of cfg.spars) {
    if (!sp.enabled) continue;
    const spMat = getMaterial(sp.material);
    const crossAreaMm2 =
      sp.shape === 'round'
        ? spMat.id === 'carbon_tube'
          ? Math.PI * (Math.pow(sp.sizeMm / 2, 2) - Math.pow(Math.max(0.5, sp.sizeMm / 2 - 1), 2))
          : Math.PI * Math.pow(sp.sizeMm / 2, 2)
        : sp.sizeMm * sp.heightMm;
    // Flying wing on a joiner tube: the spars stop at the root ribs (no spar across the pod)
    const lenMm = b * 0.96 - (tube ? 2 * tube.zPod : 0);
    const mG = crossAreaMm2 * lenMm * (spMat.densityKgM3 * 1e-6);
    const xSp = xMacLeMm + (sp.posPercent / 100) * macMm;
    sparsMassG += mG;
    sparMomentX += mG * xSp;
  }
  const sparsX = sparsMassG > 0 ? sparMomentX / sparsMassG : xMacLeMm + 0.3 * macMm;

  // 4. Wing Joiner
  const joinerParts = partsMass(ofKind('wing_joiner'));
  const joinerTube = sticksMass(sticks.filter((s) => s.kind === 'spar_joiner'));
  const wingJoinerMassG = joinerParts.massG + joinerTube.massG;
  const wingJoinerX = wingJoinerMassG > 0 ? (joinerParts.massG * joinerParts.xMm + joinerTube.massG * joinerTube.xMm) / wingJoinerMassG : 0;

  // 5. Fuselage Skin + Formers
  const podLen = getFuselagePodLength(cfg);
  const avgFusePerim = 2 * (cfg.fuseWidth + cfg.fuseHeight) * 0.82;
  const fuseSkinMassG = avgFusePerim * podLen * fuseSkinMat.thicknessMm * (fuseSkinMat.densityKgM3 * 1e-6);
  const formers = partsMass([...ofKind('former'), ...ofKind('fuse_side'), ...ofKind('fuse_sheet'), ...ofKind('fuse_keel')]);
  const fuseMassG = fuseSkinMassG + formers.massG;
  const fuseCentroidX =
    fuseMassG > 0 ? (fuseSkinMassG * podLen * 0.44 + formers.massG * formers.xMm) / fuseMassG : podLen * 0.44;

  // 6. Firewall & Battery Tray
  const firewall = partsMass(ofKind('firewall'));
  const firewallMassG = firewall.massG;
  const firewallX = firewall.xMm;

  const tray = partsMass(ofKind('battery_tray'));
  const batteryTrayMassG = tray.massG;
  const batteryTrayX = tray.xMm;

  // 7. Tail & Winglets / Twin Booms
  let tailMassG = 0;
  let tailX = cfg.fuseLength - cfg.hStabChord * 0.5;
  const isVTail = cfg.hasTail && !cfg.hasTwinBoom && cfg.tailType === 'v_tail';
  const vTailRad = isVTail ? (Math.min(60, Math.max(20, cfg.vTailAngleDeg ?? 38)) * Math.PI) / 180 : 0;
  const vTailPanelArea = isVTail ? (cfg.hStabSpan * cfg.hStabChord) / Math.max(0.5, Math.cos(vTailRad)) : 0;
  const hAreaMm2 = !cfg.hasTail
    ? 0
    : isVTail
      ? vTailPanelArea * Math.cos(vTailRad) * Math.cos(vTailRad)
      : cfg.hStabSpan * cfg.hStabChord;
  const vAreaMm2 = isVTail
    ? vTailPanelArea * Math.sin(vTailRad) * Math.sin(vTailRad)
    : cfg.hasTail
      ? ((cfg.vStabRoot + cfg.vStabTip) / 2) * cfg.vStabHeight
      : ((cfg.vStabRoot + cfg.vStabTip) / 2) * cfg.vStabHeight * (cfg.hasWinglets ? 1.4 : 0.9);

  const tailParts = parts.filter((p) => TAIL_KINDS.includes(p.kind));
  if (tailParts.length) {
    // Tail cut as flat parts: weigh them, plus film on both faces of each balsa outline (foam sheets bare)
    const lattice = partsMass(tailParts);
    const film = getMaterial('film_covering');
    const filmArealG = film.thicknessMm * film.densityKgM3 * 1e-6; // g/mm²
    const filmMassG = tailParts.filter((p) => getMaterial(p.material).process === 'laser').reduce(
      (g, p) => g + 2 * partAreaCentroid({ ...p, holes: [] }).area * filmArealG * p.instances.length,
      0
    );
    tailMassG = lattice.massG + filmMassG;
    tailX = lattice.xMm;
  } else {
    tailMassG += (hAreaMm2 + vAreaMm2) * tailMat.thicknessMm * (tailMat.densityKgM3 * 1e-6);
  }
  // Winglets: weighed from the kit parts (film on both faces where the sheet is laser-cut balsa)
  const winglets = ofKind('winglet');
  if (winglets.length) {
    const wl = partsMass(winglets);
    const film = getMaterial('film_covering');
    const filmG = winglets
      .filter((p) => getMaterial(p.material).process === 'laser')
      .reduce((g, p) => g + 2 * partAreaCentroid(p).area * film.thicknessMm * film.densityKgM3 * 1e-6 * p.instances.length, 0);
    const m = wl.massG + filmG;
    tailX = tailMassG + m > 0 ? (tailX * tailMassG + wl.xMm * m) / (tailMassG + m) : tailX;
    tailMassG += m;
  }
  if (cfg.hasTwinBoom) {
    const boomLen = Math.max(200, cfg.fuseLength - cfg.wingOffsetX);
    tailMassG += 2 * boomLen * 22 * (1550 * 1e-6);
  }

  // 8. Propulsion (Motor/EDF)
  const motorCount = cfg.propulsion.mode === 'twin_wing' ? 2 : 1;
  const propMassG = cfg.propulsion.mode === 'edf' ? 0 : motorCount * (cfg.propulsion.propDiaMm * 0.055);
  const totalMotorMassG = motorCount * cfg.propulsion.motorWeightG + propMassG;

  // Motor mass centre sits half a motor length ahead of (tractor) or behind (pusher) its mount face
  const motorHalfLen = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset).lengthMm / 2;
  // (Cessna 172 v2: the mount face is the firewall's front, the motor inside the walls' nose)
  let motorX = getMotorMountX(cfg) - motorHalfLen;
  if (cfg.propulsion.mode === 'single_pusher') {
    motorX = cfg.hasTail && !cfg.hasTwinBoom
      ? cfg.wingOffsetX + cfg.rootChord + 4 + motorHalfLen
      : podLen + motorHalfLen;
  } else if (cfg.propulsion.mode === 'edf') {
    motorX = cfg.fuseLength * 0.62;
  } else if (cfg.propulsion.mode === 'twin_wing') {
    // Ahead of the nacelle firewall (built-up nacelle position; same rule for the other styles)
    const mount = getTwinMotorMount(cfg);
    motorX = mount ? mount.x - motorHalfLen : cfg.wingOffsetX - 22;
  }

  // 9. Detailed 3D Electronics (Aileron Servos, Tail Servos, ESC, VTX, FPV Cam, RX)
  const elec = cfg.electronics;
  const totalEscMassG = motorCount * elec.esc.weightG;
  const escX = elec.esc.posX;

  const uAil = elec.aileronServos.spanPct / 100;
  const chordAtAil = cr + (ct - cr) * uAil;
  // Servo sits mid-bay on its hatch (snapped span position); fall back to the raw setting
  const servoBay = getWingServoBay(cfg);
  const ailServoX = servoBay
    ? getWingServoCentres(cfg, servoBay)[0].x
    : cfg.wingOffsetX + cfg.sweepMm * uAil + (elec.aileronServos.chordPct / 100) * chordAtAil;
  const ailServoMassG = elec.aileronServos.enabled ? 2 * elec.aileronServos.weightG : 0;

  const tailServoMassG = elec.tailServos.enabled && cfg.hasTail ? elec.tailServos.count * elec.tailServos.weightG : 0;
  const vtxMassG = elec.vtx.enabled ? elec.vtx.weightG : 0;
  const camMassG = elec.fpvCam.enabled ? elec.fpvCam.weightG : 0;
  const rxX = cfg.battery.posX + batteryMetrics.lengthMm * 0.55 + 20;

  const items: MassItem[] = [
    { id: 'wing_skin', name: `Wing Skin (${skinMat.shortName})`, massG: wingSkinMassG, xMm: wingCentroidX, category: 'structure' },
    { id: 'wing_ribs', name: `Wing Ribs ×${ribCopies} (${ribMat.shortName})`, massG: wingRibsMassG, xMm: ribs.xMm, category: 'structure' },
    { id: 'spars', name: 'Wing Spars', massG: sparsMassG, xMm: sparsX, category: 'structure' },
    { id: 'joiner', name: `Wing Joiner (${joinerMat.shortName})`, massG: wingJoinerMassG, xMm: wingJoinerX, category: 'structure' },
    ...stickItems,
    { id: 'fuselage', name: fuseSkinMat.id === fuseMat.id ? `Fuselage (${fuseMat.shortName})` : `Fuselage (${fuseSkinMat.shortName} + formers${ofKind('fuse_side').length ? ' & side wall' : ''} ${fuseMat.shortName})`, massG: fuseMassG, xMm: fuseCentroidX, category: 'structure' },
    ...(firewallMassG > 0
      ? [{ id: 'firewall', name: `Firewall${ofKind('firewall').some((p) => p.id.startsWith('motor_box')) ? ' + Motor Box' : ''} (${fwMat.shortName})`, massG: firewallMassG, xMm: firewallX, category: 'structure' as const }]
      : []),
    { id: 'bat_tray', name: `Battery Tray (${trayMat.shortName})`, massG: batteryTrayMassG, xMm: batteryTrayX, category: 'structure' },
    { id: 'tail', name: cfg.hasTail ? `Empennage (${tailMat.shortName})` : `Fins / Winglets (${tailMat.shortName})`, massG: tailMassG, xMm: tailX, category: 'structure' },
    {
      id: 'motor',
      name:
        cfg.propulsion.mode === 'edf'
          ? `EDF ${cfg.propulsion.edfDiaMm}mm Unit`
          : cfg.propulsion.mode === 'twin_wing'
          ? 'Twin Motors + Props (×2)'
          : 'Motor + Prop',
      massG: totalMotorMassG,
      xMm: motorX,
      category: 'power',
    },
    { id: 'esc', name: motorCount === 2 ? 'Dual ESC (×2)' : 'ESC', massG: totalEscMassG, xMm: escX, category: 'power' },
    { id: 'battery', name: batteryMetrics.label, massG: batteryMetrics.weightG, xMm: cfg.battery.posX, category: 'battery' },
  ];

  if (ailServoMassG > 0) {
    items.push({ id: 'ail_servos', name: 'Servo Aileron/Elevon (×2)', massG: ailServoMassG, xMm: ailServoX, category: 'avionics' });
  }
  const flapBay = getFlapServoBay(cfg);
  if (flapBay) {
    items.push({ id: 'flap_servos', name: 'Servo Flap (×2)', massG: 2 * elec.aileronServos.weightG, xMm: getWingServoCentres(cfg, flapBay)[0].x, category: 'avionics' });
  }
  const steer = getSteeringServoPlan(cfg);
  if (steer) items.push({ id: 'steer_servo', name: `Servo Steering Roda Hidung (${steer.sv.className})`, massG: elec.tailServos.weightG, xMm: steer.xc, category: 'avionics' });
  if (tailServoMassG > 0) {
    items.push({ id: 'tail_servos', name: `Servo Tail (×${elec.tailServos.count})`, massG: tailServoMassG, xMm: getTailServoX(cfg), category: 'avionics' });
  }
  if (vtxMassG > 0) {
    items.push({ id: 'vtx', name: 'FPV VTX + Antenna', massG: vtxMassG, xMm: elec.vtx.posX, category: 'avionics' });
  }
  if (camMassG > 0) {
    items.push({ id: 'fpv_cam', name: 'FPV Camera (Nose)', massG: camMassG, xMm: elec.fpvCam.posX, category: 'avionics' });
  }
  items.push({ id: 'rx', name: 'Receiver & Wiring', massG: cfg.rxWeightG, xMm: rxX, category: 'avionics' });

  const airframeMassG = items.filter((i) => i.category === 'structure').reduce((s, i) => s + i.massG, 0);
  const electronicsMassG = items
    .filter((i) => i.category === 'power' || i.category === 'avionics')
    .reduce((s, i) => s + i.massG, 0);
  const batteryMassG = batteryMetrics.weightG;
  const totalMassG = airframeMassG + electronicsMassG + batteryMassG;

  const totalMoment = items.reduce((s, i) => s + i.massG * i.xMm, 0);
  const actualCgX = totalMassG > 0 ? totalMoment / totalMassG : xMacLeMm + 0.28 * macMm;
  const actualCgPercentMac = ((actualCgX - xMacLeMm) / Math.max(macMm, 1)) * 100;

  const lTail = Math.max(50, cfg.fuseLength - cfg.hStabChord * 0.72 - actualCgX);
  const tailVolumeH = cfg.hasTail ? (hAreaMm2 * lTail) / Math.max(wingAreaMm2 * macMm, 1) : 0;
  const tailVolumeV = (vAreaMm2 * lTail) / Math.max(wingAreaMm2 * b, 1);

  const isTailless = !cfg.hasTail;
  const npPercentMac = isTailless ? 25.0 : Math.min(52, 25 + tailVolumeH * 42);
  const neutralPointX = xMacLeMm + (npPercentMac / 100) * macMm;
  const staticMarginPercent = npPercentMac - actualCgPercentMac;

  const targetCgMinPercent = isTailless ? 14 : 24;
  const targetCgMaxPercent = isTailless ? 21 : 33;
  const targetCgMinX = xMacLeMm + (targetCgMinPercent / 100) * macMm;
  const targetCgMaxX = xMacLeMm + (targetCgMaxPercent / 100) * macMm;

  let cgStatus: 'SAFE' | 'NOSE_HEAVY' | 'TAIL_HEAVY' = 'SAFE';
  let cgAdvice = 'CG berada di zona stabil — siap terbang!';
  if (actualCgPercentMac < targetCgMinPercent) {
    cgStatus = 'NOSE_HEAVY';
    const shiftMm = Math.round(((targetCgMinX - actualCgX) * totalMassG) / Math.max(batteryMassG, 1));
    cgAdvice = `Terlalu Nose-Heavy (${actualCgPercentMac.toFixed(1)}% MAC). Geser baterai mundur ~${Math.min(shiftMm, 180)} mm atau pakai baterai lebih ringan.`;
  } else if (actualCgPercentMac > targetCgMaxPercent) {
    cgStatus = 'TAIL_HEAVY';
    const shiftMm = Math.round(((actualCgX - targetCgMaxX) * totalMassG) / Math.max(batteryMassG, 1));
    cgAdvice = `BAHAYA Tail-Heavy (${actualCgPercentMac.toFixed(1)}% MAC)! Geser baterai maju ~${Math.min(shiftMm, 180)} mm agar pesawat tidak pitch-up liar.`;
  }

  const wingLoadingGDm2 = totalMassG / Math.max(wingAreaDm2, 0.1);
  const massOz = totalMassG / 28.3495;
  const areaSqFt = wingAreaDm2 / 9.2903;
  const wingCubeLoading = massOz / Math.pow(Math.max(areaSqFt, 0.05), 1.5);

  let wclCategory = 'Trainer / Easy';
  if (wingCubeLoading < 4.5) wclCategory = 'Ultra-Slow / Glider';
  else if (wingCubeLoading < 7.5) wclCategory = 'Trainer / Santai';
  else if (wingCubeLoading < 11.5) wclCategory = 'Sport / Aerobatic';
  else if (wingCubeLoading < 15.5) wclCategory = 'Fast / Warbird / Jet';
  else wclCategory = 'Very Heavy / High Speed';

  const totalThrustG = motorCount * cfg.propulsion.motorThrustG;
  const thrustToWeight = totalThrustG / Math.max(totalMassG, 1);

  const usableWh = batteryMetrics.energyWh * 0.8;
  const cruisePowerW = Math.max(15, cfg.propulsion.avgCruisePowerW * (totalMassG / 750));
  const estFlightTimeMin = (usableWh / cruisePowerW) * 60;

  const bayDims = getFuseDimsAtX(cfg, cfg.battery.posX);
  const availW = bayDims.w - fuseMat.thicknessMm * 2 - 2;
  const availH = bayDims.h - fuseMat.thicknessMm * 2 - 2;
  const inLength =
    cfg.battery.posX - batteryMetrics.lengthMm / 2 >= 14 &&
    cfg.battery.posX + batteryMetrics.lengthMm / 2 <= cfg.fuseLength - 30;
  const fitsW = batteryMetrics.widthMm <= availW;
  const fitsH = batteryMetrics.heightMm <= availH;
  const batteryFits = fitsW && fitsH && inLength;

  let batteryClearanceMsg = `Muat lega (sisa L:${Math.round(availW - batteryMetrics.widthMm)}mm, T:${Math.round(availH - batteryMetrics.heightMm)}mm)`;
  if (!batteryFits) {
    const reasons: string[] = [];
    if (!fitsW) reasons.push(`Lebar baterai ${batteryMetrics.widthMm}mm > rongga ${Math.round(availW)}mm`);
    if (!fitsH) reasons.push(`Tinggi baterai ${batteryMetrics.heightMm}mm > rongga ${Math.round(availH)}mm`);
    if (!inLength) reasons.push('Baterai menabrak nose/tail');
    batteryClearanceMsg = `TIDAK MUAT: ${reasons.join(' • ')}`;
  }

  return {
    items,
    airframeMassG,
    electronicsMassG,
    batteryMassG,
    totalMassG,
    wingAreaDm2,
    aspectRatio,
    taperRatio,
    macMm,
    yMacMm,
    xMacLeMm,
    ribSpacingMm,
    actualCgX,
    actualCgPercentMac,
    targetCgMinPercent,
    targetCgMaxPercent,
    targetCgMinX,
    targetCgMaxX,
    neutralPointX,
    staticMarginPercent,
    cgStatus,
    cgAdvice,
    tailVolumeH,
    tailVolumeV,
    wingLoadingGDm2,
    wingCubeLoading,
    wclCategory,
    totalThrustG,
    thrustToWeight,
    estFlightTimeMin,
    batteryMetrics,
    batteryFits,
    batteryClearanceMsg,
  };
}
