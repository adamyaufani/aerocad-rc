import React, { useState } from 'react';
import { Plus, Scissors, Trash2 } from 'lucide-react';
import { SPAR_MATERIALS } from '../../../core/materials/materials';
import { getBuildStyle } from '../../../core/buildStyle';
import { getWingStock } from '../../../core/parts/builtupStock';
import { DEFAULT_WING_DBOX, getWingDbox } from '../../../core/parts/wingDbox';
import { AIRFOIL_META, getEffectiveAirfoilMeta } from '../../../core/airfoil/naca';
import { getWingletStation } from '../../../core/geometry/stations';
import type { MaterialId } from '../../../core/types';
import { SliderControl, MiniAirfoilThumb, AirfoilMiniPreview } from '../controls';
import type { WeightBalanceResult } from '../../../core/aero/weightAndBalance';
import { usePlaneStore } from '../../../store/usePlaneStore';
import { WING_VARIANTS, getWingMountOptions, getWingVariantId, isTaillessWing } from '../../../store/presets';

export const WingTab: React.FC<{ wb: WeightBalanceResult }> = ({ wb }) => {
  const {
    config: cfg,
    updateConfig,
    updateControlSurface,
    updateSpar,
    addSpar,
    removeSpar,
    applyWingVariant,
  } = usePlaneStore();
  const [afFilter, setAfFilter] = useState<string>('ALL');
  const allAirfoils = Object.values(AIRFOIL_META);
  const filteredAirfoils = afFilter === 'ALL' ? allAirfoils : allAirfoils.filter((a) => a.group === afFilter);
  const baseAirfoilMeta = AIRFOIL_META[cfg.airfoil];
  const effectiveAirfoilMeta = getEffectiveAirfoilMeta(cfg);
  const nativeThickPct = Math.round(baseAirfoilMeta.thicknessRatio * 1000) / 10;
  const activeThickPct =
    cfg.airfoilThicknessPct !== undefined
      ? Math.round(cfg.airfoilThicknessPct * 10) / 10
      : nativeThickPct;
  const rootThickMm = cfg.rootChord * effectiveAirfoilMeta.thicknessRatio;
  const tipThickMm = cfg.tipChord * effectiveAirfoilMeta.thicknessRatio;
  const minThickMm = Math.ceil(cfg.rootChord * 0.05 * 2) / 2;
  const maxThickMm = Math.floor(cfg.rootChord * 0.22 * 2) / 2;
  const setThickFromMm = (mmVal: number) => {
    if (!Number.isFinite(mmVal) || mmVal <= 0) return;
    const clampedMm = Math.min(maxThickMm, Math.max(minThickMm, mmVal));
    const pct = Math.round(((clampedMm / Math.max(1, cfg.rootChord)) * 100) * 100) / 100;
    const clampedPct = Math.min(22, Math.max(5, pct));
    updateConfig({
      airfoilThicknessPct: Math.abs(clampedPct - nativeThickPct) < 0.05 ? undefined : clampedPct,
    });
  };

  return (
    <>
      {isTaillessWing(cfg.planeType) && (
        <div className="panel-section">
          <div className="section-header">
            <span className="section-title">Variasi Flying Wing</span>
            <span className="section-sub">Titik awal sayap & pod</span>
          </div>
          <div className="preset-grid">
            {WING_VARIANTS.map((v) => {
              const active = getWingVariantId(cfg) === v.id;
              return (
                <button
                  key={v.id}
                  className={`preset-card ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  title={active ? `Variasi ${v.title} sedang dipakai (klik untuk mengembalikan ke ukuran awalnya)` : `Ganti sayap & pod ke variasi ${v.title}`}
                  onClick={() =>
                    window.confirm(`Ganti sayap & pod ke variasi "${v.title}"? Ukuran sayap, pod, motor dan elektronik sekarang akan diganti.`) &&
                    applyWingVariant(v.id)
                  }
                >
                  <span className="preset-card-title">
                    {v.title}
                    {active && <span style={{ color: 'var(--accent)', marginLeft: 6 }}>● dipakai</span>}
                  </span>
                  <span className="preset-card-desc">{v.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Airfoil Library (KFm / MH60 / NACA)</span>
          <span className="section-sub mono">{effectiveAirfoilMeta.name}</span>
        </div>
        <AirfoilMiniPreview />
        <div style={{ marginTop: 8, marginBottom: 8 }}>
          <SliderControl
            label="Tebal Airfoil (mm @ Root)"
            value={Math.round(rootThickMm * 10) / 10}
            min={minThickMm}
            max={maxThickMm}
            step={0.5}
            unit=" mm"
            onChange={setThickFromMm}
          />
          <div className="select-row" style={{ marginTop: -2, marginBottom: 6 }}>
            <label style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Ketik Tebal Root (mm)</label>
            <input
              type="number"
              className="mono"
              min={minThickMm}
              max={maxThickMm}
              step={0.1}
              value={Number(rootThickMm.toFixed(1))}
              onChange={(e) => setThickFromMm(parseFloat(e.target.value))}
              style={{
                width: 74,
                padding: '3px 6px',
                fontSize: 11.5,
                textAlign: 'right',
                background: 'var(--bg-input, rgba(255,255,255,0.06))',
                color: 'var(--text-primary)',
                border: '1px solid var(--border)',
                borderRadius: 4,
              }}
            />
          </div>
          <SliderControl
            label="Tebal Airfoil (% Chord)"
            value={activeThickPct}
            min={5}
            max={22}
            step={0.1}
            unit="%"
            onChange={(v) =>
              updateConfig({
                airfoilThicknessPct: Math.abs(v - nativeThickPct) < 0.05 ? undefined : v,
              })
            }
          />
          <div className="pill-group" style={{ marginTop: 4 }}>
            {[
              { lbl: 'Tipis 7% (Speed)', val: 7 },
              { lbl: 'Cepat 9%', val: 9 },
              { lbl: `Bawaan ${nativeThickPct}%`, val: undefined as number | undefined },
              { lbl: 'Tebal 15% (Lift)', val: 15 },
            ].map((opt) => {
              const isSelected =
                opt.val === undefined
                  ? cfg.airfoilThicknessPct === undefined
                  : Math.abs(activeThickPct - opt.val) < 0.05 && cfg.airfoilThicknessPct !== undefined;
              return (
                <button
                  key={opt.lbl}
                  className={`pill-btn ${isSelected ? 'active' : ''}`}
                  onClick={() => updateConfig({ airfoilThicknessPct: opt.val })}
                >
                  {opt.lbl}
                </button>
              );
            })}
          </div>
          <div className="info-note" style={{ marginTop: 5, fontSize: 10.5 }}>
            Tebal fisik rib: <strong>Root {rootThickMm.toFixed(1)} mm</strong> ·{' '}
            <strong>Tip {tipThickMm.toFixed(1)} mm</strong> (Cd0 {effectiveAirfoilMeta.cd0.toFixed(4)} · Cl_max{' '}
            {effectiveAirfoilMeta.clMax.toFixed(2)})
          </div>
        </div>
        <div className="pill-group">
          {[
            ['ALL', 'Semua'],
            ['Polyfoam KFm', 'KFm'],
            ['Flying Wing / Reflex', 'Reflex'],
            ['Glider / Racer', 'Glider'],
            ['NACA Classic', 'NACA'],
          ].map(([val, lbl]) => (
            <button
              key={val}
              className={`pill-btn ${afFilter === val ? 'active' : ''}`}
              onClick={() => setAfFilter(val)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="airfoil-card-list">
          {filteredAirfoils.map((af) => {
            const active = cfg.airfoil === af.id;
            return (
              <button
                key={af.id}
                className={`airfoil-card ${active ? 'active' : ''}`}
                onClick={() => updateConfig({ airfoil: af.id, airfoilThicknessPct: undefined })}
              >
                <MiniAirfoilThumb id={af.id} active={active} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                    {af.name}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.25 }}>
                    {af.tag}
                  </div>
                  <div className="af-tags">
                    {af.tags.map((t) => (
                      <span key={t} className="af-tag">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Geometri Sayap & Ribs</span>
          <span className="section-sub mono">Spasi {wb.ribSpacingMm.toFixed(0)}mm</span>
        </div>

        <SliderControl label="Wingspan (WS)" value={cfg.wingspan} min={450} max={2600} step={10} unit=" mm" onChange={(v) => updateConfig({ wingspan: v })} />
        <SliderControl label="Root Chord" value={cfg.rootChord} min={90} max={500} step={5} unit=" mm" onChange={(v) => updateConfig({ rootChord: v })} />
        <SliderControl label="Tip Chord" value={cfg.tipChord} min={50} max={340} step={5} unit=" mm" onChange={(v) => updateConfig({ tipChord: v })} />
        <SliderControl label="Jumlah Ribs Total" value={cfg.ribCount} min={5} max={31} step={2} unit=" pcs" onChange={(v) => updateConfig({ ribCount: v })} />
        <SliderControl label="Tebal Rib" value={cfg.ribThickness} min={1.5} max={6} step={0.5} unit=" mm" onChange={(v) => updateConfig({ ribThickness: v })} />
        <SliderControl label="Dihedral Angle" value={cfg.dihedralDeg} min={-3} max={12} step={0.5} unit="°" onChange={(v) => updateConfig({ dihedralDeg: v })} />
        <SliderControl label="Wing Sweep (- = Forward)" value={cfg.sweepMm} min={-120} max={420} step={5} unit=" mm" onChange={(v) => updateConfig({ sweepMm: v })} />
        <SliderControl label="Washout (Tip Twist)" value={cfg.washoutDeg} min={-5} max={2} step={0.5} unit="°" onChange={(v) => updateConfig({ washoutDeg: v })} />
        <SliderControl label="Posisi X Sayap" value={cfg.wingOffsetX} min={40} max={550} step={5} unit=" mm" onChange={(v) => updateConfig({ wingOffsetX: v })} />

        {/* Only where the model can take more than one wing position */}
        {getWingMountOptions(cfg.planeType).length > 1 && (
        <div className="select-row">
          <label>Mount Sayap</label>
          <div className="pill-group" style={{ width: 170 }}>
            {(['high', 'mid', 'low'] as const).filter((m) => getWingMountOptions(cfg.planeType).includes(m)).map((m) => (
              <button
                key={m}
                className={`pill-btn ${cfg.wingMount === m ? 'active' : ''}`}
                onClick={() => updateConfig({ wingMount: m })}
              >
                {m.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        )}

        {getBuildStyle(cfg) === 'builtup' && (
          <>
            <div className="select-row">
              <label
                style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                title="Matikan jika kulit sayap dilipat langsung membungkus rib (tanpa strip LE/TE)"
              >
                <input
                  type="checkbox"
                  checked={cfg.wingEdgeStock ?? true}
                  onChange={(e) => updateConfig({ wingEdgeStock: e.target.checked })}
                  style={{ accentColor: '#e47e25' }}
                />
                LE &amp; TE Strip (Slotted Rib)
              </label>
            </div>
            {(cfg.wingEdgeStock ?? true) && !getWingDbox(cfg)?.plyLeFormer && (
              <div className="select-row">
                <label>Stok Leading Edge</label>
                <div className="pill-group" style={{ width: 190 }}>
                  {(
                    [
                      ['auto', 'Auto'],
                      ['balsa_5x5', 'Balsa 5mm'],
                      ['ply_3mm', 'Ply 3mm'],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      className={`pill-btn ${(cfg.wingLePreset ?? 'auto') === val ? 'active' : ''}`}
                      onClick={() => updateConfig({ wingLePreset: val })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {(cfg.wingEdgeStock ?? true) &&
              !getWingDbox(cfg)?.plyLeFormer &&
              (() => {
                const le = getWingStock(cfg);
                return le ? (
                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '-2px 0 8px' }}>
                    Beli {le.leMm}×{le.leHeightMm} mm ({le.leMaterial === 'plywood_3mm' ? 'ply, false LE' : 'balsa'}) — setinggi hidung
                    airfoil, dilem rata ke rib lalu diamplas mengikuti profil
                  </div>
                ) : null;
              })()}
            {(() => {
              const dbox = getWingDbox(cfg);
              const patchDbox = (patch: Partial<typeof DEFAULT_WING_DBOX>) =>
                updateConfig({
                  wingDbox: {
                    ...DEFAULT_WING_DBOX,
                    ...cfg.wingDbox,
                    ...patch,
                  },
                });
              return (
                <>
                  <div className="select-row" style={{ marginTop: 4 }}>
                    <label
                      style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                      title="Bungkus hidung sayap dengan kulit balsa tipis (~20% chord) + former LE plywood berslot tanpa perlu amplas balok LE"
                    >
                      <input
                        type="checkbox"
                        checked={!!dbox}
                        onChange={(e) => patchDbox({ enabled: e.target.checked })}
                        style={{ accentColor: '#e47e25' }}
                      />
                      D-Box Sheeting LE (Balsa Tipis)
                    </label>
                  </div>
                  {dbox && (
                    <div
                      style={{
                        borderLeft: '2px solid var(--accent)',
                        paddingLeft: 8,
                        margin: '4px 0 8px 4px',
                      }}
                    >
                      <SliderControl
                        label="Cakupan D-Box (% Chord)"
                        value={dbox.chordPct}
                        min={10}
                        max={40}
                        step={1}
                        unit="%"
                        onChange={(v) => patchDbox({ chordPct: v })}
                      />
                      <div className="select-row">
                        <label>Tebal Kulit Balsa</label>
                        <div className="pill-group" style={{ width: 175 }}>
                          {[1.0, 1.5, 2.0].map((t) => (
                            <button
                              key={t}
                              className={`pill-btn ${Math.abs(dbox.sheetThickMm - t) < 0.05 ? 'active' : ''}`}
                              onClick={() => patchDbox({ sheetThickMm: t })}
                            >
                              {t.toFixed(1)} mm
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="select-row" style={{ marginTop: 4 }}>
                        <label
                          style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                          title="Plat plywood 3mm × 5mm datar berslot tiap rib di hidung — mengunci jarak rib dan tidak perlu amplas LE"
                        >
                          <input
                            type="checkbox"
                            checked={dbox.plyLeFormer}
                            onChange={(e) => patchDbox({ plyLeFormer: e.target.checked })}
                            style={{ accentColor: '#e47e25' }}
                          />
                          Former LE Ply Berslot (tanpa amplas)
                        </label>
                      </div>
                      {dbox.plyLeFormer && (
                        <div className="select-row">
                          <label>Ukuran Former Ply</label>
                          <div className="pill-group" style={{ width: 175 }}>
                            {(
                              [
                                [3, 5, '3×5 mm'],
                                [3, 6, '3×6 mm'],
                                [2, 5, '2×5 mm'],
                              ] as const
                            ).map(([th, w, lbl]) => (
                              <button
                                key={lbl}
                                className={`pill-btn ${dbox.leFormerThickMm === th && dbox.leFormerWidthMm === w ? 'active' : ''}`}
                                onClick={() => patchDbox({ leFormerThickMm: th, leFormerWidthMm: w })}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="select-row" style={{ marginTop: 4 }}>
                        <label
                          style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                          title="Cover balsa atas & bawah penuh di 1 bay pangkal sayap (R0–R1) untuk penguat joiner & pegangan tangan saat pasang sayap"
                        >
                          <input
                            type="checkbox"
                            checked={dbox.rootSheeting ?? true}
                            onChange={(e) => patchDbox({ rootSheeting: e.target.checked })}
                            style={{ accentColor: '#e47e25' }}
                          />
                          Cover Root Balsa (Bay R0–R1)
                        </label>
                      </div>
                      <div className="info-note" style={{ marginTop: 5, fontSize: 10.5 }}>
                        Hidung rib otomatis turun <strong>{dbox.sheetThickMm.toFixed(1)} mm</strong> ({dbox.chordPct}% chord)
                        {dbox.rootSheeting ? ' + R0/R1 turun penuh untuk cover root' : ''}
                        {dbox.plyLeFormer
                          ? ` + slot hidung ${(dbox.leFormerThickMm + 0.2).toFixed(1)}×${dbox.leFormerWidthMm} mm · tanpa amplas balok LE.`
                          : ' · 1 lembar melingkar per sayap.'}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </>
        )}
        {cfg.wingMount === 'high' && (
          <div className="select-row">
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={cfg.wingStruts ?? false}
                onChange={(e) => updateConfig({ wingStruts: e.target.checked })}
                style={{ accentColor: '#e47e25' }}
              />
              Wing Strut V (gaya bush plane)
            </label>
          </div>
        )}
        <div className="select-row">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={cfg.hasWinglets}
              onChange={(e) => updateConfig({ hasWinglets: e.target.checked })}
              style={{ accentColor: '#e47e25' }}
            />
            Winglet / Sirip Sayap
          </label>
          {cfg.hasWinglets && <span className="mono" style={{ fontSize: 11.5 }}>{cfg.wingletHeight}mm</span>}
        </div>
        {(!cfg.hasWinglets || cfg.wingletPos === 'root') && (
          <div className="select-row">
            <label>Ujung Sayap</label>
            <div className="pill-group" style={{ width: 170 }}>
              {(['rounded', 'square'] as const).map((t) => (
                <button
                  key={t}
                  className={`pill-btn ${(cfg.tipStyle ?? 'rounded') === t ? 'active' : ''}`}
                  onClick={() => updateConfig({ tipStyle: t })}
                >
                  {t === 'rounded' ? 'ROUNDED' : 'SQUARE'}
                </button>
              ))}
            </div>
          </div>
        )}
        {cfg.hasWinglets && (
          <div className="select-row">
            <label>Posisi Winglet</label>
            <div className="pill-group" style={{ width: 190 }}>
              {(['tip', 'root'] as const).map((t) => (
                <button
                  key={t}
                  className={`pill-btn ${(cfg.wingletPos ?? 'tip') === t ? 'active' : ''}`}
                  onClick={() => updateConfig({ wingletPos: t })}
                >
                  {t === 'tip' ? 'UJUNG' : 'DEKAT BODY'}
                </button>
              ))}
            </div>
          </div>
        )}
        {cfg.hasWinglets && cfg.wingletPos === 'root' && (
          <>
            <SliderControl
              label="Jarak dari Body"
              value={cfg.wingletGapMm ?? 20}
              min={0}
              max={Math.round(cfg.wingspan * 0.25)}
              step={5}
              unit=" mm"
              onChange={(v) => updateConfig({ wingletGapMm: v })}
            />
            <div className="select-row" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Menempel di rib R{getWingletStation(cfg).ribIndex} — {Math.round(getWingletStation(cfg).gap)} mm dari sisi body ({cfg.wingletRemovable ? '2 pin Ø3 + magnet, lepas pasang' : 'dilem, dikunci 2 pin Ø3'})
            </div>
          </>
        )}
        {cfg.hasWinglets && (
          <div className="select-row">
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
              title="Pin Ø3 dilem di rib, winglet ditahan sepasang magnet Ø6: sayap bisa dibungkus film dengan winglet dilepas"
            >
              <input
                type="checkbox"
                checked={!!cfg.wingletRemovable}
                onChange={(e) => updateConfig({ wingletRemovable: e.target.checked })}
                style={{ accentColor: '#e47e25' }}
              />
              Winglet lepas pasang (magnet)
            </label>
          </div>
        )}
        {cfg.hasWinglets && (
          <>
            <SliderControl label="Tinggi Winglet" value={cfg.wingletHeight} min={40} max={180} step={5} unit=" mm" onChange={(v) => updateConfig({ wingletHeight: v })} />
            <SliderControl
              label="Sweep Winglet"
              value={cfg.wingletSweepDeg ?? 0}
              min={0}
              max={35}
              step={1}
              unit="°"
              onChange={(v) => updateConfig({ wingletSweepDeg: v })}
            />
          </>
        )}
      </div>

      {/* CONTROL SURFACE (AILERON / ELEVON CUT) */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">
            <Scissors size={12} style={{ display: 'inline', marginRight: 5 }} />
            Potongan Aileron / Elevon (CUT)
          </span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
            <input
              type="checkbox"
              checked={cfg.controlSurface.enabled}
              onChange={(e) => updateControlSurface({ enabled: e.target.checked })}
              style={{ accentColor: '#e47e25' }}
            />
            Aktif
          </label>
        </div>
        {cfg.controlSurface.enabled && (
          <>
            <SliderControl label="Mulai Span (%)" value={cfg.controlSurface.spanStartPct} min={10} max={70} step={2} unit="%" onChange={(v) => updateControlSurface({ spanStartPct: Math.min(v, cfg.controlSurface.spanEndPct - 10) })} />
            <SliderControl label="Akhir Span (%)" value={cfg.controlSurface.spanEndPct} min={30} max={98} step={2} unit="%" onChange={(v) => updateControlSurface({ spanEndPct: Math.max(v, cfg.controlSurface.spanStartPct + 10) })} />
            <SliderControl label="Lebar Chord Control" value={cfg.controlSurface.chordPct} min={14} max={38} step={1} unit="% C" onChange={(v) => updateControlSurface({ chordPct: v })} />
            <SliderControl label="Rounded / Oval Aileron" value={cfg.controlSurface.tipRoundPct ?? 0} min={0} max={100} step={5} unit="%" onChange={(v) => updateControlSurface({ tipRoundPct: v })} />
            <SliderControl label="Sudut Tepi Dalam" value={cfg.controlSurface.inboardAngleDeg ?? 0} min={-30} max={30} step={1} unit="°" onChange={(v) => updateControlSurface({ inboardAngleDeg: v })} />
            <SliderControl label="Sudut Tepi Luar" value={cfg.controlSurface.outboardAngleDeg ?? 0} min={-30} max={30} step={1} unit="°" onChange={(v) => updateControlSurface({ outboardAngleDeg: v })} />
          </>
        )}
      </div>

      {/* FLAPS (inboard of the ailerons) */}
      {cfg.hasTail && (
        <div className="panel-section">
          <div className="section-header">
            <span className="section-title">
              <Scissors size={12} style={{ display: 'inline', marginRight: 5 }} />
              Flap
            </span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
              <input
                type="checkbox"
                checked={!!cfg.flaps?.enabled}
                onChange={(e) =>
                  updateConfig({
                    flaps: {
                      ...(cfg.flaps ?? { spanStartPct: 0, spanEndPct: cfg.controlSurface.enabled ? cfg.controlSurface.spanStartPct : 50, chordPct: cfg.controlSurface.chordPct }),
                      enabled: e.target.checked,
                    },
                  })
                }
                style={{ accentColor: '#e47e25' }}
              />
              Aktif
            </label>
          </div>
          {cfg.flaps?.enabled && (
            <>
              <SliderControl label="Mulai Span (%)" value={cfg.flaps.spanStartPct} min={0} max={60} step={2} unit="%" onChange={(v) => updateConfig({ flaps: { ...cfg.flaps!, spanStartPct: Math.min(v, cfg.flaps!.spanEndPct - 10) } })} />
              <SliderControl label="Akhir Span (%)" value={cfg.flaps.spanEndPct} min={10} max={80} step={2} unit="%" onChange={(v) => updateConfig({ flaps: { ...cfg.flaps!, spanEndPct: Math.max(v, cfg.flaps!.spanStartPct + 10) } })} />
              <SliderControl label="Lebar Chord Flap" value={cfg.flaps.chordPct} min={14} max={38} step={1} unit="% C" onChange={(v) => updateConfig({ flaps: { ...cfg.flaps!, chordPct: v } })} />
              <div style={{ fontSize: 11, opacity: 0.7, marginTop: 4 }}>
                Rib ke rib, berhenti di rib awal aileron. Servo flap 1 per belahan (kelas sama dengan servo aileron), dengan hatch seperti aileron.
              </div>
            </>
          )}
        </div>
      )}

      {/* MULTI-SPAR BUILDER */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Multi-Spar System</span>
          {cfg.spars.length < 3 && (
            <button className="btn btn-sm" onClick={addSpar}>
              <Plus size={12} /> Tambah Spar
            </button>
          )}
        </div>

        {cfg.spars.map((sp) => (
          <div key={sp.id} className="spar-card">
            <div className="section-header">
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={sp.enabled}
                  onChange={(e) => updateSpar(sp.id, { enabled: e.target.checked })}
                  style={{ accentColor: '#e47e25' }}
                />
                {sp.name}
              </label>
              {cfg.spars.length > 1 && (
                <button className="btn btn-sm btn-icon-only" onClick={() => removeSpar(sp.id)} title="Hapus Spar">
                  <Trash2 size={12} />
                </button>
              )}
            </div>

            {sp.enabled && (
              <>
                <div className="select-row">
                  <label>Material</label>
                  <select
                    className="cad-select"
                    value={sp.material}
                    onChange={(e) => updateSpar(sp.id, { material: e.target.value as MaterialId })}
                  >
                    {SPAR_MATERIALS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="select-row">
                  <label>Profil</label>
                  <div className="pill-group" style={{ width: 150 }}>
                    <button className={`pill-btn ${sp.shape === 'round' ? 'active' : ''}`} onClick={() => updateSpar(sp.id, { shape: 'round' })}>
                      Bulat (Tube)
                    </button>
                    <button className={`pill-btn ${sp.shape === 'square' ? 'active' : ''}`} onClick={() => updateSpar(sp.id, { shape: 'square' })}>
                      Kotak
                    </button>
                  </div>
                </div>
                <div className="select-row">
                  <label>Dudukan</label>
                  <div className="pill-group" style={{ width: 170 }}>
                    {(
                      [
                        ['through', 'Tembus'],
                        ['top', 'Atas'],
                        ['bottom', 'Bawah'],
                      ] as const
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        className={`pill-btn ${(sp.mount ?? 'through') === m ? 'active' : ''}`}
                        onClick={() => updateSpar(sp.id, { mount: m })}
                        title={m === 'through' ? 'Spar lewat lubang di tengah rib' : 'Takikan terbuka di kulit rib; spar jadi cap rata permukaan'}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <SliderControl label="Posisi Chord" value={sp.posPercent} min={15} max={75} step={1} unit="% C" onChange={(v) => updateSpar(sp.id, { posPercent: v })} />
                <SliderControl label={sp.shape === 'round' ? 'Diameter Spar' : 'Ukuran Spar'} value={sp.sizeMm} min={3} max={14} step={0.5} unit=" mm" onChange={(v) => updateSpar(sp.id, { sizeMm: v, heightMm: v })} />
              </>
            )}
          </div>
        ))}
      </div>
    </>
  );
};
