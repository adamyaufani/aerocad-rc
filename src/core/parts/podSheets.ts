import * as THREE from 'three';
import type { PlaneConfig } from '../types';
import { getMaterial } from '../materials/materials';
import { computeBatteryMetrics } from '../aero/battery';
import { getFormerStationsX, getFuseDimsAtX, getFuselagePodLength } from '../geometry/fuselageShape';
import { getWingJoinTube } from '../geometry/joinTube';
import { NEG, X, Y, Z, frame } from './frames';
import { resolvePartSpec } from './overrides';
import type { PartHole, StructuralPart, Vec2 } from './types';

/** Pod sheet thickness: 2 mm balsa, as the box tail sheets. */
const SHEET_T_MM = 2;
/** Chamfered section: the flat top / bottom spans this fraction of the width (getFormerPoly2D). */
const FLAT_FRAC = 1 - 0.28;
/** Hatch magnets: disc diameter, and the ply keeper block glued to a former face under each one. */
const MAGNET_DIA_MM = 6;
const KEEPER_MM = 14;

/**
 * Flying wing pod (built-up, chamfered, on the joiner tube): solid balsa sheets over the flat top and
 * bottom of the formers, bent along the pod's top / bottom line, nose to tail. The top sheet ahead of the
 * battery bay's aft former is a removable battery hatch held by four disc magnets over ply keeper
 * blocks (aft pair on the former's face, front pair beside the top keel); the rest is glued on.
 */
