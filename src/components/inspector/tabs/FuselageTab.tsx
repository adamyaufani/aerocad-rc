import React from 'react';
import { getMotorSize } from '../../../core/hardware/componentSizes';
import { getAutoMotorBoxMm, getCessnaStations, getTailTaperSide, isCessnaKit, setCessnaNoseLength, setWingNoseReach } from '../../../core/geometry/fuselageShape';
import { isTaillessWing } from '../../../store/presets';
import type { PropulsionMode } from '../../../core/types';
import { SliderControl } from '../controls';
import { getBuildStyle } from '../../../core/buildStyle';
import { getLandingGear } from '../../../core/parts/structuralParts';
import { getTwinNacelle } from '../../../core/parts/nacelle';
import { usePlaneStore } from '../../../store/usePlaneStore';

export const FuselageTab: React.FC = () => {
  const {
    config: cfg,
    updateConfig,
    updatePropulsion,
  } = usePlaneStore();
  // Built-up base plans with a turtle deck: "Chamfer" is the box + deck, "Box" the plain box
  const deck = getBuildStyle(cfg) === 'builtup' ? cfg.turtleDeck : undefined;
  const shownShape = deck && cfg.fuseShape === 'box' && deck.enabled ? 'chamfered' : cfg.fuseShape;

  return (
    <>
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Fuselage & Formers</span>
        </div>
        <SliderControl label="Panjang Fuselage" value={cfg.fuseLength} min={280} max={1800} step={10} unit=" mm" onChange={(v) => updateConfig({ fuseLength: v })} />
        <SliderControl label="Lebar Fuselage" value={cfg.fuseWidth} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseWidth: v })} />
        <SliderControl label="Tinggi Fuselage" value={cfg.fuseHeight} min={44} max={210} step={2} unit=" mm" onChange={(v) => updateConfig({ fuseHeight: v })} />
        <SliderControl label="Panjang Nose" value={cfg.noseLength} min={60} max={380} step={5} unit=" mm" onChange={(v) =>
            cfg.fuseProfile === 'cessna_cabin' ? updateConfig(setCessnaNoseLength(cfg, v)) : updateConfig({ noseLength: v })
          }
        />
        {isTaillessWing(cfg.planeType) && (
          <SliderControl
            label="Moncong (ujung hidung → LE sayap)"
            value={cfg.wingOffsetX}
            min={40}
            max={450}
            step={5}
            unit=" mm"
            onChange={(v) => updateConfig(setWingNoseReach(cfg, v))}
          />
        )}
        {isCessnaKit(cfg) && cfg.propulsion.mode === 'single_tractor' && (
          <SliderControl
            label={cfg.planeType === 'cessna172_v2' ? 'Ruang Motor (ujung hidung → firewall; 0 = tanpa)' : 'Motor Box (untuk cowl custom; 0 = tanpa)'}
            value={cfg.motorBoxMm ?? getAutoMotorBoxMm(cfg)}
            min={0}
            max={Math.max(20, Math.round(getCessnaStations(cfg).cowlEnd - 20))}
            step={1}
            unit=" mm"
            onChange={(v) => updateConfig({ motorBoxMm: v })}
          />
        )}
        <SliderControl label="Jumlah Formers" value={cfg.formerCount} min={4} max={14} step={1} unit=" pcs" onChange={(v) => updateConfig({ formerCount: v })} />
        {cfg.fuseProfile === 'cessna_cabin' ? (
          <SliderControl label="Tail Taper" value={cfg.tailTaper} min={0.18} max={0.75} step={0.02} onChange={(v) => updateConfig({ tailTaper: v })} />
        ) : (
          <>
            <SliderControl label="Tail Taper Atas (lebar ekor, tampak atas)" value={cfg.tailTaper} min={0.18} max={1} step={0.02} onChange={(v) => updateConfig({ tailTaper: v })} />
            <SliderControl label="Tail Taper Samping (tinggi ekor, tampak samping)" value={getTailTaperSide(cfg)} min={0.18} max={1} step={0.02} onChange={(v) => updateConfig({ tailTaperSide: v })} />
          </>
        )}
        <SliderControl label="Ukuran Cowling" value={cfg.noseCowlScale ?? 0.48} min={0.4} max={0.95} step={0.01} onChange={(v) => updateConfig({ noseCowlScale: v })} />
        <SliderControl label="Tail Upsweep" value={cfg.tailUpsweep ?? 0.36} min={0} max={1} step={0.02} onChange={(v) => updateConfig({ tailUpsweep: v })} />
        <div className="select-row">
          <label>Profil Cross-Section</label>
          <div className="pill-group" style={{ width: 190 }}>
            {/* Chamfer is a built-up (balsa) option only; the foam hybrid keeps it simple: box */}
            {(getBuildStyle(cfg) === 'builtup' ? (['box', 'chamfered'] as const) : (['box'] as const)).map((sh) => (
              <button
                key={sh}
                className={`pill-btn ${shownShape === sh ? 'active' : ''}`}
                onClick={() =>
                  deck
                    ? updateConfig({ fuseShape: 'box', turtleDeck: { ...deck, enabled: sh === 'chamfered' } })
                    : updateConfig({ fuseShape: sh })
                }
              >
                {sh === 'box' ? 'Box' : 'Chamfer'}
              </button>
            ))}
          </div>
        </div>
        {deck && shownShape === 'chamfered' && (
          <>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', margin: '2px 0 6px' }}>
              Chamfer = box + turtle deck: deck former trapesium di atas sheet atas + stringer kiri/kanan, atas rata.
            </div>
            <SliderControl label="Tinggi Deck (depan)" value={deck.heightMm} min={8} max={40} step={1} unit=" mm" onChange={(v) => updateConfig({ turtleDeck: { ...deck, heightMm: v } })} />
            <SliderControl label="Lebar Atas Rata" value={deck.topWidthPct} min={30} max={90} step={1} unit=" %" onChange={(v) => updateConfig({ turtleDeck: { ...deck, topWidthPct: v } })} />
            <SliderControl label="Stringer" value={deck.stringerMm} min={3} max={8} step={1} unit=" mm" onChange={(v) => updateConfig({ turtleDeck: { ...deck, stringerMm: v } })} />
          </>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', marginTop: 4 }}>
          <input
            type="checkbox"
            checked={Boolean(cfg.tricycleGear)}
            onChange={(e) => updateConfig({ tricycleGear: e.target.checked })}
            style={{ accentColor: '#e47e25' }}
          />
          Tricycle Gear (Roda Hidung)
        </label>
        {(() => {
          const gear = getLandingGear(cfg);
          if (!gear) return null;
          return (
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 6, lineHeight: 1.5 }}>
              Roda utama: Ø{gear.wheelDia} mm ×2{cfg.tricycleGear ? ` · Roda hidung: Ø${gear.noseWheelDia} mm` : ''}
              <br />
              Kawat kaki: Ø{gear.wireDia} mm · Track: {gear.track} mm
              <br />
              (otomatis dari tinggi fuselage: 0,55 × tinggi, 40–76 mm)
            </div>
          );
        })()}
      </div>

      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Sistem Propulsi (Motor / Twin / EDF)</span>
        </div>
        <div className="select-row">
          <label>Konfigurasi</label>
          <select
            className="cad-select"
            value={cfg.propulsion.mode}
            onChange={(e) => updatePropulsion({ mode: e.target.value as PropulsionMode })}
          >
            <option value="single_tractor">Single Tractor (Depan)</option>
            <option value="single_pusher">Single Pusher (Belakang)</option>
            <option value="twin_wing">Twin Motor (Sayap Kiri-Kanan)</option>
            <option value="edf">Jet EDF (Ducted Fan)</option>
          </select>
        </div>

        {cfg.propulsion.mode === 'edf' ? (
          <div className="select-row">
            <label>Diameter EDF</label>
            <div className="pill-group" style={{ width: 185 }}>
              {[50, 64, 70, 80].map((d) => (
                <button key={d} className={`pill-btn ${cfg.propulsion.edfDiaMm === d ? 'active' : ''}`} onClick={() => updatePropulsion({ edfDiaMm: d, propDiaMm: d })}>
                  {d}mm
                </button>
              ))}
            </div>
          </div>
        ) : (
          <SliderControl label="Diameter Propeller" value={cfg.propulsion.propDiaMm} min={100} max={360} step={5} unit=" mm" onChange={(v) => updatePropulsion({ propDiaMm: v })} />
        )}

        {cfg.propulsion.mode === 'twin_wing' && (() => {
          // Effective (clamped, nudged clear of the ribs) nacelle position, in mm from the body side / LE
          const n = getTwinNacelle(cfg);
          if (!n) return null;
          return (
            <>
              <SliderControl label="Nacelle: Jarak dari Body (tengah motor)" value={Math.round(n.bodyGap)} min={Math.ceil(cfg.propulsion.propDiaMm / 2 + 12)} max={Math.round(cfg.wingspan * 0.35)} step={5} unit=" mm" onChange={(v) => updatePropulsion({ twinBodyGapMm: v })} />
              <SliderControl label="Nacelle: Firewall di depan LE" value={Math.round(n.lead)} min={Math.ceil(n.motor.lengthMm * 0.5 + 10)} max={Math.round(cfg.rootChord * 0.8)} step={5} unit=" mm" onChange={(v) => updatePropulsion({ twinLeadMm: v })} />
              {getBuildStyle(cfg) === 'builtup' && (
                <div style={{ fontSize: 10.5, opacity: 0.7, margin: '-2px 0 8px' }}>
                  Box ply {n.gap} mm (lebar dalam) mengikuti motor {n.motor.className}: 2 plat crutch samping mengunci ke LE stock &amp; main spar, firewall ber-tab, lantai ventilasi ESC &amp; hatch atas ESC bermagnet di depan LE.
                </div>
              )}
            </>
          );
        })()}

        <SliderControl label="Berat Motor / EDF (per unit)" value={cfg.propulsion.motorWeightG} min={20} max={260} step={2} unit=" g" onChange={(v) => updatePropulsion({ motorWeightG: v })} />
        {cfg.propulsion.mode !== 'edf' && (() => {
          const m = getMotorSize(cfg.propulsion.motorWeightG);
          return (
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '-2px 0 8px' }}>
              Kelas motor: {m.className} • Ø{m.diaMm}×{m.lengthMm} mm • mount {m.mount.spacingA}/{m.mount.spacingB} mm {m.mount.screw} (cek motormu)
            </div>
          );
        })()}
        <SliderControl label="Thrust Maks (per unit)" value={cfg.propulsion.motorThrustG} min={250} max={2800} step={50} unit=" g" onChange={(v) => updatePropulsion({ motorThrustG: v })} />
      </div>

      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">{isTaillessWing(cfg.planeType) ? 'Sirip Tengah (Fin)' : 'Empennage (Ekor / Fin)'}</span>
          {/* A flying wing has no horizontal tail: the H-stab switch is for tailed models only */}
          {!isTaillessWing(cfg.planeType) && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
              <input type="checkbox" checked={cfg.hasTail} onChange={(e) => updateConfig({ hasTail: e.target.checked })} style={{ accentColor: '#e47e25' }} />
              H-Stab
            </label>
          )}
        </div>
        {cfg.hasTail && (
          <>
            <SliderControl label="H-Stab Span" value={cfg.hStabSpan} min={160} max={750} step={10} unit=" mm" onChange={(v) => updateConfig({ hStabSpan: v })} />
            <SliderControl label="H-Stab Chord" value={cfg.hStabChord} min={60} max={240} step={5} unit=" mm" onChange={(v) => updateConfig({ hStabChord: v })} />
          </>
        )}
        <SliderControl label="V-Stab / Fin Height" value={cfg.vStabHeight} min={0} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabHeight: v })} />
        {cfg.vStabHeight > 0 && (
          <SliderControl label="V-Stab Root Chord" value={cfg.vStabRoot} min={50} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabRoot: v })} />
        )}
      </div>
    </>
  );
};
