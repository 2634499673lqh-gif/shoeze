#!/usr/bin/env python3
"""LLM Wiki 编译器（最小验证版）。

把每双鞋的「真实测评语料」在写入期编译成结构化知识页：
- 每个维度给出 level / confidence / consensus / claims
- 每条 claim 必须带逐字引文 quote + 来源 source_id
- 编译器逐条校验 quote 是否真的出现在来源正文中，校验失败直接丢弃
- 同一维度出现正反说法时标记 mixed，并自动生成 controversy
- 记录 evidence_hash，语料变化后页面可判定为过期

产物：data/wiki/{shoe_id}.json + data/wiki/index.json
无 DEEPSEEK_API_KEY / 调用失败时降级为确定性页面（只摘录，不推断）。

用法：
  python3 scripts/wiki_compile.py                 # 默认 5 双试点鞋
  python3 scripts/wiki_compile.py --shoes li-ning-02 anta-14 --force
  python3 scripts/wiki_compile.py --no-llm        # 不调模型，确定性编译
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import time
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

from models import asr_excerpt, is_low_quality_source, load_asr_map

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "shooze.db"
WIKI_DIR = ROOT / "data" / "wiki"
REVIEW_PATH = ROOT / "data" / "review-texts.jsonl"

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
DEFAULT_SHOES = ["anta-02", "anta-14", "li-ning-28", "li-ning-21", "li-ning-02"]
PROMPT_VERSION = "wiki-v0"
SCHEMA_VERSION = 2
MAX_SOURCE_CHARS = 1800
MAX_TOTAL_CHARS = 16_000
VERIFY_CHUNK = 10

ALIASES = {
    "anta-02": ["狂潮5", "狂潮5Pro", "狂潮5 Pro", "Shock Wave 5"],
    "anta-14": ["KAI1", "KAI 1", "欧文1", "欧文1代", "欧文一代"],
    "li-ning-28": ["利刃4", "利刃 4", "利刃四"],
    "li-ning-21": ["利刃6", "利刃 6", "利刃六"],
    "li-ning-02": ["韦德之道10", "韦德之道 10", "WOW10", "wow10"],
}

# 统一别名来源：data/sources/shoe-aliases.json（仅补缺，不覆盖内置更丰富的写法）
_ALIAS_FILE = ROOT / "data" / "sources" / "shoe-aliases.json"
if _ALIAS_FILE.exists():
    for _sid, _rule in json.loads(_ALIAS_FILE.read_text(encoding="utf-8")).items():
        ALIASES.setdefault(_sid, list(_rule.get("any") or []))


# ---------------------------------------------------------------- env / http


def load_env() -> None:
    """轻量加载 .env（不覆盖已有环境变量），避免额外依赖。"""
    p = ROOT / ".env"
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _post_chat(payload: dict, timeout: int = 90) -> dict:
    key = os.environ.get("DEEPSEEK_API_KEY", "")
    if not key:
        raise RuntimeError("DEEPSEEK_API_KEY 未配置")
    base = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.load(res)


def call_llm(
    messages: list[dict],
    *,
    temperature: float = 0.2,
    max_tokens: int = 3000,
    retries: int = 4,
) -> tuple[str, dict, int]:
    """调用 DeepSeek，返回 (content, usage, latency_ms)。429/5xx 指数退避。"""
    model = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat")
    started = time.time()
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            data = _post_chat(
                {
                    "model": model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }
            )
            content = data["choices"][0]["message"]["content"]
            usage = data.get("usage") or {}
            return content, usage, int((time.time() - started) * 1000)
        except urllib.error.HTTPError as e:  # noqa: PERF203
            last_err = e
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < retries:
                time.sleep(2 ** (attempt + 1))
                continue
            body = e.read().decode("utf-8", "ignore")[:300]
            raise RuntimeError(f"DeepSeek HTTP {e.code}: {body}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            last_err = e
            if attempt + 1 < retries:
                time.sleep(2 ** (attempt + 1))
                continue
            raise RuntimeError(f"DeepSeek 请求失败: {e}") from e
    raise RuntimeError(f"DeepSeek 重试耗尽: {last_err}")


# ------------------------------------------------------------------- corpus


def clean_text(s: str) -> str:
    """清理 B 站富文本 JSON、零宽字符与多余空白。"""
    if not s:
        return ""
    s = s.strip()
    if s.startswith('{"ops"'):
        try:
            ops = json.loads(s).get("ops") or []
            s = "".join(op.get("insert") for op in ops if isinstance(op.get("insert"), str))
        except (json.JSONDecodeError, AttributeError):
            pass
    s = s.replace("\u200b", "").replace("\ufeff", "")
    s = re.sub(r"[ \t\u00a0]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def load_review_map() -> dict[str, dict]:
    out: dict[str, dict] = {}
    for name in ("review-texts.jsonl", "shihuo-notes.jsonl"):
        path = ROOT / "data" / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            url = e.get("url")
            if url:
                out[url] = e
    return out


def db_rows(shoe_id: str) -> list[sqlite3.Row]:
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        "SELECT id, platform, url, published_at, snippet, dimensions FROM evidence "
        "WHERE shoe_id = ? AND mock = 0 ORDER BY id",
        (shoe_id,),
    ).fetchall()
    con.close()
    return rows


def get_shoe(shoe_id: str) -> dict:
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    row = con.execute(
        "SELECT id, brand, model, subscores, dim_signals, position_tags, "
        "real_evidence_count, real_source_count FROM shoes WHERE id = ?",
        (shoe_id,),
    ).fetchone()
    con.close()
    if not row:
        raise SystemExit(f"未知鞋款: {shoe_id}")
    d = dict(row)
    d["subscores"] = json.loads(d.get("subscores") or "{}")
    d["dim_signals"] = json.loads(d.get("dim_signals") or "{}")
    d["position_tags"] = json.loads(d.get("position_tags") or "[]")
    return d


def build_corpus(shoe_id: str) -> list[dict]:
    """按 DB 已策展的真实来源构建语料，并用 review-texts 补全正文/评论。"""
    review = load_review_map()
    asr_map = load_asr_map()
    sources: list[dict] = []
    seen: set[str] = set()
    comment_only: dict[str, list[str]] = defaultdict(list)

    for r in db_rows(shoe_id):
        platform = r["platform"]
        url = r["url"] or ""
        if platform == "B站·评论":
            comment_only[url].append(r["snippet"])
            continue
        if not url or url in seen:
            continue
        seen.add(url)
        rv = review.get(url) or {}
        title = (rv.get("title") or (r["snippet"] or "").split("\n")[0])[:120]
        desc = clean_text(rv.get("desc") or "")
        raw_comments = rv.get("comments") or []
        try:
            raw_comments = sorted(raw_comments, key=lambda c: c.get("like") or 0, reverse=True)
        except Exception:  # noqa: BLE001
            pass
        comments = []
        for c in raw_comments[:6]:
            txt = clean_text(c.get("text") or "").replace("\n", " ")
            if txt:
                comments.append(f"评论({c.get('like') or 0}赞)：{txt[:160]}")
        # 有 ASR 转写时：简介让位（截到 400 字），保证口播正文不被 MAX_SOURCE_CHARS 截掉
        asr = asr_map.get(url) or {}
        asr_body = ""
        if asr.get("text"):
            desc = desc[:400]
            asr_body = "【ASR 转写（作者口播，机器转写，可能有同音错字）】" + asr_excerpt(asr["text"], 1200)
        body = "\n".join(x for x in [desc, asr_body, "\n".join(comments)] if x)
        if len(body) < 30:
            body = clean_text(r["snippet"])
        # 同一视频下的零散评论（review 缺失时）补进来
        extra = comment_only.get(url) or []
        if extra and len(body) < 120:
            body += "\n" + "\n".join(clean_text(x)[:160] for x in extra[:4])
        text = f"标题：{title}\n{body}".strip()
        # 来源质量闸门（与采集侧共用）：假鞋广告 / 谍照新闻 / 外网搬运 / 带货 一律不进语料。
        # 只看作者自己的正文；作者没正文时才退而看评论（避免评论里贴的购买链接误伤真实长测）。
        raw_comment_text = "\n".join(c.get("text") or "" for c in (rv.get("comments") or []))
        if is_low_quality_source(title, desc if desc.strip() else body, (rv.get("up_name") or ""), raw_comment_text):
            continue
        sources.append(
            {
                "url": url,
                "platform": platform,
                "author": (rv.get("up_name") or "").strip(),
                "author_id": str(rv.get("up_mid") or ""),
                "published_at": r["published_at"] or "",
                "title": title,
                "text": text[:MAX_SOURCE_CHARS],
                "rich": len(body) >= 120,
                "asr": bool(asr_body),
            }
        )

    for url, snippets in comment_only.items():
        if url in seen or not snippets:
            continue
        rv = review.get(url) or {}
        text = "标题：视频评论\n" + "\n".join(clean_text(x)[:160] for x in snippets[:6])
        sources.append(
            {
                "url": url,
                "platform": "B站·评论",
                # 评论席的作者 = 该视频 UP 主（仅用于展示；评论席在 coverage 里仍按 0.45 单列）
                "author": (rv.get("up_name") or "").strip(),
                "author_id": str(rv.get("up_mid") or ""),
                "published_at": "",
                "title": "视频评论",
                "text": text[:MAX_SOURCE_CHARS],
                "rich": False,
            }
        )

    # 富来源优先，保证字符预算先给有正文的测评
    sources.sort(key=lambda s: (not s["rich"], s["platform"], s["published_at"]))
    out: list[dict] = []
    total = 0
    for s in sources:
        if total + len(s["text"]) > MAX_TOTAL_CHARS and out:
            break
        out.append(s)
        total += len(s["text"])
    for i, s in enumerate(out, 1):
        s["id"] = f"S{i}"
    return out


def corpus_hash(sources: list[dict]) -> str:
    h = hashlib.sha256()
    for s in sorted(sources, key=lambda x: x["url"]):
        h.update(s["url"].encode())
        h.update(b"\0")
        h.update(hashlib.sha256(s["text"].encode()).hexdigest().encode())
        h.update(b"\n")
    return h.hexdigest()


def alias_text(shoe_id: str, model: str) -> str:
    al = ALIASES.get(shoe_id, [])
    return " / ".join(dict.fromkeys([model, *al]))


# ------------------------------------------------------------------ compile


COMPILE_PROMPT = """你是篮球鞋知识库编译器。请只依据下面给定的原始测评文本，为「{brand} {model}」编写一页结构化 Wiki。

