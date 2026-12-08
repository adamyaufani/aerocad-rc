import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, EyeOff, RotateCcw, Search } from 'lucide-react';
import { computeModel } from '../../core/model';
import type { PartKind } from '../../core/parts/types';
import { usePlaneStore } from '../../store/usePlaneStore';

interface VisItem {
  id: string;
  label: string;
  code?: string;
}

interface VisGroup {
  key: string;
  title: string;
  items: VisItem[];
}

const GROUP_META: { key: string; title: string; kinds?: PartKind[] }[] = [
  { key: 'skins', title: 'Kulit / Covering' },
  { key: 'sides', title: 'Dinding Samping', kinds: ['fuse_side'] },
  { key: 'sheets', title: 'Tutup, Hatch & Sheet', kinds: ['fuse_sheet'] },
  { key: 'frames', title: 'Former, Firewall & Keel', kinds: ['former', 'firewall', 'fuse_keel'] },
  { key: 'mounts', title: 'Tray, Servo, Baterai & Hardpoint', kinds: ['battery_tray', 'wing_servo', 'hardpoint'] },
  {
    key: 'wing',
    title: 'Sayap (Rib, Joiner, D-Box, Spar, Strip)',
    kinds: ['wing_rib', 'wing_joiner', 'wing_skin', 'wing_tip', 'wing_aileron', 'wing_flap'],
  },
  {
    key: 'tail',
    title: 'Ekor & Winglet',
    kinds: ['tail_stab', 'tail_elevator', 'tail_fin', 'tail_rudder', 'winglet'],
  },
];

const FUSE_STICK_KINDS = new Set(['longeron', 'stringer', 'pin', 'steer_pushrod']);
const TAIL_STICK_KINDS = new Set(['elev_joiner']);

/**
 * HUD component visibility outliner ("Komponen"): lets the user hide/show individual parts
 * or whole structural layers (side walls, hatches/sheets, skin, formers, wings) to inspect
 * internal fuselage/pod components.
 */
