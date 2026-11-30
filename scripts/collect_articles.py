"""博主文字测评层：B 站专栏（read/cv）长文测评。

搜索 search_type=article → 标题含型号才收 → 抓专栏正文前 600 字。
博主 written review 比视频标题信息量大：维度词与情感词都更密集。
"""

from __future__ import annotations

import argparse
import html
import json
import re
import time
import urllib.parse

from collect import UA, rule_extract, strip_tags
from models import DATA_DIR, load_json

import http.cookiejar
import urllib.request


def make_opener():
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", UA), ("Referer", "https://search.bilibili.com/")]
    op.open("https://www.bilibili.com/", timeout=15).read()
    return op


def article_text(op, cv: str) -> str:
    """专栏正文：优先 __INITIAL_STATE__，回退 <p> 段落。"""
    with op.open(f"https://www.bilibili.com/read/cv{cv}/", timeout=15) as r:
        page = r.read().decode("utf-8", "ignore")
    m = re.search(r"window\.__INITIAL_STATE__=(\{.*?\});\(function", page, re.S)
    if m:
        try:
            state = json.loads(m.group(1))
            content = (state.get("readInfo") or {}).get("content") or ""
            if content:
                return html.unescape(strip_tags(content))
        except json.JSONDecodeError:
            pass
    paras = re.findall(r"<p[^>]*>(.*?)</p>", page, re.S)
    return html.unescape(" ".join(strip_tags(p) for p in paras))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-shoes", type=int, default=0)
    args = ap.parse_args()

    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    if args.max_shoes:
        shoes = shoes[: args.max_shoes]
    op = make_opener()
    out: list[dict] = []
    ok = fail = 0
    for i, shoe in enumerate(shoes):
        key = shoe["model"].replace(" ", "")
        query = f"{shoe['model']} 测评"
        try:
            url = (
                "https://api.bilibili.com/x/web-interface/search/type?search_type=article&keyword="
                + urllib.parse.quote(query)
                + "&page=1"
            )
            with op.open(url, timeout=15) as r:
                payload = json.load(r)
            results = (payload.get("data", {}).get("result") or [])[:10]
        except Exception as e:
            fail += 1
            print(f"[{i+1}/{len(shoes)}] {shoe['id']} SEARCH_FAIL {e}")
            time.sleep(2)
            continue
        REVIEW_WORDS = ("测评", "实战", "脚感", "上脚", "长测", "拆解", "开箱", "体验", "评测", "感受")
        picked = [
            a
            for a in results
            if key in strip_tags(a.get("title", "")).replace(" ", "")
            and any(w in strip_tags(a.get("title", "")) for w in REVIEW_WORDS)
        ][:3]
        if not picked:
            fail += 1
            time.sleep(1.2)
            continue
        for j, a in enumerate(picked):
            cv = str(a.get("id", ""))
            try:
                text = article_text(op, cv)
            except Exception:
                text = strip_tags(a.get("desc", ""))
            text = re.sub(r"\s+", " ", text).strip()
            if len(text) < 40:
                text = strip_tags(a.get("desc", "")) or strip_tags(a.get("title", ""))
            # 标题已过滤新闻稿；正文再验证：含本型号（或 wowN 别名）+ 测评动词
            flat = text.replace(" ", "").lower()
            alias = key.lower().replace("韦德之道", "wow")
            if (key not in flat and alias not in flat) or not any(w in text for w in REVIEW_WORDS):
                continue
            dims, sentiment = rule_extract(text)
            out.append(
                {
                    "id": f"{shoe['id']}-art{cv[-4:]}{j}",
                    "shoe_id": shoe["id"],
                    "platform": "B站·专栏",
                    "url": f"https://www.bilibili.com/read/cv{cv}",
                    "published_at": time.strftime("%Y-%m", time.gmtime(a.get("pub_time", 0) or 0)),
                    "snippet": f"{strip_tags(a.get('title', ''))}｜{text}"[:600],
                    "dimensions": dims,
                    "sentiment": sentiment,
                    "mock": False,
                }
            )
            time.sleep(1.2)
        ok += 1
        if (i + 1) % 10 == 0:
            print(f"[{i+1}/{len(shoes)}] ok={ok} fail={fail} articles={len(out)}")
        time.sleep(1.2)

    path = DATA_DIR / "evidence.articles.jsonl"
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out), encoding="utf-8")
    print(f"wrote {path.name}: {len(out)} articles, shoes ok={ok} fail={fail}")


if __name__ == "__main__":
    main()