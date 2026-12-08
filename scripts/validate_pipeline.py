"""校验鞋库 + 真实证据覆盖，生成 docs/quality-report.md（真实+Mock 混合阶段）。

覆盖判定只看真实证据（mock=0）：Mock 仅用于管线占位，不能用来证明「有数据」。
"""

from __future__ import annotations

import json
import sqlite3
from collections import Counter, defaultdict

from models import DATA_DIR, DOCS_DIR, load_json, now_iso

MIN_REAL_EVIDENCE = 5
MIN_REAL_DIMS = 3

DIMS = ["cushion", "containment", "lightweight", "durability", "breathability",
        "grip", "support", "stability", "bounce", "looks"]
DIM_LABELS = {
    "cushion": "缓震", "containment": "包裹", "lightweight": "轻量",
    "durability": "耐磨", "breathability": "透气", "grip": "抓地",
    "support": "支撑", "stability": "稳定", "bounce": "回弹", "looks": "颜值",
}
ZH_TO_DIM = {v: k for k, v in DIM_LABELS.items()}


def load_evidence() -> list[dict]:
    """优先读 build 后的 DB，保证报告数字与页面/健康检查同源。

    DB 已应用来源闸门；直接汇总 jsonl 会把已拦截的发售稿算进来，导致文档数字
    比实际展示数据虚高。DB 不存在时退回原始 jsonl（仅用于未构建的裸仓库）。
    """
    db_path = DATA_DIR / "shooze.db"
    if db_path.exists():
        try:
            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
            rows = conn.execute(
                "SELECT id, shoe_id, platform, url, author, published_at, snippet, "
                "dimensions, sentiment, mock, asr FROM evidence"
            ).fetchall()
            conn.close()
            out: list[dict] = []
            for r in rows:
                try:
                    dims = json.loads(r[7] or "[]")
                except json.JSONDecodeError:
                    dims = []
                out.append({
                    "id": r[0], "shoe_id": r[1], "platform": r[2], "url": r[3],
                    "author": r[4] or "", "published_at": r[5] or "",
                    "snippet": r[6] or "", "dimensions": dims,
                    "sentiment": r[8] or "neutral", "mock": int(r[9] or 0),
                    "asr": int(r[10] or 0),
                })
            return out
        except sqlite3.Error:
            pass
    out = []
    for name in ("evidence.mock.jsonl", "evidence.real.jsonl", "evidence.comments.jsonl", "evidence.articles.jsonl", "evidence.hupu.jsonl", "evidence.shihuo.jsonl"):
        path = DATA_DIR / name
        if path.exists():
            out += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return out


def vector_stats(shoe_count: int) -> tuple[int, int]:
    db_path = DATA_DIR / "shooze.db"
    if not db_path.exists():
        return 0, shoe_count
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        n = conn.execute("SELECT COUNT(*) FROM embeddings WHERE vector IS NOT NULL").fetchone()[0]
        conn.close()
        return n, shoe_count
    except sqlite3.Error:
        return 0, shoe_count


def db_dim_signals() -> dict[str, set[str]]:
    """与评分口径一致的逐维信号（LLM 来源维度），由 build_db.py 写入。"""
    db_path = DATA_DIR / "shooze.db"
    if not db_path.exists():
        return {}
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        rows = conn.execute("SELECT id, dim_signals FROM shoes").fetchall()
        conn.close()
        return {
            sid: {k for k, v in json.loads(raw or "{}").items() if v > 0}
            for sid, raw in rows
        }
    except (sqlite3.Error, json.JSONDecodeError):
        return {}


