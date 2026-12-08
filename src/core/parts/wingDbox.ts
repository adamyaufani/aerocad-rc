import * as THREE from 'three';
import type { PlaneConfig, WingDboxConfig } from '../types';
import { getBuildStyle } from '../buildStyle';
import { generateAirfoil, getAirfoilMidAndHeightAt } from '../airfoil/naca';
import { getWingRibU, getWingRootU, getWingStation3D, getWingSurfaceZones } from '../geometry/stations';
import type { WingStressResult } from '../structure/wingStress';
import { getWingStock } from './builtupStock';
import { offsetPolygonRobust, subtractPolygon } from './clipper';
import { frame, ribMatrix } from './frames';
import { cleanLoop, splitAtLE, vAt } from './polygon';
import { resolvePartSpec } from './overrides';
import { SLOT_CLEARANCE_MM, type StructuralPart, type Vec2 } from './types';

/** Default built-up D-box sheeting + slotted 3×5 mm plywood LE former parameters. */
export const DEFAULT_WING_DBOX: WingDboxConfig = {
  enabled: true,
  chordPct: 20,
  sheetThickMm: 1.5,
  plyLeFormer: true,
  leFormerWidthMm: 5,
  leFormerThickMm: 3,
  rootSheeting: true,
};

/** Active normalized D-box config for built-up wings, or null when disabled. */
export function getWingDbox(cfg: PlaneConfig): WingDboxConfig | null {
  if (getBuildStyle(cfg) !== 'builtup' || !cfg.wingDbox?.enabled) return null;
  const d = cfg.wingDbox;
  return {
    enabled: true,
    chordPct: Math.min(40, Math.max(10, d.chordPct ?? DEFAULT_WING_DBOX.chordPct)),
    sheetThickMm: Math.min(2.5, Math.max(0.8, d.sheetThickMm ?? DEFAULT_WING_DBOX.sheetThickMm)),
    plyLeFormer: d.plyLeFormer ?? DEFAULT_WING_DBOX.plyLeFormer,
    leFormerWidthMm: Math.min(12, Math.max(3, d.leFormerWidthMm ?? DEFAULT_WING_DBOX.leFormerWidthMm)),
    leFormerThickMm: Math.min(4, Math.max(1.5, d.leFormerThickMm ?? DEFAULT_WING_DBOX.leFormerThickMm)),
    rootSheeting: d.rootSheeting ?? DEFAULT_WING_DBOX.rootSheeting,
  };
}

/**
 * Chordwise end fraction for the R0–R1 full-chord root balsa sheeting: stops ahead of any flap/aileron
 * hinge line in the root bay, or butts flush against the front of the triangular TE stock.
 */
export function getRootSheetEndFx(cfg: PlaneConfig, chord: number): number {
  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const uR0 = getWingRibU(cfg, 0, halfRibs);
  const zones = getWingSurfaceZones(cfg);
  let fxEnd = 0.96;
  const stock = getWingStock(cfg);
  if (stock) {
    fxEnd = Math.min(fxEnd, 1 - Math.min(stock.teWidthMm, chord * 0.3) / Math.max(chord, 1));
  }
  for (const z of zones) {
    if (z.u0 <= uR0 + 1e-6) {
      fxEnd = Math.min(fxEnd, 1 - z.chordPct / 100);
    }
  }
  return Math.max(0.45, fxEnd);
}

/** Rotate a CCW airfoil loop so vertex 0 is the TE-upper vertex (max u, highest v). */
function rotateToTeUpper(poly: Vec2[]): Vec2[] {
  if (poly.length < 3) return poly;
  let maxU = -Infinity;
  for (const [u] of poly) if (u > maxU) maxU = u;
  let best = 0;
  let bestV = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    if (poly[i][0] >= maxU - 0.5 && poly[i][1] > bestV) {
      bestV = poly[i][1];
      best = i;
    }
  }
  return best === 0 ? poly : [...poly.slice(best), ...poly.slice(0, best)];
}

/**
 * Step down the rib contour inside the sheeted region (0 ≤ u ≤ endFx * chord) inward by
 * `sheetThickMm` so the wrapped thin balsa sheet (and optional R0–R1 root sheeting) sits flush
 * with the airfoil surface aft of it. Preserves the exact TE-upper → LE → TE-lower loop order.
 */
