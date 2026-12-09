# STATUS

- 当前里程碑：P12 面试文档重排（数据来源 + LLM Wiki 编译为主线；系统设计只答不做）
- 更新时间：2026-12-09
- 总进度：99%（自动化范围内基本收尾；剩价格语义专项、人工盲评与公网发布）

## 已完成

## 2026-12-09 P12 面试文档重排（0 API，不改业务代码）

- **用户拍板**：多租户、高并发/背压、任务队列/断点续跑**不做代码实现**，只保留「面试会答」的设计答案；不新增 tenant/queue/job 表，不改 `/api/ask`，不写压测脚本。
- **高频题**：28 → **38 题**（已做 12 / 部分做 12 / 未做 14）；新增 Q29–Q38 系统设计题：多租户隔离与配额、高并发与背压、任务队列与幂等、断点续跑与故障恢复、缓存一致性、扩容/灰度/回滚、容量评估、监控告警、部署拓扑、数据一致性。每题统一「面试口径（承认 demo 边界）→ 生产方案 → 取舍」。
- **达标手册**：主线改为「多源采集与来源闸门 → LLM Wiki 逐字核验编译（known/weak/conflict）→ 确定性推荐 + LLM 解释分层 → 评测」；3 分钟/10 分钟稿重写，数据来源与 Wiki 编译占前 2/3；3 条简历 bullet 改为「数据来源、Wiki 编译」在前，推荐/评测在后；红线表保持原样，新增「多租户/高并发/断点续跑」不要写。
- **补强计划**：新增 P1.5「系统设计题：只答不做」，0 元/0 代码，不占 P2 预算；P2/P3 保留 live 评估、trace、召回实验、部署、人工盲评等剩余项。
- **自检**：文档数字与 `evals/report.md` / `evals/tool-report.md` / DB 一致（2448 真实、152 双、150 页/1500 维、known 350/weak 593/conflict 290/unknown 267、Recall@10 83.5%、P95 47.9ms、71 单测、78/78 工具调用）；本轮 0 API、未跑模型；`data:health` 通过（既有 2 条告警不变）。
- **花费**：**0 元**（纯文档；未调用 DeepSeek）。
- **诚实边界**：系统设计题全部未实现；没有租户表、信号量/队列、job 表、断点续跑、压测或监控面板；面试时必须先承认 demo 边界。

## 2026-12-09 P11 简历/面试补强：工具调用层 + trace + 文档 + 评估

- **定位（诚实）**：原系统是「确定性 LangGraph 状态机 + 确定性工具 + LLM 解释」；本轮新增的是**工具调用循环**，不是重写。模型只决定调哪个只读工具、调几次；鞋款/价格/分数仍只来自 SQLite，模型不直接产出。
- **新增代码**：
  - `src/lib/agent/tool-loop.ts`：4 个只读工具（`search_shoes` / `get_evidence` / `compare_shoes` / `get_coverage`）；JSON Schema + 服务端运行时校验；每轮最多 4 个调用、最多 3 轮；失败/超限/预算用尽回退确定性回答；全链路 `trace`（planner/tool/final/error + 耗时）。
  - `src/lib/providers/tool-driver.ts`：DeepSeek function calling（OpenAI 兼容 `tools`/`tool_calls`，超时 30s）。
  - `src/app/api/ask/route.ts`：问答接口，复用鉴权/限流/缓存；`trace:true` 返回步骤。
  - `scripts/demo_tool_loop.ts`：命令行 demo（默认 Mock，`--live` 走真实模型）。
  - `scripts/repro.sh`：零 API 一键复现（npm ci → data:build → health → tsc → 测试 → eval → eval:tool → demo）。
- **评估**：`evals/tool-eval.ts` + `evals/tool-report.md`。40 画像 + 5 追问 + 3 健壮性用例：工具调用成功率 **100%（78/78）**、回答锚定工具结果 **100%（40/40）**、硬约束 **100%（39/39）**、有结果时带真实引用 **100%（39/39）**、缺字段追问 **5/5**、非法参数/未知工具拦截 **3/3**、P95 **36.5ms**（Mock，最终重跑值；零成本）。
- **live 冒烟（DeepSeek function calling）**：查询「后卫 室外水泥地 预算800 想要耐磨」→ 3 轮 / 2 个工具 / 6 条真实引用；回答里的耐磨分（狂潮5 8.7、水花6 8.1、Book 1 8.0）与工具返回一致，水花6「全掌氮科技/软弹」可在其 B 站证据原文中逐字找到。**花费约 ¥0.01–0.02**（余额 ¥9.96 → ¥9.96，两位小数未变，按 token 估算）；仅冒烟，未做系统 live 评估。
- **文档**：
  - `docs/简历与面试达标手册.md`：定位、3 个亮点、3 条量化 bullet、简历/面试/完成清单、3/10 分钟口述稿、红线。
  - `docs/Agent面试高频题对照表.md`：28 题（已做 12 / 部分做 12 / 未做 4；P12 扩至 38），每题给文件证据，未做项给最小设计。
  - `docs/面试补强计划.md`：P0–P3（P0/P1 已完成，P2/P3 未做）。
  - README 增补 Mermaid 架构图、`/api/ask` 章节、71 单测、工具评估行、复现命令。
- **自检**：`npx tsc --noEmit` ✓；`npm test` **71/71** ✓（新增 6 条工具循环单测）；`npm run eval` ✓（数字未变）；`npm run eval:tool` ✓；`npm run data:health` ✓（既有告警不变）。
- **花费**：P0/P1 Mock 部分 **0 元**；live 冒烟约 **¥0.01–0.02**。本轮开始实测余额 **¥9.96**（用户口头 ¥5 与实测不一致，仍按单轮 ≤¥5 控制），结束仍显示 ¥9.96。
- **诚实边界**：Mock 驱动是确定性脚本，只证明工具契约/护栏/trace，不代表 LLM 规划质量；工具层无多轮记忆（多轮在 `graph.ts` 的 `prev.profile`）；live 未做系统在线评估；72/150 页 `evidence_hash` 过期、known 仅 23.3%、人工盲评未做。

## 2026-12-09 P10 数据质量：B站 ASR 扩量 + 定向重编译 22 页

- **ASR 扩量（本地 faster-whisper small int8，0 API）**：5 批共 **+46 条 / +17 双**，转写 **106 条 / 34 双 → 152 条 / 51 双**，0 失败。选鞋口径：known≤1 且弱维多；后两批额外要求候选视频必须是该页 **DB 已策展来源**（`build_corpus` 只读 DB 来源，避免转写白做）；`--max-duration 1200`，衍生款按 bvid 排除。批次：b1 14 条/7 双、b2 11 条/6 双（1 条 1265s 超时长跳过）、b3 10 条/5 双、b4 6 条/3 双、b5 4 条/2 双。
- **定向重编译（DeepSeek，只编有 weak→known 潜力的页）**：22 页 `--force`，全部 `status=ok`。全库 1500 维：known **313 → 350**（+37）、weak 623→593（−30）、conflict 268→290（+22）、unknown 296→267（−29）；known 占比 20.9% → **23.3%**。分批 known 增量 b1 +11 / b2 +10 / b3 +5 / b4 +6 / b5 +5。代表变化：anta-12 0→5、xtep-04 1→5、ua-01 0→3、peak-09 0→3、adidas-02 1→3、anta-04 0→2。
- **质量口径不变**：来源过闸门 + 逐字引文核查；ASR 同音错字闸门丢弃疑似错字 claim（li-ning-12 丢 13、adidas-18 丢 6、adidas-02 丢 5 等）；识货讨论区整页算 1 席、永不升 known；核查失败 claim 不计入；未做签名逆向；抖音 393 条 mock 未动；价格相关跳过。
- **审计/自检**：22 张触碰页子集逐字引文审计 `pages=22 quotes=640 miss=0`；`npx tsc --noEmit` ✓；`npm test` **65/65** ✓；`npm run data:build` ✓（证据 4258 / 真实 2448 / 向量 152/152，manifest 0 变更）；`data:health` ✓（2 条既有告警：5 条评论无作者、2 个 thin 页 361-11 / peak-03，均为数据事实）。
- **花费**：5 批生成合计约 **¥0.51**（b1 ¥0.166 含 ua-02 一次 JSON 截断重试、b2 ¥0.126、b3 ¥0.116、b4 ¥0.052、b5 ¥0.047）；DeepSeek 余额 **¥0.57 → ¥0.06**（用户记的 ¥0.90 与实测 ¥0.57 不一致，按实测控制），已见底，停止编译。
- **遗留**：① 约 90 个历史过期页大多卡单作者，未无差别摊开；② 20 双 known=0 缺第二作者，公开源补不动；③ 识货 32 双无入口（含闪电9）待用户发分享链接；④ peak-10 本批 ASR 误选非 DB 来源视频（澎湃大三角2 / 大三角2开箱），页面无变化——后续选鞋需先与 DB 来源交叉；⑤ nike-25 一条 1265s ENZO 视频超 max-duration 未转；⑥ ua-02 首次编译 JSON 截断（status=thin）已单独重试成功。