目标鞋款：{brand} {model}（id={shoe_id}；常见称呼：{aliases}）
注意：来源中可能提到其他鞋款、进行对比，或讨论 V2/高低帮等衍生版本。只提取明确描述目标鞋款的内容；衍生版本差异必须写明，不要把其他鞋款的表现算到目标鞋上。

来源：
{blocks}

只输出严格 JSON（不要 markdown 代码块），结构如下：
{{
  "dimensions": {{
    "cushion": {{"level": "strong|positive|neutral|mixed|negative|weak|insufficient", "confidence": 0.0, "claims": [{{"text": "一句话结论（≤30字）", "quote": "原文逐字片段（4-50字）", "source_id": "S1", "polarity": "pro|con|neutral"}}]}},
    "containment": ..., "lightweight": ..., "durability": ..., "breathability": ...,
    "grip": ..., "support": ..., "stability": ..., "bounce": ..., "looks": ...
  }},
  "fit_notes": [{{"text": "尺码/脚型建议（≤30字）", "quote": "原文逐字片段", "source_id": "S3"}}],
  "llm_summary": "2句话以内的总体判断，只写有引文支撑的内容"
}}

硬性规则：
1. 每个 claim 必须带 quote，quote 必须逐字出现在对应 source_id 的正文中（允许空格差异），长度 4-50 字；不得改写、拼接或使用省略号。
2. 10 个维度全部输出。没有证据的维度 level=insufficient、claims=[]；禁止根据鞋名、配置常识或对比鞋推断。
3. 同一维度出现相反说法时 level=mixed，并分别保留 pro / con 两条 claim；不要强行调和。
4. 来源只有标题、没有正文时视为弱证据：只能提取标题中明确出现的说法，不要补全。
5. 评论区可能在对其他鞋款（如利刃3V2、利刃4V2、AJ37、耐克欧文）发言；只有明确提到目标鞋款或其别名的句子才能作为证据，否则不要使用。
6. 不要写购买建议、价格判断或未被来源提及的结论。
7. confidence 表示该维度结论的可信度（0-1），单来源不要超过 0.5。
8. 标注「ASR 转写」的来源是机器转写的作者口播，可能有同音错字。quote 必须逐字照抄转写原文（不要替它改错字），但 claim 的 text 只能写原文能支撑的意思：若转写片段本身语义不通、只是疑似同音错字，不要据此下任何性能结论，直接放弃该 claim。"""


def _extract_json(raw: str) -> dict:
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z]*\n?", "", raw)
        raw = re.sub(r"\n?```$", "", raw)
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("模型输出中没有 JSON 对象")
    return json.loads(raw[start : end + 1])


def normalize(s: str) -> str:
    return re.sub(r"\s+", "", s or "")


def _is_cjk(ch: str) -> bool:
    return "\u4e00" <= ch <= "\u9fff"


_REF_CACHE: tuple[set[str], set[str]] | None = None


def _ref_bigrams() -> tuple[set[str], set[str]]:
    """参考 bigram 集合：(真实测评语料里出现过的相邻汉字对, 鞋名/别名白名单)。

    只用非 ASR 的真实文本（review-texts + 识货笔记正文/评论），用来判断
    某个词是不是「只在机器转写里出现过」的疑似同音错字。
    """
    global _REF_CACHE
    if _REF_CACHE is not None:
        return _REF_CACHE
    ref: set[str] = set()
    for name in ("review-texts.jsonl", "shihuo-notes.jsonl"):
        path = ROOT / "data" / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                r = json.loads(line)
            except json.JSONDecodeError:
                continue
            if r.get("kind") == "shihuo_qa":
                continue
            txt = (r.get("title") or "") + " " + (r.get("desc") or "") + " " + " ".join(
                c.get("text") or "" for c in (r.get("comments") or [])
            )
            for i in range(len(txt) - 1):
                if _is_cjk(txt[i]) and _is_cjk(txt[i + 1]):
                    ref.add(txt[i : i + 2])
    white: set[str] = set()
    seed_path = ROOT / "data" / "shoes.seed.json"
    if seed_path.exists():
        for s in json.loads(seed_path.read_text(encoding="utf-8")).get("shoes", []):
            for w in (s.get("brand") or "", s.get("model") or ""):
                for i in range(len(w) - 1):
                    if _is_cjk(w[i]) and _is_cjk(w[i + 1]):
                        white.add(w[i : i + 2])
    if _ALIAS_FILE.exists():
        for rule in json.loads(_ALIAS_FILE.read_text(encoding="utf-8")).values():
            for w in list(rule.get("any") or []) + list(rule.get("none") or []):
                for i in range(len(w) - 1):
                    if _is_cjk(w[i]) and _is_cjk(w[i + 1]):
                        white.add(w[i : i + 2])
    _REF_CACHE = (ref, white)
    return _REF_CACHE


def asr_suspect_words(text: str, quote: str) -> list[str]:
    """结论文本里是否抄进了 ASR 转写的疑似同音错字词。

    判定：text 中某个相邻汉字对既不在真实测评语料里、也不在鞋名白名单里，
    且原样出现在引文（转写原文）中；同时它不是「跨词边界」造成的偶然组合
    （前后各自都能在语料里接上别的字）。命中即认为结论建立在错字上。
    """
    ref, white = _ref_bigrams()
    out: list[str] = []
    for i in range(len(text) - 1):
        a, b = text[i], text[i + 1]
        if not (_is_cjk(a) and _is_cjk(b)):
            continue
        bg = a + b
        if bg in ref or bg in white or bg not in quote:
            continue
        prev = text[i - 1] if i > 0 else ""
        nxt = text[i + 2] if i + 2 < len(text) else ""
        prev_ok = (not prev) or (not _is_cjk(prev)) or (prev + a) in ref or (prev + a) in white
        next_ok = (not nxt) or (not _is_cjk(nxt)) or (b + nxt) in ref or (b + nxt) in white
        if prev_ok and next_ok:  # 跨词边界，属于正常切分
            continue
        out.append(bg)
    return out


def find_source(quote: str, sources: list[dict], preferred: str | None = None) -> str | None:
    q = normalize(quote).strip("，。！？；：、,.!?;:「」“”\"'（）()【】[]")
    if len(q) < 4 or "…" in q or "..." in q:
        return None
    order = [s for s in sources if s["id"] == preferred] + [s for s in sources if s["id"] != preferred]
    for s in order:
        if q in normalize(s["text"]):
            return s["id"]
    return None


def validate_page(
    shoe: dict,
    sources: list[dict],
    parsed: dict,
    usage: dict,
    latency_ms: int,
) -> dict:
    dims: dict[str, dict] = {}
    dropped = 0
    asr_dropped = 0
    all_claims = 0
    src_by_id = {s["id"]: s for s in sources}

    for dim in DIMS:
        obj = (parsed.get("dimensions") or {}).get(dim) or {}
        claims: list[dict] = []
        seen_quotes: set[str] = set()
        for c in obj.get("claims") or []:
            quote = (c.get("quote") or "").strip()
            sid = find_source(quote, sources, c.get("source_id"))
            if not sid:
                dropped += 1
                continue
            nq = normalize(quote)
            if nq in seen_quotes:
                continue
            seen_quotes.add(nq)
            text = (c.get("text") or "").strip()[:80]
            if not text:
                continue
            # ASR 同音错字闸门：机器转写的口播会有同音错字，若结论文本把转写里的
            # 错字词原样抄进来（该词在真实测评语料里从不出现），这条结论不可信，直接丢弃。
            if (src_by_id.get(sid) or {}).get("asr"):
                bad = asr_suspect_words(text, quote)
                if bad:
                    asr_dropped += 1
                    dropped += 1
                    continue
            pol = c.get("polarity")
            if pol not in ("pro", "con", "neutral"):
                pol = "neutral"
            claims.append(
                {
                    "text": text,
                    "quote": quote[:60],
                    "source_id": sid,
                    "polarity": pol,
                }
            )

        pro = sum(1 for c in claims if c["polarity"] == "pro")
        con = sum(1 for c in claims if c["polarity"] == "con")
        n_src = len({c["source_id"] for c in claims})
        llm_level = str(obj.get("level") or "insufficient")
        if not claims:
            level = "insufficient"
            confidence = 0.0
        else:
            if pro and con:
                level = "mixed"
            elif pro:
                level = llm_level if llm_level in ("strong", "positive", "neutral") else "neutral"
            elif con:
                level = llm_level if llm_level in ("weak", "negative", "neutral") else "neutral"
            else:
                level = "neutral"
            if level == "strong" and (pro < 3 or con):
                level = "positive"
            if level == "weak" and (con < 2 or pro):
                level = "negative"
            try:
                confidence = max(0.0, min(1.0, float(obj.get("confidence") or 0.0)))
            except (TypeError, ValueError):
                confidence = 0.0
            cap = {0: 0.0, 1: 0.5, 2: 0.65}.get(n_src, 0.8)
            confidence = round(min(confidence, cap), 2)

        if not claims:
            consensus = "证据不足"
        elif pro and con:
            consensus = f"{n_src} 个来源说法不一（{pro} 正 / {con} 负）"
        elif pro:
            consensus = f"{n_src} 个来源一致偏正面"
        elif con:
            consensus = f"{n_src} 个来源一致偏负面"
        else:
            consensus = f"{n_src} 个来源提及，态度中性"

        dims[dim] = {
            "label": DIM_LABELS[dim],
            "level": level,
            "confidence": confidence,
            "consensus": consensus,
            "evidence_sources": n_src,
            "claims": claims,
        }
        all_claims += len(claims)

    # 争议自动从「同维正反 claim」生成，避免模型编造争议叙事
    controversies = []
    for dim in DIMS:
        d = dims[dim]
        pro = [c for c in d["claims"] if c["polarity"] == "pro"]
        con = [c for c in d["claims"] if c["polarity"] == "con"]
        if pro and con:
            controversies.append(
                {
                    "dim": dim,
                    "topic": DIM_LABELS[dim],
                    "pro": {"quote": pro[0]["quote"], "source_id": pro[0]["source_id"]},
                    "con": {"quote": con[0]["quote"], "source_id": con[0]["source_id"]},
                    "note": "来源之间存在分歧，未强行调和",
                }
            )

    fit_notes = []
    for f in (parsed.get("fit_notes") or [])[:5]:
        quote = (f.get("quote") or "").strip()
        sid = find_source(quote, sources, f.get("source_id"))
        text = (f.get("text") or "").strip()[:80]
        if sid and text:
            fit_notes.append({"text": text, "quote": quote[:60], "source_id": sid})

    positive_dims = [DIM_LABELS[d] for d in DIMS if dims[d]["level"] in ("strong", "positive")]
    negative_dims = [DIM_LABELS[d] for d in DIMS if dims[d]["level"] in ("weak", "negative")]
    mixed_dims = [DIM_LABELS[d] for d in DIMS if dims[d]["level"] == "mixed"]
    covered = sum(1 for d in DIMS if dims[d]["claims"])
    source_count = len(sources)

    parts = [
        f"{shoe['brand']}{shoe['model']}汇总 {source_count} 个真实来源、{all_claims} 条可核验说法（覆盖 {covered}/10 维）。"
    ]
    if positive_dims:
        parts.append("优势：" + "、".join(positive_dims) + "。")
    if negative_dims:
        parts.append("短板：" + "、".join(negative_dims) + "。")
    if mixed_dims:
        parts.append("存在分歧：" + "、".join(mixed_dims) + "。")
    summary = "".join(parts)

    status = "ok" if all_claims >= 3 and covered >= 2 else "thin"
    return {
        "schema_version": SCHEMA_VERSION,
        "shoe_id": shoe["id"],
        "brand": shoe["brand"],
        "model": shoe["model"],
        "aliases": ALIASES.get(shoe["id"], []),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "compiler": {
            "name": "shoozewiki",
            "version": "0.1",
            "prompt_version": PROMPT_VERSION,
            "model": os.environ.get("DEEPSEEK_MODEL", "deepseek-chat"),
            "mode": "llm",
        },
        "evidence_hash": corpus_hash(sources),
        "corpus": {
            "sources": source_count,
            "chars": sum(len(s["text"]) for s in sources),
            "rich_sources": sum(1 for s in sources if s["rich"]),
        },
        "status": status,
        "summary": summary,
        "dimensions": dims,
        "controversies": controversies,
        "fit_notes": fit_notes,
        "best_for": positive_dims,
        "not_for": negative_dims,
        "caveats": mixed_dims,
        "sources": [
            {
                "id": s["id"],
                "url": s["url"],
                "platform": s["platform"],
                "author": s.get("author", ""),
                "author_id": s.get("author_id", ""),
                "published_at": s["published_at"],
                "title": s["title"],
                "chars": len(s["text"]),
                "rich": s["rich"],
                "asr": bool(s.get("asr")),
            }
            for s in sources
        ],
        "stats": {
            "verified_claims": all_claims,
            "dropped_claims": dropped,
            "dropped_asr_suspect": asr_dropped,
            "usage": usage,
            "latency_ms": latency_ms,
        },
    }


VERIFY_PROMPT = """你是篮球鞋 Wiki 的事实核查员。目标鞋款：{brand} {model}（别名：{aliases}）。

