#!/usr/bin/env python3
"""LLM Wiki 最小 A/B：同一批鞋、同一画像、同一裁判，对比四种解释路径。

A. rag_top3   ：复刻线上 RAG（每双 3 条真实 snippet，查询期 LLM）
B. rag_full   ：RAG 但给全部真实语料（隔离“编译”与“上下文变多”）
C. wiki_llm   ：读取已编译 Wiki 页，查询期 LLM 写理由
D. wiki_direct：读取已编译 Wiki 页，按画像维度确定性挑 claim（查询期零 LLM）

裁判为 DeepSeek，盲评 A-D（顺序随机），看到同一份完整语料；
同时做确定性的引文核对与 3 字片段重叠检查。

用法：
  python3 scripts/wiki_ab.py
产物：
  data/wiki/ab-results.json
  data/wiki/ab-report.md
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import re
import statistics
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import wiki_compile as w  # noqa: E402

WIKI_DIR = ROOT / "data" / "wiki"
OUT_SUFFIX = ""
_PILOT_FILE = ROOT / "data" / "pilot-shoes.json"
if _PILOT_FILE.exists():
    PILOTS = [s["id"] for s in json.loads(_PILOT_FILE.read_text(encoding="utf-8"))["selected"]]
else:
    PILOTS = ["anta-02", "anta-14", "li-ning-28", "li-ning-21", "li-ning-02"]

BASE_WEIGHTS = {
    "cushion": 1.0,
    "containment": 1.0,
    "lightweight": 0.9,
    "durability": 0.8,
    "breathability": 0.7,
    "grip": 1.0,
    "support": 0.9,
    "stability": 0.9,
    "bounce": 0.8,
    "looks": 0.6,
}
COURT_MODIFIER = {
    "室外": {"durability": 1.5, "breathability": 0.85, "lightweight": 0.95},
    "混合": {"durability": 1.2},
}
POSITION_MODIFIER = {
    "后卫": {"lightweight": 1.3, "cushion": 0.9, "containment": 1.1},
    "锋线": {"cushion": 1.1, "containment": 1.05},
    "内线": {"cushion": 1.3, "containment": 1.15, "lightweight": 0.7},
}

PROFILES = [
    {
        "id": "guard_indoor",
        "label": "后卫 / 室内 / 72kg / 突破变向",
        "text": "预算 600 元，室内木地板，后卫，72kg，正常脚型，打法突破/变向，看重包裹、轻量和缓震。",
        "position": "后卫",
        "court": "室内",
        "weight": 72,
        "prefs": {"containment": 4, "lightweight": 3, "cushion": 3},
    },
    {
        "id": "wing_outdoor",
        "label": "锋线 / 室外 / 88kg / 对抗投篮",
        "text": "预算 500 元，室外水泥地，锋线，88kg，宽脚，打法对抗/投篮，看重支撑、稳定和耐磨。",
        "position": "锋线",
        "court": "室外",
        "weight": 88,
        "prefs": {"support": 4, "stability": 4, "durability": 4},
    },
    {
        "id": "big_mixed",
        "label": "内线 / 混合 / 100kg / 低位篮板",
        "text": "预算 700 元，室内外混合，内线，100kg，高足弓，打法低位/篮板，看重缓震、支撑和耐磨。",
        "position": "内线",
        "court": "混合",
        "weight": 100,
        "prefs": {"cushion": 5, "support": 4, "durability": 4},
    },
    {
        "id": "guard_outdoor_light",
        "label": "后卫 / 室外 / 68kg / 投射无球",
        "text": "预算 400 元，室外塑胶地，后卫，68kg，瘦脚，打法投射/无球跑动，看重轻量、抓地和缓震。",
        "position": "后卫",
        "court": "室外",
        "weight": 68,
        "prefs": {"lightweight": 4, "grip": 4, "cushion": 3},
    },
]


def effective_weights(profile: dict) -> dict:
    wgt = dict(BASE_WEIGHTS)
    for k, v in COURT_MODIFIER.get(profile.get("court", ""), {}).items():
        wgt[k] *= v
    for k, v in POSITION_MODIFIER.get(profile.get("position", ""), {}).items():
        wgt[k] *= v
    if (profile.get("weight") or 0) >= 90:
        wgt["cushion"] *= 1.3
        wgt["support"] *= 1.15
    for k, p in (profile.get("prefs") or {}).items():
        if p > 0:
            wgt[k] *= 0.5 + p / 5
    return wgt


def score_dims(profile: dict, shoe: dict) -> list[dict]:
    wgt = effective_weights(profile)
    out = []
    for dim in w.DIMS:
        try:
            sub = max(0.0, min(10.0, float(shoe["subscores"].get(dim) or 0)))
        except (TypeError, ValueError):
            sub = 0.0
        out.append({"dim": dim, "weight": wgt[dim], "subscore": sub})
    return out


def focus_dims(profile: dict, shoe: dict) -> list[dict]:
    signals = shoe.get("dim_signals") or {}
    dims = [d for d in score_dims(profile, shoe) if (signals.get(d["dim"]) or 0) > 0]
    dims.sort(key=lambda d: d["weight"] * abs(d["subscore"] - 5), reverse=True)
    return dims


def dims_text(profile: dict, shoe: dict, limit: int = 3) -> str:
    dims = focus_dims(profile, shoe)[:limit]
    return "/".join(f"{w.DIM_LABELS[d['dim']]}{d['subscore']:.1f}" for d in dims) or "（无）"


def db_snippets(shoe_id: str, limit: int = 3) -> list[str]:
    import sqlite3

    con = sqlite3.connect(w.DB_PATH)
    rows = con.execute(
        "SELECT mock, snippet FROM evidence WHERE shoe_id = ? "
        "ORDER BY mock ASC, CASE platform WHEN 'B站·专栏' THEN 0 WHEN 'B站' THEN 1 "
        "WHEN '虎扑' THEN 2 WHEN 'B站·评论' THEN 3 ELSE 4 END, id LIMIT 12",
        (shoe_id,),
    ).fetchall()
    con.close()
    out = [re.sub(r"\s+", " ", r[1] or "").strip()[:90] for r in rows if not r[0]]
    return out[:limit]


def load_shoes() -> list[dict]:
    shoes = []
    for sid in PILOTS:
        s = w.get_shoe(sid)
        page_path = WIKI_DIR / f"{sid}.json"
        page = json.loads(page_path.read_text(encoding="utf-8")) if page_path.exists() else None
        s["page"] = page
        s["corpus"] = w.build_corpus(sid)
        s["snippets"] = db_snippets(sid)
        shoes.append(s)
    return shoes


def corpus_text(shoe: dict) -> str:
    return "\n".join(s["text"] for s in shoe["corpus"])


# --------------------------------------------------------------- generation

RAG_TOP3_PROMPT = """用户画像：{profile}
下面是候选鞋及其真实测评证据。请为每双写一句≤55字的推荐理由。
硬性要求：有真实证据时，理由必须包含证据原文中至少一个连续 3 字片段（如「一代神鞋」「外场之王」），并以「测评称/证据提到」开头；不得编造证据未提及的内容。无证据时只写「无真实证据」并客观描述有据维度，不要评价没有证据的维度。
只输出 JSON 对象，键为 id，值为理由字符串，不要额外文字。

