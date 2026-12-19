export type PlaneType =
  | 'trainer'
  /** Copy of the Trainer preset for trying airframe changes (turtle deck) without touching the original. */
  | 'trainer_v2'
  | 'cessna172'
  /** Copy of the Cessna 172 preset for trying airframe changes without touching the original. */
  | 'cessna172_v2'
  /** Dedicated polyfoam 5mm Cessna 172 kit (solid sidewalls with cabin windows, top/bottom walls). */
  | 'cessna172_foam'
  /** Cessna 172 balsa box cabin + chamfered stringer turtle deck on the rear spine. */
  | 'cessna172_chamfer_deck'
  /** Cessna 172 full octagonal chamfered balsa fuselage (keels + 8 corner stringers). */
  | 'cessna172_chamfer'
  /** Piper J-3 Cub classic balsa box high-wing taildragger (Hershey-bar wing + cabin windows). */
  | 'piper_j3'
  | 'aerobatic'
  | 'glider'
  | 'plank'
  | 'flying_wing'
  | 'delta'
  | 'jet_edf'
  | 'twin_motor'
  | 'twin_boom';

export type MaterialId =
  | 'polyfoam_5mm'
  | 'polyfoam_3mm'
  | 'plywood_3mm'
  | 'balsa_3mm'
  | 'carbon_tube'
  | 'music_wire'
  | 'pine_strip'
  | 'foamboard_5mm'
  | 'lw_pla'
  | 'plywood_1_5mm'
  | 'balsa_strip'
  | 'film_covering'
  | 'pet_0_5mm';

/**
 * Construction style. Drives which parts are generated and the default materials.
 * - builtup: laser-cut balsa/ply kit — ribs with LE/TE stock, longerons, film covering
 * - hybrid:  ply/balsa hard points + foam sheet skin (the original AeroCAD approach)
 */
export type BuildStyle = 'builtup' | 'hybrid';

export type AirfoilId =
  | '2412'
  | '4412'
  | '4415'
  | '2415'
  | '0012'
  | '0015'
  | 'mh60_10'
  | 'mh60_12'
  | 'mh32'
  | 'mh45_reflex'
  | 's5010_reflex'
  | 'kfm2'
  | 'kfm3'
  | 'kfm4';

export type WingMount = 'high' | 'mid' | 'low';
export type FuseShape = 'box' | 'chamfered' | 'oval';
export type FuseProfile = 'standard' | 'cessna_cabin';
export type LeStockPreset = 'auto' | 'balsa_5x5' | 'ply_3mm';
export type BatteryChemistry = 'lipo' | 'liion_18650' | 'liion_21700';
export type PropulsionMode = 'single_tractor' | 'single_pusher' | 'twin_wing' | 'edf';
export type ViewportDisplayMode = 'xray' | 'solid' | 'skeleton' | 'stress' | 'aero';
export type ThemeMode = 'dark' | 'light';

/** Fabrication route for a material: laser cut, hand/plotter knife, hot-wire, 3D print, or bought stock. */
export type FabProcess = 'laser' | 'knife' | 'hotwire' | 'print' | 'buy';

export interface MaterialSpec {
  id: MaterialId;
  name: string;
  shortName: string;
  densityKgM3: number;
  thicknessMm: number;
  youngsModulusGPa: number;
  yieldStrengthMPa: number;
  colorHex: string;
  dxfLayer: string;
  category: 'sheet' | 'spar' | 'covering';
  /** How this material is normally cut. Only 'laser' parts get kerf compensation in templates. */
  process: FabProcess;
  /** Typical CO2-laser kerf (full cut width, mm). 0 for non-laser processes. */
  kerfMm: number;
}

export interface SparConfig {
  id: string;
  name: string;
  enabled: boolean;
  posPercent: number;
  shape: 'round' | 'square';
  sizeMm: number;
  heightMm: number;
  material: MaterialId;
  /** How the spar sits in the ribs: through a hole, or as an open cap notch in the top/bottom skin. */
  mount?: 'through' | 'top' | 'bottom';
}

