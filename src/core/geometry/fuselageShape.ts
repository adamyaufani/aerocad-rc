import type { PlaneConfig } from '../types';
import { generateWingAirfoil } from '../airfoil/naca';
import { getBuildStyle } from '../buildStyle';
import { getMotorSize } from '../hardware/componentSizes';
import { getFinRootLeX } from './tailPlanform';
import { getMaterial } from '../materials/materials';
import { getWingJoinTube } from './joinTube';
import { frameBandAt, getFuseFrame, getTailModuleStations, hasFrameTop } from './fuseFrame';

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Fuselage outer shape (single source for 3D skin, formers, templates and W&B).
 * x is measured from the nose (mm); returns local width, height and vertical centre offset.
 */
export function getFuseDimsAtX(cfg: PlaneConfig, x: number): { w: number; h: number; zc: number } {
  const d = outerFuseDimsAtX(cfg, x);
  // Turtle deck: the box's top drops by the deck height, and the deck on it keeps the outer line
  const h = getTurtleDeckSpan(cfg)?.heightAt(x) ?? 0;
  return h > 0 ? { w: d.w, h: d.h - h, zc: d.zc - h / 2 } : d;
}

/**
 * Turtle deck (cfg.turtleDeck) on a built-up box tail with no Cessna cabin: from just behind the wing's TE
 * to the fin's root LE. Its height follows the body's height (heightMm at the front), so the chamfer
 * stays even as the tail narrows. Over the last DECK_RAMP_MM it runs out to 0, so the fin and stab
 * mount don't change. Taken from the config alone, because the body shape (getFuseDimsAtX) uses it.
 */
export function getTurtleDeckSpan(cfg: PlaneConfig): { x0: number; x1: number; heightAt: (x: number) => number } | null {
  const td = cfg.turtleDeck;
  if (!td?.enabled || cfg.fuseShape !== 'box' || getBuildStyle(cfg) !== 'builtup') return null;
  if (!cfg.hasTail || cfg.hasTwinBoom) return null;
  const x0 =
    cfg.fuseProfile === 'cessna_cabin'
      ? Math.max(getCessnaStations(cfg).rearStepEnd + 3, cfg.wingOffsetX + cfg.rootChord + 3)
      : cfg.wingOffsetX + cfg.rootChord + 3;
  const x1 = Math.min(getFinRootLeX(cfg) - 2, getFuselagePodLength(cfg));
  if (x1 - x0 < 60) return null;
  const h0 = outerFuseDimsAtX(cfg, x0).h;
  const ramp = Math.min(DECK_RAMP_MM, (x1 - x0) / 3);
  return {
    x0,
    x1,
    heightAt: (x) => (x < x0 || x > x1 ? 0 : ((td.heightMm * outerFuseDimsAtX(cfg, x).h) / h0) * Math.min(1, (x1 - x) / ramp)),
  };
}

/** X of the former that carries the turtle deck's front end (just behind the wing's TE). */
export function getTurtleDeckFrontX(cfg: PlaneConfig, x0: number): number {
  return x0 + getMaterial(cfg.materials.fuselage).thicknessMm / 2 + 0.5;
}

/** Length over which the turtle deck runs out in front of the fin (mm). */
const DECK_RAMP_MM = 60;

/** Body section with no turtle deck cut out of it: the outer line (the deck's top follows it). */
export function outerFuseDimsAtX(cfg: PlaneConfig, x: number): { w: number; h: number; zc: number } {
  const d = baseFuseDimsAtX(cfg, x);
  const env = wingRootEnvelope(cfg);
  if (!env) return d;
  // Cessna 172 v2: one smooth curve from the airfoil's top into the rear-window slope (no flat step
  // where the airfoil drops under the cabin roof line before the slope starts)
  const blend = v2RoofBlend(cfg, env);
  if (blend && x >= blend.xa && x <= blend.xb) {
    const top = x <= env.x1 ? Math.max(blend.at(x), env.at(x)) : blend.at(x);
    const bot = d.zc - d.h / 2;
    return { w: d.w, h: top - bot, zc: (top + bot) / 2 };
  }
  if (x < env.x0 || x > env.x1) return d;
  // Plug-in wing: the side wall must back the whole root rib, so the body's top (high wing) or
  // bottom (low wing) follows the root airfoil wherever the airfoil sticks out of the base shape.
  let top = d.zc + d.h / 2;
  let bot = d.zc - d.h / 2;
  if (env.side === 'top') top = Math.max(top, env.at(x));
  else bot = Math.min(bot, env.at(x));
  return { w: d.w, h: top - bot, zc: (top + bot) / 2 };
}

const roofBlendCache = new WeakMap<PlaneConfig, { xa: number; xb: number; at: (x: number) => number } | null>();

/**
 * Cessna 172 v2 roof behind the wing: a cubic (Hermite) from the root airfoil's top 25 mm ahead of its
 * TE to the straight rear-window slope 30 mm behind the TE, matching height and slope at both ends.
 */
