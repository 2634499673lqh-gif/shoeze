"""ShoeZe 数据结构与通用工具（M1，stdlib only）。"""

from __future__ import annotations

import json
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
