#!/usr/bin/env python3
"""Optimize cover images referenced by posts into responsive AVIF/WebP files.

Usage:
    python3 scripts/optimize-images.py

The script reads the `image` / `thumbnail` front matter from _posts/*.md,
crops each cover to the 16:10 ratio used by the site, writes 480/800/1200w
(or native-width) variants to assets/images/optimized/, and updates
_data/images.yml so the Liquid include can build <picture> elements.
"""

from __future__ import annotations

import re
import shutil
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
POSTS_DIR = ROOT / "_posts"
UPLOADS_DIR = ROOT / "assets" / "images" / "uploads"
OUTPUT_DIR = ROOT / "assets" / "images" / "optimized"
DATA_FILE = ROOT / "_data" / "images.yml"

TARGET_WIDTHS = (480, 800, 1200)
ASPECT_RATIO = 10 / 16
AVIF_QUALITY = 54
WEBP_QUALITY = 78

FRONT_MATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---\s*\n", re.DOTALL)
IMAGE_RE = re.compile(r"^(?:image|thumbnail):\s*['\"]?([^'\"\n]+?)['\"]?\s*$", re.MULTILINE)


def collect_sources() -> list[Path]:
    """Return unique local cover images referenced by posts."""
    seen: set[str] = set()
    for post in sorted(POSTS_DIR.glob("*.md")):
        match = FRONT_MATTER_RE.match(post.read_text(encoding="utf-8"))
        if not match:
            continue
        for value in IMAGE_RE.findall(match.group(1)):
            value = value.strip()
            if value.startswith("/"):
                seen.add(value)

    sources: list[Path] = []
    for public_path in sorted(seen):
        candidate = ROOT / public_path.lstrip("/")
        if candidate.is_file():
            sources.append(candidate)
        else:
            print(f"! Lewati gambar yang tidak ditemukan: {public_path}")
    return sources


def variant_widths(source_width: int) -> list[int]:
    widths = [w for w in TARGET_WIDTHS if w < source_width - 24]
    # Keep a native-width variant for small/medium uploads so large screens
    # still get the sharpest version the source can provide.
    if source_width <= 1200 and (not widths or source_width > widths[-1] + 24):
        widths.append(source_width)
    return sorted(set(widths)) or [min(source_width, TARGET_WIDTHS[0])]


def yaml_quote(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def main() -> None:
    sources = collect_sources()
    if not sources:
        if OUTPUT_DIR.exists():
            shutil.rmtree(OUTPUT_DIR)
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
        DATA_FILE.write_text(
            "# Dibuat otomatis oleh scripts/optimize-images.py — belum ada gambar cover.\n",
            encoding="utf-8",
        )
        print("Tidak ada gambar cover di _posts/; _data/images.yml dikosongkan.")
        return

    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)

    lines = [
        "# Dibuat otomatis oleh scripts/optimize-images.py — jangan diedit manual.",
        "# Jalankan ulang skrip tersebut setiap kali menambah/mengganti gambar cover.",
    ]
    total_before = 0
    total_after = 0

    for source in sources:
        public_src = "/" + source.relative_to(ROOT).as_posix()
        with Image.open(source) as raw:
            image = ImageOps.exif_transpose(raw).convert("RGB")
            src_width, src_height = image.size
            widths = variant_widths(src_width)

            lines.append(f"{yaml_quote(public_src)}:")
            max_width = max(widths)
            lines.append(f"  width: {max_width}")
            lines.append(f"  height: {round(max_width * ASPECT_RATIO)}")
            lines.append("  variants:")

            for width in widths:
                height = round(width * ASPECT_RATIO)
                resized = ImageOps.fit(
                    image,
                    (width, height),
                    method=Image.Resampling.LANCZOS,
                    centering=(0.5, 0.5),
                )
                avif_rel = f"/assets/images/optimized/{source.stem}-{width}.avif"
                webp_rel = f"/assets/images/optimized/{source.stem}-{width}.webp"

                resized.save(
                    ROOT / avif_rel.lstrip("/"),
                    "AVIF",
                    quality=AVIF_QUALITY if width < 1000 else 50,
                    speed=4,
                )
                resized.save(
                    ROOT / webp_rel.lstrip("/"),
                    "WEBP",
                    quality=WEBP_QUALITY,
                    method=5,
                )

                lines.append(f"  - width: {width}")
                lines.append(f"    avif: {yaml_quote(avif_rel)}")
                lines.append(f"    webp: {yaml_quote(webp_rel)}")

        total_before += source.stat().st_size
        variants = sorted(OUTPUT_DIR.glob(f"{source.stem}-*.avif"))
        total_after += sum(p.stat().st_size for p in variants)
        print(f"✓ {source.name}: {src_width}x{src_height} → {', '.join(map(str, widths))}w")

    DATA_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(
        f"\nSelesai: {len(sources)} gambar, {total_before / 1024:.0f} KB sumber → "
        f"{total_after / 1024:.0f} KB total semua varian AVIF."
    )


if __name__ == "__main__":
    main()
