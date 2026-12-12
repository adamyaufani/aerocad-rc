import React from 'react';
import { getMotorPresetSpec, getMotorSize, MOTOR_PRESETS } from '../../../core/hardware/componentSizes';
import { getEffectiveVStabTip, getFinSweepDeg, getTailType, getVTailAngleDeg } from '../../../core/geometry/tailPlanform';
import { getAutoMotorBoxMm, getCessnaStations, getTailTaperSide, isCessnaKit, setCessnaNoseLength, setWingNoseReach } from '../../../core/geometry/fuselageShape';
import { isTaillessWing } from '../../../store/presets';
import type {
  Cowl3DConfig,
  FuseFrameConfig,
  MotorPresetId,
  Nacelle3DConfig,
  NacelleFirewallStyle,
  NacelleMountPattern,
  NacelleProfile,
  NacelleStyle,
  PrintFilament,
  PropulsionMode,
} from '../../../core/types';
import { SliderControl } from '../controls';
import { DEFAULT_FUSE_FRAME, getFuseFrame } from '../../../core/geometry/fuseFrame';
import { getBuildStyle } from '../../../core/buildStyle';
import { getLandingGear } from '../../../core/parts/structuralParts';
import { getTwinNacelle } from '../../../core/parts/nacelle';
import {
  buildCowl3D,
  DEFAULT_COWL_3D,
  generateCowl3DSTL,
} from '../../../core/parts/cowl3d';
import {
  buildNacelle3D,
  DEFAULT_NACELLE_3D,
  generateNacelle3DSTL,
  generateNacelleFirewallSTL,
  generateNacellePlateSTL,
} from '../../../core/parts/nacelle3d';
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
            label={
              cfg.planeType === 'cessna172_v2' ||
              cfg.planeType === 'cessna172_foam' ||
              cfg.planeType === 'cessna172_chamfer_deck' ||
              cfg.planeType === 'cessna172_chamfer' ||
              cfg.planeType === 'piper_j3'
                ? 'Ruang Motor (ujung hidung → firewall; 0 = tanpa)'
                : 'Motor Box (untuk cowl custom; 0 = tanpa)'
            }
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
        {/* Cessna Chamfer (balsa) is always a frame body: no box / chamfer choice */}
        {!getFuseFrame(cfg) && <div className="select-row">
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
        </div>}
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
        {getBuildStyle(cfg) === 'builtup' && cfg.planeType === 'cessna172_chamfer' && (() => {
          const fr = { ...DEFAULT_FUSE_FRAME, ...cfg.fuseFrame, enabled: true };
          const patchFrame = (patch: Partial<FuseFrameConfig>) => updateConfig({ fuseFrame: { ...fr, ...patch } });
          const corner = (which: 'top' | 'bot', label: string) => {
            const style = which === 'top' ? fr.topStyle : fr.botStyle;
            const size = which === 'top' ? fr.topSize : fr.botSize;
            return (
              <>
                <div className="select-row">
                  <label>Sudut {label}</label>
                  <div className="pill-group" style={{ width: 190 }}>
                    {(
                      [
                        ['square', 'Kotak'],
                        ['chamfer', 'Serong'],
                        ['round', 'Bulat'],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        className={`pill-btn ${style === val ? 'active' : ''}`}
                        onClick={() => patchFrame(which === 'top' ? { topStyle: val } : { botStyle: val })}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <SliderControl
                  label={`Ukuran Sudut ${label}`}
                  value={Math.round(size * 100)}
                  min={15}
                  max={90}
                  step={5}
                  unit=" %"
                  onChange={(v) => patchFrame(which === 'top' ? { topSize: v / 100 } : { botSize: v / 100 })}
                />
              </>
            );
          };
          return (
            <div style={{ marginTop: 6 }}>
              <div
                style={{ fontSize: 12, fontWeight: 600 }}
                title="Badan rangka: sudut bawah membulat dari firewall sampai ekor, sudut atas membulat di belakang kabin; dinding hanya di pita tengah, 6 stringer balsa di takikan former"
              >
                Badan Rangka Chamfer (former + stringer)
              </div>
              {(
                <div style={{ borderLeft: '2px solid var(--accent)', paddingLeft: 8, margin: '6px 0 8px 4px' }}>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', margin: '2px 0 6px' }}>
                    Sudut bawah dari firewall sampai ekor, sudut atas di belakang kabin; dinding hanya di pita tengah, 6 stringer balsa {fr.stringerT}×{fr.stringerW} mm. Ukuran sudut = % dari setengah tinggi/lebar badan.
                  </div>
                  {corner('top', 'Atas')}
                  {corner('bot', 'Bawah')}
                  <label
                    style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', marginTop: 6 }}
                    title="Dari former tepat di depan stab sampai ujung ekor: box ply 3 mm (wall ekor sendiri, disambung dovetail di former itu, plat atas & bawah), sudutnya diamplas membulat; stab lewat slot di wall ekor"
                  >
                    <input type="checkbox" checked={fr.tailBox !== false} onChange={(e) => patchFrame({ tailBox: e.target.checked })} style={{ accentColor: '#e47e25' }} />
                    Ekor box ply 3 mm (depan stab → ujung)
                  </label>
                </div>
              )}
            </div>
          );
        })()}
        {getBuildStyle(cfg) === 'builtup' && (cfg.fuseShape === 'box' || getFuseFrame(cfg)) && cfg.hasTail && (() => {
          const sp = cfg.fuseSideSplit;
          const patchSplit = (patch: Partial<NonNullable<typeof cfg.fuseSideSplit>>) =>
            updateConfig({
              fuseSideSplit: {
                enabled: sp?.enabled ?? false,
                mode: sp?.mode ?? '2piece',
                frontMaterial: sp?.frontMaterial,
                ...patch,
              },
            });
          return (
            <div style={{ marginTop: 6 }}>
              <label
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}
                title="Pecah dinding samping panjang menjadi 2–3 segmen bersambungan puzzle agar muat di bed laser kecil/menengah & bisa campur ply depan + balsa ekor"
              >
                <input
                  type="checkbox"
                  checked={Boolean(sp?.enabled)}
                  onChange={(e) => patchSplit({ enabled: e.target.checked })}
                  style={{ accentColor: '#e47e25' }}
                />
                Pecah Dinding Samping (Sambungan Puzzle)
              </label>
              {sp?.enabled && (
                <div
                  style={{
                    borderLeft: '2px solid var(--accent)',
                    paddingLeft: 8,
                    margin: '6px 0 8px 4px',
                  }}
                >
                  <div className="select-row">
                    <label>Jumlah Segmen</label>
                    <div className="pill-group" style={{ width: 190 }}>
                      {(
                        [
                          ['2piece', '2 Bagian'],
                          ['3piece', '3 Bagian'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`pill-btn ${(sp.mode ?? '2piece') === val ? 'active' : ''}`}
                          onClick={() => patchSplit({ mode: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="select-row">
                    <label>Bahan Depan/Kabin</label>
                    <div className="pill-group" style={{ width: 190 }}>
                      {(
                        [
                          [undefined, 'Sama (Balsa)'],
                          ['plywood_3mm', 'Ply 3mm (Kuat)'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={lbl}
                          className={`pill-btn ${sp.frontMaterial === val ? 'active' : ''}`}
                          onClick={() => patchSplit({ frontMaterial: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="info-note" style={{ marginTop: 4, fontSize: 10.5 }}>
                    {sp.mode === '3piece'
                      ? 'Terpecah jadi Hidung + Kabin + Ekor dengan sambungan dovetail/puzzle solid (aman dari slot former & truss).'
                      : 'Terpecah jadi Depan+Kabin + Ekor dengan sambungan dovetail/puzzle solid — ekor tetap ringan.'}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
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
              Roda utama: Ø{gear.wheelDia} mm ×2
              {cfg.tricycleGear ? ` · Roda hidung: Ø${gear.noseWheelDia} mm` : ` · Roda ekor: Ø${gear.tailWheelDia} mm`}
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
          const nacStyle: NacelleStyle = cfg.propulsion.nacelleStyle ?? 'plywood';
          const n3dUser = cfg.propulsion.nacelle3d ?? {};
          const updateN3d = (patch: Partial<Nacelle3DConfig>) =>
            updatePropulsion({ nacelle3d: { ...n3dUser, ...patch } });
          const built3d = nacStyle === 'print3d' ? buildNacelle3D(cfg, 1) : null;
          const triggerDownload = (buf: ArrayBuffer | null, filename: string) => {
            if (!buf) return;
            const blob = new Blob([buf], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          };
          const slug = cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
          const filTag = (n3dUser.filament ?? DEFAULT_NACELLE_3D.filament).toLowerCase();
          const downloadNacelleStl = (side: 1 | -1) =>
            triggerDownload(
              generateNacelle3DSTL(cfg, side),
              `${slug}_nacelle_shell_${side === -1 ? 'kiri' : 'kanan'}_${filTag}.stl`,
            );
          const downloadPlateStl = (mode: 'left' | 'right' | 'all') =>
            triggerDownload(
              generateNacellePlateSTL(cfg, mode),
              `${slug}_nacelle_${mode === 'all' ? 'lengkap_2shell_2mount' : `${mode === 'left' ? 'kiri' : 'kanan'}_shell_mount`}_${filTag}.stl`,
            );
          const downloadFirewallStl = () =>
            triggerDownload(
              generateNacelleFirewallSTL(cfg),
              `${slug}_wall_motor_mount_${filTag}.stl`,
            );
          return (
            <>
              <div className="select-row">
                <label>Konstruksi Nacelle</label>
                <div className="pill-group" style={{ width: 185 }}>
                  {(
                    [
                      ['plywood', 'Plywood Box'],
                      ['print3d', '3D Print (STL)'],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      className={`pill-btn ${nacStyle === val ? 'active' : ''}`}
                      onClick={() => updatePropulsion({ nacelleStyle: val })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <SliderControl label="Nacelle: Jarak dari Body (tengah motor)" value={Math.round(n.bodyGap)} min={Math.ceil(cfg.propulsion.propDiaMm / 2 + 12)} max={Math.round(cfg.wingspan * 0.35)} step={5} unit=" mm" onChange={(v) => updatePropulsion({ twinBodyGapMm: v })} />
              {nacStyle === 'plywood' && (
                <SliderControl label="Panjang Depan Nacelle (LE → Firewall)" value={Math.round(n.lead)} min={Math.ceil(n.motor.lengthMm * 0.5 + 10)} max={Math.round(cfg.rootChord * 1.1)} step={5} unit=" mm" onChange={(v) => updatePropulsion({ twinLeadMm: v })} />
              )}
              {nacStyle === 'print3d' && built3d ? (
                <div
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 6,
                    padding: '8px 9px',
                    margin: '4px 0 10px',
                    background: 'rgba(148, 163, 184, 0.06)',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 6, color: 'var(--text-primary)' }}>
                    Nacelle 3D-Print Parametrik (Bungkus LE)
                  </div>
                  <div className="select-row">
                    <label>Filamen</label>
                    <div className="pill-group" style={{ width: 150 }}>
                      {(['pla', 'petg'] as PrintFilament[]).map((f) => (
                        <button
                          key={f}
                          className={`pill-btn ${built3d.spec.cfg.filament === f ? 'active' : ''}`}
                          onClick={() => updateN3d({ filament: f })}
                        >
                          {f.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="select-row">
                    <label>Profil Penampang</label>
                    <div className="pill-group" style={{ width: 185 }}>
                      {(
                        [
                          ['round', 'Bulat'],
                          ['oval', 'Oval'],
                          ['squircle', 'Squircle'],
                        ] as [NacelleProfile, string][]
                      ).map(([p, lbl]) => (
                        <button
                          key={p}
                          className={`pill-btn ${built3d.spec.cfg.profile === p ? 'active' : ''}`}
                          onClick={() => updateN3d({ profile: p })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="select-row">
                    <label>Firewall Motor</label>
                    <div className="pill-group" style={{ width: 195 }}>
                      {(
                        [
                          ['detachable', 'Terpisah (Kunci Klik)'],
                          ['integrated', 'Menyatu (1 Pc)'],
                        ] as [NacelleFirewallStyle, string][]
                      ).map(([st, lbl]) => (
                        <button
                          key={st}
                          className={`pill-btn ${built3d.spec.cfg.firewallStyle === st ? 'active' : ''}`}
                          onClick={() => updateN3d({ firewallStyle: st })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="select-row">
                    <label>Pola Baut Motor</label>
                    <select
                      className="cad-select"
                      value={built3d.spec.cfg.mountPattern}
                      onChange={(e) => updateN3d({ mountPattern: e.target.value as NacelleMountPattern })}
                    >
                      <option value="universal">Universal Slot (Auto sesuai pesawat)</option>
                      <option value="universal_slim">Universal Ramping 16–19 mm M3 (2207 / 2306 / 2212)</option>
                      <option value="12x12">12×12 mm M2 (1404–1804)</option>
                      <option value="16x16">16×16 mm M3 (2207 / 2306 / 2205)</option>
                      <option value="16x19">16×19 mm M3 (2212 / 2216)</option>
                      <option value="19x25">19×25 mm M3 (2814 / 2826)</option>
                      <option value="25x30">25×30 mm M3 (3536 / 3542)</option>
                    </select>
                  </div>
                  <SliderControl label="Tebal Dinding (Wall)" value={built3d.spec.cfg.wallMm} min={0.8} max={2.4} step={0.2} unit=" mm" onChange={(v) => updateN3d({ wallMm: v })} />
                  <SliderControl label="Tebal Firewall Depan" value={built3d.spec.cfg.firewallMm} min={2.5} max={6.0} step={0.5} unit=" mm" onChange={(v) => updateN3d({ firewallMm: v })} />
                  <SliderControl label="Diameter Nose (0 = Auto)" value={n3dUser.noseDiaMm ?? 0} min={0} max={90} step={1} unit=" mm" onChange={(v) => updateN3d({ noseDiaMm: v })} />
                  <SliderControl label="Diameter Body LE (0 = Auto, bisa ≤ Nose)" value={n3dUser.bodyDiaMm ?? 0} min={0} max={110} step={1} unit=" mm" onChange={(v) => updateN3d({ bodyDiaMm: v })} />
                  <SliderControl label="Panjang Depan Nacelle (LE → Wall Depan)" value={Math.round(built3d.spec.leadMm)} min={18} max={Math.max(120, Math.round(cfg.rootChord * 1.2))} step={1} unit=" mm" onChange={(v) => updatePropulsion({ twinLeadMm: v })} />
                  <SliderControl label="Panjang Belakang Nacelle (LE → Ekor)" value={built3d.spec.cfg.aftFairingMm} min={20} max={Math.max(40, Math.round(built3d.spec.wingChordMm * 1.15))} step={5} unit=" mm" onChange={(v) => updateN3d({ aftFairingMm: v })} />
                  <SliderControl label="Clearance Dudukan Airfoil" value={built3d.spec.cfg.fitClearanceMm} min={0.1} max={1.2} step={0.1} unit=" mm" onChange={(v) => updateN3d({ fitClearanceMm: v })} />
                  <div className="select-row">
                    <label>Ventilasi Pendingin</label>
                    <div className="pill-group" style={{ width: 140 }}>
                      {[0, 2, 4].map((vc) => (
                        <button
                          key={vc}
                          className={`pill-btn ${built3d.spec.cfg.coolingVents === vc ? 'active' : ''}`}
                          onClick={() => updateN3d({ coolingVents: vc })}
                        >
                          {vc === 0 ? 'Off' : `${vc}×`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <SliderControl label="Downthrust Motor" value={built3d.spec.cfg.downthrustDeg} min={-2} max={6} step={0.5} unit="°" onChange={(v) => updateN3d({ downthrustDeg: v })} />
                  <SliderControl label="Out-thrust Motor" value={built3d.spec.cfg.outthrustDeg} min={0} max={5} step={0.5} unit="°" onChange={(v) => updateN3d({ outthrustDeg: v })} />
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', margin: '4px 0 8px', lineHeight: 1.4 }}>
                    Mount: {built3d.spec.mount.label}
                    <br />
                    Motor <strong>{built3d.spec.motor.className}</strong>: Ø{built3d.spec.motor.diaMm}×{built3d.spec.motor.lengthMm} mm vs Nose{' '}
                    <strong>Ø{Number(built3d.spec.noseDiaMm.toFixed(1))} mm</strong> ({built3d.spec.noseDiaMm >= built3d.spec.motor.diaMm ? '+' : ''}{((built3d.spec.noseDiaMm - built3d.spec.motor.diaMm) / 2).toFixed(1)} mm/sisi)
                    <br />
                    {built3d.firewallMount ? (
                      <>
                        Flange rata Ø{Number(built3d.spec.noseDiaMm.toFixed(1))} mm (coakan bawah kotak rounded 10×4 mm) + 3 lidah masuk {built3d.spec.tongueLenMm.toFixed(1)} mm
                        <br />
                        Kunci klik tanpa sekrup: lidah kiri/kanan lentur {built3d.spec.snapArmMm.toFixed(0)} mm berkait {built3d.spec.snapBarbMm.toFixed(1)} mm masuk <strong>lubang kotak</strong> shell (lepas: tekan kedua kait), lidah atas pemandu
                        <br />
                        Sekrup cadangan Ø2 mm kiri/kanan/atas di pangkal lidah (bila kait patah)
                        <br />
                        Ke sayap: {built3d.wingBoltDxMm.length > 0 ? (
                          <>
                            <strong>{built3d.wingBoltDxMm.length}× baut M3 tembus</strong> ({built3d.wingBoltDxMm.map((d) => d.toFixed(0)).join(' & ')} mm di belakang LE), kolbang kepala di atas + kantong mur hex di bawah
                          </>
                        ) : (
                          <>dilem (nacelle terlalu ramping untuk boss baut)</>
                        )}
                        <br />
                        Shell: bawah <strong>slot terbuka 10×20 mm sampai bibir depan</strong> · down/out-thrust pakai ring di baut motor
                        <br />
                        Berat: Shell {(built3d.massG - built3d.firewallMount.massG).toFixed(1)} g + Mount{' '}
                        {built3d.firewallMount.massG.toFixed(1)} g = <strong>~{built3d.massG.toFixed(1)} g</strong> / sisi ({(built3d.massG * 2).toFixed(1)} g ×2 {built3d.spec.cfg.filament.toUpperCase()})
                      </>
                    ) : (
                      <>
                        Estimasi berat: ~{built3d.massG.toFixed(1)} g / sisi ({(built3d.massG * 2).toFixed(1)} g ×2 {built3d.spec.cfg.filament.toUpperCase()})
                      </>
                    )}
                    <br />
                    Nose Ø{Number(built3d.spec.noseDiaMm.toFixed(1))} → Body Ø{Number(built3d.spec.bodyDiaMm.toFixed(1))} mm · Depan {Math.round(built3d.spec.leadMm)} + Belakang {Math.round(built3d.spec.cfg.aftFairingMm)} = {Math.round(built3d.spec.totalLenMm)} mm
                    <br />
                    Orientasi STL: datar di Z=0 (siap cetak tanpa support)
                  </div>
                  {built3d.firewallMount ? (
                    <>
                      <button
                        type="button"
                        className="pill-btn active"
                        style={{ width: '100%', padding: '7px 8px', fontSize: 11, fontWeight: 600 }}
                        onClick={() => downloadPlateStl('all')}
                      >
                        ⬇ STL Lengkap: 2 Shell + 2 Wall Motor (1 File)
                      </button>
                      <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                        <button
                          type="button"
                          className="pill-btn active"
                          style={{ flex: 1, padding: '6px 8px', fontSize: 11 }}
                          onClick={() => downloadPlateStl('left')}
                        >
                          ⬇ STL Kiri (Shell+Wall)
                        </button>
                        <button
                          type="button"
                          className="pill-btn active"
                          style={{ flex: 1, padding: '6px 8px', fontSize: 11 }}
                          onClick={() => downloadPlateStl('right')}
                        >
                          ⬇ STL Kanan (Shell+Wall)
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 4, marginTop: 5 }}>
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ flex: 1, padding: '4px 6px', fontSize: 10 }}
                          onClick={() => downloadNacelleStl(-1)}
                        >
                          Shell Kiri saja
                        </button>
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ flex: 1, padding: '4px 6px', fontSize: 10 }}
                          onClick={() => downloadNacelleStl(1)}
                        >
                          Shell Kanan saja
                        </button>
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ flex: 1, padding: '4px 6px', fontSize: 10, borderColor: '#d97706', color: '#f59e0b' }}
                          onClick={downloadFirewallStl}
                        >
                          Wall Motor saja (×1)
                        </button>
                      </div>
                      <div className="select-row" style={{ marginTop: 7 }}>
                        <label>Preview 3D Mount</label>
                        <div className="pill-group" style={{ width: 175 }}>
                          <button
                            type="button"
                            className={`pill-btn ${!n3dUser.previewExploded ? 'active' : ''}`}
                            onClick={() => updateN3d({ previewExploded: false })}
                          >
                            Terpasang
                          </button>
                          <button
                            type="button"
                            className={`pill-btn ${n3dUser.previewExploded ? 'active' : ''}`}
                            onClick={() => updateN3d({ previewExploded: true })}
                          >
                            Tarik Keluar
                          </button>
                        </div>
                      </div>
                      <div className="select-row" style={{ marginTop: 4 }}>
                        <label>Motor/Prop di 3D</label>
                        <div className="pill-group" style={{ width: 175 }}>
                          <button
                            type="button"
                            className={`pill-btn ${!n3dUser.hideMotorPreview ? 'active' : ''}`}
                            onClick={() => updateN3d({ hideMotorPreview: false })}
                          >
                            Tampil
                          </button>
                          <button
                            type="button"
                            className={`pill-btn ${n3dUser.hideMotorPreview ? 'active' : ''}`}
                            onClick={() => updateN3d({ hideMotorPreview: true })}
                          >
                            Sembunyi
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="pill-btn active"
                        style={{ flex: 1, padding: '6px 8px', fontSize: 11 }}
                        onClick={() => downloadNacelleStl(-1)}
                      >
                        ⬇ STL Nacelle Kiri
                      </button>
                      <button
                        type="button"
                        className="pill-btn active"
                        style={{ flex: 1, padding: '6px 8px', fontSize: 11 }}
                        onClick={() => downloadNacelleStl(1)}
                      >
                        ⬇ STL Nacelle Kanan
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                getBuildStyle(cfg) === 'builtup' && (
                  <div style={{ fontSize: 10.5, opacity: 0.7, margin: '-2px 0 8px' }}>
                    Box ply {n.gap} mm (lebar dalam) mengikuti motor {n.motor.className}: 2 plat crutch samping mengunci ke LE stock &amp; main spar, firewall ber-tab, lantai ventilasi ESC &amp; hatch atas ESC bermagnet di depan LE.
                  </div>
                )
              )}
            </>
          );
        })()}

        {(() => {
          const cowlUser = cfg.propulsion.cowl3d ?? {};
          const cowlOn = Boolean(cowlUser.enabled);
          const updateCowl = (patch: Partial<Cowl3DConfig>) =>
            updatePropulsion({ cowl3d: { ...cowlUser, ...patch } });
          const builtCowl = cowlOn ? buildCowl3D(cfg) : null;
          const slug = cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
          const filTag = (cowlUser.filament ?? DEFAULT_COWL_3D.filament).toLowerCase();
          const downloadCowlStl = () => {
            const buf = generateCowl3DSTL(cfg);
            if (!buf) return;
            const blob = new Blob([buf], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${slug}_${builtCowl?.spec.hasNoseMotor ? 'cowl' : 'nose_cone'}_${filTag}.stl`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          };
          return (
            <div style={{ marginTop: 8, marginBottom: 8 }}>
              <div className="select-row">
                <label>Cowl / Hidung 3D Print</label>
                <div className="pill-group" style={{ width: 175 }}>
                  <button
                    type="button"
                    className={`pill-btn ${!cowlOn ? 'active' : ''}`}
                    onClick={() => updateCowl({ enabled: false })}
                  >
                    Mati
                  </button>
                  <button
                    type="button"
                    className={`pill-btn ${cowlOn ? 'active' : ''}`}
                    onClick={() => updateCowl({ enabled: true })}
                  >
                    Aktif (STL)
                  </button>
                </div>
              </div>
              {cowlOn && builtCowl && (
                <div
                  style={{
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '8px 9px',
                    marginTop: 5,
                  }}
                >
                  <div className="select-row">
                    <label>Filamen</label>
                    <div className="pill-group" style={{ width: 155 }}>
                      {(['pla', 'petg'] as const).map((fil) => (
                        <button
                          key={fil}
                          type="button"
                          className={`pill-btn ${builtCowl.spec.cfg.filament === fil ? 'active' : ''}`}
                          onClick={() => updateCowl({ filament: fil })}
                        >
                          {fil.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <SliderControl
                    label="Tebal Dinding Cowl"
                    value={builtCowl.spec.cfg.wallMm}
                    min={1.0}
                    max={2.6}
                    step={0.2}
                    unit=" mm"
                    onChange={(v) => updateCowl({ wallMm: v })}
                  />
                  <SliderControl
                    label="Panjang Hidung Cowl"
                    value={Math.round(builtCowl.spec.cfg.lengthMm)}
                    min={20}
                    max={120}
                    step={2}
                    unit=" mm"
                    onChange={(v) => updateCowl({ lengthMm: v })}
                  />
                  <SliderControl
                    label="Overlap Sarung Fuselage"
                    value={Math.round(builtCowl.spec.cfg.overlapMm)}
                    min={6}
                    max={26}
                    step={1}
                    unit=" mm"
                    onChange={(v) => updateCowl({ overlapMm: v })}
                  />
                  {builtCowl.spec.hasNoseMotor && (
                    <>
                      <SliderControl
                        label="Lubang Spinner Depan"
                        value={Math.round(builtCowl.spec.spinnerDiaMm)}
                        min={16}
                        max={65}
                        step={1}
                        unit=" mm"
                        onChange={(v) => updateCowl({ spinnerDiaMm: v })}
                      />
                      <div className="select-row">
                        <label>Lubang Cooling Kiri/Kanan</label>
                        <div className="pill-group" style={{ width: 130 }}>
                          <button
                            type="button"
                            className={`pill-btn ${builtCowl.spec.cfg.coolingVents ? 'active' : ''}`}
                            onClick={() => updateCowl({ coolingVents: true })}
                          >
                            Aktif
                          </button>
                          <button
                            type="button"
                            className={`pill-btn ${!builtCowl.spec.cfg.coolingVents ? 'active' : ''}`}
                            onClick={() => updateCowl({ coolingVents: false })}
                          >
                            Mati
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  <div className="select-row" style={{ marginTop: 4 }}>
                    <label>Preview 3D Cowl</label>
                    <div className="pill-group" style={{ width: 175 }}>
                      <button
                        type="button"
                        className={`pill-btn ${!builtCowl.spec.cfg.previewExploded ? 'active' : ''}`}
                        onClick={() => updateCowl({ previewExploded: false })}
                      >
                        Terpasang
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${builtCowl.spec.cfg.previewExploded ? 'active' : ''}`}
                        onClick={() => updateCowl({ previewExploded: true })}
                      >
                        Tarik Depan
                      </button>
                    </div>
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', margin: '6px 0 7px', lineHeight: 1.4 }}>
                    Mode: <strong>{builtCowl.spec.hasNoseMotor ? 'Cowl Motor Depan' : 'Nose Cone Tertutup (Twin)'}</strong>
                    <br />
                    Ukuran belakang: {builtCowl.spec.rearWidthMm.toFixed(1)} × {builtCowl.spec.rearHeightMm.toFixed(1)} mm · Panjang total{' '}
                    <strong>{builtCowl.spec.totalLenMm.toFixed(1)} mm</strong>
                    <br />
                    Estimasi berat: <strong>~{builtCowl.massG.toFixed(1)} g</strong> ({builtCowl.spec.cfg.filament.toUpperCase()}) · Datar Z=0 tanpa support
                  </div>
                  <button
                    type="button"
                    className="pill-btn active"
                    style={{ width: '100%', padding: '7px 8px', fontSize: 11, fontWeight: 600 }}
                    onClick={downloadCowlStl}
                  >
                    ⬇ STL {builtCowl.spec.hasNoseMotor ? 'Cowl Hidung' : 'Nose Cone'} 3D Print
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {cfg.propulsion.mode !== 'edf' && (
          <div className="select-row">
            <label>Seri Motor (Real-Scale)</label>
            <select
              className="cad-select"
              value={cfg.propulsion.motorPreset ?? 'auto'}
              onChange={(e) => {
                const id = e.target.value as MotorPresetId;
                const spec = getMotorPresetSpec(id);
                if (spec) {
                  updatePropulsion({
                    motorPreset: id,
                    motorWeightG: spec.weightG,
                    motorThrustG: spec.thrustG,
                  });
                } else {
                  updatePropulsion({ motorPreset: 'auto' });
                }
              }}
            >
              <option value="auto">Auto (dari berat motor)</option>
              {MOTOR_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <SliderControl label="Berat Motor / EDF (per unit)" value={cfg.propulsion.motorWeightG} min={10} max={260} step={2} unit=" g" onChange={(v) => updatePropulsion({ motorWeightG: v })} />
        {cfg.propulsion.mode !== 'edf' && (() => {
          const m = getMotorSize(cfg.propulsion.motorWeightG, cfg.propulsion.motorPreset);
          return (
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', margin: '-2px 0 8px' }}>
              Motor aktif: <strong>{m.className}</strong> • Ø{m.diaMm}×{m.lengthMm} mm • mount {m.mount.spacingA}×{m.mount.spacingB} mm {m.mount.screw}
            </div>
          );
        })()}
        <SliderControl label="Thrust Maks (per unit)" value={cfg.propulsion.motorThrustG} min={250} max={2800} step={50} unit=" g" onChange={(v) => updatePropulsion({ motorThrustG: v })} />
      </div>

      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">{isTaillessWing(cfg.planeType) ? 'Sirip Tengah (Fin)' : 'Empennage (Ekor / Fin)'}</span>
          {/* A flying wing has no horizontal tail: show a quick toggle for the centre fin instead */}
          {isTaillessWing(cfg.planeType) ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={cfg.vStabHeight > 20}
                onChange={(e) => {
                  if (e.target.checked) {
                    const h = Math.round(Math.max(95, cfg.wingspan * 0.1));
                    const r = cfg.vStabRoot > 20 ? cfg.vStabRoot : Math.round(Math.min(180, Math.max(90, cfg.fuseLength * 0.34)));
                    const t = cfg.vStabTip > 15 ? Math.min(r, cfg.vStabTip) : Math.round(r * 0.52);
                    updateConfig({ vStabHeight: h, vStabRoot: r, vStabTip: t });
                  } else {
                    updateConfig({ vStabHeight: 0 });
                  }
                }}
                style={{ accentColor: '#e47e25' }}
              />
              Aktif
            </label>
          ) : (
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
              <input type="checkbox" checked={cfg.hasTail} onChange={(e) => updateConfig({ hasTail: e.target.checked })} style={{ accentColor: '#e47e25' }} />
              H-Stab
            </label>
          )}
        </div>
        {cfg.hasTail && (
          <>
            {!cfg.hasTwinBoom && (
              <div className="select-row">
                <label>Tipe Ekor</label>
                <div className="pill-group" style={{ width: 178 }}>
                  {([
                    ['conventional', 'CONV'],
                    ['t_tail', 'T-TAIL'],
                    ['v_tail', 'V-TAIL'],
                  ] as const).map(([tt, lbl]) => (
                    <button
                      key={tt}
                      className={`pill-btn ${getTailType(cfg) === tt ? 'active' : ''}`}
                      onClick={() => updateConfig({ tailType: tt })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <SliderControl label={getTailType(cfg) === 'v_tail' ? 'V-Tail Span (Proyeksi)' : 'H-Stab Span'} value={cfg.hStabSpan} min={160} max={750} step={10} unit=" mm" onChange={(v) => updateConfig({ hStabSpan: v })} />
            <SliderControl label={getTailType(cfg) === 'v_tail' ? 'V-Tail Chord' : 'H-Stab Chord'} value={cfg.hStabChord} min={60} max={240} step={5} unit=" mm" onChange={(v) => updateConfig({ hStabChord: v })} />
            <SliderControl label="Sweep / Kemiringan H-Stab" value={cfg.hStabSweepDeg ?? 0} min={-15} max={35} step={1} unit="°" onChange={(v) => updateConfig({ hStabSweepDeg: v })} />
            <SliderControl label="Rounded / Oval H-Stab" value={cfg.hStabRoundPct ?? 22} min={0} max={100} step={5} unit="%" onChange={(v) => updateConfig({ hStabRoundPct: v })} />
            <SliderControl label="Lebar Chord Elevator" value={cfg.elevatorChordPct ?? 30} min={20} max={55} step={1} unit="% C" onChange={(v) => updateConfig({ elevatorChordPct: v })} />
            <SliderControl label="Rounded / Oval Elevator" value={cfg.elevatorTeRoundPct ?? 0} min={0} max={100} step={5} unit="%" onChange={(v) => updateConfig({ elevatorTeRoundPct: v })} />
            {getTailType(cfg) === 'v_tail' && (
              <SliderControl label="Sudut V-Tail" value={getVTailAngleDeg(cfg)} min={20} max={55} step={1} unit="°" onChange={(v) => updateConfig({ vTailAngleDeg: v })} />
            )}
          </>
        )}
        {isTaillessWing(cfg.planeType) ? (
          cfg.vStabHeight > 20 && (
            <>
              <div className="select-row">
                <label>Ujung Sirip</label>
                <div className="pill-group" style={{ width: 175 }}>
                  {(['rounded', 'square'] as const).map((st) => (
                    <button
                      key={st}
                      className={`pill-btn ${(cfg.vStabTipStyle ?? 'rounded') === st ? 'active' : ''}`}
                      onClick={() => updateConfig({ vStabTipStyle: st })}
                    >
                      {st === 'rounded' ? 'ROUNDED' : 'SQUARE'}
                    </button>
                  ))}
                </div>
              </div>
              <SliderControl label="Tinggi Sirip" value={cfg.vStabHeight} min={40} max={280} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabHeight: v })} />
              <SliderControl
                label="Root Chord"
                value={cfg.vStabRoot > 20 ? cfg.vStabRoot : 140}
                min={50}
                max={280}
                step={5}
                unit=" mm"
                onChange={(v) => updateConfig({ vStabRoot: v, vStabTip: Math.min(v, getEffectiveVStabTip(cfg)) })}
              />
              <SliderControl
                label="Tip Chord"
                value={getEffectiveVStabTip(cfg)}
                min={25}
                max={Math.max(30, cfg.vStabRoot)}
                step={5}
                unit=" mm"
                onChange={(v) => updateConfig({ vStabTip: Math.min(cfg.vStabRoot, v) })}
              />
              <SliderControl
                label="Sweep Sirip"
                value={getFinSweepDeg(cfg)}
                min={0}
                max={42}
                step={1}
                unit="°"
                onChange={(v) => updateConfig({ vStabSweepDeg: v })}
              />
              <SliderControl
                label="Maju dari Ujung Pod"
                value={cfg.vStabOffsetMm ?? 0}
                min={0}
                max={Math.max(40, Math.round(cfg.fuseLength * 0.35))}
                step={5}
                unit=" mm"
                onChange={(v) => updateConfig({ vStabOffsetMm: v })}
              />
              <div className="select-row">
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={cfg.vStabRudder ?? true}
                    onChange={(e) => updateConfig({ vStabRudder: e.target.checked })}
                    style={{ accentColor: '#e47e25' }}
                  />
                  Rudder Aktif (Engsel Lurus)
                </label>
              </div>
              {(cfg.vStabRudder ?? true) && (
                <SliderControl
                  label="Lebar Rudder"
                  value={cfg.vStabRudderPct ?? 32}
                  min={20}
                  max={45}
                  step={1}
                  unit="% C"
                  onChange={(v) => updateConfig({ vStabRudderPct: v })}
                />
              )}
            </>
          )
        ) : (
          getTailType(cfg) !== 'v_tail' && (
            <>
              <SliderControl label="V-Stab / Fin Height" value={cfg.vStabHeight} min={0} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabHeight: v })} />
              {cfg.vStabHeight > 0 && (
                <>
                  <SliderControl label="V-Stab Root Chord" value={cfg.vStabRoot} min={50} max={300} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabRoot: v })} />
                  <SliderControl label="V-Stab Tip Chord" value={getEffectiveVStabTip(cfg)} min={25} max={Math.max(30, cfg.vStabRoot)} step={5} unit=" mm" onChange={(v) => updateConfig({ vStabTip: Math.min(cfg.vStabRoot, v) })} />
                  <SliderControl label="Sweep / Kemiringan Fin" value={getFinSweepDeg(cfg)} min={-10} max={40} step={1} unit="°" onChange={(v) => updateConfig({ vStabSweepDeg: v })} />
                  <SliderControl label="Rounded / Oval Fin" value={cfg.vStabRoundPct ?? 28} min={0} max={100} step={5} unit="%" onChange={(v) => updateConfig({ vStabRoundPct: v })} />
                  <SliderControl label="Lebar Chord Rudder" value={cfg.vStabRudderPct ?? 35} min={20} max={60} step={1} unit="% C" onChange={(v) => updateConfig({ vStabRudderPct: v })} />
                  <SliderControl label="Sudut / Kemiringan Rudder" value={cfg.rudderAngleDeg ?? 0} min={-15} max={25} step={1} unit="°" onChange={(v) => updateConfig({ rudderAngleDeg: v })} />
                  <SliderControl label="Rudder Top (Tip) Rounded" value={cfg.rudderTopRoundPct ?? cfg.rudderTeRoundPct ?? 0} min={0} max={100} step={5} unit="%" onChange={(v) => updateConfig({ rudderTopRoundPct: v })} />
                  <SliderControl label="Rudder Bottom (Root) Rounded" value={cfg.rudderBotRoundPct ?? cfg.rudderTeRoundPct ?? 0} min={0} max={100} step={5} unit="%" onChange={(v) => updateConfig({ rudderBotRoundPct: v })} />
                </>
              )}
            </>
          )
        )}
      </div>
    </>
  );
};
