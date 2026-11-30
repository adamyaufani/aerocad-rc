import type { MaterialId, MaterialSpec } from '../types';

export const MATERIALS: Record<MaterialId, MaterialSpec> = {
  polyfoam_5mm: {
    id: 'polyfoam_5mm',
    name: 'Polyfoam / Depron 5mm',
    shortName: 'Polyfoam 5mm',
    densityKgM3: 40,
    thicknessMm: 5,
    youngsModulusGPa: 0.045,
    yieldStrengthMPa: 1.3,
    colorHex: '#e6e8ec',
    dxfLayer: 'POLYFOAM_5MM_CUT',
    category: 'sheet',
  },
  polyfoam_3mm: {
    id: 'polyfoam_3mm',
    name: 'Polyfoam / Depron 3mm',
    shortName: 'Polyfoam 3mm',
    densityKgM3: 42,
    thicknessMm: 3,
    youngsModulusGPa: 0.045,
    yieldStrengthMPa: 1.3,
    colorHex: '#f1f3f5',
    dxfLayer: 'POLYFOAM_3MM_CUT',
    category: 'sheet',
  },
  plywood_3mm: {
    id: 'plywood_3mm',
    name: 'Plywood / LitePly 3mm',
    shortName: 'Plywood 3mm',
    densityKgM3: 580,
    thicknessMm: 3,
    youngsModulusGPa: 8.5,
    yieldStrengthMPa: 42,
    colorHex: '#c69963',
    dxfLayer: 'PLYWOOD_3MM_CUT',
    category: 'sheet',
  },
  balsa_3mm: {
    id: 'balsa_3mm',
    name: 'Balsa Wood 3mm',
    shortName: 'Balsa 3mm',
    densityKgM3: 145,
    thicknessMm: 3,
    youngsModulusGPa: 3.2,
    yieldStrengthMPa: 18,
    colorHex: '#dfb986',
    dxfLayer: 'BALSA_3MM_CUT',
    category: 'sheet',
  },
  foamboard_5mm: {
    id: 'foamboard_5mm',
    name: 'Foamboard 5mm (Paper)',
    shortName: 'Foamboard 5mm',
    densityKgM3: 95,
    thicknessMm: 5,
    youngsModulusGPa: 0.25,
    yieldStrengthMPa: 3.5,
    colorHex: '#dcd7cc',
    dxfLayer: 'FOAMBOARD_CUT',
    category: 'sheet',
  },
  lw_pla: {
    id: 'lw_pla',
    name: '3D Print LW-PLA',
    shortName: 'LW-PLA',
    densityKgM3: 650,
    thicknessMm: 0.8,
    youngsModulusGPa: 1.4,
    yieldStrengthMPa: 22,
    colorHex: '#9aa7b8',
    dxfLayer: 'LWPLA_SHELL',
    category: 'sheet',
  },
  carbon_tube: {
    id: 'carbon_tube',
    name: 'Carbon Fiber Tube',
    shortName: 'Carbon Tube',
    densityKgM3: 1550,
    thicknessMm: 1,
    youngsModulusGPa: 120,
    yieldStrengthMPa: 600,
    colorHex: '#2c3138',
    dxfLayer: 'CARBON_SPAR',
    category: 'spar',
  },
  pine_strip: {
    id: 'pine_strip',
    name: 'Pine / Spruce Strip',
    shortName: 'Pine Strip',
    densityKgM3: 460,
    thicknessMm: 5,
    youngsModulusGPa: 10.5,
    yieldStrengthMPa: 55,
    colorHex: '#d4a76a',
    dxfLayer: 'PINE_SPAR',
    category: 'spar',
  },
};

export const SHEET_MATERIALS: MaterialSpec[] = Object.values(MATERIALS).filter(
  (m) => m.category === 'sheet'
);

export const SPAR_MATERIALS: MaterialSpec[] = [
  MATERIALS.carbon_tube,
  MATERIALS.pine_strip,
  MATERIALS.balsa_3mm,
  MATERIALS.plywood_3mm,
];

export function getMaterial(id: MaterialId): MaterialSpec {
  return MATERIALS[id] ?? MATERIALS.polyfoam_5mm;
}
