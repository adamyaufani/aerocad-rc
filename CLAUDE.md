# AeroCAD RC — catatan proyek untuk Claude

Web app CAD parametrik untuk merancang pesawat RC dan menghasilkan **kit laser balsa/ply** (template 1:1, DXF, PDF, STL) plus estimasi berat/CG, kekuatan sayap, dan aero. UI berbahasa Indonesia; kode, komentar, dan pesan commit dalam bahasa Inggris.

Fokus produk: **gaya Built-up (kit laser balsa/ply)**. Gaya Hybrid (ply + kulit foam) dipertahankan; gaya Foam murni belum ada.

## Perintah

```bash
npm run dev        # Vite dev server (biasanya sudah jalan di http://localhost:5174)
npm run test       # Vitest — wajib lolos sebelum commit
npx tsc -b         # type-check (noUnusedLocals/Parameters aktif)
npm run lint       # oxlint
npm run build      # tsc -b && vite build (sama dengan build Vercel)
```

## Stack

React 19 + TypeScript + Vite 8, three.js via @react-three/fiber + drei, zustand (store), pdf-lib (dimuat lazy), clipper-lib (offset/potong poligon), Vitest. Deploy: Vercel auto-deploy dari `main` di GitHub `adamyaufani/aerocad-rc`.

## Arsitektur

`PlaneConfig` (src/core/types.ts) adalah satu-satunya input; semua output diturunkan darinya.

