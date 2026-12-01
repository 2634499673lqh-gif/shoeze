"""构建 SQLite 鞋库（shoes / evidence / FTS5 / embeddings 占位）。"""

from __future__ import annotations

import json
import sqlite3

from models import DATA_DIR, load_json

DB_PATH = DATA_DIR / "shooze.db"


def main() -> None:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    evidence = []
    for name in ("evidence.mock.jsonl", "evidence.real.jsonl", "evidence.comments.jsonl", "evidence.articles.jsonl", "evidence.hupu.jsonl"):
        path = DATA_DIR / name
        if path.exists():
            evidence += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]

    if DB_PATH.exists():
        DB_PATH.unlink()
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(
        """
        CREATE TABLE shoes (
            id TEXT PRIMARY KEY,
            brand TEXT NOT NULL,
            model TEXT NOT NULL,
            price_low INTEGER NOT NULL,
            price_high INTEGER NOT NULL,
            status TEXT NOT NULL,
            release_window TEXT NOT NULL,
            attributes TEXT NOT NULL DEFAULT '{}',
            subscores TEXT NOT NULL DEFAULT '{}',
            score_method TEXT NOT NULL DEFAULT 'rule',
            evidence_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE evidence (
            id TEXT PRIMARY KEY,
            shoe_id TEXT NOT NULL REFERENCES shoes(id),
            platform TEXT NOT NULL,
            url TEXT NOT NULL,
            published_at TEXT NOT NULL,
            snippet TEXT NOT NULL,
            dimensions TEXT NOT NULL,
            sentiment TEXT NOT NULL,
            mock INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX idx_evidence_shoe ON evidence(shoe_id);
        CREATE VIRTUAL TABLE evidence_fts USING fts5(
            snippet, content='evidence', content_rowid='rowid', tokenize='trigram'
        );
        CREATE TABLE embeddings (
            shoe_id TEXT PRIMARY KEY REFERENCES shoes(id),
            model TEXT NOT NULL,
            vector TEXT
        );
        """
    )

    subscores = {}
    methods = {}
    subs_path = DATA_DIR / "subscores.json"
    if subs_path.exists():
        _subs = load_json(subs_path)
        subscores = _subs["subscores"]
        methods = _subs.get("methods", {})

    conn.executemany(
        "INSERT INTO shoes (id, brand, model, price_low, price_high, status, release_window, attributes, subscores, score_method) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                s["id"], s["brand"], s["model"], s["price_low"], s["price_high"],
                s["status"], s["release_window"], json.dumps(s.get("attributes", {}), ensure_ascii=False),
                json.dumps(subscores.get(s["id"], {}), ensure_ascii=False),
                methods.get(s["id"], "rule"),
            )
            for s in shoes
        ],
    )
    conn.executemany(
        "INSERT INTO evidence (id, shoe_id, platform, url, published_at, snippet, dimensions, sentiment, mock) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                e["id"], e["shoe_id"], e["platform"], e["url"], e["published_at"],
                e["snippet"], json.dumps(e["dimensions"], ensure_ascii=False), e["sentiment"],
                1 if e.get("mock") else 0,
            )
            for e in evidence
        ],
    )
    conn.execute("INSERT INTO evidence_fts (rowid, snippet) SELECT rowid, snippet FROM evidence")
    conn.execute(
        "UPDATE shoes SET evidence_count = (SELECT COUNT(*) FROM evidence WHERE evidence.shoe_id = shoes.id)"
    )
    conn.execute(
        "INSERT INTO embeddings (shoe_id, model, vector) SELECT id, 'bge-small-zh (placeholder)', NULL FROM shoes"
    )
    conn.commit()

    n_shoes = conn.execute("SELECT COUNT(*) FROM shoes").fetchone()[0]
    n_ev = conn.execute("SELECT COUNT(*) FROM evidence").fetchone()[0]
    n_fts = conn.execute("SELECT COUNT(*) FROM evidence_fts").fetchone()[0]
    conn.close()
    print(f"built {DB_PATH.name}: shoes={n_shoes} evidence={n_ev} fts={n_fts}")


if __name__ == "__main__":
    main()
