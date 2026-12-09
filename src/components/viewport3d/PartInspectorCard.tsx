import React, { useMemo } from 'react';
import { EyeOff, RotateCcw, X } from 'lucide-react';
import { usePlaneStore } from '../../store/usePlaneStore';
import { computeModel } from '../../core/model';
import { SHEET_MATERIALS, SPAR_MATERIALS, getMaterial } from '../../core/materials/materials';
import { getSparCut, partAreaCentroid, stickPieceLength } from '../../core/parts/structuralParts';
import type { MaterialId } from '../../core/types';
import type { WeightBalanceResult } from '../../core/aero/weightAndBalance';
import { overrideKey } from '../../core/parts/structuralParts';

const KIND_LABELS: Record<string, string> = {
  wing_rib: 'Wing Rib',
  former: 'Fuselage Former',
  firewall: 'Firewall',
  fuse_side: 'Fuselage Side',
  fuse_sheet: 'Tail Sheet',
  battery_tray: 'Battery Tray',
  wing_joiner: 'Wing Joiner',
  wing_skin: 'Wing D-Box / Skin',
  wing_aileron: 'Aileron / Elevon',
  wing_flap: 'Flap',
  tail_stab: 'H-Stab',
  tail_elevator: 'Elevator',
  tail_fin: 'Vertical Fin',
  tail_rudder: 'Rudder',
  hardpoint: 'Hardpoint',
};

/**
 * Floating Quick Inspector card shown in the 3D viewport when the user clicks a part
 * (Rib, Former, Firewall, Tray, Joiner, Tail, Spar, or Battery).
 */
