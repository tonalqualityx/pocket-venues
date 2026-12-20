#!/usr/bin/env bash
# Reset the PREVIEW (remote) database to the clean demo seed. Keeps the places table.
# Only for the throwaway preview DB `pocket-venues`; never point this at a launch database.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
W=(wrangler --config "$ROOT/wrangler.jsonc")
SQL="DELETE FROM alert_mutes; DELETE FROM blocks; DELETE FROM email_log; DELETE FROM reports; DELETE FROM hellos;
DELETE FROM tour_alerts; DELETE FROM tour_stops; DELETE FROM tours; DELETE FROM artists; DELETE FROM venues;
DELETE FROM images; DELETE FROM invites; DELETE FROM login_tokens; DELETE FROM sessions; DELETE FROM rate_limits; DELETE FROM users;
DELETE FROM sqlite_sequence WHERE name <> 'places';"
"${W[@]}" d1 execute pocket-venues --remote -y --command "$SQL" >/dev/null
node "$ROOT/scripts/demo-seed.mjs"   # seed/demo.sql is generated (tour dates are relative to today), never committed
"${W[@]}" d1 execute pocket-venues --remote -y --file "$ROOT/seed/demo.sql" >/dev/null
"${W[@]}" d1 execute pocket-venues --remote --json --command "SELECT (SELECT COUNT(*) FROM places) p,(SELECT COUNT(*) FROM users) u,(SELECT COUNT(*) FROM artists) a,(SELECT COUNT(*) FROM venues) v,(SELECT COUNT(*) FROM tours) t,(SELECT COUNT(*) FROM tour_alerts) al,(SELECT COUNT(*) FROM hellos) h" \
  | python3 -c "import json,sys; r=json.load(sys.stdin)[0]['results'][0]; print(r); sys.exit(0 if r['a']==30 and r['v']==20 and r['p']>40000 else 1)"
echo "remote demo reset: ok"