function v2RoofBlend(cfg: PlaneConfig, env: RootEnvelope) {
  if (roofBlendCache.has(cfg)) return roofBlendCache.get(cfg)!;
  let res: { xa: number; xb: number; at: (x: number) => number } | null = null;
  if (env.side === 'top' && isCessnaV2(cfg) && cfg.planeType !== 'piper_j3') {
    const { rearStepEnd } = getCessnaStations(cfg);
    const baseTop = (x: number) => {
      const d = baseFuseDimsAtX(cfg, x);
      return d.zc + d.h / 2;
    };
    const startTop = (x: number) => Math.max(baseTop(x), env.at(x));
    const xa = env.x1 - 25;
    const xb = Math.min(env.x1 + 30, rearStepEnd - 5);
    if (xb - xa > 20) {
      const L = xb - xa;
      const p0 = startTop(xa);
      const m0 = (startTop(xa) - startTop(xa - 2)) / 2;
      const p1 = baseTop(xb);
      const m1 = (baseTop(xb + 2) - baseTop(xb)) / 2;
      const at = (x: number) => {
        const t = (x - xa) / L;
        const t2 = t * t;
        const t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * L * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * L * m1;
      };
      res = { xa, xb, at };
    }
  }
  roofBlendCache.set(cfg, res);
  return res;
}

interface RootEnvelope {
  side: 'top' | 'bottom';
  x0: number;
  x1: number;
  /** World Y of the root airfoil's upper (high wing) or lower (low wing) surface at station x */
  at: (x: number) => number;
}

const envelopeCache = new WeakMap<PlaneConfig, RootEnvelope | null>();

/**
 * Root airfoil where it meets the fuselage side (plug-in wing halves), for high and low wings only.
 * Same station math as getWingStation3D/airfoilPointToWorld (kept local: stations.ts imports this file).
 */
function wingRootEnvelope(cfg: PlaneConfig): RootEnvelope | null {
  if (envelopeCache.has(cfg)) return envelopeCache.get(cfg)!;
  let env: RootEnvelope | null = null;
  const yWing = getWingBaseZ(cfg);
  const halfSpan = cfg.wingspan / 2;
  if (yWing !== 0 && (cfg.wingMount === 'high' || cfg.wingMount === 'low') && halfSpan > 0 && cfg.fuseWidth > 0) {
    const z = cfg.fuseWidth / 2;
    const u = Math.min(0.5, z / halfSpan);
    const chord = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * u;
    const xLE = cfg.wingOffsetX + cfg.sweepMm * u;
    const yBase = yWing + z * Math.tan((cfg.dihedralDeg * Math.PI) / 180);
    const tw = (cfg.washoutDeg * u * Math.PI) / 180;
    const foil = generateWingAirfoil(cfg, 40);
    const side = cfg.wingMount === 'high' ? 'top' : 'bottom';
    const pts = (side === 'top' ? foil.upper : foil.lower)
      .map(([fx, fy]): [number, number] => {
        const dx = (fx - 0.25) * chord;
        const dy = fy * chord;
        return [xLE + dx * Math.cos(tw) + dy * Math.sin(tw) + 0.25 * chord, yBase - dx * Math.sin(tw) + dy * Math.cos(tw)];
      })
      .sort((a, b) => a[0] - b[0]);
    const at = (x: number) => {
      for (let i = 1; i < pts.length; i++) {
        if (x <= pts[i][0]) {
          const [x0, y0] = pts[i - 1];
          const [x1, y1] = pts[i];
          return x1 > x0 ? y0 + ((x - x0) / (x1 - x0)) * (y1 - y0) : y1;
        }
      }
      return pts[pts.length - 1][1];
    };
    env = { side, x0: pts[0][0], x1: pts[pts.length - 1][0], at };
  }
  envelopeCache.set(cfg, env);
  return env;
}

/**
 * Extra stations (mm from nose) where the body follows the root airfoil, so a skin lofted only
 * through the formers still follows the wing fairing. Empty when the body has no fairing.
 */
export function getWingFairingXs(cfg: PlaneConfig, n = 16): number[] {
  const env = wingRootEnvelope(cfg);
  if (!env) return [];
  const podLen = getFuselagePodLength(cfg);
  const xs: number[] = [];
  for (let k = 0; k <= n; k++) {
    const x = env.x0 + ((env.x1 - env.x0) * k) / n;
    if (x >= 0 && x <= podLen) xs.push(x);
  }
  return xs;
}

