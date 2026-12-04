#!/usr/bin/env bash
# Verify-deploy loop for the modeling app (Vite + React + Three.js).
# Runs tsc, builds dist, restarts the :5173 serve, and confirms HTTP 200.
set -euo pipefail

APP_DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
PORT="${2:-5173}"
LOG="$APP_DIR/.verify-deploy-serve.log"

cd "$APP_DIR"

echo "[verify-deploy] type check"
npx tsc --noEmit

echo "[verify-deploy] build"
npm run build

echo "[verify-deploy] free port $PORT"
PID=$(ss -tlnp | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' || true)
if [ -n "$PID" ]; then
  kill "$PID" 2>/dev/null || true
  sleep 1
fi

echo "[verify-deploy] serve dist on :$PORT"
setsid nohup npx serve -s dist -l "$PORT" > "$LOG" 2>&1 < /dev/null &
SERVE_PID=$!
for i in $(seq 1 20); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.5; done

echo "[verify-deploy] HTTP check"
CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/" || true)
if [ "$CODE" = "200" ]; then
  echo "[verify-deploy] OK: HTTP 200 on :$PORT (serve pid $SERVE_PID)"
else
  echo "[verify-deploy] FAIL: HTTP $CODE on :$PORT"
  cat "$LOG"
  exit 1
fi