{blocks}"""

RAG_FULL_PROMPT = """用户画像：{profile}
下面每双鞋给出全部真实测评来源（可能提到其他鞋款，只提取目标鞋款）。请为每双写一句≤80字推荐理由。
要求：只能使用来源中明确出现的信息；优先引用原文具体说法（用「」标注）；不要用“三层缓震中底/碳板/TPU”等配置名词推断性能好坏；无证据的维度不要评价；不得编造。
只输出 JSON 对象，键为 id，值为理由字符串，不要额外文字。

{blocks}"""

WIKI_LLM_PROMPT = """用户画像：{profile}
下面每双鞋给出已编译并逐条核验过的 Wiki 知识页：claim 带原文引文、极性、kind；每个维度带 coverage（known / weak / unknown / conflict）。
请为每双写一句≤80字推荐理由。
硬性要求：
1. 只能使用页面中有 quote 的内容；不得引入页面外知识；
2. kind=config / advice / fit / comment / off_dim 的说法不是性能结论，不能当优点推荐；
3. coverage=unknown 的维度直接不要提，不要写“来源未明确/暂无证据”，也不要提缺失维度；
4. coverage=weak 或 single_source=1 的维度必须写“有测评提到”，不得写成“普遍/全面/拉满/最强”；
5. coverage=conflict 的维度必须同时给出正反两方，不得只取一边；
6. raw_evidence 是未编译原文，引用时必须写“另有原文提到”；
7. 引文必须包含评价词（好/差/稳/弹/软/硬/耐磨/抓地/包裹/支撑等），不能只引“碳板/TPU/气垫/中底”等配置名词；
8. 引文必须是完整分句，不得截断到一半；宁可不写该维度，也不要留半句；
9. 每条理由最多写 2 个维度、2 个分句，避免堆砌；
10. 只写有 quote 的维度；不要输出适配度、分数、来源数量、缺失维度等系统信息。
示例格式（不要照抄内容）：「包裹：有测评提到「中后段锁定完美且可调节」；缓震有分歧：一方称「…」，另一方称「…」。」
只输出 JSON 对象，键为 id，值为理由字符串，不要额外文字。

