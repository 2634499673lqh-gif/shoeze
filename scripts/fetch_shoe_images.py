"""真实商品图管线：下载候选图 → 统一裁切 webp → 生成带 id 标注的拼图供人工核验。

用法：
  python3 scripts/fetch_shoe_images.py fetch candidates.json   # 下载到 data/shoe-images/raw/
  python3 scripts/fetch_shoe_images.py sheet  ids.txt          # 生成 artifacts/sheets/sheet-N.png
  python3 scripts/fetch_shoe_images.py publish                 # 核验通过的图 → public/images/shoes/

candidates.json: [{"id","brand","model","url","source"}...]
"""

from __future__ import annotations

import io
import json
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

from models import DATA_DIR

RAW = DATA_DIR / "shoe-images" / "raw"
PUB = Path(__file__).resolve().parent.parent / "public" / "images" / "shoes"
SHEETS = Path(__file__).resolve().parent.parent / "artifacts" / "sheets"
MANIFEST = DATA_DIR / "shoe-images.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
SIZE = 480


def load_manifest() -> dict:
    return json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}


def save_manifest(m: dict) -> None:
    MANIFEST.write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")


def fetch(cands: list[dict]) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    man = load_manifest()
    for c in cands:
        sid = c["id"]
        try:
            req = urllib.request.Request(c["url"], headers={"User-Agent": UA, "Referer": c.get("referer", "")})
            with urllib.request.urlopen(req, timeout=20) as r:
                blob = r.read()
            im = Image.open(io.BytesIO(blob)).convert("RGB")
        except Exception as e:
            print(f"{sid} FAIL {e}")
            continue
        if min(im.size) < 200:
            print(f"{sid} SKIP too small {im.size}")
            continue
        # 居中方形裁切（商品图通常居中），保留全鞋优先：按短边裁
        w, h = im.size
        side = min(w, h)
        im = im.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2)).resize(
            (SIZE, SIZE), Image.LANCZOS
        )
        im.save(RAW / f"{sid}.webp", "WEBP", quality=86)
        man[sid] = {"url": c["url"], "source": c.get("source", ""), "model": c.get("model", ""), "verified": False}
        print(f"{sid} ok {w}x{h}")
    save_manifest(man)


def sheet(ids_file: str) -> None:
    SHEETS.mkdir(parents=True, exist_ok=True)
    ids = [l.strip() for l in Path(ids_file).read_text().splitlines() if l.strip()]
    per = 12
    cols = 4
    cell = 200
    label_h = 22
    for start in range(0, len(ids), per):
        chunk = [i for i in ids[start : start + per] if (RAW / f"{i}.webp").exists()]
        if not chunk:
            continue
        rows = (len(chunk) + cols - 1) // cols
        canvas = Image.new("RGB", (cols * cell, rows * (cell + label_h)), "#101216")
        d = ImageDraw.Draw(canvas)
        for k, sid in enumerate(chunk):
            x, y = (k % cols) * cell, (k // cols) * (cell + label_h)
            im = Image.open(RAW / f"{sid}.webp").resize((cell, cell), Image.LANCZOS)
            canvas.paste(im, (x, y))
            d.text((x + 4, y + cell + 5), sid, fill="#C8F04B")
        out = SHEETS / f"sheet-{start // per + 1}.png"
        canvas.save(out)
        print(out)


def publish() -> None:
    man = load_manifest()
    PUB.mkdir(parents=True, exist_ok=True)
    n = 0
    for sid, meta in man.items():
        if not meta.get("verified"):
            continue
        src = RAW / f"{sid}.webp"
        if src.exists():
            (PUB / f"{sid}.webp").write_bytes(src.read_bytes())
            n += 1
    # 同步生成前端 id→来源 映射（ui.tsx shoeImage 使用）
    rows = {k: v["source"] for k, v in sorted(man.items()) if v.get("verified") and (RAW / f"{k}.webp").exists()}
    ts = "// 由 scripts/fetch_shoe_images.py publish 生成：id → 真实鞋图来源（非商用 demo，出处见 data/shoe-images.json）\n"
    ts += "export const SHOE_PHOTO_SOURCE: Record<string, string> = " + json.dumps(rows, ensure_ascii=False, indent=2) + ";\n"
    (Path(__file__).resolve().parent.parent / "src" / "components" / "shoe-photos.ts").write_text(ts, encoding="utf-8")
    print(f"published {n} images -> {PUB}")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "fetch":
        fetch(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    elif cmd == "sheet":
        sheet(sys.argv[2])
    elif cmd == "publish":
        publish()