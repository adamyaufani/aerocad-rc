# AeroCAD — Parametric RC Plane Studio

Web-based 3D parametric CAD & simulation studio for designing, balancing, simulating, and exporting RC aircraft templates.

## Features
- **9 Airframe Presets**: Trainer High-Wing, Sport/Aerobatic, Motor Glider, Plank Wing, Swept Flying Wing, Delta Wing, Jet EDF (50–80mm ducted), Twin Motor Wing, and Twin-Boom Pusher.
- **14 Airfoil Profiles**: Stepped Polyfoam **KFm2 / KFm3 / KFm4**, **MH60 (10%/12%)**, **MH32 (8.7%)**, **MH45 Reflex**, **S5010 Reflex**, and **NACA 4-digit** classics.
- **Mixed-Material Per-Part System**: Default **Polyfoam 5mm**, combinable with **Plywood 3mm** (firewall, battery tray, wing joiner), **Balsa**, **Foamboard**, **Carbon Tube**, **Pine Strip**, and **LW-PLA**.
- **Fusion-360-Style 3D Viewport**: Orbit/Pan/Zoom, interactive ViewCube, `PERSP/ORTHO`, `360°` auto-rotate, Dark/Light themes, X-Ray / Solid / Skeleton / Stress / Aero views.
- **Modular Internal Elements & Real-Time CG**: Multi-Spar builder, LiPo & Li-Ion (`18650`/`21700`, `2S–6S`, `1P/2P`, `mAh`) Battery Bay with clearance check, 3D Electronics (Wing Servos, Tail Servos, ESC, VTX, FPV Cam), and live CG/Weight-Balance calculator.
- **Real-Time Simulations**:
  - **Structural Strength**: Euler-Bernoulli wing bending (`1G–10G`), 3D stress heatmap, wing flex deflection, and safety factor.
  - **Aerodynamics**: Lifting-Line lift distribution, streamlines, stall/cruise speed, glide ratio (`L/D`), and tip-stall risk detection.
- **1:1 Manufacturing & CAD Exports**: Multi-Page **A4 Tiled PDF (1:1)**, **Top-View Plan PDF**, **SVG 1:1**, **AutoCAD R12 DXF** (per-material layers for Fusion 360 & LightBurn), and **Binary STL**.

## Development & Vercel Deployment
```bash
npm install
npm run dev
npm run build
```

Deploy directly on [Vercel](https://vercel.com) — `vercel.json` is preconfigured (`npm run build` → `dist`).

## Contributors
- **[@adamyaufani](https://github.com/adamyaufani)** — Creator & Maintainer
- **Tim Claude** — Built-up Balsa/Ply CAD, Structural Joinery, Hardware Classes, Saved Designs & Laser-Cut Exporters
- **Tim Gemini (Antigravity)** — 3D Viewport & Simulation Polish, Responsive UI, Plan/2D Fixes & End-to-End QA

Lihat [CONTRIBUTING.md](CONTRIBUTING.md) untuk pembagian kerja tim dan alur kontribusi.