```
store/usePlaneStore.ts      config + UI state, saved designs (localStorage), session persist
core/model.ts               computeModel(cfg) → { parts, sticks }, memo WeakMap per objek config
core/parts/                 MODEL PART (sumber tunggal untuk 3D, template, W&B)
  structuralParts.ts        orchestrator + barrel export (import dari sini)
  types.ts                  Vec2, PartKind, PartHole, StructuralPart, StickPart, konstanta
  wing.ts                   rib (slot joiner, lubang/takikan spar, potong LE/TE, jig tab; lubang peringan: bay antar spar /
                            di belakang spar terakhir yang cukup panjang = deret 2–3 lubang dengan web 6 mm; bila terlalu tipis, lubang bundar
                            sebesar tebal profil mengizinkan, web 4,5 mm) + joiner;
                            getWingPin: pin anti-putar sayap colok (R0, R1, side wall);
                            getWingLockTab: tab pengunci ply + baut M3 (R0, R1, side wall; hanya bila ada side wall)
  sparJoin.ts               sambungan sayap colok ber-strut (Built-up, side wall, main spar tube carbon): spar tiap belahan
                            masuk sampai garis tengah, ditahan spar box ply (plat depan/belakang + cap, terowongan V
                            mengikuti dihedral — Cessna v2: kotak lurus, terowongan ditinggikan sebesar kenaikan dihedral, hanya 1 mm di bawah cap bawah + 1 tab setinggi plat agar kepala jendela kabin sejajar, tab ke side wall); menggantikan joiner ply (getSparJoin)
  geometry/joinTube.ts      flying wing Built-up (hasTail false, sayap colok di pod): getWingJoinTube = 1 tube carbon pendek lurus
                            (Ø main spar) menembus R0–R1(+) kiri, pod, kanan, di jendela bebas spar (antara main & rear spar);
                            spar berhenti di R0 (getSparCut perHalf), former pod utuh (tanpa belahan sayap) + 2 former ply spar box
                            (getFormerStationsX menambah stasiun, pita solid di tube) + cap atas/bawah (buildJoinTubeBox), tube di
                            cut list (joinTubeSticks, kind 'spar_joiner'); joiner ply tidak dipakai. Juga pod box: tube & tab pengunci
                            menembus side wall (lubang + slot), tanpa joiner ply / lock side wall; cap di antara dinding dalam. getTubeLock: tab ply di R0/R1 menempel muka belakang
                            former spar box belakang, turun di bawah terowongan, baut M3 ke T-nut di former; former pod di belakang spar box
                            rim 6 mm, di depannya solid (hanya bukaan baterai+tray bila dilewati baterai, selain itu lubang kabel bulat)
  podSheets.ts              pod flying wing Built-up (semua bentuk): kulit balsa 2 mm di atas & bawah (slot peringan kecil per bay: sepasang di kiri-kanan keel, 1 di tengah pada box; hatch, bay hidung bawah & spar box tetap solid), ditekuk via warp sepanjang pod;
                            melintang: chamfered = bagian datar, box = selebar badan (di atas side wall), oval = membungkus ±50° dari
                            sumbu (v = panjang busur elips); atas depan = hatch baterai (PHATCH) sampai former di belakang baterai
                            (tube: di depan spar box), 4 magnet Ø6 di blok ply 12 mm (PMAG) dekat kedua ujung hatch: box menempel
                            side wall, chamfered di sudut datar, selain itu di samping keel atas; kode PTOP/PBOT
  fuselage.ts               former (mount motor, takikan longeron, wing saddle, dowel, tab side wall) + battery tray;
                            motor box ply (Cessna asli); v2: firewall laminasi (getFirewallLayers) + nose ring (buildNoseRing)
  fuseSides.ts              side wall fuselage box Built-up (dibentang/ditekuk via `warp`, slot tab former,
                            saddle sayap, bukaan truss Warren di bay belakang; Cessna v2 (ikut sisi C182, getV2CabinPlan):
                            jendela pintu persegi (sampai tiang B 0,63c, sill 0,13H) + jendela belakang teardrop sampai stasiun cabinBack (Piper: tiang B 0,537c, sill 0,08H) (former rendah F5 hanya sampai bawah tray servo ekor; side wall tetap
                            punya tiang penuh di F5 + pita solid sepanjang tray F5→F6 (SideBand); keep zone yang jadi pulau
                            di bukaan truss disambung ke tepi bawah), bukaan besar
                            di bawah jendela (terpotong di former), notch di depan tiang untuk mika windshield yang membungkus
                            ke samping (bibir atap = lipLoop: ikut airfoil di atas & hidung LE, margin 4 mm hanya di bawah), bay belakang truss (v2: sudut bukaan rounded R4; pod flying wing box: lattice X rapat, sel ≈ 0,7× tinggi dinding, R0 hanya bingkai 6 mm), jendela peringan persegi sudut bulat di panel hidung; side wall
                            kanan jadi part sendiri `fuse_side_r` dengan pintu baterai berengsel atas (sementara dimatikan di salinan Cessna, getBatteryDoorSpanX; hanya Piper) (mulai di tiang jendela)
                            + 2 blok magnet); getFuseInnerWidth()
  fuseSheets.ts             top/bottom sheet ekor Built-up (balsa 2 mm, lubang peringan per bay + rib tengah — Cessna v2: 1 lubang
                            per sisi per bay tanpa rib silang, rib tengah bawah sempit; atas mulai
                            setelah slope jendela belakang Cessna (mika), bawah dari TE sayap (Cessna: + potongan kabin solid dari cowl,
                            sambungan di former dekat TE); ditekuk via `warp`,
                            slot tab fin di sheet atas; getTailSheetTopY dipakai topAt fin); Cessna: slope jendela belakang = hatch
                            (frame ply 1,5 mm untuk mika + 4 magnet di blok sudut), akses servo ekor
  fuseFrameParts.ts         badan rangka (box + chamfer digabung; Cessna Chamfer Built-up SELALU badan rangka, opsi Box / toggle
                            dihapus dari UI, getFuseFrame mengabaikan enabled; cfg.fuseFrame, geometri di geometry/fuseFrame.ts; model pertama: Cessna
                            172 Chamfer, di belakang kabin = getFuseFrameStartX): former = penampang penuh (sudut atas & bawah terpisah:
                            kotak / serong / bulat, ukuran = fraksi setengah dimensi terkecil), di pita tengah menyempit setebal side wall
                            (tab hanya di pita); side wall = pita tengah saja (getSideWallTopY/BotY → frameBandAt), memanjang sampai ekor;
                            6 stringer balsa 3×5 (tengah + 2 sudut, atas & bawah) di takikan terbuka former (frameStringers, cut list
                            frame_stringer; 3 bawah mulai di firewall, 3 atas di former penuh pertama di belakang F4; F4 = former rendah sampai sill jendela (getV2WindowSillY) agar tidak ada tiang di jendela belakang; former kecil di lutut kaca belakang F4–F5 (buildRearGlassFormer, getV2RearGlassKnee, id rear_glass_former) penopang sheet balsa lekukan jendela belakang, puncaknya diturunkan setebal sheet; sheet balsa 1,5 mm ditekuk menutup atas badan former kecil → muka depan F5 = buildRearGlassSheet, id rear_glass_sheet, F5 tidak dicoak); sudut bawah membulat dari firewall
                            sampai ekor (former kabin: applyFrameCaps, side wall berhenti di atasnya = getSideWallBotY; battery shelf naik
                            agar slotnya tetap di wall, gear plate jadi doubler di bawah shelf, fitting strut di tepi bawah wall); sudut atas
                            mulai 0 di F4 (getFrameTopStartX = cabinEnd, TE sayap) dan penuh di F6 (frameRampAt/frameAtX, hasFrameTop), jadi F6
                            sudah penampang rangka penuh dan ekor menyambung mulus; ekor box ply 3 mm (tailBox, default on;
                            getFrameTailBox): modul ekor dengan stasiun sendiri (getTailModuleStations: depan box 22 mm di depan LE stab, tail post;
                            jumlah former hanya membagi rangka F(rearStepEnd) → depan box, kabin tetap (pintu baterai utuh), tanpa former rendah
                            di cabinBack, bay di depan box ≤ 150 mm; kaki depan sirip menumpang stringer
                            tengah atas) depan box → ujung = wall ekor sendiri (fuse_side(_r)_tailbox, potongan wall di belakang seam dovetail
                            di depan box, bukaan peringan per bay kecuali bay belakang) + plat atas/bawah (buildTailBoxPlates, slot tab sirip), former
                            box polos (buildTailBoxFormer), stab lewat slot wall ekor; pita side wall lurus sampai former depan box (former kotak, sudut rangka penuh sampai
                            situ; di dalam box radius amplas = tebal ply, frameAtX), stringer berhenti di muka former itu; pita side wall
                            rangka diringankan silang X per bay, bay tengah motif VA bila dipilih; keel & longeron ekor tidak dipakai; former diringankan rim 6 mm + bar di tepi pita + tiang
                            tengah + silang X di pita; opsi Pecah Dinding (puzzle) juga tampil di badan rangka; kulit 3D = frameSection (titik tetap 4×7; kabin = sudut kotak)
  fuseDeck.ts               turtle deck Built-up box (cfg.turtleDeck, mis. Trainer v2): former di bawah deck membawa
                            puncak trapesium (deckFormerCap, takikan stringer di pojok) + stringer kiri/kanan (cut list)
                            = chamfer pojok atas, atas terbuka (tanpa sheet atas, ditutup film); sheet atas baru mulai di
                            former terakhir deck (dudukan sirip); 1 former ekstra di belakang TE (getTurtleDeckFrontX);
                            getTurtleDeckSpan (fuselageShape) menurunkan atas box setinggi deck (siluet luar tetap), tinggi
                            sebanding tinggi badan, habis 60 mm sebelum LE sirip; rencana stasiun: getTurtleDeckPlan (fuseSheets)
  batteryHatch.ts           hatch baterai Cessna di dek cowl F1–F2 (tutup ply 1,5 mm + rib crown, 4 magnet di blok sudut) +
                            battery shelf slide-in (tab ke side wall, lewat lubang F2/F3 ke posisi CG); getBatteryCentreY;
                            getBatteryDoorSpanX (v2: pintu kanan di bay kabin, shelf diperpanjang ke bukaan pintu); v2: shelf rendah ~10 mm
                            di atas lantai (≥ tebal ESC + 2 bila ESC di bawahnya), mulai di belakang servo steering;
                            badan rangka (Chamfer): shelf diganti lantai kabin F2→F4 (getCabinFloorPlan) selebar antar dinding,
                            muka bawah setinggi tepi bawah side wall, tab ujung duduk di tatakan F2/F4 (bukaan former berhenti
                            di bawah lantai, getCabinFloorSeatY), F3 lewat takikan tepi; former landing gear ply 3 mm × 3
                            (getGearFormerPlan, id gear_former) di bawah lantai, tab ke slot GEAR_SLOT lantai, ganti gear plate;
                            buildDashCrown (v2: rib crown dashboard rendah 20 mm di depan F3, setinggi dek cowl);
                            buildCrownSkins (v2: kulit balsa 1 mm ditekuk di atas crown tutup hatch = BSKIN, di atas ruang motor nose ring →
                            firewall = NSKIN (penampang mengecil → STEP pakai irisan pelat); dek F2→DASH→F3 tanpa kulit)
  windshield.ts             kaca depan mika PET 0,5 mm salinan Cessna (bentuk di geometry/windshield.ts, getWindshieldShape): permukaan
                            ruled antara kaki (crown dek cowl di F2 → dinding di DASH → dek sampai tiang) dan kepala (muka depan F3 di
                            tengah, bawah sayap → LE R0 di dinding → tiang), sapuan denah kaki dari GLB C172; dibentang eksak segitiga
                            per segitiga (developWindshield) = pola datar + flens lem 3 mm, warp barisentrik; kulit 3D dipangkas ke
                            kaca (windshieldSkinCapY), Canopy3D menampilkan kaca ini; bahan pet_0_5mm (process knife, bukan lembar kulit), kode WSHLD
  hardpoints.ts             control horn ply 3 mm berprofil swept 2-tab (1 per bidang kemudi aktif), masuk HORN_SLOT di aileron/flap/
                            elevator/rudder; servo tray (tab ke slot side wall; getServoTrayPlan; getTailServoX menggeser servo ekor agar bebas former), servo steering roda hidung tricycle
                            (getSteeringServoPlan: tray + pushrod), landing gear plate (getLandingGear: x kaki utama, noseX, wheelDia = 0,55 × tinggi badan 40–76 mm, noseWheelDia = 0,78×; ditampilkan di tab Body)
  wingServo.ts              bay servo sayap (aileron + flap: getWingServoBays; part flap ber-prefix flap_): snap ke tengah bay rib, geser chord agar bebas spar, bearer hatch
                            (takikan bawah rib setinggi tutup + bearer dari kulit bawah), tutup hatch ply 1,5 mm L/R ditekuk mengikuti airfoil bawah
                            (muka luar rata kulit, warp = kurva chord disapu lurus sepanjang bentang), bearer duduk di atas tutup,
                            hatch digeser chordwise agar bebas spar (termasuk cap bawah), blok dudukan,
                            lubang kabel rib root→bay; getWingServoBay()/getWingServoCentres() dipakai 3D & W&B
  fuseKeels.ts              keel atas/bawah (chamfered/oval) + slot half-lap pasangannya di former (getKeelSpec)
  tail.ts                   ekor rangka built-up (stab/elevator, fin/rudder); cfg.tailType 'conventional' | 't_tail' | 'v_tail'
                            (getTailType, vTailAngleDeg; tailPlanform.ts); rudder dengan pembulatan atas/bawah terpisah; Hybrid Cessna v2 (hasFoamTail): outline sama tapi
                            pelat polyfoam 5 mm utuh (tanpa rib/airfoil/lubang), elevator 2 belahan tanpa kawat U; getTailMountPlan: stab tembus slot
                            side wall (TE dipotong mundur dari former ekor), fin duduk di atas body + tab ke stab,
                            elevator 2 belahan + kawat U (music wire, cut list); body berakhir di tail post (getTailPostX); Cessna v2: fin + rudder
                            swept back 15° termasuk garis engsel (getFinSweepTan/finSweepShift, pivot di bidang stab); LE fin
                            membulat sampai garis engsel (menyambung ke atas rudder), lattice ber-bingkai rata (latticeOpeningsEven)
  wingTip.ts                ujung sayap membulat Built-up (kit laser, bahan rib): tambahan DI LUAR rib ujung (u = 1) sepanjang
                            getTipExtMm; pelat dasar 3 mm sejajar chord rib ujung (ikut washout rib, tipPointToWorld) muka atasnya setinggi rata-rata titik tengah 2 spar (getTipPlateLine; depan dipotong rata di belakang LE stock,
                            solid di belakang rib ujung kecil terakhir untuk diampelas mengikuti airfoil; rib ujung (rib terakhir) dan R0 lancip
                            penuh sampai TE sebagai acuan, tidak dipotong untuk TE stock (wing.ts fullTE); pola ujung sayap,
                            TE lurus segaris TE/aileron sayap, bukaan peringan) + 3–4 rib ujung kecil sejajar spar di atasnya,
                            setinggi kulit (tipSkinY: kulit 3D menutup ke pelat, bawah rata ke pelat); kind 'wing_tip',
                            kode TIP / TIP n. Rib sayap tidak berubah antara ujung rounded/square
  nacelle.ts                twin motor di sayap (propulsion.mode 'twin_wing', Built-up, nacelleStyle 'laser' = default): per sisi
                            2 plat "crutch" ply 3 mm (NAC-I/NAC-O) yang menembus LE stock dan mengunci ke main spar + firewall ply
                            bertab (NFW, motorMountHoles); di depan LE: ruang ESC (getTwinEscBay) dengan tutup atas lepas (nacelle_top,
                            magnet Ø6 ke keeper ply nacelle_hatch_keeper, slot pendingin) + lantai ESC tetap (nacelle_bot, slot udara &
                            velcro). Lebar box dari pola baut motor / diameter motor / tinggi ESC (getMotorSize + motorPreset, getEscSize).
                            getTwinNacelle: tengah = twinBodyGapMm dari sisi badan (default dari twinSpanRatio, min = radius prop + 12),
                            plat digeser agar bebas rib; firewall twinLeadMm di depan LE. getTwinMotorMount dipakai 3D & W&B
  nacelle3d.ts              nacelleStyle 'print3d': nacelle cetak 3D PLA/PETG kedap (membungkus LE dengan saddle airfoil, kunci sayap,
                            dudukan motor lepas bertab + sekrup radial, slot/pola baut universal resolveNacelleMount, alur kabel);
                            config propulsion.nacelle3d (DEFAULT_NACELLE_3D); berat dari volume mesh × densitas filamen; ekspor STL
                            (generateNacelle3DSTL / Firewall / Plate)
  cowl3d.ts                 cowl / nose cone cetak 3D kedap mengikuti kontur hidung (propulsion.cowl3d, DEFAULT_COWL_3D; ventilasi pipi
                            opsional, previewExploded di 3D); STL dengan Z = 0 di dasar (generateCowl3DSTL)
  wingDbox.ts               D-box Built-up (cfg.wingDbox, DEFAULT_WING_DBOX): sheeting balsa tipis di LE sampai chordPct, rib diturunkan
                            setebal sheet (stepDownRibForDbox), former LE ply 3×5 mm bertakik (notchRibForPlyLeFormer), opsi sheeting penuh
                            bay R0–R1 (rootSheeting, getRootSheetEndFx)
  vaMotif.ts                motif lubang peringan "VA" (Vani Aero; cfg.lighteningMotif 'va'): 4 segi empat diagonal → web truss Warren,
                            diulang VA / VAVA / VAVAVA sesuai lebar bay (buildVaHolesInBay / Banner); dipakai di rib (kecuali R0–R2 & bay servo
                            yang perlu jalur kabel/hatch), side wall ekor (bay tengah), dan bay ke-2 stab/fin
  puzzleSplit.ts            side wall box dipotong 2 bagian (depan+kabin | ekor) atau 3 bagian (hidung | kabin | ekor) dengan gigi
                            dovetail (cfg.fuseSideSplit; frontMaterial opsional mis. ply 3 mm); seam tepat di former (F3/F6) agar kedua
                            potongan menggigit tab former; zona solid ±12 mm di sekitar seam, celah 0,3 mm
  sticks.ts                 strip yang dibeli jadi: LE/TE stock (TE berhenti di rib batas aileron/flap), hinge spar
                            & stock baji aileron/flap (Built-up), longeron, wing strut V (cut list, bukan laser)
  builtupStock.ts           ukuran strip & posisi longeron; clipU
  clipper.ts / polygon.ts   operasi poligon (Clipper untuk offset & potong)
  frames.ts                 matriks penempatan lokal→dunia
  measure.ts, partGeometry  luas/massa part; extrude part → BufferGeometry (cache LRU per bentuk part: extrude +
                            irisan tekuk dipakai ulang, matriks/warp diterapkan ulang tiap build)
core/airfoil/naca.ts        airfoil (cfg.airfoilThicknessPct: tebal % chord atau mm akar, dipakai geometri, part, fisika, UI)
core/geometry/              bentuk luar: fuselageShape, stations (stasiun sayap; getWingSurfaceZones = aileron + flap, rib ke rib), tailPlanform,
                            aircraftGeometry (mesh 3D: kulit + skeleton dari parts)
core/aero/                  weightAndBalance (pakai computeModel), aerodynamics, battery
core/exporters/             layout2d (tata letak template, kerf, label grafir, cut list), svg/dxf/pdf/stl;
                            stepExporter: STEP AP214 assembly (grup Sayap/Badan/Ekor/Strip): part datar = B-rep eksak
                            (ekstrusi; lengkungan outline = 1 kurva B-spline + 1 sisi halus, lubang bulat = silinder)
                            1 komponen + instance per salinan; part ditekuk = permukaan halus (ekstrusi spline sepanjang
                            v, bila warp berbentuk C(u)+v·V+w·N(u)), selain itu irisan pelat ~10 mm (sliceRegion);
                            strip = 1 face per sisi penampang (ruled, kubik sepanjang strip; linear hanya di tekukan tajam). Test orientasi face: __tests__/stepOrient.ts
                            buildManualPdfExporter: Buku Panduan Rakit PDF A4 landscape (cover + skeleton isometrik, BOM per bahan
                            + cut list, tahap rakit badan / sayap / ekor dengan diagram 3D langkah 1a..3b); pdfTiledExporter: bin-pack
                            A4 per bahan (besar dulu, kecil di sela), rotasi 0/90°, bleed 5 mm + target sudut
core/studio/                Studio Mode (tombol "Studio" di toolbar App → tab Studio): taxonomy.ts = inventaris komponen ber-ID stabil
                            (mis. fuse.windshield_apillar, wing.servo_bay, prop.twin_nacelle) → part ID + parameter config; dokumen
                            docs/component-taxonomy.md (pakai ID ini saat prompting/sketsa); StudioTab = pohon komponen (pilih/sembunyikan
                            di 3D) + slider mikro-geometri; releaseExport.ts = snippet PresetMeta TS (desain → base model) + spec sheet
core/sketch.ts              sketsa gambar tangan: lembar = tampilan ortho (2 sumbu dunia) + region; item 'cutout' dipetakan
                            balik ke outline datar part target (Newton, juga part ber-warp) lalu dikurangkan di akhir
                            buildStructuralParts; item 'note' hanya spek (export SVG/JSON). config.sketches
core/buildStyle.ts          gaya konstruksi + default bahan; core/balance.ts trim CG via baterai
core/hardware/              kelas ukuran motor/servo/ESC/VTX dari berat (+ pola mount motor)
components/                 StartScreen ("Mulai Desain": base model → bahan → nama, desain langsung disimpan; daftar
                            desain tersimpan; muncul di kunjungan pertama & tombol "Desain" toolbar), inspector/tabs/* (satu file per tab;
                            tab Plane = panel "Desain Ini": base, bahan terkunci, Duplikat sebagai bahan lain, Kembalikan ke base), viewport3d/* (scene, kamera, part 3D; SketchPicker = seret
                            kotak "✏️ GAMBAR"; PartVisibilityMenu = tampil/sembunyi part 3D; klik part → ukuran potong P×L), sketch/SketchEditor (editor 2D: part + kode grafir/nama, alat gambar, export),
                            template2d/Template2DView (editor lembar 2D interaktif: geser, putar 90/15°, sembunyikan, A4 Pack WYSIWYG)
```

