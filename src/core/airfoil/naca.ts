import type { AirfoilId, PlaneConfig } from '../types';

export interface AirfoilMeta {
  id: AirfoilId;
  name: string;
  group: 'Polyfoam KFm' | 'Flying Wing / Reflex' | 'Glider / Racer' | 'NACA Classic';
  tag: string;
  tags: string[];
  thicknessRatio: number;
  alphaZeroLiftDeg: number;
  clMax: number;
  cd0: number;
  cm0: number;
  isReflex: boolean;
  isStepped: boolean;
}

export const AIRFOIL_META: Record<AirfoilId, AirfoilMeta> = {
  // === POLYFOAM KLINE-FOGELMAN (STEPPED) ===
  kfm2: {
    id: 'kfm2',
    name: 'KFm 2 — Step 50%',
    group: 'Polyfoam KFm',
    tag: 'Flat-bottom Polyfoam, gampang potong & high-lift',
    tags: ['polyfoam', 'stepped', 'trainer', 'easy-build'],
    thicknessRatio: 0.095,
    alphaZeroLiftDeg: -2.6,
    clMax: 1.32,
    cd0: 0.019,
    cm0: -0.04,
    isReflex: false,
    isStepped: true,
  },
  kfm3: {
    id: 'kfm3',
    name: 'KFm 3 — Double Step',
    group: 'Polyfoam KFm',
    tag: '2 tingkat (50% & 75%), lift tinggi & glide mantap',
    tags: ['polyfoam', '2-step', 'glider', 'cargo'],
    thicknessRatio: 0.11,
    alphaZeroLiftDeg: -3.2,
    clMax: 1.42,
    cd0: 0.020,
    cm0: -0.05,
    isReflex: false,
    isStepped: true,
  },
  kfm4: {
    id: 'kfm4',
    name: 'KFm 4 — Symmetric Step',
    group: 'Polyfoam KFm',
    tag: 'Step atas & bawah 50%, ideal buat Aerobatic / Delta / Plank Polyfoam',
    tags: ['polyfoam', 'symmetric', 'delta', 'aerobatic'],
    thicknessRatio: 0.105,
    alphaZeroLiftDeg: 0.0,
    clMax: 1.20,
    cd0: 0.018,
    cm0: 0.0,
    isReflex: true,
    isStepped: true,
  },

  // === FLYING WING / REFLEX ===
  mh60_10: {
    id: 'mh60_10',
    name: 'MH 60 — 10%',
    group: 'Flying Wing / Reflex',
    tag: 'Standar emas Flying Wing, Jet & Plank cepat',
    tags: ['reflexed', 'flying-wing', 'jet', 'plank'],
    thicknessRatio: 0.101,
    alphaZeroLiftDeg: -0.9,
    clMax: 1.14,
    cd0: 0.0105,
    cm0: 0.028,
    isReflex: true,
    isStepped: false,
  },
  mh60_12: {
    id: 'mh60_12',
    name: 'MH 60 — 12%',
    group: 'Flying Wing / Reflex',
    tag: 'MH60 lebih tebal — lift lebih kuat di kecepatan rendah',
    tags: ['reflexed', 'micro', 'more-lift', 'low-speed'],
    thicknessRatio: 0.12,
    alphaZeroLiftDeg: -1.1,
    clMax: 1.22,
    cd0: 0.012,
    cm0: 0.026,
    isReflex: true,
    isStepped: false,
  },
  mh45_reflex: {
    id: 'mh45_reflex',
    name: 'MH 45 — 9.8%',
    group: 'Flying Wing / Reflex',
    tag: 'Low-drag reflex untuk FPV Wing & Delta cepat',
    tags: ['reflexed', 'delta', 'fast', 'fpv'],
    thicknessRatio: 0.098,
    alphaZeroLiftDeg: -1.1,
    clMax: 1.12,
    cd0: 0.011,
    cm0: 0.025,
    isReflex: true,
    isStepped: false,
  },
  s5010_reflex: {
    id: 's5010_reflex',
    name: 'S5010 Reflex — 10.5%',
    group: 'Flying Wing / Reflex',
    tag: 'High-reflex khusus Plank Wing lurus',
    tags: ['reflexed', 'plank', 'stable'],
    thicknessRatio: 0.105,
    alphaZeroLiftDeg: -0.8,
    clMax: 1.15,
    cd0: 0.012,
    cm0: 0.038,
    isReflex: true,
    isStepped: false,
  },

  // === GLIDER / RACER ===
  mh32: {
    id: 'mh32',
    name: 'MH 32 — 8.7%',
    group: 'Glider / Racer',
    tag: 'Pylon racer & F3B/F3J sailplane — glide ratio super tinggi',
    tags: ['cambered', 'glider', 'racer', 'efficient'],
    thicknessRatio: 0.087,
    alphaZeroLiftDeg: -2.4,
    clMax: 1.36,
    cd0: 0.0095,
    cm0: -0.055,
    isReflex: false,
    isStepped: false,
  },

  // === NACA CLASSIC ===
  '2412': {
    id: '2412',
    name: 'NACA 2412 — 12%',
    group: 'NACA Classic',
    tag: 'Trainer / Twin-Boom / All-round serbaguna',
    tags: ['cambered', 'trainer', 'all-round'],
    thicknessRatio: 0.12,
    alphaZeroLiftDeg: -2.1,
    clMax: 1.35,
    cd0: 0.014,
    cm0: -0.05,
    isReflex: false,
    isStepped: false,
  },
  '4412': {
    id: '4412',
    name: 'NACA 4412 — 12%',
    group: 'NACA Classic',
    tag: 'High-Lift / STOL / Bush Plane lambat',
    tags: ['high-lift', 'stol', 'slow-flyer'],
    thicknessRatio: 0.12,
    alphaZeroLiftDeg: -4.0,
    clMax: 1.52,
    cd0: 0.016,
    cm0: -0.09,
    isReflex: false,
    isStepped: false,
  },
  '4415': {
    id: '4415',
    name: 'NACA 4415 — 15%',
    group: 'NACA Classic',
    tag: 'Tebal high-lift — kuat & angkat beban berat',
    tags: ['high-lift', 'thick', 'glider', 'cargo'],
    thicknessRatio: 0.15,
    alphaZeroLiftDeg: -4.1,
    clMax: 1.55,
    cd0: 0.017,
    cm0: -0.09,
    isReflex: false,
    isStepped: false,
  },
  '2415': {
    id: '2415',
    name: 'NACA 2415 — 15%',
    group: 'NACA Classic',
    tag: 'Trainer tebal & Twin Motor Cargo',
    tags: ['cambered', 'thick', 'twin'],
    thicknessRatio: 0.15,
    alphaZeroLiftDeg: -2.0,
    clMax: 1.40,
    cd0: 0.016,
    cm0: -0.05,
    isReflex: false,
    isStepped: false,
  },
  '0012': {
    id: '0012',
    name: 'NACA 0012 — 12%',
    group: 'NACA Classic',
    tag: 'Simetris — Aerobatic, Jet EDF & Tail',
    tags: ['symmetric', 'aerobatic', 'jet'],
    thicknessRatio: 0.12,
    alphaZeroLiftDeg: 0.0,
    clMax: 1.18,
    cd0: 0.012,
    cm0: 0.0,
    isReflex: false,
    isStepped: false,
  },
  '0015': {
    id: '0015',
    name: 'NACA 0015 — 15%',
    group: 'NACA Classic',
    tag: 'Simetris tebal untuk 3D Aerobatic ekstrem',
    tags: ['symmetric', '3d-aero', 'thick'],
    thicknessRatio: 0.15,
    alphaZeroLiftDeg: 0.0,
    clMax: 1.24,
    cd0: 0.014,
    cm0: 0.0,
    isReflex: false,
    isStepped: false,
  },
};

