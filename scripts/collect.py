"""采集：低频、仅存摘要与链接。

--mock          生成占位证据（管线自检）
--real bilibili 真实采集 B 站测评视频（标题/简介摘要 + 真实链接），规则抽取维度/情感
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from models import DATA_DIR, load_json

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
DELAY_S = 1.5  # 低频：每鞋一次搜索请求

DIM_KEYWORDS = {
    "缓震": ["缓震", "zoom", "气垫", "䨻", "bounce", "缓震"],
    "包裹": ["包裹", "贴合", "鞋面"],
    "轻量": ["轻量", "轻", "重量"],
    "耐磨": ["耐磨", "水泥", "外场", "橡胶"],
    "透气": ["透气", "闷脚"],
    "支撑": ["支撑", "抗扭", "碳板"],
    "抓地": ["抓地", "防滑", "纹路"],
    "颜值": ["颜值", "配色", "外观"],
}
POS_WORDS = ["真香", "神鞋", "顶级", "推荐", "惊喜", "天花板", "值得", "好评", "强", "稳"]
NEG_WORDS = ["踩雷", "别买", "失望", "翻车", "劝退", "槽点", "差评", "拉胯", "不行"]


def strip_tags(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()


class SourceAdapter:
    name: str = "base"

    def fetch(self, query: str, limit: int = 10) -> list[dict]:
        raise NotImplementedError(f"{self.name} 适配器尚未实现")


class BilibiliAdapter(SourceAdapter):
    name = "bilibili"

    def __init__(self) -> None:
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.opener.addheaders = [("User-Agent", UA), ("Referer", "https://search.bilibili.com/")]
        # 先访问首页拿 buvid cookie，规避搜索风控
        self.opener.open("https://www.bilibili.com/", timeout=15).read()

    def fetch(self, query: str, limit: int = 10) -> list[dict]:
        url = (
            "https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword="
            + urllib.parse.quote(query)
            + "&page=1"
        )
        with self.opener.open(url, timeout=15) as r:
            payload = json.load(r)
        if payload.get("code") != 0:
            raise RuntimeError(f"bilibili code={payload.get('code')}")
        out = []
        for v in (payload.get("data", {}).get("result") or [])[:limit]:
            pub = datetime.fromtimestamp(v.get("pubdate", 0), tz=timezone.utc).strftime("%Y-%m")
            out.append(
                {
                    "platform": "B站",
                    "url": f"https://www.bilibili.com/video/{v.get('bvid', '')}",
                    "published_at": pub,
                    "title": strip_tags(v.get("title", "")),
                    "snippet": strip_tags(v.get("description", ""))[:200] or strip_tags(v.get("title", "")),
                    "play": v.get("play", 0),
                }
            )
        return out


class HupuAdapter(SourceAdapter):
    name = "hupu"


class ShihuoAdapter(SourceAdapter):
    name = "shihuo"


ADAPTERS = {a.name: a for a in (HupuAdapter(), BilibiliAdapter(), ShihuoAdapter())}


def rule_extract(text: str) -> tuple[list[str], str]:
    dims = [zh for zh, kws in DIM_KEYWORDS.items() if any(k in text.lower() for k in kws)]
    pos = sum(w in text for w in POS_WORDS)
    neg = sum(w in text for w in NEG_WORDS)
    sentiment = "positive" if pos > neg else ("negative" if neg > pos else "neutral")
    return dims or ["综合"], sentiment


def real_collect(source: str, limit_per_shoe: int = 8, max_shoes: int = 0) -> None:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    if max_shoes:
        shoes = shoes[:max_shoes]
    all_keys = [s["model"].replace(" ", "") for s in load_json(DATA_DIR / "shoes.seed.json")["shoes"]]
    adapter = ADAPTERS[source]
    records: list[dict] = []
    ok = fail = 0
    for i, shoe in enumerate(shoes):
        query = f"{shoe['brand']} {shoe['model']} 测评"
        try:
            videos = adapter.fetch(query, limit=limit_per_shoe * 2)
        except Exception as e:  # 风控/网络：跳过该鞋，保留 Mock
            fail += 1
            print(f"[{i+1}/{len(shoes)}] {shoe['id']} FAIL {e}")
            time.sleep(DELAY_S * 2)
            continue
        # 相关性过滤：标题须含本型号；品牌+测评词兜底仅当标题不含其他型号（防串鞋）
        key = shoe["model"].replace(" ", "")
        brand = shoe["brand"]
        other_keys = [k for k in all_keys if k != key]
        videos = [
            v
            for v in videos
            if key in v["title"].replace(" ", "")
            or (
                brand in v["title"]
                and any(w in v["title"] for w in ("测评", "实战", "开箱", "长测"))
                and not any(k in v["title"].replace(" ", "") for k in other_keys)
            )
        ][:limit_per_shoe]
        if not videos:
            fail += 1
            print(f"[{i+1}/{len(shoes)}] {shoe['id']} NO_MATCH")
            time.sleep(DELAY_S)
            continue
        for j, v in enumerate(videos):
            text = f"{v['title']} {v['snippet']}"
            dims, sentiment = rule_extract(text)
            records.append(
                {
                    "id": f"{shoe['id']}-real{j:02d}",
                    "shoe_id": shoe["id"],
                    "platform": v["platform"],
                    "url": v["url"],
                    "published_at": v["published_at"],
                    "snippet": f"{v['title']}｜{v['snippet']}"[:240],
                    "dimensions": dims,
                    "sentiment": sentiment,
                    "mock": False,
                }
            )
        ok += 1
        if (i + 1) % 10 == 0:
            print(f"[{i+1}/{len(shoes)}] ok={ok} fail={fail} evidence={len(records)}")
        time.sleep(DELAY_S)

    path = DATA_DIR / "evidence.real.jsonl"
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records), encoding="utf-8")
    print(f"wrote {path.name}: {len(records)} real evidences, shoes ok={ok} fail={fail}")


def main() -> None:
    parser = argparse.ArgumentParser(description="ShoeZe 采集")
    parser.add_argument("--mock", action="store_true", help="生成 Mock 证据（管线自检）")
    parser.add_argument("--real", action="store_true", help="真实采集")
    parser.add_argument("--source", choices=sorted(ADAPTERS), default="bilibili")
    parser.add_argument("--max-shoes", type=int, default=0, help="只采集前 N 双（试跑）")
    args = parser.parse_args()

    if args.mock:
        from make_mock_evidence import main as mock_main

        mock_main()
        return
    if args.real:
        real_collect(args.source, max_shoes=args.max_shoes)
        return
    print("请使用 --mock 或 --real。")


if __name__ == "__main__":
    main()