export interface ControlSurfaceConfig {
  enabled: boolean;
  spanStartPct: number; // % of half-span (e.g. 20%)
  spanEndPct: number;   // % of half-span (e.g. 92%)
  chordPct: number;     // % of local chord from TE (e.g. 24%)
  /** Trailing-edge / corner rounding (0 = straight/square, 100 = full oval/elliptical). Default 0. */
  tipRoundPct?: number;
  /** Inboard edge slant angle in degrees (-30..+30, 0 = perpendicular). Default 0. */
  inboardAngleDeg?: number;
  /** Outboard edge slant angle in degrees (-30..+30, 0 = perpendicular). Default 0. */
  outboardAngleDeg?: number;
}

/** Plain trailing-edge flaps, inboard of the ailerons (one servo per wing half, same class as the aileron servo). */
export interface FlapConfig {
  enabled: boolean;
  spanStartPct: number; // % of half-span; snapped to a rib (0 = the root rib)
  spanEndPct: number;   // % of half-span; never past the aileron's inboard rib
  chordPct: number;     // % of local chord from TE
}

/** Built-up box fuselage: split long side walls into interlocking puzzle-joint segments. */
export interface FuseSideSplitConfig {
  enabled: boolean;
  /** '2piece' = Front+Cabin | Tail; '3piece' = Nose | Cabin | Tail. */
  mode: '2piece' | '3piece';
  /** Optional stronger material for front/nose-cabin segment(s) (e.g. 'plywood_3mm'). Undefined = same as side wall. */
  frontMaterial?: MaterialId;
}

/** Built-up D-box leading-edge thin balsa sheeting + laser-cut slotted plywood LE former. */
export interface WingDboxConfig {
  enabled: boolean;
  /** Chordwise coverage from the leading edge (% of local chord, 10..40, default 20). */
  chordPct: number;
  /** Thin balsa sheeting thickness (mm, 0.8..2.5, default 1.5). */
  sheetThickMm: number;
  /** Include horizontal laser-cut slotted plywood LE former (replaces bought LE stock, no sanding). Default true. */
  plyLeFormer: boolean;
  /** Chordwise width of the plywood LE former (mm, default 5). */
  leFormerWidthMm: number;
  /** Thickness of the plywood LE former (mm, default 3). */
  leFormerThickMm: number;
  /** Full-chord thin balsa sheeting (top + bottom) over the innermost root bay R0–R1. Default true. */
  rootSheeting?: boolean;
}

export interface TurtleDeckConfig {
  enabled: boolean;
  /** Deck height at its front end (mm); further back it scales with the body height, and runs out at the fin. */
  heightMm: number;
  /** Flat top width between the stringers' outer faces, % of the body width. */
  topWidthPct: number;
  /** Square balsa stringer size (mm). */
  stringerMm: number;
}

/** Corner shape of a frame-fuselage former above / below the side-wall band. */
export type FrameCornerStyle = 'square' | 'chamfer' | 'round';

/**
 * Built-up frame fuselage (box + chamfer combined): formers carry the cross-section, a ply side wall
 * covers only the middle band of each side, and balsa stringers in open notches shape the top and bottom.
 */
export interface FuseFrameConfig {
  enabled: boolean;
  topStyle: FrameCornerStyle;
  /** Top corner size as a fraction of the smaller half-dimension of the section (0.15–0.9). */
  topSize: number;
  botStyle: FrameCornerStyle;
  botSize: number;
  /** Stringer width along the surface × thickness into the former (mm). */
  stringerW: number;
  stringerT: number;
  /** Tail from the second frame former behind the cabin (F8) to the tail post built as a 3 mm ply box, corners sanded round (default on). */
  tailBox?: boolean;
}

export interface ElectronicsConfig {
  aileronServos: {
    enabled: boolean;
    spanPct: number;    // % of half-span (25..75)
    chordPct: number;   // % of chord (35..70)
    weightG: number;    // per servo
  };
  tailServos: {
    enabled: boolean;
    posX: number;       // mm from nose
    count: number;      // 1 or 2
    weightG: number;    // per servo
  };
  esc: {
    posX: number;       // mm from nose
    weightG: number;    // per ESC
  };
  vtx: {
    enabled: boolean;
    posX: number;       // mm from nose
    weightG: number;
  };
  fpvCam: {
    enabled: boolean;
    posX: number;       // mm from nose
    weightG: number;
  };
}