function baseFuseDimsAtX(cfg: PlaneConfig, x: number): { w: number; h: number; zc: number } {
  const L = cfg.fuseLength;
  const W = cfg.fuseWidth;
  const H = cfg.fuseHeight;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingEnd = Math.min(cfg.wingOffsetX + cfg.rootChord, L * 0.78);
  const tTaper = cfg.tailTaper;
  // The taper reaches its tail values at the tail post, where the body ends (not at the elevator TE)
  const xEnd = cfg.hasTail && !cfg.hasTwinBoom ? getTailPostX(cfg) : L;

  if (cfg.fuseProfile === 'cessna_cabin') {
    // Classic Cessna 172 Skyhawk side & planform profile:
    // low rounded cowling -> steep windshield ramp -> level high-wing cabin -> rear-window drop -> straight tail cone
    const n0 = cfg.noseCowlScale ?? 0.56;
    const { wingStart, cowlEnd, cabinEnd, rearStepEnd, cowlTop } = getCessnaStations(cfg);
    const cabinTop = H * 0.50;
    const spineTop = H * 0.16;     // dorsal spine behind the rear-window drop
    const tailTop = H * 0.10;
    const tailMinH = H * Math.max(tTaper * 0.95, 0.22);
    const tailBot = tailTop - tailMinH;

    let yTop: number;
    let yBot: number;
    let wScale: number;

    // Cessna 172 v2 kit: the body from the firewall to the windshield base keeps the windshield-base
    // section (equal crown ribs, an even deck skin). Ahead of the firewall the side walls run on round
    // the motor (the cowl): top and plan width ease in to the nose, the chin is cessnaV2BottomY.
    const v2Kit = isCessnaV2(cfg);
    const xFw = v2Kit ? getFirewallX(cfg) : 0;
    if (x <= cowlEnd && v2Kit && x >= xFw - 1e-6) {
      yTop = cowlTop;
      yBot = -H * 0.48;
      wScale = 0.94;
    } else if (v2Kit && x < xFw) {
      // Ease-out (level at the firewall), so the walls bend smoothly into the bay
      const k = Math.max(0, x) / Math.max(xFw, 1);
      const e = 1 - (1 - k) * (1 - k);
      const deck = getCessnaDeckY(cfg);
      const frontTop = deck + 0.35 * (cowlTop - deck);
      yTop = frontTop + (cowlTop - frontTop) * e;
      yBot = -H * 0.48;
      wScale = V2_NOSE_W + (0.94 - V2_NOSE_W) * e;
    } else if (x <= cowlEnd) {
      const k = Math.min(1, Math.max(0, x / Math.max(cowlEnd, 1)));
      const ell = (cfg.noseTipStyle ?? 'rounded') === 'square' ? k : Math.sqrt(1 - (1 - k) * (1 - k));
      const w0 = cfg.noseTaperPlan ?? n0;
      let frontTop =
        cfg.noseTopTaper !== undefined ? cowlTop * cfg.noseTopTaper : cowlTop * (0.45 + 0.55 * n0);
      let frontBot =
        cfg.noseBotTaper !== undefined ? -H * 0.5 * cfg.noseBotTaper : -H * 0.5 * (0.45 + 0.55 * n0);
      if (frontTop - frontBot < 8) {
        const mid = (frontTop + frontBot) / 2;
        frontTop = mid + 4;
        frontBot = mid - 4;
      }
      yTop = frontTop + (cowlTop - frontTop) * ell;
      yBot = frontBot + (-H * 0.48 - frontBot) * ell;
      wScale = w0 + (0.94 - w0) * ell;
    } else if (x <= wingStart) {
      // Windshield ramp up to the high-wing cabin roof
      const s = smoothstep((x - cowlEnd) / Math.max(wingStart - cowlEnd, 1));
      yTop = cowlTop + (cabinTop - cowlTop) * s;
      yBot = -H * 0.48 - H * 0.02 * s;
      wScale = 0.94 + 0.06 * s;
    } else if (x <= cabinEnd) {
      // Main cabin under the high wing
      yTop = cabinTop;
      yBot = -H * 0.50;
      wScale = 1.0;
    } else {
      // Rear fuselage. Side view: the top drops behind the wing (rear window), then runs straight
      // to the tail post; the drop is a straight line too (crisp corners, like the full-size rear window frame).
      // Bottom and plan-view sides are straight from the cabin to the tail post.
      const s = Math.min(1, Math.max(0, (x - cabinEnd) / Math.max(xEnd - cabinEnd, 1)));
      // Cessna copies: a higher spine behind the rear glass (taller F5) and the knee the glass drops to
      const rearGlass = getV2RearGlassKnee(cfg);
      const spineTopUsed = rearGlass ? H * V2_SPINE_TOP_FRAC : spineTop;
      const tailSlope = (tailTop - spineTopUsed) / Math.max(xEnd - rearStepEnd, 1);
      if (cfg.planeType === 'piper_j3') {
        // Piper J-3 Cub: straight continuous dorsal spine from cabin roof / wing TE straight to tail post
        yTop = cabinTop + (tailTop - cabinTop) * s;
      } else if (rearGlass && x <= rearStepEnd) {
        // Cessna copies, after the full size: the rear glass drops steeply behind the roof to a knee,
        // then runs gently on to the higher spine at F5 (the C pillar stands upright)
        const { xK, yK } = rearGlass;
        if (x <= xK) yTop = cabinTop + (yK - cabinTop) * ((x - cabinEnd) / Math.max(xK - cabinEnd, 1));
        else yTop = yK + (spineTopUsed - yK) * ((x - xK) / Math.max(rearStepEnd - xK, 1));
      } else if (x <= rearStepEnd) {
        // Straight drop from the back of the cabin roof to the spine (simple to cut and sheet)
        const t = Math.min(1, Math.max(0, (x - cabinEnd) / Math.max(rearStepEnd - cabinEnd, 1)));
        yTop = cabinTop + (spineTop - cabinTop) * t;
      } else if (rearGlass) {
        // Cessna copies, after the full size: the dorsal line behind the rear glass runs nearly level, rising
        // a little toward the fin (the bottom still sweeps up, so the tail cone stays deep)
        yTop = spineTopUsed + (H * V2_SPINE_TAIL_FRAC - spineTopUsed) * ((x - rearStepEnd) / Math.max(xEnd - rearStepEnd, 1));
      } else {
        yTop = spineTopUsed + tailSlope * (x - rearStepEnd);
      }
      yBot = -H * 0.5 + (tailBot + H * 0.5) * s;
      wScale = 1 + (tTaper - 1) * s;
    }
    if (isCessnaV2(cfg)) yBot = cessnaV2BottomY(cfg, x, xEnd, tailBot);

    const h = Math.max(12, yTop - yBot);
    const zc = (yTop + yBot) / 2;
    return { w: W * wScale, h, zc };
  }

  let wScale = 1;
  let hScale = 1;
  let zShift = 0;

  if (x <= nose) {
    // Nose: elliptical ('rounded') or straight faceted ('square'), with independent plan/top/bottom taper
    const k = Math.min(1, Math.max(0, x / Math.max(nose, 1)));
    const smooth = (cfg.noseTipStyle ?? 'rounded') === 'square' ? k : Math.sqrt(1 - (1 - k) * (1 - k));
    const n0 = cfg.noseCowlScale ?? 0.48;
    const w0 = cfg.noseTaperPlan ?? n0;
    wScale = w0 + (1 - w0) * smooth;
    if (cfg.noseTopTaper !== undefined || cfg.noseBotTaper !== undefined) {
      let yTopFront = (H / 2) * (cfg.noseTopTaper ?? n0);
      let yBotFront = -(H / 2) * (cfg.noseBotTaper ?? n0);
      if (yTopFront - yBotFront < 8) {
        const mid = (yTopFront + yBotFront) / 2;
        yTopFront = mid + 4;
        yBotFront = mid - 4;
      }
      const yTop = yTopFront + (H / 2 - yTopFront) * smooth;
      const yBot = yBotFront + (-H / 2 - yBotFront) * smooth;
      hScale = Math.max(0.08, (yTop - yBot) / Math.max(H, 1));
      zShift = (yTop + yBot) / 2;
    } else {
      hScale = n0 + (1 - n0) * smooth;
      zShift = -H * 0.06 * ((1 - n0) / 0.52) * (1 - smooth);
    }
  } else if (x > wingEnd) {
    // Tail cone. With a tail: smoothstep, blending tangentially out of the wing section and into the
    // tail post. Tailless pod: convex (ease-in, tangent at the wing, closing faster toward the end); a
    // smoothstep there turns concave near the end and reads as a bottle neck.
    const kl = Math.min(1, (x - wingEnd) / Math.max(xEnd - wingEnd, 1));
    const k = cfg.hasTail ? kl * kl * (3 - 2 * kl) : kl * kl;
    wScale = 1 - (1 - tTaper) * k;
    hScale = 1 - (1 - getTailTaperSide(cfg)) * k;
    // tailUpsweep 1 keeps the top line level to the tail post (all taper from below); legacy: fixed lift
    zShift = cfg.tailUpsweep != null ? (cfg.tailUpsweep * H * (1 - hScale)) / 2 : H * 0.12 * k;
  }

  return { w: W * wScale, h: H * hScale, zc: zShift };
}

