"""生成 Mock 证据（仅用于管线自检，全部带 mock 标记与 mock:// URL）。"""

from __future__ import annotations

import hashlib
import json
import random
from dataclasses import asdict

from models import DATA_DIR, Evidence, load_json

DIMENSIONS = ["缓震", "包裹", "轻量", "耐磨", "透气", "支撑", "抓地", "颜值", "尺码", "性价比"]
PLATFORMS = ["虎扑", "B站", "识货", "抖音"]
MONTHS = [f"2026-{m:02d}" for m in range(1, 12)]

PHRASES = {
    "positive": "{dim}表现获得多数测评认可，长测后口碑稳定",
    "neutral": "{dim}表现中规中矩，符合该价位预期",
    "negative": "{dim}是主要槽点，部分测评建议谨慎",
}


def seed_of(shoe_id: str) -> int:
    return int(hashlib.sha256(shoe_id.encode()).hexdigest()[:8], 16)


def main() -> None:
    shoes = load_json(DATA_DIR / "shoes.seed.json")["shoes"]
    records: list[dict] = []

    for shoe in shoes:
        rng = random.Random(seed_of(shoe["id"]))
        n = 10 + (seed_of(shoe["id"]) % 5)
        for i in range(n):
            r = rng.random()
            sentiment = "positive" if r < 0.6 else ("neutral" if r < 0.85 else "negative")
            dims = [DIMENSIONS[(i * 2 + j) % len(DIMENSIONS)] for j in range(2)]
            phrase = PHRASES[sentiment].format(dim=dims[0])
            ev = Evidence(
                id=f"{shoe['id']}-ev{i:02d}",
                shoe_id=shoe["id"],
                platform=PLATFORMS[i % len(PLATFORMS)],
                url=f"mock://{PLATFORMS[i % len(PLATFORMS)]}/{shoe['id']}/{i:02d}",
                published_at=MONTHS[(i * 3 + seed_of(shoe["id"])) % len(MONTHS)],
                snippet=f"[MOCK] {shoe['brand']} {shoe['model']}：{phrase}。（管线自检占位文本）",
                dimensions=dims,
                sentiment=sentiment,
            )
            d = asdict(ev)
            d["mock"] = True
            records.append(d)

    out = DATA_DIR / "evidence.mock.jsonl"
    with out.open("w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"wrote {out.name}: {len(records)} evidences / {len(shoes)} shoes")


if __name__ == "__main__":
    main()