## Konvensi penting

- **Satuan mm, gram.** Sumbu dunia: **X dari hidung (0) ke ekor (+)**, **Y ke atas**, **Z sepanjang bentang**. Prop berada di X negatif.
- **Part** = outline 2D di frame lokal (u, v) + lubang + tebal + satu matriks per salinan fisik (`instances`). Tebal di sumbu w, terpusat (−t/2…+t/2). Frame harus right-handed (lihat `frames.ts`).
- Fitur baru untuk kit (lubang, slot, takikan) **ditambahkan di part model**, bukan di 3D/template secara terpisah, supaya 3D, template, dan W&B selalu sama.
- Loop outline rib: mulai dari TE atas → permukaan atas → LE → permukaan bawah. `splitAtLE`, `notchSurface`, `addJigTabs` bergantung pada urutan ini; `clipToBox` menjaga start vertex tersebut.
- Kerf hanya untuk bahan `process: 'laser'` (outline +kerf/2, lubang −kerf). Slot = tebal bahan + `SLOT_CLEARANCE_MM`.
- `cutOutline` = outline saat dipotong (mis. dengan jig tab); `outline` = part jadi (dipakai 3D & berat).
- Part yang ditekuk (side wall) punya `warp` (lokal → dunia) menggantikan matriks instance untuk 3D & W&B; `outline` = bentuk bentangan (as-cut). Lebar dalam fuselage pakai `getFuseInnerWidth()`.
- Hasil `computeModel` dipakai bersama: **jangan dimutasi**, salin dulu.
- Strip/tube yang dibeli (LE, TE, longeron, spar) masuk **cut list**, bukan part laser.
- Part yang menembus part lain (joiner/spar ↔ side wall, keel ↔ former) harus dipotong di **kedua** sisi; `subtractPolygon` mengubah potongan yang kena tepi jadi takikan terbuka.
- Part/strip baru wajib masuk W&B (`weightAndBalance.ts` menjumlah per kind).
- **Sayap selalu dua potong (colok)** bila ada fuselage: R0 di tiap sisi fuselage, joiner menembus side wall (atau spar box carbon bila sayap ber-strut, lihat sparJoin.ts), pin anti-putar. Pada high/low wing, `getFuseDimsAtX` menaikkan atas (high) / menurunkan bawah (low) badan mengikuti airfoil akar supaya side wall menopang seluruh R0.
- **Panel sayap tetap saat badan berubah** (`keepWingPanels`, geometry/panelLock.ts, dipanggil di `updateConfig`): bila lebar/bentuk badan menggeser R0, panel digeser keluar utuh — bentang bertambah sebesar pergeseran, rootChord diekstrapolasi, sweep/washout/wingOffsetX dan % aileron/flap/servo disesuaikan, sehingga rib, strip, dan template sayap identik. Patch yang menyentuh sayap (wingspan, chord, sweep, washout, ribCount, controlSurface, flaps, electronics) tidak dikoreksi. Aero tetap memakai trapesium penuh dari garis tengah (luas/AR naik sedikit).
- **Preset `cessna172_v2` (tampil sebagai "Cessna 172 Scale")** = salinan Cessna 172; preset `cessna172` asli sudah pensiun
  (tidak tampil di pemilih, config tetap untuk desain tersimpan lama & dites). Modifikasi rangka baru untuk Cessna dikerjakan di salinan ini (dipicu `cfg.planeType === 'cessna172_v2'`), Cessna 172 asli tidak diubah. Cek yang menyebut `'cessna172'` harus ikut mencakup `'cessna172_v2'`. Di v2 atas badan dari firewall sampai F2 tetap (dek cowl). v2 tanpa motor box/cowl custom: side wall memanjang ke depan (x = 0) mengelilingi motor (ruang motor = getMotorBayLen, slider "Ruang Motor"), motor dibaut langsung ke depan firewall ply 2 lapis (getFirewallX, getMotorMountX; garis dorong getThrustLineY), nose ring di ujung depan, bawah ruang motor terbuka (udara keluar). Profil samping v2 (Built-up) ikut Cessna asli: dagu dari ujung hidung (−0,235H) melengkung ke perut, perut kabin −0,558H, atap kabin sampai dekat TE lalu kaca belakang turun curam ke lutut (cabinEnd + 0,27c, V2_GLASS_KNEE_*) dan landai ke spine yang lebih tinggi di F5 (0,24H, V2_SPINE_TOP_FRAC), lalu ekor meruncing turun ke tail post (atas 0,02H, V2_SPINE_TAIL_FRAC, bawah ikut turun; diukur dari model 3D C172, garis datar di atasnya = sirip dorsal) (Piper tetap garis lurus); roda depan Cessna di 9,6 % panjang badan (CESSNA_NOSE_WHEEL_FRAC, hardpoints) (sambungan airfoil → garis miring = kurva Hermite halus, v2RoofBlend) (getCessnaStations: cabinEnd/rearStepEnd/cabinBack dalam fraksi root chord; getCessnaV2WindowXs); F3 di tengah tiang jendela depan; former ekor v2 (F5 sampai sebelum former terakhir yang berlubang) = rim 6 mm + silang X 6 mm (4 bukaan segitiga), F4 (cabinEnd) rim 6 mm + 1 batang horizontal (H, 2 bukaan), juga naik sampai atas airfoil, bar atas turun sampai garis kepala jendela samping (getV2WindowHeadY); F3 rim 6 mm (F2 tetap 10 mm) dan di antara dinding naik menembus pita sayap sampai atas airfoil akar (bagian solid hanya setebal airfoil, bukaan rangka mulai di bawah sayap; 3 lubang bulat Ø10; tepi belakang mika windshield); F5 di cabinBack rendah: tray servo ekor jadi lantai bay dari F5 (duduk di atas F5) sampai muka depan F6, trapesium mengikuti lebar dalam (getServoTrayPlan; di luar jatah former ekor); servo ekor di belakang stasiun cabinBack, tray steering mengikuti lantai dagu.
