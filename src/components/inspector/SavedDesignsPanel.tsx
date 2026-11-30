import React, { useState } from 'react';
import { Check, Copy, FolderOpen, Pencil, Save, Trash2, X } from 'lucide-react';
import { selectIsDirty, usePlaneStore } from '../../store/usePlaneStore';
import { PLANE_PRESETS } from '../../store/presets';

const fmtDate = (t: number) =>
  new Date(t).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "Desain Saya": named user presets — Save, Save As, open, rename, delete (stored in this browser). */
export const SavedDesignsPanel: React.FC = () => {
  const config = usePlaneStore((s) => s.config);
  const savedDesigns = usePlaneStore((s) => s.savedDesigns);
  const activeDesignId = usePlaneStore((s) => s.activeDesignId);
  const isDirty = usePlaneStore(selectIsDirty);
  const saveDesign = usePlaneStore((s) => s.saveDesign);
  const saveDesignAs = usePlaneStore((s) => s.saveDesignAs);
  const loadDesign = usePlaneStore((s) => s.loadDesign);
  const deleteDesign = usePlaneStore((s) => s.deleteDesign);
  const renameDesign = usePlaneStore((s) => s.renameDesign);

  const [saveAsName, setSaveAsName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const active = savedDesigns.find((d) => d.id === activeDesignId) ?? null;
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

  const handleOpen = (id: string) => {
    if (id === activeDesignId && !isDirty) return;
    if (isDirty && activeDesignId && !window.confirm('Perubahan yang belum disimpan akan hilang. Lanjut buka desain lain?')) return;
    loadDesign(id);
  };

  const handleDelete = (id: string, name: string) => {
    if (!window.confirm(`Hapus desain "${name}"? Tindakan ini tidak bisa dibatalkan.`)) return;
    deleteDesign(id);
    flash(`"${name}" dihapus`);
  };

  return (
    <div className="panel-section">
      <div className="section-header">
        <span className="section-title">Desain Saya</span>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
          {savedDesigns.length} tersimpan
        </span>
      </div>

      <div className="design-status">
        <span className={`design-dot ${isDirty ? 'dirty' : 'clean'}`} />
        <span className="design-status-text">
          {active ? (
            <>
              <strong>{active.name}</strong>
              {isDirty ? ' • ada perubahan belum disimpan' : ' • tersimpan'}
            </>
          ) : (
            <>Belum disimpan • dari preset {PLANE_PRESETS[config.planeType]?.title ?? config.planeType}</>
          )}
        </span>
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

      {msg && <div className="design-flash">{msg}</div>}

      {savedDesigns.length > 0 ? (
        <ul className="design-list">
          {savedDesigns.map((d) => (
            <li key={d.id} className={`design-item ${d.id === activeDesignId ? 'active' : ''}`}>
              {renaming?.id === d.id ? (
                <div className="design-name-row" style={{ flex: 1, margin: 0 }}>
                  <input
                    className="design-name-input"
                    autoFocus
                    value={renaming.name}
                    maxLength={60}
                    onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        renameDesign(d.id, renaming.name);
                        setRenaming(null);
                      }
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                  <button
                    className="btn btn-sm btn-icon-only"
                    title="Simpan nama"
                    onClick={() => {
                      renameDesign(d.id, renaming.name);
                      setRenaming(null);
                    }}
                  >
                    <Check size={13} />
                  </button>
                </div>
              ) : (
                <>
                  <button className="design-open" onClick={() => handleOpen(d.id)} title="Buka desain ini">
                    <span className="design-item-name">{d.name}</span>
                    <span className="design-item-meta mono">
                      {PLANE_PRESETS[d.planeType]?.title ?? d.planeType} • WS {d.config.wingspan}mm • {fmtDate(d.updatedAt)}
                    </span>
                  </button>
                  <button className="btn btn-sm btn-icon-only" title="Buka" onClick={() => handleOpen(d.id)}>
                    <FolderOpen size={12} />
                  </button>
                  <button className="btn btn-sm btn-icon-only" title="Ganti nama" onClick={() => setRenaming({ id: d.id, name: d.name })}>
                    <Pencil size={12} />
                  </button>
                  <button className="btn btn-sm btn-icon-only" title="Hapus" onClick={() => handleDelete(d.id, d.name)}>
                    <Trash2 size={12} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="design-empty">
          Belum ada desain tersimpan. Atur pesawatmu, lalu klik <strong>Simpan</strong>. Desain disimpan di browser ini;
          pakai Export JSON di toolbar untuk backup atau pindah perangkat.
        </div>
      )}
    </div>
  );
};
