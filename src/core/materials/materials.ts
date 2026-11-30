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
    process: 'knife',
    kerfMm: 0,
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
    process: 'knife',
    kerfMm: 0,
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
    process: 'laser',
    kerfMm: 0.15,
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
    process: 'laser',
    kerfMm: 0.1,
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
    process: 'knife',
    kerfMm: 0,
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
    process: 'print',
    kerfMm: 0,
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
    process: 'buy',
    kerfMm: 0,
    category: 'spar',
  },
  balsa_strip: {
    id: 'balsa_strip',
    name: 'Balsa Strip (LE / TE / Longeron)',
    shortName: 'Balsa Strip',
    densityKgM3: 160,
    thicknessMm: 5,
    youngsModulusGPa: 3.5,
    yieldStrengthMPa: 20,
    colorHex: '#e3c08f',
    dxfLayer: 'BALSA_STRIP',
    process: 'buy',
    kerfMm: 0,
    category: 'spar',
  },
  film_covering: {
    id: 'film_covering',
    name: 'Covering Film (Oracover / Solarfilm, ~70 g/m²)',
    shortName: 'Film Covering',
    // 0.05 mm × 1400 kg/m³ ≈ 70 g/m² (typical heat-shrink iron-on film incl. adhesive)
    densityKgM3: 1400,
    thicknessMm: 0.05,
    youngsModulusGPa: 4,
    yieldStrengthMPa: 100,
    colorHex: '#f4efe2',
    dxfLayer: 'COVERING',
    process: 'buy',
    kerfMm: 0,
    category: 'covering',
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
    process: 'buy',
    kerfMm: 0,
    category: 'spar',
  },
};

export const SHEET_MATERIALS: MaterialSpec[] = Object.values(MATERIALS).filter(
  (m) => m.category === 'sheet'
);

/** Materials valid for an outer skin: sheets plus coverings. */
export const SKIN_MATERIALS: MaterialSpec[] = Object.values(MATERIALS).filter(
  (m) => m.category === 'sheet' || m.category === 'covering'
);

export const SPAR_MATERIALS: MaterialSpec[] = [
  MATERIALS.carbon_tube,
  MATERIALS.pine_strip,
  MATERIALS.balsa_3mm,
  MATERIALS.plywood_3mm,
  MATERIALS.balsa_strip,
];

export function getMaterial(id: MaterialId): MaterialSpec {
  return MATERIALS[id] ?? MATERIALS.polyfoam_5mm;
}

export const PROCESS_LABEL: Record<MaterialSpec['process'], string> = {
  laser: 'Laser CO2',
  knife: 'Cutter / Plotter',
  hotwire: 'Hot-wire',
  print: '3D Print',
  buy: 'Beli jadi',
};