export function buildPodSheets(cfg: PlaneConfig): StructuralPart[] {
  const tube = getWingJoinTube(cfg);
  if (!tube || cfg.fuseShape !== 'chamfered') return [];
  const podLen = getFuselagePodLength(cfg);
  const tF = getMaterial(cfg.materials.fuselage).thicknessMm;
  const formers = getFormerStationsX(cfg).sort((a, b) => a - b);
  if (formers.length < 3 || podLen < 80) return [];
  const flatHalf = (x: number) => (getFuseDimsAtX(cfg, x).w / 2) * FLAT_FRAC;

  // Hatch: from the nose to the first former behind the battery (ahead of the spar box)
  const bat = computeBatteryMetrics(cfg.battery);
  const batEnd = cfg.battery.posX + bat.lengthMm / 2 + 4;
  const hatchEnd = formers.find((f) => f >= batEnd && f > 40 && f < tube.plateXs[0] - 5 && f < podLen - 40);
  const segs: { which: 'top' | 'bot'; id: string; label: string; x0: number; x1: number }[] = [
    { which: 'bot', id: 'pod_bottom', label: 'Pod Bottom Sheet', x0: 0, x1: podLen },
  ];
  if (hatchEnd != null) {
    segs.push({ which: 'top', id: 'pod_hatch', label: 'Pod Battery Hatch (4 magnet Ø6)', x0: 0, x1: hatchEnd });
    segs.push({ which: 'top', id: 'pod_top', label: 'Pod Top Sheet', x0: hatchEnd, x1: podLen });
  } else segs.push({ which: 'top', id: 'pod_top', label: 'Pod Top Sheet', x0: 0, x1: podLen });

  // Keeper blocks under the hatch: at its aft end against the former's front face (out at the
  // corners); at its front, where the nose is narrow, against both sides of the top keel, as far
  // forward as the flat top is wide enough
  const kT = getMaterial(cfg.materials.batteryTray).thicknessMm;
  const keepers: { xc: number; v: number }[] = [];
  if (hatchEnd != null) {
    const xa = hatchEnd - tF / 2 - KEEPER_MM / 2 - 0.3;
    const va = flatHalf(xa) - KEEPER_MM / 2 - 1.5;
    if (va - KEEPER_MM / 2 > tF / 2 + 2) keepers.push({ xc: xa, v: va });
    const vf = tF / 2 + 0.3 + KEEPER_MM / 2;
    for (let xc = Math.max(formers[0], 0) + tF + KEEPER_MM / 2; xc < xa - KEEPER_MM - 20; xc += 2)
      if (Math.min(flatHalf(xc - KEEPER_MM / 2), flatHalf(xc + KEEPER_MM / 2)) - 1.5 >= vf + KEEPER_MM / 2) {
        keepers.unshift({ xc, v: vf });
        break;
      }
  }

  const out: StructuralPart[] = [];
  for (const { which, id, label, x0, x1 } of segs) {
    const { material, thicknessMm: t } = resolvePartSpec(cfg, id, cfg.materials.fuselage, SHEET_T_MM);
    const sgn = which === 'top' ? 1 : -1;
    const yAt = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return d.zc + (sgn * d.h) / 2;
    };
    const n = Math.max(8, Math.ceil((x1 - x0) / 4));
    const xs = Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n);
    const ys = xs.map(yAt);
    // Developed length along the side-view line
    const us = [0];
    for (let i = 1; i <= n; i++) us.push(us[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
    const interp = (from: number[], to: number[], q: number) => {
      const k = Math.min(n, Math.max(1, from.findIndex((f) => f >= q)));
      const s = (q - from[k - 1]) / (from[k] - from[k - 1] || 1);
      return to[k - 1] + s * (to[k] - to[k - 1]);
    };
    const uAt = (x: number) => interp(xs, us, x);
    const xAt = (u: number) => interp(us, xs, u);
    const half = xs.map(flatHalf);
    const outline: Vec2[] = [...us.map((u, i): Vec2 => [u, -half[i]]), ...us.map((u, i): Vec2 => [u, half[i]]).reverse()];
    const md = MAGNET_DIA_MM + 0.2;
    const holes: PartHole[] =
      id === 'pod_hatch'
        ? keepers.flatMap((k) => [-k.v, k.v].map((v): PartHole => ({ shape: 'round', cx: uAt(k.xc), cy: v, w: md, h: md, layer: 'MAGNET' })))
        : [];
    out.push({
      id,
      label,
      kind: 'fuse_sheet',
      material,
      thicknessMm: t,
      outline,
      holes,
      // Nominal flat placement; the real, bent placement is `warp`.
      instances: [which === 'top' ? frame(X, NEG(Z), Y, new THREE.Vector3(x0, ys[0], 0)) : frame(X, Z, NEG(Y), new THREE.Vector3(x0, ys[0], 0))],
      warp: (p) => {
        // u along the line, v across (−z on top, +z below), w outward from the body
        const x = xAt(p.x);
        const e = 0.5;
        const slope = (yAt(x + e) - yAt(x - e)) / (2 * e);
        const len = Math.hypot(1, slope);
        const off = t / 2 + p.z;
        return new THREE.Vector3(x + (-slope / len) * sgn * off, yAt(x) + (1 / len) * sgn * off, sgn * -p.y);
      },
    });
  }

  if (keepers.length) {
    const yTop = (x: number) => {
      const d = getFuseDimsAtX(cfg, x);
      return d.zc + d.h / 2;
    };
    const r = KEEPER_MM / 2;
    out.push({
      id: 'pod_hatch_keeper',
      label: 'Pod Hatch Magnet Block (ply)',
      kind: 'hardpoint',
      material: cfg.materials.batteryTray,
      thicknessMm: kT,
      outline: [
        [-r, -r],
        [r, -r],
        [r, r],
        [-r, r],
      ],
      holes: [{ shape: 'round', cx: 0, cy: 0, w: MAGNET_DIA_MM + 0.2, h: MAGNET_DIA_MM + 0.2, layer: 'MAGNET' }],
      // Flat under the hatch: u = +X, v = −Z, w = +Y; top face against the hatch's underside
      instances: keepers.flatMap((k) => [-k.v, k.v].map((v) => frame(X, NEG(Z), Y, new THREE.Vector3(k.xc, yTop(k.xc) - kT / 2, -v)))),
    });
  }
  return out;
}