## 2026-12-08 P6 中文关键词复核 42 双「无公开入口」

- **自查**：P4 的「关键词检索」并非英文关键词，而是用中文别名在公开 `relatedData` 关联图里匹配；公开层没有可用搜索入口（`/page/search*`、`/search`、网关 `sh-openapps/ssr/search` 均 404/90404，“关键词不能为空”）。
- **中文检索**：改用中文型号名做搜索引擎检索（`site:m.shihuo.cn` / `site:shihuo.cn/page/pcFindCommunityDetail`），命中后逐条抓 `__NEXT_DATA__` 验证标题/正文/关联商品。搜索引擎对 `site:` 支持不稳定，最终 42 双中确认 **12 双有公开笔记入口**（10 双新发现 + nike-19、adidas-14 此前已收），其余 30 双未见可验证的公开笔记。
- **补采**：新增种子 11 双（`note_urls` 13 条），逐鞋直采、`--max-notes` 限定只取直链，避免商品页关联笔记串款。13 条全部过现有闸门（0 剔除），`evidence.shihuo` **393 → 406**，真实证据 **1859 → 1872**；识货覆盖 **110 → 120/152 双**。
- **子分/页面**：对 11 双受影响鞋 `llm_extract --force`（11 次调用，≈¥0.08）；`compute_subscores` 仅这 11 双变化。因闸门重新生效，5 双旧 wiki 页引文失配，重编译 5 页（+4.2k token，≈¥0.04），审计恢复 `pages=150 quotes=3403 miss=0 unverified=0 vfail=0`。
- **排序影响**：40 画像 Top1 不变 28/40，平均 Top10 Jaccard 0.88；anta-01（狂潮5）与 peak-14 差距约 1 分内互换，未见异常推荐。
- **花费**：本轮约 **¥0.12**（抽取 ¥0.08 + wiki ¥0.04）；累计约 **¥4.8–5.0 / ¥5**，未超预算。
- **自检**：tsc ✓ · 单测 59/59 ✓ · build ✓ · 引文审计 ✓ · `data:health` ✓（仅既有 5 条评论无作者 + 1 thin 告警）。

## 2026-12-08 P4 识货来源扩容（只采公开页面）

- **种子扩容**：`data/sources/shihuo-seeds.json` 15 → **110** 双。做法：从现有商品页/笔记的公开 `relatedData` 与笔记关联商品做广度遍历（约 380 个商品页、300 篇笔记，1.0–1.2s 限速），按品牌+型号归一化匹配，并拒绝 SE/TEAM/LITE/V2/Premium/TD/Encore/Turbo/PRM/EX/BM 等衍生款。42 双在公开关联图里找不到入口，未硬凑，列表留存。
- **采集结果**：`shihuo-notes.jsonl` 53 → **393** 条；过闸门 + 去重后 `evidence.shihuo` 真实证据 **54 → 391 条**，覆盖 **17 → 110/152 双（72.4%）**；时间跨度 2020-04 ~ 2026-12；289 位不同作者，识货证据作者缺失 0。
- **闸门剔除**：识货新抓 393 条中 4 条被现有闸门拦下（news_not_review×3、promo×1）；全库共剔除 20 条（fake_shoe_ad×9、news_not_review×6、promo×4、shopping_listing×1）。采集侧另有 90 篇因「型号不匹配」跳过。
- **失败分布**：42 双无公开商品/笔记入口（多为老款/冷门支线，Peak/Xtep/中乔占多数）；无网络失败；无登录/签名绕过。
- **信号与页面**：对 93 双新增覆盖鞋跑 `llm_extract --force`（99 次调用，266k in / 30k out，≈¥0.78）；对全部 108 双受影响鞋重编译 wiki（含 3 次重试），逐字审计 `pages=150 quotes=3361 miss=0 unverified=0 vfail=0`。
- **known 影响**：wiki 维度 known **113 → 249**（113/1490=7.6% → 249/1500=16.6%）；unknown 574→383，weak 635→637，conflict 168→231。known 门槛未放宽（仍要求 ≥2 独立作者且去重可信度 ≥1.4）。
- **评估变化**：检索召回@10 **60.8% → 72.5%**（243→290/400），Top10 召回信号 60.0%→73.8%，平均有效维度 8.9→9.1；Recall@10 仍 86.5%，NDCG **0.912 → 0.910**（-0.002，属噪声，**没有提升**）。
- **代价/回归**：`361-11` 由 ok 变 thin（公开语料仅 1 篇笔记 + 1 个视频，perf claim 只到 2 条），其余 149 页 ok；这是数据事实，未放宽判定凑 ok。
- **花费**：本轮约 **¥2.3–2.5**（抽取 ¥0.78 + wiki 约 ¥1.4–1.5 + NDCG 约 ¥0.2）；累计约 **¥4.7–4.9 / ¥5**。
- **自检**：tsc ✓ · 单测 59/59 ✓ · build ✓ · 引文审计 ✓ · `data:health` ✓（仅 5 条评论无作者 + 1 thin 告警）。

## 2026-12-08 P3 评估升级（只做可自动化部分）

- **Recall@K（新增）**：确定性评估加入「位置感知金标」——硬约束内先排除位置不匹配（同类不足 10 双时放开），按「纯评分 + 位置加成」取 Top10；金标不含品牌惩罚与召回 tie-break。
  - 当前基线：**Recall@10 86.5%（346/400）**、金标 Top20 覆盖 97.5%、金标 Top1 进最终 Top10 **97.5%（39/40）**。
  - 检索层：**检索召回@10 60.8%（243/400）**（金标被 FTS/向量命中）、最终 Top10 有召回信号 60.0%、检索为空画像 1/40。召回目前只做同分附近 tie-break，不是硬候选集；60.8% 说明「金标里约 4 成没进召回层」，若未来改成召回截断会直接漏鞋。
  - 分组：typical / extreme / conflict / held-out 的 Recall@10 分别为 87% / 89% / 89% / 81%，金标 Top1 进榜 100% / 100% / 100% / 90%。冲突画像没有比其它组更差。
- **裁判缺失值（P1-7 遗留）**：现状代码已经是缺失按 0（`ndcg-eval.ts` 旧实现已改过）。本轮把评分归一化抽到 `evals/metrics.ts`，新增 3 条单测锁定「缺失/非法 → 0，不默认 1」；重跑 NDCG 缺失 **0 条**，所以该修复对本次数字没有额外提升。
- **冲突画像入评估**：`profiles.json` 已有 10 个 conflict 画像，确定性与 NDCG 都包含；本轮新增独立分组表，给出硬约束、Recall@10、金标 Top1、检索召回、真实证据覆盖。conflict 组 NDCG 0.927、硬约束 100%，未见质量下滑。
- **其它自动化缺口（本轮顺手补）**：
  - `RecommendResult` 暴露 `recallHits`（只读诊断字段），评估不再重复编码查询；NDCG 报告的鞋库数从硬编码 150 改为实际 152。
  - 解释有据率检查原先只比对 DB `evidence.snippet`（多为标题/摘要），会把引用 ASR/长评原文的理由误判为无据；加入 `review-texts` / `shihuo-notes` / `asr-transcripts` 原文后，同一批解释由 **76% → 100%（100/100）**。这是**口径修正，不是模型提升**；3-gram 重叠仍是弱代理。
  - 确定性评估新增 Top10 真实证据覆盖率（100%，390/390）与平均有效维度（8.9/10）。
