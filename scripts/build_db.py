"""构建 SQLite 鞋库（shoes / evidence / FTS5 / embeddings 占位）。"""

from __future__ import annotations

import json
import sqlite3

from models import DATA_DIR, is_low_quality_source, load_asr_map, load_json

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


def review_by_url() -> dict[str, dict]:
    """url → 最新一条抓取记录（同 url 多次抓取时后写入的覆盖先写入的）。"""
    out: dict[str, dict] = {}
    for name in ("review-texts.jsonl", "shihuo-notes.jsonl"):
        path = DATA_DIR / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            if rec.get("url"):
                out[rec["url"]] = rec
    return out


def author_by_url(reviews: dict[str, dict]) -> dict[str, str]:
    """url → 作者名。证据行本身不带作者，作者只在抓取层（review-texts / shihuo-notes）里。"""
    out: dict[str, str] = {}
    for url, rec in reviews.items():
        author = (rec.get("up_name") or rec.get("author") or "").strip()
        if author:
            out.setdefault(url, author)
    return out


def gate_reason(e: dict, reviews: dict[str, dict]) -> str | None:
    """来源质量闸门（与采集侧、语料侧共用同一套规则）。

    评论席（B站·评论）按视频 URL 聚合，评论本身不是作者原文，不参与闸门。
    """
    if e.get("mock") or e.get("platform") == "B站·评论":
        return None
    rv = reviews.get(e["url"]) or {}
    title = (rv.get("title") or e["snippet"].split("｜")[0])[:120]
    text = " ".join((rv.get("desc") or "").split()) or e["snippet"]
    comments = "\n".join(c.get("text") or "" for c in (rv.get("comments") or []))
    return is_low_quality_source(title, text, (rv.get("up_name") or e.get("author") or ""), comments)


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
        if r.get("ok") and not is_low_quality_source(
            r.get("title") or "",
            r.get("desc") or "",
            r.get("up_name") or "",
            "\n".join(c.get("text") or "" for c in (r.get("comments") or [])),
        )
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

    reviews = review_by_url()
    # 来源质量闸门：假鞋广告 / 谍照发售新闻 / 外网搬运 / 外网汇总 / 带货 不进鞋库，
    # 与采集侧（collect_articles）和语料侧（wiki_compile）共用同一套规则。
    gated: dict[str, int] = {}
    kept: list[dict] = []
    for e in evidence:
        reason = gate_reason(e, reviews)
        if reason:
            gated[reason] = gated.get(reason, 0) + 1
            continue
        kept.append(e)
    evidence = kept
    if gated:
        print("来源质量闸门剔除：" + "，".join(f"{k}×{v}" for k, v in sorted(gated.items())))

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
            author TEXT NOT NULL DEFAULT '',
            published_at TEXT NOT NULL,
            snippet TEXT NOT NULL,
            dimensions TEXT NOT NULL,
            sentiment TEXT NOT NULL,
            mock INTEGER NOT NULL DEFAULT 1,
            asr INTEGER NOT NULL DEFAULT 0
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
    authors = author_by_url(reviews)
    # 该来源正文是否含 B 站视频 ASR 转写：前端据此打「ASR 转写」徽标，提示可能有同音错字。
    asr_urls = set(load_asr_map())
    conn.executemany(
        "INSERT INTO evidence (id, shoe_id, platform, url, author, published_at, snippet, dimensions, sentiment, mock, asr) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                e["id"], e["shoe_id"], e["platform"], e["url"],
                ((e.get("author") or "").strip() or authors.get(e["url"], "")) if not e.get("mock") else "",
                e["published_at"],
                e["snippet"], json.dumps(e["dimensions"], ensure_ascii=False), e["sentiment"],
                1 if e.get("mock") else 0,
                1 if (not e.get("mock") and e["url"] in asr_urls) else 0,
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
    n_real, n_authored = conn.execute(
        "SELECT SUM(mock = 0), SUM(mock = 0 AND author <> '') FROM evidence"
    ).fetchone()
    conn.close()
    print(f"built {DB_PATH.name}: shoes={n_shoes} evidence={n_ev} fts={n_fts} 真实证据带作者={n_authored}/{n_real}")


if __name__ == "__main__":
    main()
