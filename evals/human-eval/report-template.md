# ShoeZe 人工盲评报告

> 生成时间：{{GENERATED_AT}}
> 数据源：{{DATA_SOURCE}}
> 状态：{{STATUS}}

## 0. 结论摘要

{{SUMMARY}}

## 1. 样本与回填

| 项目 | 数值 |
| --- | --- |
| 盲评表总行数 | {{TOTAL_ROWS}} |
| 已回填行数 | {{ANNOTATED_ROWS}} |
| 有效相关性评分 | {{REL_ROWS}} |
| 有效有据性评分 | {{GROUND_ROWS}} |
| 编造抽查已填 | {{AUDIT_FILLED}} / {{AUDIT_TOTAL}} |
| 系统组 / 对照组 | {{GROUP_COUNTS}} |

## 2. 指标

{{METRICS_TABLE}}

### 2.1 评分分布

{{DIST_TABLE}}

### 2.2 分组说明

{{GROUP_NOTE}}

## 3. 编造抽查

{{AUDIT_SUMMARY}}

## 4. 与 LLM 裁判的一致性

{{KAPPA_SECTION}}

## 5. Badcase 清单

{{BADCASE_TABLE}}

## 6. 局限

- 100 份 Top-10 ≈ 1000 条结果审核（≥200 pair），但只覆盖 100 个需求，不能代表全部用户。
- 对照组按要求无引用，盲评并非完全盲（「无来源」可推断为对照组）；评分时只能尽量按内容判断。
- 编造抽查只抽 20 条；0 条编造不等于总体 0，只能说明抽查样本内未发现。
- LLM 裁判与人工评分的一致性只用于校准自动裁判，不能替代人工。
- 建议达标线是预设门槛，不是行业标准；分组均值只作对比，不单独设线。
