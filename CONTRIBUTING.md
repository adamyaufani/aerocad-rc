# Panduan Kontribusi & Pembagian Tim — AeroCAD RC

Dokumen ini mengatur pembagian tanggung jawab antara **Tim Claude** dan **Tim Gemini (Antigravity)** agar pengerjaan paralel berjalan rapi tanpa sering terjadi *merge conflict*.

## Pembagian Area Kerja

| Area | Tim Claude | Tim Gemini (Antigravity) |
|---|---|---|
| **Core CAD & Konstruksi** | `src/core/parts/`, `src/core/geometry/`, `src/core/hardware/`, `src/core/buildStyle.ts` — geometri struktural (*built-up balsa/ply*, joinery, wing saddle, tail lattice, kerf & proses manufaktur) | `src/core/aero/`, `src/core/structure/`, `src/core/airfoil/`, `src/store/presets.ts` — fisika & simulasi (aerodinamika, stress/wing flex, CG & weight-balance, preset balancing, profil airfoil) |
| **Ekspor Manufaktur** | `src/core/exporters/` (`layout2d.ts`, `dxfExporter.ts`, `svgExporter.ts`, `strokeFont.ts`) — aturan laser-cut, nesting part 1:1, kode ukir & pola baut | `src/core/exporters/` (`planSvgExporter.ts`, `pdfTiledExporter.ts`, `stlExporter.ts`) — blueprint plan, tata letak cetak A4, validasi ekspor PDF & STL |
| **UI, 3D Viewport & UX** | `src/components/inspector/` (`SavedDesignsPanel.tsx`, kontrol konstruksi & hardware) | `src/components/viewport3d/`, `src/components/template2d/`, `src/index.css` — interaksi 3D (ViewCube, kamera, overlay heatmap/aero), responsivitas mobile, polish UI |
| **QA, Testing & Release** | Unit test untuk geometri & nesting | QA end-to-end (uji 18 kombinasi preset × build style, uji visual browser live), optimasi bundle/code-splitting, dan kesiapan deploy Vercel |

## Aturan Kerja Git & Sinkronisasi

1. **Branch terpisah per fitur:**
   - Tim Claude: `claude/<nama-fitur>`
   - Tim Gemini: `gemini/<nama-fitur>`
2. **Kontrak file bersama (`src/core/types.ts`, `src/store/usePlaneStore.ts`, `src/App.tsx`):**
   - Perubahan schema atau store sebaiknya dilakukan lewat commit/PR kecil lebih dulu dan dicatat singkat agar tim lain bisa langsung *rebase*/*pull*.
3. **Checklist wajib sebelum merge ke `main`:**
   ```bash
   npx tsc -b
   npx oxlint
   npx vite build
   ```
   Pastikan **0 error** dan **0 warning** pada typecheck & lint.
4. **Cross-Review & Catatan Handoff:**
   - Tim yang menyelesaikan fitur besar dapat meminta tim lain menjalankan QA & verifikasi regresi, lalu mencatat temuan secara terstruktur (mis. via issue GitHub atau file catatan review).

## Atribusi Kontributor di Git

Sertakan trailer `Co-Authored-By` pada pesan commit sesuai tim yang berkontribusi:

```text
Co-Authored-By: Gemini (Antigravity) <noreply@google.com>
Co-Authored-By: Claude <noreply@anthropic.com>
```
