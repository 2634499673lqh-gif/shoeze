#!/usr/bin/env python3
"""记录 data/shooze.db 的构建输入与产物哈希，供 check_health.py 判断 DB 是否过期/被手改。"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "build-manifest.json"

INPUTS = [
    "shoes.seed.json",
    "subscores.json",
    "review-texts.jsonl",
    "asr-transcripts.jsonl",
    "llm-extracts.jsonl",
    "evidence.real.jsonl",
    "evidence.comments.jsonl",
    "evidence.articles.jsonl",
    "evidence.hupu.jsonl",
    "evidence.shihuo.jsonl",
    "evidence.mock.jsonl",
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    inputs: dict[str, str] = {}
    for name in INPUTS:
        path = DATA / name
        if path.exists():
            inputs[name] = sha256(path)
    db_path = DATA / "shooze.db"
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    counts = {
        "shoes": conn.execute("SELECT COUNT(*) FROM shoes").fetchone()[0],
        "evidence": conn.execute("SELECT COUNT(*) FROM evidence").fetchone()[0],
        "vectors": conn.execute("SELECT COUNT(*) FROM embeddings WHERE vector IS NOT NULL").fetchone()[0],
    }
    conn.close()
    meta_path = DATA / "embeddings.meta.json"
    manifest = {
        "version": 1,
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "db_sha256": sha256(db_path),
        "embeddings_meta_sha256": sha256(meta_path) if meta_path.exists() else "",
        "inputs": inputs,
        "counts": counts,
    }
    OUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}（shoes={counts['shoes']} evidence={counts['evidence']} vectors={counts['vectors']}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
