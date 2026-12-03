"""生成人工抽检表：引文核对 + 理由评分（含「无法判断」选项）。

输出：
  data/wiki/human-check.md   可直接打印/勾选
  data/wiki/human-check.csv  表格数据
引文核对先做机器预检（引文是否逐字出现在来源正文），人工只需判断「是否支持结论」。
用法：python3 scripts/make_human_check.py [--claims 30] [--reasons 20]
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIKI = ROOT / "data" / "wiki"
PILOT = ROOT / "data" / "pilot-shoes.json"


def load_pages() -> dict[str, dict]:
    ids = [s["id"] for s in json.loads(PILOT.read_text(encoding="utf-8"))["selected"]]
    out = {}
    for sid in ids:
        p = WIKI / f"{sid}.json"
        if p.exists():
            out[sid] = json.loads(p.read_text(encoding="utf-8"))
    return out


def norm(s: str) -> str:
    return re.sub(r"\s+", "", s or "")


def page_sources(page: dict) -> dict[str, dict]:
    return {s["id"]: s for s in page.get("sources", [])}


def source_text(page: dict, sid: str) -> str:
    # 页面只存来源元数据；引文核对的“来源正文”由 build_corpus 重新取
    try:
        import sys
        sys.path.insert(0, str(ROOT / "scripts"))
        import wiki_compile as w

        for s in w.build_corpus(page["shoe_id"]):
            if s["id"] == sid:
                return s["text"]
    except Exception:
        pass
    return ""


def collect_claims(pages: dict[str, dict]) -> list[dict]:
    out = []
    for sid, page in pages.items():
        src = page_sources(page)
        for dim, d in (page.get("dimensions") or {}).items():
            for c in d.get("claims") or []:
                if not c.get("quote"):
                    continue
                s = src.get(c.get("source_id"), {})
                body = source_text(page, c.get("source_id"))
                out.append({
                    "shoe": f"{page['brand']} {page['model']}",
                    "shoe_id": sid,
                    "dim": d.get("label", dim),
                    "claim": c.get("text", ""),
                    "quote": c.get("quote", ""),
                    "source_id": c.get("source_id", ""),
                    "source_title": s.get("title", ""),
                    "source_url": s.get("url", ""),
                    "auto_quote_ok": bool(body) and norm(c.get("quote")) in norm(body),
                })
    return out


def pick_reasons(ab: dict, n: int) -> list[dict]:
    recs = [r for r in ab.get("records", []) if r.get("arm") == "wiki_llm"]
    by_shoe: dict[str, list[dict]] = {}
    for r in recs:
        by_shoe.setdefault(r["shoe_id"], []).append(r)
    profs = [p["id"] for p in ab.get("profiles", [])]
    out = []
    for i, sid in enumerate(by_shoe):
        rs = by_shoe[sid]
        out.append(rs[i % len(rs)])
    return out[:n]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--claims", type=int, default=30)
    ap.add_argument("--reasons", type=int, default=20)
    ap.add_argument("--tag", default="", help="对应 ab-results[-tag].json，并输出 human-check[-tag].md/.csv")
    ap.add_argument("--sample", default="", help="样本文件，默认 data/pilot-shoes.json")
    args = ap.parse_args()
    suffix = f"-{args.tag}" if args.tag else ""
    global PILOT
    if args.sample:
        PILOT = Path(args.sample) if Path(args.sample).exists() else ROOT / args.sample

    pages = load_pages()
    claims = collect_claims(pages)
    random.Random(42).shuffle(claims)
    claims = claims[: args.claims]

    ab = json.loads((WIKI / f"ab-results{suffix}.json").read_text(encoding="utf-8"))

    def esc(s: str) -> str:
        return (s or "").replace("|", "／").replace("\n", " ")

    lines = [
        "# Wiki 人工抽检表",
        "",
        f"- 抽检鞋款：{len(pages)} 双；引文 {len(claims)} 条；理由 {args.reasons} 条。",
        "- 说明：抽样不代表全量；「无法判断」用于你没穿过、也判断不了的情况，不强制作答。",
        "- 引文核对先做机器预检（是否逐字出现在来源正文），你只需判断「引文是否支持结论」。",
        "",
        "## A. 引文核对（每条勾选一项）",
        "",
        "| # | 鞋款 | 维度 | 结论 | 原文引文 | 来源 | 机器预检 | 是否支持结论 |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for i, c in enumerate(claims, 1):
        pre = "逐字命中" if c["auto_quote_ok"] else "未命中（需人工看）"
        lines.append(
            f"| {i} | {esc(c['shoe'])} | {esc(c['dim'])} | {esc(c['claim'])} | "
            f"「{esc(c['quote'])}」 | {esc(c['source_title'])} | {pre} | "
            "☐支持 ☐不支持 ☐无法判断 |"
        )
    lines += [
        "",
        "## B. 推荐理由评分（每条勾选）",
        "",
        "| # | 鞋款 | 用户画像 | 理由 | 有用性 | 是否编造 |",
        "|---|---|---|---|---|---|",
    ]
    profiles = {p["id"]: p for p in ab.get("profiles", [])}
    for i, r in enumerate(pick_reasons(ab, args.reasons), 1):
        shoe = next((s for s in ab.get("shoes", []) if s["id"] == r["shoe_id"]), {})
        prof = profiles.get(r["profile_id"], {})
        lines.append(
            f"| {i} | {esc(shoe.get('brand','') + ' ' + shoe.get('model',''))} | "
            f"{esc(prof.get('label',''))} | {esc(r.get('reason',''))} | "
            "☐有用 ☐一般 ☐无用 ☐无法判断 | ☐是 ☐否 ☐无法判断 |"
        )
    lines += [
        "",
        "## C. 退路（你无法判断时）",
        "",
        "- 引文层：机器预检 + 第二模型复核（about_target / entailed / polarity）已在编译期执行；",
        "  人工无法判断的条目按机器结论保留，并在报告里标注「未人工确认」。",
        "- 理由层：查询期「引文落地」守卫会拒绝任何未在页面 claim 中找到的「」引文，自动回退到确定性理由。",
        "- 只要 B 段「是否编造」出现「是」，该条理由即视为失败，不因人工无法判断而豁免。",
    ]
    (WIKI / f"human-check{suffix}.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    with (WIKI / f"human-check{suffix}.csv").open("w", encoding="utf-8", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["part", "shoe", "dim_or_profile", "claim_or_reason", "quote_or_source", "auto_quote_ok", "human_verdict", "comment"])
        for c in claims:
            wr.writerow(["quote", c["shoe"], c["dim"], c["claim"], c["quote"], c["auto_quote_ok"], "", ""])
        for r in pick_reasons(ab, args.reasons):
            shoe = next((s for s in ab.get("shoes", []) if s["id"] == r["shoe_id"]), {})
            prof = profiles.get(r["profile_id"], {})
            wr.writerow(["reason", f"{shoe.get('brand','')} {shoe.get('model','')}", prof.get("label", ""), r.get("reason", ""), "", "", "", ""])

    print(f"wrote human-check{suffix}.md / .csv: claims={len(claims)} reasons={args.reasons}")


if __name__ == "__main__":
    main()
