import { DEFAULT_FUSE_FRAME } from '../core/geometry/fuseFrame';
import type { ElectronicsConfig, PlaneConfig, PlaneType, WingMount } from '../core/types';

export interface PresetMeta {
  type: PlaneType;
  title: string;
  subtitle: string;
  config: PlaneConfig;
}

const DEFAULT_MATERIALS = {
  wingSkin: 'polyfoam_5mm' as const,
  wingRibs: 'polyfoam_5mm' as const,
  fuselage: 'polyfoam_5mm' as const,
  firewall: 'plywood_3mm' as const,
  batteryTray: 'plywood_3mm' as const,
  wingJoiner: 'plywood_3mm' as const,
  tail: 'polyfoam_5mm' as const,
};

const DEFAULT_SIM = {
  gLoad: 4,
  aoaDeg: 4,
  airspeedKmh: 45,
  showWingFlex: true,
  showStreamlines: true,
};

function makeElec(opts: {
  tail?: boolean;
  tailX?: number;
  escX?: number;
  escW?: number;
  vtx?: boolean;
  vtxX?: number;
  cam?: boolean;
  camX?: number;
  ailSpan?: number;
  servoW?: number;
}): ElectronicsConfig {
  return {
    aileronServos: {
      enabled: true,
      spanPct: opts.ailSpan ?? 42,
      chordPct: 52,
      weightG: opts.servoW ?? 9,
    },
    tailServos: {
      enabled: opts.tail ?? true,
      posX: opts.tailX ?? 420,
      count: 2,
      weightG: opts.servoW ?? 9,
    },
    esc: {
      posX: opts.escX ?? 110,
      weightG: opts.escW ?? 32,
    },
    vtx: {
      enabled: opts.vtx ?? false,
      posX: opts.vtxX ?? 340,
      weightG: 16,
    },
    fpvCam: {
      enabled: opts.cam ?? false,
      posX: opts.camX ?? 45,
      weightG: 14,
    },
  };
}

const BASE_PRESETS: Record<
  Exclude<PlaneType, 'cessna172_v2' | 'cessna172_foam' | 'cessna172_chamfer_deck' | 'cessna172_chamfer' | 'trainer_v2'>,
  PresetMeta
