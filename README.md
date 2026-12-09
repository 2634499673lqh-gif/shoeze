# ShoeZe · 鞋择

面向篮球爱好者的选鞋 Agent（作品集项目）。

输入 12 维画像或一段自然语言，Agent 自主决定「追问还是直接推荐」，输出带适配度评分与可溯源证据的 Top 10 篮球鞋。

## 架构

```mermaid
flowchart TB
  U["自然语言 / 12 维表单"] --> A1["POST /api/agent<br/>LangGraph 状态机"]
  U --> A2["POST /api/ask<br/>工具调用循环"]

  subgraph Agent["Agent 层（确定性骨架 + LLM 只做语言/规划）"]
    A1 --> IN["intake 解析画像"]
    IN -->|"缺预算/场地/位置"| CL["clarify ≤2 轮"]
    CL --> IN
    IN -->|"字段齐"| RE["recommend：硬约束 → FTS5+bge 召回 → 加权评分 → 多样性 Top10"]
    RE --> VE["verify 自检"]
    A2 --> TL["planner：DeepSeek function calling / Mock"]
    TL --> T1["search_shoes"]
    TL --> T2["get_evidence"]
    TL --> T3["compare_shoes"]
    TL --> T4["get_coverage"]
    T1 --> TR["trace：planner/tool/final"]
    T2 --> TR
    T3 --> TR
    T4 --> TR
  end

  VE --> EX["解释层：Wiki·LLM / RAG / 确定性模板"]
  T1 --> DB
  T2 --> DB
  T3 --> DB
  EX --> DB[("SQLite<br/>152 双 · 2448 条真实证据<br/>FTS5 + bge-small-zh 向量")]

  subgraph Offline["离线数据管线（查询期零成本）"]
    C["采集 B站 / 识货 / 虎扑 / 专栏 / 评论"] --> G["来源闸门 + 作者去重"]
    G --> ASR["faster-whisper ASR + 同音错字闸门"]
    ASR --> LX["DeepSeek 逐条逐维抽取"]
    LX --> SC["维度子分（向 5 收缩）"]
    SC --> W["Wiki 页 150 · 逐字引文核查 · 覆盖状态"]
    W --> DB
  end
```

- **确定性骨架**：过滤 / 召回 / 打分 / 限额全部纯函数，同输入必同输出
- **LLM 决策层**（DeepSeek，OpenAI 兼容）：追问措辞、解释生成、工具调用规划；开发期 MockProvider 零成本
- **解释层双路径**：RAG（Top3 snippet）与 LLM Wiki（写入期编译 + 逐字核查 + 查询期引文护栏），`EXPLAIN_MODE` 切换，默认 hybrid
- **工具调用层**：4 个只读工具由模型规划调用，工具结果写入 trace；模型不直接产出鞋款/分数
- **运行护栏**：IP 限流 30 次/分 · 每日 5000 请求封顶 · 10 分钟结果缓存降级

## 功能

- 首页双入口：12 维表单 / 一句话描述
- 偏好开关：点选特别在意的维度（缓震/耐磨/轻量…）即权重 ×1.5，不勾选按位置/场地通用权重；自然语言里的「缓震/耐磨」同样会转成开关
- Agent 追问：缺预算/场地/位置时定向追问（≤2 轮），回答后继续
- 结果页：Top10 分数环 + 6 维雷达 + 维度条 + 自检状态
- 结果页可原地再调整：改预算/场地/位置/偏好后重跑同一条 Agent 链路（确定性骨架 + LLM 解释），保留追问轮次与已排除项
- 单双纠错：每张结果卡可点「不推荐这双？」选原因（太贵/太重/不够缓震…），系统据此改画像（加权重/降预算/排除该鞋）并立即重排
- 详情页：10 维拆解、证据清单、按维度筛选、MOCK/真实来源标记
- 对比页：2–3 双横评，逐维最优高亮
- 反馈入库：整体反馈与单双调整都写入 `data/feedback.jsonl`（含 `adjustment.profilePatch`），进入评估集