/** Tail-post height / body height (side-view taper); defaults from the plan-view taper. */
export function getTailTaperSide(cfg: PlaneConfig): number {
  return cfg.tailTaperSide ?? Math.max(cfg.tailTaper * 1.1, 0.26);
}

export function getWingBaseZ(cfg: PlaneConfig): number {
  if (!cfg.hasTail && (cfg.planeType === 'plank' || cfg.planeType === 'flying_wing' || cfg.planeType === 'delta')) {
    return 0;
  }
  const h = cfg.fuseHeight;
  if (cfg.wingMount === 'high') return h * 0.46;
  if (cfg.wingMount === 'low') return -h * 0.36;
  return 0;
}

export function getFuselagePodLength(cfg: PlaneConfig): number {
  if (cfg.hasTwinBoom) {
    return Math.min(cfg.fuseLength * 0.58, Math.max(cfg.wingOffsetX + cfg.rootChord + 24, cfg.fuseLength * 0.46));
  }
  // The body ends at the tail post on the elevator hinge line, so elevator and rudder swing free behind it
  return cfg.hasTail ? getTailPostX(cfg) : cfg.fuseLength;
}

/** Elevator hinge as a fraction of the stab root chord (fixed stab ahead, elevator behind). */
export const ELEVATOR_HINGE_FRAC = 0.7;