> = {
  trainer: {
    type: 'trainer',
    title: 'Trainer High-Wing (lama)',
    subtitle: 'Gaya bush plane: sayap kotak, strut V, ekor membulat',
    config: {
      planeType: 'trainer',
      name: 'BushTrainer 1300',
      airfoil: '2412',
      wingspan: 1300,
      rootChord: 215,
      tipChord: 215,
      ribCount: 15,
      ribThickness: 5,
      dihedralDeg: 3,
      sweepMm: 0,
      washoutDeg: -1,
      wingMount: 'high',
      wingOffsetX: 150,
      hasWinglets: false,
      tipStyle: 'rounded',
      wingStruts: true,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 46, spanEndPct: 92, chordPct: 25 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 28, shape: 'round', sizeMm: 6, heightMm: 6, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 64, shape: 'square', sizeMm: 5, heightMm: 5, material: 'balsa_3mm' },
      ],
      fuseLength: 880,
      fuseWidth: 88,
      fuseHeight: 118,
      noseLength: 125,
      noseCowlScale: 0.84,
      tailTaper: 0.22,
      tailUpsweep: 0.72,
      formerCount: 8,
      fuseShape: 'box',
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 450,
      hStabChord: 125,
      vStabHeight: 150,
      vStabRoot: 145,
      vStabTip: 105,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 2200,
        posX: 215, posZ: -8, manualOverride: false,
        customLengthMm: 105, customWidthMm: 35, customHeightMm: 24, customWeightG: 185,
      },
      propulsion: {
        mode: 'single_tractor', motorWeightG: 58, motorThrustG: 950, propDiaMm: 228,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 32, avgCruisePowerW: 95,
      },
      electronics: makeElec({ tail: true, tailX: 430, escX: 95, escW: 32 }),
      servoCount: 4,
      servoWeightG: 9,
      rxWeightG: 16,
      sim: { ...DEFAULT_SIM, airspeedKmh: 40 },
    },
  },

  cessna172: {
    type: 'cessna172',
    title: 'Cessna 172 Scale (lama)',
    subtitle: 'High-wing skala: cowling bertingkat, kabin kaca, strut & tricycle gear',
    config: {
      planeType: 'cessna172',
      name: 'Skyhawk 172 (1400)',
      airfoil: '2412',
      wingspan: 1400,
      rootChord: 205,
      tipChord: 155,
      ribCount: 15,
      ribThickness: 5,
      dihedralDeg: 2.5,
      sweepMm: 14,
      washoutDeg: -1.5,
      wingMount: 'high',
      wingOffsetX: 220,
      hasWinglets: false,
      tipStyle: 'rounded',
      wingStruts: true,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 48, spanEndPct: 92, chordPct: 24 },
      flaps: { enabled: true, spanStartPct: 0, spanEndPct: 48, chordPct: 24 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 28, shape: 'round', sizeMm: 6, heightMm: 6, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 64, shape: 'square', sizeMm: 5, heightMm: 5, material: 'balsa_3mm' },
      ],
      fuseLength: 980,
      fuseWidth: 102,
      fuseHeight: 132,
      noseLength: 175,
      noseCowlScale: 0.56,
      tailTaper: 0.22,
      tailUpsweep: 0.65,
      formerCount: 9,
      // Box sides: the built-up kit uses a low side wall ahead of the wing and full-height formers
      fuseShape: 'box',
      fuseProfile: 'cessna_cabin',
      tricycleGear: true,
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 450,
      hStabChord: 120,
      vStabHeight: 165,
      vStabRoot: 170,
      vStabTip: 78,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 2200,
        posX: 255, posZ: -12, manualOverride: false,
        customLengthMm: 105, customWidthMm: 35, customHeightMm: 24, customWeightG: 185,
      },
      propulsion: {
        mode: 'single_tractor', motorWeightG: 64, motorThrustG: 1100, propDiaMm: 254,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 35, avgCruisePowerW: 110,
      },
      electronics: makeElec({ tail: true, tailX: 445, escX: 115, escW: 35 }),
      servoCount: 4,
      servoWeightG: 9,
      rxWeightG: 16,
      sim: { ...DEFAULT_SIM, airspeedKmh: 44 },
    },
  },

  piper_j3: {
    type: 'piper_j3',
    title: 'Piper J-3 Cub (Balsa)',
    subtitle: 'High-wing klasik balsa box ramping: punggung lurus ke ekor, ekor oval & taildragger 3 roda',
    config: {
      planeType: 'piper_j3',
      name: 'Piper J-3 Cub (1560)',
      buildStyle: 'builtup',
      airfoil: '2412',
      wingspan: 1560,
      rootChord: 235,
      tipChord: 235,
      ribCount: 15,
      ribThickness: 5,
      dihedralDeg: 3.0,
      sweepMm: 0,
      washoutDeg: -1.0,
      wingMount: 'high',
      wingOffsetX: 205,
      hasWinglets: false,
      tipStyle: 'rounded',
      wingStruts: true,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 50, spanEndPct: 94, chordPct: 24, tipRoundPct: 25, inboardAngleDeg: 0, outboardAngleDeg: 0 },
      flaps: { enabled: false, spanStartPct: 0, spanEndPct: 48, chordPct: 24 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 28, shape: 'round', sizeMm: 6, heightMm: 6, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 64, shape: 'square', sizeMm: 5, heightMm: 5, material: 'balsa_3mm' },
      ],
      fuseLength: 960,
      fuseWidth: 82,
      fuseHeight: 112,
      noseLength: 160,
      noseCowlScale: 0.56,
      tailTaper: 0.22,
      tailUpsweep: 0.68,
      formerCount: 9,
      fuseShape: 'box',
      fuseProfile: 'cessna_cabin',
      tricycleGear: false,
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 430,
      hStabChord: 128,
      hStabSweepDeg: 0,
      hStabRoundPct: 85,
      elevatorChordPct: 38,
      elevatorTeRoundPct: 75,
      vStabHeight: 148,
      vStabRoot: 160,
      vStabTip: 95,
      vStabSweepDeg: 4,
      vStabRoundPct: 85,
      vStabRudderPct: 40,
      rudderAngleDeg: 0,
      rudderTopRoundPct: 90,
      rudderBotRoundPct: 65,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 2200,
        posX: 240, posZ: -10, manualOverride: false,
        customLengthMm: 105, customWidthMm: 35, customHeightMm: 24, customWeightG: 185,
      },
      propulsion: {
        mode: 'single_tractor', motorWeightG: 64, motorThrustG: 1100, propDiaMm: 254,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 35, avgCruisePowerW: 110,
      },
      electronics: makeElec({ tail: true, tailX: 440, escX: 110, escW: 35 }),
      servoCount: 4,
      servoWeightG: 9,
      rxWeightG: 16,
      sim: { ...DEFAULT_SIM, airspeedKmh: 40 },
    },
  },

  aerobatic: {
    type: 'aerobatic',
    title: 'Sport / Aerobatic',
    subtitle: 'Sayap tengah simetris, lincah untuk 3D',
    config: {
      planeType: 'aerobatic',
      name: 'EdgeSport 1100',
      airfoil: '0012',
      wingspan: 1100,
      rootChord: 240,
      tipChord: 155,
      ribCount: 11,
      ribThickness: 5,
      dihedralDeg: 0,
      sweepMm: 45,
      washoutDeg: 0,
      wingMount: 'mid',
      wingOffsetX: 175,
      hasWinglets: false,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 18, spanEndPct: 96, chordPct: 30 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 32, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 65, shape: 'round', sizeMm: 4, heightMm: 4, material: 'carbon_tube' },
      ],
      fuseLength: 920,
      fuseWidth: 92,
      fuseHeight: 112,
      noseLength: 205,
      tailTaper: 0.26,
      formerCount: 7,
      fuseShape: 'chamfered',
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 410,
      hStabChord: 130,
      vStabHeight: 175,
      vStabRoot: 150,
      vStabTip: 80,
      materials: { ...DEFAULT_MATERIALS, wingRibs: 'balsa_3mm' },
      battery: {
        chemistry: 'lipo', cellsS: 4, parallelP: 1, mah: 2200,
        posX: 255, posZ: 0, manualOverride: false,
        customLengthMm: 105, customWidthMm: 35, customHeightMm: 32, customWeightG: 245,
      },
      propulsion: {
        mode: 'single_tractor', motorWeightG: 82, motorThrustG: 1450, propDiaMm: 254,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 42, avgCruisePowerW: 145,
      },
      electronics: makeElec({ tail: true, tailX: 465, escX: 110, escW: 42, servoW: 12 }),
      servoCount: 4,
      servoWeightG: 12,
      rxWeightG: 16,
      sim: { ...DEFAULT_SIM, gLoad: 6, airspeedKmh: 58 },
    },
  },

  glider: {
    type: 'glider',
    title: 'Motor Glider',
    subtitle: 'Aspect ratio tinggi, Li-Ion long endurance',
    config: {
      planeType: 'glider',
      name: 'ThermalGlide 1800',
      airfoil: 'mh32',
      wingspan: 1800,
      rootChord: 185,
      tipChord: 115,
      ribCount: 19,
      ribThickness: 3,
      dihedralDeg: 6.5,
      sweepMm: 30,
      washoutDeg: -2.5,
      wingMount: 'high',
      wingOffsetX: 215,
      hasWinglets: false,
      wingletHeight: 65,
      controlSurface: { enabled: true, spanStartPct: 48, spanEndPct: 95, chordPct: 22 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 28, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 62, shape: 'round', sizeMm: 5, heightMm: 5, material: 'carbon_tube' },
      ],
      fuseLength: 1040,
      fuseWidth: 84,
      fuseHeight: 84,
      noseLength: 230,
      tailTaper: 0.24,
      formerCount: 8,
      fuseShape: 'chamfered',
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 470,
      hStabChord: 95,
      vStabHeight: 155,
      vStabRoot: 115,
      vStabTip: 65,
      materials: { ...DEFAULT_MATERIALS, wingSkin: 'polyfoam_3mm', wingRibs: 'balsa_3mm' },
      battery: {
        chemistry: 'liion_21700', cellsS: 3, parallelP: 1, mah: 4500,
        posX: 260, posZ: -4, manualOverride: false,
        customLengthMm: 76, customWidthMm: 69, customHeightMm: 25, customWeightG: 225,
      },
      propulsion: {
        mode: 'single_tractor', motorWeightG: 65, motorThrustG: 1050, propDiaMm: 254,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 35, avgCruisePowerW: 72,
      },
      electronics: makeElec({ tail: true, tailX: 480, escX: 115, escW: 35, ailSpan: 55 }),
      servoCount: 4,
      servoWeightG: 9,
      rxWeightG: 18,
      sim: { ...DEFAULT_SIM, gLoad: 3, airspeedKmh: 36 },
    },
  },

  plank: {
    type: 'plank',
    title: 'Plank Wing',
    subtitle: 'Sayap lurus tanpa ekor, airfoil reflex / KFm4, ringkas',
    config: {
      planeType: 'plank',
      name: 'ReflexPlank 1000',
      airfoil: 'kfm4',
      wingspan: 1000,
      rootChord: 240,
      tipChord: 220,
      ribCount: 11,
      ribThickness: 5,
      dihedralDeg: 2,
      sweepMm: 12,
      washoutDeg: -1,
      wingMount: 'mid',
      wingOffsetX: 185,
      hasWinglets: true,
      wingletHeight: 95,
      controlSurface: { enabled: true, spanStartPct: 22, spanEndPct: 95, chordPct: 22 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 25, shape: 'round', sizeMm: 6, heightMm: 6, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 60, shape: 'square', sizeMm: 5, heightMm: 5, material: 'pine_strip' },
      ],
      fuseLength: 440,
      fuseWidth: 78,
      fuseHeight: 72,
      noseLength: 100,
      tailTaper: 0.55,
      formerCount: 5,
      fuseShape: 'chamfered',
      hasTail: false,
      hasTwinBoom: false,
      hStabSpan: 0,
      hStabChord: 0,
      vStabHeight: 115,
      vStabRoot: 135,
      vStabTip: 75,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 1500,
        posX: 65, posZ: 0, manualOverride: false,
        customLengthMm: 86, customWidthMm: 34, customHeightMm: 22, customWeightG: 135,
      },
      propulsion: {
        mode: 'single_pusher', motorWeightG: 48, motorThrustG: 820, propDiaMm: 178,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 28, avgCruisePowerW: 85,
      },
      electronics: makeElec({ tail: false, escX: 310, escW: 28, vtx: true, vtxX: 245, cam: true, camX: 35, ailSpan: 45 }),
      servoCount: 2,
      servoWeightG: 9,
      rxWeightG: 14,
      sim: { ...DEFAULT_SIM, airspeedKmh: 48 },
    },
  },

  flying_wing: {
    type: 'flying_wing',
    title: 'Flying Wing (Plank / Swept / Delta)',
    subtitle: 'Tanpa ekor, pusher. Atur sweep & chord di tab Wing: lurus (plank), swept, sampai delta',
    config: {
      planeType: 'flying_wing',
      name: 'FPV-Wing 1200',
      airfoil: 'mh60_10',
      wingspan: 1200,
      rootChord: 280,
      tipChord: 150,
      ribCount: 13,
      ribThickness: 5,
      dihedralDeg: 1.5,
      sweepMm: 235,
      washoutDeg: -2.5,
      wingMount: 'mid',
      wingOffsetX: 95,
      hasWinglets: true,
      wingletHeight: 110,
      controlSurface: { enabled: true, spanStartPct: 24, spanEndPct: 94, chordPct: 22 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 28, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 62, shape: 'round', sizeMm: 5, heightMm: 5, material: 'carbon_tube' },
      ],
      fuseLength: 440,
      fuseWidth: 88,
      fuseHeight: 74,
      noseLength: 120,
      tailTaper: 0.50,
      formerCount: 5,
      fuseShape: 'box',
      hasTail: false,
      hasTwinBoom: false,
      hStabSpan: 0,
      hStabChord: 0,
      vStabHeight: 0,
      vStabRoot: 0,
      vStabTip: 0,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'liion_18650', cellsS: 4, parallelP: 1, mah: 3000,
        posX: 150, posZ: 0, manualOverride: false,
        customLengthMm: 71, customWidthMm: 41, customHeightMm: 41, customWeightG: 205,
      },
      propulsion: {
        mode: 'single_pusher', motorWeightG: 56, motorThrustG: 1050, propDiaMm: 203,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 32, avgCruisePowerW: 95,
      },
      electronics: makeElec({ tail: false, escX: 315, escW: 32, vtx: true, vtxX: 250, cam: true, camX: 38, ailSpan: 44, servoW: 12 }),
      servoCount: 2,
      servoWeightG: 12,
      rxWeightG: 22,
      sim: { ...DEFAULT_SIM, airspeedKmh: 55 },
    },
  },

  delta: {
    type: 'delta',
    title: 'Delta Wing',
    subtitle: 'Sweep ekstrem 45°+, MH60 cepat & super lincah',
    config: {
      planeType: 'delta',
      name: 'RazorDelta 900',
      airfoil: 'mh60_10',
      wingspan: 900,
      rootChord: 420,
      tipChord: 85,
      ribCount: 11,
      ribThickness: 5,
      dihedralDeg: 0,
      sweepMm: 350,
      washoutDeg: -1.5,
      wingMount: 'mid',
      wingOffsetX: 120,
      hasWinglets: false,
      wingletHeight: 80,
      controlSurface: { enabled: true, spanStartPct: 20, spanEndPct: 92, chordPct: 20 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 34, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 72, shape: 'round', sizeMm: 5, heightMm: 5, material: 'carbon_tube' },
      ],
      fuseLength: 590,
      fuseWidth: 82,
      fuseHeight: 74,
      noseLength: 140,
      tailTaper: 0.45,
      formerCount: 6,
      fuseShape: 'chamfered',
      hasTail: false,
      hasTwinBoom: false,
      hStabSpan: 0,
      hStabChord: 0,
      vStabHeight: 160,
      vStabRoot: 210,
      vStabTip: 85,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'lipo', cellsS: 4, parallelP: 1, mah: 2200,
        posX: 185, posZ: 0, manualOverride: false,
        customLengthMm: 105, customWidthMm: 35, customHeightMm: 32, customWeightG: 245,
      },
      propulsion: {
        mode: 'single_pusher', motorWeightG: 68, motorThrustG: 1350, propDiaMm: 178,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 42, avgCruisePowerW: 165,
      },
      electronics: makeElec({ tail: false, escX: 430, escW: 42, vtx: true, vtxX: 330, cam: true, camX: 45, ailSpan: 42, servoW: 12 }),
      servoCount: 2,
      servoWeightG: 12,
      rxWeightG: 16,
      sim: { ...DEFAULT_SIM, gLoad: 7, airspeedKmh: 85 },
    },
  },

  jet_edf: {
    type: 'jet_edf',
    title: 'Jet EDF (64mm)',
    subtitle: 'Ducted fan di dalam fuselage + swept jet wing',
    config: {
      planeType: 'jet_edf',
      name: 'ViperEDF 64',
      airfoil: '0012',
      wingspan: 960,
      rootChord: 280,
      tipChord: 115,
      ribCount: 11,
      ribThickness: 5,
      dihedralDeg: 1,
      sweepMm: 155,
      washoutDeg: -1.5,
      wingMount: 'mid',
      wingOffsetX: 300,
      hasWinglets: false,
      wingletHeight: 60,
      controlSurface: { enabled: true, spanStartPct: 26, spanEndPct: 92, chordPct: 24 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 34, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 68, shape: 'round', sizeMm: 5, heightMm: 5, material: 'carbon_tube' },
      ],
      fuseLength: 960,
      fuseWidth: 106,
      fuseHeight: 108,
      noseLength: 240,
      tailTaper: 0.62,
      formerCount: 8,
      fuseShape: 'chamfered',
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 390,
      hStabChord: 115,
      vStabHeight: 175,
      vStabRoot: 185,
      vStabTip: 75,
      materials: { ...DEFAULT_MATERIALS, wingRibs: 'balsa_3mm', fuselage: 'polyfoam_5mm' },
      battery: {
        chemistry: 'lipo', cellsS: 4, parallelP: 1, mah: 3300,
        posX: 300, posZ: 10, manualOverride: false,
        customLengthMm: 122, customWidthMm: 42, customHeightMm: 34, customWeightG: 340,
      },
      propulsion: {
        mode: 'edf', motorWeightG: 145, motorThrustG: 1400, propDiaMm: 64,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 65, avgCruisePowerW: 320,
      },
      electronics: makeElec({ tail: true, tailX: 690, escX: 500, escW: 65, servoW: 12 }),
      servoCount: 4,
      servoWeightG: 12,
      rxWeightG: 18,
      sim: { ...DEFAULT_SIM, gLoad: 7, airspeedKmh: 105 },
    },
  },

  twin_motor: {
    type: 'twin_motor',
    title: 'Twin Motor Wing',
    subtitle: '2 motor pod/nacelle di sayap kiri-kanan, payload besar',
    config: {
      planeType: 'twin_motor',
      name: 'TwinCargo 1400',
      airfoil: '2415',
      wingspan: 1400,
      rootChord: 225,
      tipChord: 170,
      ribCount: 15,
      ribThickness: 5,
      dihedralDeg: 3.5,
      sweepMm: 15,
      washoutDeg: -1.5,
      wingMount: 'high',
      wingOffsetX: 250,
      hasWinglets: false,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 45, spanEndPct: 95, chordPct: 24 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 30, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 64, shape: 'square', sizeMm: 6, heightMm: 6, material: 'pine_strip' },
      ],
      fuseLength: 980,
      fuseWidth: 104,
      fuseHeight: 118,
      noseLength: 210,
      tailTaper: 0.32,
      formerCount: 8,
      fuseShape: 'chamfered',
      hasTail: true,
      hasTwinBoom: false,
      hStabSpan: 480,
      hStabChord: 125,
      vStabHeight: 185,
      vStabRoot: 150,
      vStabTip: 85,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'liion_21700', cellsS: 4, parallelP: 1, mah: 4500,
        posX: 270, posZ: -8, manualOverride: false,
        customLengthMm: 76, customWidthMm: 48, customHeightMm: 48, customWeightG: 295,
      },
      propulsion: {
        mode: 'twin_wing', motorWeightG: 54, motorThrustG: 850, propDiaMm: 203,
        twinSpanRatio: 0.33, edfDiaMm: 64, escWeightG: 30, avgCruisePowerW: 155,
      },
      electronics: makeElec({ tail: true, tailX: 540, escX: 300, escW: 30, cam: true, camX: 45, ailSpan: 55, servoW: 12 }),
      servoCount: 4,
      servoWeightG: 12,
      rxWeightG: 20,
      sim: { ...DEFAULT_SIM, airspeedKmh: 48 },
    },
  },

  twin_boom: {
    type: 'twin_boom',
    title: 'Twin-Boom Pusher',
    subtitle: 'Pusher FPV / mapping, 2 boom karbon, nose super lega',
    config: {
      planeType: 'twin_boom',
      name: 'MapperBoom 1500',
      airfoil: '4412',
      wingspan: 1500,
      rootChord: 215,
      tipChord: 175,
      ribCount: 15,
      ribThickness: 5,
      dihedralDeg: 3,
      sweepMm: 10,
      washoutDeg: -1.5,
      wingMount: 'high',
      wingOffsetX: 255,
      hasWinglets: false,
      wingletHeight: 70,
      controlSurface: { enabled: true, spanStartPct: 48, spanEndPct: 94, chordPct: 24 },
      spars: [
        { id: 'main', name: 'Main Spar', enabled: true, posPercent: 30, shape: 'round', sizeMm: 8, heightMm: 8, material: 'carbon_tube' },
        { id: 'rear', name: 'Rear Spar', enabled: true, posPercent: 65, shape: 'round', sizeMm: 5, heightMm: 5, material: 'carbon_tube' },
      ],
      fuseLength: 940,
      fuseWidth: 108,
      fuseHeight: 102,
      noseLength: 195,
      tailTaper: 0.42,
      formerCount: 6,
      fuseShape: 'chamfered',
      hasTail: true,
      hasTwinBoom: true,
      hStabSpan: 460,
      hStabChord: 110,
      vStabHeight: 145,
      vStabRoot: 125,
      vStabTip: 75,
      materials: { ...DEFAULT_MATERIALS },
      battery: {
        chemistry: 'liion_21700', cellsS: 4, parallelP: 2, mah: 9000,
        posX: 205, posZ: -6, manualOverride: false,
        customLengthMm: 148, customWidthMm: 48, customHeightMm: 48, customWeightG: 575,
      },
      propulsion: {
        mode: 'single_pusher', motorWeightG: 72, motorThrustG: 1350, propDiaMm: 228,
        twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 38, avgCruisePowerW: 125,
      },
      electronics: makeElec({ tail: true, tailX: 520, escX: 495, escW: 38, vtx: true, vtxX: 390, cam: true, camX: 40, ailSpan: 55, servoW: 12 }),
      servoCount: 4,
      servoWeightG: 12,
      rxWeightG: 26,
      sim: { ...DEFAULT_SIM, airspeedKmh: 46 },
    },
  },
};

