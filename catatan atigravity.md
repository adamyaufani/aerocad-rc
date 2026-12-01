# Catatan QA Antigravity — AeroCAD RC

Hasil pengecekan otomatis (build, lint, 18 kombinasi preset × build style, seluruh eksportir) dan pengujian visual/interaktif di browser (`http://localhost:5174/`) setelah commit `19a37a3`.

## Status Umum (PASS)
- **Typecheck & Lint:** `npx tsc -b` dan `npx oxlint` lolos dengan **0 error, 0 warning** (32 file).
- **Production Build:** `npx vite build` berhasil (catatan: bundle utama masih ~1,85 MB / belum di-code-split).
- **Uji 18 Kombinasi (9 Preset × `foam` & `builtup`):** **0 crash, 0 `NaN`/`Infinity`** di geometri 3D, kalkulasi CG/stress/aero, dan semua 5 eksportir (SVG 1:1, DXF, PDF A4 Tiled, Plan PDF, Binary STL).
- **Browser Console & Network:** **0 console error**, **0 failed request**.
- **3D Viewport (`Built-up Balsa/Ply` & `Hybrid Ply + Foam`):** Balsa lattice tail (stab/elevator & fin/rudder), longeron, wing saddle formers, servo tray, pelat hold-down, dan landing gear terpasang rapi tanpa part melayang atau z-fighting di mode `X-Ray`, `Solid`, dan `Skeleton`.
- **Named Saved Designs & Hardware Classes:** Fitur `Simpan Sebagai…`, buka, rename, timpa, hapus, serta kelas hardware (motor, EDF, baterai LiPo/Li-Ion, servo, ESC, VTX, FPV cam) bekerja normal tanpa `NaN`.

---

## Daftar Temuan untuk Diperbaiki

### 1. [Sedang] Kode ukir rib bertumpuk dengan judul rib di `Parts Sheet 1:1`
- **Lokasi kemungkinan:** `src/core/exporters/svgExporter.ts` / `src/core/exporters/layout2d.ts` / `src/core/parts/structuralParts.ts`
- **Reproduksi:** Buka `Plan & Template 1:1` → `Parts Sheet 1:1` pada preset `Trainer High-Wing` atau `Sport / Aerobatic`.
- **Gejala:** Kode ukir ungu (`R0`, `R1`, dst.) digambar tepat di atas teks judul rib hitam (`R0 Root (2x)`, `R1 (2x)`, dst.), sehingga kedua teks saling menimpa dan sulit dibaca.
- **Saran perbaikan:** Geser posisi label judul/subjudul rib (misalnya diletakkan di bawah garis bawah rib seperti part lain, atau geser horizontal agar tidak bertabrakan dengan stroke kode ukir di dalam badan rib).

### 2. [Sedang] Teks subjudul rib meluber menimpa Former `F2`–`F4` di `Parts Sheet 1:1`
- **Lokasi kemungkinan:** `src/core/exporters/svgExporter.ts` / `src/core/exporters/layout2d.ts`
- **Reproduksi:** Buka `Parts Sheet 1:1` pada `Trainer High-Wing` atau `Sport / Aerobatic`.
- **Gejala:** Teks catatan rib (`... — Jig tab: potong setelah lem kering`) memanjang ke kanan melewati batas kolom rib dan menimpa sisi kiri former `F2`, `F3`, dan `F4`.
- **Saran perbaikan:** Perpendek teks subjudul per-rib (pindahkan penjelasan panjang jig tab ke legenda/header sheet sekali saja) atau perlebar jarak antar-kolom sesuai lebar maksimum teks.

### 3. [Rendah] Ujung `Sirip (Fin) (1x)` menyentuh tepi kanan sheet & label `F5` menabrak label grid A4
- **Lokasi kemungkinan:** `src/core/exporters/layout2d.ts` dan `src/core/exporters/svgExporter.ts`
- **Reproduksi:** Buka `Parts Sheet 1:1` pada `Trainer High-Wing` (`797 × 1330 mm`) dengan `Grid A4` aktif.
- **Gejala:**
  - Di pojok kanan bawah (`R4-C4` / `R5-C4`), ujung belakang `Sirip (Fin) (1x)` sedikit menyentuh/terpotong tepi kanan lembar SVG.
  - Label `F5 @ X=573 (1x)` bertabrakan dengan teks `A4 Page R3-C2`.
- **Saran perbaikan:** Pastikan `sheetW` menghitung bounding box aktual semua part ditambah `margin` kanan (termasuk label/ekor), dan beri sedikit offset/latar atau posisi aman agar label part tidak menabrak teks pojok kiri-atas grid A4.

### 4. [Rendah] Pergeseran CG default pada beberapa kombinasi preset × build style
- **Lokasi kemungkinan:** `src/store/presets.ts` / `src/core/buildStyle.ts`
- **Hasil uji otomatis:**
  - `trainer/foam`: `23.2% MAC` (`NOSE_HEAVY`) — kemungkinan akibat tambahan massa landing gear / kelas motor real.
  - `flying_wing/builtup`: `22.9% MAC` (`TAIL_HEAVY`)
  - `delta/builtup`: `22.4% MAC` (`TAIL_HEAVY`)
  - `twin_motor/builtup`: `33.1% MAC` (`TAIL_HEAVY`)
- **Saran perbaikan:** Sesuaikan `battery.posX` default pada `trainer` (atau saat `applyBuildStyle` berpindah gaya konstruksi) agar preset default berada di zona `SAFE`.

### 5. [Rendah] Tombol `Simpan` pada desain baru yang belum diberi nama tidak merespons
- **Lokasi kemungkinan:** `src/components/inspector/SavedDesignsPanel.tsx`
- **Reproduksi:** Pada desain baru (belum pernah disimpan dengan nama), klik langsung tombol `Simpan`.
- **Gejala:** Tidak ada aksi visual yang terjadi; pengguna harus mengklik `Simpan Sebagai…` terlebih dahulu.
- **Saran perbaikan:** Jika desain belum memiliki nama/ID tersimpan, klik `Simpan` sebaiknya otomatis memicu alur `Simpan Sebagai…` (membuka input nama) atau menonaktifkan tombol dengan tooltip yang jelas.

### 6. [Rendah] Selisih 1 g pada slider `Berat Motor / EDF (per unit)`
- **Lokasi kemungkinan:** `src/components/inspector/InspectorPanel.tsx`
- **Reproduksi:** Di tab `Body`, geser `Berat Motor / EDF (per unit)` ke nilai `25` atau `85`.
- **Gejala:** Label menampilkan `26 g` / `86 g` (selisih 1 g). Kemungkinan nilai `min` slider tidak kelipatan `step`, sehingga fungsi `snap` di `SliderControl` (`min + Math.round((raw - min) / step) * step`) membulatkan ke grid yang bergeser 1 g (misalnya `min=16, step=5` menghasilkan `16, 21, 26, ...`).
- **Saran perbaikan:** Samakan `min` slider dengan kelipatan `step` (misalnya `min={15}` atau `step={5}` dengan `min={15}` / `min={20}`).
