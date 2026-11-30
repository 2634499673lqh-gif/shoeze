# STATUS

- 当前里程碑：M3（UI 接真实引擎）；M2 核心已通
- 更新时间：2026-11-30
- 状态：M0 完成；M1 Mock 管线全通；M2 Agent 循环 + API 已跑通（19/19 单测）

## 已完成

- 需求打磨（grill-me 访谈，14 项决策定稿）；SPEC v1.1
- M0：工程骨架、深色三屏 UI（Mock）、追问交互、Provider 抽象；4 张验收截图
- M1 Mock 管线：91 双 / 9 品牌 seed；1116 条 Mock 证据；SQLite + FTS5；覆盖率 0 缺口
- M2 核心（commit 413bbe6 / 297520a）：
  - 权重配置 + 纯函数评分（场地/位置/体重/偏好修正）
  - 硬约束过滤 + FTS5 trigram 召回 + 证据聚合子分（91×10 维）
  - LangGraph.js 状态图 intake→clarify*→recommend→verify + 4 工具
  - `/api/agent` 路由，真实鞋库冒烟：完整输入→Top10；缺预算→追问；自检 0 问题
  - `npm test` 19/19；`tsc --noEmit` 通过；`next build` 通过
- 定时任务：云端每小时自动推进（`ca_WMW7FFFRBZO5RJQHCVQJVFZ2GV`）

## 进行中

- M3 主体完成（commit 5f3e39c）：详情页证据溯源/维度筛选、2–3 双对比页、反馈入库；截图 09–12
- 下一步 M4：30 条画像测试集 + 确定性指标（硬约束满足率/排序一致性等，无需 LLM）
- M2 收尾：LLM 解释层 + compare 工具（DeepSeek 接通后）

## 阻塞项 / 待用户提供

- DeepSeek API Key（用户暂无 → LLM 解释层延后，不阻塞其他任务）
- GitHub 仓库 + token（用户暂无 → 仅本地 commit，不阻塞）

## 下一步

1. M3：首页/追问/结果页接真实 API，截图验收
2. M3：详情页证据溯源 + 对比页
3. M1 真实化：采集适配器、LLM 抽取、图片资产、bge 向量