export interface BatteryConfig {
  chemistry: BatteryChemistry;
  cellsS: number;
  parallelP: number;
  mah: number;
  posX: number;
  posZ: number;
  manualOverride: boolean;
  customLengthMm: number;
  customWidthMm: number;
  customHeightMm: number;
  customWeightG: number;
}

export type NacelleStyle = 'plywood' | 'print3d';
export type NacelleProfile = 'round' | 'oval' | 'squircle';
export type PrintFilament = 'pla' | 'petg';
export type NacelleMountPattern = 'universal' | 'universal_slim' | '12x12' | '16x16' | '16x19' | '19x25' | '25x30';
export type NacelleFirewallStyle = 'detachable' | 'integrated';
export type MotorPresetId = 'auto' | '1404' | '1806' | '2205' | '2207' | '2306' | '2212' | '2216' | '2814' | '3542' | '4250';

/** Parametric 3D-print-ready twin-motor nacelle (PLA/PETG thin-wall shell wrapping the wing LE). */
export interface Nacelle3DConfig {
  /** Cross-section profile: circular, vertical oval, or rounded-square squircle. */
  profile: NacelleProfile;
  /** Print filament (PLA 1.24 g/cm³ or PETG 1.27 g/cm³). */
  filament: PrintFilament;
  /** Separate removable motor mount plug with slot + 4 radial screws ('detachable') or 1-piece ('integrated'). */
  firewallStyle: NacelleFirewallStyle;
  /** Motor mount bolt pattern on the firewall. Default 'universal' (radial slots). */
  mountPattern: NacelleMountPattern;
  /** Shell wall thickness (mm, 0.8..2.4, default 1.4 for PLA/PETG). */
  wallMm: number;
  /** Integrated front firewall plate thickness (mm, 2.5..6, default 4). */
  firewallMm: number;
  /** Nose diameter/width at firewall (mm); 0 = auto from motor outer diameter. */
  noseDiaMm: number;
  /** Max body diameter/width at wing LE (mm); 0 = auto from airfoil thickness & nose. */
  bodyDiaMm: number;
  /** Length of upper/lower wing-wrapping fairing behind the LE (mm). */
  aftFairingMm: number;
  /** Airfoil saddle fit clearance (mm, default 0.4). */
  fitClearanceMm: number;
  /** Radial front cooling intake slots around motor bolts (0, 2, or 4). */
  coolingVents: number;
  /** Motor downthrust angle (degrees, 0..5). */
  downthrustDeg: number;
  /** Motor outward sidethrust angle (degrees, 0..5). */
  outthrustDeg: number;
  /** Visual-only 3D viewport preview: pull detachable motor mount forward to inspect tongues & slots. */
  previewExploded?: boolean;
  /** Visual-only 3D viewport toggle: hide twin motors/props to inspect firewall & bolt slots clearly. */
  hideMotorPreview?: boolean;
}

export interface Cowl3DConfig {
  /** Enable the 3D-printed nose cowl / nose cone. */
  enabled: boolean;
  /** Print filament (PLA 1.24 g/cm³ or PETG 1.27 g/cm³). */
  filament: PrintFilament;
  /** Shell wall thickness (mm, 1.0..2.8, default 1.6). */
  wallMm: number;
  /** Front cowl length ahead of the fuselage nose join (mm; 0 = auto from motor / nose width). */
  lengthMm: number;
  /** Slip-fit rear overlap collar onto the fuselage nose (mm, default 12). */
  overlapMm: number;
  /** Slip-fit inner clearance around the fuselage nose (mm, default 0.4). */
  fitClearanceMm: number;
  /** Front spinner/prop opening diameter for nose-motor planes (mm; 0 = auto from motor diameter). */
  spinnerDiaMm: number;
  /** Front twin cheek cooling intakes flanking the spinner opening (single-tractor only). */
  coolingVents: boolean;
  /** Slide the cowl forward in the 3D viewport to inspect the motor & firewall inside. */
  previewExploded: boolean;
}