- **指标前后**：
  - NDCG@10：旧报告 0.928（2026-12-02，150 双/旧构建）→ 本轮 **0.912**（152 双、40 画像，典型 0.909 / 极端 0.904 / 冲突 0.927 / held-out 0.909）。**跨数据版本不可直接比较，本轮没有提升，如实记录。**
  - 解释有据率：旧报告 100%（仅 DB 摘要口径）→ 中间口径 76% → 修正后 **100%**（同一批理由，判定口径变化）。
- **人工盲评 ≥200 pair**：跳过；README、`evals/report.md`、`evals/llm-report.md` 均标注「待人工盲评」，现有 NDCG/有据率只能算自动代理。
- **自检**：`npx tsc --noEmit` ✓ · `npm test` **59/59** ✓ · `npm run build` ✓ · 引文审计 2532 条 miss=0 ✓ · `npm run data:health` ✓。
- **花费**：NDCG 40 次评判 + 解释有据率 2 轮各 10 次，约 **¥0.2–0.3**；累计约 **¥2.3–2.4 / ¥5**。

## 2026-12-08 P2 工程与安全收尾（公网部署硬门槛）

**1. 接口安全（演示级共享令牌，不破坏本地体验）**
- 新增 `src/lib/server/auth.ts`：读 `SHOOZE_API_TOKEN`；未设置 → 本地开放；设置后校验 `Authorization: Bearer` 或 HttpOnly cookie `shoeze_session`（值为 token 的 sha256，`timingSafeEqual` 比较），会话 12h。
- 新增 `GET/POST/DELETE /api/auth` 与浏览器解锁页 `/unlock`；`POST /api/agent`、`POST /api/feedback` 入口加 401 守卫；首页/结果页 401 时提示去 `/unlock`。
- 诚实边界：单一共享令牌，无用户体系/审计/轮换，属作品集 demo 级；公网正式产品应换真实登录/API key。

**2. 测试补缺口 + 静默退化守卫**
- 新增 `tests/auth.test.ts`（5 项）：未配置开放、Bearer 正确/错误、cookie 只认 sha256、会话值生成。
- 新增 `tests/data-integrity.test.ts`（6 项）：向量全覆盖/512 维/归一化、meta 数量、逐鞋证据数 SQL 一致性、外键与空 snippet、FTS 行数与召回、seed 与 DB 鞋数一致。
- 新增 `src/instrumentation.ts`：Node 启动时检查 `withVector/total`；缺失时告警，`SHOOZE_STRICT_DATA=1` 直接启动失败。`npm test` 45 → **56**。

**3. 数据健康检查（一条命令）**
- 新增 `scripts/check_health.py`：鞋数 vs seed、证据 total/real/mock、真实独立 URL、无作者、逐鞋证据/来源列、逐维信号、非空向量/维度/范数、meta 数量、构建清单输入 sha256 与 DB/count 是否 stale、FTS 行数与真实召回、wiki ok/thin、文档数字 vs DB；失败非零退出。
- 当前结果：鞋 152 · 证据 3332（真 1522 / Mock 1810）· 真实独立来源 1088 · 逐维信号 151/152 · 向量 152/152 · FTS 3332 行/命中 65 双 · wiki 149 ok/0 thin · 文档全部一致。
- 已知告警（如实保留）：5 条真实 B 站评论无作者（评论席可接受）；1 双无维度信号。

**4. `data/shooze.db` 构建产物化**
- 新增 `scripts/write_manifest.py` → `data/build-manifest.json`：11 个输入文件 sha256 + DB sha256 + 行数；`npm run data:build` = build_db → embed → manifest → health（缺向量会失败）。
- 取舍：DB 仍**入库**，保证 clone / Codespaces 打开即跑；代价是二进制 diff 大、易手改。已用 manifest + 健康检查把「手改/stale」变成显式失败，并在 README 标明不要手工改库、改数据必须 `data:build`。

**5. 来源闸门遗留修复**
- `scripts/models.py` 的 `HANDS_ON_WORDS` 去掉「实战/脚感/感受」等泛词（发售稿常写「提升实战抓地」）；保留「穿过/穿了/打球/长测/实测/亲测/打了/入手后」等第一手信号。
- 影响：多拦截 3 条发售/配色稿（anta-01-art18232、anta-22-art61450、xtep-02-art41920）；DB 证据 3335→3332、真实 1525→1522。`anta-01`/`anta-22` 页仍有引用这些稿的 claim，已 `--force` 重编译（分别 10 / 4 条 verified claim，仍 ok），审计恢复 miss=0。

**6. 文档同源**
- `scripts/validate_pipeline.py` 改为**从 DB 读证据**（DB 已应用闸门），避免报告直接汇总 jsonl 把已拦截稿算进来；质量报告 152 双 / 3332 条（真 1522）。
- `docs/price-check.md`：第一轮「5/91」改为历史表述，当前校准总览 109/150 → **109/152（其余 43）**；`evals/report.md` 用当前数据重跑（152 双 / 1522 条真证，Top10 覆盖 31/152）；README 鞋数、证据构成、鞋图 149/152、单测数与 `data:build`/`data:health`/鉴权/部署约束全部同步。
- `check_health.py` 增加「文档数字 vs DB」校验，后续漂移会直接报失败。

**验证**：`npx tsc --noEmit` ✓ · `npm test` 56/56 ✓ · `npm run build` ✓ · 引文审计 `pages=149 quotes=2532 miss=0 unverified=0 vfail=0` ✓ · `npm run data:health` 全绿（仅上述 2 条告警）✓。

**花费**：本轮重编译 anta-01/anta-22 约 **¥0.05**；累计约 **¥2.09 / ¥5**。

## 2026-12-08 key 接入：五页建页 + 无页攻坚（149 页 ok / thin 0）

- **Key**：`.env` 写入 `DEEPSEEK_API_KEY`（chmod 600；`git check-ignore` 命中 `.gitignore:6`），未写入任何提交；实测 HTTP 200（deepseek-chat）。
- **五页建页（llm_extract + wiki_compile，最终覆盖后全部 ok）**：
  - `peak-13` 态极无双：src 7 / claims 21 / perf 11 / 覆盖 9 维（known 1、weak 7、conflict 1）
  - `peak-14` 态极轻灵3.0：src 4 / claims 17 / perf 7 / 覆盖 7 维（medium 重转长测后 claims 由 9 升至 17）
  - `peak-15` 态极将军：src 9 / claims 16 / perf 5 / 覆盖 7 维
  - `nike-30` Kobe 8 Protro：src 4 / claims 12 / perf 8 / 覆盖 7 维（known 3）
  - `361-10` BIG3 3.0：src 5 / claims 20 / perf 13 / 覆盖 10 维
- **peak-14 来源**：已含 ENZO、布拉格方程、略懂球鞋的训练师、我是花针 4 条**轻灵3.0（非 Pro）**长测/拆解，未再补。
- **无页攻坚（4/7 转 ok；型号身份均核实为非衍生款）**：
  - `qiaodan-01` 锋刺8：src 3 / claims 7 / perf 3 / 5 维（含洪哥开箱 ASR；另两条为评论）
  - `li-ning-22` 808 4 Ultra：src 3 / claims 11 / perf 3 / 6 维
  - `adidas-12` AE 2：src 4 / claims 17 / perf 10 / 9 维（known 1）
  - `361-11` AG2：src 1 / claims 6 / perf 3 / 5 维（高祖讲货 AG2 实战初体验 ASR；AG2X、AG 拖鞋等衍生/无关来源被拒）
  - **未出页（宁缺毋滥，均为数据事实）**：`xtep-01` 游云6 仅 1 条 22 秒静态展示视频（无音轨，ASR 0 字），0 条可用性能来源；`xtep-02` 游云5 唯一来源是发售/外观稿，7 条“提升抓地/支撑”均为配置推测句、非上脚，按新闻稿剔除；`qiaodan-02` 锋刺7 仅 1 条真实开箱 ASR（perf=2<3），其余 4 条均为 7 PRO 衍生款，拒收。
