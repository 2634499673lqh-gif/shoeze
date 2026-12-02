#!/usr/bin/env bash
# Codespaces 启动脚本：后台起 dev server，已在跑则跳过（避免重复端口占用）。
set -e
cd "$(dirname "$0")/.."
PID_FILE=/tmp/shooze-dev.pid
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  exit 0
fi
nohup npm run dev -- -H 0.0.0.0 > /tmp/shooze-dev.log 2>&1 &
echo $! > "$PID_FILE"
