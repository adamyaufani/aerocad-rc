import React, { useState } from 'react';
import { Check, Copy, FolderOpen, Layers, RotateCcw, Save, X } from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import { PLANE_PRESETS } from '../../store/presets';
import { BUILD_STYLE_INFO, getBuildStyle } from '../../core/buildStyle';
import { isStyleSelectable } from '../../store/release';
import type { BuildStyle } from '../../core/types';

const STYLE_SHORT: Record<BuildStyle, string> = { builtup: 'Balsa/Ply', hybrid: 'Polyfoam' };
const STYLE_SUFFIX: Record<BuildStyle, string> = { builtup: 'Balsa', hybrid: 'Foam' };

/**
 * The design being edited: its base model and (locked) material, Save / Save As, a copy in the other
 * material, and reset to the base model. New designs and the saved list live on the "Mulai Desain" screen.
 */
export const SavedDesignsPanel: React.FC = () => {
  const config = usePlaneStore((s) => s.config);
  const savedDesigns = usePlaneStore((s) => s.savedDesigns);
  const activeDesignId = usePlaneStore((s) => s.activeDesignId);
  const isDirty = usePlaneStore(selectIsDirty);
  const saveDesign = usePlaneStore((s) => s.saveDesign);
  const saveDesignAs = usePlaneStore((s) => s.saveDesignAs);
  const duplicateAsStyle = usePlaneStore((s) => s.duplicateAsStyle);
  const resetToBase = usePlaneStore((s) => s.resetToBase);
  const setStartOpen = usePlaneStore((s) => s.setStartOpen);

  const [saveAsName, setSaveAsName] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const active = savedDesigns.find((d) => d.id === activeDesignId) ?? null;
  const style = getBuildStyle(config);
  const other: BuildStyle = style === 'builtup' ? 'hybrid' : 'builtup';
  const baseTitle = PLANE_PRESETS[config.planeType]?.title ?? config.planeType;
  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(null), 2200);
  };

  const openSaveAs = () => setSaveAsName(active ? `${config.name} (salinan)` : config.name);

  const handleSave = () => {
    if (saveDesign()) flash(`Tersimpan: "${usePlaneStore.getState().config.name}"`);
    else openSaveAs();
  };

  const commitSaveAs = () => {
    const name = (saveAsName ?? '').trim();
    if (!name) return;
    const existing = savedDesigns.find((d) => d.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!window.confirm(`Desain "${existing.name}" sudah ada. Timpa dengan setelan sekarang?`)) return;
      usePlaneStore.setState({ activeDesignId: existing.id });
      usePlaneStore.getState().updateConfig({ name: existing.name });
      usePlaneStore.getState().saveDesign();
    } else {
      saveDesignAs(name);
    }
    setSaveAsName(null);
    flash(`Tersimpan sebagai "${name}"`);
  };

  const handleDuplicate = () => {
    if (isDirty && active && !window.confirm('Perubahan yang belum disimpan tidak ikut tersimpan di desain ini, tapi ikut ke salinannya. Lanjut?'))
      return;
    const stem = config.name.replace(/\s+(Balsa|Foam)(\s+\d+)?$/i, '');
    const name = `${stem} ${STYLE_SUFFIX[other]}`;
    const d = duplicateAsStyle(other, name);
    flash(`Salinan ${STYLE_SHORT[other]} dibuat: "${d.name}"`);
  };

  const handleReset = () => {
    if (!window.confirm(`Kembalikan semua ukuran dan setelan ke base "${baseTitle}"? Versi yang tersimpan baru ikut berubah setelah kamu klik Simpan.`))
      return;
    resetToBase();
    flash(`Dikembalikan ke base "${baseTitle}"`);
  };

  return (
    <div className="panel-section">
      <div className="section-header">
        <span className="section-title">Desain Ini</span>
        <button className="btn btn-sm" onClick={() => setStartOpen(true)} title="Buat desain baru atau buka desain tersimpan">
          <FolderOpen size={12} /> Desain lain…
        </button>
      </div>

      <div className="design-status">
        <span className={`design-dot ${isDirty ? 'dirty' : 'clean'}`} />
        <span className="design-status-text">
          <strong>{active?.name ?? config.name}</strong>
          {active ? (isDirty ? ' • ada perubahan belum disimpan' : ' • tersimpan') : ' • belum disimpan'}
        </span>
      </div>

      <div className="design-facts">
        <div>
          <span>Base model</span>
          <strong>{baseTitle}</strong>
        </div>
        <div title={BUILD_STYLE_INFO[style].desc}>
          <span>Bahan</span>
          <strong>{BUILD_STYLE_INFO[style].title}</strong>
        </div>
      </div>

      <div className="design-actions">
        <button className="btn btn-sm btn-primary" onClick={handleSave} disabled={!!active && !isDirty} title="Simpan (Ctrl/⌘+S)">
          <Save size={12} /> Simpan
        </button>
        <button className="btn btn-sm" onClick={openSaveAs} title="Simpan sebagai desain baru dengan nama lain">
          <Copy size={12} /> Simpan Sebagai…
        </button>
      </div>

      {saveAsName !== null && (
        <div className="design-name-row">
          <input
            className="design-name-input"
            autoFocus
            value={saveAsName}
            placeholder="Nama desain"
            maxLength={60}
            onChange={(e) => setSaveAsName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSaveAs();
              if (e.key === 'Escape') setSaveAsName(null);
            }}
          />
          <button className="btn btn-sm btn-icon-only" onClick={commitSaveAs} title="Simpan" disabled={!saveAsName.trim()}>
            <Check size={13} />
          </button>
          <button className="btn btn-sm btn-icon-only" onClick={() => setSaveAsName(null)} title="Batal">
            <X size={13} />
          </button>
        </div>
      )}

      <div className="design-actions">
        {isStyleSelectable(other) && (
          <button className="btn btn-sm" onClick={handleDuplicate} title={`Simpan salinan desain ini dalam bahan ${STYLE_SHORT[other]} sebagai desain baru`}>
            <Layers size={12} /> Duplikat sebagai {STYLE_SHORT[other]}
          </button>
        )}
        <button className="btn btn-sm" onClick={handleReset} title={`Kembalikan ke ukuran & setelan awal base "${baseTitle}"`}>
          <RotateCcw size={12} /> Kembalikan ke base
        </button>
      </div>

      {msg && <div className="design-flash">{msg}</div>}
    </div>
  );
};