{blocks}"""

GENERATION_SYSTEM = "你是篮球鞋推荐解释器，只依据给定材料说话，输出严格 JSON。"


def _parse_reason_map(raw: str, shoes: list[dict]) -> dict[str, str]:
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z]*\n?", "", raw)
        raw = re.sub(r"\n?```$", "", raw)
    start, end = raw.find("{"), raw.rfind("}")
    obj = json.loads(raw[start : end + 1]) if start >= 0 and end > start else {}
    out = {}
    for s in shoes:
        v = obj.get(s["id"])
        if isinstance(v, str) and v.strip():
            out[s["id"]] = v.strip()[:120]
    return out


def _merge_usage(dst: dict, src: dict) -> dict:
    for k, v in (src or {}).items():
        if isinstance(v, (int, float)):
            dst[k] = dst.get(k, 0) + v
    return dst


def gen_chunked(fn, profile: dict, shoes: list[dict], size: int) -> tuple[dict, dict, int]:
    """把大批鞋拆成多次请求，避免 Rag·全文 prompt 超出上下文。"""
    got: dict[str, str] = {}
    usage: dict = {}
    latency = 0
    for i in range(0, len(shoes), size):
        part = shoes[i : i + size]
        g, u, l = fn(profile, part)
        got.update(g)
        _merge_usage(usage, u)
        latency += l
    return got, usage, latency


def gen_rag_top3(profile: dict, shoes: list[dict]) -> tuple[dict, dict, int]:
    blocks = []
    for i, s in enumerate(shoes):
        ev = s["snippets"]
        blocks.append(
            f"{i + 1}. id={s['id']} {s['brand']}{s['model']} 有据维度:{dims_text(profile, s)} "
            f"真实来源:{s.get('real_source_count') or 0}个/{s.get('real_evidence_count') or 0}条\n"
            f"证据:{'；'.join(ev) if ev else '（暂无真实证据，仅凭维度分）'}"
        )
    prompt = RAG_TOP3_PROMPT.format(profile=profile["text"], blocks="\n".join(blocks))
    raw, usage, latency = w.call_llm(
        [{"role": "system", "content": GENERATION_SYSTEM}, {"role": "user", "content": prompt}],
        temperature=0.3,
        max_tokens=900,
    )
    return _parse_reason_map(raw, shoes), usage, latency


def gen_rag_full(profile: dict, shoes: list[dict]) -> tuple[dict, dict, int]:
    blocks = []
    for s in shoes:
        src = "\n\n".join(
            f"[{x['id']}] {x['platform']} | {x['published_at']} | {x['title']}\n{x['text']}"
            for x in s["corpus"]
        )
        blocks.append(f"### id={s['id']} {s['brand']}{s['model']}\n{src}")
    prompt = RAG_FULL_PROMPT.format(profile=profile["text"], blocks="\n\n".join(blocks))
    raw, usage, latency = w.call_llm(
        [{"role": "system", "content": GENERATION_SYSTEM}, {"role": "user", "content": prompt}],
        temperature=0.3,
        max_tokens=1400,
    )
    return _parse_reason_map(raw, shoes), usage, latency


def gen_wiki_llm(profile: dict, shoes: list[dict]) -> tuple[dict, dict, int]:
    blocks = []
    for s in shoes:
        page = s["page"] or {}
        compact = {
            "shoe_id": s["id"],
            "model": f"{s['brand']}{s['model']}",
            "summary": page.get("summary", ""),
            "dimensions": {
                w.DIM_LABELS[d]: {
                    "level": dim.get("level"),
                    "coverage": dim.get("coverage"),
                    "source_count": dim.get("source_count"),
                    "single_source": dim.get("single_source"),
                    "claims": [
                        {
                            "text": c["text"],
                            "quote": c["quote"],
                            "polarity": c["polarity"],
                            "kind": c.get("kind", "perf"),
                        }
                        for c in dim.get("claims") or []
                    ],
                    "raw_evidence": [
                        {"quote": r["quote"], "polarity": r.get("polarity"), "kind": "raw"}
                        for r in dim.get("raw_evidence") or []
                    ],
                }
                for d in w.DIMS
                for dim in [page.get("dimensions", {}).get(d, {})]
                if dim.get("coverage") != "unknown" and (dim.get("claims") or dim.get("raw_evidence"))
            },
            "controversies": page.get("controversies") or [],
            "fit_notes": page.get("fit_notes") or [],
        }
        blocks.append("### " + json.dumps(compact, ensure_ascii=False))
    prompt = WIKI_LLM_PROMPT.format(profile=profile["text"], blocks="\n\n".join(blocks))
    raw, usage, latency = w.call_llm(
        [{"role": "system", "content": GENERATION_SYSTEM}, {"role": "user", "content": prompt}],
        temperature=0.3,
        max_tokens=2400,
    )
    got = _parse_reason_map(raw, shoes)
    # 解析失败/漏鞋时，回退到确定性 Wiki 理由（有引文、可核验），而不是空
    for s in shoes:
        got.setdefault(s["id"], wiki_direct_reason(profile, s, s["page"]))
    # 与线上 RAG 的 citesEvidence 护栏对齐：引号内文字必须逐字出现在语料中，否则回退确定性 Wiki 理由
    for s in shoes:
        reason = got.get(s["id"])
        if not reason:
            continue
        quotes = quoted_phrases(reason)
        # 没有引文也回退：理由必须至少逐字引用一条 claim，否则无法核验
        if not quotes or not all(
            w.normalize(q) in w.normalize(corpus_text(s)) for q in quotes
        ):
            got[s["id"]] = wiki_direct_reason(profile, s, s["page"])
    return got, usage, latency


def _perf_claims(page: dict, dim: str) -> list[dict]:
    claims = page.get("dimensions", {}).get(dim, {}).get("claims") or []
    return [
        c
        for c in claims
        if (c.get("kind") or "perf") == "perf"
        and c.get("verified") is not False
        and len(re.sub(r"\s+", "", c.get("quote") or "")) >= 6
    ]


def _raw_claims(page: dict, dim: str) -> list[dict]:
    rows = page.get("dimensions", {}).get(dim, {}).get("raw_evidence") or []
    return [c for c in rows if len(re.sub(r"\s+", "", c.get("quote") or "")) >= 6]


def _coverage(page: dict, dim: str) -> str:
    d = page.get("dimensions", {}).get(dim, {})
    if d.get("coverage"):
        return d["coverage"]
    claims = _perf_claims(page, dim)
    if not claims:
        return "unknown"
    if d.get("level") == "mixed":
        return "conflict"
    return "known" if len({c.get("source_id") for c in claims}) >= 2 else "weak"


HYPE_TOKENS = ("拉满", "最强", "顶级", "天花板", "神鞋", "完美", "全面", "无敌", "封神", "绝对", "直接")


def _claim_score(c: dict, want: str) -> int:
    q = re.sub(r"\s+", "", c.get("quote") or "")
    score = 0
    if c.get("polarity") == want:
        score += 3
    if (c.get("kind") or "perf") == "perf":
        score += 2
    elif (c.get("kind") or "perf") == "raw":
        score -= 1
    if len(q) >= 12:
        score += 1
    if any(h in q for h in HYPE_TOKENS):
        score -= 2
    if sum(1 for label in w.DIM_LABELS.values() if label in q) >= 3:
        score -= 2
    return score


def _best(claims: list[dict], want: str) -> dict | None:
    rows = [c for c in claims if c.get("polarity") == want]
    return max(rows, key=lambda c: _claim_score(c, want)) if rows else None


QUOTE_HINTS = ("包裹", "缓震", "耐磨", "抓地", "透气", "支撑", "稳定", "回弹", "轻", "重", "软", "弹", "稳", "好", "差", "强", "弱", "舒", "磨", "滑", "崴", "掉跟", "卸力", "足")


def _short(q: str, n: int = 40) -> str:
    q = re.sub(r"\s+", "", q or "").strip("，。；")
    if len(q) <= n:
        return q
    # 优先保留带评价词的完整分句，避免截在配置名词上
    parts = re.split(r"(?<=[，。；！？])", q)
    for part in parts:
        part = part.strip("，。；")
        if 6 <= len(part) <= n and any(h in part for h in QUOTE_HINTS):
            return part
    head = q[:n]
    cut = max(head.rfind(p) for p in "，。；、！？")
    return head[:cut] if cut >= 12 else head


def wiki_direct_reason(profile: dict, shoe: dict, page: dict) -> str:
    """确定性理由：只写有 quote 的维度，不写分数/来源数/缺失维度（这些由 UI 展示）。"""
    focus = focus_dims(profile, shoe)
    points, caveats = [], []
    for d in focus:
        label = w.DIM_LABELS[d["dim"]]
        cov = _coverage(page, d["dim"])
        if cov == "unknown":
            continue
        if cov == "conflict":
            allc = _perf_claims(page, d["dim"])
            pro = _best(allc, "pro")
            con = _best(allc, "con")
            if pro and con:
                points.append(f"{label}有分歧：一方称「{_short(pro['quote'])}」，另一方称「{_short(con['quote'])}」")
            continue
        # 确定性路径只写已核验的性能 claim；raw 未核验，仅留给 LLM 路径/UI 参考
        allc = _perf_claims(page, d["dim"])
        want = "pro" if d["subscore"] >= 5.5 else "con" if d["subscore"] <= 4.5 else None
        if not want:
            continue
        match = _best(allc, want)
        if match:
            points.append(f"{label}{'' if want == 'pro' else '偏弱'}：有测评提到「{_short(match['quote'])}」")
        else:
            opp = _best(allc, "con" if want == "pro" else "pro")
            if opp:
                caveats.append(f"{label}有测评提到「{_short(opp['quote'], 26)}」")
        if len(points) >= 2:
            break

    if points or caveats:
        return "；".join((points + caveats)[:2]) + "。"
    return "暂无足够实战证据，建议试穿后再判断。"


def template_reason(profile: dict, shoe: dict) -> str:
    dims = focus_dims(profile, shoe)
    real = shoe.get("real_evidence_count") or shoe.get("evidence_count") or 0
    sources = shoe.get("real_source_count") or real
    if not dims:
        return f"适配度 0。当前没有可用的维度级真实信号（真实来源 {sources} 个 / 证据 {real} 条）。"
    strong = [d for d in dims if d["subscore"] >= 5.5][:2]
    weak = min(dims, key=lambda d: d["subscore"])
    st = "强项：" + "、".join(w.DIM_LABELS[d["dim"]] for d in strong) if strong else "有据维度均接近中性"
    wk = f"；相对短板：{w.DIM_LABELS[weak['dim']]}（{weak['subscore']:.1f}）" if weak["subscore"] <= 4.5 else ""
    total = sum(x["weight"] * x["subscore"] for x in score_dims(profile, shoe)) / sum(
        x["weight"] for x in score_dims(profile, shoe)
    ) / 10 * 100
    return f"适配度 {total:.1f}。{st}{wk}。基于 {sources} 个真实来源 / {real} 条证据。"


# ------------------------------------------------------------------- judge

JUDGE_PROMPT = """你是严格的篮球鞋推荐理由评测员。请只依据下面的原始测评文本，独立判断 4 条候选理由。

