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


def load_aliases() -> dict:
    p = DATA_DIR / "sources" / "shoe-aliases.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def keys_for(shoe: dict, aliases: dict) -> list[str]:
    """型号 + 别名，统一去空格小写，供标题/正文匹配。"""
    raw = [shoe["model"], *(aliases.get(shoe["id"], {}).get("any") or [])]
    out = [re.sub(r"[\s.\-·—]", "", r).lower() for r in raw]
    return [k for k in dict.fromkeys(out) if k]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-shoes", type=int, default=0)
    ap.add_argument("--shoes", default="", help="只采指定鞋 id（逗号分隔）")
    ap.add_argument("--per-shoe", type=int, default=3)
    args = ap.parse_args()

    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    if args.shoes:
        want = set(args.shoes.split(","))
        shoes = [s for s in shoes if s["id"] in want]
    if args.max_shoes:
        shoes = shoes[: args.max_shoes]
    aliases = load_aliases()
    known = {
        json.loads(line)["url"]
        for line in (DATA_DIR / "evidence.articles.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    } if (DATA_DIR / "evidence.articles.jsonl").exists() else set()
    op = make_opener()
    out: list[dict] = []
    ok = fail = 0
    for i, shoe in enumerate(shoes):
        keys = keys_for(shoe, aliases)
        queries = [f"{shoe['model']} 测评"] + [f"{a} 实战" for a in (aliases.get(shoe["id"], {}).get("any") or [])[:2]]
        results: list[dict] = []
        for query in queries:
            try:
                url = (
                    "https://api.bilibili.com/x/web-interface/search/type?search_type=article&keyword="
                    + urllib.parse.quote(query)
                    + "&page=1"
                )
                with op.open(url, timeout=15) as r:
                    payload = json.load(r)
                results += (payload.get("data", {}).get("result") or [])[:10]
            except Exception as e:
                print(f"[{i+1}/{len(shoes)}] {shoe['id']} SEARCH_FAIL {query}: {e}")
                time.sleep(2)
            time.sleep(1.2)
        if not results:
            fail += 1
            continue
        REVIEW_WORDS = ("测评", "实战", "脚感", "上脚", "长测", "拆解", "开箱", "体验", "评测", "感受")
        picked = [
            a
            for a in results
            if any(k in re.sub(r"[\s.\-·—]", "", strip_tags(a.get("title", ""))).lower() for k in keys)
            and any(w in strip_tags(a.get("title", "")) for w in REVIEW_WORDS)
        ][: args.per_shoe]
        if not picked:
            fail += 1
            time.sleep(1.2)
            continue
        for j, a in enumerate(picked):
            cv = str(a.get("id", ""))
            aurl = f"https://www.bilibili.com/read/cv{cv}"
            if aurl in known:
                continue
            try:
                text = article_text(op, cv)
            except Exception:
                text = strip_tags(a.get("desc", ""))
            text = re.sub(r"\s+", " ", text).strip()
            if len(text) < 40:
                text = strip_tags(a.get("desc", "")) or strip_tags(a.get("title", ""))
            # 标题已过滤新闻稿；正文再验证：含本型号（或别名）+ 测评动词
            flat = re.sub(r"[\s.\-·—]", "", text).lower()
            if not any(k in flat for k in keys) or not any(w in text for w in REVIEW_WORDS):
                continue
            known.add(aurl)
            dims, sentiment = rule_extract(text)
            out.append(
                {
                    "id": f"{shoe['id']}-art{cv[-4:]}{j}",
                    "shoe_id": shoe["id"],
                    "platform": "B站·专栏",
                    "url": aurl,
                    "published_at": time.strftime("%Y-%m", time.gmtime(a.get("pub_time", 0) or 0)),
                    "snippet": f"{strip_tags(a.get('title', ''))}｜{text}"[:600],
                    "dimensions": dims,
                    "sentiment": sentiment,
                    "mock": False,
                }
            )
            time.sleep(1.2)
        ok += 1
        print(f"[{i+1}/{len(shoes)}] {shoe['id']} articles+{len(picked)}")
        time.sleep(1.2)

    path = DATA_DIR / "evidence.articles.jsonl"
    old = []
    if path.exists():
        old = [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
    merged = old + [r for r in out if r["url"] not in {o["url"] for o in old}]
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in merged), encoding="utf-8")
    print(f"wrote {path.name}: +{len(merged) - len(old)} new, {len(merged)} total; shoes ok={ok} fail={fail}")


if __name__ == "__main__":
    main()