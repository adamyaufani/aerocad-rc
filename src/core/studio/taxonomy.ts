export type ComponentCategory =
  | 'fuselage'
  | 'wing'
  | 'empennage'
  | 'propulsion'
  | 'gear'
  | 'linkage'
  | 'avionics';

export interface ComponentTaxonomyEntry {
  /** Stable dot-delimited ID used in Studio Mode, sketches, and prompts. */
  id: string;
  /** Standard English aviation / RC CAD name. */
  name: string;
  /** Short Indonesian hint for quick recognition. */
  labelId: string;
  category: ComponentCategory;
  /** Matching StructuralPart / virtual 3D part ID prefixes or exact IDs. */
  partMatchers: string[];
  /** PlaneConfig parameter paths that control this component. */
  params: string[];
  /** 'ready' = generated in 3D/2D today; 'planned' = inventoried for modular Studio blocks. */
  status?: 'ready' | 'planned';
  description: string;
}

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  fuselage: 'Fuselage & Canopy',
  wing: 'Wing & Tip',
  empennage: 'Empennage (Tail)',
  propulsion: 'Propulsion & Nacelle',
  gear: 'Landing Gear',
  linkage: 'Control Linkages',
  avionics: 'Avionics & Payload',
};

export const COMPONENT_TAXONOMY: ComponentTaxonomyEntry[] = [
  // ---- FUSELAGE & CANOPY ----
  {
    id: 'fuse.firewall',
    name: 'Firewall & Motor Box',
    labelId: 'Firewall & Box Motor',
    category: 'fuselage',
    partMatchers: ['former_0', 'motor_box_'],
    params: ['motorBoxMm', 'noseCowlScale', 'materials.firewall'],
    description: 'Front plywood bulkhead carrying motor thrust, cooling vents, and forward motor box extension.',
  },
  {
    id: 'fuse.nose_cowl',
    name: 'Nose Cowling & Crown',
    labelId: 'Cowl Hidung & Crown',
    category: 'fuselage',
    partMatchers: ['crown_skin_nose', 'nose_bottom', 'fuse_nose_'],
    params: ['noseLength', 'noseCowlScale', 'fuseWidth', 'fuseHeight'],
    description: 'Tapered forward nose section enclosing the motor/ESC bay and battery hatch.',
  },
  {
    id: 'fuse.windshield_apillar',
    name: 'Windshield & A-Pillar',
    labelId: 'Kaca Depan & Pilar A',
    category: 'fuselage',
    partMatchers: ['skin:fuse', 'fuse_side', 'battery_hatch'],
    params: ['fuseProfile', 'noseLength', 'wingOffsetX', 'fuseHeight'],
    description: 'Stepped cabin ramp from firewall/cowl deck up to the wing leading-edge roof line.',
  },
  {
    id: 'fuse.cabin_side_doors',
    name: 'Cabin Side Walls & Battery Door',
    labelId: 'Dinding Samping & Pintu Baterai',
    category: 'fuselage',
    partMatchers: ['fuse_side', 'battery_door', 'battery_door_keeper'],
    params: ['fuseShape', 'fuseWidth', 'fuseHeight', 'tailTaper', 'tailTaperSide'],
    description: 'Main fuselage side walls with truss/lightening cutouts and optional hinged magnetic battery door.',
  },
  {
    id: 'fuse.battery_hatch',
    name: 'Top Battery Hatch & Keepers',
    labelId: 'Hatch Baterai Atas & Magnet',
    category: 'fuselage',
    partMatchers: ['battery_hatch', 'pod_hatch', 'crown_skin_hatch'],
    params: ['noseLength', 'battery.posX'],
    description: 'Removable magnetic top cowl/pod hatch for battery access.',
  },
  {
    id: 'fuse.rear_window',
    name: 'Rear Omni-Vision Window & Hatch',
    labelId: 'Kaca Belakang & Hatch Servo',
    category: 'fuselage',
    partMatchers: ['rear_window_hatch', 'rear_window_keeper'],
    params: ['fuseProfile', 'tailUpsweep', 'electronics.tailServos.posX'],
    description: 'Rear cabin drop window and magnetic access frame over the tail servo bay.',
  },
  {
    id: 'fuse.turtle_deck',
    name: 'Turtle Deck & Stringers',
    labelId: 'Turtle Deck & Stringer',
    category: 'fuselage',
    partMatchers: ['deck_former_', 'stick:deck_stringer'],
    params: ['turtleDeck.enabled', 'turtleDeck.heightMm', 'turtleDeck.topWidthPct', 'turtleDeck.stringerMm'],
    description: 'Aft upper fuselage fairing behind the wing carried by trapezoidal formers and balsa stringers.',
  },
  {
    id: 'fuse.formers_longerons',
    name: 'Formers, Keel & Longerons',
    labelId: 'Former, Keel & Longeron',
    category: 'fuselage',
    partMatchers: ['former_', 'fuse_keel', 'stick:longeron'],
    params: ['formerCount', 'fuseLength', 'fuseShape', 'materials.fuselage'],
    description: 'Cross-sectional bulkheads, spine/belly keels, and corner longeron strips.',
  },
  {
    id: 'fuse.sheeting',
    name: 'Top & Belly Fuselage Sheeting',
    labelId: 'Kulit Atas & Bawah Body',
    category: 'fuselage',
    partMatchers: ['pod_top', 'pod_bottom', 'tail_top', 'tail_bottom', 'cabin_bottom', 'nose_bottom', 'skin:fuse'],
    params: ['fuseShape', 'tailUpsweep', 'materials.fuselage'],
    description: 'Balsa/ply top and belly fuselage sheeting panels and outer covering skin.',
  },
  {
    id: 'fuse.battery_tray',
    name: 'Battery Tray / Slide-in Shelf',
    labelId: 'Tray / Rak Baterai',
    category: 'fuselage',
    partMatchers: ['battery_tray', 'battery_shelf'],
    params: ['battery.posX', 'materials.batteryTray'],
    description: 'Plywood tray or slide-in shelf supporting the flight pack at the target CG.',
  },
  {
    id: 'fuse.side_doubler',
    name: 'Side Wall Doubler & Corner Gussets',
    labelId: 'Doubler Samping & Gusset',
    category: 'fuselage',
    partMatchers: ['fuse_side'],
    params: ['fuseShape', 'wingMount', 'materials.firewall'],
    status: 'planned',
    description: 'Internal plywood doubler around nose/wing-saddle/gear loads and triangular corner gussets.',
  },
  {
    id: 'fuse.crown_ribs',
    name: 'Canopy & Cowl Crown Ribs',
    labelId: 'Rib Lengkung Kanopi / Cowl',
    category: 'fuselage',
    partMatchers: ['battery_hatch_rib_'],
    params: ['noseLength', 'noseCowlScale'],
    description: 'Curved upper formers/crown ribs supporting balsa planking on nose cowl and canopy hatches.',
  },
  {
    id: 'fuse.battery_stopper',
    name: 'Battery Stopper & Strap Slots',
    labelId: 'Penahan Baterai & Slot Strap',
    category: 'fuselage',
    partMatchers: ['battery_tray', 'battery_shelf'],
    params: ['battery.posX', 'battery.customLengthMm'],
    status: 'planned',
    description: 'Front/rear plywood stop tabs and velcro strap slots locking the battery pack against G-loads.',
  },
  {
    id: 'fuse.rx_fc_shelf',
    name: 'RX / Flight Controller Shelf',
    labelId: 'Rak RX / FC & Pendingin',
    category: 'fuselage',
    partMatchers: ['hp_servo_tray'],
    params: ['rxWeightG', 'electronics.vtx.posX'],
    status: 'planned',
    description: 'Secondary avionics tray for RC receiver, flight controller, or GPS clear of battery & pushrods.',
  },

  // ---- WING & TIP ----
  {
    id: 'wing.ribs',
    name: 'Wing Ribs (Root, Standard, Tip)',
    labelId: 'Rib Sayap',
    category: 'wing',
    partMatchers: ['rib_'],
    params: ['airfoil', 'ribCount', 'ribThickness', 'rootChord', 'tipChord', 'materials.wingRibs'],
    description: 'Airfoil-profiled ribs with spar slots, lightening cutouts, and jig tabs.',
  },
  {
    id: 'wing.spars',
    name: 'Main & Rear Spars + Joiner',
    labelId: 'Main/Rear Spar & Joiner',
    category: 'wing',
    partMatchers: ['spar:', 'wing_joiner', 'spar_box', 'wing_lock_tab', 'stick:wing_pin', 'stick:spar_joiner'],
    params: ['spars', 'dihedralDeg', 'materials.wingJoiner'],
    description: 'Primary bending spars, dihedral plywood joiner or carbon joiner tube, and anti-rotation/lock pins.',
  },
  {
    id: 'wing.le_te_stock',
    name: 'Leading Edge (LE) & Trailing Edge (TE) Stock',
    labelId: 'Strip LE & TE',
    category: 'wing',
    partMatchers: ['stick:le_stock', 'stick:te_stock'],
    params: ['wingEdgeStock', 'wingLePreset'],
    description: 'Full-height balsa/ply leading edge and triangular trailing edge strips.',
  },
  {
    id: 'wing.aileron',
    name: 'Aileron / Elevon',
    labelId: 'Aileron / Elevon',
    category: 'wing',
    partMatchers: ['aileron', 'stick:ail_hinge_spar', 'stick:aileron_stock'],
    params: ['controlSurface.enabled', 'controlSurface.spanStartPct', 'controlSurface.spanEndPct', 'controlSurface.chordPct'],
    description: 'Outboard roll (or mixed pitch+roll elevon) trailing-edge control surfaces.',
  },
  {
    id: 'wing.flap',
    name: 'Inboard Flaps',
    labelId: 'Flap Sayap Dalam',
    category: 'wing',
    partMatchers: ['flap', 'stick:flap_hinge_spar', 'stick:flap_stock'],
    params: ['flaps.enabled', 'flaps.spanStartPct', 'flaps.spanEndPct', 'flaps.chordPct'],
    description: 'Inboard high-lift trailing-edge flaps between root and ailerons.',
  },
  {
    id: 'wing.servo_bay',
    name: 'Wing Servo Hatch & Bearers',
    labelId: 'Hatch Servo Sayap',
    category: 'wing',
    partMatchers: ['servo_hatch_', 'servo_bearer', 'servo_block'],
    params: ['electronics.aileronServos.enabled', 'electronics.aileronServos.spanPct', 'electronics.aileronServos.chordPct'],
    description: 'Flush plywood servo hatch covers, bay bearers, and mounting blocks.',
  },
  {
    id: 'wing.wingtip_winglet',
    name: 'Wingtip & Winglet',
    labelId: 'Ujung Sayap & Winglet',
    category: 'wing',
    partMatchers: ['wing_tip', 'winglet'],
    params: ['tipStyle', 'hasWinglets', 'wingletPos', 'wingletHeight', 'wingletSweepDeg', 'wingletGapMm', 'wingletRemovable'],
    description: 'Sanded raked wingtips or vertical tip/inboard winglets with dowel pins & optional magnets.',
  },
  {
    id: 'wing.struts',
    name: 'Wing V-Struts',
    labelId: 'Strut Sayap V',
    category: 'wing',
    partMatchers: ['stick:wing_strut'],
    params: ['wingStruts', 'wingMount'],
    description: 'External V-struts bracing high-wing airframes from lower fuselage to wing spar.',
  },

  // ---- EMPENNAGE (TAIL) ----
  {
    id: 'tail.hstab_elevator',
    name: 'Horizontal Stabilizer & Elevator',
    labelId: 'H-Stab & Elevator',
    category: 'empennage',
    partMatchers: ['tail_stab', 'tail_elevator', 'stick:elev_joiner'],
    params: ['hasTail', 'hStabSpan', 'hStabChord', 'materials.tail'],
    description: 'Horizontal tailplane and split elevator halves joined by U-shaped music wire.',
  },
  {
    id: 'tail.vstab_rudder',
    name: 'Vertical Stabilizer (Fin) & Rudder',
    labelId: 'V-Stab (Sirip) & Rudder',
    category: 'empennage',
    partMatchers: ['tail_fin_', 'tail_rudder_'],
    params: ['vStabHeight', 'vStabRoot', 'vStabTip', 'vStabSweepDeg', 'vStabTipStyle', 'vStabOffsetMm', 'vStabRudder', 'vStabRudderPct'],
    description: 'Vertical fin (tailed or tailless winglet-style centre fin) and hinged rudder.',
  },
  {
    id: 'tail.booms',
    name: 'Twin Tail Booms',
    labelId: 'Boom Ekor Kembar',
    category: 'empennage',
    partMatchers: ['hasTwinBoom'],
    params: ['hasTwinBoom', 'hStabSpan'],
    description: 'Twin carbon tail booms carrying H-stab and twin fins behind a pusher pod.',
  },

  // ---- PROPULSION & NACELLE ----
  {
    id: 'prop.motor_prop',
    name: 'Motor, Spinner & Propeller / EDF',
    labelId: 'Motor, Spinner & Prop/EDF',
    category: 'propulsion',
    partMatchers: ['propulsion'],
    params: ['propulsion.mode', 'propulsion.motorWeightG', 'propulsion.motorThrustG', 'propulsion.propDiaMm', 'propulsion.edfDiaMm'],
    description: 'Main propulsion unit (tractor, pusher, dorsal pylon, twin wing, or EDF duct).',
  },
  {
    id: 'prop.twin_nacelle',
    name: 'Twin Wing Motor Nacelle & ESC Hatch',
    labelId: 'Nacelle Motor Twin & Hatch ESC',
    category: 'propulsion',
    partMatchers: ['nacelle_side_', 'nacelle_firewall', 'nacelle_top', 'nacelle_bot', 'nacelle_hatch_keeper'],
    params: ['propulsion.twinBodyGapMm', 'propulsion.twinLeadMm', 'propulsion.twinSpanRatio'],
    description: 'Spar-locked plywood crutch nacelle with magnetic top ESC hatch and ventilated ESC floor.',
  },

  // ---- LANDING GEAR ----
  {
    id: 'gear.main',
    name: 'Main Landing Gear & Gear Plate',
    labelId: 'Roda Utama & Plat Gear',
    category: 'gear',
    partMatchers: ['hp_gear_plate'],
    params: ['tricycleGear', 'fuseHeight', 'wingOffsetX'],
    description: 'Wire main landing gear legs, wheels, and fuselage plywood mounting plate.',
  },
  {
    id: 'gear.nose_steering',
    name: 'Nose Gear Strut & Steering Tiller',
    labelId: 'Roda Hidung & Steering Arm',
    category: 'gear',
    partMatchers: ['hp_steer_tray', 'stick:steer_pushrod'],
    params: ['tricycleGear', 'noseLength', 'fuseHeight'],
    description: 'Steerable nose oleo strut, tiller arm, steering pushrod, and fuselage steering servo.',
  },

  // ---- CONTROL LINKAGES ----
  {
    id: 'link.wing_surfaces',
    name: 'Aileron / Flap Servo Horn, Pushrod & Control Horn',
    labelId: 'Linkage Servo Sayap (Horn & Pushrod)',
    category: 'linkage',
    partMatchers: ['aileron', 'flap'],
    params: ['controlSurface.enabled', 'flaps.enabled', 'electronics.aileronServos.weightG'],
    description: 'Kinematic linkage from wing servo arm through pushrod to control surface horn.',
  },
  {
    id: 'link.tail_surfaces',
    name: 'Elevator & Rudder Pushrod Linkage',
    labelId: 'Linkage Ekor (Elevator & Rudder)',
    category: 'linkage',
    partMatchers: ['hp_servo_tray', 'tail_elevator', 'tail_rudder_'],
    params: ['hasTail', 'vStabRudder', 'electronics.tailServos.posX', 'electronics.tailServos.count'],
    description: 'Tail servo tray, pushrod runs, and elevator/rudder control horns.',
  },
  {
    id: 'link.control_horns_guides',
    name: 'Laser-Cut Control Horns & Pushrod Guides',
    labelId: 'Control Horn & Pemandu Pushrod',
    category: 'linkage',
    partMatchers: ['aileron', 'flap', 'tail_elevator', 'tail_rudder_'],
    params: ['controlSurface.enabled', 'hasTail', 'vStabRudder'],
    status: 'planned',
    description: 'Slotted plywood/fiberglass control horns and fuselage exit guides for bowden/music-wire pushrods.',
  },
  {
    id: 'wing.kit_jigs',
    name: 'Dihedral Gauge & Grain Arrows (2D Kit Aids)',
    labelId: 'Mal Dihedral & Arah Serat Kayu',
    category: 'wing',
    partMatchers: ['wing_joiner'],
    params: ['dihedralDeg', 'materials.wingRibs'],
    status: 'planned',
    description: 'Laser-cut dihedral angle jig and engraved wood grain-direction arrows on 2D cutting templates.',
  },

  // ---- AVIONICS & PAYLOAD ----
  {
    id: 'elec.battery',
    name: 'Flight Battery Pack',
    labelId: 'Baterai Utama',
    category: 'avionics',
    partMatchers: ['battery'],
    params: ['battery.chemistry', 'battery.cellsS', 'battery.parallelP', 'battery.mah', 'battery.posX'],
    description: 'LiPo or Li-ion 18650/21700 battery pack positioned for target CG.',
  },
  {
    id: 'elec.esc',
    name: 'ESC (Electronic Speed Controller)',
    labelId: 'ESC Brushless',
    category: 'avionics',
    partMatchers: ['elec_esc'],
    params: ['electronics.esc.posX', 'electronics.esc.weightG'],
    description: 'Brushless ESC mounted in nose bay, under battery shelf, or inside twin motor nacelles.',
  },
  {
    id: 'elec.fpv',
    name: 'FPV Camera, VTX & Receiver',
    labelId: 'Kamera FPV, VTX & RX',
    category: 'avionics',
    partMatchers: ['elec_vtx', 'elec_cam'],
    params: ['electronics.vtx.enabled', 'electronics.vtx.posX', 'electronics.fpvCam.enabled', 'electronics.fpvCam.posX', 'rxWeightG'],
    description: 'FPV nose camera, video transmitter with antenna, and RC receiver.',
  },
];
