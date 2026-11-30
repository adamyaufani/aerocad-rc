import type { BatteryChemistry, BatteryConfig } from '../types';

export interface BatteryMetrics {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightG: number;
  nominalVoltageV: number;
  fullVoltageV: number;
  energyWh: number;
  label: string;
}

export interface BatteryPreset {
  id: string;
  label: string;
  chemistry: BatteryChemistry;
  cellsS: number;
  parallelP: number;
  mah: number;
}

export const BATTERY_PRESETS: BatteryPreset[] = [
  { id: 'lipo_2s_850', label: 'LiPo 2S 850mAh (Micro)', chemistry: 'lipo', cellsS: 2, parallelP: 1, mah: 850 },
  { id: 'lipo_3s_1300', label: 'LiPo 3S 1300mAh (Light)', chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 1300 },
  { id: 'lipo_3s_2200', label: 'LiPo 3S 2200mAh (Classic)', chemistry: 'lipo', cellsS: 3, parallelP: 1, mah: 2200 },
  { id: 'lipo_4s_2200', label: 'LiPo 4S 2200mAh (Sport/Jet)', chemistry: 'lipo', cellsS: 4, parallelP: 1, mah: 2200 },
  { id: 'lipo_4s_3300', label: 'LiPo 4S 3300mAh (EDF/Twin)', chemistry: 'lipo', cellsS: 4, parallelP: 1, mah: 3300 },
  { id: 'lipo_6s_4000', label: 'LiPo 6S 4000mAh (70mm+ Jet)', chemistry: 'lipo', cellsS: 6, parallelP: 1, mah: 4000 },
  { id: 'liion_3s1p_18650', label: 'Li-Ion 3S1P 3000mAh (18650)', chemistry: 'liion_18650', cellsS: 3, parallelP: 1, mah: 3000 },
  { id: 'liion_4s1p_18650', label: 'Li-Ion 4S1P 3000mAh (18650)', chemistry: 'liion_18650', cellsS: 4, parallelP: 1, mah: 3000 },
  { id: 'liion_4s1p_21700', label: 'Li-Ion 4S1P 4500mAh (21700)', chemistry: 'liion_21700', cellsS: 4, parallelP: 1, mah: 4500 },
  { id: 'liion_4s2p_21700', label: 'Li-Ion 4S2P 9000mAh (Long Range)', chemistry: 'liion_21700', cellsS: 4, parallelP: 2, mah: 9000 },
];

/**
 * Estimates realistic RC battery physical dimensions (mm) and mass (grams)
 * from chemistry (LiPo pouch vs 18650/21700 cylindrical Li-Ion), cell count S/P, and mAh.
 */
