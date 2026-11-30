import { create } from 'zustand';
import type {
  BatteryConfig,
  ControlSurfaceConfig,
  ElectronicsConfig,
  MaterialAssignment,
  PlaneConfig,
  PlaneType,
  PropulsionConfig,
  SimulationConfig,
  SparConfig,
  ThemeMode,
  ViewportDisplayMode,
} from '../core/types';
import { PLANE_PRESETS } from './presets';

export type CameraView = 'iso' | 'top' | 'front' | 'right' | 'rear';
export type WorkspaceTab = '3d' | 'template';
export type InspectorTab = 'airframe' | 'wing' | 'fuselage' | 'battery' | 'sim';

interface PlaneStore {
  config: PlaneConfig;
  workspaceTab: WorkspaceTab;
  inspectorTab: InspectorTab;
  displayMode: ViewportDisplayMode;
  theme: ThemeMode;
  isOrtho: boolean;
  autoRotate: boolean;
  showCG: boolean;
  showGrid: boolean;
  showBattery: boolean;
  showElectronics: boolean;
  cameraCommand: { view: CameraView; seq: number; dir?: [number, number, number] };

  setWorkspaceTab: (tab: WorkspaceTab) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setDisplayMode: (mode: ViewportDisplayMode) => void;
  toggleTheme: () => void;
  toggleOrtho: () => void;
  toggleAutoRotate: () => void;
  setShowCG: (v: boolean) => void;
  setShowGrid: (v: boolean) => void;
  setShowBattery: (v: boolean) => void;
  setShowElectronics: (v: boolean) => void;
  triggerCameraView: (view: CameraView) => void;
  /** Point the camera from an arbitrary world direction (used by the ViewCube faces/edges/corners). */
  triggerCameraDirection: (dir: [number, number, number]) => void;

  loadPreset: (type: PlaneType) => void;
  scaleAircraft: (factor: number) => void;
  updateConfig: (patch: Partial<PlaneConfig>) => void;
  updateControlSurface: (patch: Partial<ControlSurfaceConfig>) => void;
  updateElectronics: (patch: Partial<ElectronicsConfig>) => void;
  updateMaterials: (patch: Partial<MaterialAssignment>) => void;
  updateBattery: (patch: Partial<BatteryConfig>) => void;
  updatePropulsion: (patch: Partial<PropulsionConfig>) => void;
  updateSim: (patch: Partial<SimulationConfig>) => void;

  updateSpar: (id: string, patch: Partial<SparConfig>) => void;
  addSpar: () => void;
  removeSpar: (id: string) => void;

  importJSON: (jsonStr: string) => boolean;
}

function cloneConfig(cfg: PlaneConfig): PlaneConfig {
  return JSON.parse(JSON.stringify(cfg));
}

