# STATUS

- 当前里程碑：M1 收尾（真实数据待接）+ M2 已启动
- 更新时间：2026-11-30
- 状态：M0 完成；M1 Mock 管线全通；M2 确定性评分核心完成（8/8 单测）

## 已完成

- 需求打磨（grill-me 访谈，14 项决策定稿）
- SPEC v1.1（`docs/SPEC.md`，含工作方式与验收）
- M0：工程骨架、深色三屏 UI（Mock）、追问交互、Provider 抽象
- 验收产物：`artifacts/screenshots/01-home.png`、`02-clarify.png`、`03-results.png`、`04-results-mobile.png`
- M1 Mock 管线（全部脚本可重跑）：
  - seed 鞋库 **91 双 / 9 品牌**（`data/shoes.seed.json`）
  - Mock 证据 **1116 条**（`data/evidence.mock.jsonl`，mock:// 标记）
  - SQLite + FTS5 trigram 落库（`data/shooze.db`）
  - 覆盖率校验通过：每双 ≥10 证据、≥5 维度，low_coverage=0，errors=0（`docs/quality-report.md`）
  - 采集骨架 `scripts/collect.py`（真实适配器占位）；embed placeholder
- M2 起步：权重配置 `src/config/weights.ts` + 纯函数评分 `src/lib/core/scoring.ts`
  - `npm test` 8/8 通过；`tsc --noEmit` 通过
- 定时任务：云端每小时自动推进（`ca_WMW7FFFRBZO5RJQHCVQJVFZ2GV`）

## 进行中

- M2：硬约束过滤 + 混合召回（FTS5 已就绪，向量待真实 embed）
- M1 真实化：采集适配器、LLM 抽取、图片资产、bge 向量

## 阻塞项 / 待用户提供

- DeepSeek API Key（M2 接 LangGraph 真实追问/解释时需要；只放 `.env`）
- 可选：GitHub 仓库地址 + token（晚上用户提供后推送）

## 下一步

1. M2：硬约束过滤 + FTS5 召回 + score_fit 工具（接 SQLite）
2. M2：LangGraph.js 状态图骨架（MockProvider 先跑通）
3. M1：真实采集适配器与 LLM 抽取（拿到 key 后）