export function getElevatorHingeFrac(cfg: PlaneConfig): number {
  return cfg.elevatorChordPct !== undefined ? 1 - Math.min(55, Math.max(20, cfg.elevatorChordPct)) / 100 : ELEVATOR_HINGE_FRAC;
}

/**
 * Tail post X: the elevator hinge line. On a single-fin tail it is also the rudder hinge and the
 * end of the fuselage, so the control surfaces are separate parts hanging behind the body.
 */
export function getTailPostX(cfg: PlaneConfig): number {
  return cfg.fuseLength - cfg.hStabChord * (1 - getElevatorHingeFrac(cfg));
}

/**
 * Longitudinal X positions (mm from nose) of the fuselage formers.
 * For 'cessna_cabin', anchors formers directly at the structural break stations
 * (firewall, cowl/windshield base, wing LE, cabin rear, Omni-Vision drop, tail post)
 * so longerons and covering skin hug the exact skeleton with zero gap.
 */
export function getFormerStationsX(cfg: PlaneConfig): number[] {
  const podLen = getFuselagePodLength(cfg);
  const n = Math.max(2, cfg.formerCount);
  if (cfg.fuseProfile !== 'cessna_cabin' || n < 6) {
    const xs = Array.from({ length: n }, (_, i) => (i / (n - 1)) * podLen);
    // Turtle deck: one more former right behind the wing carries the deck's front end
    const deck = getTurtleDeckSpan(cfg);
    if (deck) {
      const xf = getTurtleDeckFrontX(cfg, deck.x0);
      if (xs.every((x) => Math.abs(x - xf) > 5)) xs.push(xf);
    }
    // Flying wing joiner tube: two ply box formers just ahead of / behind the tube (a former of the
    // even spacing standing too close to them gives way, except the end formers)
    const tube = getWingJoinTube(cfg);
    if (tube) {
      const keep = xs.filter((x, i) => i === 0 || i === n - 1 || tube.plateXs.every((px) => Math.abs(x - px) > 15));
      return [...keep, ...tube.plateXs].sort((a, b) => a - b);
    }
    return xs.sort((a, b) => a - b);
  }
  const { wingStart, cowlEnd, cabinEnd, rearStepEnd, cabinBack } = getCessnaStations(cfg);
  // With a motor box (or the v2 motor bay) the firewall stands behind it
  const x0 = getFirewallX(cfg);
  // v2: the cabin-front former stands in the front window post (the windshield's rear edge), not at the LE
  const xCabinFront = cabinBack !== null ? cessnaV2PostCentreX(cfg) : wingStart;
  // Frame body with a tail box (chamfered Cessna): no low former at cabinBack (the tail servo tray keys into
  // the walls on its own), and the cabin keeps its formers so the battery door bay stays whole: the budget
  // only fills the frame between the cabin and the tail box
  const tailMod = getTailModuleStations(cfg);
  const lowFormer = cabinBack !== null && !tailMod;
  const anchors = [x0, ...(cowlEnd > x0 + 20 ? [cowlEnd] : []), xCabinFront, cabinEnd, ...(lowFormer ? [cabinBack!] : []), rearStepEnd, podLen]
    .filter((x) => x >= 0 && x <= podLen)
    .sort((a, b) => a - b);

  // Fill remaining former budget by subdividing the longest gaps between anchors. The v2 low former
  // behind the rear window comes on top of the budget, so the tail keeps its formers (truss posts).
  // Frame body with a tail box: the tail module's formers are set by the tail, the budget only fills
  // the gaps ahead of the box
  const pts = tailMod ? [...anchors.filter((x) => x < tailMod[0] - 30), ...tailMod] : [...anchors];
  const fillEnd = tailMod ? tailMod[0] + 1 : Infinity;
  const fillStart = tailMod ? rearStepEnd - 1 : -Infinity;
  const budget = n + (lowFormer ? 1 : 0);
  while (pts.length < budget) {
    let bestIdx = 0;
    let bestGap = -1;
    for (let i = 0; i < pts.length - 1; i++) {
      if (pts[i + 1] > fillEnd) break;
      if (pts[i] < fillStart) continue;
      const gap = pts[i + 1] - pts[i];
      if (gap > bestGap) {
        bestGap = gap;
        bestIdx = i;
      }
    }
    pts.splice(bestIdx + 1, 0, (pts[bestIdx] + pts[bestIdx + 1]) / 2);
  }
  // A low former count must not leave the bay ahead of the tail box unbraced: split it to ≤ 150 mm
  if (tailMod) {
    const i = pts.indexOf(tailMod[0]);
    const prev = pts[i - 1];
    const k = Math.ceil((tailMod[0] - prev) / 150);
    for (let j = k - 1; j >= 1; j--) pts.splice(i, 0, prev + ((tailMod[0] - prev) * j) / k);
  }
  return pts;
}

