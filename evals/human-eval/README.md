# 人工盲评工具包（100 份 Top-10 / 1000 条结果审核）

这套工具把「LLM 自动裁判」升级为「真人盲评」：100 个真实选鞋需求，每个需求一份 Top-10 列表，共 **100 份列表 ≈ 1000 条鞋-需求对**，已覆盖 `≥200 pair` 的最低要求。表格是给真人填的，**没有预打分**。

## 文件

| 文件 | 用途 |
| --- | --- |
| `blind-eval.xlsx` | **交付主表**：Sheet「盲评表」100 行；Sheet「评分说明」；Sheet「编造抽查」20 条 |
| `blind-eval.csv` | 主表 CSV 备份，方便脚本/Excel 兼容 |
| `audit-sample.csv` | 编造抽查 CSV 备份 |
| `key.json` | 50 系统组 / 50 对照组映射。**评完前勿看** |
| `demands.json` | 100 条固定种子需求（seed=20261209）及覆盖元数据 |
| `system.json` | 系统组 50 份输出（确定性推荐 + Wiki 解释/引用） |
| `control.json` | 对照组 50 份输出（DeepSeek 直推，无知识库/证据） |
| `llm-judge.json` | 100 份列表的 LLM 裁判分数（0–3/双），用于和人工评分算 kappa |
| `audit-sample.json` | 20 条抽查的机器可读版本 |
| `api-cost.json` | 本轮 DeepSeek 实际 token 与估算花费 |
| `report-template.md` | 报告模板 |
| `report.md` | 回填后由 `analyze.py` 生成（当前未生成，避免空报告误导） |
| `gen_demands.py` | 固定种子生成 100 条需求 |
| `make_plan.py` | 固定种子分层分配 50/50、打乱行序、生成 key |
| `gen_system.ts` | 跑系统管线，生成 `system.json`（0 查询期 API） |
| `gen_control.ts` | 调 DeepSeek 直推，生成 `control.json`（带预算护栏） |
| `judge_lists.ts` | 调 DeepSeek 做列表级 LLM 裁判，生成 `llm-judge.json` |
| `build_blind_eval.py` | 拼 xlsx/csv、抽 20 条引用 |
| `analyze.py` | 读回填表，算指标/badcase/kappa，生成 `report.md` |

## 协议

### 1. 样本

- **100 个真实选鞋需求**，固定种子 `20261209`，`demands.json` 可复现。
- 覆盖：位置（后卫 34 / 锋线 33 / 内线 33）、场地（室内 34 / 室外 33 / 混合 33）、预算档（300–2000，5 档）、体重（≤70 / 71–85 / ≥86）、打法（突破/投射/背身/防守/组织/快攻/三分）、偏好（10 维）、脚型（宽/窄/标准/扁平/高足弓/高脚背/正常足弓）、频率、年龄。
- 每个需求出 **1 份 Top-10**；共 **100 份列表 = 1000 条结果审核**。`≥200 pair` 是最低要求，本协议按 1000 条 pair 执行。

### 2. 两组

- **系统组 50 份**：现有确定性推荐（硬约束 → FTS/向量召回 → 10 维加权 → 多样性重排）+ Wiki 解释/证据引用。本轮生成固定 `EXPLAIN_MODE=wiki`（现有确定性 Wiki 解释，0 查询期 API），以便把差异集中在「知识库/证据」而不是查询期模型措辞。
- **对照组 50 份**：DeepSeek 直推，提示词明确不给知识库、检索结果或证据，只凭模型自身知识推荐 10 双鞋 + 理由。
- **分配**：按位置分层随机 50/50（后卫 17/17、锋线 17/16、内线 16/17），再用固定种子打乱 100 行顺序，生成 `H001–H100`。
- **隐藏**：主表不写组别；组别映射只在 `key.json`。**评完前不要打开 key。**

### 3. 盲评表

每行一个需求，列为：

`编号 | 需求 | 10 双鞋（鞋名+理由+引用原文与来源链接；无来源标「无来源」） | ❌ 不该出现的鞋（填编号） | ⬆️ 该更靠前的鞋及目标位次（如前3/前5） | 整体相关性 1-5 | 整体有据性 1-5 | 备注`

