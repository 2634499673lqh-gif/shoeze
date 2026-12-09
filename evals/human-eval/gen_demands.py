#!/usr/bin/env python3
"""生成 100 条固定种子的真实选鞋需求（人工盲评用）。

覆盖：位置（后卫/锋线/内线）、场地（室内/室外/混合）、预算档、体重档、
打法、偏好、脚型、频率、年龄。输出 evals/human-eval/demands.json。

运行：python3 evals/human-eval/gen_demands.py
"""
import json
import random
from collections import Counter
from pathlib import Path

SEED = 20261209
OUT = Path(__file__).resolve().parent / "demands.json"

rnd = random.Random(SEED)

positions = ["后卫"] * 34 + ["锋线"] * 33 + ["内线"] * 33
courts = ["室内"] * 34 + ["室外"] * 33 + ["混合"] * 33
rnd.shuffle(positions)
rnd.shuffle(courts)

budget_tiers = [(300, 400), (400, 600), (600, 900), (900, 1200), (1200, 2000)]
budgets = []
for lo, hi in budget_tiers:
    for _ in range(20):
        vals = [v for v in range(lo, hi + 1, 50) if v >= lo]
        budgets.append(rnd.choice(vals))
rnd.shuffle(budgets)

weight_pool = {
    "后卫": [55, 60, 65, 70, 75, 80, 85],
    "锋线": [65, 70, 75, 80, 85, 90, 95],
    "内线": [80, 85, 90, 95, 100, 110, 120, 130],
}
styles = ["突破", "投射", "背身", "防守", "组织", "快攻", "三分"]
prefs_pool = ["缓震", "耐磨", "包裹", "轻量", "透气", "抓地", "支撑", "稳定", "回弹", "颜值"]
foots = ["宽脚", "窄脚", "标准脚型", "扁平足", "高足弓", "高脚背", "正常足弓"]
freqs = ["每周2次", "每周3次", "每周4次", "周末打"]
ages = [18, 20, 22, 24, 26, 28, 30, 35]

style_cycle = (styles * 20)[:100]
rnd.shuffle(style_cycle)
pref1_cycle = (prefs_pool * 20)[:100]
rnd.shuffle(pref1_cycle)
pref2_cycle = (prefs_pool[::-1] * 20)[:100]
rnd.shuffle(pref2_cycle)
foot_cycle = (foots * 20)[:100]
rnd.shuffle(foot_cycle)
freq_cycle = (freqs * 25)[:100]
rnd.shuffle(freq_cycle)
age_cycle = (ages * 25)[:100]
rnd.shuffle(age_cycle)

court_text = {
    "室内": "平时在室内木地板打球",
    "室外": "平时在室外水泥地打球",
    "混合": "室内外都打",
}

demands = []
seen = set()
for i in range(100):
    pos = positions[i]
    court = courts[i]
    budget = budgets[i]
    weight = rnd.choice(weight_pool[pos])
    style = style_cycle[i]
    p1 = pref1_cycle[i]
    p2 = pref2_cycle[i]
    if p2 == p1:
        p2 = prefs_pool[(prefs_pool.index(p1) + 3) % len(prefs_pool)]
    foot = foot_cycle[i]
    freq = freq_cycle[i]
    age = age_cycle[i]

    variants = [
        f"我是{age}岁{pos}，{court_text[court]}，{weight}公斤，预算{budget}以内，主要打{style}，想要{p1}和{p2}，{foot}。",
        f"{pos}，{court_text[court]}，体重{weight}公斤，预算{budget}左右，{freq}，打法偏{style}，最看重{p1}，其次{p2}，{foot}。",
        f"{age}岁，打{pos}，{court_text[court]}，{weight}公斤，预算{budget}封顶，{freq}，{style}为主，{p1}和{p2}要好，{foot}。",
        f"想买双实战鞋：{pos}，{court_text[court]}，{weight}公斤，预算{budget}以内，{freq}，喜欢{style}，要求{p1}、{p2}，{foot}。",
    ]
    text = variants[i % len(variants)]
    n = 1
    base = text
    while text in seen:
        n += 1
        text = base[:-1] + f"（第{n}次确认）。"
    seen.add(text)

    demands.append(
        {
            "id": f"d{i + 1:03d}",
            "text": text,
            "meta": {
                "position": pos,
                "court": court,
                "budgetMax": budget,
                "weight": weight,
                "style": style,
                "pref1": p1,
                "pref2": p2,
                "foot": foot,
                "freq": freq,
                "age": age,
            },
        }
    )

payload = {"seed": SEED, "count": len(demands), "demands": demands}
OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

print("wrote", OUT)
print("positions", Counter(d["meta"]["position"] for d in demands))
print("courts", Counter(d["meta"]["court"] for d in demands))
print("styles", Counter(d["meta"]["style"] for d in demands))
print("feet", Counter(d["meta"]["foot"] for d in demands))