/** Break stations of the 'cessna_cabin' profile (mm from nose) and the cowl deck height. */
export function getCessnaStations(cfg: PlaneConfig) {
  const L = cfg.fuseLength;
  const nose = Math.min(cfg.noseLength, L * 0.45);
  const wingStart = Math.max(nose * 0.65, Math.min(cfg.wingOffsetX, L * 0.42));
  // The windshield keeps its own length ahead of the wing, so a shorter nose shortens the cowl
  // (firewall → windshield base), not the windshield. Kept short so the windshield stands fairly upright.
  const cowlEnd = Math.max(24, wingStart - Math.max(34, cfg.rootChord * 0.28));
  if (isCessnaV2(cfg)) {
    // v2 follows the full-size side view: the cabin roof runs on to just ahead of the wing TE, then the
    // rear window slopes down in one long straight line. The teardrop rear side window ends just ahead
    // of cabinBack, where a low former (up to the tail servo tray) stands; the side walls' bay behind
    // the cabin runs on past it to the foot of the slope.
    const c = cfg.rootChord;
    const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + c * (cfg.planeType === 'cessna172_foam' ? 1.0 : 0.97), L * 0.62));
    const rearStepEnd = Math.max(cabinEnd + 60, Math.min(cabinEnd + c * 0.53, L * 0.8));
    const cabinBack = cabinEnd + Math.max(30, c * 0.24);
    return { wingStart, cowlEnd, cabinEnd, rearStepEnd, cabinBack, cowlTop: cfg.fuseHeight * 0.16 };
  }
  const cabinEnd = Math.max(wingStart + 40, Math.min(wingStart + cfg.rootChord * 0.88, L * 0.62));
  const rearStepEnd = Math.max(cabinEnd + 45, Math.min(cabinEnd + Math.max(68, cfg.rootChord * 0.44), L * 0.78));
  return { wingStart, cowlEnd, cabinEnd, rearStepEnd, cabinBack: null as number | null, cowlTop: cfg.fuseHeight * 0.16 };
}

/**
 * Cessna 172 v2 cabin side, world X: the front window post (the windshield wraps round to it) and the
 * front (door) window. Fractions of the root chord from the wing LE, after the full-size side view.
 */
export function getCessnaV2WindowXs(cfg: PlaneConfig) {
  const { wingStart } = getCessnaStations(cfg);
  const c = cfg.rootChord;
  // Cessna copies: one big door window back to the B post, then the rear window with its rounded tail
  // under the rear glass
  const cessna = cfg.planeType !== 'piper_j3';
  return {
    post: wingStart + 0.053 * c,
    front0: wingStart + 0.12 * c,
    front1: wingStart + (cessna ? 0.63 : 0.537) * c,
  };
}

/** Cessna v2 cabin windows' sill (world Y): a little higher on the Cessna copies, Piper keeps its own. */
export function getV2WindowSillY(cfg: PlaneConfig): number {
  return cfg.fuseHeight * (cfg.planeType === 'piper_j3' ? 0.08 : 0.13);
}

/** Width (mm) of the B post between the door window and the rear side window. */
export const V2_B_POST_MM = 15;

/** Cessna copies: spine height behind the rear glass (at F5), fraction of the body height (was 0.16). */
const V2_SPINE_TOP_FRAC = 0.24;
/** Cessna copies: the rear glass's knee, root-chord fraction behind the cabin end, and its rise over the spine. */
/** Cessna copies: body top at the tail post (fraction of the body height), the spine rising gently to it. */
const V2_SPINE_TAIL_FRAC = 0.28;
const V2_GLASS_KNEE_FRAC = 0.27;
const V2_GLASS_KNEE_RISE_FRAC = 0.05;

/**
 * Cessna copies: the knee of the rear glass line between F4 (cabin end) and F5 (world x, and the body top
 * there), where the steep drop behind the roof turns into the gentle run to the spine. Null elsewhere.
 */
export function getV2RearGlassKnee(cfg: PlaneConfig): { xK: number; yK: number } | null {
  if (cfg.fuseProfile !== 'cessna_cabin' || !isCessnaV2(cfg) || cfg.planeType === 'piper_j3') return null;
  const { cabinEnd, rearStepEnd } = getCessnaStations(cfg);
  const xK = Math.min(cabinEnd + cfg.rootChord * V2_GLASS_KNEE_FRAC, rearStepEnd - 15);
  return xK > cabinEnd + 15 ? { xK, yK: cfg.fuseHeight * (V2_SPINE_TOP_FRAC + V2_GLASS_KNEE_RISE_FRAC) } : null;
}

/** Cessna 172 v2: plan width at the nose (fraction of the body width) where the walls end round the motor. */
const V2_NOSE_W = 0.8;