export interface AirfoilProfile {
  upper: [number, number][];
  lower: [number, number][];
  loop: [number, number][];
  meta: AirfoilMeta;
}

function generateKFmProfile(
  id: 'kfm2' | 'kfm3' | 'kfm4',
  numPts: number,
  meta: AirfoilMeta,
  scale = 1,
): AirfoilProfile {
  const upper: [number, number][] = [];
  const lower: [number, number][] = [];
  const tLayer = 0.036 * scale; // ~5mm foam on ~140mm chord visual ratio, scaled with thickness override

  for (let i = 0; i <= numPts; i++) {
    const xc = i / numPts;
    // Rounded leading edge nose blend over first 8% chord
    const leNose = xc < 0.08 ? Math.sqrt(xc / 0.08) : 1.0;

    let zu = 0;
    let zl = 0;

    if (id === 'kfm2') {
      // Base foam sheet + 1 upper step up to 50% chord
      zl = -tLayer * 0.5 * leNose;
      if (xc <= 0.50) {
        zu = tLayer * 1.55 * leNose;
      } else {
        // Taper smoothly toward TE
        zu = tLayer * 0.55 * (1 - (xc - 0.5) * 0.55);
      }
      if (xc > 0.94) zl *= (1 - xc) / 0.06;
    } else if (id === 'kfm3') {
      // Base sheet + step at 50% + second step at 75%
      zl = -tLayer * 0.45 * leNose;
      if (xc <= 0.48) {
        zu = tLayer * 2.15 * leNose;
      } else if (xc <= 0.74) {
        zu = tLayer * 1.30;
      } else {
        zu = tLayer * 0.55 * (1 - (xc - 0.74) * 1.4);
      }
      if (xc > 0.94) zl *= (1 - xc) / 0.06;
    } else {
      // KFm4: Symmetric step on BOTH upper and lower surfaces at 50% chord!
      if (xc <= 0.50) {
        zu = tLayer * 1.45 * leNose;
        zl = -tLayer * 1.45 * leNose;
      } else {
        const te = 1 - (xc - 0.5) * 0.7;
        zu = tLayer * 0.52 * te;
        zl = -tLayer * 0.52 * te;
      }
    }

    if (i === 0) {
      zu = 0;
      zl = 0;
    } else if (i === numPts) {
      zu = 0;
      zl = 0;
    }

    upper.push([xc, zu]);
    lower.push([xc, zl]);
  }

  const loop: [number, number][] = [];
  for (let i = numPts; i >= 0; i--) loop.push(upper[i]);
  for (let i = 1; i <= numPts; i++) loop.push(lower[i]);
  return { upper, lower, loop, meta };
}

