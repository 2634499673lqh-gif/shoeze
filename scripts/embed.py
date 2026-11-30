"""向量预计算占位：M2 接入 bge-small-zh 后替换为真实向量。"""

from __future__ import annotations

import sqlite3

from models import DATA_DIR, now_iso, save_json


def main() -> None:
    db = DATA_DIR / "shooze.db"
    conn = sqlite3.connect(db)
    n = conn.execute("SELECT COUNT(*) FROM shoes").fetchone()[0]
    conn.close()
    meta = {
        "generated_at": now_iso(),
        "model": "BAAI/bge-small-zh-v1.5",
        "status": "placeholder",
        "shoes": n,
        "note": "M2 接入真实向量；当前 embeddings 表 vector 为 NULL。",
    }
    save_json(DATA_DIR / "embeddings.meta.json", meta)
    print(f"embeddings placeholder: {n} shoes (model pending)")


if __name__ == "__main__":
    main()