export function computeBatteryMetrics(cfg: BatteryConfig): BatteryMetrics {
  const isLiIon = cfg.chemistry !== 'lipo';
  const cellVoltNom = isLiIon ? 3.6 : 3.7;
  const cellVoltMax = 4.2;
  const nominalVoltageV = cfg.cellsS * cellVoltNom;
  const fullVoltageV = cfg.cellsS * cellVoltMax;
  const energyWh = (nominalVoltageV * cfg.mah) / 1000;

  let lengthMm: number;
  let widthMm: number;
  let heightMm: number;
  let weightG: number;

  if (cfg.chemistry === 'lipo') {
    // Typical 35C-60C RC LiPo empirical sizing
    // Reference: 3S 2200mAh -> ~105 x 35 x 24 mm, ~185g
    const scale = Math.pow(cfg.mah / 2200, 0.38);
    lengthMm = Math.round(Math.max(48, Math.min(185, 104 * scale)));
    widthMm = Math.round(Math.max(22, Math.min(62, 34 * Math.pow(cfg.mah / 2200, 0.25))));
    const cellThick = Math.max(5.5, Math.min(11.5, 7.6 * Math.pow(cfg.mah / 2200, 0.22)));
    heightMm = Math.round(cellThick * cfg.cellsS + 3);
    // ~155 Wh/kg typical RC LiPo pack including wires/XT60
    weightG = Math.round((energyWh / 0.145) + 12);
  } else if (cfg.chemistry === 'liion_18650') {
    // 18650 cell: 18.4mm dia x 65.5mm length, ~47g per cell
    const totalCells = cfg.cellsS * cfg.parallelP;
    const cols = Math.min(cfg.cellsS, cfg.cellsS >= 4 ? 2 : cfg.cellsS);
    const rows = Math.ceil(totalCells / cols);
    lengthMm = Math.round(67 * (rows > 2 ? 2 : 1) + 4);
    widthMm = Math.round(cols * 19 + 3);
    heightMm = Math.round(Math.ceil(rows / (rows > 2 ? 2 : 1)) * 19 + 3);
    weightG = Math.round(totalCells * 47.5 + 14);
  } else {
    // 21700 cell: 21.4mm dia x 70.5mm length, ~69g per cell
    const totalCells = cfg.cellsS * cfg.parallelP;
    const cols = Math.min(cfg.cellsS, cfg.cellsS >= 4 ? 2 : cfg.cellsS);
    const rows = Math.ceil(totalCells / cols);
    lengthMm = Math.round(72 * (rows > 2 ? 2 : 1) + 4);
    widthMm = Math.round(cols * 22 + 3);
    heightMm = Math.round(Math.ceil(rows / (rows > 2 ? 2 : 1)) * 22 + 3);
    weightG = Math.round(totalCells * 69.5 + 16);
  }

  if (cfg.manualOverride) {
    lengthMm = cfg.customLengthMm;
    widthMm = cfg.customWidthMm;
    heightMm = cfg.customHeightMm;
    weightG = cfg.customWeightG;
  }

  const chemTag =
    cfg.chemistry === 'lipo'
      ? 'LiPo'
      : cfg.chemistry === 'liion_18650'
      ? 'Li-Ion 18650'
      : 'Li-Ion 21700';

  const spTag = cfg.chemistry === 'lipo' ? `${cfg.cellsS}S` : `${cfg.cellsS}S${cfg.parallelP}P`;

  return {
    lengthMm,
    widthMm,
    heightMm,
    weightG,
    nominalVoltageV,
    fullVoltageV,
    energyWh,
    label: `${chemTag} ${spTag} ${cfg.mah}mAh`,
  };
}

/**
 * Cell-by-cell placement of a cylindrical Li-Ion pack, matching computeBatteryMetrics' packing:
 * `cols` side by side, rows stacked; more than two rows split into two end-to-end segments.
 * Positions are pack-centred (x along the pack length, y up, z across).
 */
export function getLiIonCellLayout(cfg: BatteryConfig): { diaMm: number; lenMm: number; cells: [number, number, number][] } | null {
  if (cfg.chemistry === 'lipo') return null;
  const is21700 = cfg.chemistry === 'liion_21700';
  const diaMm = is21700 ? 21.4 : 18.4;
  const lenMm = is21700 ? 70.5 : 65.5;
  const pitch = is21700 ? 22 : 19;
  const segPitch = is21700 ? 72 : 67;
  const total = cfg.cellsS * cfg.parallelP;
  const cols = Math.min(cfg.cellsS, cfg.cellsS >= 4 ? 2 : cfg.cellsS);
  const rows = Math.ceil(total / cols);
  const segs = rows > 2 ? 2 : 1;
  const layers = Math.ceil(rows / segs);
  const cells: [number, number, number][] = [];
  for (let k = 0; k < total; k++) {
    const col = k % cols;
    const r = Math.floor(k / cols);
    const seg = Math.floor(r / layers);
    const layer = r % layers;
    cells.push([
      (seg - (segs - 1) / 2) * segPitch,
      (layer - (layers - 1) / 2) * pitch,
      (col - (cols - 1) / 2) * pitch,
    ]);
  }
  return { diaMm, lenMm, cells };
}