- Salinan Cessna 172 (v2, Chamfer, Turtle Deck, Foam): panjang badan = 72 % WS (skala asli 75,3 % termasuk spinner; cessnaScaleLength
  di presets.ts), noseLength & wingOffsetX ikut diregangkan; Cessna 172 asli tetap.
  Salinan balsa (v2, Chamfer, Turtle Deck) juga penampang skala: lebar = 13 %, tinggi = 16 % panjang badan
  (CESSNA_SCALE_WIDTH_PCT / HEIGHT_PCT); Foam tetap penampang lama (berat, kelas motor).
- **Preset `trainer_v2` (tampil sebagai "Trainer High-Wing")** = salinan Trainer dengan `turtleDeck` aktif. Preset `trainer` asli
  sudah pensiun: tidak tampil di pemilih (PRESET_LIST), config-nya tetap di PLANE_PRESETS sebagai basis v2, untuk desain tersimpan lama, dan tetap dites. Detail box-kit v2 yang umum dipakai
  bersama Cessna v2 lewat `isV2BoxKit(cfg)` (fuselageShape): former di pita sayap rim 6 mm naik sampai atas airfoil
  (lubang bulat di pita), former di belakang sayap silang X, tray servo ekor membentang former ke former + pita side wall,
  bukaan truss rounded, lattice fin ber-bingkai rata, spar box lurus. Detail kabin/profil Cessna tetap khusus Cessna. Chamfer Built-up dibuat sebagai
  elemen tersendiri (deck former + stringer di atas box), bukan former segi delapan; Trainer asli tetap box polos.
  Trainer v2 tanpa canopy (Canopy3D disembunyikan) dan side wall kabin (LE−40 … TE sayap) full box: tanpa bukaan truss.
