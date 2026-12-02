import type { PlaneConfig } from '../types';

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Fuselage outer shape (single source for 3D skin, formers, templates and W&B).
 * x is measured from the nose (mm); returns local width, height and vertical centre offset.
 */
export function getFuseDimsAtX(cfg: PlaneConfig, x: number): { w: number; h: number; zc: number } {
  const L = cfg.fuseLength;
  const W = cfg.fuseWidth;
  const H = cfg.fuseHeight;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingEnd = Math.min(cfg.wingOffsetX + cfg.rootChord, L * 0.78);
  const tTaper = cfg.tailTaper;

  if (cfg.fuseProfile === 'cessna_cabin') {
    // Classic Cessna 172 Skyhawk side & planform profile:
    // low rounded cowling -> steep windshield ramp -> level high-wing cabin -> Omni-Vision rear step -> slender tail cone
    const n0 = cfg.noseCowlScale ?? 0.56;
    const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
    const cowlEnd = Math.max(24, Math.min(nose * 0.78, wingStart - 42));
    const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + cfg.rootChord * 0.88, L * 0.62));
    const rearStepEnd = Math.max(cabinEnd + 45, Math.min(cabinEnd + Math.max(68, cfg.rootChord * 0.44), L * 0.78));

    const cowlTop = H * 0.16;      // cowl deck sits well below the cabin roof (+0.50 H)
    const cabinTop = H * 0.50;
    const spineTop = H * 0.16;     // dorsal spine behind the Omni-Vision rear window
    const tailTop = H * 0.10;
    const tailMinH = H * Math.max(tTaper * 0.95, 0.22);
    const tailBot = tailTop - tailMinH;

    let yTop: number;
    let yBot: number;
    let wScale: number;

    if (x <= cowlEnd) {
      const k = Math.min(1, Math.max(0, x / Math.max(cowlEnd, 1)));
      const ell = Math.sqrt(1 - (1 - k) * (1 - k));
      // Rounded cowling nose: front spinner sits near cowl centreline, swells smoothly to cowl deck & belly
      const frontTop = cowlTop * (0.45 + 0.55 * n0);
      const frontBot = -H * 0.50 * (0.45 + 0.55 * n0);
      yTop = frontTop + (cowlTop - frontTop) * ell;
      yBot = frontBot + (-H * 0.48 - frontBot) * ell;
      wScale = n0 + (0.94 - n0) * ell;
    } else if (x <= wingStart) {
      // Windshield ramp up to the high-wing cabin roof
      const s = smoothstep((x - cowlEnd) / Math.max(wingStart - cowlEnd, 1));
      yTop = cowlTop + (cabinTop - cowlTop) * s;
      yBot = -H * 0.48 - H * 0.02 * s;
      wScale = 0.94 + 0.06 * s;
    } else if (x <= cabinEnd) {
      // Main cabin under the high wing
      yTop = cabinTop;
      yBot = -H * 0.50;
      wScale = 1.0;
    } else if (x <= rearStepEnd) {
      // Omni-Vision rear window drop + initial belly upsweep
      const s = smoothstep((x - cabinEnd) / Math.max(rearStepEnd - cabinEnd, 1));
      yTop = cabinTop + (spineTop - cabinTop) * s;
      yBot = -H * 0.50 + (-H * 0.34 - -H * 0.50) * s;
      wScale = 1.0 - (1.0 - Math.max(0.62, tTaper)) * s;
    } else {
      // Slender tapering tail cone to the tail post
      const s = smoothstep((x - rearStepEnd) / Math.max(L - rearStepEnd, 1));
      const midW = Math.max(0.62, tTaper);
      yTop = spineTop + (tailTop - spineTop) * s;
      yBot = -H * 0.34 + (tailBot - -H * 0.34) * s;
      wScale = midW + (tTaper - midW) * s;
    }

    const h = Math.max(12, yTop - yBot);
    const zc = (yTop + yBot) / 2;
    return { w: W * wScale, h, zc };
  }

  let wScale = 1;
  let hScale = 1;
  let zShift = 0;

  if (x <= nose) {
    // Elliptical nose: rounded bulb at the firewall, zero slope where it meets the cabin (no kink)
    const k = Math.min(1, Math.max(0, x / Math.max(nose, 1)));
    const smooth = Math.sqrt(1 - (1 - k) * (1 - k));
    const n0 = cfg.noseCowlScale ?? 0.48;
    wScale = n0 + (1 - n0) * smooth;
    hScale = n0 + (1 - n0) * smooth;
    zShift = -H * 0.06 * ((1 - n0) / 0.52) * (1 - smooth);
  } else if (x > wingEnd) {
    // Smoothstep tail cone: blends tangentially out of the wing section and into the tail post
    const kl = Math.min(1, (x - wingEnd) / Math.max(L - wingEnd, 1));
    const k = kl * kl * (3 - 2 * kl);
    wScale = 1 - (1 - tTaper) * k;
    hScale = 1 - (1 - Math.max(tTaper * 1.1, 0.26)) * k;
    // tailUpsweep 1 keeps the top line level to the tail post (all taper from below); legacy: fixed lift
    zShift = cfg.tailUpsweep != null ? (cfg.tailUpsweep * H * (1 - hScale)) / 2 : H * 0.12 * k;
  }

  return { w: W * wScale, h: H * hScale, zc: zShift };
}

