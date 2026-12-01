"""校验鞋库 + 证据覆盖，生成 docs/quality-report.md（Mock 阶段）。"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict

from models import DATA_DIR, DOCS_DIR, load_json, now_iso

MIN_EVIDENCE = 10
MIN_DIMS = 5


def load_evidence() -> list[dict]:
    out: list[dict] = []
    for name in ("evidence.mock.jsonl", "evidence.real.jsonl", "evidence.comments.jsonl", "evidence.articles.jsonl", "evidence.hupu.jsonl"):
        path = DATA_DIR / name
        if path.exists():
            out += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return out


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
    if len(shoes) < 80:
        warnings.append(f"鞋库 {len(shoes)} 双，低于目标 80–120")

    dim_counts: list[int] = []
    ev_counts: list[int] = []
    for s in shoes:
        evs = by_shoe.get(s["id"], [])
        dims = {d for e in evs for d in e["dimensions"]}
        ev_counts.append(len(evs))
        dim_counts.append(len(dims))
        if len(evs) < MIN_EVIDENCE or len(dims) < MIN_DIMS:
            low_coverage.append(f"{s['brand']} {s['model']}（{len(evs)} 条 / {len(dims)} 维）")

    if low_coverage:
        warnings.append(f"{len(low_coverage)} 双未达覆盖标准（≥{MIN_EVIDENCE} 条 / ≥{MIN_DIMS} 维）")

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

    lines: list[str] = []
    lines.append("# 数据质量报告（M1 · Mock + 真实采集混合阶段）")
    lines.append("")
    lines.append(f"- 生成时间：{now_iso()}")
    lines.append(f"- 鞋库：{len(shoes)} 双 / {len({s['brand'] for s in shoes})} 品牌（目标 80–120）")
    lines.append(f"- 证据：{len(evidence)} 条 = 真实 {n_real}（B站测评摘要+链接）+ Mock {len(evidence) - n_real}（管线自检占位）")
    lines.append(f"- 每双证据数：min {min(ev_counts)} / max {max(ev_counts)} / 平均 {sum(ev_counts)/len(ev_counts):.1f}")
    lines.append(f"- 维度覆盖：min {min(dim_counts)} / max {max(dim_counts)} 维")
    lines.append(f"- 结论：{'通过' if not errors else '存在阻断问题'}")
    lines.append("")
    lines.append("## 品牌分布")
    lines.append("")
    lines.append("| 品牌 | 鞋数 | 证据数 |")
    lines.append("|---|---|---|")
    brand_counts = Counter(s["brand"] for s in shoes)
    brand_ev = Counter()
    for s in shoes:
        brand_ev[s["brand"]] += len(by_shoe.get(s["id"], []))
    for b, n in sorted(brand_counts.items()):
        lines.append(f"| {b} | {n} | {brand_ev[b]} |")
    lines.append("")
    lines.append("## 证据来源分布（含来源可信度权重）")
    lines.append("")
    lines.append("| 平台 | 条数 | 综合评判权重 |")
    lines.append("|---|---|---|")
    weights = {"B站·专栏": "1.0", "B站": "0.8", "虎扑": "0.7", "B站·评论": "0.4"}
    for p, n in platform_counts.most_common():
        base = p.replace("（Mock）", "")
        w = "1.0" if "（Mock）" in p else weights.get(base, "0.8")
        lines.append(f"| {p} | {n} | {w} |")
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
        lines.append("- 通过：id 唯一、Mock 标记与 URL 规范、覆盖规则检查完成")
    if warnings:
        lines.append("")
        for w in warnings:
            lines.append(f"- 待办：{w}")
    if low_coverage:
        lines.append("")
        lines.append("### 未达标鞋款")
        for item in low_coverage[:20]:
            lines.append(f"- {item}")
    lines.append("")
    lines.append("## 下一步（真实数据）")
    lines.append("")
    lines.append("1. 真实采集适配器：低频、仅存摘要与链接，替换 Mock 证据")
    lines.append("2. LLM 结构化抽取：维度标签 / 情感 / 时间，规则校验后刷新本报告")
    lines.append("3. 资产 manifest：官方图 → AI 插画 → 文字卡三级管线")
    lines.append("4. bge 向量真实预计算（当前为占位）")

    out = DOCS_DIR / "quality-report.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print(
        f"shoes={len(shoes)} evidence={len(evidence)} "
        f"low_coverage={len(low_coverage)} errors={len(errors)} warnings={len(warnings)}"
    )
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
