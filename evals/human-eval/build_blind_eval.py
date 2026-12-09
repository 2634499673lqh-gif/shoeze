#!/usr/bin/env python3
"""把系统组/对照组输出拼成盲评表（xlsx + csv），并抽 20 条引用做编造抽查。

运行：
  python3 evals/human-eval/build_blind_eval.py

输入：demands.json、key.json、system.json、control.json
输出：
  blind-eval.xlsx   （主表 + 评分说明 + 编造抽查）
  blind-eval.csv    （仅主表，方便脚本/Excel 兼容）
  audit-sample.json （20 条抽查的机器可读版本）

注意：组别映射只在 key.json；主表不写组别，行序已打乱。
"""
import csv
import json
import random
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

HERE = Path(__file__).resolve().parent
SEED = 20261209
AUDIT_SEED = SEED + 3

key = json.loads((HERE / "key.json").read_text(encoding="utf-8"))
system = json.loads((HERE / "system.json").read_text(encoding="utf-8"))["outputs"]
control = json.loads((HERE / "control.json").read_text(encoding="utf-8"))["outputs"]

HEADERS = [
    "编号",
    "需求",
    "10 双鞋（鞋名 + 理由 + 引用原文与来源链接）",
    "❌ 不该出现的鞋（填编号）",
    "⬆️ 该更靠前的鞋及目标位次（如前3/前5）",
    "整体相关性 1-5",
    "整体有据性 1-5",
    "备注",
]

HEADER_FILL = PatternFill("solid", fgColor="1F4E78")
HEADER_FONT = Font(name="Arial", bold=True, color="FFFFFF", size=10)
BODY_FONT = Font(name="Arial", size=10)
SHOE_FONT = Font(name="Arial", size=8)
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP_TOP = Alignment(wrap_text=True, vertical="top")
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)


def format_list(row: dict) -> str:
    out = system[row["demandId"]] if row["group"] == "system" else control[row["demandId"]]
    lines = []
    for shoe in out["shoes"]:
        lines.append(f'{shoe["rank"]}. {shoe["name"]}')
        lines.append(f'   理由：{shoe["reason"] or "（无理由）"}')
        cits = shoe.get("citations") or []
        if cits:
            joined = "；".join(
                f'「{c["quote"]}」— {c.get("platform", "")} {c.get("url", "")}'.strip()
                for c in cits
            )
            lines.append(f"   引用：{joined}")
        else:
            lines.append("   引用：无来源")
    return "\n".join(lines)


def style_header(ws, ncols: int, height: int = 30):
    for c in range(1, ncols + 1):
        cell = ws.cell(row=1, column=c)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = CENTER
        cell.border = BORDER
    ws.row_dimensions[1].height = height


