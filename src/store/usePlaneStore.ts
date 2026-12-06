import { create } from 'zustand';
import type {
  BatteryConfig,
  BuildStyle,
  ControlSurfaceConfig,
  ElectronicsConfig,
  MaterialAssignment,
  PartOverride,
  PlaneConfig,
  PlaneType,
  PropulsionConfig,
  SimulationConfig,
  SketchSheet,
  SparConfig,
  ThemeMode,
  ViewportDisplayMode,
} from '../core/types';
import { DEFAULT_PRESET_TYPE, PLANE_PRESETS, WING_VARIANTS, type WingVariantId } from './presets';
import { applyBuildStyle, getBuildStyle } from '../core/buildStyle';
import { overrideKey } from '../core/parts/structuralParts';
import { balanceBattery } from '../core/balance';
import { keepWingPanels } from '../core/geometry/panelLock';

export type CameraView = 'iso' | 'top' | 'front' | 'right' | 'rear';
export type WorkspaceTab = '3d' | 'template';
export type InspectorTab = 'airframe' | 'wing' | 'fuselage' | 'battery' | 'sim' | 'studio';

interface PlaneStore {
  config: PlaneConfig;
  workspaceTab: WorkspaceTab;
  inspectorTab: InspectorTab;
  displayMode: ViewportDisplayMode;
  theme: ThemeMode;
  studioMode: boolean;
  isOrtho: boolean;
  autoRotate: boolean;
  showCG: boolean;
  showGrid: boolean;
  showBattery: boolean;
  showElectronics: boolean;
  /** Currently clicked element in the 3D viewport: StructuralPart.id, 'spar:<id>', or 'battery'. */
  selectedPartId: string | null;
  /** 3D viewport-only hidden component IDs (StructuralPart.id, 'stick:<id>', 'spar:<id>', 'skin:*'). */
  hiddenPartIds: string[];
  /** Live 3D control surface deflection (-1..+1 for roll, pitch, yaw). */
  controlInput: { roll: number; pitch: number; yaw: number; flap: number };
  cameraCommand: { view: CameraView; seq: number; dir?: [number, number, number] };
  /** 3D viewport is in "drag a box to sketch" mode (orbit disabled). */
  sketchPick: boolean;
  /** Sketch sheet open in the 2D editor (a working copy; saved into config.sketches on save). */
  sketchDraft: SketchSheet | null;

  setSketchPick: (on: boolean) => void;
  openSketch: (sheet: SketchSheet) => void;
  closeSketch: () => void;
  /** Insert or replace a sheet in config.sketches and close the editor. */
  saveSketch: (sheet: SketchSheet) => void;
  deleteSketch: (id: string) => void;

  setWorkspaceTab: (tab: WorkspaceTab) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setDisplayMode: (mode: ViewportDisplayMode) => void;
  toggleStudioMode: () => void;
  setStudioMode: (on: boolean) => void;
  toggleTheme: () => void;
  toggleOrtho: () => void;
  toggleAutoRotate: () => void;
  setShowCG: (v: boolean) => void;
  setShowGrid: (v: boolean) => void;
  setShowBattery: (v: boolean) => void;
  setShowElectronics: (v: boolean) => void;
  setSelectedPartId: (id: string | null) => void;
  togglePartHidden: (id: string) => void;
  setPartsHidden: (ids: string[], hidden: boolean) => void;
  showAllParts: () => void;
  setControlInput: (patch: Partial<{ roll: number; pitch: number; yaw: number; flap: number }>) => void;
  resetControlInput: () => void;
  setPartOverride: (partId: string, patch: Partial<PartOverride>) => void;
  clearPartOverride: (partId: string) => void;
  triggerCameraView: (view: CameraView) => void;
  /** Point the camera from an arbitrary world direction (used by the ViewCube faces/edges/corners). */
  triggerCameraDirection: (dir: [number, number, number]) => void;