/**
 * Cessna 172 copies: the fuselage at its full-size proportion to the span. The 172 is 27 ft 2 in long
 * (spinner to rudder) for a 36 ft 1 in span = 75.3 %; the body here starts behind the spinner (~3 % of the
 * span), so 72 %. Nose and wing station stretch with it, so the cabin and the wing keep their place along
 * the body. The retired original keeps its own length.
 */
export const CESSNA_SCALE_LENGTH_PCT = 72;
/**
 * Full-size C172 body section against its length (8.28 m): about 1.08 m wide outside (39.5 in cabin +
 * skin) and 1.35 m belly to cabin roof (48 in cabin + floor and skin), ≈ 13 % and 16 % of the length.
 */
export const CESSNA_SCALE_WIDTH_PCT = 13;
export const CESSNA_SCALE_HEIGHT_PCT = 16;
function cessnaScaleLength<T extends Pick<PlaneConfig, 'wingspan' | 'fuseLength' | 'noseLength' | 'wingOffsetX' | 'fuseWidth' | 'fuseHeight'>>(
  c: T,
  { section = true }: { section?: boolean } = {}
): T {
  const k = (c.wingspan * CESSNA_SCALE_LENGTH_PCT) / 100 / c.fuseLength;
  const L = Math.round(c.fuseLength * k);
  return {
    ...c,
    fuseLength: L,
    noseLength: Math.round(c.noseLength * k),
    wingOffsetX: Math.round(c.wingOffsetX * k),
    // The scale section too (balsa kits); the 5 mm foam box keeps its slimmer section (weight)
    ...(section ? { fuseWidth: Math.round((L * CESSNA_SCALE_WIDTH_PCT) / 100), fuseHeight: Math.round((L * CESSNA_SCALE_HEIGHT_PCT) / 100) } : {}),
  };
}

