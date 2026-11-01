#!/usr/bin/env bash
# The whole gate in one command: reset -> start dev -> smoke (screenshots, axe) -> node tests -> stop dev.
# Smoke runs BEFORE the node tests so the screenshots show clean demo data (the tests create odd profiles).
# Exits nonzero if anything failed, and always stops the dev server it started.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8787}"
PY="${QA_PYTHON:-/home/mike/Documents/Wright/.venv-qa/bin/python}"
LOG="$ROOT/.wrangler/qa-run.log"
mkdir -p "$ROOT/.wrangler"
: > "$LOG"

declare -A RESULT
STARTED=0

stop_dev() {
  if [ "$STARTED" = "1" ]; then
    bash "$ROOT/scripts/dev-stop.sh" >> "$LOG" 2>&1 || true
    STARTED=0
  fi
}
trap stop_dev EXIT INT TERM

step() { # name, command...
  local name="$1"; shift
  echo
  echo "=== $name"
  "$@" 2>&1 | tee -a "$LOG"
  local rc=${PIPESTATUS[0]}
  RESULT["$name"]=$rc
  return 0
}

# Clear the cached test sessions: they belong to the database we are about to replace.
rm -f "$ROOT/.wrangler/test-sessions.json"

step "reset" bash "$ROOT/scripts/dev-reset.sh"
if [ "${RESULT[reset]}" = "0" ]; then
  step "start dev" env PORT="$PORT" bash "$ROOT/scripts/dev-start.sh"
  if [ "${RESULT[start dev]}" = "0" ]; then
    STARTED=1
    step "smoke" env BASE_URL="http://127.0.0.1:$PORT" "$PY" -u "$ROOT/tests/browser/smoke.py"
    step "node tests" env BASE_URL="http://127.0.0.1:$PORT" node --test "$ROOT/tests/"
  fi
fi
stop_dev

echo
echo "================ qa summary"
FAIL=0
for name in "reset" "start dev" "smoke" "node tests"; do
  rc="${RESULT[$name]:-skipped}"
  case "$rc" in
    0) echo "  PASS  $name" ;;
    skipped) echo "  SKIP  $name (an earlier step failed)"; FAIL=1 ;;
    *) echo "  FAIL  $name (exit $rc)"; FAIL=1 ;;
  esac
done
grep -E "^[0-9]+ page checks, [0-9]+ failure" "$LOG" | tail -1 | sed 's/^/  smoke: /'
grep -E "^ℹ (tests|pass|fail) " "$LOG" | tail -3 | sed 's/^/  node:  /'
if [ "$FAIL" = "0" ]; then echo "  RESULT: all gates green"; else echo "  RESULT: FAILED (log: $LOG)"; fi
exit "$FAIL"