  loadPreset: (type: PlaneType) => void;
  /** "Mulai desain" screen (pick a base model + material, or open a saved design) is showing. */
  startOpen: boolean;
  setStartOpen: (open: boolean) => void;
  /** Start a new design from a base model in a material style, saved under `name` right away. */
  newDesign: (type: PlaneType, style: BuildStyle, name: string) => SavedDesign;
  /** Throw away the customisation: back to the base model's values (same material, name and saved slot). */
  resetToBase: () => void;
  /** Flying wing: replace the wing and pod with a starting variant (keeps name, material and saved slot). */
  applyWingVariant: (id: WingVariantId) => void;
  /** Save a copy of the current design in the other material style as a new design, and open it. */
  duplicateAsStyle: (style: BuildStyle, name: string) => SavedDesign;
  /** Switch construction style; re-applies that style's default materials to the current design. */
  setBuildStyle: (style: BuildStyle) => void;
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

  // ---- Saved designs (named user presets, persisted in localStorage) ----
  savedDesigns: SavedDesign[];
  /** Design the current config was loaded from / last saved to; null = unsaved (from a factory preset). */
  activeDesignId: string | null;
  /** JSON snapshot of the config at the last load/save, to detect unsaved changes. */
  savedSnapshot: string | null;
  /** Overwrite the active design (or return false if there is none — caller should "Save As"). */
  saveDesign: () => boolean;
  /** Save the current config as a new named design and make it active. */
  saveDesignAs: (name: string) => SavedDesign;
  loadDesign: (id: string) => void;
  deleteDesign: (id: string) => void;
  renameDesign: (id: string, name: string) => void;
}

export interface SavedDesign {
  id: string;
  name: string;
  planeType: PlaneType;
  config: PlaneConfig;
  createdAt: number;
  updatedAt: number;
}

const DESIGNS_KEY = 'aerocad.savedDesigns.v1';
const SESSION_KEY = 'aerocad.session.v1';

function readJSON<T>(key: string): T | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or unavailable (private mode): designs stay in memory for this session.
  }
}

/** Fill any fields missing from an older/foreign config with the matching factory preset's values. */
export function normalizeConfig(parsed: Partial<PlaneConfig>): PlaneConfig | null {
  if (!parsed || typeof parsed !== 'object' || !parsed.wingspan || !parsed.planeType) return null;
  const base = cloneConfig(PLANE_PRESETS[parsed.planeType]?.config ?? PLANE_PRESETS[DEFAULT_PRESET_TYPE].config);
  const pe = (parsed.electronics ?? {}) as Partial<ElectronicsConfig>;
  return {
    ...base,
    ...parsed,
    controlSurface: { ...base.controlSurface, ...(parsed.controlSurface ?? {}) },
    // Designs saved before flaps existed have none (don't inherit the preset's)
    flaps: parsed.flaps,
    materials: { ...base.materials, ...(parsed.materials ?? {}) },
    battery: { ...base.battery, ...(parsed.battery ?? {}) },
    propulsion: { ...base.propulsion, ...(parsed.propulsion ?? {}) },
    sim: { ...base.sim, ...(parsed.sim ?? {}) },
    electronics: {
      aileronServos: { ...base.electronics.aileronServos, ...(pe.aileronServos ?? {}) },
      tailServos: { ...base.electronics.tailServos, ...(pe.tailServos ?? {}) },
      esc: { ...base.electronics.esc, ...(pe.esc ?? {}) },
      vtx: { ...base.electronics.vtx, ...(pe.vtx ?? {}) },
      fpvCam: { ...base.electronics.fpvCam, ...(pe.fpvCam ?? {}) },
    },
    spars: Array.isArray(parsed.spars) ? parsed.spars : base.spars,
  };
}

function loadSavedDesigns(): SavedDesign[] {
  const list = readJSON<SavedDesign[]>(DESIGNS_KEY);
  if (!Array.isArray(list)) return [];
  return list
    .map((d) => {
      const config = normalizeConfig(d?.config);
      return config && d.id && d.name ? { ...d, config, planeType: config.planeType } : null;
    })
    .filter((d): d is SavedDesign => d !== null);
}

interface SessionState {
  config: PlaneConfig;
  activeDesignId: string | null;
  savedSnapshot: string | null;
}

/** True when there was no stored session (first visit): open on the "Mulai desain" screen. */
const firstVisit = !readJSON<SessionState>(SESSION_KEY);