/** Cessna 172 v2: middle of the front window post (between the windshield notch and the front window). */
export function cessnaV2PostCentreX(cfg: PlaneConfig): number {
  const w = getCessnaV2WindowXs(cfg);
  return (w.post + w.front0) / 2;
}

/** Cessna 172 v2 / Foam kit: the reshaped side view (chin, deeper belly, long rear slope). */
export function isCessnaV2(cfg: PlaneConfig): boolean {
  return (
    (cfg.planeType === 'cessna172_v2' ||
      cfg.planeType === 'cessna172_foam' ||
      cfg.planeType === 'cessna172_chamfer_deck' ||
      cfg.planeType === 'cessna172_chamfer' ||
      cfg.planeType === 'piper_j3') &&
    isCessnaKit(cfg)
  );
}

/**
 * Experimental box-body kit details shared by the v2 presets (Cessna 172 v2, Trainer v2), built-up box
 * only: slim braced formers, formers up through the wing band, a tail servo tray spanning its bay with a
 * web along it in the side walls, rounded truss openings, an even fin lattice, a straight spar box.
 */
export function isV2BoxKit(cfg: PlaneConfig): boolean {
  return isCessnaV2(cfg) || (cfg.planeType === 'trainer_v2' && cfg.fuseShape === 'box' && getBuildStyle(cfg) === 'builtup');
}

/**
 * Bottom of the Cessna v2 body (world Y) at station x, or null where the old profile applies. A moderate
 * chin rises from the cabin belly to the firewall (and stays level ahead of it, under the motor box); the
 * belly sits a little deeper than the v1 cabin; behind it a long parabolic fillet runs into the straight
 * line to the tail post.
 */
function cessnaV2BottomY(cfg: PlaneConfig, x: number, xEnd: number, tailBot: number): number {
  const H = cfg.fuseHeight;
  const { wingStart, cowlEnd, cabinEnd } = getCessnaStations(cfg);
  const belly = -H * 0.558;
  const xChin = cowlEnd + 0.4 * (wingStart - cowlEnd);
  if (x <= xChin) {
    // From the nose (under the motor) down to the belly: steepest at the nose, level at the belly
    const chin = -H * 0.235;
    const k = Math.max(0, x) / Math.max(xChin, 1);
    return chin + (belly - chin) * (1 - (1 - k) * (1 - k));
  }
  // Rear line: from just above the belly at the cabin end to the tail bottom at the tail post
  const yA = -H * 0.53;
  const m = (tailBot - yA) / Math.max(xEnd - cabinEnd, 1);
  const xt = cabinEnd - (yA - belly) / m; // where the line meets the belly
  const d = Math.min(40, Math.max(5, (xt - wingStart) * 0.5));
  if (x <= xt - d) return belly;
  if (x >= xt + d) return yA + m * (x - cabinEnd);
  return belly + (m * (x - (xt - d)) ** 2) / (4 * d);
}

/**
 * Built-up Cessna kit (box fuselage): a low side wall ahead of the wing with full-height formers
 * standing above it (sheeted with balsa, frameless clear canopy, no wood in the windshield), and a
 * ply motor box in front of the firewall for a custom cowl.
 */
export function isCessnaKit(cfg: PlaneConfig): boolean {
  return (
    cfg.fuseProfile === 'cessna_cabin' &&
    (cfg.fuseShape === 'box' || cfg.planeType === 'cessna172_chamfer') &&
    (getBuildStyle(cfg) === 'builtup' || cfg.planeType === 'cessna172_foam')
  );
}

/** Default motor box length (mm): the motor's body length, 25–60 mm. */
export function getAutoMotorBoxMm(cfg: PlaneConfig): number {
  return Math.round(Math.min(60, Math.max(25, getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset).lengthMm)));
}

/**
 * Length of the ply motor box (mm), 0 when there is none. The motor mount face stays at x = 0 (prop and
 * motor where they were); the body and its firewall start this far aft, and the box bridges the gap.
 */
export function getMotorBoxLen(cfg: PlaneConfig): number {
  if (
    cfg.planeType === 'cessna172_v2' ||
    cfg.planeType === 'cessna172_foam' ||
    cfg.planeType === 'cessna172_chamfer_deck' ||
    cfg.planeType === 'cessna172_chamfer' ||
    cfg.planeType === 'piper_j3'
  )
    return 0;
  return motorSetback(cfg);
}

function motorSetback(cfg: PlaneConfig): number {
  if (!isCessnaKit(cfg) || cfg.propulsion.mode !== 'single_tractor') return 0;
  const len = cfg.motorBoxMm ?? getAutoMotorBoxMm(cfg);
  return Math.max(0, Math.min(len, getCessnaStations(cfg).cowlEnd - 20));
}

/**
 * Cessna 172 v2: length of the motor bay (mm) ahead of the firewall, 0 for other kits. There is no motor
 * box: the side walls run on forward round the motor (their nose is the cowl's side), and the motor
 * bolts straight onto the laminated firewall's front face.
 */
