"""抓取测评原文：视频简介+热评（含置顶/课代表总结）、专栏全文。

输出 data/review-texts.jsonl（按 url 去重，可断点续跑）。
B站 AI 总结接口需登录签名（-403），不可用；以置顶/热评中的总结代替。
用法：python3 scripts/enrich_reviews.py --shoes anta-14,nike-21 | --all
"""

from __future__ import annotations

import argparse
import html
import http.cookiejar
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "review-texts.jsonl"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
DELAY = 1.6
SUMMARY_HINTS = ("总结", "课代表", "优点", "缺点", "总结一下", "一句话")


class Session:
    def __init__(self) -> None:
        self.refresh()

    def refresh(self) -> None:
        jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        self.op.addheaders = [("User-Agent", UA), ("Referer", "https://www.bilibili.com/")]
        self.op.open("https://www.bilibili.com/", timeout=15).read()

    def get_json(self, url: str) -> dict:
        for attempt in range(3):
            try:
                with self.op.open(url, timeout=15) as r:
                    payload = json.load(r)
                code = payload.get("code")
                if code == 0:
                    return payload["data"]
                if code in (-412, -509):
                    raise RuntimeError(f"risk code={code}")
                raise RuntimeError(f"api code={code}")
            except Exception as e:
                if attempt == 2:
                    raise
                time.sleep(8 * (attempt + 1))
                try:
                    self.refresh()
                except Exception:
                    pass
        raise RuntimeError("unreachable")


def strip_tags(s: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def pick_comments(reply_data: dict) -> list[dict]:
    reps = (reply_data.get("top_replies") or []) + (reply_data.get("replies") or [])
    seen: set[int] = set()
    cand = []
    for r in reps:
        rid = r.get("rpid")
        if rid in seen:
            continue
        seen.add(rid)
        msg = r.get("content", {}).get("message", "")
        if len(msg) < 15:
            continue
        cand.append({"like": r.get("like", 0), "text": msg[:300]})
    # 课代表/总结类优先，其余按赞数
    cand.sort(key=lambda c: (any(h in c["text"] for h in SUMMARY_HINTS), c["like"]), reverse=True)
    return [{"like": c["like"], "text": c["text"]} for c in cand[:10]]


def fetch_video(s: Session, url: str, shoe_id: str) -> dict:
    bvid = url.rstrip("/").split("/")[-1]
    v = s.get_json(f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}")
    time.sleep(DELAY)
    aid = v["aid"]
    comments: list[dict] = []
    try:
        rd = s.get_json(f"https://api.bilibili.com/x/v2/reply?type=1&oid={aid}&sort=2&ps=20")
        comments = pick_comments(rd)
    except Exception:
        comments = []
    return {
        "url": url, "shoe_id": shoe_id, "kind": "video", "ok": True,
        "title": v.get("title", ""), "desc": (v.get("desc") or "")[:400],
        "up_mid": v.get("owner", {}).get("mid"), "up_name": v.get("owner", {}).get("name", ""),
        "play": v.get("stat", {}).get("view", 0), "comments": comments,
        "fetched_at": time.strftime("%Y-%m-%d %H:%M"),
    }


def article_body(content: str) -> str:
    """专栏正文：可能是 HTML，也可能是富文本编辑器导出的 {"ops":[{"insert":...}]} JSON。"""
    raw = content or ""
    if raw.lstrip().startswith("{"):
        try:
            ops = json.loads(raw).get("ops") or []
            raw = "".join(o.get("insert") for o in ops if isinstance(o.get("insert"), str))
        except json.JSONDecodeError:
            pass
    return strip_tags(raw)


def fetch_article(s: Session, url: str, shoe_id: str) -> dict:
    cvid = url.rstrip("/").split("/")[-1].lstrip("cv")
    d = s.get_json(f"https://api.bilibili.com/x/article/view?id={cvid}&mobi_app=web")
    body = article_body(d.get("content") or "")[:2500]
    if not body:
        # 频率限制/风控会返回 code=0 但没有正文；标记为失败以便下次重试，而不是留一条空记录
        raise RuntimeError("empty article body")
    return {
        "url": url, "shoe_id": shoe_id, "kind": "article", "ok": True,
        "title": d.get("title", ""), "desc": body,
        "up_mid": d.get("author", {}).get("mid"), "up_name": d.get("author", {}).get("name", ""),
        "play": d.get("stats", {}).get("view", 0), "comments": [],
        "fetched_at": time.strftime("%Y-%m-%d %H:%M"),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", default="")
    ap.add_argument("--all", action="store_true")
    args = ap.parse_args()

    tasks: list[tuple[str, str, str]] = []  # (url, shoe_id, kind)
    for fname, kind in (("evidence.real.jsonl", "video"), ("evidence.articles.jsonl", "article")):
        for line in (DATA / fname).read_text(encoding="utf-8").splitlines():
            if line.strip():
                e = json.loads(line)
                tasks.append((e["url"], e["shoe_id"], kind))
    if args.shoes:
        want = set(args.shoes.split(","))
        tasks = [t for t in tasks if t[1] in want]
    elif not args.all:
        raise SystemExit("需要 --shoes 或 --all")

    done: set[str] = set()
    latest: dict[str, dict] = {}
    if OUT.exists():
        for line in OUT.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                if r.get("url"):
                    latest[r["url"]] = r
        for url, r in latest.items():
            if not r.get("ok"):
                continue
            # 专栏空正文（风控残留）或未解析的富文本 JSON 都视为未完成，下次重试
            desc = (r.get("desc") or "").strip()
            if r.get("kind") == "article" and (not desc or desc.startswith('{"ops"')):
                continue
            done.add(url)
    todo = [u for u in dict.fromkeys(t[0] for t in tasks) if u not in done]
    meta = {t[0]: t for t in tasks}
    print(f"tasks={len(tasks)} cached={len(done)} todo={len(todo)}")

    s = Session()
    ok = fail = 0
    with OUT.open("a", encoding="utf-8") as f:
        for i, url in enumerate(todo):
            _, shoe_id, kind = meta[url]
            try:
                rec = fetch_video(s, url, shoe_id) if kind == "video" else fetch_article(s, url, shoe_id)
                ok += 1
            except Exception as e:
                rec = {"url": url, "shoe_id": shoe_id, "kind": kind, "ok": False, "error": str(e)[:120]}
                fail += 1
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            f.flush()
            if (i + 1) % 20 == 0:
                print(f"[{i+1}/{len(todo)}] ok={ok} fail={fail}", flush=True)
            time.sleep(DELAY)
    print(f"DONE ok={ok} fail={fail}")


if __name__ == "__main__":
    main()