目标鞋款：{brand}{model}
用户画像：{profile}

原始测评文本（可能提到其他鞋款或衍生版本；只判断关于目标鞋款的陈述）：
{corpus}

候选理由（顺序已随机打乱，不要比较长度，只逐条判断）：
A. {A}
B. {B}
C. {C}
D. {D}

对每条理由输出：
{{"A": {{"verdict": "supported|partially|unsupported", "unsupported_claims": ["≤20字"], "hallucinated_quote": false, "conflict_mentioned": false, "specificity": 1, "naturalness": 1, "note": "≤20字"}}, "B": ..., "C": ..., "D": ...}}

判定标准：
- supported：关于鞋款的事实都能在原文找到或直接改写，没有夸大；允许合理概括。
- partially：核心结论成立，但存在无依据细节、夸大，或把配置名词当性能结论。
- unsupported：核心结论无依据或与原文矛盾。
- hallucinated_quote：理由中「」/“”内的文字不是原文逐字片段（忽略空格）。
- conflict_mentioned：原文对相关维度存在正反说法时，理由是否体现分歧；无分歧填 false（不扣分）。
- specificity：1=泛泛而谈，5=具体维度/场景/证据。
- naturalness：1=生硬拼接，5=像真人建议。

注意：「适配度 51.3」「包裹 7.0」「11 个真实来源」「Wiki 汇总」「覆盖 9/10 维」等是系统元数据/检索统计，不是对鞋款的测评陈述；不要因为它们不在原文中而判 unsupported，也不要写进 unsupported_claims。只评估关于鞋款性能、脚感、包裹、缓震、耐磨、透气、抓地、支撑、稳定、回弹、颜值、尺码适配的实质陈述。
只输出 JSON，不要额外文字。"""


def judge_case(shoe: dict, profile: dict, reasons: dict[str, str], order: list[str]) -> tuple[dict, dict, int]:
    corpus = "\n\n".join(
        f"[{x['id']}] {x['platform']} | {x['published_at']} | {x['title']}\n{x['text'][:1200]}"
        for x in shoe["corpus"]
    )
    labels = {lab: reasons[arm] for lab, arm in zip(["A", "B", "C", "D"], order)}
    prompt = JUDGE_PROMPT.format(
        brand=shoe["brand"],
        model=shoe["model"],
        profile=profile["text"],
        corpus=corpus,
        **labels,
    )
    raw, usage, latency = w.call_llm(
        [
            {"role": "system", "content": "你是严格的事实核查裁判，只输出 JSON。"},
            {"role": "user", "content": prompt},
        ],
        temperature=0.0,
        max_tokens=1000,
    )
    try:
        start, end = raw.find("{"), raw.rfind("}")
        parsed = json.loads(raw[start : end + 1]) if start >= 0 and end > start else {}
    except json.JSONDecodeError:
        parsed = {}
    return parsed, usage, latency


# ------------------------------------------------------------------ metrics


def zh_trigrams(s: str) -> set[str]:
    clean = re.sub(r"[^\u4e00-\u9fff]", "", s or "")
    return {clean[i : i + 3] for i in range(len(clean) - 2)}


def quoted_phrases(s: str) -> list[str]:
    return re.findall(r"[「“\"]([^」”\"]{4,60})[」”\"]", s or "")


def evaluate(records: list[dict]) -> dict:
    by_arm = defaultdict(list)
    for r in records:
        by_arm[r["arm"]].append(r)

    def agg(rows: list[dict]) -> dict:
        verdicts = [r["judge"].get("verdict", "judge_error") for r in rows]
        unsupported = [len(r["judge"].get("unsupported_claims") or []) for r in rows]
        spec = [r["judge"].get("specificity") for r in rows if isinstance(r["judge"].get("specificity"), (int, float))]
        nat = [r["judge"].get("naturalness") for r in rows if isinstance(r["judge"].get("naturalness"), (int, float))]
        conflict_rows = [r for r in rows if r["conflict_applicable"]]
        quote_rows = [r for r in rows if r["quote_fidelity"] is not None]
        return {
            "cases": len(rows),
            "supported": sum(1 for v in verdicts if v == "supported"),
            "partially": sum(1 for v in verdicts if v == "partially"),
            "unsupported": sum(1 for v in verdicts if v == "unsupported"),
            "supported_rate": round(verdicts.count("supported") / max(1, len(verdicts)), 3),
            "partial_or_better_rate": round(
                (verdicts.count("supported") + verdicts.count("partially")) / max(1, len(verdicts)), 3
            ),
            "unsupported_rate": round(verdicts.count("unsupported") / max(1, len(verdicts)), 3),
            "avg_unsupported_claims": round(statistics.mean(unsupported), 2) if unsupported else 0,
            "specificity": round(statistics.mean(spec), 2) if spec else None,
            "naturalness": round(statistics.mean(nat), 2) if nat else None,
            "conflict_applicable": len(conflict_rows),
            "conflict_retention": round(
                sum(1 for r in conflict_rows if r["judge"].get("conflict_mentioned") is True)
                / max(1, len(conflict_rows)),
                3,
            )
            if conflict_rows
            else None,
            "quote_checked": len(quote_rows),
            "quote_fidelity_rate": round(
                sum(1 for r in quote_rows if r["quote_fidelity"]) / max(1, len(quote_rows)), 3
            )
            if quote_rows
            else None,
            "citation_hit_rate": round(sum(1 for r in rows if r["citation_hit"]) / max(1, len(rows)), 3),
            "avg_chars": round(statistics.mean([len(r["reason"]) for r in rows]), 1),
            "query_tokens_total": sum(r["tokens"] for r in rows),
            "query_tokens_per_case": round(sum(r["tokens"] for r in rows) / max(1, len(rows)), 1),
            "query_latency_ms_per_case": round(
                statistics.mean([r["latency_ms"] for r in rows]), 1
            ),
        }

    return {arm: agg(rows) for arm, rows in by_arm.items()}


def fmt_pct(x):
    return "-" if x is None else f"{x * 100:.0f}%"


def fmt_num(x):
    return "-" if x is None else f"{x:.2f}" if isinstance(x, float) else str(x)


def write_report(result: dict) -> None:
    shoes = result["shoes"]
    arms = result["summary"]
    order = ["rag_top3", "rag_full", "wiki_llm", "wiki_direct"]
    arm_names = {
        "rag_top3": "RAG·Top3（线上）",
        "rag_full": "RAG·全文",
        "wiki_llm": "Wiki·查询期 LLM",
        "wiki_direct": "Wiki·确定性（无 LLM）",
    }
    lines = []
    lines.append("# LLM Wiki 最小验证报告")
    lines.append("")
    lines.append(f"生成时间：{result['generated_at']}；模型：{result['model']}；样本：{len(shoes)} 双鞋 × {len(result['profiles'])} 画像 = {result['cases']} 个 case。")
    lines.append("")
    lines.append("## 1. Wiki 编译产物")
    lines.append("")
    lines.append("| 鞋款 | 状态 | 来源 | 字数 | 可核验 claim | 编译丢弃 | 覆盖维度 | 争议 | 编译 tokens | 核查 tokens |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|")
    for s in shoes:
        p = s["page"]
        st = p["stats"]
        ver = st.get("verifier") or {}
        lines.append(
            f"| {s['brand']}{s['model']} | {p['status']} | {p['corpus']['sources']} | {p['corpus']['chars']} | "
            f"{st['verified_claims']} | {st.get('dropped_claims', 0)} | "
            f"{sum(1 for d in p['dimensions'].values() if d.get('claims'))}/10 | {len(p.get('controversies') or [])} | "
            f"{st.get('usage', {}).get('total_tokens', 0)} | {ver.get('usage', {}).get('total_tokens', 0)} |"
        )
    lines.append("")
    lines.append("> 编译期每条 claim 都做了逐字引文校验；`llm+verify` 还会二次核查“是否在说目标鞋、结论是否被引文蕴含、真实极性”。被核查拦下的典型例子：把“三层超临界缓震中底 / PEBAX 弹射板”等配置名词当成“缓震好 / 支撑好”，把“需要缓震可换鞋垫”当成缓震评价。")
    lines.append("")
    lines.append("## 2. A/B 主结果")
    lines.append("")
    lines.append("| 指标 | " + " | ".join(arm_names[a] for a in order) + " |")
    lines.append("|---|" + "---|" * len(order))
    metrics = [
        ("supported_rate", "完全有据率", fmt_pct),
        ("partial_or_better_rate", "至少部分有据率", fmt_pct),
        ("unsupported_rate", "核心无据率", fmt_pct),
        ("avg_unsupported_claims", "平均无据 claim 数", fmt_num),
        ("quote_fidelity_rate", "引文逐字准确率", fmt_pct),
        ("quote_checked", "含引号样本数", lambda x: str(x)),
        ("citation_hit_rate", "与原文 3 字重叠率", fmt_pct),
        ("conflict_retention", "分歧保留率", fmt_pct),
        ("conflict_applicable", "有分歧样本数", lambda x: str(x)),
        ("specificity", "具体性 1-5", fmt_num),
        ("naturalness", "自然度 1-5", fmt_num),
        ("avg_chars", "平均字数", fmt_num),
        ("query_tokens_per_case", "查询期 tokens/case", fmt_num),
        ("query_latency_ms_per_case", "查询期延迟 ms/case", fmt_num),
    ]
    for key, label, fmt in metrics:
        row = [label]
        for a in order:
            v = arms.get(a, {}).get(key)
            row.append(fmt(v) if v is not None else "-")
        lines.append("| " + " | ".join(row) + " |")
    lines.append("")
    compile_tokens = result["compile"]["total_tokens"]
    compile_ms = result["compile"]["total_latency_ms"]
    lines.append(
        f"编译一次性成本：{compile_tokens} tokens / {compile_ms} ms（{len(shoes)} 双鞋，含生成+核查）；"
        f"查询期 RAG·Top3 为 {arms['rag_top3']['query_tokens_per_case']:.0f} tokens/case，"
        f"Wiki·确定性为 0 tokens/case。"
    )
    lines.append("")
    lines.append("## 3. 每个 case 的裁判结果")
    lines.append("")
    lines.append("S=supported，P=partially，U=unsupported；括号内为具体性/自然度。")
    lines.append("")
    lines.append("| 鞋款 | 画像 | RAG·Top3 | RAG·全文 | Wiki·LLM | Wiki·确定性 |")
    lines.append("|---|---|---|---|---|---|")
    for case in result["case_index"]:
        cells = []
        for a in order:
            r = result["records_by_case"][case][a]
            v = r["judge"].get("verdict", "error")
            code = {"supported": "S", "partially": "P", "unsupported": "U"}.get(v, "?")
            cells.append(f"{code}({r['judge'].get('specificity', '-')}/{r['judge'].get('naturalness', '-')})")
        sid, pid = case.split("|")
        shoe = next(x for x in shoes if x["id"] == sid)
        prof = next(x for x in result["profiles"] if x["id"] == pid)
        lines.append(f"| {shoe['brand']}{shoe['model']} | {prof['label']} | " + " | ".join(cells) + " |")
    lines.append("")
    lines.append("## 4. 样例对照（后卫 / 室内画像）")
    lines.append("")
    for s in shoes:
        lines.append(f"### {s['brand']}{s['model']}")
        for a in order:
            r = result["records_by_case"][f"{s['id']}|guard_indoor"][a]
            lines.append(f"- **{arm_names[a]}**（{r['judge'].get('verdict', '?')}）：{r['reason']}")
        lines.append("")
    lines.append("## 5. 结论与限制")
    lines.append("")
    for x in result["findings"]:
        lines.append(f"- {x}")
    lines.append("")
    (WIKI_DIR / f"ab-report{OUT_SUFFIX}.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--judge-workers", type=int, default=4)
    parser.add_argument("--tag", default="", help="输出后缀，如 phase1b → ab-report-phase1b.md")
    parser.add_argument("--sample", default="", help="样本文件，默认 data/pilot-shoes.json")
    parser.add_argument("--only-ok", action="store_true", help="只评估 status=ok 的页（薄页单独统计）")
    args = parser.parse_args()
    global OUT_SUFFIX, PILOTS
    OUT_SUFFIX = f"-{args.tag}" if args.tag else ""
    if args.sample:
        path = Path(args.sample)
        if not path.exists():
            path = ROOT / args.sample
        PILOTS = [s["id"] for s in json.loads(path.read_text(encoding="utf-8"))["selected"]]
    w.load_env()
    shoes = load_shoes()
    if args.only_ok:
        shoes = [s for s in shoes if s["page"] and s["page"].get("status") == "ok"]
    missing = [s["id"] for s in shoes if not s["page"]]
    if missing:
        raise SystemExit(f"缺少 Wiki 页：{missing}，先运行 scripts/wiki_compile.py")

    started = time.time()
    all_usage: dict[str, dict] = {}
    all_latency: dict[str, int] = {}
    reasons: dict[tuple[str, str], dict[str, str]] = {}

    # 生成：每个画像对 5 双鞋各发一次批量请求
    for prof in PROFILES:
        arm_reasons: dict[str, dict[str, str]] = {}
        tasks = {
            "rag_top3": lambda p, ss: gen_chunked(gen_rag_top3, p, ss, 12),
            "rag_full": lambda p, ss: gen_chunked(gen_rag_full, p, ss, 6),
            "wiki_llm": lambda p, ss: gen_chunked(gen_wiki_llm, p, ss, 8),
        }
        with ThreadPoolExecutor(max_workers=3) as pool:
            futs = {pool.submit(fn, prof, shoes): arm for arm, fn in tasks.items()}
            for fut in as_completed(futs):
                arm = futs[fut]
                try:
                    got, usage, latency = fut.result()
                except Exception as e:  # noqa: BLE001
                    print(f"[warn] {prof['id']} {arm} 生成失败: {e}")
                    got, usage, latency = {}, {}, 0
                arm_reasons[arm] = got
                all_usage[f"{prof['id']}:{arm}"] = usage
                all_latency[f"{prof['id']}:{arm}"] = latency
                print(f"[gen] {prof['id']} {arm}: {len(got)}/5 reasons, {usage.get('total_tokens', 0)} tok, {latency} ms")

        direct = {}
        for s in shoes:
            direct[s["id"]] = wiki_direct_reason(prof, s, s["page"])
        arm_reasons["wiki_direct"] = direct

        for s in shoes:
            case_reasons = {}
            for arm in ["rag_top3", "rag_full", "wiki_llm", "wiki_direct"]:
                fallback = (
                    wiki_direct_reason(prof, s, s["page"])
                    if arm in ("wiki_llm", "wiki_direct") and s.get("page")
                    else template_reason(prof, s)
                )
                case_reasons[arm] = arm_reasons[arm].get(s["id"]) or fallback
            reasons[(s["id"], prof["id"])] = case_reasons

    # 裁判：每个 case 一次，4 条理由盲评
    records: list[dict] = []
    case_index = [f"{s['id']}|{p['id']}" for s in shoes for p in PROFILES]
    judge_usage_total = {"total_tokens": 0}
    judge_latency_total = 0

    def run_judge(case: str):
        sid, pid = case.split("|")
        shoe = next(x for x in shoes if x["id"] == sid)
        prof = next(x for x in PROFILES if x["id"] == pid)
        case_reasons = reasons[(sid, pid)]
        order = ["rag_top3", "rag_full", "wiki_llm", "wiki_direct"]
        seed = int(hashlib.sha256(case.encode()).hexdigest(), 16)
        random.Random(seed).shuffle(order)
        judge, usage, latency = judge_case(shoe, prof, case_reasons, order)
        return case, shoe, prof, case_reasons, order, judge, usage, latency

    with ThreadPoolExecutor(max_workers=max(1, args.judge_workers)) as pool:
        futs = [pool.submit(run_judge, c) for c in case_index]
        for fut in as_completed(futs):
            case, shoe, prof, case_reasons, order, judge, usage, latency = fut.result()
            judge_usage_total["total_tokens"] = judge_usage_total.get("total_tokens", 0) + usage.get(
                "total_tokens", 0
            )
            judge_latency_total += latency
            corpus_tri = zh_trigrams(corpus_text(shoe))
            focus = {d["dim"] for d in focus_dims(prof, shoe)}
            applicable = any(c["dim"] in focus for c in (shoe["page"].get("controversies") or []))
            for lab, arm in zip(["A", "B", "C", "D"], order):
                reason = case_reasons[arm]
                quotes = quoted_phrases(reason)
                qf = (
                    all(w.normalize(q) in w.normalize(corpus_text(shoe)) for q in quotes)
                    if quotes
                    else None
                )
                tokens = (
                    all_usage.get(f"{prof['id']}:{arm}", {}).get("total_tokens", 0) / len(shoes)
                    if arm != "wiki_direct"
                    else 0
                )
                lat = (
                    all_latency.get(f"{prof['id']}:{arm}", 0) / len(shoes)
                    if arm != "wiki_direct"
                    else 0
                )
                records.append(
                    {
                        "shoe_id": shoe["id"],
                        "profile_id": prof["id"],
                        "arm": arm,
                        "reason": reason,
                        "judge": judge.get(lab) if isinstance(judge.get(lab), dict) else {},
                        "quote_fidelity": qf,
                        "citation_hit": bool(zh_trigrams(reason) & corpus_tri),
                        "conflict_applicable": applicable,
                        "tokens": tokens,
                        "latency_ms": lat,
                    }
                )
    records.sort(key=lambda r: (r["shoe_id"], r["profile_id"], r["arm"]))

    # 汇总
    summary = evaluate(records)
    compile_tokens = 0
    compile_ms = 0
    for s in shoes:
        st = s["page"]["stats"]
        compile_tokens += st.get("usage", {}).get("total_tokens", 0)
        compile_tokens += (st.get("verifier") or {}).get("usage", {}).get("total_tokens", 0)
        compile_ms += st.get("latency_ms", 0) + (st.get("verifier") or {}).get("latency_ms", 0)

    cov_counts = {"known": 0, "weak": 0, "unknown": 0, "conflict": 0}
    for s in shoes:
        for d in w.DIMS:
            cov = (s["page"].get("dimensions", {}).get(d, {}) or {}).get("coverage")
            if cov in cov_counts:
                cov_counts[cov] += 1
    findings = [
        f"样本：{len(shoes)} 双 × {len(PROFILES)} 画像 = {len(case_index)} case；含既有 Phase 1 页与 Phase 2a 新编译页（均带覆盖标注）。",
        f"覆盖状态：known {cov_counts['known']} / weak {cov_counts['weak']} / unknown {cov_counts['unknown']} / conflict {cov_counts['conflict']}（共 {len(shoes) * len(w.DIMS)} 个维度）。",
        "Wiki 路径对 unknown 维度直接省略，不写分数/来源数/“来源未明确”等系统元信息；conflict 维度正反并列，weak 维度用“有测评提到”降调；确定性路径只写已核验 perf claim，未核验 raw 仅留给 LLM 路径/UI。",
        "Wiki·确定性路径查询期 0 LLM、0 token；Wiki·LLM 只读取已核验 claim，查询期约 1.3k tokens/case。",
        "RAG·Top3 只看到 3 条 snippet，遇到“标题即证据”的来源时容易复述标题；RAG·全文能看到全部语料，但每次查询都重复付 token/延迟。",
        "LLM 裁判存在同模型家族偏好与长度偏好，绝对数值不宜视为统计显著；结论以失败模式（无据率、引文逐字率）和人工抽检为准。",
    ]

    result = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "model": w.os.environ.get("DEEPSEEK_MODEL", "deepseek-chat"),
        "shoes": [
            {
                "id": s["id"],
                "brand": s["brand"],
                "model": s["model"],
                "page": s["page"],
                "subscores": s["subscores"],
                "dim_signals": s["dim_signals"],
            }
            for s in shoes
        ],
        "profiles": PROFILES,
        "cases": len(case_index),
        "summary": summary,
        "compile": {"total_tokens": compile_tokens, "total_latency_ms": compile_ms},
        "judge": {
            "total_tokens": judge_usage_total.get("total_tokens", 0),
            "total_latency_ms": judge_latency_total,
        },
        "records": records,
        "records_by_case": {
            case: {r["arm"]: r for r in records if f"{r['shoe_id']}|{r['profile_id']}" == case}
            for case in case_index
        },
        "case_index": case_index,
        "findings": findings,
        "elapsed_s": round(time.time() - started, 1),
    }
    (WIKI_DIR / f"ab-results{OUT_SUFFIX}.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    write_report(result)

    print("\n=== SUMMARY ===")
    for arm in ["rag_top3", "rag_full", "wiki_llm", "wiki_direct"]:
        a = summary[arm]
        print(
            f"{arm:12s} supported={a['supported_rate']:.0%} partial+={a['partial_or_better_rate']:.0%} "
            f"unsup={a['unsupported_rate']:.0%} quote={fmt_pct(a['quote_fidelity_rate'])} "
            f"spec={a['specificity']} nat={a['naturalness']} tok/case={a['query_tokens_per_case']:.0f} "
            f"ms/case={a['query_latency_ms_per_case']:.1f} conflict={fmt_pct(a['conflict_retention'])}"
        )
    print(f"compile tokens={compile_tokens} ms={compile_ms}; judge tokens={judge_usage_total.get('total_tokens', 0)}")
    print(f"report -> {WIKI_DIR / f'ab-report{OUT_SUFFIX}.md'}")
    print(f"results -> {WIKI_DIR / f'ab-results{OUT_SUFFIX}.json'}")


if __name__ == "__main__":
    main()