export const PartInspectorCard: React.FC<{ wb: WeightBalanceResult }> = ({ wb }) => {
  const {
    config: cfg,
    selectedPartId,
    setSelectedPartId,
    togglePartHidden,
    setPartOverride,
    clearPartOverride,
    updateConfig,
    updateSpar,
    updateBattery,
  } = usePlaneStore();

  const structuralPart = useMemo(() => {
    if (
      !selectedPartId ||
      selectedPartId.startsWith('spar:') ||
      selectedPartId.startsWith('stick:') ||
      selectedPartId === 'battery'
    ) {
      return null;
    }
    return computeModel(cfg).parts.find((p) => p.id === selectedPartId) ?? null;
  }, [cfg, selectedPartId]);

  if (!selectedPartId) return null;

  // ---- Case 0: Clicked a Strip Stock (LE/TE Strip or Fuselage Longeron) ----
  if (selectedPartId.startsWith('stick:')) {
    const stickId = selectedPartId.slice(6);
    const stick = computeModel(cfg).sticks.find((s) => s.id === stickId);
    if (!stick) return null;
    const matSpec = getMaterial(stick.material);
    const lengths = stick.pieces.map((p) => Math.round(stickPieceLength(p)));
    const totalLenMm = lengths.reduce((sum, l) => sum + l, 0);
    const massG = (stick.sectionArea * totalLenMm * matSpec.densityKgM3) / 1e6;
    const minL = Math.min(...lengths);
    const maxL = Math.max(...lengths);
    const lenLabel = minL === maxL ? `${minL} mm` : `${minL}–${maxL} mm`;
    const isWingEdge = stick.kind === 'le' || stick.kind === 'te';

    return (
      <div className="part-inspector-card" onClick={(e) => e.stopPropagation()}>
        <div className="part-inspector-head">
          <div>
            <div className="part-inspector-title">
              {stick.label}
              <span className="pi-badge">Strip Stock</span>
            </div>
            <div className="part-inspector-sub">
              {matSpec.shortName} • {stick.sectionLabel} mm • {lengths.length}× @ {lenLabel} • ~{massG.toFixed(1)} g
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn btn-sm btn-icon-only"
              onClick={() => togglePartHidden(selectedPartId)}
              title="Sembunyikan komponen ini (H)"
            >
              <EyeOff size={13} />
            </button>
            <button className="btn btn-sm btn-icon-only" onClick={() => setSelectedPartId(null)} title="Tutup">
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="part-inspector-body">
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            Batangan lurus (beli jadi) — otomatis tercatat di tabel <strong>Cut List / BOM</strong> pada lembar 2D &amp; PDF A4 (total {(totalLenMm / 1000).toFixed(2)} m).
          </div>
          {isWingEdge && (
            <button
              className="btn btn-sm"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => {
                updateConfig({ wingEdgeStock: false });
                setSelectedPartId(null);
              }}
            >
              Matikan LE &amp; TE Strip (Tanpa Amplas LE)
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---- Case 1: Clicked a Spar ----
  if (selectedPartId.startsWith('spar:')) {
    const sparId = selectedPartId.slice(5);
    const sp = cfg.spars.find((s) => s.id === sparId);
    if (!sp) return null;
    const cut = getSparCut(cfg, sp);
    const lenMm = Math.round(cut.lengthMm);
    return (
      <div className="part-inspector-card" onClick={(e) => e.stopPropagation()}>
        <div className="part-inspector-head">
          <div>
            <div className="part-inspector-title">{sp.name}</div>
            <div className="part-inspector-sub">
              Wing Spar • {sp.shape === 'round' ? `Ø${sp.sizeMm}mm` : `${sp.sizeMm}×${sp.heightMm}mm`} • {cut.qty > 1 ? `2× ${lenMm}` : lenMm} mm
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn btn-sm btn-icon-only"
              onClick={() => togglePartHidden(selectedPartId)}
              title="Sembunyikan spar ini (H)"
            >
              <EyeOff size={13} />
            </button>
            <button className="btn btn-sm btn-icon-only" onClick={() => setSelectedPartId(null)} title="Tutup">
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="part-inspector-body">
          <label className="pi-field">
            <span>Material Spar</span>
            <select
              className="cad-select"
              value={sp.material}
              onChange={(e) => updateSpar(sp.id, { material: e.target.value as MaterialId })}
            >
              {SPAR_MATERIALS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="pi-field">
            <div className="pi-row">
              <span>Posisi Chord</span>
              <span className="mono">{sp.posPercent}%</span>
            </div>
            <input
              type="range"
              min={12}
              max={78}
              step={1}
              value={sp.posPercent}
              onChange={(e) => updateSpar(sp.id, { posPercent: parseInt(e.target.value, 10) })}
            />
          </label>

          <label className="pi-field">
            <div className="pi-row">
              <span>Ukuran (Dia / Lebar)</span>
              <span className="mono">{sp.sizeMm} mm</span>
            </div>
            <input
              type="range"
              min={3}
              max={14}
              step={1}
              value={sp.sizeMm}
              onChange={(e) => updateSpar(sp.id, { sizeMm: parseInt(e.target.value, 10) })}
            />
          </label>

          <div className="pi-field">
            <div className="pi-row">
              <span>{cut.perHalf ? 'Panjang (per belahan)' : 'Panjang Spar'}</span>
              <span className="mono">{cut.perHalf ? `2 × ${lenMm} mm` : `${lenMm} mm`}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---- Case 2: Clicked the Battery Pack ----
  if (selectedPartId === 'battery') {
    const bat = wb.batteryMetrics;
    return (
      <div className="part-inspector-card" onClick={(e) => e.stopPropagation()}>
        <div className="part-inspector-head">
          <div>
            <div className="part-inspector-title">Battery Pack ({cfg.battery.cellsS}S {cfg.battery.mah}mAh)</div>
            <div className="part-inspector-sub">
              {Math.round(bat.lengthMm)}×{Math.round(bat.widthMm)}×{Math.round(bat.heightMm)} mm • {Math.round(bat.weightG)} g
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn btn-sm btn-icon-only"
              onClick={() => togglePartHidden('battery')}
              title="Sembunyikan baterai (H)"
            >
              <EyeOff size={13} />
            </button>
            <button className="btn btn-sm btn-icon-only" onClick={() => setSelectedPartId(null)} title="Tutup">
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="part-inspector-body">
          <label className="pi-field">
            <div className="pi-row">
              <span>Posisi X (Trim CG)</span>
              <span className="mono">{Math.round(cfg.battery.posX)} mm</span>
            </div>
            <input
              type="range"
              min={30}
              max={Math.max(120, Math.round(cfg.fuseLength * 0.72))}
              step={5}
              value={cfg.battery.posX}
              onChange={(e) => updateBattery({ posX: parseInt(e.target.value, 10) })}
            />
          </label>
          <div className="mono" style={{ fontSize: 11, color: wb.cgStatus === 'SAFE' ? '#10b981' : '#f59e0b' }}>
            CG: {wb.actualCgPercentMac.toFixed(1)}% MAC ({wb.cgStatus.replace('_', ' ')})
          </div>
        </div>
      </div>
    );
  }

  // ---- Case 3: Clicked any StructuralPart (Rib, Former, Firewall, Tray, Joiner, Tail...) ----
  if (!structuralPart) return null;

  const override = cfg.partOverrides?.[overrideKey(structuralPart.id)];
  const matSpec = getMaterial(structuralPart.material);
  const { area } = partAreaCentroid(structuralPart);
  const qty = structuralPart.instances.length;
  const partMassG = (area * structuralPart.thicknessMm * qty * matSpec.densityKgM3) / 1e6;
  const pts = structuralPart.cutOutline ?? structuralPart.outline;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of pts) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const spanU = Number.isFinite(minU) ? maxU - minU : 0;
  const spanV = Number.isFinite(minV) ? maxV - minV : 0;
  const lenMm = Math.max(spanU, spanV);
  const widMm = Math.min(spanU, spanV);

  return (
    <div className="part-inspector-card" onClick={(e) => e.stopPropagation()}>
      <div className="part-inspector-head">
        <div>
          <div className="part-inspector-title">
            {structuralPart.label}
            {override && <span className="pi-badge">Custom</span>}
          </div>
          <div className="part-inspector-sub">
            {KIND_LABELS[structuralPart.kind] ?? structuralPart.kind} • {qty}× • {lenMm.toFixed(1)}×{widMm.toFixed(1)}×{structuralPart.thicknessMm.toFixed(1)} mm • ~{partMassG.toFixed(1)} g
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="btn btn-sm btn-icon-only"
            onClick={() => togglePartHidden(structuralPart.id)}
            title="Sembunyikan komponen ini (H)"
          >
            <EyeOff size={13} />
          </button>
          <button className="btn btn-sm btn-icon-only" onClick={() => setSelectedPartId(null)} title="Tutup">
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="part-inspector-body">
        <div className="pi-field">
          <div className="pi-row">
            <span>Ukuran Potong (P × L)</span>
            <span className="mono">{lenMm.toFixed(1)} × {widMm.toFixed(1)} mm</span>
          </div>
        </div>
        <label className="pi-field">
          <span>Material Khusus Part Ini</span>
          <select
            className="cad-select"
            value={structuralPart.material}
            onChange={(e) => {
              const matId = e.target.value as MaterialId;
              setPartOverride(structuralPart.id, {
                material: matId,
                thicknessMm: Math.max(1.5, getMaterial(matId).thicknessMm),
              });
            }}
          >
            {SHEET_MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <label className="pi-field">
          <div className="pi-row">
            <span>Ketebalan Khusus</span>
            <span className="mono">{structuralPart.thicknessMm.toFixed(1)} mm</span>
          </div>
          <input
            type="range"
            min={1.5}
            max={10}
            step={0.5}
            value={structuralPart.thicknessMm}
            onChange={(e) => setPartOverride(structuralPart.id, { thicknessMm: parseFloat(e.target.value) })}
          />
        </label>

        {override && (
          <button
            className="btn btn-sm"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => clearPartOverride(structuralPart.id)}
          >
            <RotateCcw size={12} /> Reset ke Default
          </button>
        )}
      </div>
    </div>
  );
};