## 工具调用问答（P11，`POST /api/ask`）

把检索、证据、对比、覆盖注册成 4 个只读工具。模型（DeepSeek function calling）只决定「调哪个、调几次」，执行、参数校验、预算/轮数护栏都在服务端；模型不直接产出鞋款或分数。每次运行返回 `trace`（planner/tool/final + 耗时），便于复盘的失败归因。

```bash
# 零成本：Mock 驱动（确定性脚本：检索 → 证据 → 回答）
curl -s localhost:3000/api/ask -H 'content-type: application/json' \
  -d '{"input":"后卫 室外水泥地 预算800 想要耐磨","trace":true}' | jq

# 批量评估 + 单条 demo
npm run eval:tool
npm run demo:ask -- "后卫 室外 预算800 想要耐磨"
npm run demo:ask:live -- "后卫 室外 预算800 想要耐磨"   # 需 .env 里的 DeepSeek key，会消耗少量 token
```

Mock 驱动的 40 画像评估：工具调用成功率 100%（78/78）、回答锚定工具结果 100%、硬约束 100%、缺字段追问 5/5、非法参数/未知工具拦截 3/3、P95 36.5ms，报告见 `evals/tool-report.md`。**边界**：Mock 是确定性脚本，只证明工具契约与护栏，不代表真实 LLM 规划质量；live 模式的在线质量尚未做系统评估（仅做冒烟）。

## 解释层：RAG / LLM Wiki

`data/wiki/` 是离线编译的知识页：写入期把真实测评语料整理成「维度 → 正/负 claim → 逐字引文」，每条 claim 过两关（引文能在原文中找到；第二个 LLM 核查是否在说目标鞋、结论是否被引文蕴含、极性是否正确），配置名词与购买建议不算性能证据。Phase 1b 起每页带**覆盖状态**（`known` / `weak` / `unknown` / `conflict`）与 claim 类型（`perf` / `config` / `advice` / `fit` / `comment` / `off_dim` / `raw`）：unknown 维度解释时直接省略，weak 降调为「有测评提到」，conflict 必须正反并列；写入期标注零 LLM。查询期只读页面，不碰原始语料。

```bash
python3 scripts/wiki_compile.py --shoes <ids> --force   # 编译试点页 → data/wiki/*.json（需 .env）
node --env-file=.env --import tsx scripts/test_wiki_explain.ts   # 对照 wiki / wiki-llm / hybrid / rag
```

| `EXPLAIN_MODE` | 行为 | 查询期成本 |
| --- | --- | --- |
| `hybrid`（默认） | 有页面的鞋走 wiki-llm，缺页的鞋回退 RAG | 一次 LLM |
| `wiki-llm` | 已核验 claim + 查询期 LLM（引文不落地自动回退确定性理由） | 一次 LLM |
| `wiki` | 只读页面，确定性挑选 claim | 0 token |
| `rag` | 原 Top3 snippet + LLM | 一次 LLM |

Phase 1b 验证（20 鞋 × 4 画像 = 80 case，盲评）：Wiki·LLM 完全有据率 **96%** / 无据率 **0%** / 引文逐字准确率 **100%** / 分歧保留率 65% / 1276 tokens per case；Wiki·确定性 0 token 做到 **99%** / **0%** / **100%** / 27%；RAG·Top3 为 0% / 69% / 99% / 4% / 232 tokens；RAG·全文为 69% / 1% / 80% / 69% / 2197 tokens。报告见 `data/wiki/ab-report-phase1b3.md`，原始结果见 `data/wiki/ab-results-phase1b3.json`，人工抽检表见 `data/wiki/human-check-phase1b3.md`。Phase 1a 对照：Wiki·LLM 74%、确定性 22%。RAG·全文能看到全部语料，但引文逐字准确率明显低于 Wiki；Wiki 用可核验 claim 与覆盖标注把「过度推断」压到 0 无据。

