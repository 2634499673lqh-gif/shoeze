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
- M1 起步：数据结构（`scripts/models.py`）、seed 鞋库 65 双 / 9 品牌（`data/shoes.seed.json`，待核验）、校验与质量报告脚本（`scripts/validate_seed.py` → `docs/quality-report.md`）
- 定时任务：云端每小时自动推进（`ca_WMW7FFFRBZO5RJQHCVQJVFZ2GV`，首次 2026-11-30 08:49 UTC）

## 进行中

- M1：扩充鞋库至 80–120 双；采集骨架；LLM 抽取（Mock 起步）；证据覆盖校验

## 阻塞项 / 待用户提供

- 无（M1 的 LLM 抽取可先用 Mock/免费额度；真实抽取到 M1 后段再定）
- 可选：GitHub 仓库地址（推送与异步续跑）
- M2 前：DeepSeek API Key（只放 `.env`，不进仓库）

## 下一步

1. 扩充型号清单至 80–120（现役在售为准，价格校准）
2. 采集骨架与证据 schema（低频、仅存摘要与链接）
3. LLM 抽取 Mock 管线 + 覆盖率校验

