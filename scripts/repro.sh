#!/usr/bin/env bash
# 零 API 复现：安装依赖 → 重建 DB/向量 → 数据体检 → 类型/单测 → 确定性评估 → 工具调用评估 → demo。
# 不需要 DEEPSEEK_API_KEY；LLM 一律 Mock。需要 Python 3 与 Node 22。
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== [1/8] npm ci =="
npm ci --no-audit --no-fund

echo "== [2/8] data:build（SQLite + FTS5 + bge 向量 + manifest） =="
npm run data:build

echo "== [3/8] data:health（DB/向量/文档数字一致性） =="
npm run data:health

echo "== [4/8] typecheck =="
npm run typecheck

echo "== [5/8] unit tests（Mock，零成本） =="
npm test

echo "== [6/8] eval（40 画像，确定性指标） =="
npm run eval

echo "== [7/8] eval:tool（工具调用闭环，Mock） =="
npm run eval:tool

echo "== [8/8] demo:ask（打印 trace） =="
npm run demo:ask -- "后卫 室外水泥地 预算800 想要耐磨和缓震"

echo "全部通过（未调用任何付费 API）"