export interface PropulsionConfig {
  mode: PropulsionMode;
  /** Optional real-scale brushless motor preset (e.g. '2306', '2207', '2212'); 'auto'/undefined sizes from weightG. */
  motorPreset?: MotorPresetId;
  motorWeightG: number;
  motorThrustG: number;
  propDiaMm: number;
  twinSpanRatio: number;
  /** Twin wing motors: nacelle centre distance from the body side (mm); default from twinSpanRatio. */
  twinBodyGapMm?: number;
  /** Twin wing motors: firewall (motor mount face) distance ahead of the wing LE (mm). */
  twinLeadMm?: number;
  /** Twin wing motors: laser-cut plywood box (default) or watertight 3D-printed PLA/PETG nacelle. */
  nacelleStyle?: NacelleStyle;
  /** Parametric overrides for the 3D-printed twin-motor nacelle. */
  nacelle3d?: Partial<Nacelle3DConfig>;
  /** Optional watertight 3D-printed nose cowl / nose cone (PLA/PETG STL). */
  cowl3d?: Partial<Cowl3DConfig>;
  edfDiaMm: number;
  escWeightG: number;
  avgCruisePowerW: number;
}

export interface MaterialAssignment {
  wingSkin: MaterialId;
  wingRibs: MaterialId;
  fuselage: MaterialId;
  firewall: MaterialId;
  batteryTray: MaterialId;
  wingJoiner: MaterialId;
  tail: MaterialId;
  /** Fuselage outer skin/covering. Defaults to `fuselage` (formers) when absent. */
  fuseSkin?: MaterialId;
}

export interface SimulationConfig {
  gLoad: number;
  aoaDeg: number;
  airspeedKmh: number;
  showWingFlex: boolean;
  showStreamlines: boolean;
}

/** Per-part material / thickness override set by clicking a part in the 3D viewport. */
export interface PartOverride {
  material?: MaterialId;
  thicknessMm?: number;
}

/** Signed world axis, used to describe a 2D sketch view. */
export type AxisName = 'x' | '-x' | 'y' | '-y' | 'z' | '-z';

/**
 * Orthographic 2D view of the airframe: `right` and `up` are the world axes along the sheet's
 * horizontal and vertical. The viewer looks from right × up toward the model.
 */
export interface SketchView {
  right: AxisName;
  up: AxisName;
}

/** What a sketch point was snapped to: a corner or an edge of a part (as projected in the sheet's view). */
export interface SketchAnchor {
  partId: string;
  instance: number;
  kind: 'corner' | 'edge';
}

/**
 * One drawn item on a sketch sheet, in view coordinates (mm).
 * rect: 2 corners · circle: centre + a rim point · poly: closed loop · line: open polyline · text: anchor ·
 * dim: the two measured points (always a note).
 * 'cutout' items with a target part are subtracted from that part (3D, template, W&B);
 * 'note' items are spec only (exported for the designer / Claude).
 */
export interface SketchItem {
  id: string;
  name: string;
  mode: 'cutout' | 'note';
  shape: 'rect' | 'circle' | 'poly' | 'line' | 'text' | 'dim';
  points: [number, number][];
  /** Per point (same index): the part feature it was snapped to, if any. */
  anchors?: (SketchAnchor | null)[];
  /** dim: the distance the designer wants (the drawn one is only what's there now). */
  targetMm?: number;
  text?: string;
  targetPartId?: string;
  /** Which physical copy of the target part (index into instances); absent = 0. */
  targetInstance?: number;
}

/** A named drawing over a region of one view, picked by dragging a box in the 3D viewport. */
export interface SketchSheet {
  id: string;
  name: string;
  view: SketchView;
  /** Picked region in view coordinates: [a0, b0, a1, b1] (a = right, b = up). */
  region: [number, number, number, number];
  items: SketchItem[];
}

export interface PlaneConfig {
  planeType: PlaneType;
  name: string;
  /** Absent in designs saved before build styles existed → treated as 'hybrid'. */
  buildStyle?: BuildStyle;

