# Saran Pengembangan — AeroCAD RC

Daftar ide peningkatan prioritas dengan prinsip **best practice manufaktur, kemudahan produksi (laser-cut / polyfoam), dan tampilan semi-scale**.

---

## 1. Struktur Fuselage Lebih Kokoh & Siap Produksi
- **Side Keels / Crutches (`Chamfer` & `Oval`):** Tambahkan **2× Side Keel / Crutch (kiri & kanan)** hasil potong laser pada `src/core/parts/fuseKeels.ts` dengan slot *half-lap* ke setiap former (kerangka silang penuh Atas + Bawah + Kiri + Kanan) agar kekakuan lateralnya setara dengan `Box`.
- **Top Wall & Bottom Wall berongga peringan:** Tambahkan papan atas (*top deck*) dan papan bawah (*bottom sheet*) fuselage dengan **rongga peringan (*lightening cutouts* / *truss bays*)** agar bodi jauh lebih kaku terhadap puntiran tanpa menambah bobot berlebih (sekaligus berfungsi sebagai *hatch* akses baterai/ESC di bagian atas).
- **Motor Mount Doubler Plywood:** Tambahkan **pelat *doubler* plywood 3 mm** (lapis ganda / `2×` di belakang firewall) untuk dudukan motor agar lebih kuat menahan torsi, getaran, dan benturan hidung (ikut terhitung di W&B dan muncul otomatis di `Parts Sheet 1:1` / DXF).

## 2. Sayap Copotable (*Detachable / Plug-In Wing*) — High, Mid & Low Wing
Agar pesawat mudah dibawa di mobil/motor dan cepat dirakit di lapangan, sistem sayap bongkar-pasang dibagi menjadi 2 konsep teknis sesuai jenis *mount*:

- **A. High-Wing & Low-Wing (*1-Piece Bolt-On Wing*):**
  - **Pengunci Depan (LE):** 1–2 **Front Dowel** (kayu/karbon Ø5–6 mm) yang menancap masuk ke lubang former depan *wing saddle*.
  - **Pengunci Belakang (TE):** 2 **Nylon Wing Bolts (M4/M5)** menembus pelat *doubler* plywood di TE sayap menuju *Wing Bolt Plate* (dengan *blind-nut / T-nut*) di dalam fuselage.
  - **Alternatif Trainer Pemula:** Opsi **Rubber Band Mount** (2 pasak kayu melintang bodi untuk karet gelang sayap — sayap lepas aman saat *hard landing*).
- **B. Mid-Wing, Flying Wing, Delta & Pesawat Besar >1,4 m (*2-Piece Plug-In Wing*):**
  - **Main Joiner Tube + Sleeve:** Pipa karbon/aluminium utama (Ø8–12 mm) yang masuk ke **selongsong (*wing tube sleeve*)** di rib pangkal `R0`–`R2` (rib pangkal otomatis dibuat dari *Plywood 3 mm* agar kuat menahan beban tekuk).
  - **Anti-Rotation Pin:** 1 pasak kecil (Ø3–4 mm) di belakang *Main Spar* pada rib root `R0` yang masuk ke lubang *side wall* bodi agar sudut *incidence* terkunci dan tidak berputar.
  - **Pengunci Tarik (*Wing Retention*):** Tab *plywood* kecil menonjol dari rib root `R0` masuk ke dalam bodi untuk dikunci 1 baut M3/M4 (atau karet/klip) agar sayap tidak bergeser keluar saat manuver G tinggi.
  - **Konektor Servo Cepat:** Lubang *MPX / servo extension* di `R0` & *side wall* supaya kabel aileron tinggal colok-lepas.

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