- **ASR 质量**：medium（int8, cpu）定向重转 2 条关键长测——`peak-14` BV1HZEvzKEfC 632s → 3260 字、`peak-15` BV1CyrrBZEzr 504s → 3286 字；其余 70 条仍 small，未全量重转。机器转写仍有同音错字（如“青灵3”“假脚”），页面按机器转写标注。
- **工程修复**：`asr_bili.py --redo-*` 重写 `asr-transcripts.jsonl` 时漏补换行，导致记录粘连为一行；已修为按行写回，并从粘连文件无损恢复 70 条。
- **覆盖与审计（最终）**：**149 页 ok 149 / thin 0**；known **114/1490**（weak 635 / conflict 169 / unknown 572）；perf claim **1004**；逐字引文 **2542 条 miss=0 / 0 未核验 / 0 核查失败**。
- **自检**：`npx tsc --noEmit` ✓ · `npm test` 45/45 ✓ · `npm run build` ✓。
- **花费**：本轮约 **¥0.37**（五页编译 ≈¥0.248 + 两轮抽取 ≈¥0.06 + 7 页编译与 2 页重编译 ≈¥0.06，按 cache-hit ¥0.5/M · miss ¥2/M · output ¥8/M 估算）；累计约 **¥2.04 / ¥5**。
- **遗留**：3 双无页为数据事实，不硬凑；另发现来源闸门 `HANDS_ON_WORDS` 会把“提到实战”的发售稿放过（xtep-02 因此入库），本轮人工剔除、未改全局闸门（避免影响既有 149 页），记为后续待修。

## 2026-12-08 接力同步 + peak ASR 补写（建页被 key 阻塞）

- **同步**：沙箱重置，重新 clone 到 `b941f1e`；`npm install` 补齐依赖（sharp 预构建改走 GitHub API 资产 + 本地 libvips 缓存，绕开 release 直链超时）；DB 沿用仓库内置 `data/shooze.db`，未改价格语义。
- **核验（继承上一窗口状态，本次实测）**：**140 页全部 ok、thin 0**；known **107/1400**；鞋库 152；DB 证据 3335（真实 1525，其中 1520 带作者，5 条 B 站评论天然无作者）；逐字引文审计 **2317 条 miss=0 / 0 未核验 / 0 核查失败**；`tsc` ✓ / 45 单测 ✓ / `npm run build` ✓。
- **ASR 补写（本地 faster-whisper small，0 API）**：peak-13 态极无双 3 条 9461 字、peak-14 态极轻灵3.0 3 条 9914 字、peak-15 态极将军 3 条 9558 字；共 **+9 条，0 失败**；ASR 总量 **71 条 / 22 双**。按播放量优先选长测/拆解（ENZO、轻灵3长测拆解、将军2个月长测），未做衍生款。
- **阻塞（硬）**：沙箱重置丢失 `.env`，`DEEPSEEK_API_KEY` 不在环境变量、仓库文件或进程变量中；`llm_extract.py` 直接读 `.env`，缺失即退出；`wiki_compile.py` 无 key 会降级为确定性 thin 页。为不放宽 known/第二模型核查口径，**本轮未生成任何新页**。
- **未完成（需 key 后一次跑完）**：peak-13/14/15 建页（ASR 已就绪）、nike-30 / 361-10 建页（已有 ASR+extracts）、xtep-01/02、qiaodan-01/02、li-ning-22、adidas-12、361-11 补源攻坚、关键视频 medium 重转。
- **花费**：本轮 DeepSeek **¥0**（仅本地 ASR），累计仍约 **¥1.67**（上限 ¥5）。

## 2026-12-04 板块二 ok 率攻坚（117 页 thin 22 → 3，97.4%；60 子集 thin 4 → 2）

- **目标与结果**：两个口径同时达标——117 页 ok 114 / thin 3（97.4%，目标 thin ≤5）；原 60 页子集 ok 58 / thin 2（3.3%，目标 thin ≤3）。注：用户口径记「60 子集当前 5 薄（含 li-ning-16）」，实测 li-ning-16 已是 ok，本轮前实为 4 薄（361-09、nike-07、nike-29、peak-08），已如实修正。
- **补源（作者原文，可回溯，0 采集 API）**：新增并录入 19 条来源（媒体 11 / 虎扑 4 / 识货 2 / B站 2），覆盖 adidas-06、peak-10、peak-08、anta-09、nike-18、nike-07、adidas-02、anta-12、li-ning-05、nike-24、li-ning-06、nike-19、adidas-14、li-ning-03、li-ning-15、xtep-04、anta-04、nike-21、anta-08 共 19 页，全部由 thin 转 ok。
- **口径不变**：评论仍为弱证据（0.45，永不升 known）；拒绝衍生款（Pro/Quick/TD/Low）串味、平台 AI 摘要/聚合改写、带货/新闻/搬运；引文必须逐字落在已存来源文本。
- **仍薄 3 页（数据事实）**：
  - `361-09` BIG3 6.0：公开长测几乎全是 6.0 Pro / Quick Pro 衍生款，按不串味全部拒收 → perf 0 / covered 1。
  - `nike-29` Kobe 6 Protro：仅短 B站简介 + 聚合改写（「源自 N 位作者」），无作者原文 → perf 1 / covered 1。
  - `peak-03` 态极大三角4：仅短 B站简介；唯一识货长文为 AI/营销话术（「实验室数据显示…职业联赛外场鞋标准」）按规则拒收 → perf 2 / covered 3（差第 3 条 perf）。
- **审计**：`wiki_coverage --all` → 117 页 ok 114 / thin 3，known 80 / weak 483 / conflict 112 / unknown 495，perf claim 707、claim 合计 1098；60 子集 thin 2（361-09、nike-29）。离线逐字引文审计 `pages=117 quotes=1764 miss=0 unverified=0 verifier_fail=0`。
- **自检**：`npx tsc --noEmit` ✓ · `npm test` 45/45 ✓ · `npm run build` ✓。
- **花费**：本轮抽取 ≈¥0.09 + 重编译 ≈¥0.33 ≈ **¥0.42**（硬上限 ¥5，用量按 cache-hit ¥0.5/M · miss ¥2/M · output ¥8/M 计量）。

## 2026-12-04 板块二 覆盖与可信度

- **扩页**：把 54 双「≥5 条真实证据且 ≥3 维有信号」的鞋编译成 Wiki，总页数 60 → **117**；其中 **ok 95 / thin 22（18.8%）**。known 维度 79/1170（6.75%），perf claim 622 条。薄页率因扩样上升（板块一是 60 页口径），按新口径如实记录。
- **补源（作者原文，0 API）**：nike-08 Ja 2、nike-11 KD 16、li-ning-16 利刃5、li-ning-25 音速10、ua-07 Curry 13、li-ning-12 驭帅17 共 6 条可回溯长文；另有 B 站专栏补采 6 条（3 条有效）。新增来源逐条 `llm_extract --force` 后重建 DB / 150 双向量。
- **剔除不实来源**：删 li-ning-05「音速11 TD 开箱」1 条（衍生款串味）、adidas-06「Dame 7 NBA 配色新闻」1 条；重抽后两页仍按事实保持 thin。
- **修复会制造「假 ok」的核查失败路径（P0）**：`verify_page` 在核查 JSON 失败时只把 claim 标 `verified=false`，却保留旧 `verified_claims`，页面仍可能被判 ok（adidas-14 命中）。现改为失败即 `verified_claims=0` 并重算 `status/summary`；同时 `explain.ts` 的 `isUsable` 排除 `verified === false`，未核验说法不再进入解释。adidas-14 重编译后正确降为 thin。
- **结果**：117 页 **0 核查失败 / 0 条未核验 claim**；离线逐字引文审计 1185 条（claim + 脚型建议）**miss = 0**；862 条页面来源 **100% 带作者**。
- **自检**：`npx tsc --noEmit` ✓ · `npm test` 45/45 ✓ · `npm run build` ✓。
- **花费**：板块二累计约 **¥1.12**（54 页编译 ≈¥0.80 + 补源/重编译 ≈¥0.25 + 抽取 ≈¥0.07），在 ¥2 预算内。
- **仍薄 22 页（数据事实）**：21 页 perf_claims<3（多为视频正文在音频、识货只有 AI 营销文、或公开来源集中在 TD/Pro/Quick 衍生款），1 页 covered_dims<2（li-ning-15 反伍4：3 条性能 claim 集中在重量/灵活，第二维证据缺失）。361-09 BIG3 6.0 仍 0 claim：公开测评几乎全是 Pro/Quick 衍生款，按「不串味」口径拒绝。
- **已知工具问题（未改，待确认）**：`scripts/validate_pipeline.py` 会整体重写 `docs/quality-report.md`，覆盖手工追加章节；本轮未运行它，质量报告为手工追加。

