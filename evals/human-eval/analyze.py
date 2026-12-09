#!/usr/bin/env python3
"""读取回填后的盲评表，计算指标、badcase 与 LLM 裁判一致性，生成 report.md。

用法：
  python3 evals/human-eval/analyze.py
  python3 evals/human-eval/analyze.py --csv        # 读 blind-eval.csv + audit-sample.csv
  python3 evals/human-eval/analyze.py --input other.xlsx --out other-report.md

指标：
  - 相关性/有据性均值（总体 + 系统组/对照组）
  - 需求级错误包含率 / 鞋位级错误率 / 排序问题率
  - 编造率（基于「编造抽查」20 条；区分不存在/不支撑/无法核验）
  - 与 LLM 裁判的列表级 Cohen's kappa（人工相关性≥4 vs 裁判均值≥2.0）
  - badcase 清单

注意：脚本只读回填表与 key，不修改评分，也不替用户预打分。
"""
import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Optional

from openpyxl import load_workbook

HERE = Path(__file__).resolve().parent
DEFAULT_XLSX = HERE / "blind-eval.xlsx"
DEFAULT_CSV = HERE / "blind-eval.csv"
DEFAULT_AUDIT_CSV = HERE / "audit-sample.csv"
KEY_PATH = HERE / "key.json"
JUDGE_PATH = HERE / "llm-judge.json"
TEMPLATE_PATH = HERE / "report-template.md"


def norm(s) -> str:
    return "" if s is None else str(s).strip()


def parse_score(v) -> Optional[int]:
    s = norm(v)
    if not s:
        return None
    try:
        f = float(s)
    except ValueError:
        m = re.search(r"[1-5]", s)
        if not m:
            return None
        return int(m.group(0))
    if 1 <= f <= 5 and abs(f - round(f)) < 1e-9:
        return int(round(f))
    return None


def parse_indices(v, max_n: int = 10):
    s = norm(v)
    if not s or s in {"无", "-", "—", "0", "没有"}:
        return []
    out = []
    for m in re.findall(r"\d+", s):
        n = int(m)
        if 1 <= n <= max_n and n not in out:
            out.append(n)
    return out


def list_size(cell: str) -> int:
    return len(re.findall(r"^\s*(\d+)\.\s", cell or "", flags=re.M)) or 10


def pct(num: int, den: int) -> str:
    return f"{num / den * 100:.1f}%" if den else "—"


def mean(vals):
    return sum(vals) / len(vals) if vals else None


def fmt_mean(v):
    return f"{v:.2f}" if v is not None else "—"


def md_escape(s) -> str:
    return norm(s).replace("|", "\\|").replace("\n", " ")


def load_key():
    data = json.loads(KEY_PATH.read_text(encoding="utf-8"))
    return {r["blindId"]: r for r in data["rows"]}, data


def load_main_xlsx(path: Path):
    wb = load_workbook(path, data_only=True)
    ws = wb["盲评表"] if "盲评表" in wb.sheetnames else wb.worksheets[0]
    headers = [norm(c.value) for c in ws[1]]
    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        if not any(norm(v) for v in r):
            continue
        rows.append([norm(v) for v in r])
    return headers, rows


def load_main_csv(path: Path):
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        headers = [norm(x) for x in next(reader)]
        rows = [[norm(x) for x in row] for row in reader if any(norm(x) for x in row)]
    return headers, rows


def col_index(headers, *keys, default=None):
    for i, h in enumerate(headers):
        if all(k in h for k in keys):
            return i
    return default


def load_audit_xlsx(path: Path):
    wb = load_workbook(path, data_only=True)
    if "编造抽查" not in wb.sheetnames:
        return []
    ws = wb["编造抽查"]
    headers = [norm(c.value) for c in ws[1]]
    ci = {
        "id": col_index(headers, "抽查编号"),
        "demand": col_index(headers, "需求"),
        "shoe": col_index(headers, "鞋"),
        "quote": col_index(headers, "引用原文"),
        "url": col_index(headers, "来源链接"),
        "exists": col_index(headers, "原文是否存在"),
        "supports": col_index(headers, "是否支撑"),
        "note": col_index(headers, "备注"),
    }
    out = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        vals = [norm(v) for v in r]
        aid = vals[ci["id"]] if ci["id"] is not None else ""
        if not aid.startswith("A"):
            continue
        out.append({k: (vals[i] if i is not None and i < len(vals) else "") for k, i in ci.items()})
    return out