Phase 2a 扩样（新增 40 双未调过的鞋，53 个 ok 页 × 4 画像 = 212 case）：Wiki·LLM **91%** 有据 / **0%** 无据 / **100%** 引文；Wiki·确定性 **94%** / **1%** / **100%** / 0 token。旧页 96.2% → 新页 87.9%，泛化成立但打折扣；新增鞋 7/40 为薄页（17.5%），且新页 known 维度只有 1.8%，说明下一步瓶颈是补来源而不是调 prompt。报告见 `data/wiki/ab-report-phase2a.md`。

板块一 补源攻坚（2026-12-04）：定位到薄页根因是「B 站视频 `desc` 只有 UP 主模板废话、测评内容在音频里」，加视频数量无效；改为补**作者原文长测**（媒体 / 虎扑长帖 / 识货笔记 / B 站专栏），并明确**不收平台 AI 摘要与聚合改写**、真实来源必须 https。顺带修掉「核查器输出被截断 → 整页核查失败却仍标 ok」的漏洞（改为分批核查 + 失败标记 `verified=false`，确定性路径不再使用未核验 claim）。

板块一 复核（同日第二轮，来源与可信度深挖）：**上一轮的「薄页率 3.3%」不成立**——旧薄页定义会把只有 ≤2 条可用性能 claim 的页面放行成 `ok`；按 `perf_claims ≥3 且 covered_dims ≥2` 重算，板块一结束时薄页是 9/60 = 15%。本轮修掉 8 个缺口：可信度真正进入 coverage（≥2 独立作者 + 去重可信度 ≥1.4，评论席 0.45 永不升 known）、统一来源质量闸门（假鞋档口 / 发售新闻 / 外网搬运 / 外网汇总 / 带货，采集·语料·鞋库·子分·抽取五处共用）、作者溯源补齐（Wiki 与 DB 都带作者，详情页展示作者名 + 可点击原文链接）、评论改为带标签弱证据、专栏正文抓取修复（限流空正文 + 富文本 ops）、前端权重徽标与计分对齐。补 9 条作者原文后：**60 页 ok 55 / thin 5（8.3%）**，known 维度 58/600（9.7%），542 条来源全部带作者、引用率 43.0%，767 条引文离线审计 miss=0、核查失败 0。仍薄 5 页为数据事实（衍生款串味 / 视频无正文 / 剔除假鞋档口后来源不足），B 站 CC 字幕已确认不可用。详见 `docs/quality-report.md` 板块一复核章节。

## 本地运行

```bash
npm install
python3 scripts/seed_shoes.py          # 鞋库 seed
python3 scripts/collect.py --mock      # Mock 证据（管线自检）
python3 scripts/collect.py --real      # 真实 B 站视频测评（低频）
python3 scripts/collect_comments.py    # B 站测评视频热评
python3 scripts/collect_articles.py    # B 站博主专栏长文
python3 scripts/collect_hupu.py        # 虎扑运动装备区长帖
python3 scripts/collect_shihuo.py      # 识货社区笔记（笔记↔goods 关联 + 别名过滤）
python3 scripts/enrich_reviews.py --all  # 抓测评原文：视频简介+热评、专栏全文
python3 scripts/llm_extract.py --all     # DeepSeek 逐条逐维情感抽取（-2~2 + 置信度）
python3 scripts/compute_subscores.py   # 多源证据 → 加权维度子分（LLM 优先，规则回退）
python3 scripts/build_db.py            # SQLite + FTS5
node scripts/embed.mjs                 # bge 向量预计算（经 hf-mirror 下载模型）
# 一步完成：建库 + 向量 + 构建清单 + 数据自检（推荐）
npm run data:build
npm run data:health                    # 全量体检（含文档数字一致性）
python3 scripts/validate_pipeline.py   # 质量报告
python3 scripts/make_human_check.py    # 生成 Wiki 人工抽检表（data/wiki/human-check.md）
npm run eval:tool                      # 工具调用闭环评估（Mock，零成本）
npm run demo:ask -- "后卫 室外 预算800" # 打印工具调用 trace
npm run repro                          # 一键零 API 复现（安装→建库→体检→测试→评估→demo）
npm run dev                            # http://localhost:3000
```

