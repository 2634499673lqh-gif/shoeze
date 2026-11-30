# STATUS

- 当前里程碑：M1（数据管线与鞋库）
- 更新时间：2026-11-30
- 状态：M0 已完成，M1 待启动

## 已完成

- 需求打磨（grill-me 访谈，14 项决策定稿）
- SPEC v1.0 / v1.1（`docs/SPEC.md`，含工作方式与验收）
- M0：工程骨架、深色三屏 UI（Mock）、追问交互、Provider 抽象
- 验收产物：`artifacts/screenshots/01-home.png`、`02-clarify.png`、`03-results.png`、`04-results-mobile.png`
- 自检：`tsc --noEmit` 通过；`next build` 通过

## 进行中

- M1：数据管线与鞋库（采集骨架 → LLM 抽取 → 校验 → 质量报告 → 落库 → 向量预计算）

## 阻塞项 / 待用户提供

- 无（M1 的 LLM 抽取可先用 Mock/免费额度；真实抽取到 M1 后段再定）
- 可选：GitHub 仓库地址（推送与异步续跑）
- M2 前：DeepSeek API Key（只放 `.env`，不进仓库）

## 下一步

1. M1 数据 schema 与采集骨架
2. 品牌/型号清单初版（6–8 品牌 × 约 12–15 双）
