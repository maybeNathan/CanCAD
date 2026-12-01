#!/usr/bin/env bash
# Run all e2e/acceptance/*.mjs scenarios through scripts/shot.mjs.
# Usage: bash scripts/e2e.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

# ── Build ──────────────────────────────────────────────────────────────
echo "=== e2e: building ==="
npm run build 2>&1 | tail -3

# ── Serve ──────────────────────────────────────────────────────────────
PORT=5186
LOG="$ROOT/.e2e-serve.log"

# Kill any previous serve on this port
PID=$(ss -tlnp 2>/dev/null | grep ":$PORT " | grep -oP 'pid=\K[0-9]+' || true)
if [ -n "$PID" ]; then
  kill "$PID" 2>/dev/null || true
  sleep 1
fi

# Start serve in background
setsid nohup npx serve -s dist -l "$PORT" > "$LOG" 2>&1 < /dev/null &
SERVE_PID=$!

# Wait for the server to be ready
for i in $(seq 1 30); do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  sleep 0.5
done

# Cleanup on exit
cleanup() {
  kill "$SERVE_PID" 2>/dev/null || true
}
trap cleanup EXIT

# ── Run scenarios ─────────────────────────────────────────────────────
mkdir -p "$ROOT/shots/acceptance"

any_fail=0
for scenario in "$ROOT"/e2e/acceptance/*.mjs; do
  name="$(basename "$scenario" .mjs)"
  outpng="$ROOT/shots/acceptance-${name}.png"

  exit_code=0
  STEPS="$scenario" node "$SCRIPT_DIR/shot.mjs" "$outpng" "http://127.0.0.1:$PORT/" >"$ROOT/.e2e-logs-${name}.txt" 2>&1 || exit_code=$?
  cat "$ROOT/.e2e-logs-${name}.txt"

  # Check for page errors in shot.mjs output
  page_errors=$(grep -c '\[pageerror\]' "$ROOT/.e2e-logs-${name}.txt" 2>/dev/null || true)

  if [ "$exit_code" -eq 0 ] && [ "$page_errors" -eq 0 ]; then
    echo "PASS  $name"
  else
    echo "FAIL  $name  (shot exit=$exit_code, page_errors=$page_errors)"
    cat "$ROOT/.e2e-logs-${name}.txt"
    any_fail=1
  fi
done

if [ "$any_fail" -ne 0 ]; then
  echo ""
  echo "=== SOME SCENARIOS FAILED ==="
  exit 1
else
  echo ""
  echo "=== ALL SCENARIOS PASSED ==="
  exit 0
fi
