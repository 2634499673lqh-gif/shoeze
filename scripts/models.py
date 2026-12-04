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
# 第一手上脚信号：新闻稿正文不会有这些词（配置名词如“稳定片/支撑”不算）
HANDS_ON_WORDS = ("实战", "穿过", "上脚感受", "打球", "长测", "实测", "穿了", "脚感", "感受")
REPOST_MARKERS = ("搬运", "转载", "译自", "本文转于", "原地址", "weartesters", "weartester")
# 外网测评汇总：作者本人没穿过，只是把 YouTube/外网测评总结一遍 → 逐字引文失去意义
AGGREGATOR_RE = re.compile(r"(外网|油管|youtube)[^。]{0,24}(测评|评测|视频)", re.I)
AGGREGATOR_SUMMARY_WORDS = ("总结", "汇总", "整理", "搬运", "翻译", "转述")
PROMO_MARKERS = ("唯品会", "限时清仓", "手慢无", "正品现货", "新人折上", "券后", "立减", "下单")
PROMO_LINKS = ("b23.tv/mall", "mall.bilibili.com")


def is_low_quality_source(title: str, text: str, author: str = "") -> str | None:
    """返回拒绝原因；None 表示可收录。

    只看标题、作者名与作者自己的正文：真实测评的正文里也会提到“曝光/谍照”，
    评论区也会贴购买链接，扫全文会误伤。
    """
    title = title or ""
    text = text or ""
    author = author or ""
    low_title = title.lower()
    low_text = text.lower()
    low_author = author.lower()

    if any(m in low_title for m in FAKE_SHOE_MARKERS) or any(m in low_title for m in REPLICA_MARKERS):
        return "fake_shoe_ad"
    if any(m in low_author for m in FAKE_AUTHOR_MARKERS):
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
    if sum(1 for m in PROMO_MARKERS if m in low_text) >= 2:
        return "promo"
    return None
