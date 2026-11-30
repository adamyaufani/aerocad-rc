import type { PlaneConfig } from './types';
import { computeWeightAndBalance } from './aero/weightAndBalance';
import { computeBatteryMetrics } from './aero/battery';
import { getFuselagePodLength } from './geometry/fuselageShape';

/** Where in the safe CG band to aim (0 = front limit, 1 = rear limit). Slightly nose-heavy is forgiving. */
const CG_TARGET_FRACTION = 0.4;

/**
 * Slide the battery along the fuselage so the CG lands inside the safe band (aiming a bit forward
 * of its middle). Moving the pack also moves its tray, so a few fixed-point steps are taken.
 * The pack is kept inside the pod and ahead of the wing trailing edge; if that limit is reached
 * the closest achievable position is returned.
 */
export function balanceBattery(cfg: PlaneConfig): PlaneConfig {
  const bat = computeBatteryMetrics(cfg.battery);
  const podLen = getFuselagePodLength(cfg);
  const minX = bat.lengthMm / 2 + 12;
  const maxX = Math.max(minX, Math.min(podLen - bat.lengthMm / 2 - 20, cfg.wingOffsetX + cfg.rootChord));
  let out = cfg;
  for (let k = 0; k < 4; k++) {
    const wb = computeWeightAndBalance(out);
    if (wb.batteryMassG <= 0) break;
    const target = wb.targetCgMinX + (wb.targetCgMaxX - wb.targetCgMinX) * CG_TARGET_FRACTION;
    const shift = ((target - wb.actualCgX) * wb.totalMassG) / wb.batteryMassG;
    const posX = Math.round(Math.min(maxX, Math.max(minX, out.battery.posX + shift)));
    if (posX === out.battery.posX) break;
    out = { ...out, battery: { ...out.battery, posX } };
  }
  return out;
}
