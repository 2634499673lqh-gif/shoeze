"""把人工核对过的媒体长文补入 review-texts / evidence（去重、带 URL 溯源）。

只存观点摘要（≤600 字）与来源链接，不存全文。用于补足 B站/虎扑/识货都稀缺的鞋款。
用法：python3 scripts/merge_web_supplements.py
"""

from __future__ import annotations

import json

from collect import rule_extract
from models import DATA_DIR

SUP = DATA_DIR / "sources" / "web-supplements.json"
NOISE = ("显示器", "显卡", "电竞屏", "AG485UD")


def load(name: str) -> list[dict]:
    path = DATA_DIR / name
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def save(name: str, rows: list[dict]) -> None:
    (DATA_DIR / name).write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8"
    )


def main() -> None:
    supplements = json.loads(SUP.read_text(encoding="utf-8"))
    rt = load("review-texts.jsonl")
    # 清掉明显采集噪声（如型号字符串误命中的显示器评测）
    before = len(rt)
    rt = [r for r in rt if not any(n in (r.get("title") or "") for n in NOISE)]
    dropped = before - len(rt)

    seen_rt = {r["url"] for r in rt}
    added_rt = 0
    for s in supplements:
        if s["url"] in seen_rt:
            continue
        rt.append({
            "url": s["url"], "shoe_id": s["shoe_id"], "kind": s.get("kind", "web"), "ok": True,
            "title": s["title"], "desc": s["desc"][:600], "up_name": s["up_name"],
            "published_at": s["published_at"], "comments": [],
            "fetched_at": "2026-12-03T00:00:00Z",
        })
        seen_rt.add(s["url"])
        added_rt += 1
    save("review-texts.jsonl", rt)

    ev = load("evidence.real.jsonl")
    seen_ev = {e["url"] for e in ev}
    dropped_ev = 0
    kept = []
    for e in ev:
        if any(n in (e.get("snippet") or "")[:80] for n in NOISE):
            dropped_ev += 1
            continue
        kept.append(e)
    ev = kept
    added_ev = 0
    for s in supplements:
        if s["url"] in seen_ev:
            continue
        dims, sentiment = rule_extract(s["title"] + s["desc"])
        ev.append({
            "id": f"{s['shoe_id']}-web{abs(hash(s['url'])) % 100000}",
            "shoe_id": s["shoe_id"], "platform": s.get("platform", "媒体"), "url": s["url"],
            "published_at": s["published_at"][:7], "snippet": (s["title"] + "｜" + s["desc"])[:400],
            "dimensions": dims, "sentiment": sentiment, "mock": False,
        })
        seen_ev.add(s["url"])
        added_ev += 1
    save("evidence.real.jsonl", ev)
    print(f"review-texts +{added_rt} (noise -{dropped}); evidence +{added_ev} (noise -{dropped_ev})")


if __name__ == "__main__":
    main()
