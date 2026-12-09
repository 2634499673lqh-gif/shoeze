#!/usr/bin/env python3
"""固定种子分配 50 系统组 / 50 对照组，并生成盲评编号与 key。

运行：python3 evals/human-eval/make_plan.py
输出：evals/human-eval/key.json

注意：key.json 含组别映射，评完前不要打开。
"""
import json
import random
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = 20261209
ASSIGN_SEED = SEED + 1
SHUFFLE_SEED = SEED + 2

demands = json.loads((HERE / "demands.json").read_text(encoding="utf-8"))["demands"]
by_pos = {"后卫": [], "锋线": [], "内线": []}
for d in demands:
    by_pos[d["meta"]["position"]].append(d)

# 按位置分层：后卫 17/17，锋线 17/16，内线 16/17，合计系统 50 / 对照 50。
system_counts = {"后卫": 17, "锋线": 17, "内线": 16}
rnd = random.Random(ASSIGN_SEED)
system_ids = set()
for pos, n_sys in system_counts.items():
    pool = by_pos[pos][:]
    rnd.shuffle(pool)
    for d in pool[:n_sys]:
        system_ids.add(d["id"])

rows = []
for d in demands:
    rows.append(
        {
            "demandId": d["id"],
            "text": d["text"],
            "group": "system" if d["id"] in system_ids else "control",
        }
    )
rnd2 = random.Random(SHUFFLE_SEED)
rnd2.shuffle(rows)
for i, row in enumerate(rows, 1):
    row["blindId"] = f"H{i:03d}"

key = {
    "warning": "评完前勿看：本文件含 50 系统组 / 50 对照组映射，提前查看会破坏盲评。",
    "seed": SEED,
    "assignSeed": ASSIGN_SEED,
    "shuffleSeed": SHUFFLE_SEED,
    "counts": dict(Counter(r["group"] for r in rows)),
    "rows": rows,
}
(HERE / "key.json").write_text(json.dumps(key, ensure_ascii=False, indent=2), encoding="utf-8")
print("wrote", HERE / "key.json")
print("counts", key["counts"])
print("position x group", Counter((r["group"], next(d["meta"]["position"] for d in demands if d["id"] == r["demandId"])) for r in rows))