def load_audit_csv(path: Path):
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        return [{k: norm(v) for k, v in row.items()} for row in reader if norm(row.get("抽查编号", "")).startswith("A")]


def cohen_kappa(pairs):
    """pairs: [(human_good: bool, judge_good: bool)] -> dict or None"""
    n = len(pairs)
    if n == 0:
        return None
    a = sum(1 for h, j in pairs if h and j)
    b = sum(1 for h, j in pairs if h and not j)
    c = sum(1 for h, j in pairs if not h and j)
    d = sum(1 for h, j in pairs if not h and not j)
    po = (a + d) / n
    pe = ((a + b) * (a + c) + (c + d) * (b + d)) / (n * n)
    kappa = None if abs(1 - pe) < 1e-12 else (po - pe) / (1 - pe)
    return {"n": n, "a": a, "b": b, "c": c, "d": d, "po": po, "pe": pe, "kappa": kappa}


def kappa_label(k) -> str:
    if k is None:
        return "无法计算"
    if k < 0:
        return "差（低于随机）"
    if k < 0.2:
        return "极弱"
    if k < 0.4:
        return "一般"
    if k < 0.6:
        return "中等"
    if k < 0.8:
        return "较强"
    return "很强"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", action="store_true", help="读 CSV 而不是 xlsx")
    ap.add_argument("--input", default=None, help="主表路径（xlsx 或 csv）")
    ap.add_argument("--out", default=str(HERE / "report.md"))
    args = ap.parse_args()

    if args.input:
        main_path = Path(args.input)
        use_csv = main_path.suffix.lower() == ".csv"
    else:
        main_path = DEFAULT_CSV if args.csv else DEFAULT_XLSX
        use_csv = args.csv
    if not main_path.exists():
        raise SystemExit(f"找不到主表：{main_path}")

    headers, rows = load_main_csv(main_path) if use_csv else load_main_xlsx(main_path)
    ci = {
        "id": col_index(headers, "编号"),
        "demand": col_index(headers, "需求", default=1),
        "list": col_index(headers, "10 双鞋"),
        "bad": col_index(headers, "不该出现"),
        "rank": col_index(headers, "该更靠前"),
        "rel": col_index(headers, "整体相关性"),
        "ground": col_index(headers, "整体有据性"),
        "notes": col_index(headers, "备注"),
    }
    if ci["id"] is None or ci["rel"] is None:
        raise SystemExit("表头不完整：至少需要「编号」「整体相关性 1-5」")

    key, key_data = load_key()
    judge = json.loads(JUDGE_PATH.read_text(encoding="utf-8"))["judgments"] if JUDGE_PATH.exists() else {}

    audit = load_audit_xlsx(main_path) if (not use_csv and main_path.suffix.lower() == ".xlsx") else load_audit_csv(
        DEFAULT_AUDIT_CSV
    )

    records = []
    for r in rows:
        def get(k):
            i = ci.get(k)
            return r[i] if i is not None and i < len(r) else ""

        bid = get("id")
        if not bid:
            continue
        rel = parse_score(get("rel"))
        ground = parse_score(get("ground"))
        bad = parse_indices(get("bad"))
        rank_text = norm(get("rank"))
        notes = norm(get("notes"))
        list_cell = get("list")
        size = list_size(list_cell)
        meta = key.get(bid, {})
        group = meta.get("group", "unknown")
        annotated = bool(bad or rank_text or rel is not None or ground is not None or notes)
        records.append(
            {
                "blindId": bid,
                "demandId": meta.get("demandId", ""),
                "group": group,
                "demand": get("demand") or meta.get("text", ""),
                "rel": rel,
                "ground": ground,
                "bad": bad,
                "rank": rank_text,
                "notes": notes,
                "listSize": size,
                "annotated": annotated,
            }
        )

    total_rows = len(records)
    annotated_rows = [x for x in records if x["annotated"]]
    rel_records = [x for x in records if x["rel"] is not None]
    ground_records = [x for x in records if x["ground"] is not None]

    # 分组统计
    groups = defaultdict(list)
    for x in records:
        groups[x["group"]].append(x)

    def stats(items):
        ann = [x for x in items if x["annotated"]]
        rels = [x["rel"] for x in items if x["rel"] is not None]
        grounds = [x["ground"] for x in items if x["ground"] is not None]
        bad_rows = [x for x in ann if x["bad"]]
        bad_total = sum(len(x["bad"]) for x in ann)
        slots = sum(x["listSize"] for x in ann)
        rank_rows = [x for x in ann if x["rank"] and x["rank"] not in {"无", "-", "—"}]
        return {
            "n_total": len(items),
            "n_annotated": len(ann),
            "n_rel": len(rels),
            "n_ground": len(grounds),
            "rel": mean(rels),
            "ground": mean(grounds),
            "bad_rows": len(bad_rows),
            "bad_total": bad_total,
            "slots": slots,
            "rank_rows": len(rank_rows),
        }

    all_stats = stats(records)
    sys_stats = stats(groups.get("system", []))
    ctrl_stats = stats(groups.get("control", []))

    def rate(num, den):
        return pct(num, den) if den else "—"

    # 编造抽查
    audit_total = len(audit)
    audit_filled = 0
    fabricated = []
    undecidable = 0
    decidable = 0
    for a in audit:
        exists = norm(a.get("exists"))
        supports = norm(a.get("supports"))
        if exists or supports:
            audit_filled += 1
        if exists == "否":
            decidable += 1
            fabricated.append(a)
        elif exists == "是":
            if supports in {"是", "否", "部分"}:
                decidable += 1
                if supports == "否":
                    fabricated.append(a)
        elif exists == "无法核验":
            undecidable += 1

    # 与 LLM 裁判一致性
    def kappa_for(items):
        pairs = []
        for x in items:
            if x["rel"] is None:
                continue
            j = judge.get(x["blindId"])
            if not j:
                continue
            pairs.append((x["rel"] >= 4, float(j.get("meanRel", 0)) >= 2.0))
        return cohen_kappa(pairs)

    k_all = kappa_for(records)
    k_sys = kappa_for(groups.get("system", []))
    k_ctrl = kappa_for(groups.get("control", []))

    # 状态
    if not annotated_rows:
        status = "未回填"
    elif len(annotated_rows) < total_rows or audit_filled < audit_total:
        status = "部分回填"
    else:
        status = "已完成"

    # 指标表
    def group_cell(st, key):
        if key == "rel":
            return fmt_mean(st["rel"])
        if key == "ground":
            return fmt_mean(st["ground"])
        if key == "bad_demand":
            return rate(st["bad_rows"], st["n_annotated"])
        if key == "bad_slot":
            return rate(st["bad_total"], st["slots"])
        if key == "rank":
            return rate(st["rank_rows"], st["n_annotated"])
        return "—"

    def kappa_cell(k):
        if k is None:
            return "—"
        return f"{k['kappa']:.3f}" if k["kappa"] is not None else "—"

    metrics_table = "\n".join(
        [
            "| 指标 | 总体 | 系统组 | 对照组 | 建议达标线 |",
            "| --- | --- | --- | --- | --- |",
            f"| 相关性均值（1-5） | {group_cell(all_stats, 'rel')} | {group_cell(sys_stats, 'rel')} | {group_cell(ctrl_stats, 'rel')} | ≥4.0 |",
            f"| 有据性均值（1-5） | {group_cell(all_stats, 'ground')} | {group_cell(sys_stats, 'ground')} | {group_cell(ctrl_stats, 'ground')} | ≥4.0 |",
            f"| 需求级错误包含率 | {group_cell(all_stats, 'bad_demand')} | {group_cell(sys_stats, 'bad_demand')} | {group_cell(ctrl_stats, 'bad_demand')} | 观察项 |",
            f"| 鞋位级错误率 | {group_cell(all_stats, 'bad_slot')} | {group_cell(sys_stats, 'bad_slot')} | {group_cell(ctrl_stats, 'bad_slot')} | 观察项 |",
            f"| 排序问题率 | {group_cell(all_stats, 'rank')} | {group_cell(sys_stats, 'rank')} | {group_cell(ctrl_stats, 'rank')} | 观察项 |",
            f"| 编造率（抽查） | {pct(len(fabricated), decidable) if decidable else '—'} | — | — | 0（0/可判定） |",
            f"| 与 LLM 裁判 kappa | {kappa_cell(k_all)} | {kappa_cell(k_sys)} | {kappa_cell(k_ctrl)} | ≥0.4 |",
        ]
    )

    # 分布
    rel_dist = Counter(x["rel"] for x in rel_records)
    ground_dist = Counter(x["ground"] for x in ground_records)
    dist_rows = ["| 分数 | 相关性人数 | 有据性人数 |", "| --- | --- | --- |"]
    for s in [5, 4, 3, 2, 1]:
        dist_rows.append(f"| {s} | {rel_dist.get(s, 0)} | {ground_dist.get(s, 0)} |")
    dist_table = "\n".join(dist_rows)

    # 编造摘要
    audit_lines = [
        f"- 抽查总数：{audit_total} 条；已填：{audit_filled} 条；可判定：{decidable} 条；无法核验：{undecidable} 条。",
        f"- 编造（原文不存在或不支撑）：**{len(fabricated)} 条**；编造率：**{pct(len(fabricated), decidable) if decidable else '—'}**。",
    ]
    if decidable == 0:
        audit_lines.append("- 还没有可判定的抽查（未填或全部「无法核验」），编造率暂不计算。")
    elif fabricated:
        audit_lines.append("")
        audit_lines.append("| 抽查编号 | 需求 | 鞋 | 引用原文 | 来源 | 原文是否存在 | 是否支撑 |")
        audit_lines.append("| --- | --- | --- | --- | --- | --- | --- |")
        for a in fabricated:
            q = md_escape(a.get("quote"))[:70]
            url = norm(a.get("url"))
            src = f"[链接]({url})" if url else "—"
            audit_lines.append(
                f"| {md_escape(a.get('id'))} | {md_escape(a.get('demand'))[:40]} | {md_escape(a.get('shoe'))} | {q} | {src} | {md_escape(a.get('exists'))} | {md_escape(a.get('supports'))} |"
            )
    else:
        audit_lines.append("- 在已判定抽查中未发现编造。")

    # kappa 段
    if not judge:
        kappa_section = "未找到 `llm-judge.json`，无法计算与 LLM 裁判的一致性。可先运行 `judge_lists.ts`。"
    elif k_all is None:
        kappa_section = "还没有有效的人工相关性评分与 LLM 裁判分数配对，无法计算 kappa。"
    else:
        parts = []
        for name, k in [("总体", k_all), ("系统组", k_sys), ("对照组", k_ctrl)]:
            if k is None:
                parts.append(f"- {name}：样本不足或缺少配对。")
                continue
            kv = "—" if k["kappa"] is None else f"{k['kappa']:.3f}（{kappa_label(k['kappa'])}）"
            parts.append(
                f"- {name}：n={k['n']}，kappa={kv}，一致率 po={k['po']:.3f}，期望一致率 pe={k['pe']:.3f}；"
                f"混淆矩阵：人好/裁好 {k['a']}，人好/裁差 {k['b']}，人差/裁好 {k['c']}，人差/裁差 {k['d']}。"
            )
        kappa_section = "\n".join(
            [
                "口径：人工整体相关性 ≥4 记为「好」，LLM 裁判 10 双平均相关性 ≥2.0（0–3 分制）记为「好」；"
                "对同一批列表做 Cohen's kappa。",
                "",
                *parts,
                "",
                "注意：LLM 裁判只看需求 + 鞋名/理由，不看组别与引用；它仍是自动代理，不是人工评分的替代。",
            ]
        )

    # badcase
    badcases = []
    for x in records:
        reasons = []
        if x["bad"]:
            reasons.append("错误包含")
        if x["rank"] and x["rank"] not in {"无", "-", "—"}:
            reasons.append("排序")
        if x["rel"] is not None and x["rel"] <= 2:
            reasons.append("相关性≤2")
        if x["ground"] is not None and x["ground"] <= 2:
            reasons.append("有据性≤2")
        if x["notes"]:
            reasons.append("备注")
        if reasons:
            badcases.append((x, reasons))
    badcases.sort(
        key=lambda z: (
            0 if z[0]["bad"] else 1,
            0 if z[0]["rel"] is None else z[0]["rel"],
            0 if z[0]["ground"] is None else z[0]["ground"],
            z[0]["blindId"],
        )
    )
    if badcases:
        bc_rows = ["| 编号 | 组别 | 需求 | 相关性 | 有据性 | ❌ | ⬆️ | 备注 |", "| --- | --- | --- | --- | --- | --- | --- | --- |"]
        for x, _ in badcases[:40]:
            bc_rows.append(
                f"| {x['blindId']} | {x['group']} | {md_escape(x['demand'])[:44]} | {x['rel'] if x['rel'] is not None else '—'} | "
                f"{x['ground'] if x['ground'] is not None else '—'} | {','.join(map(str, x['bad'])) or '—'} | "
                f"{md_escape(x['rank']) or '—'} | {md_escape(x['notes'])[:60] or '—'} |"
            )
        if len(badcases) > 40:
            bc_rows.append(f"\n> 仅列前 40 条；共 {len(badcases)} 条。")
        badcase_table = "\n".join(bc_rows)
    else:
        badcase_table = "按当前回填数据，未发现 badcase。"

    # 摘要
    def status_line():
        if status == "未回填":
            return "尚未回填：请先填写 `blind-eval.xlsx` 的「盲评表」与「编造抽查」，再运行本脚本。"
        parts = [
            f"状态：{status}（已评 {len(annotated_rows)}/{total_rows} 行，抽查已填 {audit_filled}/{audit_total} 条）。",
            f"总体相关性均值 {fmt_mean(all_stats['rel'])}，有据性均值 {fmt_mean(all_stats['ground'])}。",
            f"编造 {len(fabricated)} 条（可判定 {decidable} 条）。",
        ]
        if k_all and k_all["kappa"] is not None:
            parts.append(f"与 LLM 裁判 kappa {k_all['kappa']:.3f}（{kappa_label(k_all['kappa'])}）。")
        if status == "已完成":
            checks = [
                ("相关性≥4.0", all_stats["rel"] is not None and all_stats["rel"] >= 4.0),
                ("有据性≥4.0", all_stats["ground"] is not None and all_stats["ground"] >= 4.0),
                ("编造 0", len(fabricated) == 0),
                ("kappa≥0.4", k_all is not None and k_all["kappa"] is not None and k_all["kappa"] >= 0.4),
            ]
            parts.append("建议达标线：" + "；".join(f"{name} {'达标' if ok else '未达标'}" for name, ok in checks) + "。")
        return " ".join(parts)

    # 填写模板
    template = TEMPLATE_PATH.read_text(encoding="utf-8") if TEMPLATE_PATH.exists() else "# ShoeZe 人工盲评报告\n\n{{SUMMARY}}\n"
    group_counts = f"{len(groups.get('system', []))} / {len(groups.get('control', []))}"
    group_note = (
        "系统组为确定性推荐 + Wiki 解释/证据引用（本轮生成固定 `EXPLAIN_MODE=wiki`，0 查询期 API）；"
        "对照组为 DeepSeek 直推，不给知识库/证据，因此没有引用。"
        "对照组的有据性预期为 1，有据性差异主要反映「引用可得性」，不等同于回答质量全面领先。"
        f"本轮 key 计数：系统 {key_data.get('counts', {}).get('system', '?')} / 对照 {key_data.get('counts', {}).get('control', '?')}。"
    )
    replacements = {
        "{{GENERATED_AT}}": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "{{DATA_SOURCE}}": str(main_path),
        "{{STATUS}}": status,
        "{{SUMMARY}}": status_line(),
        "{{TOTAL_ROWS}}": str(total_rows),
        "{{ANNOTATED_ROWS}}": str(len(annotated_rows)),
        "{{REL_ROWS}}": str(len(rel_records)),
        "{{GROUND_ROWS}}": str(len(ground_records)),
        "{{AUDIT_FILLED}}": str(audit_filled),
        "{{AUDIT_TOTAL}}": str(audit_total),
        "{{GROUP_COUNTS}}": group_counts,
        "{{METRICS_TABLE}}": metrics_table,
        "{{DIST_TABLE}}": dist_table,
        "{{GROUP_NOTE}}": group_note,
        "{{AUDIT_SUMMARY}}": "\n".join(audit_lines),
        "{{KAPPA_SECTION}}": kappa_section,
        "{{BADCASE_TABLE}}": badcase_table,
    }
    for k, v in replacements.items():
        template = template.replace(k, v)
    out_path = Path(args.out)
    out_path.write_text(template, encoding="utf-8")

    print(f"wrote {out_path}")
    print(status_line())
    print(f"annotated={len(annotated_rows)}/{total_rows} rel={len(rel_records)} ground={len(ground_records)} audit={audit_filled}/{audit_total}")
    print(f"mean_rel={fmt_mean(all_stats['rel'])} mean_ground={fmt_mean(all_stats['ground'])} fabricated={len(fabricated)}/{decidable}")
    if k_all and k_all["kappa"] is not None:
        print(f"kappa={k_all['kappa']:.3f}")


if __name__ == "__main__":
    main()