/**
 * Cessna 172 v2: a copy of the Cessna 172 preset. Airframe experiments are switched on for this
 * copy only (by its planeType), so the original Cessna kit stays as it is.
 */
const CESSNA_V2: PresetMeta = {
  type: 'cessna172_v2',
  title: 'Cessna 172 (Balsa)',
  subtitle: 'High-wing skala balsa: kabin berjendela, strut & tricycle gear, rangka truss ringan',
  config: cessnaScaleLength({ ...structuredClone(BASE_PRESETS.cessna172.config), planeType: 'cessna172_v2', name: 'Skyhawk 172 (1400)' }),
};

/**
 * Cessna 172 Foam: dedicated polyfoam 5mm kit with solid sidewalls (cabin windows only),
 * solid 5mm top/bottom walls, solid 5mm foam tail sheets, and sparser ribs/formers.
 */
const CESSNA_FOAM: PresetMeta = {
  type: 'cessna172_foam',
  title: 'Cessna 172 (Foam)',
  subtitle: 'High-wing skala polyfoam 5mm: sidewall rapat berjendela, top/bottom wall, ekor solid',
  config: cessnaScaleLength({
    ...structuredClone(BASE_PRESETS.cessna172.config),
    planeType: 'cessna172_foam',
    name: 'Skyhawk 172 Foam (1520)',
    buildStyle: 'hybrid',
    wingspan: 1520,
    rootChord: 215,
    fuseLength: 1010,
    fuseWidth: 108,
    fuseHeight: 134,
    ribCount: 9,
    ribThickness: 5,
    formerCount: 7,
    propulsion: {
      ...structuredClone(BASE_PRESETS.cessna172.config.propulsion),
      motorWeightG: 54,
      motorThrustG: 940,
      propDiaMm: 229,
    },
    materials: { ...DEFAULT_MATERIALS, wingSkin: 'polyfoam_3mm' },
  }, { section: false }),
};