下面每条 claim 包含：维度、结论、逐字引文、来源标题与正文。请逐条判断：
1. about_target：引文及上下文是否明确在说目标鞋款？如果是在说其他鞋款、其他配色/衍生版本、价格/发售/购买建议，或引文只是产品名/标题，判 false。
2. entailed：结论是否由引文及其上下文直接支持？注意：配置名词（如“三层超临界缓震中底”“PEBAX弹射板”“双模一体TPU”）只能说明配置，不能推出“缓震好/支撑好/稳定好”；疑问句、感叹式标题、个人购买建议不能当作性能事实；过度推断判 false。
3. polarity：引文对维度的真实态度：pro=正面肯定，con=负面否定，neutral=中性/仅描述配置/不表态/无法判断。结论与引文态度不符时，以引文为准。

只输出 JSON 对象，键为 claim_id，不要额外文字：
{{"c1": {{"about_target": true, "entailed": true, "polarity": "pro", "reason": "≤15字"}}}}

待核查 claims：
{blocks}"""


def _refresh_summary(page: dict) -> None:
    positive = [DIM_LABELS[d] for d in DIMS if page["dimensions"][d]["level"] in ("strong", "positive")]
    negative = [DIM_LABELS[d] for d in DIMS if page["dimensions"][d]["level"] in ("weak", "negative")]
    mixed = [DIM_LABELS[d] for d in DIMS if page["dimensions"][d]["level"] == "mixed"]
    covered = sum(1 for d in DIMS if page["dimensions"][d]["claims"])
    parts = [
        f"{page['brand']}{page['model']}汇总 {page['corpus']['sources']} 个真实来源、"
        f"{page['stats']['verified_claims']} 条可核验说法（覆盖 {covered}/10 维）。"
    ]
    if positive:
        parts.append("优势：" + "、".join(positive) + "。")
    if negative:
        parts.append("短板：" + "、".join(negative) + "。")
    if mixed:
        parts.append("存在分歧：" + "、".join(mixed) + "。")
    page["summary"] = "".join(parts)
    page["best_for"] = positive
    page["not_for"] = negative
    page["caveats"] = mixed
    page["status"] = "ok" if page["stats"]["verified_claims"] >= 3 and covered >= 2 else "thin"


def verify_page(page: dict, shoe: dict, sources: list[dict]) -> dict:
    """写入期二次核查：逐条判断是否关于目标鞋、是否被引文蕴含、真实极性。

    这是 LLM Wiki 相对 RAG 的关键差别：错误可以在写入期被拦下，
    而不是在每次查询时靠提示词碰运气。核查失败时保留原页但标记 unverified。
    """
    src_map = {s["id"]: s for s in sources}
    claims = []
    for dim in DIMS:
        for c in page["dimensions"][dim]["claims"]:
            claims.append(
                {
                    "claim_id": f"c{len(claims) + 1}",
                    "dim": dim,
                    "label": DIM_LABELS[dim],
                    "text": c["text"],
                    "quote": c["quote"],
                    "source_id": c["source_id"],
                    "polarity": c["polarity"],
                }
            )
    if not claims:
        page["stats"]["verifier"] = {"ok": True, "claims_checked": 0, "dropped": 0}
        return page

    def mark_unverified(err: str) -> dict:
        """核查失败时不能把 claim 当成已核验：逐条标记 verified=False。

        同时把 verified_claims 归零并重算 status/summary，否则会出现
        “核查失败但仍以旧统计判为 ok”的假可信页面。
        """
        for dim in DIMS:
            for c in page["dimensions"][dim]["claims"]:
                c["verified"] = False
        page["stats"]["verified_claims"] = 0
        page["stats"]["verifier"] = {
            "ok": False,
            "error": err,
            "claims_checked": len(claims),
        }
        _refresh_summary(page)
        return page

    # 分批核查：claim 多时单次输出会超出 max_tokens，JSON 被截断导致整页核查失败
    verdicts: dict = {}
    usage: dict = {}
    latency = 0
    for i in range(0, len(claims), VERIFY_CHUNK):
        part = claims[i : i + VERIFY_CHUNK]
        blocks = []
        for c in part:
            src = src_map.get(c["source_id"]) or {}
            blocks.append(
                f"[{c['claim_id']}] 维度={c['label']}\n"
                f"结论：{c['text']}\n引文：「{c['quote']}」\n"
                f"来源：{src.get('id', '?')} {src.get('platform', '')} {src.get('published_at', '')} "
                f"标题：{src.get('title', '')}\n上下文：{(src.get('text') or '')[:1000]}"
            )
        prompt = VERIFY_PROMPT.format(
            brand=shoe["brand"],
            model=shoe["model"],
            aliases=alias_text(shoe["id"], shoe["model"]),
            blocks="\n\n".join(blocks),
        )
        messages = [
            {"role": "system", "content": "你是严格的篮球鞋事实核查员，只输出 JSON。"},
            {"role": "user", "content": prompt},
        ]
        try:
            raw, u, l = call_llm(messages, temperature=0.0, max_tokens=1800)
            got = _extract_json(raw)
        except Exception as e:  # noqa: BLE001
            return mark_unverified(f"{type(e).__name__}: {str(e)[:160]}")
        if isinstance(got.get("verdicts"), dict):
            got = got["verdicts"]
        if not isinstance(got, dict) or len(got) < max(1, len(part) // 2):
            return mark_unverified("verdict coverage too low")
        verdicts.update(got)
        for k, v in (u or {}).items():
            if isinstance(v, (int, float)):
                usage[k] = usage.get(k, 0) + v
        latency += l

    if not isinstance(verdicts, dict) or len(verdicts) < max(1, len(claims) // 2):
        return mark_unverified("verdict coverage too low")

    kept: list[dict] = []
    dropped = 0
    for c in claims:
        v = verdicts.get(c["claim_id"]) or {}
        if not v or v.get("about_target") is False or v.get("entailed") is False:
            dropped += 1
            continue
        pol = v.get("polarity")
        if pol in ("pro", "con", "neutral"):
            c["polarity"] = pol
        c["verified"] = True
        kept.append(c)

    by_dim: dict[str, list[dict]] = defaultdict(list)
    for c in kept:
        by_dim[c["dim"]].append(c)

    for dim in DIMS:
        d = page["dimensions"][dim]
        cs = by_dim.get(dim, [])
        pro = sum(1 for c in cs if c["polarity"] == "pro")
        con = sum(1 for c in cs if c["polarity"] == "con")
        n_src = len({c["source_id"] for c in cs})
        old_level = d["level"]
        old_conf = d["confidence"]
        if not cs:
            level, conf = "insufficient", 0.0
        elif pro and con:
            level = "mixed"
            conf = old_conf
        elif pro:
            level = "strong" if old_level == "strong" and pro >= 3 else "positive"
            conf = old_conf
        elif con:
            level = "weak" if old_level == "weak" and con >= 2 else "negative"
            conf = old_conf
        else:
            level = "neutral"
            conf = old_conf
        cap = {0: 0.0, 1: 0.5, 2: 0.65, 3: 0.75}.get(n_src, 0.8)
        conf = min(conf, cap)
        if not (pro or con) and cs:
            conf = min(conf, 0.35)
        if not cs:
            consensus = "证据不足"
        elif pro and con:
            consensus = f"{n_src} 个来源说法不一（{pro} 正 / {con} 负" + (
                f" / {len(cs) - pro - con} 中性" if len(cs) - pro - con else ""
            ) + "）"
        elif pro:
            consensus = f"{n_src} 个来源一致偏正面" + (
                f"（另有 {len(cs) - pro} 条中性）" if len(cs) - pro else ""
            )
        elif con:
            consensus = f"{n_src} 个来源一致偏负面" + (
                f"（另有 {len(cs) - con} 条中性）" if len(cs) - con else ""
            )
        else:
            consensus = f"{n_src} 个来源提及，仅描述/不表态"
        page["dimensions"][dim] = {
            **d,
            "level": level,
            "confidence": round(conf, 2),
            "consensus": consensus,
            "evidence_sources": n_src,
            "claims": [
                {
                    "text": c["text"],
                    "quote": c["quote"],
                    "source_id": c["source_id"],
                    "polarity": c["polarity"],
                    "verified": True,
                }
                for c in cs
            ],
        }

    controversies = []
    for dim in DIMS:
        d = page["dimensions"][dim]
        pro = [c for c in d["claims"] if c["polarity"] == "pro"]
        con = [c for c in d["claims"] if c["polarity"] == "con"]
        if pro and con:
            same = pro[0]["source_id"] == con[0]["source_id"]
            controversies.append(
                {
                    "dim": dim,
                    "topic": DIM_LABELS[dim],
                    "pro": {"quote": pro[0]["quote"], "source_id": pro[0]["source_id"]},
                    "con": {"quote": con[0]["quote"], "source_id": con[0]["source_id"]},
                    "note": "同一来源前后说法不一" if same else "来源之间存在分歧，未强行调和",
                }
            )
    page["controversies"] = controversies
    page["stats"]["verified_claims"] = len(kept)
    page["stats"]["dropped_claims"] += dropped
    page["stats"]["verifier"] = {
        "ok": True,
        "claims_checked": len(claims),
        "dropped": dropped,
        "usage": usage,
        "latency_ms": latency,
        # 保留逐条裁决，便于人工审计编译器判断
        "verdicts": {
            cid: {
                "about_target": v.get("about_target"),
                "entailed": v.get("entailed"),
                "polarity": v.get("polarity"),
                "reason": (v.get("reason") or "")[:30],
            }
            for cid, v in verdicts.items()
            if isinstance(v, dict)
        },
    }
    page["compiler"]["mode"] = "llm+verify"
    _refresh_summary(page)
    return page


def deterministic_page(shoe: dict, sources: list[dict], note: str = "no-llm") -> dict:
    """无模型降级：只摘录真实证据中包含维度词的句子，不做推断。"""
    dims: dict[str, dict] = {}
    claims_total = 0
    for dim in DIMS:
        label = DIM_LABELS[dim]
        claims = []
        for s in sources:
            idx = s["text"].find(label)
            if idx < 0:
                continue
            start = max(0, idx - 12)
            quote = s["text"][start : idx + 26].strip()
            claims.append(
                {
                    "text": f"证据提及{label}",
                    "quote": quote,
                    "source_id": s["id"],
                    "polarity": "neutral",
                }
            )
            if len(claims) >= 2:
                break
        sub = float(shoe["subscores"].get(dim) or 5.0)
        n = len(claims)
        if n == 0:
            level = "insufficient"
        elif sub >= 6.5:
            level = "strong"
        elif sub >= 5.5:
            level = "positive"
        elif sub <= 3.5:
            level = "weak"
        elif sub <= 4.5:
            level = "negative"
        else:
            level = "neutral"
        dims[dim] = {
            "label": label,
            "level": level,
            "confidence": round(min(0.5, 0.2 + 0.15 * n), 2) if n else 0.0,
            "consensus": f"{n} 个来源提及（确定性摘录）" if n else "证据不足",
            "evidence_sources": n,
            "claims": claims,
        }
        claims_total += n

    positive = [DIM_LABELS[d] for d in DIMS if dims[d]["level"] in ("strong", "positive")]
    negative = [DIM_LABELS[d] for d in DIMS if dims[d]["level"] in ("weak", "negative")]
    covered = sum(1 for d in DIMS if dims[d]["claims"])
    summary = (
        f"{shoe['brand']}{shoe['model']}确定性摘录 {len(sources)} 个来源、{claims_total} 条证据"
        f"（覆盖 {covered}/10 维）。"
        + (("优势：" + "、".join(positive) + "。") if positive else "")
        + (("短板：" + "、".join(negative) + "。") if negative else "")
    )
    return {
        "schema_version": SCHEMA_VERSION,
        "shoe_id": shoe["id"],
        "brand": shoe["brand"],
        "model": shoe["model"],
        "aliases": ALIASES.get(shoe["id"], []),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "compiler": {
            "name": "shoozewiki",
            "version": "0.1",
            "prompt_version": PROMPT_VERSION,
            "model": "none",
            "mode": "deterministic",
            "note": note,
        },
        "evidence_hash": corpus_hash(sources),
        "corpus": {
            "sources": len(sources),
            "chars": sum(len(s["text"]) for s in sources),
            "rich_sources": sum(1 for s in sources if s["rich"]),
        },
        "status": "thin",
        "summary": summary,
        "dimensions": dims,
        "controversies": [],
        "fit_notes": [],
        "best_for": positive,
        "not_for": negative,
        "caveats": [],
        "sources": [
            {
                "id": s["id"],
                "url": s["url"],
                "platform": s["platform"],
                "author": s.get("author", ""),
                "author_id": s.get("author_id", ""),
                "published_at": s["published_at"],
                "title": s["title"],
                "chars": len(s["text"]),
                "rich": s["rich"],
                "asr": bool(s.get("asr")),
            }
            for s in sources
        ],
        "stats": {"verified_claims": claims_total, "dropped_claims": 0, "usage": {}, "latency_ms": 0},
    }


def compile_shoe(
    shoe_id: str, *, force: bool = False, no_llm: bool = False, verify: bool = True
) -> tuple[dict, str]:
    shoe = get_shoe(shoe_id)
    sources = build_corpus(shoe_id)
    if not sources:
        raise SystemExit(f"{shoe_id} 没有真实证据，跳过")

    ev_hash = corpus_hash(sources)
    path = WIKI_DIR / f"{shoe_id}.json"
    if path.exists() and not force:
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
            if old.get("evidence_hash") == ev_hash and not no_llm:
                if old.get("schema_version", 1) < 2:
                    from wiki_coverage import SCHEMA_VERSION, annotate_page

                    old = annotate_page(old, sources)
                    path.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                return old, "cached"
        except json.JSONDecodeError:
            pass

    if no_llm or not os.environ.get("DEEPSEEK_API_KEY"):
        from wiki_coverage import annotate_page

        page = annotate_page(deterministic_page(shoe, sources, "no-key" if not no_llm else "no-llm"), sources)
        path.write_text(json.dumps(page, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return page, "deterministic"

    blocks = "\n\n".join(
        f"[{s['id']}] {s['platform']} | {s['published_at']} | {s['title']}\n{s['text']}" for s in sources
    )
    prompt = COMPILE_PROMPT.format(
        brand=shoe["brand"],
        model=shoe["model"],
        shoe_id=shoe_id,
        aliases=alias_text(shoe_id, shoe["model"]),
        blocks=blocks,
    )
    messages = [
        {"role": "system", "content": "你是严谨的篮球鞋知识库编译器，只依据给定原文输出严格 JSON。"},
        {"role": "user", "content": prompt},
    ]
    started = time.time()
    usage: dict = {}
    raw = ""
    last_err: Exception | None = None
    for attempt in range(2):
        try:
            raw, usage, _ = call_llm(messages, temperature=0.2, max_tokens=3500)
            parsed = _extract_json(raw)
            page = validate_page(
                shoe,
                sources,
                parsed,
                usage,
                int((time.time() - started) * 1000),
            )
            if verify:
                page = verify_page(page, shoe, sources)
            break
        except Exception as e:  # noqa: BLE001
            last_err = e
            messages.append({"role": "assistant", "content": raw[:2000]})
            messages.append(
                {"role": "user", "content": "上次输出无法解析或校验失败。请严格只输出一个 JSON 对象，不要 markdown。"}
            )
    else:
        page = deterministic_page(shoe, sources, f"llm-failed: {last_err}")
        page["stats"]["usage"] = usage
        page["stats"]["latency_ms"] = int((time.time() - started) * 1000)

    page["stats"]["usage"] = usage
    if "latency_ms" not in page["stats"]:
        page["stats"]["latency_ms"] = int((time.time() - started) * 1000)
    from wiki_coverage import annotate_page

    page = annotate_page(page, sources)
    path.write_text(json.dumps(page, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return page, page["compiler"]["mode"]


def write_index(pages: list[dict]) -> None:
    path = WIKI_DIR / "index.json"
    old: dict[str, dict] = {}
    if path.exists():
        try:
            old = {p["shoe_id"]: p for p in json.loads(path.read_text(encoding="utf-8")).get("pages", [])}
        except (json.JSONDecodeError, KeyError):
            old = {}
    new = {
        p["shoe_id"]: {
            "shoe_id": p["shoe_id"],
            "brand": p["brand"],
            "model": p["model"],
            "status": p["status"],
            "evidence_hash": p["evidence_hash"],
            "sources": p["corpus"]["sources"],
            "chars": p["corpus"]["chars"],
            "verified_claims": p["stats"]["verified_claims"],
            "dropped_claims": p["stats"]["dropped_claims"],
            "dimensions_covered": sum(1 for d in p["dimensions"].values() if d.get("claims")),
            "controversies": len(p.get("controversies") or []),
            "mode": p["compiler"]["mode"],
            "verifier_ok": (p["stats"].get("verifier") or {}).get("ok"),
        }
        for p in pages
    }
    merged = {**old, **new}
    index = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "schema_version": SCHEMA_VERSION,
        "pages": [merged[k] for k in sorted(merged)],
    }
    path.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--shoes", nargs="*", default=DEFAULT_SHOES)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--no-llm", action="store_true")
    parser.add_argument("--no-verify", action="store_true")
    args = parser.parse_args()

    load_env()
    WIKI_DIR.mkdir(parents=True, exist_ok=True)
    pages = []
    for shoe_id in args.shoes:
        try:
            page, mode = compile_shoe(
                shoe_id, force=args.force, no_llm=args.no_llm, verify=not args.no_verify
            )
        except SystemExit as e:
            print(f"[skip] {e}")
            continue
        pages.append(page)
        s = page["stats"]
        print(
            f"[{mode}] {shoe_id} {page['brand']}{page['model']} "
            f"src={page['corpus']['sources']} chars={page['corpus']['chars']} "
            f"claims={s['verified_claims']} dropped={s['dropped_claims']} "
            f"dims={sum(1 for d in page['dimensions'].values() if d.get('claims'))} "
            f"status={page['status']} tok={s.get('usage', {}).get('total_tokens', 0)} "
            f"ms={s.get('latency_ms', 0)}"
        )
    if pages:
        write_index(pages)
        print(f"index -> {WIKI_DIR / 'index.json'}")


if __name__ == "__main__":
    main()
