import React, { useMemo, useState } from 'react';
import { FolderOpen, Plus, Trash2, X } from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../store/usePlaneStore';
import { MODEL_STATUS, PLANE_PRESETS, PRESET_LIST } from '../store/presets';
import { STYLE_STATUS, isModelSelectable, isPreviewMode, isStyleSelectable } from '../store/release';
import { BUILD_STYLE_INFO } from '../core/buildStyle';
import type { BuildStyle, PlaneType } from '../core/types';

const fmtDate = (t: number) =>
  new Date(t).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const STYLE_SUFFIX: Record<BuildStyle, string> = { builtup: 'Balsa', hybrid: 'Foam' };

// Preview pictures for the base-model cards (src/assets/presets/<file>.svg)
const PRESET_IMAGES = import.meta.glob<string>('../assets/presets/*.svg', { eager: true, query: '?url', import: 'default' });
const IMAGE_FILE: Partial<Record<PlaneType, string>> = {
  trainer: 'trainer',
  trainer_v2: 'trainer',
  cessna172: 'cessna172',
  cessna172_v2: 'cessna172',
  cessna172_foam: 'cessna172',
  aerobatic: 'sport',
  glider: 'glider',
  plank: 'plank',
  flying_wing: 'flying_wing',
  delta: 'delta',
  jet_edf: 'edf',
  twin_motor: 'twin_wing',
  twin_boom: 'twin_boom',
};
const presetImage = (t: PlaneType): string | undefined => {
  const f = IMAGE_FILE[t];
  return f ? PRESET_IMAGES[`../assets/presets/${f}.svg`] : undefined;
};

/** Ask before replacing a design that has unsaved changes. */
function confirmLeave(): boolean {
  const st = usePlaneStore.getState();
  if (!selectIsDirty(st)) return true;
  return window.confirm(
    st.activeDesignId
      ? 'Desain yang sedang dibuka punya perubahan yang belum disimpan dan akan hilang. Lanjut?'
      : 'Desain yang sedang dibuka belum disimpan dan akan hilang. Lanjut?'
  );
}

/**
 * "Mulai Desain": pick a base model, then the material, name it and start editing (saved right away);
 * or open a saved design. The editor itself only shows the design being edited.
 */