/**
 * Option A: Cessna 172 balsa box cabin + chamfered stringer turtle deck on the rear spine.
 */
const CESSNA_CHAMFER_DECK: PresetMeta = {
  type: 'cessna172_chamfer_deck',
  title: 'Cessna 172 (Turtle Deck)',
  subtitle: 'Balsa box kabin berjendela + punggung ekor chamfered (stringer turtle deck)',
  config: cessnaScaleLength({
    ...structuredClone(BASE_PRESETS.cessna172.config),
    planeType: 'cessna172_chamfer_deck',
    name: 'Skyhawk 172 Turtle Deck (1400)',
    buildStyle: 'builtup',
    fuseShape: 'box',
    turtleDeck: { enabled: true, heightMm: 16, topWidthPct: 68, stringerMm: 5 },
  }),
};

/**
 * Option B: Cessna 172 with a box cabin and a frame tail cone (shaped formers, side-wall band, ply stringers).
 */
const CESSNA_CHAMFER: PresetMeta = {
  type: 'cessna172_chamfer',
  title: 'Cessna 172 (Chamfered)',
  subtitle: 'Kabin box wall penuh + pintu; ekor rangka: former membulat, wall pita tengah, stringer balsa',
  config: cessnaScaleLength({
    ...structuredClone(BASE_PRESETS.cessna172.config),
    planeType: 'cessna172_chamfer',
    name: 'Skyhawk 172 Chamfered (1506)',
    buildStyle: 'builtup',
    fuseShape: 'chamfered',
    fuseFrame: { ...DEFAULT_FUSE_FRAME },
    wingspan: 1506,
    rootChord: 210,
    fuseLength: 995,
  }),
};

