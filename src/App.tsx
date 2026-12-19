import React, { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Boxes,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  FolderOpen,
  Layers,
  Menu,
  Moon,
  Save,
  Sliders,
  Sun,
  X,
} from 'lucide-react';
import { usePlaneStore } from './store/usePlaneStore';
import { computeWeightAndBalance } from './core/aero/weightAndBalance';
import { solveWingStress } from './core/structure/wingStress';
import { solveAerodynamics } from './core/aero/aerodynamics';
import { buildAircraftMeshes } from './core/geometry/aircraftGeometry';
import { Viewport3D } from './components/viewport3d/Viewport3D';
import { InspectorPanel } from './components/inspector/InspectorPanel';
import { StartScreen } from './components/StartScreen';
import { usePlanLock } from './components/PlanLock';
// Template view + exporters are loaded on first use, keeping the initial bundle lean
const Template2DView = lazy(() =>
  import('./components/template2d/Template2DView').then((m) => ({ default: m.Template2DView }))
);

function downloadFile(data: BlobPart, filename: string, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const {
    config,
    workspaceTab,
    displayMode,
    theme,
    studioMode,
    setWorkspaceTab,
    toggleTheme,
    toggleStudioMode,
    updateConfig,
    importJSON,
    startOpen,
    setStartOpen,
  } = usePlaneStore();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const notify = (msg: string) => {
    setToastMsg(msg);
  };
  // Plan downloads ask for a friend's download code (counted by the server) or the owner's password
  const planLock = usePlanLock(notify);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Defer heavy 3D mesh & physics rebuilds while dragging sliders so input response stays silky 60fps
  const deferredConfig = useDeferredValue(config);
  const wb = useMemo(() => computeWeightAndBalance(deferredConfig), [deferredConfig]);
  const stress = useMemo(() => solveWingStress(deferredConfig, wb), [deferredConfig, wb]);
  const aero = useMemo(() => solveAerodynamics(deferredConfig, wb), [deferredConfig, wb]);

  const applyFlex = displayMode === 'stress' && deferredConfig.sim.showWingFlex;
  const meshes = useMemo(
    () => buildAircraftMeshes(deferredConfig, stress, applyFlex),
    [deferredConfig, stress, applyFlex]
  );

  useEffect(() => {
    return () => {
      meshes.wingSkin.dispose();
      meshes.winglets?.dispose();
      meshes.fuseSkin.dispose();
      meshes.tailSkin?.dispose();
      meshes.tailRibs?.dispose();
      meshes.vStab?.dispose();
      meshes.booms?.dispose();
      meshes.struts?.dispose();
      for (const m of meshes.partMeshes) m.geometry.dispose();
      for (const m of meshes.stickMeshes) m.geometry.dispose();
    };
  }, [meshes]);

  const slug = config.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'rc-plane';

  const handleExportSVG = async () => {
    const { generateTemplateSVG } = await import('./core/exporters/svgExporter');
    const { svg } = generateTemplateSVG(config, false);
    downloadFile(svg, `${slug}-template-1to1.svg`, 'image/svg+xml');
    notify('SVG Template 1:1 berhasil diunduh!');
  };

  const handleExportPDF = async () => {
    try {
      const { generateTiledA4PDF } = await import('./core/exporters/pdfTiledExporter');
      const pdfBytes = await generateTiledA4PDF(config);
      downloadFile(pdfBytes.buffer as ArrayBuffer, `${slug}-A4-tiled-1to1.pdf`, 'application/pdf');
      notify('Multi-Page A4 Tiled PDF (1:1) siap dicetak!');
    } catch (err) {
      console.error(err);
      notify('Gagal membuat PDF A4.');
    }
  };

  const handleExportPlanPDF = async () => {
    try {
      const { generatePlanOverviewPDF } = await import('./core/exporters/planSvgExporter');
      const pdfBytes = await generatePlanOverviewPDF(config, wb);
      downloadFile(pdfBytes.buffer as ArrayBuffer, `${slug}-top-plan-blueprint.pdf`, 'application/pdf');
      notify('Top-View Plan Blueprint PDF berhasil diunduh!');
    } catch (err) {
      console.error(err);
      notify('Gagal membuat Plan PDF.');
    }
  };

  const handleExportManualPDF = async () => {
    try {
      const { generateBuildManualPDF } = await import('./core/exporters/buildManualPdfExporter');
      const pdfBytes = await generateBuildManualPDF(config, wb);
      downloadFile(pdfBytes.buffer as ArrayBuffer, `${slug}-buku-panduan-rakit.pdf`, 'application/pdf');
      notify('Buku Panduan Rakit PDF (4 halaman) berhasil diunduh!');
    } catch (err) {
      console.error(err);
      notify('Gagal membuat Buku Panduan PDF.');
    }
  };

  const handleExportDXF = async () => {
    const { generateFusionDXF } = await import('./core/exporters/dxfExporter');
    const dxf = generateFusionDXF(config);
    downloadFile(dxf, `${slug}-fusion360-layers.dxf`, 'application/dxf');
    notify('DXF (layer Polyfoam/Plywood/Balsa/Spar) siap Insert ke Fusion 360!');
  };

  const handleExportSTL = async () => {
    const mode = displayMode === 'skeleton' ? 'skeleton' : 'full';
    const { generateBinarySTL } = await import('./core/exporters/stlExporter');
    const stlBuf = generateBinarySTL(config, meshes, mode);
    downloadFile(stlBuf, `${slug}-${mode}.stl`, 'model/stl');
    notify(`Binary STL (${mode === 'skeleton' ? 'Skeleton' : 'Full Assembly'}) berhasil diekspor!`);
  };

  const handleExportSTEP = async () => {
    notify('Membuat STEP…');
    const { generateStep } = await import('./core/exporters/stepExporter');
    const file = `${slug}-assembly.step`;
    const { text, stats } = generateStep(config, file);
    downloadFile(text, file, 'model/step');
    notify(`STEP assembly: ${stats.components} komponen, ${stats.instances} instance — buka di Fusion 360 (Upload / Open).`);
  };

  // Ctrl/⌘+S → save the active design, or save the current one under its toolbar name
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const st = usePlaneStore.getState();
        if (st.saveDesign()) notify(`Desain "${st.config.name}" tersimpan.`);
        else notify(`Disimpan sebagai desain baru "${st.saveDesignAs(st.config.name).name}".`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSaveJSON = () => {
    downloadFile(JSON.stringify(config, null, 2), `${slug}.aerocad.json`, 'application/json');
    notify('Desain pesawat disimpan (.aerocad.json).');
  };

  const handleLoadJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ok = importJSON(String(reader.result || ''));
      notify(ok ? `Desain "${file.name}" berhasil dimuat!` : 'Format file JSON tidak valid.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const cgClass =
    wb.cgStatus === 'SAFE' ? 'safe' : wb.cgStatus === 'NOSE_HEAVY' ? 'warn' : 'danger';
  const sfClass =
    stress.status === 'SAFE' ? 'safe' : stress.status === 'CAUTION' ? 'warn' : 'danger';

  return (
    <div className="app-shell" data-theme={theme}>
      {/* TOP FUSION-STYLE CAD TOOLBAR */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            className="btn btn-icon-only mobile-menu-btn"
            onClick={() => setSidebarOpen((o) => !o)}
            aria-label="Toggle Parameter Panel"
          >
            {sidebarOpen ? <X size={15} /> : <Menu size={15} />}
          </button>
          <div className="brand-mark">AC</div>
          <div className="brand-title">
            <h1>AeroCAD</h1>
            <input
              className="plane-name-input"
              value={config.name}
              onChange={(e) => updateConfig({ name: e.target.value })}
              aria-label="Nama Desain Pesawat"
            />
          </div>
          <button className="btn" onClick={() => setStartOpen(true)} title="Buat desain baru dari base model, atau buka desain tersimpan">
            <FilePlus2 size={13} /> <span className="btn-label">Desain</span>
          </button>
        </div>

        <div className="topbar-center">
          <div className="segmented">
            <button
              className={`seg-btn ${workspaceTab === '3d' ? 'active' : ''}`}
              onClick={() => setWorkspaceTab('3d')}
            >
              <Box size={13} /> <span className="btn-label">3D CAD Viewport</span><span className="btn-label-short">3D</span>
            </button>
            <button
              className={`seg-btn ${workspaceTab === 'template' ? 'active' : ''}`}
              onClick={() => setWorkspaceTab('template')}
            >
              <Layers size={13} /> <span className="btn-label">Plan & Template 1:1</span><span className="btn-label-short">Plan 1:1</span>
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={handleLoadJSON}
          />
          <a
            href="/aerocad-rc-source.tar.gz"
            download="aerocad-rc-source.tar.gz"
            className="btn btn-source"
            style={{ textDecoration: 'none' }}
            title="Download Full Source Code Project (.tar.gz) untuk Laptop / GitHub / Vercel"
          >
            <Download size={13} /> <span className="btn-label">Source Code</span>
          </a>
          <button
            className={`btn ${studioMode ? 'btn-primary' : ''}`}
            onClick={toggleStudioMode}
            title="Mode Studio Desainer: outliner komponen, parameter mikro & test kinematik"
          >
            <Sliders size={13} /> <span className="btn-label">Studio</span>
          </button>
          <button
            className="btn btn-icon-only"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch ke Light Mode' : 'Switch ke Dark Mode'}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button className="btn btn-icon-only" onClick={handleSaveJSON} title="Export desain ke file .aerocad.json (backup / pindah perangkat)">
            <Save size={14} />
          </button>
          <button
            className="btn btn-icon-only"
            onClick={() => fileInputRef.current?.click()}
            title="Import desain dari file .aerocad.json"
          >
            <FolderOpen size={14} />
          </button>
          <button className="btn" onClick={planLock.guard(handleExportPDF)} title="Download Multi-Page A4 1:1 Tiled PDF">
            <FileText size={13} /> <span className="btn-label">PDF A4</span>
          </button>
          <button className="btn" onClick={planLock.guard(handleExportDXF)} title="Export DXF Sketch (Insert DXF di Fusion 360)">
            <FileCode2 size={13} /> <span className="btn-label">DXF Fusion</span>
          </button>
          <button className="btn" onClick={planLock.guard(handleExportSTEP)} title="Export STEP assembly (solid B-rep per part, bisa diedit di Fusion 360)">
            <Boxes size={13} /> <span className="btn-label">STEP</span>
          </button>
          <button className="btn btn-primary" onClick={planLock.guard(handleExportSTL)} title="Export 3D Binary STL">
            <Download size={13} /> STL
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE SPLIT */}
      <div className="workspace-body">
        <InspectorPanel
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          wb={wb}
          stress={stress}
          aero={aero}
          onNotify={notify}
        />

        <main className="main-stage" onClick={() => sidebarOpen && setSidebarOpen(false)}>
          {workspaceTab === '3d' ? (
            <Viewport3D meshes={meshes} wb={wb} stress={stress} aero={aero} />
          ) : (
            <Suspense fallback={<div className="template-loading">Memuat template…</div>}>
              <Template2DView
                wb={wb}
                onExportSVG={planLock.guard(handleExportSVG)}
                onExportPDF={planLock.guard(handleExportPDF)}
                onExportPlanPDF={planLock.guard(handleExportPlanPDF)}
                onExportManualPDF={planLock.guard(handleExportManualPDF)}
                onExportDXF={planLock.guard(handleExportDXF)}
              />
            </Suspense>
          )}

          {/* LIVE ENGINEERING TELEMETRY FOOTER */}
          <footer className="telemetry-bar">
            <div className="telemetry-items">
              <span className="t-item">
                WS <strong>{config.wingspan}mm</strong>
              </span>
              <span className="t-item">
                Area <strong>{wb.wingAreaDm2.toFixed(1)} dm²</strong>
              </span>
              <span className="t-item">
                AUW <strong>{Math.round(wb.totalMassG)}g</strong>
              </span>
              <span className="t-item">
                CG{' '}
                <span className={`t-badge ${cgClass}`}>
                  {wb.actualCgPercentMac.toFixed(1)}% MAC ({wb.cgStatus.replace('_', ' ')})
                </span>
              </span>
              <span className="t-item">
                Struktur ({config.sim.gLoad}G){' '}
                <span className={`t-badge ${sfClass}`}>SF {stress.minSafetyFactor.toFixed(1)}×</span>
              </span>
              <span className="t-item">
                Vstall <strong>{aero.stallSpeedKmh.toFixed(0)} km/h</strong>
              </span>
              <span className="t-item">
                L/D <strong>{aero.glideRatioLD.toFixed(1)}</strong>
              </span>
              <span className="t-item">
                Flight <strong>~{wb.estFlightTimeMin.toFixed(0)} min</strong>
              </span>
            </div>
          </footer>
        </main>
      </div>

      {startOpen && <StartScreen />}
      {toastMsg && <div className="toast">{toastMsg}</div>}
      {planLock.dialog}
    </div>
  );
}
