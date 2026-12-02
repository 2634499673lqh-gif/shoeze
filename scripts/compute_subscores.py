"""从证据聚合每双鞋的维度子分（0–10，确定性）。

优先路径（LLM 逐维抽取，data/llm-extracts.jsonl）：
  每条来源 vote = 种类权重(专栏1.0/视频0.8/虎扑0.7) × conf × 作者去重因子；val = 分值/2 ∈ [-1,1]
  raw = 5 + 5·Σ(vote·val)/Σvote；再按样本量收缩 final = 5 + (raw-5)·W/(W+1)，
  避免 2 条好评就打满 10 分。offtopic 来源剔除。
回退路径（关键词规则）：subscore = 5 + 5·Σ(w·val)/Σw，情感三值 ±1/0。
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
    "稳定": "stability",
    "回弹": "bounce",
}
ENGINE_DIMS = [
    "cushion", "containment", "lightweight", "durability", "breathability",
    "grip", "support", "stability", "bounce", "looks",
]
SOURCE_WEIGHTS = {"B站·专栏": 1.0, "B站": 0.8, "虎扑": 0.7, "B站·评论": 0.4}


def source_weight(e: dict) -> float:
    return 1.0 if e.get("mock") else SOURCE_WEIGHTS.get(e.get("platform", ""), 0.8)


def llm_subscores() -> dict[str, dict[str, float]]:
    """LLM 抽取优先路径：逐维 -2..2 + conf + 作者去重 + 样本量收缩。"""
    ext_path = DATA_DIR / "llm-extracts.jsonl"
    txt_path = DATA_DIR / "review-texts.jsonl"
    if not ext_path.exists() or not txt_path.exists():
        return {}
    meta: dict[str, dict] = {}
    for line in txt_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            if r.get("ok"):
                meta[r["url"]] = r
    by_shoe: dict[str, dict[str, dict]] = defaultdict(dict)  # shoe -> url -> source
    for line in ext_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            for s in r["sources"]:
                by_shoe[r["shoe_id"]].setdefault(s["url"], s)

    out: dict[str, dict[str, float]] = {}
    for sid, sources in by_shoe.items():
        srcs = [s for s in sources.values() if not s.get("offtopic") and s["url"] in meta]
        if not srcs:
            continue
        # 作者去重：同作者超过 2 条来源，整体降权 min(1, 2/n)
        author_n: dict = defaultdict(int)
        for s in srcs:
            author_n[meta[s["url"]].get("up_mid")] += 1
        tally: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for s in srcs:
            m = meta[s["url"]]
            kind_w = {"article": 1.0, "hupu": 0.7}.get(m["kind"], 0.8)
            author_f = min(1.0, 2.0 / author_n[m.get("up_mid")])
            w = kind_w * s["conf"] * author_f
            for zh, val in s["dims"].items():
                dim = DIM_MAP.get(zh)
                if dim:
                    tally[dim].append((w, val / 2.0))
        subs: dict[str, float] = {}
        for dim in ENGINE_DIMS:
            votes = tally.get(dim, [])
            W = sum(w for w, _ in votes)
            if W > 0:
                raw = 5 + 5 * sum(w * v for w, v in votes) / W
                score = 5 + (raw - 5) * W / (W + 1.0)
            else:
                score = 5.0
            subs[dim] = round(max(0.0, min(10.0, score)), 1)
        out[sid] = subs
    return out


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
    methods: dict[str, str] = {}
    llm = llm_subscores()
    for s in shoes:
        if s["id"] in llm:
            out[s["id"]] = llm[s["id"]]
            methods[s["id"]] = "llm"
            continue
        methods[s["id"]] = "rule"
        subs: dict[str, float] = {}
        for dim in ENGINE_DIMS:
            votes = tally[s["id"]].get(dim, [])
            wsum = sum(w for w, _ in votes)
            score = 5 + 5 * sum(w * v for w, v in votes) / wsum if votes else 5.0
            subs[dim] = round(max(0.0, min(10.0, score)), 1)
        out[s["id"]] = subs

    save_json(DATA_DIR / "subscores.json", {"subscores": out, "methods": methods})
    print(f"wrote subscores.json: {len(out)} shoes x {len(ENGINE_DIMS)} dims (LLM 逐维 {len(llm)} 双, 规则回退 {len(out) - len(llm)} 双)")


if __name__ == "__main__":
    main()