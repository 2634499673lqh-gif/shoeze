#!/usr/bin/env python3
"""Phase 2a 扩样：从现有 150 双里再选 40 双，组成 60 双泛化测试集。

筛选口径与 Phase 1a 一致：同一鞋款去重来源满足「正文+评论 ≥100 字」或「评论数 ≥2」计 1 条可用来源，
只从可用来源 ≥5 的鞋里选；排除已有 Wiki 页的 20 双。按品牌配额、再按可用来源从高到低等距抽样，
避免只挑高覆盖样本。

用法：python3 scripts/select_phase2.py
产物：data/phase2-shoes.json
"""

from __future__ import annotations

import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import wiki_compile as w  # noqa: E402

OUT = ROOT / "data" / "phase2-shoes.json"
PILOT = ROOT / "data" / "pilot-shoes.json"
WIKI = ROOT / "data" / "wiki"
QUOTA = {"耐克": 13, "李宁": 7, "adidas": 6, "匹克": 4, "安踏": 4, "UA": 3, "361°": 1, "中乔体育": 1, "特步": 1}
EXCLUDE = {"xtep-07"}  # seed 里品牌标错（李宁 / 桀骜3），不纳入本轮


def usable_sources(shoe_id: str) -> tuple[int, int, list[dict]]:
    sources = w.build_corpus(shoe_id)
    usable = 0
    for s in sources:
        text = s.get("text") or ""
        if len(text) >= 100 or text.count("评论(") >= 2:
            usable += 1
    return usable, sum(len(s.get("text") or "") for s in sources), sources


def main() -> None:
    con = sqlite3.connect(w.DB_PATH)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        "SELECT id, brand, model, real_evidence_count, real_source_count FROM shoes ORDER BY brand, id"
    ).fetchall()
    con.close()

    have = {p.stem for p in WIKI.glob("*.json") if json.loads(p.read_text(encoding="utf-8")).get("shoe_id")}
    by_brand: dict[str, list[dict]] = {}
    for r in rows:
        if r["id"] in have or r["id"] in EXCLUDE:
            continue
        usable, chars, _ = usable_sources(r["id"])
        if usable < 5:
            continue
        by_brand.setdefault(r["brand"], []).append(
            {
                "id": r["id"],
                "brand": r["brand"],
                "model": r["model"],
                "pilot": False,
                "top10_freq": 0,
                "case_kinds": [],
                "real_evidence": r["real_evidence_count"],
                "real_sources": r["real_source_count"],
                "usable_sources": usable,
                "corpus_chars": chars,
            }
        )

    picked: list[dict] = []
    for brand, quota in QUOTA.items():
        arr = sorted(by_brand.get(brand, []), key=lambda x: (-x["usable_sources"], x["id"]))
        n = len(arr)
        if not n:
            continue
        if quota >= n:
            idx = list(range(n))
        elif quota == 1:
            idx = [0]
        else:
            idx = sorted({round(i * (n - 1) / (quota - 1)) for i in range(quota)})
        picked.extend(arr[i] for i in idx)

    pilot = json.loads(PILOT.read_text(encoding="utf-8"))
    selected = pilot["selected"] + picked
    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "profiles": pilot.get("profiles", 40),
        "pilots": pilot.get("pilots", []),
        "selected": selected,
        "phase2_added": [s["id"] for s in picked],
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"selected total={len(selected)} (phase1={len(pilot['selected'])} + phase2={len(picked)}) -> {OUT}")
    for s in picked:
        print(f"  {s['brand']:<6} {s['id']:<12} {s['model']:<16} usable={s['usable_sources']} chars={s['corpus_chars']}")


if __name__ == "__main__":
    main()
