#!/usr/bin/env python3
"""一条命令输出数据健康报告；发现硬缺口时以非 0 退出（可直接进 CI）。

检查项：鞋数 / 证据与独立来源 / 逐维信号 / 向量非空 / FTS 命中 / Wiki 页状态 /
文档里的鞋数与真实证据数是否与 DB 一致。

只读 data/shooze.db 与仓库文件，不写任何东西。
"""

from __future__ import annotations

import json
import hashlib
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DB_PATH = DATA / "shooze.db"
WIKI_DIR = DATA / "wiki"
DIMS = {"cushion", "containment", "lightweight", "durability", "breathability",
        "grip", "support", "stability", "bounce", "looks"}
VEC_DIM = 512
VEC_NORM_RANGE = (0.98, 1.02)
SKIP_DOCS = "--skip-docs" in sys.argv

errors: list[str] = []
warnings: list[str] = []


def fail(msg: str) -> None:
    errors.append(msg)


def warn(msg: str) -> None:
    warnings.append(msg)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    if not DB_PATH.exists():
        print(f"[FAIL] 缺少 {DB_PATH}；先跑 npm run data:build")
        return 2
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row

    # 1) 鞋数与种子一致
    seed = json.loads((DATA / "shoes.seed.json").read_text(encoding="utf-8"))
    seed_ids = [s["id"] for s in seed["shoes"]]
    shoes = conn.execute("SELECT id, evidence_count, real_evidence_count, real_source_count, dim_signals FROM shoes").fetchall()
    n_shoes = len(shoes)
    print(f"鞋库：{n_shoes} 双（seed {len(seed_ids)}）")
    if n_shoes != len(seed_ids):
        fail(f"shoes 表 {n_shoes} 与 seed {len(seed_ids)} 不一致")
    if {r["id"] for r in shoes} != set(seed_ids):
        fail("shoes 表 id 与 seed 不一致")

    # 2) 证据、真实证据、独立来源
    ev_total = conn.execute("SELECT COUNT(*) FROM evidence").fetchone()[0]
    ev_real = conn.execute("SELECT COUNT(*) FROM evidence WHERE mock = 0").fetchone()[0]
    ev_mock = ev_total - ev_real
    real_urls = conn.execute("SELECT COUNT(DISTINCT url) FROM evidence WHERE mock = 0 AND url <> ''").fetchone()[0]
    no_author = conn.execute(
        "SELECT COUNT(*) FROM evidence WHERE mock = 0 AND author = ''"
    ).fetchone()[0]
    print(f"证据：{ev_total} 条（真实 {ev_real} / Mock {ev_mock}）；真实独立来源 {real_urls} 条；真实无作者 {no_author} 条")
    if ev_real == 0:
        fail("真实证据为 0")
    if no_author:
        warn(f"{no_author} 条真实证据无作者（评论席可接受，正文来源应补作者）")

    # 2b) 每双鞋的计数列与 evidence 表一致
    bad_count = conn.execute(
        """SELECT COUNT(*) FROM shoes s WHERE
             s.evidence_count <> (SELECT COUNT(*) FROM evidence e WHERE e.shoe_id = s.id)
          OR s.real_evidence_count <> (SELECT COUNT(*) FROM evidence e WHERE e.shoe_id = s.id AND e.mock = 0)
          OR s.real_source_count <> (SELECT COUNT(DISTINCT e.url) FROM evidence e WHERE e.shoe_id = s.id AND e.mock = 0 AND e.url <> '')"""
    ).fetchone()[0]
    if bad_count:
        fail(f"{bad_count} 双鞋的 evidence/real_evidence/real_source 计数与证据表不一致")

    # 3) 逐维信号
    signal_shoes = 0
    signal_total = 0
    bad_dims: list[str] = []
    for r in shoes:
        try:
            sig = json.loads(r["dim_signals"] or "{}")
        except json.JSONDecodeError:
            bad_dims.append(r["id"])
            continue
        keys = {k for k, v in sig.items() if v > 0}
        if keys - DIMS:
            bad_dims.append(r["id"])
        if keys:
            signal_shoes += 1
            signal_total += len(keys)
    print(f"逐维信号：{signal_shoes}/{n_shoes} 双有信号，平均 {signal_total / max(1, n_shoes):.1f} 维/双")
    if bad_dims:
        fail(f"{len(bad_dims)} 双 dim_signals 含未知维度或非法 JSON：{bad_dims[:5]}")
    if signal_shoes < n_shoes * 0.9:
        warn(f"仅 {signal_shoes}/{n_shoes} 双有维度信号")

    # 4) 向量非空 + 维度/范数
    emb = conn.execute("SELECT shoe_id, vector FROM embeddings").fetchall()
    non_null = [(r["shoe_id"], r["vector"]) for r in emb if r["vector"]]
    bad_vec: list[str] = []
    for sid, raw in non_null:
        try:
            vec = json.loads(raw)
        except json.JSONDecodeError:
            bad_vec.append(sid)
            continue
        if len(vec) != VEC_DIM:
            bad_vec.append(sid)
            continue
        norm = sum(x * x for x in vec) ** 0.5
        if not (VEC_NORM_RANGE[0] <= norm <= VEC_NORM_RANGE[1]):
            bad_vec.append(sid)
    print(f"向量：{len(non_null)}/{len(emb)} 非空，{len(bad_vec)} 条维度/范数异常")
    if len(emb) != n_shoes:
        fail(f"embeddings 行数 {len(emb)} != 鞋数 {n_shoes}")
    if len(non_null) != n_shoes:
        fail(f"向量覆盖 {len(non_null)}/{n_shoes}；build_db 后忘了跑 embed.mjs？执行 npm run data:build")
    if bad_vec:
        fail(f"{len(bad_vec)} 条向量异常：{bad_vec[:5]}")
    meta_path = DATA / "embeddings.meta.json"
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if meta.get("count") != len(non_null):
            fail(f"embeddings.meta.json count={meta.get('count')} 与 DB {len(non_null)} 不一致")

    # 4b) 构建清单：DB 必须是 data:build 的产物，且输入没有在构建后被改过
    manifest_path = DATA / "build-manifest.json"
    if not manifest_path.exists():
        warn("缺少 data/build-manifest.json；跑 npm run data:build 生成")
    else:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        stale = []
        for name, want in (manifest.get("inputs") or {}).items():
            path = DATA / name
            if not path.exists() or sha256(path) != want:
                stale.append(name)
        print(f"构建清单：{len(manifest.get('inputs') or {})} 个输入，{len(stale)} 个已变更")
        if stale:
            fail(f"DB 构建后输入被改动（{', '.join(stale[:5])}）；执行 npm run data:build")
        if manifest.get("db_sha256") != sha256(DB_PATH):
            fail("data/shooze.db 哈希与 build-manifest 不一致（被手改或未重新构建）")
        counts = manifest.get("counts") or {}
        if counts.get("shoes") != n_shoes or counts.get("evidence") != ev_total:
            fail(f"build-manifest 计数 {counts} 与 DB shoes={n_shoes}/evidence={ev_total} 不一致")

    # 5) FTS 命中
    fts_rows = conn.execute("SELECT COUNT(*) FROM evidence_fts").fetchone()[0]
    print(f"FTS：索引 {fts_rows} 行")
    if fts_rows != ev_total:
        fail(f"FTS 索引 {fts_rows} 行 != evidence {ev_total} 行（需重建 FTS）")
    hits = conn.execute(
        "SELECT COUNT(DISTINCT e.shoe_id) FROM evidence_fts f JOIN evidence e ON e.rowid = f.rowid "
        "WHERE evidence_fts MATCH ? AND e.mock = 0",
        ('"篮球鞋"',),
    ).fetchone()[0]
    print(f"FTS 命中：\"篮球鞋\" 覆盖 {hits} 双真实证据")
    if hits < 50:
        fail(f"FTS 命中过少（{hits} 双），trigram 索引可能损坏")

    # 6) Wiki 页状态
    pages = []
    for p in sorted(WIKI_DIR.glob("*.json")):
        if p.name == "index.json":
            continue
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        if isinstance(d, dict) and d.get("shoe_id") and "status" in d:
            pages.append(d)
    ok = sum(1 for p in pages if p.get("status") == "ok")
    print(f"Wiki：{len(pages)} 页（ok {ok} / thin {len(pages) - ok}）")
    thin = [p["shoe_id"] for p in pages if p.get("status") != "ok"]
    if thin:
        warn(f"thin 页：{thin[:10]}")

    # 7) 文档数字与 DB 一致（--skip-docs 时跳过，供 data:build 中途调用）
    if not SKIP_DOCS:
        # 7) 文档数字与 DB 一致
        doc_checks = [
            (ROOT / "docs" / "quality-report.md", r"鞋库：(\d+) 双", "quality-report 鞋数", n_shoes),
            (ROOT / "evals" / "report.md", r"数据：(\d+) 双", "evals 报告鞋数", n_shoes),
            (ROOT / "README.md", r"鞋库\s*(\d+)\s*双", "README 鞋数", n_shoes),
        ]
        for path, pattern, label, expected in doc_checks:
            if not path.exists():
                warn(f"缺少 {path.relative_to(ROOT)}，跳过 {label}")
                continue
            m = re.search(pattern, path.read_text(encoding="utf-8"))
            if not m:
                warn(f"{label}：{path.relative_to(ROOT)} 未找到模式 {pattern}")
                continue
            n = int(m.group(1))
            print(f"文档：{label} {n}（DB {expected}）")
            if n != expected:
                fail(f"{label} {n} != DB {expected}（{path.relative_to(ROOT)}）")

        # 真实证据条数也应与 DB 一致（防止只改鞋数不改证据数）
        ev_checks = [
            (ROOT / "README.md", r"(\d+) 条真实证据", "README 真实证据数"),
            (ROOT / "evals" / "report.md", r"真实证据 (\d+) 条", "evals 报告真实证据数"),
        ]
        for path, pattern, label in ev_checks:
            if not path.exists():
                continue
            m = re.search(pattern, path.read_text(encoding="utf-8"))
            if not m:
                warn(f"{label}：{path.relative_to(ROOT)} 未找到模式 {pattern}")
                continue
            n = int(m.group(1))
            print(f"文档：{label} {n}（DB {ev_real}）")
            if n != ev_real:
                fail(f"{label} {n} != DB {ev_real}（{path.relative_to(ROOT)}）")

        # 价格校准分母也应等于鞋数
        pc = ROOT / "docs" / "price-check.md"
        if pc.exists():
            text = pc.read_text(encoding="utf-8")
            m = re.search(r"校准 (\d+)/(\d+)", text) or re.search(r"\*\*(\d+)/(\d+) 款已逐款校准\*\*", text)
            if m:
                cal, total = int(m.group(1)), int(m.group(2))
                print(f"文档：价格校准 {cal}/{total}（DB {n_shoes}）")
                if total != n_shoes:
                    fail(f"price-check 校准分母 {total} != DB {n_shoes}")

    conn.close()
    print()
    if warnings:
        print("警告：")
        for w in warnings:
            print(f"  - {w}")
    if errors:
        print("失败：")
        for e in errors:
            print(f"  - {e}")
        return 1
    print("健康检查通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
