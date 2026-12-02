# Saran Pengembangan — AeroCAD RC

Daftar ide peningkatan prioritas dengan prinsip **best practice manufaktur, kemudahan produksi (laser-cut / polyfoam), dan tampilan semi-scale**.

---

## 1. Struktur Fuselage Lebih Kokoh & Siap Produksi
- **Side Keels / Crutches (`Chamfer` & `Oval`):** Tambahkan **2× Side Keel / Crutch (kiri & kanan)** hasil potong laser pada `src/core/parts/fuseKeels.ts` dengan slot *half-lap* ke setiap former (kerangka silang penuh Atas + Bawah + Kiri + Kanan) agar kekakuan lateralnya setara dengan `Box`.
- **Top Wall & Bottom Wall berongga peringan:** Tambahkan papan atas (*top deck*) dan papan bawah (*bottom sheet*) fuselage dengan **rongga peringan (*lightening cutouts* / *truss bays*)** agar bodi jauh lebih kaku terhadap puntiran tanpa menambah bobot berlebih (sekaligus berfungsi sebagai *hatch* akses baterai/ESC di bagian atas).
- **Motor Mount Doubler Plywood:** Tambahkan **pelat *doubler* plywood 3 mm** (lapis ganda / `2×` di belakang firewall) untuk dudukan motor agar lebih kuat menahan torsi, getaran, dan benturan hidung (ikut terhitung di W&B dan muncul otomatis di `Parts Sheet 1:1` / DXF).

## 2. Sayap Copotable Terpadu (*Unified 2-Piece Plug-In Wing* — High, Mid & Low Wing)
**Konsep Utama (Satu Sistem untuk Semua Tipe):**
Baik **High-Wing**, **Mid-Wing**, maupun **Low-Wing** (termasuk Flying Wing, Delta, dan Plank) menggunakan **1 mekanisme seragam: sayap 2-piece (*kiri & kanan*) yang menempel rata ke *side wall* bodi** — sehingga:
- **High-Wing** tidak ditumpangkan di atas bodi (sayap menempel di sisi samping bagian atas; kontur atas *side wall* / atap kabin disesuaikan sejajar profil atas airfoil).
- **Low-Wing** tidak digantung di bawah bodi (sayap menempel di sisi samping bagian bawah; kontur bawah *side wall* disesuaikan sejajar profil bawah airfoil).
- **Keuntungan:** tidak ada coakan *saddle* besar yang melemahkan *side wall*, kode & manufaktur jauh lebih sederhana (1 sistem untuk semua), bodi jauh lebih kokoh, dan semua pesawat otomatis mudah dibongkar-pasang.

**Detail Teknis Mekanisme Plug-In:**
- **Main Joiner Tube + Sleeve:** Pipa karbon/aluminium utama (Ø8–12 mm) menembus *side wall* kiri–kanan masuk ke **selongsong (*wing tube sleeve*)** di rib pangkal `R0`–`R2` (rib pangkal otomatis *Plywood 3 mm* agar kuat menahan beban tekuk).
- **Anti-Rotation Pin:** 1 pasak kecil (Ø3–4 mm) di belakang *Main Spar* pada rib root `R0` yang masuk ke lubang *side wall* bodi agar sudut *incidence* terkunci dan tidak berputar.
- **Pengunci Tarik (*Wing Retention*):** Tab *plywood* kecil menonjol dari rib root `R0` masuk ke dalam bodi untuk dikunci 1 baut M3/M4 (atau klip/karet) agar sayap tidak bergeser keluar saat manuver G tinggi.
- **Konektor Servo Cepat:** Lubang *servo wire / MPX* di `R0` & *side wall* supaya kabel aileron tinggal colok-lepas.

## 3. Part Siap Laser-Cut Tambahan (dari Referensi Kit Balsa)
- **Laser-Cut Wingtip Bow (`2×`):** Saat `tipStyle === 'rounded'` di mode `builtup`, hasilkan part lengkungan ujung sayap berbentuk C dari lembaran balsa (siap potong di `Parts Sheet 1:1`, DXF, PDF A4) agar ujung sayap membulat bisa langsung dilem ke rib terluar.
- **Servo Mount Frame (`2×`):** Frame dudukan servo sayap dengan lubang baut sekrup sesuai kelas servo (`getServoSize`), masuk ke `Parts Sheet 1:1`.

## 3. Canopy / Kaca Kabin Menempel Rangka
- **Latar belakang:** `Canopy3D` sementara disembunyikan karena masih menggelembung di luar kontur former/longeron.
- **Usulan:** Desain ulang canopy/windshield agar mengikuti persis bidang antar-former rangka (dan opsional menghasilkan template pola plastik mika/asetat 2D untuk kaca depan Cessna).

## 4. Editor Profil Samping Berbasis Titik Kontrol (*Semi-Scale Customizer*)
- Tambahkan editor 2D ringan berisi **6–8 titik kontrol terurut** (hidung → kabin → ekor) agar pengguna bisa membentuk siluet *semi-scale* sendiri (Cessna, Piper Cub, Warbird, Jet) tanpa risiko kurva rusak (*non-freehand*), yang langsung memperbarui 3D, former, dan template 1:1 secara real-time.

## 5. Performa & Skala *Go Public*
- **Web Worker:** Pindahkan komputasi geometri berat dan ekspor PDF/DXF/STL ke *background thread* jika jumlah part makin kompleks.
- **Code Splitting:** Pecah chunk Three.js/drei (`index-*.js` ~1,5 MB) agar waktu muat awal lebih cepat.
- **Cloud Save & Share Link (opsional saat publik):** Backend ringan untuk akun pengguna, simpan desain di cloud, dan berbagi tautan desain.
- **WASM (opsional jangka panjang):** Integrasi OpenCASCADE WASM (`replicad`) jika suatu saat dibutuhkan ekspor format `.STEP` kelas industri.