## 2026-12-04 板块一 复核（来源与可信度深挖；薄页 9 → 5，8.3%）

- **推翻上一轮口径**：旧薄页定义（`verified_claims ≥3 且 covered ≥2`）会把「只有 ≤2 条可用性能 claim」的页面放行成 `ok`，所以上一轮报的 3.3% 不成立。按 `perf_claims ≥3 且 covered_dims ≥2` 重算，板块一结束时薄页是 9/60 = 15%。
- **可信度真正进入判定**：known 需 ≥2 个独立作者（按 `author_id` 去重）且去重后可信度之和 ≥1.4；评论席固定 0.45 且单独成席，永远升不到 known。TS 侧 `explain.ts` 回退口径同步。
- **统一来源质量闸门**：`models.is_low_quality_source(title, text, author)` 在采集 / 语料 / 鞋库 / 子分 / 抽取五处共用；本轮剔除假鞋档口 6 条（`H12 / Star版本 / Star.S / DK made / 潮泡纯原终端`）、外网测评汇总 1 条、发售新闻 1 条、虎扑求助帖 1 条。
- **作者溯源补齐**：Wiki 页 `sources` 与 DB `evidence` 都带作者；详情页展示作者名 + 可点击原文链接（此前只是纯文本 URL）；542 条来源 **0 条缺作者**，1400 条真实证据 100% 带作者。
- **评论改为带标签的弱证据**：`kind=comment` / `from_comment=true`，解释层措辞区分「有测评提到 / 另有原文提到 / 有评论提到」。
- **专栏正文修复**：`x/article/view` 限流会返回 `code=0` 但无正文（旧代码留空记录），富文本正文是 `{"ops":[...]}` JSON。改用 `&mobi_app=web` + 退避重试 + `article_body()` 解析，补回 13 条真实正文。
- **前端权重徽标对齐**：新增 `src/config/source-trust.ts`（与 `compute_subscores` 同源），详情页不再硬编码旧权重（评论 0.4→0.45、虎扑 0.7→0.85、视频 0.8→0.75）。
- **补源（采集 0 API）**：anta-01 专栏 2、anta-14 识货 2、anta-15 识货 2、li-ning-21 识货 1、nike-16 识货 2；nike-04 / nike-07 / peak-02 专栏换成真实正文。
- **结果**：60 页 ok 55 / thin 5（8.3%，≤10% 达标）；known 维度 58/600（9.7%）；767 条引文离线逐字审计 miss=0；核查失败 0。仍薄 5 页均为数据事实（衍生款串味 / 视频无正文 / 假鞋档口剔除后来源不足）。
- **花费**：逐维抽取 14 次 ≈ ¥0.10，重编译 13 页 ≈ ¥0.26。自检：`validate_pipeline.py` errors=0 · typecheck ✓ · `npm test` 45/45 ✓。

## 2026-12-04 板块一 补源攻坚（7 薄页 → 2，薄页率 17.5% → 3.3%）

- **根因**：7 个薄页的 B 站来源其实都 `ok=True`，但视频 `desc` 是 UP 主模板废话（邮箱/时间戳/一键三连），测评内容在音频里抓不到；热评多无关。语料「标题重、正文空」才是 claim 少的直接原因，加视频数量无效（B 站评论分页实际被封顶：`ps=49` → -400、`pn=2/3` → 0 条、`reply/main` → `is_end=true`）。
- **补源（全部作者原文 + 可回溯链接，采集 0 API）**：adidas-05 Dame 8（媒体 1）、adidas-17 Trae Young 1（媒体 2：WEN鞋评 / 白菜哦）、nike-22 Sabrina 3（识货笔记 3）、nike-35 AJ38（虎扑长帖 1）、xtep-11 林书豪3（媒体 2）；另给 7 双补 B 站专栏 +6。`collect_articles.py` / `collect_hupu.py` 改为支持 `--shoes` 且**合并而非覆盖**。
- **收录规则**：排除平台 AI 摘要 / 聚合改写（否则「逐字引文」失去意义）；真实来源必须 https（白菜哦由 `http://m.` 换成可用的 `https://www.`）。虎扑搜索 API 已返回无关结果，改走 `bbs.hupu.com` 单帖直取。
- **结果**：5/7 转 ok；薄页率 2/60 = 3.3%（≤10% 达标）。仍薄的 `361-09` BIG3 6.0（公开测评几乎全是 Pro/Quick Pro 衍生款，模型按「不串味」口径拒绝全部候选，claim 归零）与 `peak-08` 闪现6（1 条超轻版 + 其余标题级，排除 AI 摘要后无候选）。
- **顺带修两个正确性问题**：① 核查器 claim ≥20 条时 JSON 被 `max_tokens` 截断 → 整页核查失败却仍标 `ok`，未核验 claim 会被当证据用（`li-ning-02`/`nike-35` 命中）；改为分批核查（10 条/批）+ 失败逐条标 `verified=false`。② 确定性路径 `_perf_claims` 增加 `verified is not False` 过滤。修复后 60 页 0 核查失败、0 条未核验 claim，离线引文审计 600 claim miss=0。
- **花费**：约 ¥0.1（仅重编译 + 逐维抽取）。自检：`validate_pipeline.py` errors=0 · typecheck ✓ · `npm test` 45/45 ✓。


## 2026-12-03 Phase 1a LLM Wiki 验收（20 双 / 80 case）

- **扩样与补源**：识货笔记改为「笔记 → 反查 goods → 关联笔记」的可扩展种子流，别名 `any/none` 过滤代际串味；B 站补采 7 双薄样本（15 条视频 + 评论），新增 5 条可回溯 URL 的媒体摘录（ua-12 / 361-02 / anta-01）。试点 20 双可用来源全部 ≥5（min 5），薄样本 0/20。
- **评分权重**：来源可信度直接进入维度子分投票——专栏 1.0 / T1 实战长测 1.0 / 识货 0.9 / 虎扑 0.85 / 媒体 0.8 / 普通视频 0.75 / 评论 0.45，作者去重 `min(1, 2/n)`；未改价格语义。
- **Wiki 编译**：20 页全部 `status=ok`，每页逐字引文校验 + 第二模型核查（是否说目标鞋 / 是否被引文蕴含 / 极性）；配置名词、购买建议不作性能证据。编译期 token 189,715。
- **A/B（20 鞋 × 4 画像 = 80 case，盲评）**：Wiki·LLM 完全有据 **74%** / 核心无据 **0%** / 引文逐字 **100%** / 分歧保留 73% / 981 tokens/case；RAG·Top3 0% / 46% / 99% / 229 tokens；RAG·全文 84% / 0% / **84%** / 2199 tokens。Wiki 用约 1/2 token 换到 100% 可核验。
- **人工抽检**：`data/wiki/human-check.md` + `.csv`，30 条引文核对 + 20 条理由评分，均含「无法判断」兜底；另有双模型核查与查询期引文守卫。
- **花费**：本轮约 ¥2–3，Phase 1a 累计 <¥5（≤¥10 目标）。
- **产物**：`data/wiki/ab-report.md`、`data/wiki/human-check.md`、`docs/quality-report.md` Phase 1a 章节；自检 `validate_pipeline.py` errors=0（evidence 3237 / real 1414 / vectors 150/150）。

