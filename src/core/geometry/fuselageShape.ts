import type { PlaneConfig } from '../types';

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