> 仓库已附带构建好的 `data/shooze.db` 与证据 jsonl，**克隆后 `npm install && npm run dev` 即可直接跑**，无需重新采集。

> `data/shooze.db` 视为**构建产物**（入库只为 clone-and-run 方便，不要手工改库）：改动 seed / 证据 / 抽取后运行 `npm run data:build` 重建；`data/build-manifest.json` 记录输入文件 sha256、DB sha256 与行数，`npm run data:health` 会检测「DB 与输入不一致 / 向量未生成 / 文档数字陈旧」并返回非零退出码。生产启动可设 `SHOOZE_STRICT_DATA=1`，向量缺失时直接启动失败而不是静默退化。

### GitHub Codespaces 在线预览（无需本地环境）

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/2634499673lqh-gif/shoeze)

1. 点上方按钮（或仓库 **Code → Codespaces → Create codespace on master**）
2. 首次创建自动执行 `npm ci`（2–5 分钟，含原生模块），随后 `.devcontainer/start.sh` 在后台启动 `npm run dev`
3. 在左下 **Ports** 面板打开 3000 的预览地址（仓库默认设为 Public，任何人凭链接可访问；如需收回，右键端口 → Port Visibility → Private）
4. 仓库已配置 Codespaces secret `DEEPSEEK_API_KEY`，创建后自动启用 LLM 解释；fork 或自建仓库需在 **Settings → Codespaces** 自配，未配置时回退确定性模板

> Codespaces 个人免费额度约 120 核时/月（2 核机器 ≈ 60 小时）；停止 Codespace 后预览链接失效，重新启动即可。数据库与证据已入库，无需重新采集。

自检与评估：

```bash
npm run typecheck   # tsc --noEmit
npm test            # 71 单测（评分/引擎/Agent/工具调用/护栏/解释层/鉴权/数据完整性）
npm run eval        # 40 画像确定性评估（含 held-out）→ evals/report.md（Mock，零成本）
npm run eval:tool   # 工具调用闭环评估 → evals/tool-report.md（Mock，零成本）
npm run eval:llm    # 解释有据率（需 .env 配 DeepSeek key）→ evals/llm-report.md
```

接真实模型：`.env` 中设 `LLM_PROVIDER=deepseek` 与 `DEEPSEEK_API_KEY`（见 `.env.example`，密钥不进仓库）。无 key 时自动回退确定性模板解释，demo 仍可完整跑通。

## 评估（M4 · 确定性指标，Mock Provider）

