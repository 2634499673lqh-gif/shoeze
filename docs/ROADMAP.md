# ROADMAP

每个里程碑以"可视化验收包"结束：截图 / 内嵌预览 / 可运行包 + 自检结果。

## M0 · 骨架与可见 UI（已完成）

- [x] Next.js + Tailwind 工程初始化，类型检查通过
- [x] 深色科技风设计令牌（颜色 / 字体 / 背景网格）
- [x] 首页：12 维表单 + 自然语言输入双入口
- [x] 追问交互：Mock 1 轮追问 → 跳转结果页
- [x] 结果页：Top10 卡片（分数环 / 雷达图 / 标签 / 证据 chips / 对比选择）
- [x] Provider 抽象：`LLMProvider` 接口 + `MockProvider` + `DeepSeekProvider` 占位
- [x] README 运行说明
- 验收：本地 `npm run dev` 可走通"表单/一句话 → 追问 → Top10"，截图交付

## M1 · 数据管线与鞋库（Mock 管线已通，真实数据待接）

- [x] 鞋库 seed：91 双 / 9 品牌（`data/shoes.seed.json`，价格与在售待人工抽查）
- [x] 采集骨架 `scripts/collect.py`（Hupu/Bilibili/Shihuo 适配器占位，`--mock` 可跑）
- [x] Mock 证据管线：1116 条证据（`scripts/make_mock_evidence.py`，mock:// 溯源标记）
- [x] SQLite 落库 + FTS5 trigram（`data/shooze.db`，`scripts/build_db.py`）
- [x] 覆盖率校验 + 质量报告（`scripts/validate_pipeline.py` → `docs/quality-report.md`，low_coverage=0）
- [x] 真实采集适配器：B站测评（cookie 风控绕过 + 型号相关性过滤 + 规则抽取），195 条严格匹配真实证据 / 68 双
- [ ] LLM 结构化抽取替换规则抽取（需 DeepSeek key）
- [x] 资产 manifest：AI 插画兜底已上线并标记（官方图待接入）
- [x] bge 向量真实预计算（bge-small-zh-v1.5 · 91 双 · 运行时余弦召回已接入）
- 验收：80–120 双鞋入库，每双 ≥10 条证据，质量报告可读 —— Mock 阶段已达标

## M2 · 推荐引擎与 Agent 循环（核心已通，DeepSeek 待接）

- [x] 加权打分引擎（`src/config/weights.ts` + `src/lib/core/scoring.ts`，纯函数确定性）
- [x] 硬约束过滤 + FTS5 trigram 召回（`src/lib/core/filter.ts` / `engine.ts` / `data/db.ts`）
- [x] 证据聚合子分入库（`scripts/compute_subscores.py`，91 双 × 10 维）
- [x] LangGraph.js 状态图：intake → clarify* → recommend → verify（`src/lib/agent/graph.ts`）
- [x] 工具：extract_profile / recall+score_fit / retrieve_evidence / verify（compare 待做）
- [x] `/api/agent` 路由 + 真实鞋库冒烟通过（追问/推荐/自检全链路）
- [x] 单测 19/19 通过
- [ ] DeepSeek Provider 接通，追问与解释真实生成（需用户 key）
- [ ] LLM 解释层（grounded reason）+ compare 工具
- 验收：真实数据下 Top10 可解释，追问有效 —— 确定性部分已达标，解释待 LLM

## M3 · UI 完整化（主体完成）

- [x] 首页/追问/结果页接真实 `/api/agent`（保留 Mock 回退）
- [x] 详情页：证据溯源、维度拆解、按维度筛选证据（`/shoe/[id]` + `/api/evidence/[id]`）
- [x] 对比页：2–3 双横评，逐维最优高亮（`/compare?ids=…`）
- [x] 反馈按钮入库（`/api/feedback` → `data/feedback.jsonl`）
- [x] 截图验收 05–12（首页/追问/结果/详情/对比/反馈）
- [ ] 限流与每日预算封顶提示（M5 部署时一并做）
- 验收：三屏全链路可点，深色视觉一致 —— 已达标

## M4 · 评估（确定性部分完成）

- [x] 40 条画像测试集（10 典型 / 10 极端 / 10 冲突 / 10 held-out）+ 5 追问链路
- [x] 确定性指标全 100%：解析 / 硬约束 / 确定性 / 完整性 / 自检 / 追问；P95 ≈ 32ms（150 双 + 向量召回）
- [x] `evals/report.md`（`npm run eval` 可复跑）
- [x] NDCG@10 = 0.928 / 平均相关性 1.69 / 解释有据率 100%（40 画像含 held-out；evals/ndcg-report.md + llm-report.md）
- 验收：评测报告进 README —— 已达标

## M5 · 部署与发布（护栏完成，公网待账号）

- [x] IP 限流 30/分 + 每日 5000 封顶 + 10 分钟缓存降级（实测 429 / HIT）
- [x] README：架构图、运行说明、评测数据、数据诚实性声明
- [ ] 公网部署（Vercel / Cloudflare，需用户账号）
- 验收：公网可访问 —— 待用户提供部署账号

## V2（备选）· 多 Agent 演进

- [ ] 澄清 / 复核子 Agent，与单 Agent 用同一评估集对比
- [ ] 用数据说明拆分收益
