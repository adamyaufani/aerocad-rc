import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics, type BatteryMetrics } from './battery';
import { generateAirfoil } from '../airfoil/naca';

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

export function getFuseDimsAtX(cfg: PlaneConfig, x: number): { w: number; h: number; zc: number } {
  const L = cfg.fuseLength;
  const W = cfg.fuseWidth;
  const H = cfg.fuseHeight;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingEnd = Math.min(cfg.wingOffsetX + cfg.rootChord, L * 0.78);
  const tTaper = cfg.tailTaper;

  let wScale = 1;
  let hScale = 1;
  let zShift = 0;

  if (x <= nose) {
    // Elliptical nose: rounded bulb at the firewall, zero slope where it meets the cabin (no kink)
    const k = Math.min(1, Math.max(0, x / Math.max(nose, 1)));
    const smooth = Math.sqrt(1 - (1 - k) * (1 - k));
    wScale = 0.48 + 0.52 * smooth;
    hScale = 0.48 + 0.52 * smooth;
    zShift = -H * 0.06 * (1 - smooth);
  } else if (x > wingEnd) {
    // Smoothstep tail cone: blends tangentially out of the wing section and into the tail post
    const kl = Math.min(1, (x - wingEnd) / Math.max(L - wingEnd, 1));
    const k = kl * kl * (3 - 2 * kl);
    wScale = 1 - (1 - tTaper) * k;
    hScale = 1 - (1 - Math.max(tTaper * 1.1, 0.26)) * k;
    zShift = H * 0.12 * k;
  }

  return { w: W * wScale, h: H * hScale, zc: zShift };
}

export function getWingBaseZ(cfg: PlaneConfig): number {
  if (!cfg.hasTail && (cfg.planeType === 'plank' || cfg.planeType === 'flying_wing' || cfg.planeType === 'delta')) {
    return 0;
  }
  const h = cfg.fuseHeight;
  if (cfg.wingMount === 'high') return h * 0.46;
  if (cfg.wingMount === 'low') return -h * 0.36;
  return 0;
}

export function getFuselagePodLength(cfg: PlaneConfig): number {
  if (cfg.hasTwinBoom) {
    return Math.min(cfg.fuseLength * 0.58, Math.max(cfg.wingOffsetX + cfg.rootChord + 24, cfg.fuseLength * 0.46));
  }
  return cfg.fuseLength;
}

