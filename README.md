# Alfiandi-ux

Blog pribadi berbasis Jekyll dengan domain kanonik **https://alfiandi-ux.github.io** (GitHub Pages). Deploy Cloudflare Pages (`alfiandi-ux.pages.dev`) dialihkan 301 ke domain kanonik lewat file `_redirects`. Semua tanggal ditampilkan dalam WIB (`Asia/Jakarta`). Panel admin Decap CMS tersedia di `/admin/`.

## Optimasi performa

- **Gambar cover responsif** — `scripts/optimize-images.py` membaca `image`/`thumbnail` dari front matter di `_posts/`, memotongnya ke rasio 16:10, lalu membuat varian AVIF dan WebP (480/800/1200w sesuai ukuran sumber) di `assets/images/optimized/`. Metadata untuk tag `<picture>` ditulis ke `_data/images.yml`.
- **Fallback aman** — gambar baru yang belum diproses otomatis memakai file asli lewat `_includes/responsive-image.html`, jadi situs tetap berjalan normal.
- **Feed RSS** — `feed.xml` memakai varian WebP hasil optimasi (800w untuk `media:thumbnail` dan varian terbesar untuk `media:content`) lewat `_data/images.yml`, dengan fallback ke gambar asli bila belum dioptimasi.
- **Otomatis saat deploy** — kedua workflow di `.github/workflows/` menjalankan skrip optimasi sebelum build Jekyll. Setelah menambah/mengganti cover secara lokal, jalankan:

  ```bash
  python3 scripts/optimize-images.py
  ```

- **Animasi reveal** — memakai CSS animation + `IntersectionObserver` di `assets/js/glass.js`, tanpa pustaka eksternal. Pengguna dengan `prefers-reduced-motion` langsung melihat konten tanpa animasi.
- **Latar dekoratif** — animasi orb dan grain dijeda di perangkat sentuh/layar kecil agar kartu glass tidak terus-menerus di-blur ulang.