export const PartVisibilityMenu: React.FC = () => {
  const cfg = usePlaneStore((s) => s.config);
  const displayMode = usePlaneStore((s) => s.displayMode);
  const showBattery = usePlaneStore((s) => s.showBattery);
  const selectedPartId = usePlaneStore((s) => s.selectedPartId);
  const setSelectedPartId = usePlaneStore((s) => s.setSelectedPartId);
  const hiddenPartIds = usePlaneStore((s) => s.hiddenPartIds);
  const togglePartHidden = usePlaneStore((s) => s.togglePartHidden);
  const setPartsHidden = usePlaneStore((s) => s.setPartsHidden);
  const showAllParts = usePlaneStore((s) => s.showAllParts);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    sides: true,
    sheets: true,
  });
  const wrapRef = useRef<HTMLDivElement>(null);

  const hiddenSet = useMemo(() => new Set(hiddenPartIds), [hiddenPartIds]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const groups = useMemo<VisGroup[]>(() => {
    const { parts, sticks } = computeModel(cfg);
    const out: VisGroup[] = [];

    for (const meta of GROUP_META) {
      const items: VisItem[] = [];

      if (meta.key === 'skins') {
        if (displayMode !== 'skeleton') {
          items.push({ id: 'skin:fuse', label: 'Kulit Badan & Canopy' });
          items.push({ id: 'skin:wing', label: 'Kulit Sayap' });
          if (cfg.hasTail) items.push({ id: 'skin:tail', label: 'Kulit Ekor' });
        }
      } else {
        const kindSet = new Set(meta.kinds ?? []);
        for (const p of parts) {
          if (kindSet.has(p.kind)) {
            items.push({
              id: p.id,
              label: p.label,
              code: p.instances.length > 1 ? `×${p.instances.length}` : undefined,
            });
          }
        }
        if (meta.key === 'frames') {
          for (const st of sticks) {
            if (FUSE_STICK_KINDS.has(st.kind)) {
              items.push({ id: `stick:${st.id}`, label: st.label, code: 'STRIP' });
            }
          }
        }
        if (meta.key === 'mounts' && showBattery) {
          items.push({ id: 'battery', label: 'Baterai Pack', code: 'BAT' });
        }
        if (meta.key === 'wing') {
          for (const sp of cfg.spars) {
            if (sp.enabled) {
              items.push({ id: `spar:${sp.id}`, label: sp.name, code: 'SPAR' });
            }
          }
          for (const st of sticks) {
            if (!FUSE_STICK_KINDS.has(st.kind) && !TAIL_STICK_KINDS.has(st.kind)) {
              items.push({ id: `stick:${st.id}`, label: st.label, code: 'STRIP' });
            }
          }
        }
        if (meta.key === 'tail') {
          for (const st of sticks) {
            if (TAIL_STICK_KINDS.has(st.kind)) {
              items.push({ id: `stick:${st.id}`, label: st.label, code: 'STRIP' });
            }
          }
        }
      }

      if (items.length > 0) {
        out.push({ key: meta.key, title: meta.title, items });
      }
    }

    return out;
  }, [cfg, displayMode, showBattery]);

  const trimmedQuery = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!trimmedQuery) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (it) =>
            it.label.toLowerCase().includes(trimmedQuery) ||
            it.id.toLowerCase().includes(trimmedQuery) ||
            (it.code && it.code.toLowerCase().includes(trimmedQuery)),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [groups, trimmedQuery]);

  const activeHiddenCount = useMemo(() => {
    const validIds = new Set(groups.flatMap((g) => g.items.map((it) => it.id)));
    let n = 0;
    for (const id of hiddenPartIds) if (validIds.has(id)) n++;
    return n;
  }, [groups, hiddenPartIds]);

  const toggleGroupExpand = (key: string) => {
    setExpanded((cur) => ({ ...cur, [key]: !cur[key] }));
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
      <button
        type="button"
        className={`hud-cam-btn ${open || activeHiddenCount > 0 ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="Sembunyikan / tampilkan komponen 3D untuk melihat bagian dalam (H = sembunyikan terpilih, Shift+H = tampilkan semua)"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
      >
        {activeHiddenCount > 0 ? <EyeOff size={12} /> : <Eye size={12} />}
        <span>PART{activeHiddenCount > 0 ? ` (${activeHiddenCount})` : ''}</span>
      </button>

      {activeHiddenCount > 0 && (
        <button
          type="button"
          className="hud-cam-btn"
          onClick={showAllParts}
          title="Tampilkan kembali semua komponen tersembunyi (Shift+H)"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--accent)' }}
        >
          <RotateCcw size={11} />
          <span>SEMUA</span>
        </button>
      )}

      {open && (
        <div className="part-vis-menu" onClick={(e) => e.stopPropagation()}>
          <div className="part-vis-head">
            <span style={{ fontWeight: 600, fontSize: 12 }}>Komponen 3D</span>
            {activeHiddenCount > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={showAllParts}
                style={{ padding: '2px 7px', fontSize: 11 }}
              >
                <RotateCcw size={11} />
                Tampilkan Semua ({activeHiddenCount})
              </button>
            )}
          </div>

          <div className="part-vis-search">
            <Search size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari part (side, hatch, former...)"
            />
          </div>

          <div className="part-vis-list">
            {filteredGroups.length === 0 && (
              <div style={{ padding: '12px 8px', fontSize: 11.5, color: 'var(--text-muted)', textAlign: 'center' }}>
                Tidak ada komponen yang cocok.
              </div>
            )}

            {filteredGroups.map((g) => {
              const ids = g.items.map((it) => it.id);
              const hiddenInGroup = ids.filter((id) => hiddenSet.has(id)).length;
              const allHidden = hiddenInGroup === ids.length;
              const visibleCount = ids.length - hiddenInGroup;
              const isExpanded = Boolean(trimmedQuery) || Boolean(expanded[g.key]);

              return (
                <div key={g.key} className="part-vis-group">
                  <div className="part-vis-group-row">
                    <button
                      type="button"
                      className="part-vis-expand"
                      onClick={() => toggleGroupExpand(g.key)}
                    >
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span className={allHidden ? 'part-vis-dim' : ''}>{g.title}</span>
                      <span className="mono part-vis-count">
                        {visibleCount}/{ids.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`part-vis-eye ${allHidden ? 'is-hidden' : ''}`}
                      onClick={() => setPartsHidden(ids, !allHidden)}
                      title={allHidden ? `Tampilkan semua ${g.title}` : `Sembunyikan semua ${g.title}`}
                    >
                      {allHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="part-vis-items">
                      {g.items.map((it) => {
                        const isHidden = hiddenSet.has(it.id);
                        const isSelected = selectedPartId === it.id;
                        const canSelect = !it.id.startsWith('skin:');
                        return (
                          <div
                            key={it.id}
                            className={`part-vis-item ${isSelected ? 'selected' : ''} ${isHidden ? 'is-hidden' : ''}`}
                          >
                            <button
                              type="button"
                              className="part-vis-item-label"
                              onClick={() => {
                                if (!canSelect) {
                                  togglePartHidden(it.id);
                                } else {
                                  if (isHidden) togglePartHidden(it.id);
                                  setSelectedPartId(isSelected ? null : it.id);
                                }
                              }}
                              title={canSelect ? 'Klik untuk pilih/sorot di 3D' : 'Klik untuk sembunyikan/tampilkan'}
                            >
                              <span className="part-vis-name">{it.label}</span>
                              {it.code && <span className="mono part-vis-code">{it.code}</span>}
                            </button>
                            <button
                              type="button"
                              className={`part-vis-eye ${isHidden ? 'is-hidden' : ''}`}
                              onClick={() => togglePartHidden(it.id)}
                              title={isHidden ? 'Tampilkan' : 'Sembunyikan'}
                            >
                              {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="part-vis-foot">
            Tip: klik part di 3D lalu tekan <strong className="mono">H</strong> untuk sembunyikan,{' '}
            <strong className="mono">Shift+H</strong> tampilkan semua.
          </div>
        </div>
      )}
    </div>
  );
};
