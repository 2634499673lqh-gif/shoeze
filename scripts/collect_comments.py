"""评论层采集：对已入库的真实测评视频，抓热评（真实观众反馈）补充情感信号。

标题/简介很少带情感词（195 条里 153 条 neutral），热评才是口碑信号的主要来源。
每条视频：view 接口拿 aid → reply 接口拿热评 top5。低频 1.2s/请求。
"""

from __future__ import annotations

import argparse
import json
import time

from collect import UA, rule_extract
from models import DATA_DIR

import http.cookiejar
import urllib.request


def make_opener():
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", UA), ("Referer", "https://www.bilibili.com/")]
    op.open("https://www.bilibili.com/", timeout=15).read()
    return op


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-videos", type=int, default=0)
    args = ap.parse_args()

    recs = [json.loads(l) for l in (DATA_DIR / "evidence.real.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    videos = {}
    for r in recs:
        if r["platform"] == "B站":
            videos.setdefault(r["url"].rsplit("/", 1)[-1], r["shoe_id"])
    items = list(videos.items())
    if args.max_videos:
        items = items[: args.max_videos]

    op = make_opener()
    out: list[dict] = []
    ok = fail = 0
    for i, (bvid, shoe_id) in enumerate(items):
        try:
            with op.open(f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}", timeout=15) as r:
                aid = json.load(r)["data"]["aid"]
            time.sleep(1.2)
            with op.open(
                f"https://api.bilibili.com/x/v2/reply?type=1&oid={aid}&sort=2&ps=10", timeout=15
            ) as r:
                replies = json.load(r)["data"]["replies"] or []
        except Exception as e:
            fail += 1
            print(f"[{i+1}/{len(items)}] {bvid} FAIL {e}")
            time.sleep(2)
            continue
        for j, c in enumerate(replies[:5]):
            text = c["content"]["message"]
            if len(text) < 8:
                continue
            dims, sentiment = rule_extract(text)
            out.append(
                {
                    "id": f"{shoe_id}-cmt{bvid[-4:]}{j}",
                    "shoe_id": shoe_id,
                    "platform": "B站·评论",
                    "url": f"https://www.bilibili.com/video/{bvid}",
                    "published_at": time.strftime("%Y-%m", time.gmtime(c["ctime"])),
                    "snippet": f"热评（{c['like']} 赞）：{text}"[:240],
                    "dimensions": dims,
                    "sentiment": sentiment,
                    "mock": False,
                }
            )
        ok += 1
        if (i + 1) % 20 == 0:
            print(f"[{i+1}/{len(items)}] ok={ok} fail={fail} comments={len(out)}")
        time.sleep(1.2)

    path = DATA_DIR / "evidence.comments.jsonl"
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out), encoding="utf-8")
    print(f"wrote {path.name}: {len(out)} comments, videos ok={ok} fail={fail}")


if __name__ == "__main__":
    main()