  // Wing
  airfoil: AirfoilId;
  /** Optional custom airfoil max thickness (% of chord, 5..22). Undefined uses the airfoil's native thickness. */
  airfoilThicknessPct?: number;
  wingspan: number;
  rootChord: number;
  tipChord: number;
  ribCount: number;
  ribThickness: number;
  dihedralDeg: number;
  sweepMm: number;
  washoutDeg: number;
  wingMount: WingMount;
  wingOffsetX: number;
  hasWinglets: boolean;
  /** Wingtip finish. Rounded = sanded raked tip block outboard of the last rib. Default 'rounded'. */
  tipStyle?: 'square' | 'rounded';
  wingletHeight: number;
  /** Where the winglets stand: wing tips (default) or inboard near the body (twin fins). */
  wingletPos?: 'tip' | 'root';
  /** Near-body winglets: gap from the fuselage side to the winglet (mm); it seats on the nearest rib. Default 20. */
  wingletGapMm?: number;
  /** Removable winglets: pins glued in the rib, a magnet pair holds the winglet (cover the wing with it off). */
  wingletRemovable?: boolean;
  /** Flying wing: the wing variant last applied from the Wing tab (highlighted there). */
  wingVariant?: 'plank' | 'swept' | 'delta' | 'slope';
  /** Extra sweep back of the winglet's top edge (degrees), 0 = default rake. */
  wingletSweepDeg?: number;
  /** Bush-plane V-struts from the fuselage bottom to the wing (high wing only). */
  wingStruts?: boolean;
  /** Built-up style: include LE/TE balsa strips (uncheck for folded foam/sheeted wings without LE sanding). Default true. */
  wingEdgeStock?: boolean;
  /** Leading-edge strip stock size/material slotted into the full-airfoil rib nose. Default 'auto'. */
  wingLePreset?: LeStockPreset;
  /** Built-up D-box leading-edge thin balsa sheeting + slotted plywood LE former. */
  wingDbox?: WingDboxConfig;
  /** Built-up box fuselage: split long side walls into interlocking puzzle-joint segments. */
  fuseSideSplit?: FuseSideSplitConfig;
  /** Lightening cutout motif for ribs and tail (2nd bay of H-stab & V-stab): 'standard' or 'va' (Vani Aero). */
  lighteningMotif?: 'standard' | 'va';
  controlSurface: ControlSurfaceConfig;
  /** Trailing-edge flaps (optional; absent = none). */
  flaps?: FlapConfig;

  // Spars
  spars: SparConfig[];

  // Fuselage
  fuseLength: number;
  fuseWidth: number;
  fuseHeight: number;
  noseLength: number;
  /** Built-up Cessna (box): ply motor box length in front of the firewall (mm); 0 = none, unset = auto. */
  motorBoxMm?: number;
  /** Tail-post width as a fraction of the body width (taper seen from above). */
  tailTaper: number;
  /** Tail-post height as a fraction of the body height (taper seen from the side). Absent = from tailTaper. */
  tailTaperSide?: number;
  /** Cross-section scale at the firewall (cowl size). Default 0.48; ~0.8 gives a blunt bush-plane cowl. */
  noseCowlScale?: number;
  /** Plan-view (top) nose tip width fraction of body width (0.2..1). Defaults to noseCowlScale. */
  noseTaperPlan?: number;
  /** Side-view upper nose tip height fraction (-0.8..1; negative drops below centreline, 1 = level top). */
  noseTopTaper?: number;
  /** Side-view lower nose tip depth fraction (-0.8..1; negative rises above centreline, 1 = flat belly). */
  noseBotTaper?: number;
  /** Nose profile curve from tip to cabin: 'rounded' (elliptical, default) or 'square' (straight/faceted taper). */
  noseTipStyle?: 'rounded' | 'square';
  /** Canopy / windshield height scale multiplier (0.5..1.6, default 1). */
  canopyHeightScale?: number;
  /** Canopy / windshield length scale multiplier (0.6..1.5, default 1). */
  canopyLengthScale?: number;
  /** 0…1: how much of the tail-cone height taper comes from the bottom (1 = level top line). Absent = legacy. */
  tailUpsweep?: number;
  formerCount: number;
  fuseShape: FuseShape;
  /** Longitudinal side profile. 'cessna_cabin' adds a stepped cowling, windshield ramp, and rear cabin drop. */
  fuseProfile?: FuseProfile;
  /**
   * Built-up box: turtle deck on the tail top sheet, from behind the wing to the fin. Trapezoid deck
   * formers carry one stringer each side, so the top corners are chamfered and the deck top is flat.
   * Absent = none.
   */
  turtleDeck?: TurtleDeckConfig;
  /** Built-up frame fuselage: shaped formers + side-wall band + stringers (see FuseFrameConfig). */
  fuseFrame?: FuseFrameConfig;
  /** Tricycle landing gear (nose wheel + swept main gear) instead of taildragger. */
  tricycleGear?: boolean;