| 指标 | 结果 |
| --- | --- |
| 画像解析准确率 | 100%（137/137） |
| 硬约束满足率 | 100%（40/40，含极端/冲突/held-out 画像） |
| 排序确定性 | 100% |
| Top10 完整性 | 100% |
| 追问有效性 | 100%（5/5） |
| 解释有据率（LLM） | 100%（100/100，DeepSeek；引用真实来源原文，无证据时客观声明） |
| 解释层 A/B（80 case 盲评，严格判定） | Wiki·LLM 96% 完全有据 / 0% 无据 / 100% 引文准确；Wiki·确定性 99% / 0% / 100%（0 token）；RAG·Top3 0% / 69% / 99%；RAG·全文 69% / 1% / 80%（见 `data/wiki/ab-report-phase1b3.md`） |
| 解释层扩样 A/B（212 case，40 双新鞋） | Wiki·LLM 91% 有据 / 0% 无据 / 100% 引文；Wiki·确定性 94% / 1% / 100%（0 token）；新鞋 7/40 薄页、known 维度 1.8%（见 `data/wiki/ab-report-phase2a.md`） |
| Recall@10（位置感知金标，40 画像） | 83.5%（334/400；金标=硬约束内按评分+位置加成排序的 Top10） |
| 金标 Top1 进最终 Top10 | 97.5%（39/40） |
| 检索召回@10（金标被 FTS/向量命中） | 78.0%（312/400；召回目前只做 tie-break，不是硬候选集） |
| Top10 真实证据覆盖 | 100%（390/390），平均 9.5 个有效维度 |
| NDCG@10（LLM 评判，40 画像） | 0.910（平均相关性 1.74/3；含 10 个冲突 + 10 个 held-out） |
| Top10 覆盖 / 品牌多样性 | 41/152 双 · 平均 5.3 个品牌/画像（9 品牌库） |
| 工具调用闭环（Mock，40 画像） | 工具成功率 100%（78/78）· 回答锚定 100% · 追问 5/5 · 非法参数拦截 3/3 · P95 36.5ms |
| P95 单轮延迟 | ~48 ms（本地 SQLite + 向量召回，2026-12-09 本机） |

> NDCG@10 与解释有据率为 2026-12-08 的 LLM 裁判报告；P10 数据变更后未重跑（省 API）。2026-12-09 重跑的是确定性评估与工具评估（Mock，零成本）。

> 人工盲评工具包已就绪（100 份 Top-10 / 1000 条结果，50 系统 + 50 直推对照，20 条抽查，见 `evals/human-eval/`），但**尚无真人结果**；因此上述 NDCG/有据率仍属自动代理，不能替代人工相关性标注。

详见 [evals/report.md](evals/report.md)、[evals/llm-report.md](evals/llm-report.md) 与 [evals/ndcg-report.md](evals/ndcg-report.md)。LLM 指标运行：`npm run eval:llm` / `npm run eval:ndcg`（需 .env 中的 DeepSeek key）。

## 数据与诚实性

- 鞋库 152 双 / 9 品牌（2026-12 扩编：5 年内热门在售 + Kobe Protro 等复刻；三轮补采后仍无测评的冷门款已剔除替换）；价格已校准 109 款（逐款记录见 docs/price-check.md），其余 43 款为编辑估计、可能高于当前市场价，详情页逐款标注
- 证据分两级：**真实**（B 站视频/专栏/热评 + 虎扑长帖，摘要 + 原始链接）与 **Mock**（`mock://` 占位，仅管线自检），页面与报告均明确标记
- 维度子分两条路径（详情页逐鞋标注）：① **LLM 逐维评分**——抓取测评原文（视频简介+热评、专栏全文），DeepSeek 逐条逐维抽取 -2~2 分 + 来源置信度，按 种类权重×置信度×作者去重 加权，再按样本量向 5 收缩（避免少量好评打满）；② **规则评分**（回退）= 5 + 5×Σ(来源权重×情感)/Σ权重，权重 专栏 1.0 > 视频 0.8 > 虎扑 0.7 > 热评 0.4。真实证据 ≥5 条的鞋只信真实
- LLM 解释强制引用证据具体说法，无证据时客观描述维度，不编造（实测有据率 100%；引用不足时回退为证据原文摘录）；Wiki 模式在写入期逐字核验、查询期引文不落地即回退确定性理由
- **鞋图**：149/152 双有真实商品/社区图（淘宝/得物/识货/京东/B站/什么值得买/拼多多/搜狐资讯），逐鞋标注来源与原始链接（`data/shoe-images.json`、`data/assets.manifest.json`）；peak-13/14/15 三双新页暂无实物图，回退 AI 品牌插画并标注「AI 插画 · 非实物」。**图片仅限非商用本地 demo 引用，版权归原商家/拍摄者所有，如权利人有异议即删除**
- 推荐仅供选购参考，不构成购买建议