/** Clamp custom thickness percentage to a safe aerodynamic/structural range (5%..22%). */
export function clampAirfoilThicknessPct(pct: number): number {
  return Math.min(22, Math.max(5, pct));
}

/**
 * Resolve effective airfoil metadata (name, thicknessRatio, Cd0, Cl_max) taking an optional
 * custom thickness (% chord) override into account. Returns the exact base metadata when unset.
 */
export function getEffectiveAirfoilMeta(cfg: Pick<PlaneConfig, 'airfoil' | 'airfoilThicknessPct'>): AirfoilMeta {
  const base = AIRFOIL_META[cfg.airfoil] ?? AIRFOIL_META['2412'];
  if (cfg.airfoilThicknessPct === undefined) return base;
  const clampedPct = clampAirfoilThicknessPct(cfg.airfoilThicknessPct);
  const t = clampedPct / 100;
  if (Math.abs(t - base.thicknessRatio) < 1e-4) return base;
  const dt = t - base.thicknessRatio;
  // Hoerner / Raymer airfoil form-factor scaling: ff = 1 + 2(t/c) + 60(t/c)^4
  const ffBase = 1 + 2 * base.thicknessRatio + 60 * Math.pow(base.thicknessRatio, 4);
  const ffNew = 1 + 2 * t + 60 * Math.pow(t, 4);
  const cd0 = Math.max(0.0055, base.cd0 * (ffNew / ffBase));
  // Thin airfoils (<9%) lose peak Cl_max due to leading-edge separation; thicker sections gain mildly
  const thinPenalty = t < 0.09 ? (0.09 - t) * 3.5 : 0;
  const thickGain = dt > 0 ? Math.min(0.12, dt * 1.4) : Math.max(-0.08, dt * 0.9);
  const clMax = Math.max(0.82, Math.min(1.75, base.clMax + thickGain - thinPenalty));
  const pctStr = clampedPct.toFixed(1).replace(/\.0$/, '');
  const baseLabel = base.name.replace(/\s*—\s*[\d.]+%$/, '');
  return {
    ...base,
    name: `${baseLabel} — ${pctStr}%`,
    thicknessRatio: t,
    cd0,
    clMax,
  };
}

/** Generate the main wing airfoil profile honoring cfg.airfoilThicknessPct when specified. */
export function generateWingAirfoil(
  cfg: Pick<PlaneConfig, 'airfoil' | 'airfoilThicknessPct'>,
  numPts = 24,
): AirfoilProfile {
  const override = cfg.airfoilThicknessPct !== undefined ? clampAirfoilThicknessPct(cfg.airfoilThicknessPct) / 100 : undefined;
  return generateAirfoil(cfg.airfoil, numPts, override);
}