  // Tail (Empennage)
  hasTail: boolean;
  hasTwinBoom: boolean;
  /** Empennage configuration for tailed aircraft: 'conventional' (default), 't_tail', or 'v_tail'. */
  tailType?: 'conventional' | 't_tail' | 'v_tail';
  /** V-Tail dihedral angle per side from horizontal (degrees, default 38). */
  vTailAngleDeg?: number;
  hStabSpan: number;
  hStabChord: number;
  /** H-Stab leading-edge sweep angle (degrees, -15..35). Default 0. */
  hStabSweepDeg?: number;
  /** H-Stab tip rounding (0 = square, 22 = default rounded, 100 = full oval/elliptical). */
  hStabRoundPct?: number;
  /** Elevator chord as % of H-Stab root chord (25..60, default 42). */
  elevatorChordPct?: number;
  /** Elevator trailing-edge rounding/ovality (0 = straight TE, 100 = full oval). Default 0. */
  elevatorTeRoundPct?: number;
  vStabHeight: number;
  vStabRoot: number;
  vStabTip: number;
  /** Sweep back of the vertical fin's trailing edge (degrees). Absent = model default. */
  vStabSweepDeg?: number;
  /** Vertical fin top rounding (0 = square, 28 = default rounded, 100 = full oval/elliptical). */
  vStabRoundPct?: number;
  /** Tailless centre fin tip style: 'rounded' (winglet-like sweeping curve, default) or 'square'. */
  vStabTipStyle?: 'rounded' | 'square';
  /** Tailless centre fin: forward offset from the rear of the pod (mm). Default 0 (auto-clears pusher prop). */
  vStabOffsetMm?: number;
  /** Tailless centre fin: split off a hinged rudder (true, default) or build a one-piece fixed fin (false). */
  vStabRudder?: boolean;
  /** Rudder chord as % of local fin chord (20..60; default 32 tailless, 42 tailed). */
  vStabRudderPct?: number;
  /** Independent rudder trailing-edge slant angle (degrees, -15..25). Default 0. */
  rudderAngleDeg?: number;
  /** Legacy uniform rudder TE rounding (fallback when top/bottom are unset). */
  rudderTeRoundPct?: number;
  /** Rudder top (tip) rounding (0 = square tip, 100 = full quarter-ellipse oval top). Default 0. */
  rudderTopRoundPct?: number;
  /** Rudder bottom (root) rounding (0 = square root, 100 = full quarter-ellipse oval bottom). Default 0. */
  rudderBotRoundPct?: number;

  // Materials, Battery, Propulsion, Electronics
  materials: MaterialAssignment;
  battery: BatteryConfig;
  propulsion: PropulsionConfig;
  electronics: ElectronicsConfig;
  servoCount: number;
  servoWeightG: number;
  rxWeightG: number;

  // Simulation
  sim: SimulationConfig;

  /** Optional per-part overrides keyed by StructuralPart.id (e.g. 'rib_0', 'former_2'). */
  partOverrides?: Record<string, PartOverride>;

  /** Optional custom 2D sheet placement overrides keyed by Part2D id (position in mm, rotation, visibility). */
  layout2dOverrides?: Record<string, { x: number; y: number; rotDeg?: number; hidden?: boolean }>;

  /** Hand-drawn sketch sheets (cutouts applied to parts + notes). */
  sketches?: SketchSheet[];
}