/**
 * Trainer v2: a copy of the Trainer preset with a turtle deck (chamfered top corners) on the tail, built
 * as deck formers + stringers over the box. The original Trainer stays a plain box.
 */
const TRAINER_V2: PresetMeta = {
  type: 'trainer_v2',
  title: 'Trainer (L/M/H Wing)',
  subtitle: 'Sayap kotak, ekor membulat, turtle deck; posisi sayap low / mid / high (high: strut V)',
  config: {
    ...structuredClone(BASE_PRESETS.trainer.config),
    planeType: 'trainer_v2',
    name: 'BushTrainer 1300',
    turtleDeck: { enabled: true, heightMm: 17, topWidthPct: 70, stringerMm: 5 },
  },
};

const COPIES: Partial<Record<PlaneType, [PlaneType, PresetMeta][]>> = {
  trainer: [['trainer_v2', TRAINER_V2]],
  cessna172: [
    ['cessna172_v2', CESSNA_V2],
    ['cessna172_foam', CESSNA_FOAM],
    ['cessna172_chamfer_deck', CESSNA_CHAMFER_DECK],
    ['cessna172_chamfer', CESSNA_CHAMFER],
  ],
};

/** All presets, each experimental copy listed right after its original. */
export const PLANE_PRESETS = Object.fromEntries(
  Object.entries(BASE_PRESETS).flatMap(([k, v]) => {
    const copies = COPIES[k as PlaneType];
    return copies ? [[k, v], ...copies] : [[k, v]];
  }),
) as Record<PlaneType, PresetMeta>;