def build_main_sheet(wb: Workbook):
    ws = wb.active
    ws.title = "盲评表"
    ws.append(HEADERS)
    style_header(ws, len(HEADERS), 36)

    for row in key["rows"]:
        ws.append(
            [
                row["blindId"],
                row["text"],
                format_list(row),
                "",
                "",
                "",
                "",
                "",
            ]
        )

    widths = {"A": 8, "B": 42, "C": 118, "D": 16, "E": 20, "F": 11, "G": 11, "H": 18}
    for col, width in widths.items():
        ws.column_dimensions[col].width = width

    for r in range(2, len(key["rows"]) + 2):
        ws.row_dimensions[r].height = 409
        for c in range(1, len(HEADERS) + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = SHOE_FONT if c == 3 else BODY_FONT
            cell.alignment = WRAP_TOP if c in (2, 3, 4, 5, 8) else CENTER

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:H{len(key['rows']) + 1}"

    dv = DataValidation(type="whole", operator="between", formula1="1", formula2="5", allow_blank=True)
    dv.error = "请填 1–5 的整数"
    dv.errorTitle = "分数范围"
    dv.prompt = "1–5 分，5 最好"
    dv.promptTitle = "整体评分"
    ws.add_data_validation(dv)
    dv.add(f"F2:G{len(key['rows']) + 1}")

    ws["D1"].comment = Comment("填鞋序号，多个用逗号分隔（如 3,7）。只填“明显不该出现”的鞋。", "human-eval")
    ws["E1"].comment = Comment("填鞋序号 + 目标位次，如 7→前3；多个用分号分隔。", "human-eval")
    ws["F1"].comment = Comment("5=完全贴合；4=很贴合；3=能穿但不贴；2=较不贴；1=明显不合适。", "human-eval")
    ws["G1"].comment = Comment("5=引用明显支撑；4=多数支撑；3=部分支撑；2=引用很弱；1=无引用/空口。", "human-eval")


def build_guide_sheet(wb: Workbook):
    ws = wb.create_sheet("评分说明")
    ws.column_dimensions["A"].width = 28
    ws.column_dimensions["B"].width = 118
    ws.merge_cells("A1:B1")
    ws["A1"] = "ShoeZe 人工盲评：评分说明与操作口径"
    ws["A1"].font = Font(name="Arial", bold=True, size=14, color="1F4E78")
    ws["A1"].alignment = Alignment(vertical="center")
    ws.row_dimensions[1].height = 30

    rows = [
        ("目的", "把「LLM 自动裁判」升级为「真人盲评」。你只按需求内容打分，不需要知道哪份来自系统、哪份来自 DeepSeek 直推。"),
        ("样本量", "100 个真实选鞋需求 × 每份 Top-10 = 1000 条结果审核（≥200 pair 的最低要求已覆盖；本协议按 1000 条鞋-需求对执行）。"),
        ("分组", "50 份系统管线（确定性推荐 + Wiki 解释/引用）+ 50 份 DeepSeek 直推（不给知识库/证据）。组别随机、行序打乱，映射在 key.json，评完前勿看。"),
        ("盲评局限", "对照组按要求没有引用，所以“引用：无来源”的行大概率是对照组；这是协议固有局限。请只按内容判断，不要按“有没有引用”直接给组别分。"),
        ("预计时长", "每份 1–2 分钟；100 份约 2–3.5 小时；编造抽查 20 条约 15–20 分钟。建议分 3–4 次完成，避免疲劳。"),
        ("填写顺序", "先填完「盲评表」100 行，再做「编造抽查」，最后才看 key.json。不要在评分前打开抽查页或 key。"),
        ("错误包含", "❌ 列填“明显不该出现”的鞋序号：位置/场地/预算明显不符、假鞋/不存在、与需求冲突、重复鞋。不要因为“不够好/不够强”就填。多个用逗号，如 3,7。"),
        ("排序问题", "⬆️ 列填“该更靠前”的鞋序号 + 目标位次，如 7→前3、2→前5；多个用分号。只填确实影响选择的问题，不要把所有鞋都往上提。"),
        ("相关性 1-5", "5=完全贴合需求（位置/场地/预算/打法/脚型都对）；4=很贴合，有小短板；3=能穿但不贴，只能算备选；2=较不贴，有明显冲突；1=明显不合适。"),
        ("有据性 1-5", "5=理由中的引用明显支撑说法（原文能找到且意思一致）；4=多数引用支撑；3=部分支撑、部分泛泛；2=引用很弱/几乎不支撑；1=无引用、空口或明显编造。无引用一律按 1 分。"),
        ("编造抽查", "从全部引用中固定随机抽 20 条。逐条打开链接核对：原文是否存在（是/否/无法核验）+ 是否支撑（是/否/部分）。链接打不开记“无法核验”，不要猜。"),
        ("建议达标线", "相关性均值 ≥4.0；有据性均值 ≥4.0；编造 0 条（抽查中“原文不存在”或“不支撑”均为 0）；与 LLM 裁判的列表级 kappa ≥0.4。"),
        ("统计口径", "错误包含率 = 含 ❌ 的需求数 / 已评需求数；鞋位级错误率 = ❌ 鞋数 / (已评需求数×10)；排序问题率 = 含 ⬆️ 的需求数 / 已评需求数；编造率 = 抽查中“不存在或不支撑”条数 / 可判定抽查条数。"),
        ("LLM 裁判一致性", "列表级 kappa：人工整体相关性 ≥4 记为“好”，LLM 裁判 10 双平均相关性 ≥2.0（0–3 分制）记为“好”，对 100 份列表做 Cohen's kappa。它不是人工评分的替代，只用于校准自动裁判。"),
        ("诚实提醒", "不要替系统“脑补”理由；看不懂就按 1 分有据性。也不要因为鞋款冷门就判错——只按需求匹配度和引用支撑判断。"),
    ]
    r = 2
    for k, v in rows:
        ws.cell(row=r, column=1, value=k).font = Font(name="Arial", bold=True, size=10)
        ws.cell(row=r, column=1).alignment = WRAP_TOP
        ws.cell(row=r, column=1).fill = PatternFill("solid", fgColor="DDEBF7")
        ws.cell(row=r, column=2, value=v).font = Font(name="Arial", size=10)
        ws.cell(row=r, column=2).alignment = WRAP_TOP
        ws.row_dimensions[r].height = 48 if len(v) < 70 else 62
        r += 1
    ws.freeze_panes = "A2"


def collect_citations():
    records = []
    for row in key["rows"]:
        if row["group"] != "system":
            continue
        out = system[row["demandId"]]
        for shoe in out["shoes"]:
            for c in shoe.get("citations") or []:
                records.append(
                    {
                        "blindId": row["blindId"],
                        "demandId": row["demandId"],
                        "demand": row["text"],
                        "shoe": shoe["name"],
                        "quote": c["quote"],
                        "url": c["url"],
                        "platform": c.get("platform", ""),
                    }
                )
    return records


def build_audit_sheet(wb: Workbook, sample):
    ws = wb.create_sheet("编造抽查")
    headers = ["抽查编号", "需求", "鞋", "引用原文", "来源链接", "原文是否存在", "是否支撑", "备注"]
    ws.append(headers)
    style_header(ws, len(headers), 30)
    for i, rec in enumerate(sample, 1):
        ws.append([f"A{i:02d}", rec["demand"], rec["shoe"], rec["quote"], rec["url"], "", "", ""])
    widths = {"A": 9, "B": 42, "C": 22, "D": 60, "E": 46, "F": 14, "G": 12, "H": 18}
    for col, width in widths.items():
        ws.column_dimensions[col].width = width
    for r in range(2, len(sample) + 2):
        ws.row_dimensions[r].height = 54
        for c in range(1, len(headers) + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = BODY_FONT
            cell.alignment = WRAP_TOP if c in (2, 3, 4, 5, 8) else CENTER
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:H{len(sample) + 1}"

    dv1 = DataValidation(type="list", formula1='"是,否,无法核验"', allow_blank=True)
    dv1.error = "请选：是 / 否 / 无法核验"
    ws.add_data_validation(dv1)
    dv1.add(f"F2:F{len(sample) + 1}")
    dv2 = DataValidation(type="list", formula1='"是,否,部分"', allow_blank=True)
    dv2.error = "请选：是 / 否 / 部分"
    ws.add_data_validation(dv2)
    dv2.add(f"G2:G{len(sample) + 1}")

    note_row = len(sample) + 3
    ws.cell(row=note_row, column=1, value="说明").font = Font(bold=True)
    ws.cell(
        row=note_row,
        column=2,
        value="本页 20 条引用固定随机抽取自系统组；请先完成主表评分再填本页。"
        "原文是否存在：是/否/无法核验；是否支撑：是/否/部分。链接打不开记“无法核验”，不要猜。",
    ).font = BODY_FONT
    ws.cell(row=note_row, column=2).alignment = WRAP_TOP
    ws.merge_cells(start_row=note_row, start_column=2, end_row=note_row, end_column=8)
    ws.row_dimensions[note_row].height = 40


def write_csv(sample):
    path = HERE / "blind-eval.csv"
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(HEADERS)
        for row in key["rows"]:
            w.writerow([row["blindId"], row["text"], format_list(row), "", "", "", "", ""])

    audit_path = HERE / "audit-sample.csv"
    audit_headers = ["抽查编号", "需求", "鞋", "引用原文", "来源链接", "原文是否存在", "是否支撑", "备注"]
    with audit_path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(audit_headers)
        for i, rec in enumerate(sample, 1):
            w.writerow([f"A{i:02d}", rec["demand"], rec["shoe"], rec["quote"], rec["url"], "", "", ""])
    return path, audit_path


def main():
    wb = Workbook()
    build_main_sheet(wb)
    build_guide_sheet(wb)
    citations = collect_citations()
    rnd = random.Random(AUDIT_SEED)
    sample = rnd.sample(citations, 20) if len(citations) >= 20 else citations
    build_audit_sheet(wb, sample)

    xlsx = HERE / "blind-eval.xlsx"
    wb.save(xlsx)
    csv_path, audit_csv = write_csv(sample)
    (HERE / "audit-sample.json").write_text(
        json.dumps(
            {
                "seed": AUDIT_SEED,
                "totalCitations": len(citations),
                "sampled": len(sample),
                "records": sample,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print("wrote", xlsx)
    print("wrote", csv_path)
    print("wrote", audit_csv)
    print("wrote", HERE / "audit-sample.json")
    print(f"citations={len(citations)} sampled={len(sample)}")


if __name__ == "__main__":
    main()
