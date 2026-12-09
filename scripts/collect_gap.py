"""补采：针对真实证据 <5 条的鞋，用多别名变体补 B 站视频 + 虎扑长帖。

别名归一化：去空格/点/横线后小写比对（G.T. Jump 2 → gtjump2）。
去重：跳过已采集 URL；结果追加进 evidence.real.jsonl / evidence.hupu.jsonl。
"""

from __future__ import annotations

import json
import re
import sqlite3
import time

from collect import ALIASES, QUERY_OVERRIDE, BilibiliAdapter, rule_extract, strip_tags
from collect_hupu import TITLE_WORDS, post_body, search_posts
from models import DATA_DIR, is_low_quality_source, load_json

REVIEW_WORDS = ("测评", "实战", "脚感", "上脚", "长测", "拆解", "开箱", "体验", "评测", "感受", "口碑", "对比")


def norm(s: str) -> str:
    return re.sub(r"[\s.\-·—]", "", s or "").lower()


# 手工别名：常见中文昵称 / 去品牌前缀写法
EXTRA = {
    "态极无双": ["无双", "态极无双", "匹克无双"],
    "态极轻灵3.0": ["轻灵3", "轻灵3.0", "轻灵三代", "轻灵"],
    "态极将军": ["将军", "态极将军", "将军大三角"],
    "Trae Young 2": ["特雷杨2", "吹杨2"],
    "Trae Young 1": ["特雷杨1", "吹杨1"],
    "G.T. Jump 2": ["gt jump2"],
    "G.T. Cut 3": ["gt cut3"],
    "G.T. Hustle 2": ["gt hustle2"],
    "态极闪现5": ["闪现5"],
    "态极闪现4": ["闪现4"],
    "态极大三角4": ["大三角4"],
    "水泥泡泡5": ["泡泡5"],
    "HOVR Splash 4": ["splash4"],
    "HOVR Splash 3": ["splash3"],
    "HOVR Havoc 5": ["havoc5"],
    "BIG3 5.0 Pro": ["big3五代pro", "big3 5.0pro"],
    "BIG3 4.0 Pro": ["big3四代pro", "big3 4.0pro"],
    "BIG3 3.0 Pro": ["big3三代pro", "big3 3.0pro"],
    "Exhibit Select 2.0": ["exhibit select2"],
    "桀骜2": ["桀骜二代"],
    "桀骜1": ["桀骜一代"],
    "桀骜3": ["桀骜三代"],
    "KAI 1": ["欧文1", "kai1"],
    "KAI 2": ["欧文2", "kai2"],
    "Harden Vol. 9": ["哈登9", "harden9"],
    "Dame X": ["利拉德10", "damex"],
    "Book 2": ["布克2", "book2"],
    "G.T. Cut 4": ["cut4", "gt cut4"],
    "AE 2": ["ae2", "爱德华兹2"],
    "Curry 13": ["库里13", "curry13"],
    "Fox 1": ["fox1", "福克斯1"],
    "808 4": ["8084", "808四代"],
    "BIG3 6.0": ["big36", "big3六代"],
    "锋刺RISE 3.0": ["锋刺rise3", "rise3.0"],
    "态极闪现6": ["闪现6"],
    "维金斯1": ["维金斯一代", "aw1"],
    "KD 18": ["kd18", "杜兰特18"],
    "Ja 3": ["ja3", "莫兰特3"],
    "Sabrina 3": ["sabrina3", "萨布丽娜3"],
    "LeBron 23": ["lebron23", "詹姆斯23"],
    "利刃6": ["利刃六"],
    # 本轮数据质量攻坚：目标鞋的中文昵称/去品牌写法
    "禅5": ["禅五代", "361禅5"],
    "禅3": ["禅三代", "361禅3"],
    "AG2": ["ag2", "ag二代"],
    "BIG3 3.0": ["big3三代", "big33.0"],
    "狂潮4": ["狂潮四代", "shockwave4"],
    "KT10": ["kt10", "汤普森10"],
    "水花6": ["水花六代"],
    "轻狂2": ["轻狂二代"],
    "闪击11": ["闪击十一", "闪击11代"],
    "闪击12": ["闪击十二", "闪击12代"],
    "LeBron 21": ["詹姆斯21", "lbj21", "勒布朗21"],
    "LeBron 22": ["詹姆斯22", "lbj22", "勒布朗22"],
    "KD 15": ["kd15", "杜兰特15"],
    "速鹰2": ["速鹰二代"],
    "态极闪现3": ["闪现3", "闪现三代"],
    "锋刺8": ["锋刺八代"],
    "锋刺7": ["锋刺七代"],
    "磨砺6": ["磨砺六代"],
    "战戟5": ["战戟五代"],
    "Curry 11": ["curry11", "库里11"],
    "游云6": ["游云六代"],
    "游云5": ["游云五代"],
    "游云4": ["游云四代"],
    "游云7": ["游云七代"],
    "逆天2": ["逆天二代"],
    "Freak 5": ["freak5", "字母哥5", "字母哥五代"],
    "Dame 6": ["dame6", "利拉德6"],
    "Harden Vol. 8": ["harden8", "哈登8"],
    "Trae Young 3": ["traeyoung3", "特雷杨3", "吹杨3"],
}


