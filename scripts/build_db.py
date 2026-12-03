"""构建 SQLite 鞋库（shoes / evidence / FTS5 / embeddings 占位）。"""

from __future__ import annotations

import json
import sqlite3

from models import DATA_DIR, load_json

DB_PATH = DATA_DIR / "shooze.db"

DIM_MAP = {
    "缓震": "cushion",
    "包裹": "containment",
    "轻量": "lightweight",
    "耐磨": "durability",
    "透气": "breathability",
    "支撑": "support",
    "抓地": "grip",
    "颜值": "looks",
    "稳定": "stability",
    "回弹": "bounce",
}


def llm_dim_signals() -> dict[str, dict[str, int]]:
    """逐维信号数来自实际参与评分的 LLM 抽取来源（排除 offtopic），与子分口径一致。"""
    ext_path = DATA_DIR / "llm-extracts.jsonl"
    txt_path = DATA_DIR / "review-texts.jsonl"
    if not ext_path.exists() or not txt_path.exists():
        return {}
    meta = {
        r["url"]
        for name in ("review-texts.jsonl", "shihuo-notes.jsonl")
        if (DATA_DIR / name).exists()
        for r in (
            json.loads(line)
            for line in (DATA_DIR / name).read_text(encoding="utf-8").splitlines()
            if line.strip()
        )
        if r.get("ok")
    }
    out: dict[str, dict[str, int]] = {}
    for line in ext_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        counts = out.setdefault(rec["shoe_id"], {})
        for s in rec.get("sources", []):
            if s.get("offtopic") or s.get("url") not in meta:
                continue
            for zh in s.get("dims", {}):
                dim = DIM_MAP.get(zh)
                if dim:
                    counts[dim] = counts.get(dim, 0) + 1
    return out


def main() -> None:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    evidence = []
    for name in ("evidence.mock.jsonl", "evidence.real.jsonl", "evidence.comments.jsonl", "evidence.articles.jsonl", "evidence.hupu.jsonl", "evidence.shihuo.jsonl"):
        path = DATA_DIR / name
        if path.exists():
            evidence += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]

    # 逐维真实来源数：优先使用实际参与评分的 LLM 抽取来源（排除 offtopic）；
    # 没有 LLM 抽取的鞋退回证据维度标签。供 UI 标注「暂无/无维源」。
    rule_signals: dict[str, dict[str, int]] = {}
    source_urls: dict[str, set[str]] = {}
    for e in evidence:
        if e.get("mock"):
            continue
        source_urls.setdefault(e["shoe_id"], set()).add(e["url"])
        counts = rule_signals.setdefault(e["shoe_id"], {})
        for zh in e["dimensions"]:
            dim = DIM_MAP.get(zh)
            if dim:
                counts[dim] = counts.get(dim, 0) + 1
    dim_signals = llm_dim_signals() or {}
    for sid, counts in rule_signals.items():
        dim_signals.setdefault(sid, counts)

    # 系列级位置标签（编辑整理，非官方尺码数据）；用于排序时的位置适配加成
    tags_path = DATA_DIR / "shoe-tags.json"
    shoe_tags = load_json(tags_path).get("tags", {}) if tags_path.exists() else {}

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
            evidence_count INTEGER NOT NULL DEFAULT 0,
            real_evidence_count INTEGER NOT NULL DEFAULT 0,
            real_source_count INTEGER NOT NULL DEFAULT 0,
            dim_signals TEXT NOT NULL DEFAULT '{}',
            position_tags TEXT NOT NULL DEFAULT '[]'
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
        "INSERT INTO shoes (id, brand, model, price_low, price_high, status, release_window, attributes, subscores, score_method, real_evidence_count, real_source_count, dim_signals, position_tags) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                s["id"], s["brand"], s["model"], s["price_low"], s["price_high"],
                s["status"], s["release_window"], json.dumps(s.get("attributes", {}), ensure_ascii=False),
                json.dumps(subscores.get(s["id"], {}), ensure_ascii=False),
                methods.get(s["id"], "rule"),
                sum(1 for e in evidence if e["shoe_id"] == s["id"] and not e.get("mock")),
                len(source_urls.get(s["id"], set())),
                json.dumps(dim_signals.get(s["id"], {}), ensure_ascii=False),
                json.dumps(shoe_tags.get(s["id"], {}).get("position", []), ensure_ascii=False),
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