def main() -> int:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    evidence = load_evidence()
    n_real = sum(1 for e in evidence if not e.get("mock"))

    by_shoe: dict[str, list[dict]] = defaultdict(list)
    for e in evidence:
        by_shoe[e["shoe_id"]].append(e)

    errors: list[str] = []
    warnings: list[str] = []
    low_coverage: list[str] = []

    ids = [s["id"] for s in shoes]
    if len(ids) != len(set(ids)):
        errors.append("鞋 id 存在重复")
    if len(shoes) < 150:
        warnings.append(f"鞋库 {len(shoes)} 双，低于目标 150")

    # 系列级位置标签：排序用，必须覆盖全库且取值合法
    valid_positions = {"后卫", "锋线", "内线", "全位置"}
    tags_path = DATA_DIR / "shoe-tags.json"
    tag_counts: Counter[str] = Counter()
    if not tags_path.exists():
        warnings.append("缺少 shoe-tags.json，位置排序将退化为 neutral")
    else:
        tags = load_json(tags_path).get("tags", {})
        id_set = set(ids)
        missing_tags = [sid for sid in ids if sid not in tags]
        extra_tags = [sid for sid in tags if sid not in id_set]
        if missing_tags:
            errors.append(f"{len(missing_tags)} 双缺少位置标签（如 {missing_tags[0]}）")
        if extra_tags:
            warnings.append(f"位置标签含 {len(extra_tags)} 个未知鞋 id（如 {extra_tags[0]}）")
        for sid, t in tags.items():
            pos = t.get("position") if isinstance(t, dict) else None
            if not isinstance(pos, list) or not pos or any(p not in valid_positions for p in pos):
                errors.append(f"位置标签非法：{sid}")
                continue
            for p in pos:
                tag_counts[p] += 1

    all_counts: list[int] = []
    real_counts: list[int] = []
    real_dim_counts: list[int] = []
    dim_shoe_count: Counter[str] = Counter()
    db_dims = db_dim_signals()
    for s in shoes:
        evs = by_shoe.get(s["id"], [])
        real_evs = [e for e in evs if not e.get("mock")]
        # 覆盖率优先采用评分口径的逐维信号（LLM 来源），无 DB 时退回证据标签
        real_dims = db_dims.get(s["id"]) or {
            ZH_TO_DIM[d] for e in real_evs for d in e["dimensions"] if d in ZH_TO_DIM
        }
        all_counts.append(len(evs))
        real_counts.append(len(real_evs))
        real_dim_counts.append(len(real_dims))
        for dim in real_dims:
            dim_shoe_count[dim] += 1
        if len(real_evs) < MIN_REAL_EVIDENCE or len(real_dims) < MIN_REAL_DIMS:
            low_coverage.append(
                f"{s['brand']} {s['model']}（真实 {len(real_evs)} 条 / {len(real_dims)} 维；含 Mock {len(evs)} 条）"
            )

    if low_coverage:
        warnings.append(
            f"{len(low_coverage)} 双真实证据未达覆盖标准（≥{MIN_REAL_EVIDENCE} 条 / ≥{MIN_REAL_DIMS} 维）"
        )

    for e in evidence:
        if e.get("mock"):
            if not e["url"].startswith("mock://"):
                errors.append(f"Mock 证据 URL 异常：{e['id']}")
        elif not e["url"].startswith("https://"):
            errors.append(f"真实证据 URL 异常：{e['id']}")

    platform_counts = Counter(
        e["platform"] + ("（Mock）" if e.get("mock") else "") for e in evidence
    )
    sentiment_counts = Counter(e["sentiment"] for e in evidence)

    # 评分结果：全中性（10 维都 5.0）的鞋没有实际维度信号
    subs = load_json(DATA_DIR / "subscores.json")["subscores"] if (DATA_DIR / "subscores.json").exists() else {}
    neutral = [sid for sid, d in subs.items() if all(abs(float(v) - 5.0) < 0.05 for v in d.values())]
    n_vectors, n_shoes = vector_stats(len(shoes))

    lines: list[str] = []
    lines.append("# 数据质量报告（真实 + Mock 混合阶段）")
    lines.append("")
    lines.append(f"- 生成时间：{now_iso()}")
    lines.append(f"- 鞋库：{len(shoes)} 双 / {len({s['brand'] for s in shoes})} 品牌（目标 150）")
    if tag_counts:
        lines.append(
            "- 系列级位置标签："
            f"{sum(1 for sid in ids if sid in tags)}/{len(ids)} 双（"
            f"后卫 {tag_counts.get('后卫', 0)} / 锋线 {tag_counts.get('锋线', 0)} / 内线 {tag_counts.get('内线', 0)}；"
            "编辑整理，非官方尺码数据）"
        )
    lines.append(f"- 证据：{len(evidence)} 条 = 真实 {n_real} + Mock {len(evidence) - n_real}（Mock 仅管线占位，不参与真实覆盖判定）")
    lines.append(f"- 真实来源（按 URL 去重）：{len({e['url'] for e in evidence if not e.get('mock')})} 个；同一条视频下的多条评论在评分中合并为 1 个来源")
    lines.append(f"- 每双证据数：真实 min {min(real_counts)} / max {max(real_counts)} / 平均 {sum(real_counts)/len(real_counts):.1f}；含 Mock 平均 {sum(all_counts)/len(all_counts):.1f}")
    lines.append(f"- 真实维度覆盖：min {min(real_dim_counts)} / max {max(real_dim_counts)} 维（10 维制）")
    lines.append(f"- 全中性鞋款（10 维均为 5.0，无有效维度信号）：{len(neutral)} 双")
    lines.append(f"- bge 向量：{n_vectors}/{n_shoes} 双已预计算（vector IS NOT NULL）")
    lines.append(f"- 结论：{'阻断项 0' if not errors else '存在阻断问题'}；真实覆盖达标 {len(shoes) - len(low_coverage)}/{len(shoes)} 双")
    lines.append("")
    lines.append("## 品牌分布")
    lines.append("")
    lines.append("| 品牌 | 鞋数 | 真实证据数 | 含 Mock 证据数 |")
    lines.append("|---|---|---|---|")
    brand_counts = Counter(s["brand"] for s in shoes)
    brand_real = Counter()
    brand_all = Counter()
    for s in shoes:
        evs = by_shoe.get(s["id"], [])
        brand_real[s["brand"]] += sum(1 for e in evs if not e.get("mock"))
        brand_all[s["brand"]] += len(evs)
    for b, n in sorted(brand_counts.items()):
        lines.append(f"| {b} | {n} | {brand_real[b]} | {brand_all[b]} |")
    lines.append("")
    lines.append("## 证据来源分布（含来源可信度权重）")
    lines.append("")
    lines.append("| 平台 | 条数 | 综合评判权重 |")
    lines.append("|---|---|---|")
    weights = {"B站·专栏": "1.0", "识货": "0.9", "媒体": "0.8", "虎扑": "0.85", "B站": "0.75（T1 视频 1.0）", "B站·评论": "0.45"}
    for p, n in platform_counts.most_common():
        base = p.replace("（Mock）", "")
        w = "1.0（Mock 占位）" if "（Mock）" in p else weights.get(base, "0.8")
        lines.append(f"| {p} | {n} | {w} |")
    lines.append("")
    lines.append("## 真实维度信号覆盖（有多少双鞋在该维至少 1 条真实来源）")
    lines.append("")
    lines.append("| 维度 | 鞋数 | 占鞋库 |")
    lines.append("|---|---|---|")
    for dim in sorted(DIMS, key=lambda d: -dim_shoe_count[d]):
        n = dim_shoe_count[dim]
        lines.append(f"| {DIM_LABELS[dim]} | {n} | {n/len(shoes)*100:.0f}% |")
    lines.append("")
    lines.append("## 情感分布")
    lines.append("")
    lines.append("| 情感 | 全部 | 仅真实 |")
    lines.append("|---|---|---|")
    real_sentiment = Counter(e["sentiment"] for e in evidence if not e.get("mock"))
    for sname, n in sentiment_counts.most_common():
        lines.append(f"| {sname} | {n} | {real_sentiment.get(sname, 0)} |")
    lines.append("")
    lines.append("## 校验")
    lines.append("")
    if errors:
        for e in errors:
            lines.append(f"- 阻断：{e}")
    else:
        lines.append("- 通过：id 唯一、Mock 标记与 URL 规范、真实覆盖规则检查完成")
    if warnings:
        lines.append("")
        for w in warnings:
            lines.append(f"- 待办：{w}")
    if low_coverage:
        lines.append("")
        lines.append("### 真实证据未达标鞋款（前 20）")
        for item in low_coverage[:20]:
            lines.append(f"- {item}")
    lines.append("")
    lines.append("## 下一步")
    lines.append("")
    lines.append("1. 把虎扑长帖并入 LLM 逐维抽取（review-texts + llm-extracts），减少规则回退盲区")
    lines.append("2. 对真实来源 <5 的鞋款补采 B 站/虎扑实战长评，优先补透气/耐磨等低覆盖维度")
    lines.append("3. 保持 bge 向量在 build_db 后执行 scripts/embed.mjs，避免 embeddings 为空")
    lines.append("4. 定期重跑本报告与 evals，避免文档数字陈旧")

    out = DOCS_DIR / "quality-report.md"
    tail = ""
    if out.exists():
        old = out.read_text(encoding="utf-8")
        # 保留 Phase 1a / 1b / 2a 等人工验收章节，自动段只重写文件前半部分
        marker = old.find("\n---\n\n# Phase 1a 验收")
        if marker >= 0:
            tail = old[marker:]
    out.write_text("\n".join(lines) + tail + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print(
        f"shoes={len(shoes)} evidence={len(evidence)} real={n_real} "
        f"low_coverage={len(low_coverage)} neutral={len(neutral)} vectors={n_vectors} "
        f"errors={len(errors)} warnings={len(warnings)}"
    )
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