def aliases(model: str) -> list[str]:
    extra = EXTRA.get(model, []) + ALIASES.get(model, [])
    out = [norm(model)] + [norm(a) for a in extra]
    return list(dict.fromkeys(out))


def derivative_terms(shoe_id: str) -> list[str]:
    """data/sources/shoe-aliases.json 里登记的衍生款写法（归一化后用于排除）。"""
    path = DATA_DIR / "sources" / "shoe-aliases.json"
    if not path.exists():
        return []
    rule = json.loads(path.read_text(encoding="utf-8")).get(shoe_id) or {}
    return [norm(t) for t in (rule.get("none") or []) if norm(t)]


def is_derivative(shoe_id: str, *texts: str) -> bool:
    hay = norm(" ".join(t or "" for t in texts))
    return any(t in hay for t in derivative_terms(shoe_id))


def low_shoes() -> list[dict]:
    db = sqlite3.connect(DATA_DIR / "shooze.db")
    counts = dict(
        db.execute("SELECT shoe_id, SUM(CASE WHEN mock=0 THEN 1 ELSE 0 END) FROM evidence GROUP BY shoe_id")
    )
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    return [s for s in shoes if counts.get(s["id"], 0) < 5]


def existing_urls() -> set[str]:
    urls: set[str] = set()
    for name in ("evidence.real.jsonl", "evidence.hupu.jsonl", "evidence.articles.jsonl", "evidence.comments.jsonl"):
        p = DATA_DIR / name
        if p.exists():
            for line in p.read_text(encoding="utf-8").splitlines():
                urls.add(json.loads(line)["url"])
    return urls


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", default="", help="只补指定鞋 id（逗号分隔）")
    ap.add_argument("--hupu-per", type=int, default=2)
    ap.add_argument("--bili-per", type=int, default=4)
    args = ap.parse_args()

    shoes = low_shoes()
    if args.shoes:
        want = set(args.shoes.split(","))
        all_shoes = {s["id"]: s for s in load_json(DATA_DIR / "shoes.seed.json")["shoes"]}
        shoes = [all_shoes[i] for i in want if i in all_shoes]
    seen = existing_urls()
    bili_out: list[dict] = []
    hupu_out: list[dict] = []
    bili = BilibiliAdapter()
    print(f"targets: {len(shoes)} shoes")

    for i, shoe in enumerate(shoes):
        keys = aliases(shoe["model"])
        queries = [QUERY_OVERRIDE.get(shoe["model"], f"{shoe['brand']} {shoe['model']} 测评"), f"{shoe['model']} 实战"]
        extra = EXTRA.get(shoe["model"], []) + ALIASES.get(shoe["model"], [])
        for alias in extra[:3]:
            queries.append(f"{alias} 实战")
        got = 0
        for q in queries:
            # 搜索接口支持翻页（实测 20 条/页，page=2/3 正常）：翻页只为补漏，
            # 命中闸门/别名/衍生款过滤后才入库，不放宽任何收录口径。
            for page in (1, 2, 3):
                if got >= args.bili_per:
                    break
                try:
                    videos = bili.fetch(q, limit=20, page=page)
                except Exception as e:
                    print(f"  {shoe['id']} bili FAIL p{page} {e}")
                    time.sleep(2)
                    break
                if not videos:
                    break
                for v in videos:
                    if v["url"] in seen or got >= args.bili_per:
                        continue
                    title_n = norm(v["title"])
                    if not any(k in title_n for k in keys):
                        continue
                    text = f"{v['title']} {v['snippet']}"
                    if not any(w in text for w in REVIEW_WORDS):
                        continue
                    # 泛化别名（如「无双」「将军」）会命中游戏/卡牌等同名内容：
                    # 只有「含品牌或系列词的强别名」命中时才放行，否则要求正文里出现品牌名。
                    strong = [k for k in keys if norm(shoe["brand"]) in k or "态极" in k]
                    if not any(k in title_n for k in strong) and norm(shoe["brand"]) not in norm(text):
                        continue
                    # 质量闸门：假鞋广告 / 谍照新闻 / 搬运总结 / 带货 一律不收
                    if is_low_quality_source(v["title"], text):
                        continue
                    # 衍生款（Pro/Quick/TD/Lite/X 等）不是正代，不收
                    if is_derivative(shoe["id"], v["title"], v["snippet"]):
                        continue
                    seen.add(v["url"])
                    dims, sentiment = rule_extract(text)
                    bili_out.append(
                        {
                            "id": f"{shoe['id']}-gap{v['url'].rstrip('/').split('/')[-1]}",
                            "shoe_id": shoe["id"],
                            "platform": "B站",
                            "url": v["url"],
                            "published_at": v["published_at"],
                            "snippet": f"{v['title']}｜{v['snippet']}"[:240],
                            "dimensions": dims,
                            "sentiment": sentiment,
                            "mock": False,
                        }
                    )
                    got += 1
                time.sleep(1.5)

        # 虎扑：别名 + 实战/测评
        hgot = 0
        hq = extra[0] if extra else shoe["model"]
        for q in (f"{hq} 实战", f"{hq} 测评"):
            if hgot >= args.hupu_per:
                break
            try:
                results = search_posts(q)
            except Exception:
                time.sleep(1.0)
                continue
            for it in results:
                if hgot >= args.hupu_per:
                    break
                tid = str(it.get("id", ""))
                title = strip_tags(it.get("title") or "")
                url = f"https://m.hupu.com/bbs-share/{tid}.html"
                if url in seen or not any(k in norm(title) for k in keys):
                    continue
                if not any(w in title for w in TITLE_WORDS):
                    continue
                try:
                    body = post_body(tid)
                except Exception:
                    body = strip_tags(it.get("content") or "")
                if len(body) < 40:
                    body = strip_tags(it.get("content") or "")
                if not any(k in norm(body) for k in keys) or not any(
                    w in title or w in body[:800] for w in REVIEW_WORDS
                ):
                    continue
                if is_low_quality_source(title, body):
                    continue
                if is_derivative(shoe["id"], title, body):
                    continue
                seen.add(url)
                dims, sentiment = rule_extract(body[:2000])
                ts = int(it.get("addtime") or 0)
                hupu_out.append(
                    {
                        "id": f"{shoe['id']}-hupu{tid[-6:]}",
                        "shoe_id": shoe["id"],
                        "platform": "虎扑",
                        "url": url,
                        "published_at": time.strftime("%Y-%m", time.gmtime(ts)) if ts else "",
                        "snippet": f"{title}｜{body}"[:600],
                        "dimensions": dims,
                        "sentiment": sentiment,
                        "mock": False,
                    }
                )
                hgot += 1
                time.sleep(1.0)
            time.sleep(1.0)
        print(f"[{i+1}/{len(shoes)}] {shoe['id']} bili+{got} hupu+{hgot}")

    for name, rows in (("evidence.real.jsonl", bili_out), ("evidence.hupu.jsonl", hupu_out)):
        if rows:
            with (DATA_DIR / name).open("a", encoding="utf-8") as f:
                for r in rows:
                    f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"appended: bilibili {len(bili_out)}, hupu {len(hupu_out)}")


if __name__ == "__main__":
    main()