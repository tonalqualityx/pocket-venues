#!/usr/bin/env bash
# The test suite in one command: fresh local database -> start wrangler dev -> node tests -> stop dev.
# With file arguments it runs only those suites: bash scripts/test.sh tests/saved.test.mjs tests/map.test.mjs
# No browser, no Python packages, no Cloudflare account and no network: everything runs locally.
# Needs Node 22.13+ (node:sqlite), Python 3 (standard library only) and wrangler (`npm i -g wrangler`, or it falls back to npx).
# Exits with the node test runner's exit code, and always stops the dev server it started.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PORT="${PORT:-8787}"

if ! command -v wrangler >/dev/null 2>&1; then
  BIN="$ROOT/.wrangler/bin"
  mkdir -p "$BIN"
  printf '#!/usr/bin/env bash\nexec npx --yes wrangler@4 "$@"\n' > "$BIN/wrangler"
  chmod +x "$BIN/wrangler"
  export PATH="$BIN:$PATH"
fi

[ -f "$ROOT/.dev.vars" ] || cp "$ROOT/.dev.vars.example" "$ROOT/.dev.vars"

STARTED=0
STUB_PID=""
stop_dev() {
  [ "$STARTED" = "1" ] && bash "$ROOT/scripts/dev-stop.sh" >/dev/null 2>&1; STARTED=0
  [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null; STUB_PID=""
}
trap stop_dev EXIT INT TERM

# A clean slate: every local simulator (D1, R2, KV, cache) starts empty, whatever wrangler version wrote the old files.
rm -f "$ROOT/.wrangler/test-sessions.json"
rm -rf "$ROOT/.wrangler/state" "$ROOT/.wrangler/state-gate"
bash "$ROOT/scripts/dev-reset.sh" || { echo "test: local database reset failed" >&2; exit 1; }
# Turnstile's siteverify is answered by a local stub, so no test needs the network.
export STUB_PORT="${STUB_PORT:-8792}"
node "$ROOT/tests/siteverify-stub.mjs" > "$ROOT/.wrangler/siteverify-stub.log" 2>&1 &
STUB_PID=$!
export TURNSTILE_VERIFY_URL="http://127.0.0.1:$STUB_PORT/siteverify"
bash "$ROOT/scripts/dev-start.sh" || { echo "test: wrangler dev did not start (see .wrangler/dev.log)" >&2; exit 1; }
STARTED=1

if [ "$#" -gt 0 ]; then
  BASE_URL="http://127.0.0.1:$PORT" node --test "$@"
else
  BASE_URL="http://127.0.0.1:$PORT" node --test "$ROOT/tests/"
fi
RC=$?
stop_dev
exit "$RC"
