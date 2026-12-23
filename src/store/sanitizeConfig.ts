import type { PlaneConfig } from '../core/types';
import { MATERIALS } from '../core/materials/materials';

/**
 * Checks a design read from a file or localStorage against the factory preset it names. Imported files
 * are untrusted: a wrong type (name: null), a huge count (ribCount: 1e7) or an unknown id must not reach
 * the geometry, or the app crashes or freezes, and the session then stores the bad design for every reload.
 *
 * Rules: a field the preset has must have the preset value's type (else the preset value is kept);
 * numbers are finite and bounded; strings and arrays are capped; keys the preset lacks (optional
 * fields) pass as plain JSON; `__proto__` / `constructor` / `prototype` keys are dropped.
 */

const MAX_ABS = 1e5;
const MAX_STRING = 200;
const MAX_NAME = 80;
const MAX_ARRAY = 400;
const MAX_DEPTH = 12;
const MAX_SPARS = 6;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Counts that drive loops in the geometry, held to a little past the sliders' ranges. */
const COUNT_LIMITS: Partial<Record<keyof PlaneConfig, [number, number]>> = {
  ribCount: [3, 61],
  formerCount: [2, 40],
};

const INVALID = Symbol('invalid');
type Checked = unknown | typeof INVALID;

export const hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isMaterialId = (v: unknown) => typeof v === 'string' && hasOwn(MATERIALS, v);

function clampNumber(v: number): number {
  return Math.max(-MAX_ABS, Math.min(MAX_ABS, v));
}

/** Plain JSON with no template to compare against (optional fields): bounded, no prototype keys. */
function sanitizeJson(v: unknown, depth = 0): Checked {
  if (depth > MAX_DEPTH) return INVALID;
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? clampNumber(v) : INVALID;
  if (typeof v === 'string') return v.slice(0, MAX_STRING);
  if (Array.isArray(v)) return v.slice(0, MAX_ARRAY).map((x) => sanitizeJson(x, depth + 1)).filter((x) => x !== INVALID);
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (BLOCKED_KEYS.has(k)) continue;
      const r = sanitizeJson(x, depth + 1);
      if (r !== INVALID) out[k] = r;
    }
    return out;
  }
  return INVALID;
}

/**
 * `v` checked against the type of `like`. Objects keep `like`'s values for missing or wrong fields when
 * `fill` is set (the config tree); array items are only checked (fill off), so nothing is added to them.
 */
function conform(like: unknown, v: unknown, fill: boolean, depth = 0): Checked {
  if (depth > MAX_DEPTH) return INVALID;
  if (like === undefined || like === null) return sanitizeJson(v, depth);
  if (typeof like === 'number') return typeof v === 'number' && Number.isFinite(v) ? clampNumber(v) : INVALID;
  if (typeof like === 'string') return typeof v === 'string' ? v.slice(0, MAX_STRING) : INVALID;
  if (typeof like === 'boolean') return typeof v === 'boolean' ? v : INVALID;
  if (Array.isArray(like)) {
    if (!Array.isArray(v)) return INVALID;
    const item = like[0];
    return v
      .slice(0, MAX_ARRAY)
      .map((x) => (item === undefined ? sanitizeJson(x, depth + 1) : conform(item, x, false, depth + 1)))
      .filter((x) => x !== INVALID);
  }
  if (isPlainObject(like)) {
    if (!isPlainObject(v)) return INVALID;
    const out: Record<string, unknown> = fill ? { ...like } : {};
    for (const [k, x] of Object.entries(v)) {
      if (BLOCKED_KEYS.has(k)) continue;
      const r = hasOwn(like, k) ? conform(like[k], x, fill, depth + 1) : sanitizeJson(x, depth + 1);
      if (r !== INVALID) out[k] = r;
    }
    return out;
  }
  return INVALID;
}

/** Keep only known material ids; a bad one falls back to `fallback`'s (or is dropped). */
function cleanMaterials(m: Record<string, unknown>, fallback: Record<string, unknown>) {
  for (const k of Object.keys(m)) {
    if (isMaterialId(m[k])) continue;
    if (isMaterialId(fallback[k])) m[k] = fallback[k];
    else delete m[k];
  }
}

/**
 * The checked design, or null when it is not a design at all (no object, no positive wingspan).
 * `base` is a fresh copy of the factory preset named by `parsed.planeType` (already checked as known).
 */
export function sanitizeConfig(parsed: Record<string, unknown>, base: PlaneConfig): PlaneConfig | null {
  const { wingspan } = parsed;
  if (typeof wingspan !== 'number' || !Number.isFinite(wingspan) || wingspan <= 0) return null;

  const out = conform(base, parsed, true) as Record<string, unknown>;
  const baseRec = base as unknown as Record<string, unknown>;

  const name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, MAX_NAME) : '';
  out.name = name || base.name;
  out.planeType = base.planeType;

  for (const [key, [lo, hi]] of Object.entries(COUNT_LIMITS) as [string, [number, number]][]) {
    const v = out[key];
    out[key] = typeof v === 'number' ? Math.max(lo, Math.min(hi, Math.round(v))) : baseRec[key];
  }

  // Designs saved before flaps existed have none: never inherit the preset's
  if (isPlainObject(parsed.flaps)) {
    const flaps = conform(base.flaps ?? null, parsed.flaps, true);
    if (flaps === INVALID) delete out.flaps;
    else out.flaps = flaps;
  } else delete out.flaps;

  cleanMaterials(out.materials as Record<string, unknown>, base.materials as unknown as Record<string, unknown>);

  const spars = (Array.isArray(out.spars) ? out.spars : []) as Record<string, unknown>[];
  out.spars = spars
    .filter((sp) => isPlainObject(sp) && typeof sp.id === 'string' && typeof sp.name === 'string')
    .slice(0, MAX_SPARS)
    .map((sp) => (isMaterialId(sp.material) ? sp : { ...sp, material: 'carbon_tube' }));

  // Keyed maps: the design's own entries only, never merged with the preset's
  const partOverrides = sanitizeJson(parsed.partOverrides);
  if (isPlainObject(partOverrides)) {
    const po: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(partOverrides)) {
      if (!isPlainObject(v)) continue;
      const o = { ...v };
      if (o.material !== undefined && !isMaterialId(o.material)) delete o.material;
      if (o.thicknessMm !== undefined && typeof o.thicknessMm !== 'number') delete o.thicknessMm;
      po[k] = o;
    }
    out.partOverrides = po;
  } else delete out.partOverrides;

  const layout2dOverrides = sanitizeJson(parsed.layout2dOverrides);
  if (isPlainObject(layout2dOverrides)) out.layout2dOverrides = layout2dOverrides;
  else delete out.layout2dOverrides;
  if (out.sketches !== undefined && !Array.isArray(out.sketches)) delete out.sketches;

  return out as unknown as PlaneConfig;
}