/**
 * Release status of each model in the picker (StartScreen):
 * - 'ready': offered.
 * - 'soon': shown greyed out with a "Segera" label, not selectable (still being finished).
 * - 'hidden': not shown. The original Trainer and Cessna 172 are retired in favour of their v2 copies
 *   (shown under the original titles); Plank and Delta are the same tailless model as the flying wing
 *   with other wing settings (its Wing tab variants), so only that one is offered.
 * Every config stays in PLANE_PRESETS, so saved designs of any model still open.
 */
export type ModelStatus = 'ready' | 'soon' | 'hidden';
export const MODEL_STATUS: Record<PlaneType, ModelStatus> = {
  cessna172_v2: 'ready',
  cessna172_chamfer_deck: 'ready',
  cessna172_chamfer: 'ready',
  cessna172_foam: 'ready',
  piper_j3: 'ready',
  flying_wing: 'ready',
  trainer_v2: 'soon',
  aerobatic: 'soon',
  glider: 'soon',
  jet_edf: 'soon',
  twin_motor: 'soon',
  twin_boom: 'soon',
  trainer: 'hidden',
  cessna172: 'hidden',
  plank: 'hidden',
  delta: 'hidden',
};

/** Presets shown in the picker: ready ones first, then the 'soon' ones. */
export const PRESET_LIST: PresetMeta[] = Object.values(PLANE_PRESETS)
  .filter((p) => MODEL_STATUS[p.type] !== 'hidden')
  .sort((a, b) => Number(MODEL_STATUS[a.type] !== 'ready') - Number(MODEL_STATUS[b.type] !== 'ready'));