## 发布

**GitHub**：仓库已含构建好的数据库与证据，`.env` 已 gitignore（密钥不入库）。推送后他人克隆即可 `npm install && npm run dev` 运行；接自己的 DeepSeek key 可启用 LLM 解释。

**公网（Vercel / Cloudflare）**：Next.js 15 App Router，`npm run build` 产物可直接部署。注意：
- `better-sqlite3`、`@xenova/transformers` 为原生模块，需 Node runtime（非 Edge）；Vercel 默认 Node 函数可用
- 向量模型缓存 `data/models` 不入库，首次请求经 hf-mirror 下载（或部署时预置）
- 护栏已内置：IP 限流 30/分、每日 5000 请求封顶、结果缓存；LLM 另有日调用封顶（默认 300）控成本与 30s 请求超时（失败自动回退模板）
- 护栏为**单实例内存实现**（按进程计数、重启清零）：本地 demo / 单实例够用；多实例部署需换 Redis/Upstash 共享限流与缓存
- API 入参有界：`/api/agent` 请求体 ≤20KB、`prev` ≤4KB；`/api/feedback` ≤16KB、`profilePatch` ≤1.2KB，畸形 JSON 返回 400 而非 500
- 环境变量：`LLM_PROVIDER`、`DEEPSEEK_API_KEY`、`LLM_DAILY_CALL_CAP`、`LLM_TIMEOUT_MS`、`SHOOZE_API_TOKEN`、`SHOOZE_STRICT_DATA`（见 `.env.example`）

### 接口鉴权（公网部署必配）

默认未设置 `SHOOZE_API_TOKEN` 时为本地开放模式。公网部署请设置一个随机长令牌：

```bash
SHOOZE_API_TOKEN=<随机长串> npm run start
```

- 写入/耗钱接口（`POST /api/agent`、`POST /api/ask`、`POST /api/feedback`）校验 `Authorization: Bearer <token>` 或 HttpOnly 会话 cookie；未授权返回 401
- 浏览器访问 `/unlock` 输入令牌会换取 12 小时 HttpOnly / SameSite=Strict 会话 cookie（存 sha256，不存明文），之后正常使用页面
- 读接口与静态页面不受影响；`GET /api/auth` 返回 `{required, authed}` 便于前端提示
- 这是**演示级**鉴权：服务端只认环境变量里的单一共享令牌，没有用户体系、审计与令牌轮换；面向公网正式产品应换成真实登录/API key 体系

### 部署约束（诚实版）

- 限流与缓存均为**进程内内存**（30 次/分/IP、5000 次/日、10 分钟缓存、最多跟踪 5000 个 IP）：单实例有效，重启清零，多实例/Serverless 横向扩容时各实例独立计数，不构成全局配额
- `x-forwarded-for` 仅在受信反代（Vercel/Cloudflare）后可信；直连暴露 Node 端口时可被伪造，需在反代层再加限流
- 本项目的定位是作品集 demo：公网开放时应配置 `SHOOZE_API_TOKEN` + 平台层限流/配额；不建议直接裸奔承载真实流量

## 文档

- [产品与技术规格](docs/SPEC.md) · [里程碑](docs/ROADMAP.md) · [当前状态](docs/STATUS.md) · [进度表](docs/progress.json)
- [简历与面试达标手册](docs/简历与面试达标手册.md) · [Agent 面试高频题对照表](docs/Agent面试高频题对照表.md) · [面试补强计划](docs/面试补强计划.md)
- [数据质量报告](docs/quality-report.md) · [工具调用评估](evals/tool-report.md)

## 路线图

M0 骨架 ✓ → M1 数据管线（真实采集进行中）→ M2 Agent 循环 ✓ → M3 UI ✓ → M4 评估（确定性 ✓）→ M5 部署（护栏 ✓，公网待账号）→ P11 工具调用层 ✓ → V2 多 Agent 演进