export function getWingBaseZ(cfg: PlaneConfig): number {
  if (!cfg.hasTail && (cfg.planeType === 'plank' || cfg.planeType === 'flying_wing' || cfg.planeType === 'delta')) {
    return 0;
  }
  const h = cfg.fuseHeight;
  // Unified side-wall plug-in wing: High sits flush inside upper cabin, Low sits flush inside lower belly
  if (cfg.wingMount === 'high') return h * 0.34;
  if (cfg.wingMount === 'low') return -h * 0.30;
  return 0;
}

export function getFuselagePodLength(cfg: PlaneConfig): number {
  if (cfg.hasTwinBoom) {
    return Math.min(cfg.fuseLength * 0.58, Math.max(cfg.wingOffsetX + cfg.rootChord + 24, cfg.fuseLength * 0.46));
  }
  return cfg.fuseLength;
}

/**
 * Longitudinal X positions (mm from nose) of the fuselage formers.
 * For 'cessna_cabin', anchors formers directly at the structural break stations
 * (firewall, cowl/windshield base, wing LE, cabin rear, Omni-Vision drop, tail post)
 * so longerons and covering skin hug the exact skeleton with zero gap.
 */
export function getFormerStationsX(cfg: PlaneConfig): number[] {
  const podLen = getFuselagePodLength(cfg);
  const n = Math.max(2, cfg.formerCount);
  if (cfg.fuseProfile !== 'cessna_cabin' || n < 6) {
    return Array.from({ length: n }, (_, i) => (i / (n - 1)) * podLen);
  }
  const L = cfg.fuseLength;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
  const cowlEnd = Math.max(24, Math.min(nose * 0.78, wingStart - 42));
  const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + cfg.rootChord * 0.88, L * 0.62));
  const rearStepEnd = Math.max(cabinEnd + 45, Math.min(cabinEnd + Math.max(68, cfg.rootChord * 0.44), L * 0.78));

  const anchors = [0, cowlEnd, wingStart, cabinEnd, rearStepEnd, podLen]
    .filter((x) => x >= 0 && x <= podLen)
    .sort((a, b) => a - b);

  // Fill remaining former budget by subdividing the longest gaps between anchors
  const pts = [...anchors];
  while (pts.length < n) {
    let bestIdx = 0;
    let bestGap = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      const gap = pts[i + 1] - pts[i];
      if (gap > bestGap) {
        bestGap = gap;
        bestIdx = i;
      }
    }
    pts.splice(bestIdx + 1, 0, (pts[bestIdx] + pts[bestIdx + 1]) / 2);
  }
  return pts;
}
