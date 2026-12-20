#!/usr/bin/env bash
# The test suite in one command: fresh local database -> start wrangler dev -> node tests -> stop dev.
# No browser, no Python packages, no Cloudflare account: everything runs locally.
# Needs Node 20+, Python 3 (standard library only) and wrangler (`npm i -g wrangler`, or it falls back to npx).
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
stop_dev() { [ "$STARTED" = "1" ] && bash "$ROOT/scripts/dev-stop.sh" >/dev/null 2>&1; STARTED=0; }
trap stop_dev EXIT INT TERM

rm -f "$ROOT/.wrangler/test-sessions.json"
bash "$ROOT/scripts/dev-reset.sh" || { echo "test: local database reset failed" >&2; exit 1; }
bash "$ROOT/scripts/dev-start.sh" || { echo "test: wrangler dev did not start (see .wrangler/dev.log)" >&2; exit 1; }
STARTED=1

BASE_URL="http://127.0.0.1:$PORT" node --test "$ROOT/tests/"
RC=$?
stop_dev
exit "$RC"
