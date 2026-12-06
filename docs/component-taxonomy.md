# AeroCAD Component & Parameter Taxonomy

Standard English aviation / RC CAD terminology mapped to AeroCAD `PlaneConfig` parameters and `StructuralPart` IDs.
Use these exact terms when sketching (`GAMBAR`), inspecting in **Studio Mode**, or prompting new geometric features.

## 1. Fuselage & Canopy
| ID | Standard Term | Key Parameters | Part IDs |
| --- | --- | --- | --- |
| `fuse.firewall` | Firewall & Motor Box | `motorBoxMm`, `noseCowlScale`, `materials.firewall` | `former_0`, `motor_box_*` |
| `fuse.nose_cowl` | Nose Cowling & Crown | `noseLength`, `noseCowlScale`, `fuseWidth`, `fuseHeight` | `crown_skin_nose`, `nose_bottom` |
| `fuse.windshield_apillar` | Windshield & A-Pillar | `fuseProfile`, `noseLength`, `wingOffsetX` | `skin:fuse`, `fuse_side` |
| `fuse.cabin_side_doors` | Cabin Side Walls & Battery Door | `fuseShape`, `tailTaper`, `tailTaperSide` | `fuse_side`, `battery_door` |
| `fuse.battery_hatch` | Top Battery Hatch & Keepers | `noseLength`, `battery.posX` | `battery_hatch`, `pod_hatch` |
| `fuse.rear_window` | Rear Omni-Vision Window & Hatch | `fuseProfile`, `tailUpsweep`, `electronics.tailServos.posX` | `rear_window_hatch` |
| `fuse.turtle_deck` | Turtle Deck & Stringers | `turtleDeck.*` | `deck_former_*`, `stick:deck_stringer` |
| `fuse.formers_longerons` | Formers, Keel & Longerons | `formerCount`, `fuseLength`, `fuseShape` | `former_*`, `fuse_keel`, `stick:longeron` |
| `fuse.battery_tray` | Battery Tray / Slide-in Shelf | `battery.posX`, `materials.batteryTray` | `battery_tray`, `battery_shelf` |

## 2. Wing & Tip
| ID | Standard Term | Key Parameters | Part IDs |
| --- | --- | --- | --- |
| `wing.ribs` | Wing Ribs (Root, Standard, Tip) | `airfoil`, `ribCount`, `ribThickness`, `rootChord`, `tipChord` | `rib_*` |
| `wing.spars` | Main & Rear Spars + Joiner | `spars`, `dihedralDeg`, `materials.wingJoiner` | `spar:*`, `wing_joiner`, `spar_box` |
| `wing.le_te_stock` | Leading Edge (LE) & Trailing Edge (TE) Stock | `wingEdgeStock`, `wingLePreset` | `stick:le_stock`, `stick:te_stock` |
| `wing.aileron` | Aileron / Elevon | `controlSurface.*` | `aileron`, `stick:ail_hinge_spar` |
| `wing.flap` | Inboard Flaps | `flaps.*` | `flap`, `stick:flap_hinge_spar` |
| `wing.servo_bay` | Wing Servo Hatch & Bearers | `electronics.aileronServos.*` | `servo_hatch_*`, `servo_bearer` |
| `wing.wingtip_winglet` | Wingtip & Winglet | `tipStyle`, `hasWinglets`, `wingletPos`, `wingletHeight`, `wingletSweepDeg`, `wingletRemovable` | `wing_tip`, `winglet` |
| `wing.struts` | Wing V-Struts | `wingStruts`, `wingMount` | `stick:wing_strut` |

## 3. Empennage (Tail)
| ID | Standard Term | Key Parameters | Part IDs |
| --- | --- | --- | --- |
| `tail.hstab_elevator` | Horizontal Stabilizer & Elevator | `hasTail`, `hStabSpan`, `hStabChord` | `tail_stab`, `tail_elevator` |
| `tail.vstab_rudder` | Vertical Stabilizer (Fin) & Rudder | `vStabHeight`, `vStabRoot`, `vStabTip`, `vStabSweepDeg`, `vStabTipStyle`, `vStabOffsetMm`, `vStabRudder`, `vStabRudderPct` | `tail_fin_*`, `tail_rudder_*` |
| `tail.booms` | Twin Tail Booms | `hasTwinBoom`, `hStabSpan` | — |

## 4. Propulsion, Landing Gear, Linkages & Avionics
| ID | Standard Term | Key Parameters | Part IDs |
| --- | --- | --- | --- |
| `prop.motor_prop` | Motor, Spinner & Propeller / EDF | `propulsion.mode`, `motorWeightG`, `propDiaMm`, `edfDiaMm` | — |
| `prop.twin_nacelle` | Twin Wing Motor Nacelle & ESC Hatch | `twinBodyGapMm`, `twinLeadMm`, `twinSpanRatio` | `nacelle_*` |
| `gear.main` | Main Landing Gear & Gear Plate | `tricycleGear`, `fuseHeight` | `hp_gear_plate` |
| `gear.nose_steering` | Nose Gear Strut & Steering Tiller | `tricycleGear`, `noseLength` | `hp_steer_tray`, `stick:steer_pushrod` |
| `link.wing_surfaces` | Aileron / Flap Servo Horn, Pushrod & Control Horn | `controlSurface.*`, `flaps.*`, `electronics.aileronServos.weightG` | — |
| `link.tail_surfaces` | Elevator & Rudder Pushrod Linkage | `hasTail`, `vStabRudder`, `electronics.tailServos.*` | `hp_servo_tray` |
| `elec.battery` | Flight Battery Pack | `battery.*` | `battery` |
| `elec.esc` | ESC (Electronic Speed Controller) | `electronics.esc.*` | — |
| `elec.fpv` | FPV Camera, VTX & Receiver | `electronics.vtx.*`, `electronics.fpvCam.*`, `rxWeightG` | — |