- Status rilis per model: MODEL_STATUS (presets.ts) 'ready' | 'soon' | 'hidden'. Ready = bisa dipilih (sekarang Cessna 172 v2,
  Cessna 172 Chamfer, Chamfer + Turtle Deck, Cessna 172 Foam, Piper J-3 Cub, Flying Wing); soon = tampil abu-abu berlabel "Segera" di StartScreen, tidak bisa dipilih; hidden = pensiun (trainer, cessna172,
  plank, delta — plank/delta = flying wing dengan setelan sayap lain). PRESET_LIST = ready dulu lalu soon; kunjungan pertama membuka
  DEFAULT_PRESET_TYPE (model ready pertama). Config semua model tetap di PLANE_PRESETS (desain tersimpan tetap terbuka, tetap dites).
  Bahan juga: STYLE_STATUS (store/release.ts) — builtup dan hybrid keduanya 'ready'. Mode preview pemilik: buka dengan ?preview=1 (disimpan di localStorage, matikan ?preview=0)
  → model & bahan 'soon' bisa dipilih (label "Segera" tetap tampil, judul StartScreen berlabel MODE PREVIEW). Posisi sayap per model: getWingMountOptions (presets.ts);
  pilihan "Mount Sayap" hanya tampil bila model punya >1 posisi.