- 鞋序号 1–10 已在单元格内标好，填 ❌/⬆️ 时直接填序号。
- 相关性 5=完全贴合，3=能穿但不贴，1=明显不合适；有据性 5=引用明显支撑，1=无引用/空口。
- 预计每份 1–2 分钟；100 份约 2–3.5 小时。
- 先填完主表，再做「编造抽查」，最后才看 `key.json`。

### 4. 编造抽查

- 从系统组全部引用中固定随机抽 **20 条**（seed=20261209+3），列需求、鞋、引用原文、来源链接。
- 真人核对两列：**原文是否存在**（是/否/无法核验）与**是否支撑**（是/否/部分）。
- 链接打不开记「无法核验」，不要猜。
- 20 条约 15–20 分钟。

### 5. 指标与建议达标线

由 `analyze.py` 输出：

- 相关性均值、有据性均值（总体 + 系统组/对照组）
- 需求级错误包含率、鞋位级错误率、排序问题率
- 编造率（原文不存在或不支撑 / 可判定抽查条数）
- 与 LLM 裁判的列表级 Cohen's kappa
- badcase 清单

**建议达标线**（预设门槛，不是行业标准）：

| 指标 | 建议线 |
| --- | --- |
| 相关性均值 | ≥4.0 |
| 有据性均值 | ≥4.0 |
| 编造 | 0 条（抽查中“不存在/不支撑”均为 0） |
| 与 LLM 裁判的列表级 kappa | ≥0.4 |

kappa 口径：人工整体相关性 ≥4 记为「好」，LLM 裁判 10 双平均相关性 ≥2.0（0–3 分制）记为「好」，对同一批列表做 Cohen's kappa。LLM 裁判只看需求 + 鞋名/理由，不看组别与引用；它仍是自动代理，不是人工评分的替代。

## 怎么填、怎么跑

依赖：Python 3.10+、`openpyxl`（`python3 -m pip install openpyxl`）；Node/tsx 已在仓库 `package.json` 中。

1. 打开 `blind-eval.xlsx`，先读「评分说明」。
2. 逐行填「盲评表」的 D–H 列；分数列有 1–5 下拉。
3. 填完主表后，做「编造抽查」的 F/G 列。
4. 保存后运行：

```bash
python3 evals/human-eval/analyze.py
# 或 CSV 路径：
python3 evals/human-eval/analyze.py --csv
```

输出 `evals/human-eval/report.md`。脚本只读回填表与 key，不改评分。

## 复现生成（可选）

```bash
python3 evals/human-eval/gen_demands.py
python3 evals/human-eval/make_plan.py
LLM_PROVIDER=mock EXPLAIN_MODE=wiki npx tsx evals/human-eval/gen_system.ts
node --env-file=.env --import tsx evals/human-eval/gen_control.ts
node --env-file=.env --import tsx evals/human-eval/judge_lists.ts
python3 evals/human-eval/build_blind_eval.py
```

## 本轮实际花费

- 对照组 50 次 + LLM 裁判 100 次，共 **150 次 DeepSeek 调用**；`api-cost.json` 记录 **¥0.307714**（按保守价 ¥2/M input、¥8/M output 估算；实际账单以平台为准），低于 ¥1 上限。
- 系统组 0 查询期 API（`EXPLAIN_MODE=wiki`）；本地 SQLite/向量/推荐 0 API。

## 诚实边界

- **不是完全盲**：对照组按要求没有引用，带引用的行基本可推断为系统组。这是协议固有局限；评分时请只按内容判断，不要按“有没有引用”直接给组别分。
- 系统组解释固定为 Wiki 确定性路径，不是默认 `hybrid` 查询期 LLM 路径；这轮目的是隔离「知识库/证据」的贡献，并把成本压到 0。
- 100 个需求不能代表全部用户；20 条抽查的 0 编造也不等于总体 0。
- LLM 裁判是自动代理，kappa 只用于校准，不替代人工。
- 建议达标线是项目预设，不是行业标准；分组均值只作对比，不单独设线。
- 未改推荐/检索核心逻辑；本轮只新增 `evals/human-eval/` 与文档。
