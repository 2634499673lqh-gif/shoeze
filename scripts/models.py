"""ShoeZe 数据结构与通用工具（M1，stdlib only）。"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DOCS_DIR = ROOT / "docs"

BRANDS = [
    {"code": "li-ning", "name": "李宁"},
    {"code": "anta", "name": "安踏"},
    {"code": "nike", "name": "耐克"},
    {"code": "adidas", "name": "adidas"},
    {"code": "ua", "name": "UA"},
    {"code": "peak", "name": "匹克"},
    {"code": "361", "name": "361°"},
    {"code": "xtep", "name": "特步"},
    {"code": "qiaodan", "name": "中乔体育"},
]

BRAND_CODE = {b["name"]: b["code"] for b in BRANDS}

# B 站视频 ASR 转写（scripts/asr_bili.py 产物）：url -> {text, asr_model, ...}
ASR_PATH = DATA_DIR / "asr-transcripts.jsonl"
# 挑 ASR 摘录窗口用的维度信号词：命中越多说明这段口播越可能在讲可抽取的维度
ASR_DIM_KEYWORDS = (
    "缓震", "脚感", "包裹", "轻", "重", "耐磨", "外底", "透气", "支撑", "抗扭",
    "防侧翻", "稳定", "抓地", "回弹", "启动", "颜值", "外观", "中底", "鞋面",
    "碳板", "气垫", "泡棉", "外场", "内场", "宽脚", "窄脚", "鞋楦", "拇外翻",
    "扁平足", "足弓", "尺码", "偏码",
)
_ASR_CACHE: dict[str, dict] | None = None


def load_asr_map() -> dict[str, dict]:
    """读取 ASR 转写（按 url 索引），文件不存在时返回空表。"""
    global _ASR_CACHE
    if _ASR_CACHE is not None:
        return _ASR_CACHE
    out: dict[str, dict] = {}
    if ASR_PATH.exists():
        for line in ASR_PATH.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                if r.get("url") and r.get("text"):
                    out[r["url"]] = r
    _ASR_CACHE = out
    return out


# ASR 转写会把带货话术转成同音错字（唯品会→维平会、领券→领圈），通用闸门的精确词表会漏；
# 这里用更宽的带货信号词集合，命中 ≥3 个不同词即判为带货口播，不进语料。
# 只收「平台/店铺/领券/链接」这类强信号：泛词（折扣/优惠/下单/抢）会误伤正常测评
ASR_PROMO_TERMS = (
    "唯品会", "维平会", "得物", "淘宝", "京东", "拼多多", "领券", "领圈", "优惠券",
    "点击链接", "评论区链接", "直播间", "秒杀", "包邮", "七天无理由", "百亿补贴",
    "到手价", "小黄车", "购物车", "补贴",
)
ASR_PROMO_MIN_HITS = 2


def asr_promo_hits(text: str) -> list[str]:
    """返回转写文本里命中的带货信号词（去重，顺序按词表）。"""
    t = text or ""
    return [w for w in ASR_PROMO_TERMS if w in t]


def asr_excerpt(text: str, budget: int = 1200, window: int = 180) -> str:
    """从 ASR 转写里按维度关键词密度挑连续片段，拼成不超过 budget 字的逐字摘录。

    只做「选段 + 用 … 标出省略」，不改写、不纠错、不补全：摘录里的每个字都来自转写原文，
    因此下游的逐字引文校验依然成立（引文不允许跨 … 省略号）。
    有句读时按句子成段（保证摘录里的句子完整可引），没有句读时退回定长窗口。
    """
    text = (text or "").strip()
    if not text:
        return ""
    if len(text) <= budget:
        return text
    sents = [s for s in re.findall(r"[^。！？!?；;]+[。！？!?；;]?", text) if s.strip()]
    if sum(1 for s in sents if s[-1] in "。！？!?；;") >= 3:
        chunks: list[str] = []
        cur = ""
        for s in sents:
            if cur and len(cur) + len(s) > window:
                chunks.append(cur)
                cur = s
            else:
                cur += s
        if cur:
            chunks.append(cur)
    else:
        chunks = [text[i : i + window] for i in range(0, len(text), window)]
    scored = sorted(
        range(len(chunks)),
        key=lambda k: (-sum(chunks[k].count(w) for w in ASR_DIM_KEYWORDS), k),
    )
    picked: list[int] = []
    total = 0
    for k in scored:
        if total + len(chunks[k]) > budget:
            continue
        picked.append(k)
        total += len(chunks[k])
        if total >= budget - window:
            break
    picked.sort()
    return "…".join(chunks[k] for k in picked)



@dataclass
class Shoe:
    id: str
    brand: str
    model: str
    price_low: int
    price_high: int
    status: str = "seed_unverified"
    release_window: str = "近 12 个月在售或仍在售"
    attributes: dict = field(default_factory=dict)
    evidence_count: int = 0


@dataclass
class Evidence:
    id: str
    shoe_id: str
    platform: str  # 虎扑 / B站 / 识货 / 抖音
    url: str
    published_at: str  # YYYY-MM
    snippet: str
    dimensions: list[str] = field(default_factory=list)
    sentiment: str = "neutral"  # positive / neutral / negative


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_json(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")


def shoes_as_dicts(shoes: list[Shoe]) -> list[dict]:
    return [asdict(s) for s in shoes]


# 采集/入库共用的来源质量闸门：这些内容不是“作者本人的实战测评”
FAKE_SHOE_MARKERS = ("纯原", "灭世", "莆田", "公司级", "真标", "对标市场", "不杀猪")
# 假鞋档口常用暗号（标题里出现即判为假鞋广告；统一小写，比较时标题也转小写）
REPLICA_MARKERS = ("h12", "star版本", "star.s", "dk made", "市面两家")
# 作者名里的档口信号（假鞋卖家常把“纯原/终端/档口/star”写在昵称里）
FAKE_AUTHOR_MARKERS = ("纯原", "灭世", "莆田", "公司级", "真标", "终端", "档口", "货源", "复刻", "star")
NEWS_MARKERS = ("谍照", "曝光", "上脚图辑", "发售消息", "球鞋情报", "官宣", "即将发售", "发售")
REVIEW_WORDS = ("测评", "评测", "长测", "拆解", "体验", "开箱", "脚感", "上脚感受")
# 第一手上脚信号：新闻稿正文不会有这些词（配置名词如“稳定片/支撑”不算）。
# 注意不能放“实战/脚感/感受”这类泛词——发售稿也会写“提升实战抓地”“值得期待”，
# 会把纯配置推测当成作者上脚（xtep-02 游云5 即因此混过闸门）。只认第一人称/试穿动作。
HANDS_ON_WORDS = ("穿过", "穿了", "上脚感受", "打球", "长测", "实测", "亲测", "打了", "入手后")
REPOST_MARKERS = ("搬运", "转载", "译自", "本文转于", "原地址", "weartesters", "weartester")
# 外网测评汇总：作者本人没穿过，只是把 YouTube/外网测评总结一遍 → 逐字引文失去意义
AGGREGATOR_RE = re.compile(r"(外网|油管|youtube)[^。]{0,24}(测评|评测|视频)", re.I)
AGGREGATOR_SUMMARY_WORDS = ("总结", "汇总", "整理", "搬运", "翻译", "转述")
# 假鞋批次暗号：标题/作者里出现即判为假鞋内容（h12/vf/gx 不会出现在正代球鞋名里；
# star 需带批次语境，避免误伤 "ALL-STAR" 这类配色名）
REPLICA_CODE_RE = re.compile(r"(?<![a-z])(h12|vf|gx)(?![a-z])", re.I)
REPLICA_STAR_RE = re.compile(r"(?<![a-z])star(?![a-z])", re.I)
REPLICA_STAR_CONTEXT = ("双气垫", "模具", "批次", "版本", "市面", "档口")
PROMO_MARKERS = ("唯品会", "限时清仓", "手慢无", "正品现货", "新人折上", "券后", "立减", "下单")
PROMO_LINKS = ("b23.tv/mall", "mall.bilibili.com")
# B 站带货视频的固定简介/昵称话术，以及带尺码的商品页标题（都不是作者本人的实战测评）
PROMO_PHRASES = ("精选好物", "好物分享", "好物推荐")
SHOPPING_TITLE_RE = re.compile(r"\d{2}\s*码")
# 商品页标题常以「配色【…】 42」结尾：尺码 + 配色括号同时出现才判为商品页
SHOPPING_SIZE_TAIL_RE = re.compile(r"\s(?:3[5-9]|4[0-8])$")
# 商品页标题的另一种形态：「篮球鞋 + 战靴 + 低帮/薄底/运动鞋」这类货架文案堆叠
# （实测 1187 条已有测评标题中 0 命中）
SHOPPING_SHELF_RE = re.compile(r"篮球鞋.*战靴")
SHOPPING_SHELF_WORDS = ("低帮", "薄底", "运动鞋", "高帮")
# 假鞋对比/鉴定内容：正文主体是仿鞋批次而不是这双鞋的实战表现
REPLICA_COMPARE_RE = re.compile(r"真假(对比|细节对比|鉴定)")
# 抽奖/赠品导流：真实测评不会在正文里搞「揪 N 位送同款」
GIVEAWAY_RE = re.compile(r"(送同款|免费送|送福利|揪\s*\d*\s*[位个名]|抽奖)")
# AI 生成的营销模板笔记：固定栏目名 + 互动引导，正文不是作者本人的实战记录
AI_TEMPLATE_MARKERS = ("硬核实测干货", "真心话提醒", "互动环节", "👇")
AI_TEMPLATE_MIN_HITS = 2
# 识货上的批量生成账号：该账号的笔记是 AI 模板 + 抽奖导流（已由 GIVEAWAY_RE 拦下），
# 同账号其余笔记同样不是作者本人的实战记录，整号不进语料。昵称转小写后精确匹配。
BLOCKED_AUTHORS = ("识货ae198",)


# B 站商品视频的自动评论固定以「今日推荐：」开头（测评人自己贴的购买链接不是这个形态，
# 因此不能用「评论里有商品链接」判带货——鞋道馆等真实测评也会挂链接）
MALL_COMMENT_RE = re.compile(r"^今日推荐[:：]")


def is_low_quality_source(title: str, text: str, author: str = "", comments: str = "") -> str | None:
    """返回拒绝原因；None 表示可收录。

    只看标题、作者名与作者自己的正文：真实测评的正文里也会提到“曝光/谍照”，
    评论区也会贴购买链接，扫全文会误伤。
    comments 只在「评论以『今日推荐：』开头」时参与判断——那是 B 站商品视频的自动评论。
    """
    title = title or ""
    text = text or ""
    author = author or ""
    comments = comments or ""
    low_title = title.lower()
    low_text = text.lower()
    low_author = author.lower()

    if any(m in low_title for m in FAKE_SHOE_MARKERS) or any(m in low_title for m in REPLICA_MARKERS):
        return "fake_shoe_ad"
    if any(m in low_author for m in FAKE_AUTHOR_MARKERS):
        return "fake_shoe_ad"
    if low_author in BLOCKED_AUTHORS:
        return "ai_template"
    if REPLICA_CODE_RE.search(title) or REPLICA_CODE_RE.search(author):
        return "fake_shoe_ad"
    if REPLICA_STAR_RE.search(title) and any(w in title for w in REPLICA_STAR_CONTEXT):
        return "fake_shoe_ad"
    # 新闻稿：标题带谍照/曝光/发售等词，标题与正文都没有任何测评/第一手上脚信号
    if (
        any(m in low_title for m in NEWS_MARKERS)
        and not any(w in title for w in REVIEW_WORDS)
        and not any(w in text for w in HANDS_ON_WORDS)
    ):
        return "news_not_review"
    if any(m in low_text for m in REPOST_MARKERS):
        return "repost"
    if AGGREGATOR_RE.search(text) and any(w in text for w in AGGREGATOR_SUMMARY_WORDS):
        return "aggregator"
    # 外网视频搬运：正文本身就是一条 YouTube 链接
    if "youtube.com" in low_text and len(text.strip()) < 80:
        return "repost"
    if any(link in low_text for link in PROMO_LINKS):
        return "promo"
    if any(p in low_text for p in PROMO_PHRASES) or any(p in low_author for p in PROMO_PHRASES):
        return "promo"
    if SHOPPING_TITLE_RE.search(title) or (SHOPPING_SIZE_TAIL_RE.search(title) and "【" in title):
        return "shopping_listing"
    if SHOPPING_SHELF_RE.search(title) and any(w in title for w in SHOPPING_SHELF_WORDS):
        return "shopping_listing"
    if REPLICA_COMPARE_RE.search(title):
        return "fake_shoe_ad"
    if GIVEAWAY_RE.search(text) or GIVEAWAY_RE.search(title):
        return "promo"
    if sum(1 for m in AI_TEMPLATE_MARKERS if m in text) >= AI_TEMPLATE_MIN_HITS:
        return "ai_template"
    for line in comments.split("\n"):
        if MALL_COMMENT_RE.match(line.strip()):
            return "mall_video"
    if sum(1 for m in PROMO_MARKERS if m in low_text) >= 2:
        return "promo"
    return None
