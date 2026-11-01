#!/usr/bin/env bash
# Fresh LOCAL database: migrate + places + demo seed. Never touches anything remote.
# Stop `wrangler dev` first: the local D1 files are replaced.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8787}"
STATE="$ROOT/.wrangler/state"
W=(wrangler --config "$ROOT/wrangler.jsonc")

if (ss -ltn 2>/dev/null | grep -q "[:.]${PORT}[[:space:]]"); then
  echo "Port ${PORT} is in use. Stop wrangler dev before resetting the local database." >&2
  exit 1
fi

echo "== generating seed SQL"
python3 "$ROOT/scripts/places-sql.py"
node "$ROOT/scripts/demo-seed.mjs"

echo "== replacing local D1 state ($STATE/v3/d1)"
rm -rf "$STATE/v3/d1"
mkdir -p "$STATE"

echo "== migrating"
"${W[@]}" d1 migrations apply pocket-venues --local --persist-to "$STATE" >/dev/null

echo "== loading places (40k rows)"
"${W[@]}" d1 execute pocket-venues --local --persist-to "$STATE" --file "$ROOT/seed/places.sql" >/dev/null

echo "== loading demo data"
"${W[@]}" d1 execute pocket-venues --local --persist-to "$STATE" --file "$ROOT/seed/demo.sql" >/dev/null

echo "== sanity"
"${W[@]}" d1 execute pocket-venues --local --persist-to "$STATE" --json \
  --command "SELECT (SELECT COUNT(*) FROM places) AS places, (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM artists) AS artists, (SELECT COUNT(*) FROM venues) AS venues, (SELECT COUNT(*) FROM tours) AS tours, (SELECT COUNT(*) FROM tour_alerts) AS alerts, (SELECT COUNT(*) FROM hellos) AS hellos" \
  | python3 -c "import json,sys; r=json.load(sys.stdin)[0]['results'][0]; print(r); sys.exit(0 if r['places']>40000 and r['artists']>=30 and r['venues']>=20 and r['tours']>=4 else 1)"
echo "dev-reset: ok"