- Flying wing (isTaillessWing; preset default body box): tab Wing punya tombol variasi WING_VARIANTS (Plank / Swept / Delta / Slope Wing = swept forward, sayap lebih mundur di pod; mengganti sayap,
  pod, motor & elektronik, nama/bahan tetap; applyWingVariant); tab Body punya slider "Moncong" (setWingNoseReach: sayap & isi pod
  di belakangnya mundur, kamera tetap di hidung).
  Flying wing tanpa opsi H-Stab; sirip tengah built-up: puncak fin menyambung ke rudder + lattice rata; akar fin & rudder mengikuti muka luar kulit atas pod (getPodFinPlan, podSheets.ts), 2 tab fin lewat slot FIN_TAB_SLOT di pod_top (pod ber-keel: tab menumpu keel atas; box: masuk 4 mm), rudder 1,5 mm di atas kulit. Winglet: cfg.wingletPos
  'tip' | 'root' (getWingletStation; 'root' = sirip kembar dekat pod, chord ≤ 1,4× tip chord, rata TE); winglet = part kit
  (parts/winglet.ts, kind 'winglet', kode WLET, bahan ekor) dengan profil yang sama dengan kulit 3D (wingletProfile: sudut wingletCorners + sapuan radius besar LE→atas, radius kecil di atas TE; 3D = ekstrusi
  profil yang sama), ditimbang dari part.
  Winglet menempel muka-ke-muka di sisi luar rib (tip: rib ujung; dekat body: rib terdekat dari sisi body + wingletGapMm, mulai R1;
  spar menembus tab winglet → permanen, tanpa rib pengunci/penjepit kedua demi ringan): di bawah chord line bentuknya = rib
  (rata dengan sayap), 2 pin Ø3 menembus winglet + rib (lubang WINGLET_PIN di rib, pin di cut list lewat wingletPinSticks).
  Opsi cfg.wingletRemovable: pin dilem di rib saja + sepasang magnet Ø6 (layer MAGNET, winglet + rib) → winglet lepas pasang.
  cfg.wingletSweepDeg: sweep back tambahan tepi atas winglet (slider "Sweep Winglet"); radius TE atas ~5% tinggi. Winglet bahan laser (balsa) punya lubang peringan di atas permukaan sayap
  (bingkai 6 mm + batang miring mengikuti LE/TE; winglet dekat body + 1 penguat horizontal).
