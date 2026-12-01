"""清洗证据片段中的页面样板文字（抓 B 站专栏时附带的分享/投诉/投币提示）。

仅删除已知样板后缀，不改写测评正文；清洗后需重建 DB（build_db.py）。
运行：python3 scripts/clean_snippets.py
"""

from __future__ import annotations

import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# 抓取页面时附在正文末尾的固定样板（按出现位置截断）
BOILERPLATE_MARKERS = [
    "微信扫一扫分享 投诉或建议 给UP主投上硬币 1硬币 2硬币 确定 经验值+10",
    "微信扫一扫分享 投诉或建议 给UP主投上硬币",
    "微信扫一扫分享",
]


def clean(text: str) -> str:
    for marker in BOILERPLATE_MARKERS:
        idx = text.find(marker)
        if idx != -1:
            text = text[:idx]
    return text.rstrip()


def main() -> None:
    changed = 0
    for path in sorted(DATA_DIR.glob("evidence.*.jsonl")):
        records = []
        file_changed = 0
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            cleaned = clean(rec.get("snippet", ""))
            if cleaned != rec.get("snippet", ""):
                rec["snippet"] = cleaned
                file_changed += 1
            records.append(rec)
        if file_changed:
            path.write_text(
                "\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n",
                encoding="utf-8",
            )
            print(f"{path.name}: cleaned {file_changed}")
            changed += file_changed
    print(f"total cleaned: {changed}")
    if changed:
        print("next: python3 scripts/build_db.py && python3 scripts/validate_pipeline.py")


if __name__ == "__main__":
    main()
