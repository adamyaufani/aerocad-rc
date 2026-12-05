import type { PlaneConfig } from '../types';
import { getWingRootU } from './stations';

/** Config keys that define the wing itself: a patch touching any of them reshapes the panels on purpose. */
const WING_KEYS: (keyof PlaneConfig)[] = ['wingspan', 'rootChord', 'tipChord', 'sweepMm', 'washoutDeg', 'ribCount', 'controlSurface', 'flaps', 'electronics'];

/** Spanwise distance (mm) from the centre line to the root rib R0 (0 = one-piece centre rib). */
function rootZ(cfg: PlaneConfig): number {
  return getWingRootU(cfg) * (cfg.wingspan / 2);
}

/**
 * Plug-in wing panels stay as designed when the fuselage changes. The planform is a trapezoid from the
 * centre line (u = z / half span), so a wider body would otherwise shorten each panel and move its root
 * chord, ribs, ailerons and servo. Instead the whole panel moves outward by the change in body half
 * width: the span grows by the same amount and the root chord, sweep, washout slope and the span
 * percentages are re-expressed so every panel station keeps its chord, LE position and relative twist.
 * (The extrapolated centre chord only matters for the aero, where the body's share of the area counts.)
 */
export function keepWingPanels(prev: PlaneConfig, next: PlaneConfig, patch: Partial<PlaneConfig>): PlaneConfig {
  if (WING_KEYS.some((k) => k in patch)) return next;
  const z0 = rootZ(prev);
  if (z0 <= 0 || rootZ(next) <= 0) return next;
  const h = prev.wingspan / 2;
  const pct = (p: number, dz: number) => Math.max(0, Math.min(100, (((p / 100) * h + dz) / (h + dz)) * 100));
  const shifted = (dz: number): PlaneConfig => {
    const k = (h + dz) / h;
    return {
      ...next,
      wingspan: 2 * (h + dz),
      rootChord: prev.tipChord - (prev.tipChord - prev.rootChord) * k,
      sweepMm: prev.sweepMm * k,
      washoutDeg: prev.washoutDeg * k,
      // The LE at panel station z stays put (x = x0 + sweep · z / h)
      wingOffsetX: next.wingOffsetX - (prev.sweepMm * dz) / h,
      controlSurface: { ...prev.controlSurface, spanStartPct: pct(prev.controlSurface.spanStartPct, dz), spanEndPct: pct(prev.controlSurface.spanEndPct, dz) },
      ...(prev.flaps ? { flaps: { ...prev.flaps, spanStartPct: pct(prev.flaps.spanStartPct, dz), spanEndPct: pct(prev.flaps.spanEndPct, dz) } } : {}),
      electronics: {
        ...next.electronics,
        aileronServos: { ...next.electronics.aileronServos, spanPct: pct(prev.electronics.aileronServos.spanPct, dz) },
      },
    };
  };
  // The root's z depends on the body width under the root chord, which itself moves: settle in a few steps
  let dz = rootZ(next) - z0;
  if (Math.abs(dz) < 0.01) return next;
  let out = shifted(dz);
  for (let it = 0; it < 4; it++) {
    const dz2 = rootZ(out) - z0;
    if (Math.abs(dz2 - dz) < 0.01) break;
    dz = dz2;
    out = shifted(dz);
  }
  return out;
}