- Download plan (SVG, PDF A4, Plan PDF, Panduan PDF, DXF, STEP, STL di App.tsx) dikunci (components/PlanLock.tsx, usePlanLock().guard): sandi pemilik (cek SHA-256 di browser, env VITE_PLAN_PASSWORD_SHA256, tak terbatas per sesi tab) atau kode teman ber-kuota (tiap download memotong 1 di server: api/plan-codes.ts = fungsi Vercel, Upstash Redis via REST, env KV_REST_API_URL/TOKEN atau UPSTASH_REDIS_REST_URL/TOKEN + PLAN_ADMIN_SECRET untuk aksi admin create/list/topup/delete). Panel admin "Kode Download Teman" di tab Studio (PlanCodesPanel). Dev lokal: plugin vite.config.ts melayani /api/plan-codes dari memori, sandi admin "dev". Test: tests/planCodes.test.ts. File tetap dibuat di browser → bukan proteksi sungguhan.
- Default CG preset harus SAFE: `balanceBattery()` dijalankan saat load preset / ganti gaya.

## Test

`src/core/__tests__/model.test.ts`: setiap preset × gaya (Hybrid, Built-up) harus menghasilkan part valid (lubang di dalam part), mesh tanpa NaN, template dengan kode grafir, CG SAFE setelah trim, plus snapshot angka kunci (AUW, CG, jumlah part, panjang strip, cut list, ukuran lembar).
- Snapshot berubah → periksa diff-nya dulu. Update (`npx vitest run -u`) hanya kalau perubahan memang disengaja, dan sebutkan di pesan commit.

