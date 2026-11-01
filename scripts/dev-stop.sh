#!/usr/bin/env bash
# Stop the wrangler dev started by dev-start.sh (kills its own process group only).
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDF="$ROOT/.wrangler/dev.pid"
[ -f "$PIDF" ] || { echo "no pid file"; exit 0; }
PID="$(cat "$PIDF")"
kill -TERM -- "-$PID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null || true
sleep 1
kill -KILL -- "-$PID" 2>/dev/null || true
rm -f "$PIDF"
echo "stopped $PID"
