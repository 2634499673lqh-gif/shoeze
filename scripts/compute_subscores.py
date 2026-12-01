"""从证据聚合每双鞋的维度子分（0–10，确定性）。

综合评判：多来源加权投票 subscore = 5 + 5 * Σ(w·val) / Σw。
来源可信度权重：博主专栏长文 1.0 > 视频测评 0.8 > 虎扑长帖 0.7 > 评论区热评 0.4。
Mock 阶段同权重 1.0；真实证据 ≥5 条的鞋只信真实来源。
"""

from __future__ import annotations

import json
from collections import defaultdict

from models import DATA_DIR, load_json, save_json

DIM_MAP = {
    "缓震": "cushion",
    "包裹": "containment",
    "轻量": "lightweight",
    "耐磨": "durability",
    "透气": "breathability",
    "支撑": "support",
    "抓地": "grip",
    "颜值": "looks",
}
ENGINE_DIMS = [
    "cushion", "containment", "lightweight", "durability", "breathability",
    "grip", "support", "stability", "bounce", "looks",
]
SOURCE_WEIGHTS = {"B站·专栏": 1.0, "B站": 0.8, "虎扑": 0.7, "B站·评论": 0.4}


def source_weight(e: dict) -> float:
    return 1.0 if e.get("mock") else SOURCE_WEIGHTS.get(e.get("platform", ""), 0.8)


def main() -> None:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    mock_ev: list[dict] = []
    real_ev: list[dict] = []
    for name, bucket in (
        ("evidence.mock.jsonl", mock_ev),
        ("evidence.real.jsonl", real_ev),
        ("evidence.comments.jsonl", real_ev),
        ("evidence.articles.jsonl", real_ev),
        ("evidence.hupu.jsonl", real_ev),
    ):
        path = DATA_DIR / name
        if path.exists():
            bucket += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]

    real_by_shoe: dict[str, list[dict]] = defaultdict(list)
    for e in real_ev:
        real_by_shoe[e["shoe_id"]].append(e)

    tally: dict[str, dict[str, list[tuple[float, int]]]] = defaultdict(lambda: defaultdict(list))
    for e in mock_ev + real_ev:
        # 真实证据 ≥5 条的鞋只信真实；其余仍用 Mock（混合阶段）
        if not e.get("mock") and len(real_by_shoe[e["shoe_id"]]) < 5:
            continue
        if e.get("mock") and len(real_by_shoe[e["shoe_id"]]) >= 5:
            continue
        val = {"positive": 1, "neutral": 0, "negative": -1}[e["sentiment"]]
        w = source_weight(e)
        for zh in e["dimensions"]:
            dim = DIM_MAP.get(zh)
            if dim:
                tally[e["shoe_id"]][dim].append((w, val))

    out: dict[str, dict[str, float]] = {}
    for s in shoes:
        subs: dict[str, float] = {}
        for dim in ENGINE_DIMS:
            votes = tally[s["id"]].get(dim, [])
            wsum = sum(w for w, _ in votes)
            score = 5 + 5 * sum(w * v for w, v in votes) / wsum if votes else 5.0
            subs[dim] = round(max(0.0, min(10.0, score)), 1)
        out[s["id"]] = subs

    save_json(DATA_DIR / "subscores.json", {"subscores": out})
    print(f"wrote subscores.json: {len(out)} shoes x {len(ENGINE_DIMS)} dims")


if __name__ == "__main__":
    main()