## 2026-12-02 审计修复（P0/P1，价格语义暂不动）

- **召回**：FTS 对 2 字中文维度词（缓震/耐磨/轻量/抓地）改走 `LIKE`，多关键词按鞋去重；表单占位文字不再送嵌入，改为画像拼 query；向量阈值改为自适应相对窗口；Mock 证据从召回中排除；`recallHits` 从仅平局 tie-break 升级为最多 +1.2 的排序信号。
- **真实证据**：74 条虎扑长帖并入 `review-texts.jsonl` 并重跑 LLM 逐维抽取（33 双受益，约 ¥0.08）；评分来源权重 专栏 1.0 / 视频 0.8 / 虎扑 0.7 / 热评 0.4；新增 `real_evidence_count` / `real_source_count` / `dim_signals` / `signal_dim_count`。
- **透明化**：结果卡/详情页显示真实来源数、真实证据条数、含 Mock 总数；无真实信号的维度显示「暂无」而不是实心 5.0；全中性鞋明确写「证据不足 · 通用权重分」；顶部 hero 增加可见「AI 插画 · 非实物」。
- **偏好与解析**：10 个维度全部可加权；`extractProfile` 支持斤→kg、178/72、42 码、室内外都打、轻一点、否定语境（耐磨无所谓）等；身高/鞋码/脚宽/足弓/高脚背/打法进入召回与解释。
- **排序多样化/位置化**：新增 `data/shoe-tags.json` 系列级位置标签（150/150，编辑整理、非官方尺码数据）；Top10 先取同位置/全位置候选，同类不足才用异位置补位；同品牌第 2 双起轻量降权。30 画像实测：Top1 由 1 双不同变为 3 双（后卫→韦德之道10/闪击10，锋线/内线→驭帅16），Top10 覆盖 17→40 双，平均 5.5 个品牌/画像。
- **评估**：30 画像 + 10 个 held-out；NDCG 评判不再喂引擎子分，只给需求/价格/位置标签/真实证据摘要，缺失判定按 0；新增相关性分布、预算上沿超限率、Top10 覆盖/品牌多样性。当前 **NDCG@10 = 0.928，平均相关性 1.69/3，解释有据率 100%（100/100）**；价格上沿超预算率 27.5%，按用户要求留待价格专项处理。
- **自检**：typecheck ✓ · 44/44 单测 ✓ · 确定性评估 40/40 硬约束/解析/自检 100% ✓ · build ✓。

## 2026-12-02 工程与安全护栏（P2）

- **API 入参**：`/api/agent` 与 `/api/feedback` 改为先读文本再解析；非法 JSON / 非对象 → 400，请求体超限（20KB / 16KB）→ 413；JSON 解析异常不再 500。
- **agent 参数校验**：`prev` 必须为对象且序列化 ≤4KB，`prev.profile` 必须为对象，`clarifyCount` 限 0–10 整数；`input` 保持 ≤500 字。防止超大/畸形状态污染缓存与内存。
- **feedback 校验**：`shoeIds` 过滤非字符串、限 10 条 ×64 字；`profilePatch` 序列化 ≤1.2KB 才落盘；写盘失败返回 503（不再抛未捕获异常）。
- **LLM 超时**：DeepSeek 请求 30s 自动中止（`LLM_TIMEOUT_MS` 可调），超时/网络异常回退确定性模板，避免路由长期挂起。
- **内存护栏**：限流/缓存仍为单实例内存实现（代码注释与 README 明确：多实例部署需 Redis/Upstash，进程重启清零）；新增 `sweepGuardMemory`，跟踪 IP 超 5000 时自动回收过期记录与缓存，防 Map 无界增长。
- 自检：typecheck ✓ · 45/45 单测（新增内存清理用例）✓ · build ✓ · 确定性评估 100% ✓。

## 已完成概览（历史里程碑）

- M0 骨架与三屏 UI；M2 Agent 循环 + API；M3 全链路 UI（详情/对比/反馈）
- M1：91 双 / 9 品牌；**三层真实证据**：视频测评 195 条（68 双）+ 评论区热评 486 条（194 视频）+ 博主专栏长文 29 篇（标题测评词 + 正文型号双重过滤，剔除新闻稿）；Mock 1116 条自检；SQLite+FTS5 共 **1826 条（真实 710）**；覆盖 0 缺口
- M1 **综合评判**：多来源加权投票 subscore = 5 + 5×Σ(w·情感)/Σw，权重 专栏 1.0 > 视频 0.8 > 热评 0.4；真实 ≥5 条的鞋只采信真实来源；详情页展示来源分层 + 权重徽标，真实证据排序优先
- M1 资产：AI 插画主视觉 + 详情页占位（明确标记非实物），manifest 入库
- M4：30 画像 + 5 追问链路；6 项确定性指标 **100%**；P95 ≈ 9ms；`npm run eval` 可复跑
- M5 护栏：IP 限流 30/分（实测 429）、每日 5000 封顶、10 分钟缓存（实测 HIT）
- README 重写：架构图 / 运行 / 评测 / 数据诚实性
- 自检：typecheck ✓ · 23/23 单测 ✓ · build ✓ · 评估 ✓

- M1 **真实向量召回**：bge-small-zh-v1.5（Xenova ONNX fp32，hf-mirror 下载）离线嵌入 91 双 → 运行时同模型嵌入查询 → 余弦召回与 FTS 命中叠加；模型不可用时静默降级仅 FTS；实测冷启动 ~0.6s / 热查询 ~13ms

- M1 **虎扑长帖层**：m.hupu 搜索 API + 帖子全文抓取，26 帖/15 双；综合评判权重 专栏1.0>视频0.8>虎扑0.7>热评0.4；DB 共 **1852 条（真实 736）**
- M2 **LLM 有据解释层**：Top10 批量单次请求生成引用证据的理由；日封顶 300 次 + 30 分钟缓存；无 key/超限/失败回退确定性模板；结果页徽章区分 LLM/模板（**已激活，当前有据率 100%（100/100）**）

## 2026-12-01 缺口补齐

- **NDCG@10 = 0.789**（107 双时期历史值；150 双已复测为 0.928，见「2026-12-02 审计修复」）：LLM 评判 10 画像（6 典型 + 4 极端）Top10 相关性，`npm run eval:ndcg` 可复跑 → evals/ndcg-report.md
- **证据补采**（scripts/collect_gap.py，别名归一化 + 三轮）：真实证据 736 → **896**（视频 334 + 热评 486 + 专栏 29 + 虎扑 47）；虎扑覆盖 15 → **26 双**；零真实证据鞋 20 → **5 双**（Exhibit Select 2.0 / 水泥泡泡5 / 闪电8 / HOVR Splash 4 / 轻袭4，确属冷门无测评，保留 Mock 标注）
- **9 品牌 AI 示意插画**：霓虹线框风格统一，结果卡/详情页/对比页全上线，全部标注「AI 插画 · 非实物图」，webp 共 ~540KB
- **价格抽查校准 5 双**（韦德之道11 / 狂潮5 Pro / AG4 / G.T. Cut 3 / LeBron 21）：2026 市场价普遍低于发售价，已按识货/得物/官方商城活动价校准，来源见 docs/price-check.md；其余 86 双仍为编辑估计（README 已声明）
- 自检：typecheck ✓ · 27/27 单测 ✓ · build ✓ · 确定性评估 100% ✓ · DB 2012 条证据

## 2026-12-01 真实鞋图上线（替代 AI 插画）