export function getMotorBayLen(cfg: PlaneConfig): number {
  return cfg.planeType === 'cessna172_v2' ||
    cfg.planeType === 'cessna172_foam' ||
    cfg.planeType === 'cessna172_chamfer_deck' ||
    cfg.planeType === 'cessna172_chamfer' ||
    cfg.planeType === 'piper_j3'
    ? motorSetback(cfg)
    : 0;
}

/** X (mm from nose) where the fuselage body (side walls, skin) starts: behind the motor box, else 0. */
export function getFuselageStartX(cfg: PlaneConfig): number {
  return getMotorBoxLen(cfg);
}

/** X of the firewall's front face: behind the motor box or the v2 motor bay, else 0. */
export function getFirewallX(cfg: PlaneConfig): number {
  return getMotorBoxLen(cfg) + getMotorBayLen(cfg);
}

/** Plies laminated into the firewall: two on the Cessna 172 v2 (the motor bolts straight onto it), else one. */
export function getFirewallLayers(cfg: PlaneConfig): number {
  return getMotorBayLen(cfg) > 0 ? 2 : 1;
}

/** Thrust line (world Y): the prop axis, at the nose's mid-height. */
export function getThrustLineY(cfg: PlaneConfig): number {
  return getFuseDimsAtX(cfg, 0).zc;
}

/** X of the motor's mount face (its back plate): the firewall's front in the v2 motor bay, else 0. */
export function getMotorMountX(cfg: PlaneConfig): number {
  return getMotorBayLen(cfg);
}

/** World Y of the side wall's top edge at station x (the body top, except the Cessna kit's low wall). */
export function getSideWallTopY(cfg: PlaneConfig, x: number): number {
  const d = getFuseDimsAtX(cfg, x);
  const top = d.zc + d.h / 2;
  // Frame fuselage: the side wall covers only the middle band
  const frame = getFuseFrame(cfg);
  if (frame && hasFrameTop(cfg, x)) return frameBandAt(cfg, x, frame).top;
  if (!isCessnaKit(cfg)) return top;
  // Full height from just ahead of the wing root (R0 bears on the wall), low deck line ahead of it
  const xWing = (wingRootEnvelope(cfg)?.x0 ?? cfg.wingOffsetX) - 6;
  return x >= xWing ? top : Math.min(top, getCessnaDeckY(cfg));
}

/** World Y of the side wall's bottom edge at station x (the body bottom, or the frame band's bottom). */
export function getSideWallBotY(cfg: PlaneConfig, x: number): number {
  // Frame fuselage: the bottom caps run from the firewall to the tail, the wall stops above them
  const frame = getFuseFrame(cfg);
  if (frame) return frameBandAt(cfg, x, frame).bot;
  const d = getFuseDimsAtX(cfg, x);
  return d.zc - d.h / 2;
}

/** Top of the Cessna kit's low side wall ahead of the wing (world Y). */
export function getCessnaDeckY(cfg: PlaneConfig): number {
  return cfg.fuseHeight * 0.06;
}

/**
 * Cessna profile: set the nose length (prop → wing) by moving the prop, i.e. everything behind it
 * (wing, tail, fuselage length, electronics and battery positions) shifts with the change, so the
 * airframe from the firewall back keeps its shape and only the cowl section gets longer or shorter.
 */
export function setCessnaNoseLength(cfg: PlaneConfig, noseLength: number): PlaneConfig {
  const d = noseLength - cfg.noseLength;
  const e = cfg.electronics;
  return {
    ...cfg,
    noseLength,
    wingOffsetX: cfg.wingOffsetX + d,
    fuseLength: cfg.fuseLength + d,
    electronics: {
      ...e,
      tailServos: { ...e.tailServos, posX: e.tailServos.posX + d },
      esc: { ...e.esc, posX: e.esc.posX + d },
      vtx: { ...e.vtx, posX: e.vtx.posX + d },
      fpvCam: { ...e.fpvCam, posX: e.fpvCam.posX + d },
    },
    battery: { ...cfg.battery, posX: cfg.battery.posX + d },
  };
}

/**
 * Flying wing: set the nose reach (nose tip → wing LE) by moving the wing and everything behind it
 * (pod length, ESC/servos, battery); the camera stays at the nose tip. A long nose puts the pod well
 * ahead of a swept wing.
 */
export function setWingNoseReach(cfg: PlaneConfig, reach: number): PlaneConfig {
  const d = reach - cfg.wingOffsetX;
  const e = cfg.electronics;
  return {
    ...cfg,
    wingOffsetX: reach,
    fuseLength: cfg.fuseLength + d,
    electronics: {
      ...e,
      tailServos: { ...e.tailServos, posX: e.tailServos.posX + d },
      esc: { ...e.esc, posX: e.esc.posX + d },
      vtx: { ...e.vtx, posX: e.vtx.posX + d },
    },
    battery: { ...cfg.battery, posX: cfg.battery.posX + d },
  };
}
