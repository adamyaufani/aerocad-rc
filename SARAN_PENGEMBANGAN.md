# Saran Pengembangan — AeroCAD RC

Daftar ide peningkatan prioritas dengan prinsip **best practice manufaktur, kemudahan produksi (laser-cut / polyfoam), dan tampilan semi-scale**.

---

## 1. Struktur Fuselage `Chamfer` & `Oval` Lebih Kokoh (*Side Keels / Crutches*)
- **Latar belakang:** Saat ini bodi `Box` sudah sangat kaku berkat *Side Wall* penuh kiri–kanan, sedangkan `Chamfer` / `Oval` baru memiliki *Top & Bottom Keel* + 4 longeron sehingga kekakuan lateralnya lebih rendah.
- **Usulan:** Tambahkan **2× Side Keel / Crutch (kiri & kanan)** hasil potong laser pada `src/core/parts/fuseKeels.ts` dengan slot *half-lap* ke setiap former (mengikuti pola kit balsa klasik: kerangka silang penuh Atas + Bawah + Kiri + Kanan).

## 2. Part Siap Laser-Cut Tambahan (dari Referensi Kit Balsa)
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