export function stepDownRibForDbox(outline: Vec2[], chord: number, dbox: WingDboxConfig, endFx?: number): Vec2[] {
  const uEnd = (endFx ?? dbox.chordPct / 100) * chord;
  const t = dbox.sheetThickMm;
  const inset = offsetPolygonRobust(outline, -t);
  if (inset.length < 4) return outline;

  const orig = splitAtLE(outline);
  const inner = splitAtLE(rotateToTeUpper(inset));
  const innerMinU = Math.min(...inset.map(([u]) => u));
  if (uEnd <= innerMinU + 0.5) return outline;

  // Upper runs TE → LE (decreasing u); lower runs LE → TE (increasing u).
  const upperAft = orig.upper.filter(([u]) => u > uEnd + 1e-3);
  const upperFwd = inner.upper.filter(([u]) => u < uEnd - 1e-3);
  const lowerFwd = inner.lower.filter(([u]) => u < uEnd - 1e-3);
  const lowerAft = orig.lower.filter(([u]) => u > uEnd + 1e-3);

  const upper: Vec2[] = [
    ...upperAft,
    [uEnd, vAt(orig.upper, uEnd)],
    [uEnd, vAt(inner.upper, uEnd)],
    ...upperFwd,
  ];
  const lower: Vec2[] = [
    ...lowerFwd,
    [uEnd, vAt(inner.lower, uEnd)],
    [uEnd, vAt(orig.lower, uEnd)],
    ...lowerAft,
  ];
  return cleanLoop([...upper.slice(0, -1), ...lower]);
}

/**
 * Cut the horizontal half-lap notch at the rib nose for the slotted 3×5 mm plywood LE former.
 * Front half of the former stays continuous along the span; rear half interlocks into this notch.
 */
export function notchRibForPlyLeFormer(
  outline: Vec2[],
  foil: ReturnType<typeof generateAirfoil>,
  chord: number,
  dbox: WingDboxConfig
): Vec2[] {
  if (!dbox.plyLeFormer) return outline;
  const uFront = dbox.sheetThickMm;
  const halfLap = dbox.leFormerWidthMm / 2;
  const uBack = uFront + halfLap;
  const fxMid = Math.min(0.2, Math.max(0.01, (uFront + dbox.leFormerWidthMm / 2) / Math.max(chord, 1)));
  const vMid = getAirfoilMidAndHeightAt(foil, fxMid).midZ * chord;
  const slotH = dbox.leFormerThickMm + SLOT_CLEARANCE_MM;
  const notchBox: Vec2[] = [
    [-2, vMid - slotH / 2],
    [uBack, vMid - slotH / 2],
    [uBack, vMid + slotH / 2],
    [-2, vMid + slotH / 2],
  ];
  const { outline: main } = subtractPolygon(outline, notchBox);
  if (main.length < 3) return outline;
  return cleanLoop(rotateToTeUpper(main));
}

interface ArcSample {
  s: number; // normalized arc length (0 at LE, <0 lower, >0 upper)
  x: number;
  y: number;
  nx: number; // outward unit normal
  ny: number;
}

/**
 * Sample the D-box wrap contour along the airfoil from lower aft edge → LE → upper aft edge
 * (normalized to chord = 1), with cumulative arc length s (s = 0 at LE) and outward normals.
 */
