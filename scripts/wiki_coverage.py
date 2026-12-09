#!/usr/bin/env python3
"""给已编译的 Wiki 页做“覆盖感知”标注（不调用 LLM）。

解决的问题：Phase 1a 的 74% 有据率里，剩余 26% 主要是“证据不够时过度外推”：
把单来源说法写成全称、把配置名词当性能结论、缺维度时靠画像补、冲突只留一边。

本脚本只做确定性整理：
- 把 claim 分为 perf / config / advice / fit；
- 每个维度标注 coverage = known / weak / unknown / conflict；
- 对 unknown / weak 维度，从原文里抽 1-2 句带明确褒贬的句子作为 raw 证据（逐字保存，未编译）；
- 对单来源维度，尝试找反向原文，补成 conflict，避免只留一边。

用法：
  python3 scripts/wiki_coverage.py --shoes <ids>   # 标注指定页面
  python3 scripts/wiki_coverage.py --all           # 标注 data/wiki 下全部页面
产物：原地更新 data/wiki/*.json；不改变 claim 的 quote，不新增已核验 claim。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

WIKI_DIR = ROOT / "data" / "wiki"
SCHEMA_VERSION = 2

# 来源可信度与排序侧共用同一套权重（compute_subscores），避免解释层与排序层口径分叉
from compute_subscores import SOURCE_WEIGHTS, T1_AUTHORS  # noqa: E402

# known 门槛：至少 2 个独立作者，且去重后的可信度之和 ≥1.4。
# 视频 0.75 + 视频 0.75 = 1.5 通过；视频 + 热评 1.2、两条热评 0.9 都只能算 weak。
KNOWN_MIN_AUTHORS = 2
KNOWN_MIN_TRUST = 1.4
COMMENT_TRUST = SOURCE_WEIGHTS.get("B站·评论", 0.45)
# 识货讨论区问答：与评论同级的弱证据，整页只算一个「讨论席」，永不单独把维度顶成 known
QA_TRUST = SOURCE_WEIGHTS.get("识货·讨论", 0.45)
# 薄页门槛：至少 3 条可用性能 claim、至少 2 个维度有据
MIN_PERF_CLAIMS = 3
MIN_COVERED_DIMS = 2

DIMS = [
    "cushion",
    "containment",
    "lightweight",
    "durability",
    "breathability",
    "grip",
    "support",
    "stability",
    "bounce",
    "looks",
]
DIM_LABELS = {
    "cushion": "缓震",
    "containment": "包裹",
    "lightweight": "轻量",
    "durability": "耐磨",
    "breathability": "透气",
    "grip": "抓地",
    "support": "支撑",
    "stability": "稳定",
    "bounce": "回弹",
    "looks": "颜值",
}

CONFIG_TOKENS = (
    "碳板",
    "TPU",
    "tpu",
    "抗扭片",
    "弹射片",
    "中底",
    "鞋面",
    "大底",
    "橡胶",
    "泡棉",
    "气垫",
    "科技",
    "材质",
    "结构",
    "设计",
    "配置",
    "鞋垫",
    "成型",
    "发泡",
    "䨻",
    "氮",
    "boost",
    "zoom",
    "Formula",
    "EVA",
    "PEBAX",
    "TPEE",
    "网布",
    "纹路",
    "沟壑",
    "切槽",
)

# 只有“明确评价”才算性能说法；避免把“中底”“气垫”这类配置词当结论
STRONG_EVAL = (
    "好",
    "差",
    "强",
    "弱",
    "软",
    "硬",
    "弹",
    "韧",
    "轻",
    "重",
    "稳",
    "滑",
    "耐磨",
    "抓地",
    "透气",
    "包裹",
    "支撑",
    "舒适",
    "震",
    "卸力",
    "顶",
    "卡",
    "掉跟",
    "崴",
    "闷",
    "捂",
    "贴合",
    "锁定",
    "澎湃",
    "优秀",
    "拉满",
    "不错",
    "实战",
    "外场",
    "耐用",
    "扛造",
)

ADVICE_TOKENS = (
    "可换",
    "自行更换",
    "建议买",
    "建议选",
    "建议试穿",
    "试穿",
    "大半码",
    "小半码",
    "换鞋垫",
    "选择鞋头",
    "选鞋头",
    "需要缓震的",
    "需要薄底的",
    "在意透气的",
    "在意强度的",
    "慎选",
    "谨慎选择",
    "再考虑",
    "考虑考虑",
    "如果你",
    "那可能",
    "大体重选手",
)

FIT_TOKENS = ("宽脚", "瘦脚", "脚型", "鞋楦", "脚背", "足弓", "内长", "鞋码", "偏窄", "偏宽", "适配")

DIM_KEYWORDS = {
    "cushion": ("缓震", "脚感", "踩", "落地", "震脚", "软弹", "中底"),
    "containment": ("包裹", "锁定", "贴合", "鞋楦", "宽脚", "瘦脚", "脚型"),
    "lightweight": ("重量", "轻", "克", "单只"),
    "durability": ("耐磨", "磨损", "外场", "水泥", "纹路"),
    "breathability": ("透气", "闷", "捂", "汗"),
    "grip": ("抓地", "防滑", "打滑", "急停", "纹路"),
    "support": ("支撑", "抗扭", "鞋面强度", "侧向", "强度"),
    "stability": ("稳定", "防侧翻", "重心", "崴", "侧翻"),
    "bounce": ("回弹", "弹", "启动", "澎湃", "动能"),
    "looks": ("颜值", "好看", "外观", "帅", "丑", "穿搭"),
}

HYPE_TOKENS = ("拉满", "最强", "顶级", "天花板", "神鞋", "完美", "全面", "无敌", "封神", "绝对", "直接")

POS_WORDS = ("好", "强", "稳", "弹", "轻", "软", "舒适", "贴合", "锁定", "优秀", "够用", "澎湃", "耐磨", "抓地", "透气", "推荐", "不错")
NEG_WORDS = ("差", "弱", "闷", "捂", "磨", "崴", "卸力", "顶脚", "卡脚", "掉跟", "一般", "偏重", "太重", "偏硬", "太硬", "太软", "不耐磨", "打滑", "劝退", "拉胯", "不行", "不足", "缺点", "不够", "局限")


def _norm(s: str) -> str:
    return re.sub(r"[\s，。；、！？：\"\"''「」『』（）()]", "", s or "")


def _has(text: str, words: tuple[str, ...]) -> bool:
    return any(w in (text or "") for w in words)


def classify_claim(claim: dict, dim: str) -> str:
    """perf / config / advice / fit。保守优先，宁可少用也不把配置当性能。"""
    text = claim.get("text") or ""
    quote = claim.get("quote") or ""
    blob = f"{text} {quote}"

    if "评论(" in quote or "评论（" in quote or text.startswith("总结"):
        return "comment"
    if _has(blob, ADVICE_TOKENS):
        return "advice"
    if _has(blob, FIT_TOKENS):
        return "fit"

    config_hits = sum(1 for t in CONFIG_TOKENS if t in blob)
    has_eval = _has(blob, STRONG_EVAL)
    # quote 本身没有评价，只是配置名词：不能当性能证据
    if config_hits >= 1 and not _has(quote, STRONG_EVAL):
        return "config"
    if "配置拉满" in text:
        return "config"
    # 中性描述里只有配置名词，没有褒贬：是配置，不是性能结论
    if (claim.get("polarity") == "neutral") and config_hits >= 1 and dim != "lightweight":
        return "config"
    if _has(text, ("配置", "科技", "材质", "结构", "设计")) and config_hits >= 1 and not has_eval:
        return "config"
    if config_hits >= 2 and not has_eval:
        return "config"
    return "perf"


def _split_sentences(text: str) -> list[str]:
    raw = text or ""
    out: list[str] = []
    # 标题单独成句：标题里经常直接给结论（如“除了不耐磨”）
    title = ""
    for line in raw.split("\n"):
        if line.startswith("标题："):
            title = line[3:].strip()
            break
    if title and 8 <= len(title) <= 120:
        out.append(title)
    text = re.sub(r"\s+", " ", raw)
    if title:
        text = text.replace("标题：" + title, "", 1)
    parts = re.split(r"(?<=[。！？!?；;❗❓])", text)
    for p in parts:
        p = p.strip()
        if p.startswith("标题："):
            p = p[3:].strip()
        if title and p == title:
            continue
        if 8 <= len(p) <= 90:
            out.append(p)
    return out


def _polarity(sentence: str) -> str:
    s = sentence.replace("不错", "好").replace("不闷", "透气").replace("不掉跟", "锁定")
    s = s.replace("防滑", "抓地").replace("不打滑", "抓地").replace("大体重", "大个子")
    # 明确短板优先，避免“买就对了…除了不耐磨”被正负抵消成中性
    if any(w in s for w in ("不耐磨", "掉跟", "崴脚", "打滑", "卸力", "偏重", "太重", "偏硬", "太硬", "太软", "闷脚", "捂脚", "顶脚", "卡脚")):
        return "con"
    pos = sum(1 for w in POS_WORDS if w in s)
    neg = sum(1 for w in NEG_WORDS if w in s)
    if pos > neg:
        return "pro"
    if neg > pos:
        return "con"
    return "neutral"


def _dim_score(sentence: str, dim: str) -> int:
    return sum(1 for k in DIM_KEYWORDS[dim] if k in sentence)


def _quotable(sentence: str) -> bool:
    # 过滤明显非结论句：问句、条件句、购买建议、纯配置
    if sentence.endswith("？") or sentence.endswith("?"):
        return False
    if _has(sentence, ADVICE_TOKENS):
        return False
    if _has(sentence, ("如果", "假如", "建议", "适合", "需要", "在意", "选择", "可换", "试穿", "慎", "推荐")):
        return False
    # 纯配置/结构描述不是性能结论（raw 证据宁缺毋滥）
    if sentence.startswith(("采用了", "采用")) and _has(sentence, ("设计", "模块", "硬度", "成型", "配置", "结构")):
        return False
    if "模块为" in sentence or "硬度" in sentence or "邵氏" in sentence:
        return False
    if not _has(sentence, STRONG_EVAL):
        return False
    return True


OTHER_MODELS = ("哈登", "欧文", "库里", "詹姆斯", "杜兰特", "科比", "莫兰特", "利拉德", "塔图姆", "东契奇", "布克", "字母哥", "约基奇", "保罗", "威少")


def raw_candidates(
    sources: list[dict],
    dim: str,
    existing: list[str],
    want: str | None = None,
    target_terms: list[str] | None = None,
) -> list[dict]:
    """从原文抽带明确褒贬的句子；只返回逐字存在的原文。

    视频正文里混着的热评也会被收进来，但标记 kind=comment：可信度按 0.45 计，
    只能支撑 weak（“评论提到”），永远无法把维度顶成 known。
    """
    seen = {_norm(q) for q in existing}
    rows: list[dict] = []
    for src in sources:
        if src.get("platform") == "B站·评论":
            continue
        for sent in _split_sentences(src.get("text") or ""):
            from_comment = bool(re.match(r"^评论[（(]\d+赞[）)]：", sent))
            if not from_comment:
                sent = re.sub(r"^评论[（(]\d+赞[）)]：", "", sent).strip()
            if "？" in sent or "?" in sent or sent.startswith("总结"):
                continue
            if not from_comment and "评论(" in sent:
                continue
            if target_terms and any(m in sent for m in OTHER_MODELS) and not any(
                t and t in sent for t in target_terms
            ):
                continue
            if not _quotable(sent) or _dim_score(sent, dim) == 0:
                continue
            if _norm(sent) in seen:
                continue
            pol = _polarity(sent)
            if pol == "neutral" or (want and pol != want):
                continue
            seen.add(_norm(sent))
            rows.append(
                {
                    "quote": sent,
                    "source_id": src.get("id"),
                    "polarity": pol,
                    "kind": "comment" if from_comment else "raw",
                    "from_comment": from_comment,
                    "verified": False,
                }
            )
    # 先选维度关键词命中最多的；同等命中优先作者原文，评论垫底
    rows.sort(key=lambda r: (_dim_score(r["quote"], dim), not r["from_comment"]), reverse=True)
    return rows


def source_trust(src: dict) -> float:
    """单个来源的可信度：按平台分层，T1 测评人视频按专栏级 1.0 计。"""
    platform = src.get("platform") or ""
    if platform == "B站" and (src.get("author") or "") in T1_AUTHORS:
        return 1.0
    return SOURCE_WEIGHTS.get(platform, 0.75)


def author_key(src: dict) -> str:
    return src.get("author_id") or src.get("author") or src.get("url") or ""


def support_profile(by_id: dict, rows: list[dict]) -> tuple[int, float]:
    """作者去重后的独立作者数与可信度之和。

    - 同一作者跨平台只算一次，取其最高权重；
    - 评论句子按 0.45 计，且同一视频下的评论合并成一个“评论席”，不算独立作者；
    - 识货讨论区问答同属弱证据：整页合并成一个“讨论席”（0.45，1 个作者），
      避免 3 条不同提问者的问答被当成 3 个独立作者而把维度顶成 known。
    """
    best: dict[str, float] = {}
    for row in rows:
        src = by_id.get(row.get("source_id"))
        if not src:
            continue
        if row.get("from_comment"):
            key = f"comment:{src.get('url') or row.get('source_id')}"
            weight = COMMENT_TRUST
        elif (src.get("platform") or "") == "识货·讨论":
            key = "shihuo_qa_seat"
            weight = QA_TRUST
        else:
            key = author_key(src)
            weight = source_trust(src)
        best[key] = max(best.get(key, 0.0), weight)
    return len(best), round(sum(best.values()), 2)


def evidence_authors() -> dict[str, str]:
    """url → 作者名。语料层（review-texts）没覆盖到的来源（如历史专栏证据）在这里补齐。"""
    out: dict[str, str] = {}
    for name in ("evidence.articles.jsonl", "evidence.hupu.jsonl", "evidence.shihuo.jsonl"):
        path = ROOT / "data" / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            author = (rec.get("author") or "").strip()
            if rec.get("url") and author:
                out.setdefault(rec["url"], author)
    return out


def annotate_page(page: dict, sources: list[dict]) -> dict:
    dims = page.get("dimensions") or {}
    stats = page.setdefault("stats", {})
    counts = {"perf": 0, "config": 0, "advice": 0, "fit": 0, "comment": 0, "off_dim": 0, "raw": 0}
    unknown_dims: list[str] = []
    target_terms = [page.get("model") or ""] + list(page.get("aliases") or [])
    ev_authors = evidence_authors()
    for src in sources:
        if not (src.get("author") or "").strip():
            author = ev_authors.get(src.get("url") or "")
            if author:
                src["author"] = author
    by_id = {s.get("id"): s for s in sources if s.get("id")}

    # 作者溯源回填：老页面编译时还没有 author 字段，这里按 URL 对齐补齐（不触发重编译）
    corpus_by_url = {s.get("url"): s for s in sources if s.get("url")}
    for ps in page.get("sources") or []:
        src = corpus_by_url.get(ps.get("url"))
        if not src:
            continue
        ps["author"] = src.get("author", "")
        ps["author_id"] = src.get("author_id", "")

    for dim in DIMS:
        d = dims.get(dim)
        if not d:
            continue
        claims = d.get("claims") or []
        perf: list[dict] = []
        for c in claims:
            # 事实核查失败/未通过的 claim 不能当证据：既不计入性能证据，也不参与覆盖判定
            if c.get("verified") is False:
                c["kind"] = "unverified"
                counts["unverified"] = counts.get("unverified", 0) + 1
                continue
            kind = classify_claim(c, dim)
            # 引文本身没谈到该维度：不能作为该维度的性能证据（编译期偶有错位）
            if kind == "perf" and _dim_score(c.get("quote") or "", dim) == 0:
                kind = "off_dim"
            c["kind"] = kind
            counts[kind] = counts.get(kind, 0) + 1
            if kind == "perf":
                perf.append(c)

        source_ids = {c.get("source_id") for c in perf if c.get("source_id")}
        authors, trust = support_profile(by_id, perf)
        pro = [c for c in perf if c.get("polarity") == "pro"]
        con = [c for c in perf if c.get("polarity") == "con"]
        level = d.get("level") or "insufficient"

        raw: list[dict] = []
        # 只有正反性能 claim 同时存在才算冲突；原 level=mixed 可能来自 advice/config
        if pro and con:
            coverage = "conflict"
            if not pro or not con:
                want = "con" if pro else "pro"
                extra = raw_candidates(sources, dim, [c["quote"] for c in claims], want=want, target_terms=target_terms)[:1]
                raw = (raw + extra)[:2]
        elif perf:
            # known 需要独立作者数与可信度同时达标，单来源/低可信来源只能算 weak
            coverage = "known" if authors >= KNOWN_MIN_AUTHORS and trust >= KNOWN_MIN_TRUST else "weak"
            # 单来源：尝试找反向原文，避免把一家之言写成定论
            if coverage == "weak":
                extra = raw_candidates(sources, dim, [c["quote"] for c in claims], want="con" if pro else "pro", target_terms=target_terms)[:1]
                if extra:
                    raw = (raw + extra)[:2]
                    coverage = "conflict"
                    level = "mixed"
        else:
            # 没有性能 claim：只用原文补充，能补到明确褒贬才算 weak
            extra = raw_candidates(sources, dim, [c["quote"] for c in claims], target_terms=target_terms)[:2]
            raw = (raw + extra)[:2]
            if any(r.get("polarity") in ("pro", "con") for r in raw):
                coverage = "weak"
                level = "positive" if any(r.get("polarity") == "pro" for r in raw) else "negative"
            else:
                coverage = "unknown"
                level = "insufficient"

        if coverage == "conflict":
            level = "mixed"
        if coverage == "unknown":
            unknown_dims.append(dim)
            level = "insufficient"

        if coverage == "unknown":
            conf = 0.0
        elif coverage == "weak":
            conf = min(float(d.get("confidence") or 0.3), 0.4)
        elif coverage == "conflict":
            conf = min(float(d.get("confidence") or 0.5), 0.6)
        else:
            conf = min(float(d.get("confidence") or 0.5), 0.8)

        all_ids = {c.get("source_id") for c in perf if c.get("source_id")} | {
            r.get("source_id") for r in raw if r.get("source_id")
        }
        all_authors, all_trust = support_profile(by_id, perf + raw)
        d["coverage"] = coverage
        d["level"] = level
        d["confidence"] = round(conf, 2)
        d["source_count"] = len(all_ids)
        d["authors"] = all_authors
        d["trust_weight"] = all_trust
        # 独立作者只有 1 个即“一家之言”，即使跨了多个平台
        d["single_source"] = all_authors <= 1
        if raw:
            d["raw_evidence"] = raw
            counts["raw"] = counts.get("raw", 0) + len(raw)
        else:
            d.pop("raw_evidence", None)

    page["schema_version"] = SCHEMA_VERSION
    page["unknown_dimensions"] = [DIM_LABELS[d] for d in unknown_dims]
    stats["claim_kinds"] = counts
    stats["unknown_dims"] = len(unknown_dims)
    stats["perf_claims"] = counts.get("perf", 0)

    # 薄页口径：只看“能用的性能 claim”。配置/建议/脚型类 claim 数量再多，
    # 也撑不起一屏解释，所以不能再用 claim 总数把薄页判成 ok。
    perf_total = counts.get("perf", 0)
    covered = sum(
        1
        for dim in DIMS
        if (dims.get(dim) or {}).get("coverage") in ("known", "weak", "conflict")
    )
    stats["covered_dims"] = covered
    if counts.get("unverified"):
        # 事实核查没跑通：页面里留着未核验的说法，一律按薄页处理，不能当 ok 展示
        page["status"] = "thin"
        stats["thin_reason"] = f"unverified_claims={counts['unverified']}"
    elif perf_total < MIN_PERF_CLAIMS:
        page["status"] = "thin"
        stats["thin_reason"] = f"perf_claims<{MIN_PERF_CLAIMS}"
    elif covered < MIN_COVERED_DIMS:
        page["status"] = "thin"
        stats["thin_reason"] = f"covered_dims<{MIN_COVERED_DIMS}"
    else:
        page["status"] = "ok"
        stats["thin_reason"] = None
    return page


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", nargs="*", default=[])
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    import wiki_compile as w

    if args.all:
        ids = []
        for path in sorted(WIKI_DIR.glob("*.json")):
            try:
                page = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                continue
            if page.get("shoe_id") and isinstance(page.get("dimensions"), dict):
                ids.append(path.stem)
    elif args.shoes:
        ids = args.shoes
    else:
        ids = list(w.DEFAULT_SHOES)

    rows = []
    for sid in ids:
        path = WIKI_DIR / f"{sid}.json"
        if not path.exists():
            print(f"[skip] {sid} 无页面")
            continue
        page = json.loads(path.read_text(encoding="utf-8"))
        sources = w.build_corpus(sid)
        page = annotate_page(page, sources)
        if not args.dry_run:
            path.write_text(json.dumps(page, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        kinds = page["stats"]["claim_kinds"]
        rows.append((sid, page["stats"]["perf_claims"], kinds.get("config", 0), kinds.get("advice", 0), kinds.get("fit", 0), len(page["unknown_dimensions"])))
        print(f"[cov] {sid} perf={rows[-1][1]} config={rows[-1][2]} advice={rows[-1][3]} fit={rows[-1][4]} unknown={rows[-1][5]}")

    print(f"\nannotated {len(rows)} pages → schema {SCHEMA_VERSION}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