- **87/91 双真实商品/社区图**：图搜 → 下载（淘宝/得物/识货/京东/B站/什么值得买 CDN）→ 拼图逐张人工核验型号 → 480×480 webp 落地 `public/images/shoes/`，管线 `scripts/fetch_shoe_images.py`（fetch/sheet/publish）
- **逐鞋来源标注**：卡片/详情/对比页缩略图下方显示来源（如「淘宝商品图」「得物社区」）；原始 URL 与出处存 `data/shoe-images.json` + `data/assets.manifest.json`（per_shoe_official 87 条）
- **4 双回退 AI 插画并标注**：HOVR Splash 4 / 闪电8 / 轻袭4 / 磨砺5 —— 搜索结果均为相邻代际或衍生款（Splash 24、闪电8plus、轻袭2026、磨砺5 Pro），按诚实策略不冒充
- **版权申明**：仅限非商用本地 demo，版权归原作者，如有异议即删（README「数据与诚实性」）
- 自检：typecheck ✓ · 27/27 ✓ · build ✓ · 截图核验（gap-results / gap-detail）真实图+来源已渲染

## 2026-12-01 目录热度重构 + 批量价格校准

- **目录 91 → 107 双**：删 11 款冷门（搜不到实物图/测评稀少：adidas-09/11、anta-11、peak-06、ua-04/05/06、xtep-05/06、361-06、qiaodan-04），增 27 款近两年热门（全城13/音速13/闪击12/驭帅19/利刃6/808 4 Ultra、KAI 1/2、狂潮6、KT11、KD 18、Ja 3、Sabrina 3、LeBron 23、Book 2、G.T. Cut 4、AE 2、Harden 9、Dame X、Curry 13、Fox 1、闪现6、维金斯1、BIG3 6.0、桀骜3、游云7、锋刺RISE 3.0）；品牌分布向李宁24/耐克25/安踏16 倾斜（按热度，不追求均衡）
- **批量价格校准 47 款**：WebSearch 逐款核对识货/ smzdm /官网/电商快照（沙箱 IP 被搜狗/360/百度验证码拦截，本地比价脚本弃用）；记录 docs/price-check.md 第二轮表格（原始 jsonl 本地留存，不入库）；seed status=price_calibrated
- **数据修正**：桀骜2/3 品牌特步→李宁（id 不变）；808 4 明确为 Ultra 版（普通版无干净报价/商品图）；qiaodan-06 证据过滤混代际后重采 4 条 RISE3 测评
- **证据补采**：27 新鞋 + 低样本鞋 gap 补采 B站 107 条/虎扑 4 条；DB 2293 条（真实 989：视频425+热评486+专栏29+虎扑49），low_coverage=0
- **107/107 双真实鞋图**：27 新鞋图搜→下载→拼图人工核验→发布；shoe-photos.ts / assets.manifest.json 同步重建，no_real_photo 清零
- 自检：validate_seed errors=0（价格下限阈值 150→80，适配百亿补贴清仓价）· validate_pipeline errors=0 · 27/27 单测 ✓ · 确定性评估 6/6 ✓

## 2026-12-01 评分精细化：LLM 逐条逐维抽取（当前最新）

- **动机**：旧规则评分整条文本只出一个情感、关键词命中即计票，导致少样本好评打满 10.0（如 AG4 全 10）、稳定/回弹恒 5、无法区分"缓震好但耐磨差"。
- **新管线**：`enrich_reviews.py` 抓测评原文（视频简介+热评 ps=20、专栏全文）→ `llm_extract.py` DeepSeek 逐条逐维抽取 -2~2 + 来源置信度（offtopic 剔除）→ `compute_subscores.py` 按 种类权重(专栏1.0/视频0.8)×置信度×作者去重(min(1,2/n)) 加权，raw=5+5·Σ(w·val)/Σw，再按样本量收缩 final=5+(raw-5)·W/(W+1)。
- **覆盖**：442 源抓取成功（视频 425 全 + 专栏 17/29，12 篇专栏被风控 -509/-352 暂拦）；LLM 抽取 107 双 / 107 次调用 / 费用 ≈¥0.34；**106 双走 LLM 路径，1 双回退规则**（361-01 唯一视频是电竞主播"AG5:10 猎鹰"，被 offtopic 正确剔除）。
- **效果**：子分分布 mean 5.38 / range 2.4–8.5（不再虚高 10）；测试画像 Top1 由旧 AG4(全10) 变为驭帅16（包裹/耐磨/抓地 8.2、颜值 3.4），Top2 闪电9（透气 8.0），排序与"室外后卫·耐磨缓震优先"画像吻合。
- **诚实性**：详情页逐鞋标注「LLM 逐维评分 / 规则评分」+ 公式说明；原文未提及的维度保持中性 5（约 58% 维度无信号），不臆造。
- **已知局限**：沙箱无语音转写，只能读简介/热评/专栏文字，视频口播结论无法获取；部分旗舰鞋可访问文字稀疏 → 分数偏中性（数据覆盖伪影，非真实质量差）。
- 自检：validate_seed errors=0 · validate_pipeline errors=0 · 27/27 单测 ✓ · 确定性评估自检 100% · typecheck+build ✓

## 2026-12-01 鞋库扩编 107 → 150 双（当前最新）

- **+43 双热门鞋**（5 年内在售/复刻均可）：Kobe 3 Low/4/5/6/8/9 Protro、KD 14、Kyrie 7/8、AJ38、驭帅14/13䨻、音速10、闪击8、全城10、利刃4、反伍3、WOW9、KT7/KT6、狂潮3、水花4、轻狂2、海沃德3、Harden 5、Dame 6、Trae 1、DON 3/4、Curry 8/7/4 Flotro、Embiid 1、大三角2、闪现3、维金斯2、BIG3 3.0、AG2、禅3、林书豪3、逆天2、锋刺6 Pro、毒牙3.0 等。品牌分布：李宁32 耐克35 安踏22 adidas17 UA9 匹克11 361°11 特步6 中乔7。
- **冷门剔除**：初选 游云3/鏖战2/战戟4 经三轮 B站补采仍 0–1 条真实测评 → 按热度优先替换为 林书豪3/逆天2/毒牙3.0（id 新增 xtep-11/12、qiaodan-9，旧 id 废弃不复用）。锋刺6 全网热度集中在 Pro 版 → 更名「锋刺6 Pro」（id 不变）。
- **价格校准 +43 款**（含 6 Kobe，新增款全覆盖）：WebSearch 逐款核对官方/京东/天猫/拼多多/唯品会/识货快照，累计 93 条记录入 docs/price-check.md（原始 jsonl 本地留存，不入库）；其余为编辑估计（README 已声明）。
- **150/150 双真实鞋图**：43 新鞋图搜→下载→拼图逐张人工核验→发布；禅3 首图仅鞋底→换什么值得买侧面实拍；assets.manifest.json per_shoe_official 重建 150 条，no_real_photo 清零。
- **证据管线**：collect_gap 别名修复（合并 collect.ALIASES）+ 三轮补采 + 手工定向补采；enrich 940 源（ok 930）；LLM 逐维抽取 82 次调用 ≈¥0.40；**offtopic 证据剔除 149 条**（混代际/电竞/足球鞋误匹配，LLM 判定后从证据库删除，不再展示）；跨轮 gap id 冲突修复 8 条。
- **最终数据**：DB 3183 条证据（**真实 1360**：视频817+热评445+专栏24+虎扑74；Mock 1823 全标注）；**150/150 双 LLM 逐维评分**（0 规则回退）；low_coverage=0；19 双真实证据 3–4 条（少样本收缩 + Mock 标注兜底，其中 AG2/锋刺7/游云5 各 1–2 条，B站文字测评确属稀疏，UI 如实显示真实条数）。
- **UI**：首页 hero 与页脚 107→150；结果页全库数走 API 动态。
- 自检：validate_seed errors=0 · validate_pipeline errors=0/warnings=0 · 27/27 单测 ✓ · 确定性评估 ✓ · typecheck+build ✓ · 截图核验（首页150/真实结果页/毒牙3.0/Kobe 4 详情页）真实图+来源+LLM 徽章已渲染。

## 2026-12-01 价格校准第四轮：旧款补校准 15 款（当前最新）