/** Model a first visit opens with: the first ready one. */
export const DEFAULT_PRESET_TYPE: PlaneType = PRESET_LIST.find((p) => MODEL_STATUS[p.type] === 'ready')?.type ?? 'cessna172_v2';

/**
 * Wing positions a model can take. The "Mount Sayap" choice shows only where there is more than one
 * (a scale Cessna stays high-wing; a tailless wing has no fuselage to mount on).
 */
const WING_MOUNTS: Record<PlaneType, WingMount[]> = {
  trainer: ['low', 'mid', 'high'],
  trainer_v2: ['low', 'mid', 'high'],
  cessna172: ['high'],
  cessna172_v2: ['high'],
  cessna172_foam: ['high'],
  cessna172_chamfer_deck: ['high'],
  cessna172_chamfer: ['high'],
  piper_j3: ['high'],
  aerobatic: ['low', 'mid'],
  glider: ['high'],
  plank: [],
  flying_wing: [],
  delta: [],
  jet_edf: ['low', 'mid'],
  twin_motor: ['high'],
  twin_boom: ['high'],
};

export function getWingMountOptions(type: PlaneType): WingMount[] {
  return WING_MOUNTS[type] ?? ['low', 'mid', 'high'];
}

/** Tailless flying wings (plank / swept / delta / slope wing are one model with different wing settings). */
export function isTaillessWing(type: PlaneType): boolean {
  return type === 'flying_wing' || type === 'plank' || type === 'delta';
}

export type WingVariantId = NonNullable<PlaneConfig['wingVariant']>;

/**
 * The flying wing variant a design is built on: the one last applied (cfg.wingVariant), else the
 * variant whose wing matches (designs made before the field existed).
 */
export function getWingVariantId(cfg: PlaneConfig): WingVariantId | null {
  if (cfg.wingVariant) return cfg.wingVariant;
  const v = WING_VARIANTS.find(
    (w) => w.config.airfoil === cfg.airfoil && w.config.wingspan === cfg.wingspan && w.config.sweepMm === cfg.sweepMm
  );
  return v?.id ?? null;
}

/**
 * Slope wing: a light forward-swept tailless glider (tips ahead of the root, unlike the swept-back
 * variants) with a long forward pod (hand-launched, slope or thermal), small pusher for the climb, no
 * FPV gear. The reflex airfoil carries the pitch trim, so no washout.
 */
const SLOPE_WING: PlaneConfig = {
  ...structuredClone(BASE_PRESETS.flying_wing.config),
  name: 'Slope Wing 1000',
  airfoil: 's5010_reflex',
  wingspan: 1000,
  rootChord: 230,
  tipChord: 115,
  ribCount: 13,
  dihedralDeg: 2,
  sweepMm: -100,
  washoutDeg: 0,
  // Forward sweep puts the MAC ahead of the root: the wing sits further back on the pod to balance
  wingOffsetX: 340,
  hasWinglets: true,
  wingletHeight: 70,
  controlSurface: { enabled: true, spanStartPct: 22, spanEndPct: 95, chordPct: 20 },
  fuseLength: 590,
  fuseWidth: 60,
  fuseHeight: 58,
  noseLength: 150,
  battery: {
    chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 1000,
    posX: 120, posZ: 0, manualOverride: false,
    customLengthMm: 70, customWidthMm: 31, customHeightMm: 20, customWeightG: 85,
  },
  propulsion: {
    mode: 'single_pusher', motorWeightG: 38, motorThrustG: 650, propDiaMm: 152,
    twinSpanRatio: 0.34, edfDiaMm: 64, escWeightG: 20, avgCruisePowerW: 45,
  },
  electronics: makeElec({ tail: false, escX: 400, escW: 20, ailSpan: 44 }),
  servoWeightG: 9,
  rxWeightG: 10,
  sim: { ...DEFAULT_SIM, airspeedKmh: 42 },
};

/** Starting points for the flying wing, applied from the Wing tab (they replace the wing and the pod). */
export const WING_VARIANTS: { id: WingVariantId; title: string; desc: string; config: PlaneConfig }[] = [
  { id: 'plank', title: 'Plank', desc: 'Sayap lurus, chord besar, airfoil reflex KFm4', config: BASE_PRESETS.plank.config },
  { id: 'swept', title: 'Swept', desc: 'Sweep sedang + winglet, FPV jarak jauh', config: BASE_PRESETS.flying_wing.config },
  { id: 'delta', title: 'Delta', desc: 'Sweep ekstrem, chord akar besar, cepat', config: BASE_PRESETS.delta.config },
  { id: 'slope', title: 'Slope Wing', desc: 'Glider swept forward, moncong panjang, motor kecil', config: SLOPE_WING },
];
