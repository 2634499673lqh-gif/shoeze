"""校验 seed 鞋库并生成质量报告（docs/quality-report.md）。"""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

from models import DATA_DIR, DOCS_DIR, load_json, now_iso

PRICE_BUCKETS = [
    (300, 599, "¥300–599"),
    (600, 899, "¥600–899"),
    (900, 1199, "¥900–1199"),
    (1200, 2000, "¥1200–2000"),
]


def main() -> int:
    path = DATA_DIR / "shoes.seed.json"
    if not path.exists():
        print(f"missing {path}", file=sys.stderr)
        return 1

    payload = load_json(path)
    shoes: list[dict] = payload.get("shoes", [])

    errors: list[str] = []
    warnings: list[str] = []

    ids = [s.get("id", "") for s in shoes]
    dup_ids = [i for i, c in Counter(ids).items() if c > 1]
    if dup_ids:
        errors.append(f"重复 id：{', '.join(dup_ids)}")

    pairs = [(s.get("brand", ""), s.get("model", "")) for s in shoes]
    dup_pairs = [f"{b} {m}" for (b, m), c in Counter(pairs).items() if c > 1]
    if dup_pairs:
        errors.append(f"重复品牌+型号：{', '.join(dup_pairs)}")

    for s in shoes:
        low, high = s.get("price_low"), s.get("price_high")
        if not isinstance(low, int) or not isinstance(high, int):
            errors.append(f"{s.get('id')} 价格区间类型错误")
        elif not (80 <= low <= high <= 3000):  # 下限 80：2026-12 批量校准含百亿补贴清仓价（见 artifacts/price-calib.jsonl）
            errors.append(f"{s.get('id')} 价格区间异常：{low}–{high}")

    brand_counts = Counter(s.get("brand", "") for s in shoes)
    if len(brand_counts) < 6:
        errors.append(f"品牌覆盖不足：{len(brand_counts)} < 6")
    if len(shoes) < 80:
        warnings.append(f"当前 {len(shoes)} 双，低于目标区间 80–120，需在采集阶段扩充")

    evidence_total = sum(int(s.get("evidence_count", 0)) for s in shoes)
    if evidence_total == 0:
        warnings.append("证据数全部为 0：M1 下一步进入采集与抽取")

    bucket_counts = []
    for low, high, label in PRICE_BUCKETS:
        n = sum(1 for s in shoes if low <= s.get("price_low", 0) <= high)
        bucket_counts.append((label, n))

    lines: list[str] = []
    lines.append("# 数据质量报告（seed 阶段）")
    lines.append("")
    lines.append(f"- 生成时间：{now_iso()}")
    lines.append(f"- 数据源：`data/shoes.seed.json`（seed · 未核验）")
    lines.append(f"- 规模：{len(shoes)} 双 / {len(brand_counts)} 品牌（目标 80–120 双）")
    lines.append(f"- 证据总数：{evidence_total}")
    lines.append(f"- 结论：{'通过' if not errors else '存在阻断问题'}" + ("" if not warnings else "（含待办项）"))
    lines.append("")
    lines.append("## 品牌分布")
    lines.append("")
    lines.append("| 品牌 | 数量 |")
    lines.append("|---|---|")
    for brand, n in sorted(brand_counts.items()):
        lines.append(f"| {brand} | {n} |")
    lines.append("")
    lines.append("## 价格带分布（按价格下限）")
    lines.append("")
    lines.append("| 价格带 | 数量 |")
    lines.append("|---|---|")
    for label, n in bucket_counts:
        lines.append(f"| {label} | {n} |")
    lines.append("")
    lines.append("## 校验结果")
    lines.append("")
    if errors:
        lines.append("**阻断**：")
        for e in errors:
            lines.append(f"- {e}")
    else:
        lines.append("- 通过：id 唯一、品牌+型号唯一、价格区间合法、品牌数 ≥ 6")
    if warnings:
        lines.append("")
        lines.append("**待办**：")
        for w in warnings:
            lines.append(f"- {w}")
    lines.append("")
    lines.append("## 证据覆盖规则（M1 验收）")
    lines.append("")
    lines.append("- 每双鞋 ≥ 10 条证据，覆盖 ≥ 5 个维度")
    lines.append("- 每条证据：平台、URL、发布时间（YYYY-MM）、摘要片段、维度标签、情感")
    lines.append("- 未达标的鞋标记 `low_coverage`，UI 需提示")
    lines.append("")
    lines.append("## 下一步")
    lines.append("")
    lines.append("1. 扩充型号至 80–120 双（现役在售为准）")
    lines.append("2. 采集骨架：低频、仅存摘要与链接")
    lines.append("3. LLM 结构化抽取（Mock 起步），规则校验后刷新本报告")

    out = DOCS_DIR / "quality-report.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    print(f"shoes={len(shoes)} brands={len(brand_counts)} errors={len(errors)} warnings={len(warnings)}")

    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
