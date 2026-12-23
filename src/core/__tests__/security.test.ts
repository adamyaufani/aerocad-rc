import { describe, expect, it } from 'vitest';
import { normalizeConfig } from '../../store/usePlaneStore';
import { PLANE_PRESETS } from '../../store/presets';
import { applyBuildStyle } from '../buildStyle';
import { balanceBattery } from '../balance';
import { computeWeightAndBalance } from '../aero/weightAndBalance';
import { generateTopViewPlanSVG } from '../exporters/planSvgExporter';
import { generateTemplateSVG } from '../exporters/svgExporter';
import { escapeXml } from '../exporters/escapeXml';
import { formatPresetTsSnippet } from '../studio/releaseExport';
import type { PlaneConfig } from '../types';

// Imported design files are untrusted: their text must not become markup or code, their values must
// not crash or freeze the app.
const XSS_NAME = '</text><img src=x onerror=&#97;&#108;&#101;&#114;&#116;(1)>';
const roundTrip = (c: PlaneConfig): unknown => JSON.parse(JSON.stringify(c));
const builtup = (type: string) => balanceBattery(applyBuildStyle(structuredClone(PLANE_PRESETS[type as PlaneConfig['planeType']].config), 'builtup'));

describe('design text is escaped in SVG markup', () => {
  it('escapeXml covers the five XML specials', () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
  });

  it('top-view plan: a name cannot open tags', () => {
    const cfg = { ...builtup('cessna172_v2'), name: XSS_NAME };
    const { svg } = generateTopViewPlanSVG(cfg, computeWeightAndBalance(cfg));
    expect(svg).not.toMatch(/<img/i);
    expect(svg).toContain('&lt;/TEXT&gt;&lt;IMG');
  });

  it('1:1 template: names with & or < stay valid XML text', () => {
    const cfg = { ...builtup('cessna172_v2'), name: `Piper & Cub <${XSS_NAME}>` };
    cfg.spars = cfg.spars.map((s, i) => (i === 0 ? { ...s, name: '<b>spar</b>' } : s));
    const { svg } = generateTemplateSVG(cfg);
    expect(svg).toContain('Piper &amp; Cub &lt;');
    expect(svg).not.toMatch(/<img|<b>/i);
    expect(svg).not.toMatch(/&(?!(amp|lt|gt|quot|apos);)/);
  });
});

describe('preset snippet', () => {
  it('quotes planeType as a string literal', () => {
    const cfg = { ...builtup('cessna172_v2'), planeType: "x', evil: alert(1), y: '" } as unknown as PlaneConfig;
    const snippet = formatPresetTsSnippet(cfg);
    expect(snippet).toContain(`type: ${JSON.stringify(cfg.planeType)},`);
    expect(snippet).not.toContain("type: 'x'");
  });
});

describe('normalizeConfig checks untrusted designs', () => {
  it('every preset in both styles survives a file round trip unchanged', () => {
    for (const type of Object.keys(PLANE_PRESETS))
      for (const style of ['builtup', 'hybrid'] as const) {
        const cfg = balanceBattery(applyBuildStyle(structuredClone(PLANE_PRESETS[type as PlaneConfig['planeType']].config), style));
        expect(normalizeConfig(roundTrip(cfg)), `${type}/${style}`).toEqual(roundTrip(cfg));
      }
  });

  it('rejects what is not a known design', () => {
    const cfg = roundTrip(builtup('cessna172_v2')) as Record<string, unknown>;
    expect(normalizeConfig(null)).toBeNull();
    expect(normalizeConfig([cfg])).toBeNull();
    expect(normalizeConfig({ ...cfg, planeType: '__proto__' })).toBeNull();
    expect(normalizeConfig({ ...cfg, planeType: 'constructor' })).toBeNull();
    expect(normalizeConfig({ ...cfg, wingspan: '1200' })).toBeNull();
    expect(normalizeConfig({ ...cfg, wingspan: -5 })).toBeNull();
  });

  it('repairs wrong types, huge counts and unknown ids instead of crashing', () => {
    const base = roundTrip(builtup('cessna172_v2')) as Record<string, unknown>;
    const bad = JSON.parse(
      JSON.stringify({
        ...base,
        name: null,
        ribCount: 1e7,
        formerCount: -3,
        fuseLength: 1e300,
        dihedralDeg: 'steep',
        controlSurface: 'none',
        materials: { ...(base.materials as object), wingRibs: 'constructor' },
        spars: [{ id: 'a', name: 'A', enabled: true, posPercent: 25, shape: 'round', sizeMm: 6, heightMm: 6, material: '__proto__' }, 7, { name: 'no id' }],
        partOverrides: { rib_0: { material: 'toString', thicknessMm: '3' } },
        sketches: 'x',
      }).replace(/^\{/, '{"__proto__":{"polluted":true},')
    ) as Record<string, unknown>;
    expect(Object.keys(bad)).toContain('__proto__');
    const cfg = normalizeConfig(bad)!;
    expect(cfg).not.toBeNull();
    expect(typeof cfg.name).toBe('string');
    expect(cfg.name.length).toBeGreaterThan(0);
    expect(cfg.ribCount).toBeLessThanOrEqual(61);
    expect(cfg.formerCount).toBeGreaterThanOrEqual(2);
    expect(cfg.fuseLength).toBeLessThanOrEqual(1e5);
    expect(cfg.dihedralDeg).toBe(base.dihedralDeg);
    expect(cfg.controlSurface).toEqual(base.controlSurface);
    // A bad id falls back to the factory preset's material
    expect(cfg.materials.wingRibs).toBe(PLANE_PRESETS.cessna172_v2.config.materials.wingRibs);
    expect(cfg.spars).toHaveLength(1);
    expect(cfg.spars[0].material).toBe('carbon_tube');
    expect(cfg.partOverrides).toEqual({ rib_0: {} });
    expect(cfg.sketches).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(cfg)).toBe(Object.prototype);
  });

  it('a long name is capped and trimmed', () => {
    const cfg = normalizeConfig({ ...(roundTrip(builtup('cessna172_v2')) as object), name: `  ${'A'.repeat(500)}  ` })!;
    expect(cfg.name).toBe('A'.repeat(80));
  });
});
