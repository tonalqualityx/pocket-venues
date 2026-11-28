#!/usr/bin/env bash
# Browser smoke against the PREVIEW. Resets the preview to the clean seed, pre-mints invite codes for the run
# (the preview has no admin and the demo member has only 5 invites), runs smoke.py, then resets again.
# The preview runs the real Turnstile widget, which a headless browser cannot pass, so it also pre-mints one sign-in
# link per invite (bound to that invite, the way /join makes one) and a session for the demo member. smoke.py uses
# them in place of the sign-in form and skips the checks that need the form. Preview only. Needs .preview-key.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${QA_PYTHON:-/home/mike/Documents/Wright/.venv-qa/bin/python}"
BASE="${BASE_URL:-https://pocket-venues.mike-837.workers.dev}"
export PATH="$ROOT/node_modules/.bin:$PATH"
W=(wrangler --config "$ROOT/wrangler.jsonc")

bash "$ROOT/scripts/remote-reset-demo.sh" || exit 1
rnd() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
sha() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
NOW="strftime('%Y-%m-%dT%H:%M:%fZ','now')"
CODES=()
LINKS=()
VALUES=()
TOKENS=()
for i in 1 2 3 4 5 6 7 8; do
  c="smoke-$(rnd 16)"
  h=$(sha "$c")
  CODES+=("$c")
  VALUES+=("('$h',(SELECT id FROM users WHERE email='demo@pocketvenues.com'),'smoke$i@example.test',$NOW,strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 day'))")
  # A sign-in link for a new address, bound to this invite: what /join makes after the form and Turnstile pass.
  t="$(rnd 32)"
  e="smoke$i-$(rnd 4)@example.test"
  LINKS+=("$e|$t")
  TOKENS+=("('$(sha "$t")','$e',NULL,$NOW,strftime('%Y-%m-%dT%H:%M:%fZ','now','+2 hours'),0,(SELECT id FROM invites WHERE code_hash='$h'))")
done
SQL="INSERT INTO invites (code_hash, inviter_user_id, invitee_email, created_at, expires_at) VALUES $(IFS=,; echo "${VALUES[*]}");"
"${W[@]}" d1 execute pocket-venues --remote -y --command "$SQL" >/dev/null || exit 1
SQL="INSERT INTO login_tokens (token_hash, email, next, created_at, expires_at, decoy, invite_id) VALUES $(IFS=,; echo "${TOKENS[*]}");"
"${W[@]}" d1 execute pocket-venues --remote -y --command "$SQL" >/dev/null || exit 1
# A session for the demo member (the reset after the run deletes it with the other sessions).
DEMO_SESSION="$(rnd 32)"
SQL="INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at) VALUES ('$(sha "$DEMO_SESSION")',(SELECT id FROM users WHERE email='demo@pocketvenues.com'),'$(rnd 24)',$NOW,strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 day'));"
"${W[@]}" d1 execute pocket-venues --remote -y --command "$SQL" >/dev/null || exit 1

SMOKE_INVITE_CODES="$(IFS=,; echo "${CODES[*]}")" SMOKE_SIGNIN_LINKS="$(IFS=,; echo "${LINKS[*]}")" SMOKE_DEMO_SESSION="$DEMO_SESSION" \
  PREVIEW_KEY="$(cat "$ROOT/.preview-key")" BASE_URL="$BASE" "$PY" -u "$ROOT/tests/browser/smoke.py"
RC=$?
bash "$ROOT/scripts/remote-reset-demo.sh" || RC=1
exit $RC
