import type { BuildStyle, PlaneConfig } from './types';

export const BUILD_STYLE_INFO: Record<BuildStyle, { title: string; desc: string }> = {
  builtup: {
    title: 'Built-up Balsa/Ply (Kit Laser)',
    desc: 'Rib balsa + LE/TE stock, longeron, ply untuk firewall/joiner, dibungkus film.',
  },
  hybrid: {
    title: 'Hybrid Ply + Foam',
    desc: 'Titik keras ply/balsa, kulit lembaran polyfoam/depron.',
  },
};

export function getBuildStyle(cfg: PlaneConfig): BuildStyle {
  return cfg.buildStyle ?? 'hybrid';
}

/**
 * Apply a construction style's default materials to a config (structure and covering only;
 * geometry, electronics and spars are left as they are).
 */
export function applyBuildStyle(cfg: PlaneConfig, style: BuildStyle): PlaneConfig {
  if (style === 'builtup') {
    return {
      ...cfg,
      buildStyle: 'builtup',
      ribThickness: 3,
      materials: {
        ...cfg.materials,
        wingSkin: 'film_covering',
        wingRibs: 'balsa_3mm',
        fuselage: 'balsa_3mm',
        fuseSkin: 'film_covering',
        firewall: 'plywood_3mm',
        batteryTray: 'plywood_3mm',
        wingJoiner: 'plywood_3mm',
        tail: 'balsa_3mm',
      },
    };
  }
  // hybrid: foam skin over the same hard points
  const { fuseSkin: _drop, ...rest } = cfg.materials;
  void _drop;
  const foamy = (id: string) => id === 'film_covering' || id === 'balsa_3mm';
  const wingRibs = foamy(cfg.materials.wingRibs) ? 'polyfoam_5mm' : cfg.materials.wingRibs;
  return {
    ...cfg,
    buildStyle: 'hybrid',
    ribThickness: wingRibs === 'polyfoam_5mm' ? 5 : cfg.ribThickness,
    materials: {
      ...rest,
      wingSkin: foamy(cfg.materials.wingSkin) ? 'polyfoam_5mm' : cfg.materials.wingSkin,
      wingRibs,
      fuselage: foamy(cfg.materials.fuselage) ? 'polyfoam_5mm' : cfg.materials.fuselage,
      tail: foamy(cfg.materials.tail) ? 'polyfoam_5mm' : cfg.materials.tail,
    },
  };
}
