"""把已采集的虎扑长帖并入 review-texts.jsonl，供 llm_extract.py 统一做逐维抽取。

虎扑证据在 collect_hupu.py 中只保留了标题+正文前 600 字；这里直接复用
evidence.hupu.jsonl 的 snippet，不重新抓取。按 URL 去重，可重复运行。
用法：python3 scripts/hupu_to_review.py
"""

from __future__ import annotations

import json
import time
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
REVIEWS = DATA / "review-texts.jsonl"
HUPU = DATA / "evidence.hupu.jsonl"


def main() -> None:
    existing: list[dict] = []
    seen: set[str] = set()
    if REVIEWS.exists():
        for line in REVIEWS.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            existing.append(r)
            if r.get("ok"):
                seen.add(r["url"])

    added = 0
    for line in HUPU.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        e = json.loads(line)
        if e["url"] in seen:
            continue
        title, body = e["snippet"], e["snippet"]
        if "｜" in e["snippet"]:
            title, body = e["snippet"].split("｜", 1)
        existing.append(
            {
                "url": e["url"],
                "shoe_id": e["shoe_id"],
                "kind": "hupu",
                "ok": True,
                "title": title[:120],
                "desc": body[:2500],
                # 每条虎扑帖视作独立作者，避免作者去重把同一鞋的帖子整体降权
                "up_mid": e["url"],
                "up_name": "虎扑用户",
                "play": 0,
                "comments": [],
                "fetched_at": time.strftime("%Y-%m-%d %H:%M"),
            }
        )
        seen.add(e["url"])
        added += 1

    REVIEWS.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in existing),
        encoding="utf-8",
    )
    print(f"review-texts: +{added} hupu posts, total={len(existing)}")


if __name__ == "__main__":
    main()
