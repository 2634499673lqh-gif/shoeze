"""LLM 逐条逐维情感抽取：替代关键词规则，输出每维 -2..+2 + 来源置信度。

输入 data/review-texts.jsonl，输出 data/llm-extracts.jsonl（按 shoe_id+chunk 断点续跑）。
用量逐条记录 usage，结束打印 token 与估算费用。
用法：python3 scripts/llm_extract.py --shoes anta-14,nike-21 | --all | --dry-run
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

from models import asr_excerpt, is_low_quality_source, load_asr_map

DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "llm-extracts.jsonl"
DIMS = ["缓震", "包裹", "轻量", "耐磨", "透气", "支撑", "抓地", "稳定", "回弹", "颜值"]
MAX_CHARS = 7000
# 估算单价（元/百万 token，按官网标准价保守估）
PRICE_IN, PRICE_OUT = 2.0, 8.0

SYSTEM = """你是篮球鞋测评证据分析器。输入是同一双鞋的多条测评来源（B站视频的标题/简介/网友热评、B站专栏全文、虎扑实战长帖，或识货社区用户笔记）。
对每条来源独立分析，只给文中明确评价了的维度打分。标尺：2=突出优点（测评明确称赞、列为该鞋核心卖点或顶级水准）；1=良好但非亮点；0=一般或仅提及无明确褒贬；-1=明显不足；-2=严重缺陷（劝退级）。测评明确称赞的维度应给 2，不要保守地全给 1。没提到的维度不要输出。
维度限定（不得自创）：缓震 包裹 轻量 耐磨 透气 支撑 抓地 稳定 回弹 颜值。
注意区分：稳定=防侧翻/抗扭；支撑=中足与鞋面支撑；回弹=启动响应/弹性；缓震=落地冲击吸收。
conf 为该来源对这双鞋评价的可信度 0~1：详细实战长评 0.9，普通测评 0.7，纯开箱/外观展示 0.4，内容空洞或跑题 0.2。
若来源实际说的是别的鞋或别的代际，offtopic=true 且 dims 留空。
简介与热评观点冲突时综合判断并适当降低 conf。营销话术（"天花板""神鞋"）不加分，看具体描述。
只输出 JSON：{"sources":[{"i":0,"offtopic":false,"conf":0.8,"dims":{"缓震":2,"耐磨":-1}}]}"""


def load_key() -> str:
    for line in (DATA.parent / ".env").read_text().splitlines():
        if line.startswith("DEEPSEEK_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("DEEPSEEK_API_KEY 未配置")


def build_sources(rows: list[dict]) -> list[str]:
    asr_map = load_asr_map()
    out = []
    for r in rows:
        kind = {"article": "专栏", "hupu": "虎扑长帖", "shihuo": "识货笔记", "shihuo_qa": "识货讨论（弱证据）", "web": "媒体测评"}.get(r["kind"], "视频")
        parts = [f"标题：{r['title']}"]
        if r.get("desc"):
            parts.append(("正文：" if r["kind"] in ("article", "hupu", "shihuo", "web") else "简介：") + r["desc"])
        asr = asr_map.get(r.get("url") or "")
        if asr:
            parts.append("【ASR 转写（作者口播，机器转写，可能有同音错字）】" + asr_excerpt(asr["text"], 1500))
        for c in r.get("comments", []):
            parts.append(f"热评[{c['like']}赞]：{c['text']}")
        out.append(f"（{kind}，作者：{r.get('up_name', '')}）\n" + "\n".join(parts))
    return out


def chat(key: str, user: str) -> tuple[dict, dict]:
    body = json.dumps({
        "model": "deepseek-chat",
        "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}],
        "temperature": 0,
        "max_tokens": 1500,
        "response_format": {"type": "json_object"},
    }).encode()
    req = urllib.request.Request(
        "https://api.deepseek.com/chat/completions", data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        payload = json.load(r)
    return json.loads(payload["choices"][0]["message"]["content"]), payload.get("usage", {})


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", default="")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--hupu-only", action="store_true", help="只抽取虎扑长帖（chunk 偏移 1000，避免与 B 站分块冲突）")
    ap.add_argument("--force", action="store_true", help="忽略断点，重抽指定鞋（用于新增来源后刷新）")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    shoes = {s["id"]: s for s in json.loads((DATA / "shoes.seed.json").read_text())["shoes"]}
    by_shoe: dict[str, list[dict]] = defaultdict(list)
    for name in ("review-texts.jsonl", "shihuo-notes.jsonl"):
        path = DATA / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            # 来源质量闸门与采集/语料/子分侧一致：被剔除的来源不送 LLM、不进抽取结果
            if (
                r.get("ok")
                and not is_low_quality_source(
                    r.get("title") or "",
                    r.get("desc") or "",
                    r.get("up_name") or "",
                    "\n".join(c.get("text") or "" for c in (r.get("comments") or [])),
                )
                and (not args.hupu_only or r.get("kind") == "hupu")
            ):
                by_shoe[r["shoe_id"]].append(r)
    # 专栏排前面（权重高，LLM 先看长文）；识货/虎扑长文次之
    rank = {"article": 0, "shihuo": 1, "web": 1, "hupu": 2, "video": 3, "shihuo_qa": 4}
    for rows in by_shoe.values():
        rows.sort(key=lambda r: rank.get(r["kind"], 3))

    want = set(args.shoes.split(",")) if args.shoes else set(by_shoe)
    if not args.shoes and not args.all and not args.dry_run and not args.hupu_only:
        raise SystemExit("需要 --shoes、--all 或 --hupu-only")

    done: set[tuple[str, int]] = set()
    if OUT.exists() and not args.force:
        for line in OUT.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                done.add((r["shoe_id"], r["chunk"]))

    key = "" if args.dry_run else load_key()
    tin = tout = calls = 0
    if args.force and OUT.exists() and not args.dry_run:
        kept = [
            line for line in OUT.read_text(encoding="utf-8").splitlines()
            if line.strip() and json.loads(line)["shoe_id"] not in want
        ]
        OUT.write_text("".join(line + "\n" for line in kept), encoding="utf-8")
    with OUT.open("a", encoding="utf-8") as f:
        for sid in sorted(want & set(by_shoe)):
            s = shoes[sid]
            srcs = build_sources(by_shoe[sid])
            # 分块：每块不超过 MAX_CHARS
            chunks: list[list[int]] = [[]]
            size = 0
            for i, text in enumerate(srcs):
                if chunks[-1] and size + len(text) > MAX_CHARS:
                    chunks.append([])
                    size = 0
                chunks[-1].append(i)
                size += len(text)
            for ci, idxs in enumerate(chunks):
                chunk_id = (1000 if args.hupu_only else 0) + ci
                if (sid, chunk_id) in done:
                    continue
                user = f"鞋款：{s['brand']} {s['model']}\n\n" + "\n\n".join(
                    f"来源{j}：{srcs[i]}" for j, i in enumerate(idxs)
                )
                if args.dry_run:
                    print(f"{sid} chunk{chunk_id}: {len(idxs)} sources, {len(user)} chars")
                    continue
                try:
                    extract, usage = chat(key, user)
                except Exception as e:
                    print(f"{sid} chunk{chunk_id} FAIL {e}")
                    continue
                # 校验并规范化
                cleaned = []
                for item in extract.get("sources", []):
                    j = item.get("i")
                    if not isinstance(j, int) or not (0 <= j < len(idxs)):
                        continue
                    dims = {d: max(-2, min(2, int(v))) for d, v in (item.get("dims") or {}).items() if d in DIMS}
                    cleaned.append({
                        "url": by_shoe[sid][idxs[j]]["url"],
                        "offtopic": bool(item.get("offtopic")),
                        "conf": max(0.0, min(1.0, float(item.get("conf", 0.5)))),
                        "dims": dims,
                    })
                rec = {
                    "shoe_id": sid, "chunk": chunk_id, "sources": cleaned,
                    "usage": usage, "ts": time.strftime("%Y-%m-%d %H:%M"),
                }
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                f.flush()
                tin += usage.get("prompt_tokens", 0)
                tout += usage.get("completion_tokens", 0)
                calls += 1
                print(f"{sid} chunk{chunk_id}: {len(cleaned)} sources, tokens {usage.get('prompt_tokens')}+{usage.get('completion_tokens')}")
                time.sleep(0.5)
    if calls:
        cost = tin / 1e6 * PRICE_IN + tout / 1e6 * PRICE_OUT
        print(f"DONE calls={calls} tokens in={tin} out={tout} 估算费用≈¥{cost:.2f}")


if __name__ == "__main__":
    main()