function sampleDboxContour(foil: ReturnType<typeof generateAirfoil>, fxEnd: number): {
  samples: ArcSample[];
  arcLo: number;
  arcUp: number;
} {
  const upperLine = foil.upper as Vec2[];
  const lowerLine = foil.lower as Vec2[];

  // Lower surface from fxEnd → LE (decreasing x)
  const lowerPts: Vec2[] = [
    [fxEnd, vAt(lowerLine, fxEnd)],
    ...lowerLine.filter(([x]) => x < fxEnd - 1e-5 && x > 1e-5).reverse(),
  ];
  // LE point (0, 0)
  const lePt: Vec2 = [0, 0];
  // Upper surface from LE → fxEnd (increasing x)
  // Note: foil.upper runs TE → LE, so reverse to run LE → TE
  const upperPts: Vec2[] = [
    ...upperLine
      .slice()
      .reverse()
      .filter(([x]) => x > 1e-5 && x < fxEnd - 1e-5),
    [fxEnd, vAt(upperLine, fxEnd)],
  ];

  const pts: Vec2[] = [...lowerPts, lePt, ...upperPts];
  const leIdx = lowerPts.length;

  // Cumulative arc length shifted so s(LE) = 0
  const rawS: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    rawS.push(rawS[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const sLe = rawS[leIdx];
  const samples: ArcSample[] = pts.map(([x, y], i) => {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    // Outward normal for lower→LE→upper traversal is (-ty, +tx)
    return { s: rawS[i] - sLe, x, y, nx: -ty / len, ny: tx / len };
  });

  return {
    samples,
    arcLo: sLe,
    arcUp: rawS[rawS.length - 1] - sLe,
  };
}

function evalDboxContour(samples: ArcSample[], s: number): { x: number; y: number; nx: number; ny: number } {
  if (s <= samples[0].s) return samples[0];
  const last = samples[samples.length - 1];
  if (s >= last.s) return last;
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const t = (s - a.s) / Math.max(1e-9, b.s - a.s);
  const nx = a.nx + (b.nx - a.nx) * t;
  const ny = a.ny + (b.ny - a.ny) * t;
  const nLen = Math.hypot(nx, ny) || 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: nx / nLen,
    ny: ny / nLen,
  };
}

/** Sample a single surface (upper or lower) from fxStart → fxEnd with arc length s ≥ 0 and outward normals. */
function sampleSurfaceContour(
  foil: ReturnType<typeof generateAirfoil>,
  surface: 'upper' | 'lower',
  fxStart: number,
  fxEnd: number
): { samples: ArcSample[]; totalArc: number } {
  const line = (surface === 'upper' ? foil.upper.slice().reverse() : foil.lower) as Vec2[];
  const pts: Vec2[] = [
    [fxStart, vAt(line, fxStart)],
    ...line.filter(([x]) => x > fxStart + 1e-5 && x < fxEnd - 1e-5),
    [fxEnd, vAt(line, fxEnd)],
  ];
  const rawS: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    rawS.push(rawS[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const samples: ArcSample[] = pts.map(([x, y], i) => {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    // Moving aft (+x): upper outward normal is (-ty, +tx) ≈ +y; lower outward normal is (+ty, -tx) ≈ -y
    const nx = surface === 'upper' ? -ty / len : ty / len;
    const ny = surface === 'upper' ? tx / len : -tx / len;
    return { s: rawS[i], x, y, nx, ny };
  });
  return { samples, totalArc: rawS[rawS.length - 1] };
}

/**
 * Build the D-box thin balsa LE sheeting (1-piece wrapped sheet per wing half), optional R0–R1
 * root bay balsa sheeting (top + bottom), and the laser-cut horizontal slotted plywood LE former.
 */
export function buildWingDboxParts(
  cfg: PlaneConfig,
  foil: ReturnType<typeof generateAirfoil>,
  stress: WingStressResult | null,
  applyFlex: boolean
): { dboxSkin: StructuralPart | null; rootSheets: StructuralPart[]; leFormer: StructuralPart | null } {
  const dbox = getWingDbox(cfg);
  if (!dbox) return { dboxSkin: null, rootSheets: [], leFormer: null };

  const halfRibs = Math.max(1, Math.floor((cfg.ribCount - 1) / 2));
  const ribUs = Array.from({ length: halfRibs + 1 }, (_, i) => getWingRibU(cfg, i, halfRibs));
  const throughFuse = getWingRootU(cfg) > 0;
  const halfSpan = Math.max(1, cfg.wingspan / 2);

  // Rib thickness per station (respects per-rib overrides if any)
  const ribThick = (i: number) =>
    resolvePartSpec(cfg, `rib_${i}`, cfg.materials.wingRibs, cfg.ribThickness).thicknessMm;

  const u0 = ribUs[0];
  const u1 = ribUs[halfRibs];
  // Span endpoints flush with the outer faces of R0 and Rn
  const duRoot = (throughFuse ? ribThick(0) / 2 : 0) / halfSpan;
  const duTip = (ribThick(halfRibs) / 2) / halfSpan;
  const uSpanStart = Math.max(0, u0 - duRoot);
  const uSpanEnd = Math.min(1, u1 + duTip);

  const stStart = getWingStation3D(cfg, uSpanStart, 1, null, false);
  const stEnd = getWingStation3D(cfg, uSpanEnd, 1, null, false);
  const spanLen = Math.max(
    10,
    Math.hypot(stEnd.z - stStart.z, stEnd.yBase - stStart.yBase, stEnd.xLE - stStart.xLE)
  );

  // ---- 1. Wrapped Thin Balsa D-Box Sheeting (1 piece per wing half, qty ×2) ----
  const fxEnd = dbox.chordPct / 100;
  const { samples, arcLo, arcUp } = sampleDboxContour(foil, fxEnd);
  const skinSpec = resolvePartSpec(cfg, 'wing_dbox_skin', 'balsa_3mm', dbox.sheetThickMm);
  const tSkin = skinSpec.thicknessMm;

  // Flat developed outline: u = arc length around LE (u=0 at LE), v = spanwise (0 at root, spanLen at tip).
  const skinOutline: Vec2[] = [
    [-stStart.chord * arcLo, 0],
    [stStart.chord * arcUp, 0],
    [stEnd.chord * arcUp, spanLen],
    [-stEnd.chord * arcLo, spanLen],
  ];

  const skinWarp = (local: THREE.Vector3, instance: number): THREE.Vector3 => {
    const side: -1 | 1 = instance === 0 ? -1 : 1;
    const vFrac = Math.min(1, Math.max(0, local.y / spanLen));
    const uSpan = uSpanStart + vFrac * (uSpanEnd - uSpanStart);
    const st = getWingStation3D(cfg, uSpan, side, stress, applyFlex);
    const sNorm = local.x / Math.max(st.chord, 1);
    const pt = evalDboxContour(samples, sNorm);
    // Flip w on the right half so both halves keep right-handed outward normals (det J > 0)
    // while sharing the exact same flat laser-cut outline (flip sheet face-down for right half).
    const wOut = side === -1 ? local.z : -local.z;
    const off = wOut - tSkin / 2;
    const ribU = pt.x * st.chord + pt.nx * off;
    const ribV = pt.y * st.chord + pt.ny * off;
    return new THREE.Vector3(ribU, ribV, 0).applyMatrix4(ribMatrix(st));
  };

  const dboxSkin: StructuralPart = {
    id: 'wing_dbox_skin',
    label: `Kulit D-Box Balsa ${tSkin}mm (${dbox.chordPct}% LE)`,
    kind: 'wing_skin',
    ...skinSpec,
    outline: skinOutline,
    holes: [],
    instances: [new THREE.Matrix4(), new THREE.Matrix4()],
    warp: skinWarp,
    warpStepMm: 2.5,
  };

  // ---- 2. Slotted Horizontal Plywood LE Former (3×5 mm, qty ×2) ----
  let leFormer: StructuralPart | null = null;
  if (dbox.plyLeFormer) {
    const fSpec = resolvePartSpec(cfg, 'wing_le_former', 'plywood_3mm', dbox.leFormerThickMm);
    const fW = dbox.leFormerWidthMm;
    const halfLap = fW / 2;
    const uFront = tSkin;

    const noseLocalV = (chord: number) => {
      const fx = Math.min(0.2, Math.max(0.01, (uFront + fW / 2) / Math.max(chord, 1)));
      return getAirfoilMidAndHeightAt(foil, fx).midZ * chord;
    };

    const lePointWorld = (uSpan: number, side: -1 | 1, useFlex: boolean): THREE.Vector3 => {
      const st = getWingStation3D(cfg, uSpan, side, useFlex ? stress : null, useFlex);
      return new THREE.Vector3(uFront, noseLocalV(st.chord), 0).applyMatrix4(ribMatrix(st));
    };

    const p0R = lePointWorld(uSpanStart, 1, false);
    const p1R = lePointWorld(uSpanEnd, 1, false);
    const stripVec = new THREE.Vector3().subVectors(p1R, p0R);
    const stripLen = Math.max(10, stripVec.length());
    const stripDir = stripVec.clone().divideScalar(stripLen);
    // Cosine of sweep angle for rib-slot width along the strip
    const cosSweep = Math.max(0.4, Math.abs(stripDir.z));

    // Build flat strip outline: u along span (0..stripLen), v aft from front face (0..fW).
    // Back edge (v = fW) has half-lap notches (depth fW/2) at every rib station.
    const notches: [number, number][] = [];
    for (let i = 0; i <= halfRibs; i++) {
      const pRib = lePointWorld(ribUs[i], 1, false);
      const uCenter = pRib.clone().sub(p0R).dot(stripDir);
      const slotW = ribThick(i) / cosSweep + SLOT_CLEARANCE_MM;
      const a = Math.max(0, uCenter - slotW / 2);
      const b = Math.min(stripLen, uCenter + slotW / 2);
      if (b - a > 0.2) notches.push([a, b]);
    }
    notches.sort((a, b) => a[0] - b[0]);

    // CCW outline: front edge (v = 0) from 0 → stripLen, then back edge (v = fW) from stripLen → 0 with notches.
    const fOutline: Vec2[] = [
      [0, 0],
      [stripLen, 0],
    ];
    let cursor = stripLen;
    for (let k = notches.length - 1; k >= 0; k--) {
      const [a, b] = notches[k];
      if (b < cursor - 1e-3) {
        fOutline.push([cursor, fW], [b, fW]);
      } else {
        // Notch reaches right end
        fOutline.push([cursor, halfLap]);
      }
      fOutline.push([b, halfLap], [a, halfLap]);
      if (a > 1e-3) {
        fOutline.push([a, fW]);
      }
      cursor = a;
    }
    if (cursor > 1e-3) {
      fOutline.push([cursor, fW], [0, fW]);
    }

    const makeFormerInstance = (side: -1 | 1): THREE.Matrix4 => {
      const a = lePointWorld(uSpanStart, side, applyFlex);
      const b = lePointWorld(uSpanEnd, side, applyFlex);
      const uAxis = new THREE.Vector3().subVectors(b, a).normalize();
      // Chordwise aft direction at mid-span (respects dihedral & washout)
      const stMid = getWingStation3D(cfg, (uSpanStart + uSpanEnd) / 2, side, applyFlex ? stress : null, applyFlex);
      const mMid = ribMatrix(stMid);
      const aftRaw = new THREE.Vector3(1, 0, 0).transformDirection(mMid);
      // Right-handed frame: on right wing (+Z), u≈+Z, v≈+X → u×v = +Z×+X = +Y (up).
      // On left wing (-Z), u≈-Z, v≈+X → u×v = -Z×+X = -Y (down) — symmetric thickness, right-handed!
      const wAxis = new THREE.Vector3().crossVectors(uAxis, aftRaw).normalize();
      const vAxis = new THREE.Vector3().crossVectors(wAxis, uAxis).normalize();
      return frame(uAxis, vAxis, wAxis, a);
    };

    leFormer = {
      id: 'wing_le_former',
      label: `Former LE Ply ${fSpec.thicknessMm}×${fW}mm (Berslot)`,
      kind: 'wing_joiner',
      ...fSpec,
      outline: cleanLoop(fOutline),
      holes: [],
      instances: [makeFormerInstance(-1), makeFormerInstance(1)],
    };
  }

  // ---- 3. Optional R0–R1 Root Bay Full-Chord Balsa Sheeting (Top & Bottom, qty ×2 each) ----
  const rootSheets: StructuralPart[] = [];
  if (dbox.rootSheeting && ribUs.length >= 2) {
    const uRootEnd = Math.min(1, ribUs[1] + (ribThick(1) / 2) / halfSpan);
    const stR0 = getWingStation3D(cfg, uSpanStart, 1, null, false);
    const stR1 = getWingStation3D(cfg, uRootEnd, 1, null, false);
    const rootSpanLen = Math.max(
      10,
      Math.hypot(stR1.z - stR0.z, stR1.yBase - stR0.yBase, stR1.xLE - stR0.xLE)
    );
    const fxRootEnd = getRootSheetEndFx(cfg, (stR0.chord + stR1.chord) / 2);

    if (fxRootEnd > fxEnd + 0.08) {
      for (const surface of ['upper', 'lower'] as const) {
        const isTop = surface === 'upper';
        const id = isTop ? 'wing_root_sheet_top' : 'wing_root_sheet_bot';
        const rSpec = resolvePartSpec(cfg, id, 'balsa_3mm', dbox.sheetThickMm);
        const tR = rSpec.thicknessMm;
        const { samples: sPts, totalArc } = sampleSurfaceContour(foil, surface, fxEnd, fxRootEnd);

        const rOutline: Vec2[] = [
          [0, 0],
          [stR0.chord * totalArc, 0],
          [stR1.chord * totalArc, rootSpanLen],
          [0, rootSpanLen],
        ];

        const rWarp = (local: THREE.Vector3, instance: number): THREE.Vector3 => {
          const side: -1 | 1 = instance === 0 ? -1 : 1;
          const vFrac = Math.min(1, Math.max(0, local.y / rootSpanLen));
          const uSpan = uSpanStart + vFrac * (uRootEnd - uSpanStart);
          const st = getWingStation3D(cfg, uSpan, side, stress, applyFlex);
          const sNorm = local.x / Math.max(st.chord, 1);
          const pt = evalDboxContour(sPts, sNorm);
          // Keep det(J) > 0 (outward normals) on both left & right halves for both top & bottom sheets
          const wOut = (isTop ? side === -1 : side === 1) ? local.z : -local.z;
          const off = wOut - tR / 2;
          const ribU = pt.x * st.chord + pt.nx * off;
          const ribV = pt.y * st.chord + pt.ny * off;
          return new THREE.Vector3(ribU, ribV, 0).applyMatrix4(ribMatrix(st));
        };

        rootSheets.push({
          id,
          label: `Kulit Root ${isTop ? 'Atas' : 'Bawah'} Balsa ${tR}mm (R0–R1)`,
          kind: 'wing_skin',
          ...rSpec,
          outline: rOutline,
          holes: [],
          instances: [new THREE.Matrix4(), new THREE.Matrix4()],
          warp: rWarp,
          warpStepMm: 4,
        });
      }
    }
  }

  return { dboxSkin, rootSheets, leFormer };
}
