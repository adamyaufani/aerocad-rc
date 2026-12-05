import type {
  BatteryConfig,
  ElectronicsConfig,
  PlaneConfig,
  PropulsionConfig,
} from '../types';
import type { Recommendation } from './electronicsDb';

export interface RecommendationPatches {
  propulsion: Partial<PropulsionConfig>;
  battery: Partial<BatteryConfig>;
  electronics: Partial<ElectronicsConfig>;
  config: Partial<PlaneConfig>;
}

/**
 * Build immutable store-update patches from a Recommendation without mutating `cfg`.
 * Intended to be applied via `updatePropulsion`, `updateBattery`, `updateElectronics`,
 * and `updateConfig` on `usePlaneStore`.
 */
export function buildRecommendationPatches(
  cfg: PlaneConfig,
  rec: Recommendation,
): RecommendationPatches {
  const wingSurface = rec.servoBreakdown.find(
    (s) => s.role === 'aileron' || s.role === 'elevon',
  );
  const tailSurfaces = rec.servoBreakdown.filter(
    (s) => s.role === 'elevator' || s.role === 'rudder',
  );
  const wingServoWeightG = wingSurface?.servo.weightG.typical ?? rec.servos.weightG.typical;
  const tailServoWeightG =
    tailSurfaces.length > 0
      ? Math.max(...tailSurfaces.map((s) => s.servo.weightG.typical))
      : rec.servos.weightG.typical;

  const propulsion: Partial<PropulsionConfig> = {
    motorWeightG: Math.round(rec.motor.weightG.typical),
    motorThrustG: Math.round(rec.motor.thrustG.typical),
    escWeightG: Math.round(rec.esc.weightG.typical),
    ...(rec.prop.fanDiaMm !== undefined
      ? { edfDiaMm: rec.prop.fanDiaMm, propDiaMm: rec.prop.fanDiaMm }
      : rec.prop.diameterMm
      ? { propDiaMm: rec.prop.diameterMm.typical }
      : {}),
  };

  const battery: Partial<BatteryConfig> = {
    chemistry: rec.battery.chemistry,
    cellsS: rec.battery.cellsS,
    parallelP: rec.battery.parallelP,
    mah: Math.round(rec.battery.capacityMah.typical),
    manualOverride: false,
  };

  const electronics: Partial<ElectronicsConfig> = {
    aileronServos: {
      ...cfg.electronics.aileronServos,
      weightG: wingServoWeightG,
    },
    tailServos: {
      ...cfg.electronics.tailServos,
      weightG: tailServoWeightG,
    },
    esc: {
      ...cfg.electronics.esc,
      weightG: Math.round(rec.esc.weightG.typical),
    },
    ...(rec.fpv
      ? {
          vtx: {
            ...cfg.electronics.vtx,
            weightG: Math.round(rec.fpv.vtx.weightG.typical),
          },
          fpvCam: {
            ...cfg.electronics.fpvCam,
            weightG: Math.round(rec.fpv.camera.weightG.typical),
          },
        }
      : {}),
  };

  const config: Partial<PlaneConfig> = {
    servoWeightG: rec.servos.weightG.typical,
    servoCount: rec.totalServoCount,
    ...(rec.fpv
      ? {
          rxWeightG: Math.round(rec.fpv.fc.weightG.typical + rec.fpv.rx.weightG.typical),
        }
      : {}),
  };

  return { propulsion, battery, electronics, config };
}
