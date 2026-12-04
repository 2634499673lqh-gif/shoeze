"""虎扑帖子层：运动装备区真实口碑/测评长文。

m.hupu.com/api/v2/search（POST keyword/page/type=all）→ threads 结果
→ 标题含型号过滤 → bbs-share 帖子页 __NEXT_DATA__ 抓主贴全文。
注意：中文「韦德之道」会命中球员实体垂直区，改用 wowN 别名查询。
"""

from __future__ import annotations

import argparse
import json
import re
import time
import urllib.request

from collect import UA, rule_extract, strip_tags
from models import DATA_DIR, load_json

REVIEW_WORDS = ("测评", "实战", "脚感", "上脚", "长测", "拆解", "开箱", "体验", "评测", "感受", "口碑")
TITLE_WORDS = ("测评", "实战", "长测", "拆解", "开箱", "体验", "评测", "上脚", "分享", "感受")


def aliases(model: str) -> list[str]:
    key = model.replace(" ", "").lower()
    out = [key]
    m = re.match(r"韦德之道(\d+)", key)
    if m:
        out.append(f"wow{m.group(1)}")
    return out


def search_posts(keyword: str) -> list[dict]:
    req = urllib.request.Request(
        "https://m.hupu.com/api/v2/search",
        data=json.dumps({"keyword": keyword, "page": 1, "type": "all"}).encode(),
        headers={"User-Agent": UA, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        payload = json.load(r)
    result = (payload.get("data") or {}).get("result") or {}
    return [it for it in (result.get("data") or []) if it.get("display_type") == "threads"]


def post_body(tid: str) -> str:
    req = urllib.request.Request(
        f"https://m.hupu.com/bbs-share/{tid}.html", headers={"User-Agent": UA}
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        page = r.read().decode("utf-8", "ignore")
    m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', page, re.S)
    if not m:
        return ""
    pp = json.loads(m.group(1)).get("props", {}).get("pageProps", {})
    content = ((pp.get("threadInfo") or {}).get("t_detail") or {}).get("content") or ""
    return re.sub(r"\s+", " ", strip_tags(content)).strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-shoes", type=int, default=0)
    ap.add_argument("--shoes", default="", help="只采指定鞋 id（逗号分隔）")
    ap.add_argument("--per-shoe", type=int, default=2)
    args = ap.parse_args()

    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    if args.shoes:
        want = set(args.shoes.split(","))
        shoes = [s for s in shoes if s["id"] in want]
    if args.max_shoes:
        shoes = shoes[: args.max_shoes]
    alias_rules = {}
    alias_path = DATA_DIR / "sources" / "shoe-aliases.json"
    if alias_path.exists():
        alias_rules = json.loads(alias_path.read_text(encoding="utf-8"))
    out_path = DATA_DIR / "evidence.hupu.jsonl"
    known = set()
    if out_path.exists():
        known = {
            json.loads(l)["url"]
            for l in out_path.read_text(encoding="utf-8").splitlines()
            if l.strip()
        }
    out: list[dict] = []
    ok = fail = 0
    for i, shoe in enumerate(shoes):
        keys = aliases(shoe["model"])
        extra = [a for a in (alias_rules.get(shoe["id"], {}).get("any") or [])]
        keys = list(dict.fromkeys(keys + [re.sub(r"[\s.\-·—]", "", a).lower() for a in extra]))
        # 查询词：优先别名（规避球员实体），带测评动词；部分词服务端 400，逐个容错
        queries = [f"{keys[-1]} 实战", f"{keys[0]} 测评"]
        picked: list[dict] = []
        seen: set[str] = set()
        search_ok = False
        for q in queries:
            try:
                results = search_posts(q)
                search_ok = True
            except Exception:
                time.sleep(1.0)
                continue
            for it in results:
                tid = str(it.get("id", ""))
                title = strip_tags(it.get("title") or "")
                flat = re.sub(r"[\s.\-·—]", "", title).lower()
                # 标题含型号 + 测评动词，排除求购/提问/售后帖
                if (
                    tid in seen
                    or not any(k in flat for k in keys)
                    or not any(w in title for w in TITLE_WORDS)
                ):
                    continue
                seen.add(tid)
                picked.append(it)
                if len(picked) >= args.per_shoe:
                    break
            if len(picked) >= args.per_shoe:
                break
            time.sleep(1.0)
        if not search_ok:
            fail += 1
            print(f"[{i+1}/{len(shoes)}] {shoe['id']} SEARCH_FAIL")
            time.sleep(1)
            continue
        if not picked:
            fail += 1
            time.sleep(0.8)
            continue
        got = 0
        for it in picked:
            tid = str(it["id"])
            title = strip_tags(it.get("title") or "")
            url = f"https://m.hupu.com/bbs-share/{tid}.html"
            if url in known:
                continue
            try:
                body = post_body(tid)
            except Exception:
                body = strip_tags(it.get("content") or "")
            if len(body) < 40:
                body = strip_tags(it.get("content") or "")
            flat = re.sub(r"[\s.\-·—]", "", body).lower()
            # 正文含本型号 + 主贴或标题含测评动词，排除求购/闲聊帖
            if not any(k in flat for k in keys) or not any(
                w in title or w in body[:800] for w in REVIEW_WORDS
            ):
                continue
            known.add(url)
            dims, sentiment = rule_extract(body[:2000])
            ts = int(it.get("addtime") or 0)
            out.append(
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
            got += 1
            time.sleep(1.0)
        if got:
            ok += 1
        else:
            fail += 1
        print(f"[{i+1}/{len(shoes)}] {shoe['id']} hupu+{got}")
        time.sleep(0.8)

    old = []
    if out_path.exists():
        old = [json.loads(l) for l in out_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    merged = old + [r for r in out if r["url"] not in {o["url"] for o in old}]
    out_path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in merged), encoding="utf-8")
    print(f"wrote {out_path.name}: +{len(merged) - len(old)} new, {len(merged)} total; shoes ok={ok} fail={fail}")


if __name__ == "__main__":
    main()