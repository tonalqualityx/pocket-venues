#!/usr/bin/env bash
# Browser smoke against the PREVIEW. Resets the preview to the clean seed, pre-mints invite codes for the run
# (the preview has no admin and the demo member has only 5 invites), runs smoke.py, then resets again.
# Preview only. Needs .preview-key.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${QA_PYTHON:-/home/mike/Documents/Wright/.venv-qa/bin/python}"
BASE="${BASE_URL:-https://pocket-venues.mike-837.workers.dev}"
export PATH="$ROOT/node_modules/.bin:$PATH"
W=(wrangler --config "$ROOT/wrangler.jsonc")

bash "$ROOT/scripts/remote-reset-demo.sh" || exit 1
CODES=()
VALUES=()
for i in 1 2 3 4 5 6 7 8; do
  c="smoke-$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  h=$(printf '%s' "$c" | sha256sum | cut -d' ' -f1)
  CODES+=("$c")
  VALUES+=("('$h',(SELECT id FROM users WHERE email='demo@pocketvenues.com'),'smoke$i@example.test',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 day'))")
done
SQL="INSERT INTO invites (code_hash, inviter_user_id, invitee_email, created_at, expires_at) VALUES $(IFS=,; echo "${VALUES[*]}");"
"${W[@]}" d1 execute pocket-venues --remote -y --command "$SQL" >/dev/null || exit 1

SMOKE_INVITE_CODES="$(IFS=,; echo "${CODES[*]}")" PREVIEW_KEY="$(cat "$ROOT/.preview-key")" BASE_URL="$BASE" "$PY" -u "$ROOT/tests/browser/smoke.py"
RC=$?
bash "$ROOT/scripts/remote-reset-demo.sh" || RC=1
exit $RC
