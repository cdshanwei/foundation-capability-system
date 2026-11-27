#!/bin/bash
# 启动与验证辅助脚本
set -e
cd "$(dirname "$0")/.."
pkill -f "node --no-warnings src/server" 2>/dev/null || true
pkill -f "node src/server.js" 2>/dev/null || true
sleep 1
rm -f data/foundation.db*
nohup node --no-warnings src/server.js > /tmp/server.log 2>&1 &
echo "服务器启动 PID=$!"
sleep 3
if ss -tln 2>/dev/null | grep -q :3100; then
  echo "端口3100已监听"
else
  echo "端口3100未就绪，日志："
  cat /tmp/server.log | tail -20
fi
