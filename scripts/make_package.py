#!/usr/bin/env python3
"""RootToken packaging: renders the extension icons (16/48/128 PNG) and zips extension/ into dist/roottoken-mv3.zip.

Run: python3 scripts/make_package.py
"""
import json
import os
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
DIST = ROOT / "dist"
ICONS = EXT / "icons"

BG = (11, 18, 32, 255)
BLUE = (59, 130, 246, 255)
AMBER = (245, 158, 11, 255)
GREEN = (16, 185, 129, 255)


def make_icon(size: int) -> Image.Image:
    scale = 8
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    radius = int(s * 0.24)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=BG)
    pad = int(s * 0.16)
    box = [pad, pad, s - pad, s - pad]
    # three 120-degree ring segments (the RootToken mark)
    d.pieslice(box, start=-90, end=30, fill=BLUE)
    d.pieslice(box, start=30, end=150, fill=AMBER)
    d.pieslice(box, start=150, end=270, fill=GREEN)
    # punch the centre hole back to the background colour
    cx, cy = s // 2, s // 2
    hole = int(s * 0.20)
    d.ellipse([cx - hole, cy - hole, cx + hole, cy + hole], fill=BG)
    return img.resize((size, size), Image.LANCZOS)


def build_icons():
    ICONS.mkdir(parents=True, exist_ok=True)
    out = []
    for size in (16, 48, 128):
        p = ICONS / f"icon{size}.png"
        make_icon(size).save(p, "PNG", optimize=True)
        out.append((p.name, p.stat().st_size))
    return out


def build_zip():
    DIST.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["manifest_version"] == 3, "manifest must be MV3"
    assert sorted(manifest.get("permissions", [])) == ["activeTab", "scripting"], "only activeTab + scripting allowed"

    zip_path = DIST / "roottoken-mv3.zip"
    files = []
    for path in sorted(EXT.rglob("*")):
        if path.is_file() and path.name != ".DS_Store":
            arc = path.relative_to(EXT).as_posix()
            files.append((path, arc))
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for path, arc in files:
            zf.write(path, arc)
    return zip_path, files


def main():
    icons = build_icons()
    for name, size in icons:
        print(f"icon  {name}: {size} bytes")
    zip_path, files = build_zip()
    print(f"zip   {zip_path.relative_to(ROOT)}: {zip_path.stat().st_size} bytes, {len(files)} files")
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            print(f"  {info.file_size:>7}  {info.filename}")
        assert "manifest.json" in zf.namelist()
        m = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert m["action"]["default_popup"] == "popup.html"
        for n in zf.namelist():
            if n.endswith((".js", ".html", ".css")):
                text = zf.read(n).decode("utf-8", "replace")
                assert "http://" not in text and "https://" not in text or n == "popup.html", f"remote URL found in {n}"
        # popup.html only carries the homepage anchor; ensure no remote script/style/fetch
        popup_html = zf.read("popup.html").decode("utf-8")
        assert "<script src=\"http" not in popup_html and "<link rel=\"stylesheet\"" not in popup_html

    # icon dimension check
    for size in (16, 48, 128):
        im = Image.open(ICONS / f"icon{size}.png")
        assert im.size == (size, size), im.size
        assert im.format == "PNG"
    print("package checks passed")


if __name__ == "__main__":
    main()
