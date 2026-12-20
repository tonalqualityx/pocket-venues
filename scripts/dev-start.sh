#!/usr/bin/env bash
# Start wrangler dev locally in the background; records the process group in .wrangler/dev.pid
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8787}"
mkdir -p "$ROOT/.wrangler"
setsid wrangler dev --config "$ROOT/wrangler.jsonc" --compatibility-date 2026-07-08 --port "$PORT" --ip 127.0.0.1 --test-scheduled --persist-to "$ROOT/.wrangler/state" --var "SITE_URL:http://127.0.0.1:$PORT" --var "DEMO_SHOW_ADMIN_LINK:true" --var "TURNSTILE_SITE_KEY:1x00000000000000000000AA" --var "TURNSTILE_SECRET:1x0000000000000000000000000000000AA" ${TURNSTILE_VERIFY_URL:+--var "TURNSTILE_VERIFY_URL:$TURNSTILE_VERIFY_URL"} > "$ROOT/.wrangler/dev.log" 2>&1 < /dev/null &
echo $! > "$ROOT/.wrangler/dev.pid"
for i in $(seq 1 60); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/robots.txt" 2>/dev/null; then echo "up on $PORT (pid $(cat "$ROOT/.wrangler/dev.pid"))"; exit 0; fi
  sleep 1
done
echo "wrangler dev did not come up; see $ROOT/.wrangler/dev.log" >&2
exit 1
