# Changelog Fixes

Cari gejala dulu (`grep "<pesan error>" CHANGELOG-FIXES.md`) sebelum memperbaiki. Entri baru di paling atas, nomor naik. Yang belum terbukti ditandai `PENDING`.

## Entri

### Fix #02 — Data contoh diganti progres asli (2026-12-27)

| Gejala | Akar masalah | Perbaikan | Bukti sebelum → sesudah |
| --- | --- | --- | --- |
| Pengguna baru sudah punya 80 XP, streak 4 hari, 9 lencana, "12 provinsi" | State awal dan `ACHIEVEMENTS` berisi angka contoh | State mulai dari nol; statistik dan lencana dihitung dari `solved`, `cleared`, `xpLog` | 80 XP / 9 lencana / 12 provinsi → 0 / 0 / 0 |
| Simpanan lama tercampur angka contoh | `nusantara-quest-player` menyimpan state awal contoh | `withoutSampleProgress()` sekali jalan, ditandai `v: 2` | 110 XP + Aceh contoh → 30 XP, Bali dan Jatim tetap |
| Provinsi "Tuntas" setelah satu jawaban benar | `cleared[id] = 5` di setiap jawaban benar | `cleared` diisi hanya jika semua soal provinsi terjawab benar | Tuntas di soal 1/9 → soal 9/9 |
| Grafik XP dan Top 5 palsu | `CHART_DATA` dan persentase hardcoded | Grafik dari `xpLog`, daftar dari `solved`; disembunyikan saat kosong | +14..+32 XP palsu → 9 jawaban = +135 XP |
| Papan peringkat berisi orang fiktif | Tidak ada sumber data lintas pengguna | Tab Peringkat dihapus | 4 nama fiktif → 0 |

### Fix #01 — Audit UI menyeluruh (2026-12-27)

| Gejala | Akar masalah | Perbaikan | Bukti sebelum → sesudah |
| --- | --- | --- | --- |
| Peta kosong setelah pindah tab lalu kembali ke Beranda | Efek init Leaflet jalan sekali (`[]`), padahal host peta di-unmount bersama tab | Efek bergantung pada `activeTab === 'beranda'` (`nusa-dashboard.tsx`) | 0 pin → 38 pin |
| Error server saat kuis dihitung "salah" dan soal terkunci | `response.ok` tidak dicek; `catch` mengisi `verdict` salah | State `checkError` terpisah, opsi terbuka lagi | HTTP 500: terkunci → bisa pilih ulang |
| QR kedaluwarsa tetap "Menunggu pembayaran" | `expired` dihitung saat render, polling tidak memicu render | `setNow()` di tiap polling | `PENDING`: belum diuji dengan QRIS sungguhan |
| Escape tidak menutup modal, fokus lepas, tombol Install menimpa modal | Tiga modal `<div>` buatan sendiri | Satu `modal.tsx` berbasis `<dialog>` + `showModal()` | Escape: tetap terbuka → tertutup, fokus kembali ke pin |
| Foto Top 5 salah (Aceh = Borobudur, Sumbar = pura Bali, Yogya = Bromo) | URL Unsplash hardcoded di `PROVINCE_HIGHLIGHTS.thumb` | Pakai foto kartu dari CMS, field `thumb` dihapus | 3 dari 5 salah → sesuai kartu CMS |
| Bar 98% lebih pendek dari 95% | Ikon kunci menyempitkan lebar track | Kolom nilai lebar tetap (`w-16`) | Track beda lebar → sama |
| Teks tak terbaca, input zoom di iOS | Ukuran 6–10px, input 12px | Minimum 11px, input 16px di `pointer: coarse` | Teks <11px di landing HP: 18 → 0 |
| URL salah menampilkan 404 bawaan Next | Dua root layout, Next tidak bisa memilih | `[...missing]/page.tsx` memanggil `notFound()` | "could not be found" → halaman berbahasa Indonesia |