function loadSession(designs: SavedDesign[]): SessionState {
  const raw = readJSON<SessionState>(SESSION_KEY);
  const config = raw ? normalizeConfig(raw.config) : null;
  if (!config)
    return {
      // First visit: start in the laser-kit (built-up) style
      config: balanceBattery(applyBuildStyle(cloneConfig(PLANE_PRESETS[DEFAULT_PRESET_TYPE].config), 'builtup')),
      activeDesignId: null,
      savedSnapshot: null,
    };
  const active = raw?.activeDesignId && designs.some((d) => d.id === raw.activeDesignId) ? raw.activeDesignId : null;
  return { config, activeDesignId: active, savedSnapshot: active ? (raw?.savedSnapshot ?? null) : null };
}

const newId = () => `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const initialDesigns = loadSavedDesigns();
const initialSession = loadSession(initialDesigns);

function cloneConfig(cfg: PlaneConfig): PlaneConfig {
  return JSON.parse(JSON.stringify(cfg));
}

export const usePlaneStore = create<PlaneStore>((set, get) => ({
  config: initialSession.config,
  savedDesigns: initialDesigns,
  activeDesignId: initialSession.activeDesignId,
  savedSnapshot: initialSession.savedSnapshot,
  startOpen: firstVisit,
  workspaceTab: '3d',
  inspectorTab: 'airframe',
  displayMode: 'xray',
  theme: 'dark',
  studioMode: typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('studio') === '1',
  isOrtho: false,
  autoRotate: false,
  showCG: true,
  showGrid: true,
  showBattery: true,
  showElectronics: true,
  selectedPartId: null,
  hiddenPartIds: [],
  controlInput: { roll: 0, pitch: 0, yaw: 0, flap: 0 },
  cameraCommand: { view: 'iso', seq: 0 },
  sketchPick: false,
  sketchDraft: null,

  setSketchPick: (sketchPick) => set({ sketchPick, autoRotate: false }),
  openSketch: (sheet) => set({ sketchDraft: structuredClone(sheet), sketchPick: false }),
  closeSketch: () => set({ sketchDraft: null }),
  saveSketch: (sheet) =>
    set((s) => {
      const list = s.config.sketches ?? [];
      const i = list.findIndex((x) => x.id === sheet.id);
      const next = i >= 0 ? list.map((x, j) => (j === i ? sheet : x)) : [...list, sheet];
      return { config: { ...s.config, sketches: next }, sketchDraft: null };
    }),
  deleteSketch: (id) =>
    set((s) => {
      const next = (s.config.sketches ?? []).filter((x) => x.id !== id);
      return {
        config: { ...s.config, sketches: next.length ? next : undefined },
        sketchDraft: s.sketchDraft?.id === id ? null : s.sketchDraft,
      };
    }),

  setWorkspaceTab: (workspaceTab) => set({ workspaceTab }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setDisplayMode: (displayMode) => set({ displayMode }),
  toggleStudioMode: () =>
    set((s) => {
      const studioMode = !s.studioMode;
      return {
        studioMode,
        inspectorTab: studioMode ? 'studio' : s.inspectorTab === 'studio' ? 'airframe' : s.inspectorTab,
      };
    }),
  setStudioMode: (studioMode) =>
    set((s) => ({
      studioMode,
      inspectorTab: !studioMode && s.inspectorTab === 'studio' ? 'airframe' : s.inspectorTab,
    })),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
  toggleOrtho: () => set((s) => ({ isOrtho: !s.isOrtho })),
  toggleAutoRotate: () => set((s) => ({ autoRotate: !s.autoRotate })),
  setShowCG: (showCG) => set({ showCG }),
  setShowGrid: (showGrid) => set({ showGrid }),
  setShowBattery: (showBattery) => set({ showBattery }),
  setShowElectronics: (showElectronics) => set({ showElectronics }),
  setSelectedPartId: (selectedPartId) => set({ selectedPartId }),
  togglePartHidden: (id) =>
    set((s) => {
      const exists = s.hiddenPartIds.includes(id);
      const hiddenPartIds = exists
        ? s.hiddenPartIds.filter((x) => x !== id)
        : [...s.hiddenPartIds, id];
      return {
        hiddenPartIds,
        selectedPartId: !exists && s.selectedPartId === id ? null : s.selectedPartId,
      };
    }),
  setPartsHidden: (ids, hidden) =>
    set((s) => {
      const next = new Set(s.hiddenPartIds);
      for (const id of ids) {
        if (hidden) next.add(id);
        else next.delete(id);
      }
      const hiddenPartIds = Array.from(next);
      return {
        hiddenPartIds,
        selectedPartId: hidden && s.selectedPartId && next.has(s.selectedPartId) ? null : s.selectedPartId,
      };
    }),
  showAllParts: () => set({ hiddenPartIds: [] }),
  setControlInput: (patch) => set((s) => ({ controlInput: { ...s.controlInput, ...patch } })),
  resetControlInput: () => set({ controlInput: { roll: 0, pitch: 0, yaw: 0, flap: 0 } }),
  setPartOverride: (rawId, patch) =>
    set((s) => {
      const partId = overrideKey(rawId);
      return {
      config: {
        ...s.config,
        partOverrides: {
          ...(s.config.partOverrides ?? {}),
          [partId]: { ...(s.config.partOverrides?.[partId] ?? {}), ...patch },
        },
      },
      };
    }),
  clearPartOverride: (rawId) =>
    set((s) => {
      const partId = overrideKey(rawId);
      const next = { ...(s.config.partOverrides ?? {}) };
      delete next[partId];
      return {
        config: {
          ...s.config,
          partOverrides: Object.keys(next).length > 0 ? next : undefined,
        },
      };
    }),
  triggerCameraView: (view) =>
    set((s) => ({ cameraCommand: { view, seq: s.cameraCommand.seq + 1 }, autoRotate: false })),
  triggerCameraDirection: (dir) =>
    set((s) => ({
      cameraCommand: { view: s.cameraCommand.view, seq: s.cameraCommand.seq + 1, dir },
      autoRotate: false,
    })),

  setStartOpen: (open) => set({ startOpen: open }),

  newDesign: (type, style, name) => {
    const base = balanceBattery(applyBuildStyle(cloneConfig(PLANE_PRESETS[type].config), style));
    set((s) => ({
      config: base,
      activeDesignId: null,
      savedSnapshot: null,
      selectedPartId: null,
      hiddenPartIds: [],
      startOpen: false,
      inspectorTab: 'airframe',
      cameraCommand: { view: 'iso', seq: s.cameraCommand.seq + 1 },
    }));
    return get().saveDesignAs(name);
  },

  resetToBase: () =>
    set((s) => {
      const base = PLANE_PRESETS[s.config.planeType]?.config ?? PLANE_PRESETS[DEFAULT_PRESET_TYPE].config;
      const config = { ...balanceBattery(applyBuildStyle(cloneConfig(base), getBuildStyle(s.config))), name: s.config.name };
      return { config, selectedPartId: null, hiddenPartIds: [] };
    }),

  applyWingVariant: (id) =>
    set((s) => {
      const v = WING_VARIANTS.find((w) => w.id === id);
      if (!v) return {};
      const next = {
        ...cloneConfig(v.config),
        planeType: s.config.planeType,
        name: s.config.name,
        materials: s.config.materials,
        wingVariant: id,
      };
      return { config: balanceBattery(applyBuildStyle(next, getBuildStyle(s.config))), selectedPartId: null, hiddenPartIds: [] };
    }),

  duplicateAsStyle: (style, name) => {
    set((s) => ({ config: balanceBattery(applyBuildStyle(cloneConfig(s.config), style)), selectedPartId: null }));
    return get().saveDesignAs(name);
  },

  // Switching style changes structure weight a lot, so re-trim the CG with the battery
  setBuildStyle: (style) => set((s) => ({ config: balanceBattery(applyBuildStyle(s.config, style)) })),

  loadPreset: (type) =>
    set((s) => ({
      // Presets keep the construction style the user is working in
      config: balanceBattery(applyBuildStyle(cloneConfig(PLANE_PRESETS[type].config), getBuildStyle(s.config))),
      activeDesignId: null,
      savedSnapshot: null,
      selectedPartId: null,
      hiddenPartIds: [],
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

  // A plug-in wing keeps its panels when the body changes (keepWingPanels)
  updateConfig: (patch) =>
    set((s) => ({ config: keepWingPanels(s.config, { ...s.config, ...patch }, patch) })),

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
      const config = normalizeConfig(JSON.parse(jsonStr) as Partial<PlaneConfig>);
      if (!config) return false;
      set({ config, activeDesignId: null, savedSnapshot: null, hiddenPartIds: [] });
      return true;
    } catch {
      return false;
    }
  },

  saveDesign: () => {
    const { activeDesignId, savedDesigns, config } = get();
    if (!activeDesignId || !savedDesigns.some((d) => d.id === activeDesignId)) return false;
    const snapshot = JSON.stringify(config);
    const now = Date.now();
    const next = savedDesigns.map((d) =>
      d.id === activeDesignId
        ? { ...d, name: config.name.trim() || d.name, planeType: config.planeType, config: cloneConfig(config), updatedAt: now }
        : d
    );
    writeJSON(DESIGNS_KEY, next);
    set({ savedDesigns: next, savedSnapshot: snapshot });
    return true;
  },

  saveDesignAs: (name) => {
    const { savedDesigns } = get();
    const trimmed = name.trim() || 'Desain Baru';
    const config = { ...cloneConfig(get().config), name: trimmed };
    const now = Date.now();
    const design: SavedDesign = { id: newId(), name: trimmed, planeType: config.planeType, config, createdAt: now, updatedAt: now };
    const next = [design, ...savedDesigns];
    writeJSON(DESIGNS_KEY, next);
    set({ savedDesigns: next, activeDesignId: design.id, config, savedSnapshot: JSON.stringify(config) });
    return design;
  },

  loadDesign: (id) => {
    const d = get().savedDesigns.find((x) => x.id === id);
    if (!d) return;
    const config = cloneConfig(d.config);
    set((s) => ({
      config,
      activeDesignId: d.id,
      savedSnapshot: JSON.stringify(config),
      startOpen: false,
      selectedPartId: null,
      hiddenPartIds: [],
      cameraCommand: { view: 'iso', seq: s.cameraCommand.seq + 1 },
    }));
  },

  deleteDesign: (id) => {
    const next = get().savedDesigns.filter((d) => d.id !== id);
    writeJSON(DESIGNS_KEY, next);
    set((s) => ({
      savedDesigns: next,
      ...(s.activeDesignId === id ? { activeDesignId: null, savedSnapshot: null } : {}),
    }));
  },

  renameDesign: (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const s = get();
    const next = s.savedDesigns.map((d) =>
      d.id === id ? { ...d, name: trimmed, config: { ...d.config, name: trimmed }, updatedAt: Date.now() } : d
    );
    writeJSON(DESIGNS_KEY, next);
    if (s.activeDesignId === id) {
      // Keep the working copy's name in step; a pure rename doesn't count as an unsaved change.
      const config = { ...s.config, name: trimmed };
      const snap = s.savedSnapshot ? JSON.stringify({ ...JSON.parse(s.savedSnapshot), name: trimmed }) : null;
      set({ savedDesigns: next, config, savedSnapshot: snap });
    } else {
      set({ savedDesigns: next });
    }
  },
}));

/** True when the working config differs from the last saved/loaded design (or was never saved). */
export function selectIsDirty(s: Pick<PlaneStore, 'config' | 'savedSnapshot'>): boolean {
  return s.savedSnapshot === null || JSON.stringify(s.config) !== s.savedSnapshot;
}

// Persist the working session so a refresh never loses edits (debounced).
let sessionTimer: ReturnType<typeof setTimeout> | undefined;
usePlaneStore.subscribe((s, prev) => {
  if (s.config === prev.config && s.activeDesignId === prev.activeDesignId && s.savedSnapshot === prev.savedSnapshot) return;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    const { config, activeDesignId, savedSnapshot } = usePlaneStore.getState();
    writeJSON(SESSION_KEY, { config, activeDesignId, savedSnapshot });
  }, 400);
});
