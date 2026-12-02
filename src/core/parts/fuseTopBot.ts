import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { getMaterial } from '../materials/materials';
import { getFormerStationsX, getFuseDimsAtX } from '../geometry/fuselageShape';
import { getFuseInnerWidth } from './fuseSides';
import { X, Y, Z, frame } from './frames';
import { cleanLoop } from './polygon';
import type { PartHole, StructuralPart, Vec2 } from './types';

/**
 * Lightened Top Wall (deck) and Bottom Wall (belly sheet) for built-up 'box' fuselages.
 * Each sheet spans the inner width between the left & right side walls, follows the exact
 * fuselage planform taper, and carries rectangular lightening cutouts in every bay between
 * formers to keep torsion stiffness high while minimizing weight (and giving battery/ESC access).
 */
export function buildFuseTopBotWalls(
  cfg: PlaneConfig,
  stations: { x: number; t: number }[]
): StructuralPart[] {
  if (getBuildStyle(cfg) !== 'builtup' || cfg.fuseShape !== 'box') return [];
  if (stations.length < 3) return [];

  const material = cfg.materials.fuselage;
  const t = getMaterial(material).thicknessMm;
  const xs = getFormerStationsX(cfg);
  const xStart = stations[0].x;
  const xEnd = stations[stations.length - 1].x;
  const sortedSt = [...stations].sort((a, b) => a.x - b.x);

  const makeDeck = (id: string, label: string, side: 'top' | 'bottom'): StructuralPart | null => {
    const ptsX = Array.from(
      new Set([xStart, ...xs.filter((x) => x > xStart + 2 && x < xEnd - 2), xEnd])
    ).sort((a, b) => a - b);
    if (ptsX.length < 2) return null;

    const left: Vec2[] = [];
    const right: Vec2[] = [];
    for (const x of ptsX) {
      const hw = Math.max(6, getFuseInnerWidth(cfg, x) / 2);
      left.push([x, -hw]);
      right.push([x, hw]);
    }
    const outline = cleanLoop([...left, ...right.reverse()]);
    if (outline.length < 3) return null;

    // Punch rectangular lightening bays between every pair of consecutive formers
    const holes: PartHole[] = [];
    const marginX = 8;
    const marginZ = 7;
    for (let i = 0; i + 1 < sortedSt.length; i++) {
      const a = sortedSt[i];
      const b = sortedSt[i + 1];
      const x0 = a.x + a.t / 2 + marginX;
      const x1 = b.x - b.t / 2 - marginX;
      const bayL = x1 - x0;
      if (bayL < 16) continue;
      const minW = Math.min(getFuseInnerWidth(cfg, x0), getFuseInnerWidth(cfg, x1));
      const bayW = minW - 2 * marginZ;
      if (bayW < 14) continue;
      holes.push({
        shape: 'square',
        cx: (x0 + x1) / 2,
        cy: 0,
        w: bayL,
        h: bayW,
        layer: 'LIGHTENING_HOLE',
      });
    }

    // Place flat in the (X, Z) plane at the cabin top/bottom height (warped cleanly along Y)
    const warp = (local: THREE.Vector3): THREE.Vector3 => {
      const d = getFuseDimsAtX(cfg, local.x);
      const ySurf = side === 'top' ? d.zc + d.h / 2 - t / 2 : d.zc - d.h / 2 + t / 2;
      return new THREE.Vector3(local.x, ySurf + local.z, local.y);
    };

    return {
      id,
      label,
      kind: 'fuse_side',
      material,
      thicknessMm: t,
      outline,
      holes,
      instances: [frame(X, Z, Y, new THREE.Vector3(0, 0, 0))],
      warp,
    };
  };

  const out: StructuralPart[] = [];
  const topW = makeDeck('fuse_top_wall', 'Top Wall (Deck Berongga)', 'top');
  const botW = makeDeck('fuse_bot_wall', 'Bottom Wall (Perut Berongga)', 'bottom');
  if (topW) out.push(topW);
  if (botW) out.push(botW);
  return out;
}