export function computeWeightAndBalance(cfg: PlaneConfig): WeightBalanceResult {
  const batteryMetrics = computeBatteryMetrics(cfg.battery);
  const foil = generateAirfoil(cfg.airfoil, 18);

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
  const fwMat = getMaterial(cfg.materials.firewall);
  const trayMat = getMaterial(cfg.materials.batteryTray);
  const joinerMat = getMaterial(cfg.materials.wingJoiner);
  const tailMat = getMaterial(cfg.materials.tail);

  // 1. Wing Skin mass (KFm stepped foam uses ~1.55x layers instead of 2.08x hollow wrap)
  const skinThick = skinMat.id === 'lw_pla' ? 0.85 : Math.min(skinMat.thicknessMm, 3.0);
  const skinFactor = foil.meta.isStepped ? 1.65 : 2.08;
  const wingSkinMassG = wingAreaMm2 * skinFactor * skinThick * (skinMat.densityKgM3 * 1e-6);
  const wingCentroidX = xMacLeMm + 0.42 * macMm;

  // 2. Wing Ribs mass
  const avgChord = (cr + ct) / 2;
  const avgRibAreaMm2 = avgChord * avgChord * foil.meta.thicknessRatio * 0.68;
  const wingRibsMassG = cfg.ribCount * avgRibAreaMm2 * cfg.ribThickness * (ribMat.densityKgM3 * 1e-6);

  // 3. Spars mass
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
    const lenMm = b * 0.96;
    const mG = crossAreaMm2 * lenMm * (spMat.densityKgM3 * 1e-6);
    const xSp = xMacLeMm + (sp.posPercent / 100) * macMm;
    sparsMassG += mG;
    sparMomentX += mG * xSp;
  }
  const sparsX = sparsMassG > 0 ? sparMomentX / sparsMassG : xMacLeMm + 0.3 * macMm;

  // 4. Wing Joiner
  const joinerLen = Math.min(b * 0.26, 280);
  const joinerH = cr * foil.meta.thicknessRatio * 0.72;
  const wingJoinerMassG = joinerLen * joinerH * joinerMat.thicknessMm * (joinerMat.densityKgM3 * 1e-6);
  const wingJoinerX = cfg.wingOffsetX + 0.30 * cr;

  // 5. Fuselage Skin + Formers
  const podLen = getFuselagePodLength(cfg);
  const avgFusePerim = 2 * (cfg.fuseWidth + cfg.fuseHeight) * 0.82;
  const fuseSkinMassG = avgFusePerim * podLen * fuseMat.thicknessMm * (fuseMat.densityKgM3 * 1e-6);
  const fuseFormersMassG =
    cfg.formerCount * (cfg.fuseWidth * cfg.fuseHeight * 0.45) * fuseMat.thicknessMm * (fuseMat.densityKgM3 * 1e-6);
  const fuseMassG = fuseSkinMassG + fuseFormersMassG;
  const fuseCentroidX = podLen * 0.44;

  // 6. Firewall & Battery Tray
  const fwX = cfg.propulsion.mode === 'single_pusher' ? podLen : 4;
  const fwDims = getFuseDimsAtX(cfg, fwX);
  const firewallMassG = fwDims.w * fwDims.h * fwMat.thicknessMm * (fwMat.densityKgM3 * 1e-6);
  const firewallX = fwX;

  const trayLen = Math.max(batteryMetrics.lengthMm + 24, 90);
  const trayW = Math.min(cfg.fuseWidth * 0.9, batteryMetrics.widthMm + 16);
  const batteryTrayMassG = trayLen * trayW * trayMat.thicknessMm * (trayMat.densityKgM3 * 1e-6);
  const batteryTrayX = cfg.battery.posX;

  // 7. Tail & Winglets / Twin Booms
  let tailMassG = 0;
  let tailX = cfg.fuseLength - cfg.hStabChord * 0.5;
  const hAreaMm2 = cfg.hasTail ? cfg.hStabSpan * cfg.hStabChord : 0;
  const vAreaMm2 = cfg.hasTail
    ? ((cfg.vStabRoot + cfg.vStabTip) / 2) * cfg.vStabHeight
    : ((cfg.vStabRoot + cfg.vStabTip) / 2) * cfg.vStabHeight * (cfg.hasWinglets ? 1.4 : 0.9);

  tailMassG += (hAreaMm2 + vAreaMm2) * tailMat.thicknessMm * (tailMat.densityKgM3 * 1e-6);
  if (cfg.hasWinglets) {
    const wlArea = 2 * (cfg.tipChord * 0.85 * cfg.wingletHeight);
    tailMassG += wlArea * tailMat.thicknessMm * (tailMat.densityKgM3 * 1e-6);
    tailX = cfg.wingOffsetX + cfg.sweepMm + cfg.tipChord * 0.65;
  }
  if (cfg.hasTwinBoom) {
    const boomLen = Math.max(200, cfg.fuseLength - cfg.wingOffsetX);
    tailMassG += 2 * boomLen * 22 * (1550 * 1e-6);
  }

  // 8. Propulsion (Motor/EDF)
  const motorCount = cfg.propulsion.mode === 'twin_wing' ? 2 : 1;
  const propMassG = cfg.propulsion.mode === 'edf' ? 0 : motorCount * (cfg.propulsion.propDiaMm * 0.055);
  const totalMotorMassG = motorCount * cfg.propulsion.motorWeightG + propMassG;

  let motorX = -12;
  if (cfg.propulsion.mode === 'single_pusher') {
    motorX = cfg.hasTail && !cfg.hasTwinBoom
      ? cfg.wingOffsetX + cfg.rootChord + 14
      : podLen + 14;
  } else if (cfg.propulsion.mode === 'edf') {
    motorX = cfg.fuseLength * 0.62;
  } else if (cfg.propulsion.mode === 'twin_wing') {
    const yTwin = cfg.propulsion.twinSpanRatio * (b / 2);
    motorX = cfg.wingOffsetX + cfg.sweepMm * (yTwin / (b / 2)) - 22;
  }

  // 9. Detailed 3D Electronics (Aileron Servos, Tail Servos, ESC, VTX, FPV Cam, RX)
  const elec = cfg.electronics;
  const totalEscMassG = motorCount * elec.esc.weightG;
  const escX = elec.esc.posX;

  const uAil = elec.aileronServos.spanPct / 100;
  const chordAtAil = cr + (ct - cr) * uAil;
  const ailServoX = cfg.wingOffsetX + cfg.sweepMm * uAil + (elec.aileronServos.chordPct / 100) * chordAtAil;
  const ailServoMassG = elec.aileronServos.enabled ? 2 * elec.aileronServos.weightG : 0;

  const tailServoMassG = elec.tailServos.enabled && cfg.hasTail ? elec.tailServos.count * elec.tailServos.weightG : 0;
  const vtxMassG = elec.vtx.enabled ? elec.vtx.weightG : 0;
  const camMassG = elec.fpvCam.enabled ? elec.fpvCam.weightG : 0;
  const rxX = cfg.battery.posX + batteryMetrics.lengthMm * 0.55 + 20;

  const items: MassItem[] = [
    { id: 'wing_skin', name: `Wing Skin (${skinMat.shortName})`, massG: wingSkinMassG, xMm: wingCentroidX, category: 'structure' },
    { id: 'wing_ribs', name: `Wing Ribs ×${cfg.ribCount} (${ribMat.shortName})`, massG: wingRibsMassG, xMm: wingCentroidX, category: 'structure' },
    { id: 'spars', name: 'Wing Spars', massG: sparsMassG, xMm: sparsX, category: 'structure' },
    { id: 'joiner', name: `Wing Joiner (${joinerMat.shortName})`, massG: wingJoinerMassG, xMm: wingJoinerX, category: 'structure' },
    { id: 'fuselage', name: `Fuselage (${fuseMat.shortName})`, massG: fuseMassG, xMm: fuseCentroidX, category: 'structure' },
    { id: 'firewall', name: `Firewall (${fwMat.shortName})`, massG: firewallMassG, xMm: firewallX, category: 'structure' },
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
  if (tailServoMassG > 0) {
    items.push({ id: 'tail_servos', name: `Servo Tail (×${elec.tailServos.count})`, massG: tailServoMassG, xMm: elec.tailServos.posX, category: 'avionics' });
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