- **校准累计 109/150 款**：本轮选取仍可购、原估计明显偏高的旧款 15 款（韦德之道10、音速12、全城11、驭帅16/17、KT9、LeBron 20、G.T. Cut 2、Ja 1、Book 1、Harden Vol.8、Curry 10、闪电9、AG3、游云6），WebSearch 核对识货/smzdm/京东/天猫/拼多多/唯品会快照，逐款记录见 docs/price-check.md 第四轮表格。
- **区间更新**（示例）：韦德之道10 699–899 → 600–850；音速12 399–499 → 240–399；KT9 599–699 → 241–459；Ja 1 599–749 → 459–699；闪电9 299–399 → 99–229；游云6 399–499 → 141–319。
- **状态同步**：对应 seed status=price_calibrated，详情页徽标改为「价格已校准」；剩余 41 款仍为编辑估计并在详情页标注。
- 自检：validate_seed ✓ · validate_pipeline ✓ · 30/30 单测 ✓ · typecheck ✓ · build ✓ · DB 重建 150 双/3183 条不变。

## 2026-12-02 交互改版：偏好开关 + 结果页再调整（当前最新）

- **偏好滑杆 → 开关**：首页 6 个偏好维度改为可点选开关（选中写 5 = 权重 ×1.5，取消写 0 = 通用权重），默认勾选缓震/耐磨；组件 `src/components/pref-toggles.tsx` 首页与结果页共用。
- **自然语言偏好生效修复**：此前「缓震/耐磨」等关键词只参与召回 tie-break、不影响打分；现在 `extractProfile` 同时映射为 prefs=5，输入「缓震耐磨」真的会加权。
- **结果页原地再调整**：「调整需求 · 重新推荐」面板可改预算（300–2000）/场地/位置/偏好，携带 `prev.profile` 重跑同一条 LangGraph Agent（确定性骨架 + LLM 解释），原地刷新 Top10，并展示调整前后 Top1 对比。
- **单双纠错闭环**：每张卡「不推荐这双？说个原因」→ 太贵（降预算 + 排除）/太重/不够缓震/包裹不好/颜值不喜欢（对应维度设为重点 + 排除）/换一双（仅排除）；`excludeIds` 作为新增硬约束，被排除鞋不再出现；调整写入 `data/feedback.jsonl` 的 `adjustment.profilePatch` 供后续挖掘。
- **调整落盘**：顶部「调整需求」面板的整卡调整以 `verdict=adjust` 写入 feedback.jsonl（完整画像 patch），单双纠错为 `verdict=down + adjustment`；用户侧无需登录，日志在服务端 `data/feedback.jsonl`。
- 自检：typecheck ✓ · 33/33 单测（新增 excludeIds、关键词→prefs、prev 重排）✓ · build ✓ · Playwright 实测（首页开关→实时推荐→改预算/场地重排→单双「太重」排除并出现「重点 · 轻量」）。

## 2026-12-03 LLM Wiki Phase 1b：覆盖感知（当前最新）

- **问题定位**：Phase 1a Wiki·LLM 有据率 74%，但 0% 无据；差距来自「过度推断」而非编造——单来源写成普适结论、配置名词当性能、缺失维度被补全、分歧只写一边。
- **覆盖标注（写入期、零 LLM）**：`scripts/wiki_coverage.py` 把 20 页 200 个维度分为 known 46 / weak 67 / unknown 66 / conflict 21；claim 分型 perf 186 / config 24 / advice 6 / fit 13 / comment 1 / off_dim 49；单来源维度 73 个；保留 29 条 raw 原文仅给 LLM/UI。20 页升级 schema v2，index 重建。
- **查询期两路径**：确定性路径只读已核验 perf claim，unknown 直接省略，weak 用「有测评提到」降调，conflict 正反并列，0 token；LLM 路径读覆盖标注，引文必须完整且含评价词，引文不落地自动回退确定性理由。
- **A/B（20 双 × 4 画像 = 80 case，DeepSeek 盲评）**：Wiki·LLM 有据 **96%** / 无据 **0%** / 引文逐字 **100%** / 1276 tokens/case；Wiki·确定性有据 **99%** / 无据 **0%** / 引文 **100%** / **0 token**；RAG·Top3 0% / 69% / 99%；RAG·全文 69% / 1% / 80%（裁判方差存在，上一轮 84%）。
- **对比 Phase 1a**：LLM 74% → 96%（+22pp），确定性 22% → 99%（+77pp）；无据率保持 0%。
- **修掉的模式**：配置名词、评论串味、跨维度 off_dim、条件建议误判分歧、引文截断丢评价词、系统元信息（适配度/来源数）被裁判计为无据、确定性路径引用未核验 raw。
- **代价**：确定性路径分歧保留率 27%（LLM 65%），正反双方仍在 Wiki 页；weak 证据仍有被单条强观点带偏的可能。
- **花费**：本轮 80-case A/B 约 54 万 tokens（≈¥1–2 粗估），Phase 1b 累计约 ¥6–8，控制在预算内。
- 产物：`data/wiki/ab-report-phase1b3.md` / `ab-results-phase1b3.json` / `human-check-phase1b3.md/.csv`；`docs/quality-report.md` Phase 1b 章节。
- 自检：typecheck ✓ · 45/45 单测 ✓ · Wiki 引文离线核对 80/80 逐字命中 · 确定性理由 80/80 有引文、无超长。

## 2026-12-03 Phase 2a 扩样：40 双新鞋泛化验证（当前最新）

- **目的**：Phase 1b 的 96% / 99% 来自 20 双来源较富的试点，需验证是否过拟合。从剩余 130 双按品牌配额 + 可用来源等距抽 40 双（不挑高覆盖），编译后跑 4 画像 × 53 个 ok 页 = 212 case。
- **薄页**：新增 40 双里 7 双 thin = **17.5%**（总样本 7/60 = 11.7%），高于 <10% 目标。原因均为数据：BIG3 6.0 Pro / Dame 8 Extply / AJ38 低帮等衍生款混写 3 双，语料过短 4 双；已列名单与原因，不靠调 prompt 掩盖。
- **覆盖状态**：53 页 530 维 known 52（9.8%）/ weak 189 / unknown 249 / conflict 40。旧页 known 23.0%，新页仅 **1.8%**——新鞋几乎全是单来源，解释正确率高但信息密度低。
- **A/B（212 case）**：Wiki·LLM 有据 **91%** / 无据 **0%** / 引文 **100%** / 1013 tokens；Wiki·确定性有据 **94%** / 无据 **1%** / 引文 **100%** / 0 token；RAG·Top3 2% / 46%；RAG·全文 82% / 0% / 91%。
- **旧 vs 新**：LLM 96.2% → 87.9%（−8.3pp），确定性 97.5% → 92.4%（−5.1pp）；新鞋仍高于 70% 门槛，0–1.5% 无据、100% 引文。
- **别名**：补 40 双中文别名（data/sources/shoe-aliases.json，现 60 双）；Kyrie 8 = 欧文8 = Kyrie Infinity，nike-34 从 0 claim 恢复到 6 claim。
- **工程**：wiki_ab 支持 `--sample` / `--only-ok` 与分块生成（RAG·全文 6 双/请求，避免超上下文）；wiki_compile 的 index 改为合并写入，避免只编译新页时丢掉旧页；validate_pipeline 保留人工验收章节。
- **花费**：编译约 38 万 tokens + 生成/裁判约 124 万 tokens，粗估 ¥2.5–4（含一次别名修正重编译）。
- 产物：`data/phase2-shoes.json`、`data/wiki/ab-report-phase2a.md`、`ab-results-phase2a.json`、`human-check-phase2a.md/.csv`。
- 自检：typecheck ✓ · 45/45 单测 ✓ · 212/212 确定性理由有引文且逐字命中 ✓ · pipeline errors=0。

## 阻塞项（需要用户提供才能继续）

1. ~~DeepSeek API Key~~ ✅ 已接入（.env，gitignore），解释层激活，解释有据率 100%（100/100）
2. **部署账号（Vercel / Cloudflare 任一）** → M5 公网上线
3. GitHub 仓库 + token（可选）→ 推送累积的本地 commit

## 无阻塞仍可做的（定时任务继续）

- 官方图接入尝试、虎扑/识货适配器、LLM 无关的评测扩充