export const usePlaneStore = create<PlaneStore>((set) => ({
  config: cloneConfig(PLANE_PRESETS.trainer.config),
  workspaceTab: '3d',
  inspectorTab: 'airframe',
  displayMode: 'xray',
  theme: 'dark',
  isOrtho: false,
  autoRotate: false,
  showCG: true,
  showGrid: true,
  showBattery: true,
  showElectronics: true,
  cameraCommand: { view: 'iso', seq: 0 },

  setWorkspaceTab: (workspaceTab) => set({ workspaceTab }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setDisplayMode: (displayMode) => set({ displayMode }),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
  toggleOrtho: () => set((s) => ({ isOrtho: !s.isOrtho })),
  toggleAutoRotate: () => set((s) => ({ autoRotate: !s.autoRotate })),
  setShowCG: (showCG) => set({ showCG }),
  setShowGrid: (showGrid) => set({ showGrid }),
  setShowBattery: (showBattery) => set({ showBattery }),
  setShowElectronics: (showElectronics) => set({ showElectronics }),
  triggerCameraView: (view) =>
    set((s) => ({ cameraCommand: { view, seq: s.cameraCommand.seq + 1 }, autoRotate: false })),
  triggerCameraDirection: (dir) =>
    set((s) => ({
      cameraCommand: { view: s.cameraCommand.view, seq: s.cameraCommand.seq + 1, dir },
      autoRotate: false,
    })),

  loadPreset: (type) =>
    set((s) => ({
      config: cloneConfig(PLANE_PRESETS[type].config),
      cameraCommand: { view: 'iso', seq: s.cameraCommand.seq + 1 },
    })),

  scaleAircraft: (factor) =>
    set((s) => {
      const f = Math.max(0.5, Math.min(2.2, factor));
      const c = s.config;
      const sc = (v: number, min = 10, max = 3000) => Math.round(Math.max(min, Math.min(max, v * f)));
      return {
        config: {
          ...c,
          wingspan: sc(c.wingspan, 450, 2800),
          rootChord: sc(c.rootChord, 80, 600),
          tipChord: sc(c.tipChord, 50, 420),
          sweepMm: Math.round(c.sweepMm * f),
          wingOffsetX: sc(c.wingOffsetX, 40, 700),
          wingletHeight: sc(c.wingletHeight, 30, 240),
          fuseLength: sc(c.fuseLength, 280, 2000),
          fuseWidth: sc(c.fuseWidth, 44, 240),
          fuseHeight: sc(c.fuseHeight, 44, 240),
          noseLength: sc(c.noseLength, 60, 460),
          hStabSpan: c.hasTail ? sc(c.hStabSpan, 140, 900) : 0,
          hStabChord: c.hasTail ? sc(c.hStabChord, 50, 280) : 0,
          vStabHeight: c.vStabHeight > 0 ? sc(c.vStabHeight, 40, 340) : 0,
          vStabRoot: c.vStabRoot > 0 ? sc(c.vStabRoot, 40, 320) : 0,
          vStabTip: c.vStabTip > 0 ? sc(c.vStabTip, 25, 220) : 0,
          battery: {
            ...c.battery,
            posX: sc(c.battery.posX, 40, 1400),
          },
          electronics: {
            ...c.electronics,
            tailServos: { ...c.electronics.tailServos, posX: sc(c.electronics.tailServos.posX, 50, 1500) },
            esc: { ...c.electronics.esc, posX: sc(c.electronics.esc.posX, 30, 1400) },
            vtx: { ...c.electronics.vtx, posX: sc(c.electronics.vtx.posX, 40, 1400) },
            fpvCam: { ...c.electronics.fpvCam, posX: sc(c.electronics.fpvCam.posX, 20, 600) },
          },
        },
        cameraCommand: { view: 'iso', seq: s.cameraCommand.seq + 1 },
      };
    }),

  updateConfig: (patch) =>
    set((s) => ({ config: { ...s.config, ...patch } })),

  updateControlSurface: (patch) =>
    set((s) => ({
      config: { ...s.config, controlSurface: { ...s.config.controlSurface, ...patch } },
    })),

  updateElectronics: (patch) =>
    set((s) => ({
      config: { ...s.config, electronics: { ...s.config.electronics, ...patch } },
    })),

  updateMaterials: (patch) =>
    set((s) => ({
      config: { ...s.config, materials: { ...s.config.materials, ...patch } },
    })),

  updateBattery: (patch) =>
    set((s) => ({
      config: { ...s.config, battery: { ...s.config.battery, ...patch } },
    })),

  updatePropulsion: (patch) =>
    set((s) => ({
      config: { ...s.config, propulsion: { ...s.config.propulsion, ...patch } },
    })),

  updateSim: (patch) =>
    set((s) => ({
      config: { ...s.config, sim: { ...s.config.sim, ...patch } },
    })),

  updateSpar: (id, patch) =>
    set((s) => ({
      config: {
        ...s.config,
        spars: s.config.spars.map((sp) => (sp.id === id ? { ...sp, ...patch } : sp)),
      },
    })),

  addSpar: () =>
    set((s) => {
      if (s.config.spars.length >= 3) return s;
      const idx = s.config.spars.length + 1;
      const newSpar: SparConfig = {
        id: `spar_${Date.now()}`,
        name: `Spar #${idx}`,
        enabled: true,
        posPercent: Math.min(72, 20 + idx * 18),
        shape: 'round',
        sizeMm: 5,
        heightMm: 5,
        material: 'carbon_tube',
      };
      return { config: { ...s.config, spars: [...s.config.spars, newSpar] } };
    }),

  removeSpar: (id) =>
    set((s) => ({
      config: { ...s.config, spars: s.config.spars.filter((sp) => sp.id !== id) },
    })),

  importJSON: (jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr) as PlaneConfig;
      if (!parsed.wingspan || !parsed.planeType) return false;
      const base = cloneConfig(PLANE_PRESETS[parsed.planeType]?.config ?? PLANE_PRESETS.trainer.config);
      set({
        config: {
          ...base,
          ...parsed,
          controlSurface: { ...base.controlSurface, ...(parsed.controlSurface ?? {}) },
          electronics: { ...base.electronics, ...(parsed.electronics ?? {}) },
        },
      });
      return true;
    } catch {
      return false;
    }
  },
}));
