#!/bin/bash
# 完整验证：启动服务器 → 冒烟测试 → 退出（限端口3900，避开3000被DSH占用）
set -e
cd "$(dirname "$0")/.."
pkill -9 -f "src/server.js" 2>/dev/null || true
sleep 2
rm -f data/foundation.db*

node --no-warnings src/server.js > /tmp/server.log 2>&1 &
SRV_PID=$!
cleanup() { kill -9 $SRV_PID 2>/dev/null || true; }
trap cleanup EXIT

for i in $(seq 1 30); do
  if curl -s -o /dev/null -X POST http://localhost:3900/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' 2>/dev/null; then
    echo "服务器就绪 (第${i}次探测)"
    break
  fi
  sleep 1
done

SMOKE_BASE=http://localhost:3900/api node --no-warnings scripts/smoke.js 2>&1 | grep -v Experimental || true

echo "==== 服务器日志 ===="
cat /tmp/server.log | tail -5
exit 0
