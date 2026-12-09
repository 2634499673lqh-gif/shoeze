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

# 型号别名（标题匹配用）与搜索词改写（中文昵称搜索命中率更高）
ALIASES = {
    "KAI 1": ["欧文1", "kai1"],
    "KAI 2": ["欧文2", "kai2"],
    "Harden Vol. 9": ["哈登9", "harden9"],
    "Dame X": ["利拉德10", "damex"],
    "Book 2": ["布克2", "book2"],
    "G.T. Cut 4": ["cut4", "gtcut4"],
    "AE 2": ["ae2", "爱德华兹2"],
    "Curry 13": ["库里13", "curry13"],
    "Fox 1": ["fox1", "福克斯1"],
    "808 4": ["8084", "808四代"],
    "BIG3 6.0": ["big36", "big3六代"],
    "锋刺RISE 3.0": ["锋刺rise3", "rise3.0"],
    "态极闪现6": ["闪现6"],
    "维金斯1": ["维金斯一代", "aw1"],
    "Kobe 3 Protro": ["科比3", "kobe3", "zk3"],
    "Kobe 3 Low Protro": ["科比3", "kobe3", "zk3", "科比3low"],
    "Kobe 4 Protro": ["科比4", "kobe4", "zk4"],
    "Kobe 5 Protro": ["科比5", "kobe5", "zk5"],
    "Kobe 6 Protro": ["科比6", "kobe6", "zk6"],
    "Kobe 8 Protro": ["科比8", "kobe8", "zk8"],
    "Kobe 9 Protro": ["科比9", "kobe9", "zk9"],
    "KD 14": ["杜兰特14", "kd14"],
    "Kyrie 7": ["欧文7", "kyrie7"],
    "Kyrie 8": ["欧文8", "kyrie8"],
    "Air Jordan 38": ["aj38", "乔丹38"],
    "Harden Vol. 5": ["哈登5", "harden5"],
    "Dame 6": ["利拉德6", "dame6"],
    "Trae Young 1": ["特雷杨1", "吹杨1", "traeyoung1"],
    "Don Issue 3": ["米切尔3", "donissue3"],
    "Don Issue 4": ["米切尔4", "donissue4"],
    "Curry 8": ["库里8", "curry8"],
    "Curry 7": ["库里7", "curry7"],
    "Curry 4 Flotro": ["库里4", "curry4", "flotro"],
    "Embiid 1": ["恩比德1", "embiid1"],
    "海沃德3": ["gh3", "海沃德三代"],
    "驭帅13䨻": ["驭帅13"],
    "BIG3 3.0": ["big33", "big3三代"],
    "态极闪现3": ["闪现3"],
    "态极大三角2": ["大三角2"],
    "维金斯2": ["aw2", "维金斯二代"],
    "锋刺6 Pro": ["锋刺6pro", "锋刺6.0pro"],
    "林书豪3": ["jlin3", "林书豪3代"],
    "逆天2": ["逆天2代", "逆天二代"],
    "毒牙3.0": ["毒牙3", "毒牙三代"],
}
QUERY_OVERRIDE = {
    "KAI 1": "安踏 欧文1 测评",
    "KAI 2": "安踏 欧文2 测评",
    "Harden Vol. 9": "adidas 哈登9 测评",
    "Dame X": "adidas 利拉德10 测评",
    "Book 2": "耐克 布克2 测评",
    "G.T. Cut 4": "耐克 cut4 测评",
    "AE 2": "adidas AE2 测评",
    "锋刺RISE 3.0": "中乔 锋刺rise3 测评",
    "锋刺6 Pro": "中乔 锋刺6pro 测评",
    "Kobe 3 Protro": "科比3 Protro 实战测评",
    "Kobe 4 Protro": "科比4 Protro 实战测评",
    "Kobe 5 Protro": "科比5 Protro 实战测评",
    "Kobe 6 Protro": "科比6 Protro 实战测评",
    "Kobe 8 Protro": "科比8 Protro 实战测评",
    "Kobe 9 Protro": "科比9 Protro 实战测评",
    "Kyrie 7": "耐克 欧文7 测评",
    "Kyrie 8": "耐克 欧文8 测评",
    "Air Jordan 38": "aj38 实战测评",
    "Don Issue 3": "adidas 米切尔3 测评",
    "Don Issue 4": "adidas 米切尔4 测评",
    "Embiid 1": "恩比德1 测评",
    "Curry 4 Flotro": "库里4 Flotro 测评",
    "Trae Young 1": "adidas 特雷杨1 测评",
    "Harden Vol. 5": "adidas 哈登5 测评",
    "Dame 6": "adidas 利拉德6 测评",
    "林书豪3": "特步 林书豪3 测评",
    "逆天2": "特步 逆天2 测评",
    "毒牙3.0": "中乔 毒牙3 测评",
    "BIG3 3.0": "361 big3 3.0 测评",
    "AG2": "ag2 实战测评",
    "禅3": "361 禅3 测评",
    "AG5": "361 ag5 实战",
}


def norm(s: str) -> str:
    return re.sub(r"[\s.\-·—]", "", s or "").lower()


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

    def fetch(self, query: str, limit: int = 10, page: int = 1) -> list[dict]:
        url = (
            "https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword="
            + urllib.parse.quote(query)
            + f"&page={page}"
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
    adapter = ADAPTERS[source]
    records: list[dict] = []
    ok = fail = 0
    for i, shoe in enumerate(shoes):
        query = QUERY_OVERRIDE.get(shoe["model"], f"{shoe['brand']} {shoe['model']} 测评")
        try:
            videos = adapter.fetch(query, limit=limit_per_shoe * 2)
        except Exception as e:  # 风控/网络：跳过该鞋，保留 Mock
            fail += 1
            print(f"[{i+1}/{len(shoes)}] {shoe['id']} FAIL {e}")
            time.sleep(DELAY_S * 2)
            continue
        # 相关性过滤：标题必须含本型号（去空格），宁可少采不可串鞋
        keys = [norm(shoe["model"])] + [norm(a) for a in ALIASES.get(shoe["model"], [])]
        videos = [v for v in videos if any(k in norm(v["title"]) for k in keys)][:limit_per_shoe]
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