export const StartScreen: React.FC = () => {
  const savedDesigns = usePlaneStore((s) => s.savedDesigns);
  const activeDesignId = usePlaneStore((s) => s.activeDesignId);
  const newDesign = usePlaneStore((s) => s.newDesign);
  const loadDesign = usePlaneStore((s) => s.loadDesign);
  const deleteDesign = usePlaneStore((s) => s.deleteDesign);
  const setStartOpen = usePlaneStore((s) => s.setStartOpen);

  const preview = useMemo(() => isPreviewMode(), []);
  const [type, setType] = useState<PlaneType | null>(null);
  const [style, setStyle] = useState<BuildStyle | null>(null);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);

  // Suggested name: the base model's name + material, numbered if taken
  const suggested = useMemo(() => {
    if (!type || !style) return '';
    const base = `${PLANE_PRESETS[type].config.name} ${STYLE_SUFFIX[style]}`;
    const taken = new Set(savedDesigns.map((d) => d.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let k = 2;
    while (taken.has(`${base} ${k}`.toLowerCase())) k++;
    return `${base} ${k}`;
  }, [type, style, savedDesigns]);
  const finalName = (nameTouched ? name : suggested).trim();

  const start = () => {
    if (!type || !style || !finalName || !confirmLeave()) return;
    newDesign(type, style, finalName);
  };

  const open = (id: string) => {
    if (id !== activeDesignId && !confirmLeave()) return;
    if (id === activeDesignId) setStartOpen(false);
    else loadDesign(id);
  };

  return (
    <div className="start-overlay" role="dialog" aria-label="Mulai desain">
      <div className="start-panel">
        <div className="start-head">
          <div>
            <h2>
              Mulai Desain
              {preview && (
                <span className="preset-card-soon" title="Mode preview: model & bahan berlabel Segera bisa dipilih (matikan dengan ?preview=0)">
                  Mode preview
                </span>
              )}
            </h2>
            <p>Pilih base model dan bahan, beri nama, lalu kustom sesukamu. Atau buka desain yang sudah disimpan.</p>
          </div>
          <button className="btn btn-icon-only" onClick={() => setStartOpen(false)} title="Kembali ke desain yang sedang dibuka">
            <X size={15} />
          </button>
        </div>

        <div className="start-body">
          <div className="start-new">
            <div className="start-step">
              <span className="start-step-no">1</span> Pilih base model
            </div>
            <div className="preset-grid start-grid">
              {PRESET_LIST.map((p) => {
                const soon = MODEL_STATUS[p.type] === 'soon';
                return (
                  <button
                    key={p.type}
                    className={`preset-card ${type === p.type ? 'active' : ''}`}
                    disabled={!isModelSelectable(p.type, preview)}
                    title={soon ? `${p.title}: segera hadir` : undefined}
                    onClick={() => {
                      setType(p.type);
                      if (p.type === 'cessna172_foam' && isStyleSelectable('hybrid', preview)) setStyle('hybrid');
                      else if (p.type === 'cessna172_v2' && isStyleSelectable('builtup', preview)) setStyle('builtup');
                    }}
                  >
                    {presetImage(p.type) && <img className="preset-card-img" src={presetImage(p.type)} alt="" loading="lazy" />}
                    <span className="preset-card-title">
                      {p.title}
                      {soon && <span className="preset-card-soon">Segera</span>}
                    </span>
                    <span className="preset-card-desc">{p.subtitle}</span>
                  </button>
                );
              })}
            </div>

            <div className={`start-step ${type ? '' : 'disabled'}`}>
              <span className="start-step-no">2</span> Pilih bahan
            </div>
            <div className="preset-grid">
              {(['builtup', 'hybrid'] as const).map((st) => {
                const soon = STYLE_STATUS[st] === 'soon';
                return (
                  <button
                    key={st}
                    disabled={!type || !isStyleSelectable(st, preview)}
                    className={`preset-card ${style === st ? 'active' : ''}`}
                    title={soon ? `${BUILD_STYLE_INFO[st].title}: segera hadir` : undefined}
                    onClick={() => setStyle(st)}
                  >
                    <span className="preset-card-title">
                      {BUILD_STYLE_INFO[st].title}
                      {soon && <span className="preset-card-soon">Segera</span>}
                    </span>
                    <span className="preset-card-desc">{BUILD_STYLE_INFO[st].desc}</span>
                  </button>
                );
              })}
            </div>

            <div className={`start-step ${type && style ? '' : 'disabled'}`}>
              <span className="start-step-no">3</span> Nama desain
            </div>
            <div className="design-name-row">
              <input
                className="design-name-input"
                disabled={!type || !style}
                value={nameTouched ? name : suggested}
                placeholder="Nama desain"
                maxLength={60}
                onChange={(e) => {
                  setNameTouched(true);
                  setName(e.target.value);
                }}
                onKeyDown={(e) => e.key === 'Enter' && start()}
              />
              <button className="btn btn-primary" disabled={!type || !style || !finalName} onClick={start}>
                <Plus size={13} /> Mulai Desain
              </button>
            </div>
            <div className="start-note">
              Bahan dikunci setelah desain dibuat.
              {(['builtup', 'hybrid'] as const).every((st) => isStyleSelectable(st, preview)) && ' Untuk versi bahan lain, pakai "Duplikat sebagai…" di tab Plane.'}
            </div>
          </div>

          <div className="start-open">
            <div className="start-step">
              <FolderOpen size={13} /> Desain Saya <span className="mono start-count">{savedDesigns.length}</span>
            </div>
            {savedDesigns.length > 0 ? (
              <ul className="design-list">
                {savedDesigns.map((d) => (
                  <li key={d.id} className={`design-item ${d.id === activeDesignId ? 'active' : ''}`}>
                    <button className="design-open" onClick={() => open(d.id)} title="Buka desain ini">
                      <span className="design-item-name">{d.name}</span>
                      <span className="design-item-meta mono">
                        {PLANE_PRESETS[d.planeType]?.title ?? d.planeType} • {STYLE_SUFFIX[d.config.buildStyle ?? 'hybrid']} • WS{' '}
                        {d.config.wingspan}mm • {fmtDate(d.updatedAt)}
                      </span>
                    </button>
                    <button
                      className="btn btn-sm btn-icon-only"
                      title="Hapus"
                      onClick={() => window.confirm(`Hapus desain "${d.name}"? Tindakan ini tidak bisa dibatalkan.`) && deleteDesign(d.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="design-empty">Belum ada desain tersimpan. Desain disimpan di browser ini; pakai Export JSON di toolbar untuk backup.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