export function generateAirfoil(id: AirfoilId, numPts = 24, thicknessRatioOverride?: number): AirfoilProfile {
  const baseMeta = AIRFOIL_META[id] ?? AIRFOIL_META['2412'];
  const meta =
    thicknessRatioOverride !== undefined
      ? getEffectiveAirfoilMeta({ airfoil: id, airfoilThicknessPct: thicknessRatioOverride * 100 })
      : baseMeta;

  if (id === 'kfm2' || id === 'kfm3' || id === 'kfm4') {
    const scale =
      thicknessRatioOverride !== undefined
        ? meta.thicknessRatio / Math.max(0.02, baseMeta.thicknessRatio)
        : 1;
    return generateKFmProfile(id, Math.max(numPts, 28), meta, scale);
  }

  const upper: [number, number][] = [];
  const lower: [number, number][] = [];

  let m = 0, p = 0, t = baseMeta.thicknessRatio;
  let reflexAmt = 0;

  if (id === 'mh60_10') {
    m = 0.020; p = 0.28; t = 0.101; reflexAmt = 0.017;
  } else if (id === 'mh60_12') {
    m = 0.021; p = 0.28; t = 0.120; reflexAmt = 0.017;
  } else if (id === 'mh32') {
    m = 0.023; p = 0.36; t = 0.087; reflexAmt = 0;
  } else if (id === 'mh45_reflex') {
    m = 0.019; p = 0.30; t = 0.098; reflexAmt = 0.014;
  } else if (id === 's5010_reflex') {
    m = 0.022; p = 0.28; t = 0.105; reflexAmt = 0.021;
  } else {
    const s = id.padStart(4, '0');
    m = parseInt(s[0], 10) / 100;
    p = parseInt(s[1], 10) / 10;
    t = parseInt(s.slice(2, 4), 10) / 100;
  }

  if (thicknessRatioOverride !== undefined) {
    t = meta.thicknessRatio;
  }

  for (let i = 0; i <= numPts; i++) {
    const beta = (i / numPts) * Math.PI;
    const xc = 0.5 * (1 - Math.cos(beta));
    const yt =
      5 *
      t *
      (0.2969 * Math.sqrt(xc) -
        0.126 * xc -
        0.3516 * xc * xc +
        0.2843 * xc * xc * xc -
        0.1036 * xc * xc * xc * xc);

    let yc = 0;
    let dyc = 0;

    if (m > 0 && p > 0) {
      if (xc < p) {
        yc = (m / (p * p)) * (2 * p * xc - xc * xc);
        dyc = ((2 * m) / (p * p)) * (p - xc);
      } else {
        yc = (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * xc - xc * xc);
        dyc = ((2 * m) / ((1 - p) * (1 - p))) * (p - xc);
      }
    }

    if (reflexAmt > 0 && xc > 0.55) {
      const u = (xc - 0.55) / 0.45;
      yc += reflexAmt * u * u * (3 - 2 * u) * (1 - 0.18 * u);
      dyc += (reflexAmt / 0.45) * 6 * u * (1 - u);
    }

    const theta = Math.atan(dyc);
    upper.push([xc - yt * Math.sin(theta), yc + yt * Math.cos(theta)]);
    lower.push([xc + yt * Math.sin(theta), yc - yt * Math.cos(theta)]);
  }

  const loop: [number, number][] = [];
  for (let i = numPts; i >= 0; i--) loop.push(upper[i]);
  for (let i = 1; i <= numPts; i++) loop.push(lower[i]);

  return { upper, lower, loop, meta };
}

export function getAirfoilMidAndHeightAt(profile: AirfoilProfile, xFrac: number): {
  midZ: number;
  thickness: number;
  zUpper: number;
  zLower: number;
} {
  const N = profile.upper.length - 1;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i <= N; i++) {
    const d = Math.abs(profile.upper[i][0] - xFrac);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  }
  const zUpper = profile.upper[bestIdx][1];
  const zLower = profile.lower[bestIdx][1];
  return {
    midZ: (zUpper + zLower) / 2,
    thickness: Math.max(0.005, zUpper - zLower),
    zUpper,
    zLower,
  };
}