## Alur kerja dengan user

- User biasanya minta **commit dulu, lalu ditanya sebelum push** (push = deploy Vercel). Jangan push tanpa persetujuan.
- Jangan commit `.claude/` dan `catatan atigravity.md` (catatan QA milik user).
- Setelah perubahan visual, cek di browser preview (dev server port 5174) — template di tab "Plan & Template 1:1".
- Penulisan commit: ringkas, alasan "kenapa", akhiri dengan baris Co-Authored-By sesuai instruksi sistem.

## Roadmap (belum dikerjakan)

- Built-up: sheeting D-box, shear web, cap strip (+ slot di rib); doubler ply depan & sheeting atas/bawah fuselage; side wall untuk bentuk chamfered/oval; lubang pushrod di former; slot pemasangan stab/sirip; saddle mengikuti dihedral; servo tray untuk fuselage tanpa side wall (masih hanya menempel).
- Nesting part ke ukuran lembar balsa/ply standar.
- Performa saat detail bertambah: mode ringan saat slider digeser, Web Worker bila perlu. Mesh sudah di-cache per bentuk part; sisa biaya Trainer/Cessna ~45–85 ms per perubahan (side wall/sheet yang ditekuk), ~140 ms bila bentuk badan berubah; layout ~20–30 ms. WASM belum perlu.
- `schemaVersion` + migrasi untuk desain tersimpan; i18n teks UI; toggle landing gear di panel; override pola mount motor.
- Gaya Foam murni (panel foam lipat, tanpa rib).
