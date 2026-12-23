import type { AeroSimResult } from '../aero/aerodynamics';
import type { WeightBalanceResult } from '../aero/weightAndBalance';
import { build2DCuttingLayout } from '../exporters/layout2d';
import { recommendElectronics } from '../hardware/recommend';
import { getEffectiveAirfoilMeta } from '../airfoil/naca';
import type { PlaneConfig } from '../types';

/**
 * Format the current PlaneConfig as a ready-to-paste `PresetMeta` TypeScript snippet
 * for `src/store/presets.ts` so a sculpted Studio design can become an official Base Model.
 */
export function formatPresetTsSnippet(cfg: PlaneConfig, subtitle = 'Desain produksi AeroCAD Studio'): string {
  const slug =
    cfg.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'custom_model';

  const cleanCfg: PlaneConfig = JSON.parse(JSON.stringify(cfg));
  const indented = JSON.stringify(cleanCfg, null, 2)
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

  return [
    `// Paste into BASE_PRESETS in src/store/presets.ts (and set MODEL_STATUS.${slug} = 'ready')`,
    `${slug}: {`,
    // Quoted like the other strings: planeType may come from an imported design file
    `  type: ${JSON.stringify(cfg.planeType)},`,
    `  title: ${JSON.stringify(cfg.name)},`,
    `  subtitle: ${JSON.stringify(subtitle)},`,
    `  config:`,
    indented,
    `},`,
  ].join('\n');
}

/**
 * Format a clean Markdown product spec sheet + BOM + cut list for a finalized sellable base design.
 */
export function formatSpecSheetMarkdown(
  cfg: PlaneConfig,
  wb: WeightBalanceResult,
  aero: AeroSimResult
): string {
  const rec = recommendElectronics(cfg);
  const layout = build2DCuttingLayout(cfg);

  const cutLines = layout.cutList.length
    ? layout.cutList.map((c) => `- ${c.qty}x ${c.lengthMm} mm — ${c.label} (${c.section})`)
    : ['- (Tidak ada strip/batangan tambahan)'];

  return [
    `# ${cfg.name} — Spec Sheet & BOM`,
    ``,
    `## Airframe Specifications`,
    `- **Base Type**: ${cfg.planeType} (${cfg.buildStyle ?? 'hybrid'})`,
    `- **Wingspan**: ${cfg.wingspan} mm`,
    `- **Fuselage Length**: ${cfg.fuseLength} mm`,
    `- **Airfoil**: ${getEffectiveAirfoilMeta(cfg).name}`,
    `- **Wing Area**: ${wb.wingAreaDm2.toFixed(1)} dm²`,
    `- **Estimated AUW**: ${Math.round(wb.totalMassG)} g (Airframe: ${Math.round(wb.airframeMassG)} g)`,
    `- **Wing Loading**: ${wb.wingLoadingGDm2.toFixed(1)} g/dm² (${wb.wclCategory})`,
    `- **CG Target**: ${wb.targetCgMinPercent.toFixed(0)}–${wb.targetCgMaxPercent.toFixed(0)}% MAC (Current: ${wb.actualCgPercentMac.toFixed(1)}% MAC — ${wb.cgStatus})`,
    `- **Stall / Cruise Speed**: ${aero.stallSpeedKmh.toFixed(0)} km/h / ${aero.cruiseSpeedKmh.toFixed(0)} km/h (L/D ${aero.glideRatioLD.toFixed(1)})`,
    ``,
    `## Recommended Electronics`,
    `- **Motor**: ${rec.motorCount}× ${rec.motor.label} (${rec.motor.sizeClass}, ${rec.motor.weightG.typical} g/unit)`,
    `- **Propeller**: ${rec.prop.label}`,
    `- **ESC**: ${rec.motorCount}× ${rec.esc.label} (${rec.esc.sizeClass}, BEC ${rec.esc.bec})`,
    `- **Battery**: ${rec.battery.label} (${rec.battery.weightG.typical} g)`,
    `- **Servos**: ${rec.servoBreakdown.map((s) => `${s.servoCount}× ${s.role} ${s.servo.label}`).join(', ') || 'None'}`,
    ``,
    `## Laser Sheet & Stock Cut List`,
    `- **Sheet Footprint**: ${Math.round(layout.sheetW)} × ${Math.round(layout.sheetH)} mm`,
    ...cutLines,
  ].join('\n');
}
