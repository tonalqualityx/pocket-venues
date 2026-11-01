# Pocket Venues prototype

Free, two-sided discovery for house concerts: hosts find artists, artists find rooms, and touring artists post
"passing through" dates so hosts on the route get a heads up. No booking, payments, chat or ticketing.
Source of truth: `SPEC.md`. Research: `research/`.

One Cloudflare Worker with static assets, D1, `send_email` and a daily cron. Server-rendered HTML, a little
vanilla JS for enhancement only. **Zero npm dependencies** (`package.json` has scripts only; wrangler is global).

## Run it locally

```
bash scripts/dev-reset.sh      # fresh local D1: migrate + 40,844 places + demo seed (stop wrangler dev first)
bash scripts/dev-start.sh      # wrangler dev on 127.0.0.1:8787 in the background (pid in .wrangler/dev.pid)
node --test tests/             # 55 tests against the running server
/home/mike/Documents/Wright/.venv-qa/bin/python tests/browser/smoke.py   # Playwright + axe, screenshots to qa/shots/
bash scripts/dev-stop.sh       # stop it
```

`PORT=8790 bash scripts/dev-start.sh` plus `BASE_URL=http://127.0.0.1:8790` for the tests and smoke runs on another port.
Run `dev-reset.sh` before a full run if the database has been through many test runs (tests create their own
users and profiles, so they re-run fine, but the demo alert feed grows).

Sign in as `demo@pocketvenues.com` (owns 2 artist and 2 venue profiles, has alerts and hellos) or
`admin@pocketvenues.com` (sees `/admin/reports`). With `DEMO_MODE=true` the sign-in link is shown on screen and no email is sent.

## Layout

```
wrangler.jsonc          Worker, ASSETS (run_worker_first), D1 DB, send_email EMAIL, cron 13:00 UTC, vars
migrations/0001_init.sql
src/index.js            router, fetch + scheduled handlers
src/lib/                html (the one escaping helper), auth, geo, validate, embeds, art, alerts, queries, email, dates
src/routes/             one module per area; src/views/ layout, components, profile pages, editors
public/                 css, js (progressive enhancement), self-hosted fonts (OFL.txt included)
scripts/                dev-reset/start/stop, places-sql.py, demo-seed.mjs
seed/                   generated SQL (places.sql, demo.sql)
tests/                  node:test suites (index.js makes `node --test tests/` work on Node 24+), browser/smoke.py
```

## Deploy (not done in this build)

1. `wrangler d1 create pocket-venues`, put the real id in `wrangler.jsonc` (it holds the placeholder `00000000-...`).
2. `wrangler d1 migrations apply pocket-venues --remote`; load `seed/places.sql` (required) and `seed/demo.sql` (preview only).
3. Set `SITE_URL`, keep `DEMO_MODE=true` and `DEMO_SHOW_ADMIN_LINK=false` on any shared preview. `DEMO_MODE=false` sends real email.
4. `wrangler deploy`. Nothing in this repo deploys, touches DNS, or uses `--remote`.

## Security notes (all covered by tests)

Magic links: 15 minutes, single use, stored hashed; GET only shows a confirm button, POST signs in. Session cookie `pv_session`:
32 random bytes, stored hashed, HttpOnly, Secure, SameSite=Lax, 30 days. Every mutating route is POST, needs a session, checks
ownership in SQL (`WHERE id = ? AND user_id = ?`), checks `Origin`, and checks a per-session CSRF token. All text goes through
`html` tagged templates. Embed URLs are rebuilt from an allowlist. Strict CSP (no inline script or style). Public queries list their
columns, so `private_address`, `contact_value` and owner email cannot ride along. Sign-in is limited to 5 per email and 5 per IP per
15 minutes, plus honeypot and a 2 second minimum fill time. Uploads: WebP/JPEG/PNG only, 400 KB, checked by file signature.

## Assumptions

- **Compatibility date.** The globally installed wrangler 4.107 ships a workerd that stops at `2026-07-08`, so `wrangler.jsonc`
  keeps `2026-09-08` (matches scp-feedback) and the dev scripts pass `--compatibility-date 2026-07-08`. Nothing here needs a newer runtime.
- **Node 25 and `node --test tests/`.** Node 24+ no longer scans a directory argument, so `tests/index.js` imports every `*.test.mjs`.
  Run a single suite with `node --test tests/alerts.test.mjs`.
- **Default "near" place** is Burlington, VT (`DEFAULT_PLACE`). `USE_CF_GEO=true` switches to the nearest place to `request.cf`
  for US visitors. It is off locally so tests and screenshots are stable.
- **Place search** has no population data, so ambiguous names ("Burlington") prefer VT, NH, MA, ME, NY, CT, RI, then lowest id.
- **Sign-in confirm step.** Because every state change must be POST, `/auth/verify?token=` shows a "Sign me in" button. This also keeps
  email link scanners from spending the token.
- **Block is silent.** A blocked person gets a neutral "not taking hellos right now"; a blocked artist also disappears from the
  blocker's alerts and digest. Block is one way.
- **Hellos:** one open hello per profile pair; a Not this time blocks the same pair for 30 days; 10 per user per rolling 24 hours.
  Any profile can say hello to any other visible profile owned by someone else. No email goes out for hellos (alerts digest only).
- **Admin sign-in.** The admin link only shows in demo mode when `DEMO_SHOW_ADMIN_LINK=true`, which `.dev.vars` sets locally.
- **Bandcamp** needs a numeric id for a real embed, which is not in a page URL. Page URLs render as a plain "Listen on Bandcamp" link;
  pasted `bandcamp.com/EmbeddedPlayer/album=...` URLs become click-to-load players. Seeded Spotify, YouTube and SoundCloud links are
  format-valid placeholders, not real recordings, so pressing play on them shows the provider's error.
- **Photos** are stored base64 in D1 (`images.data`), as the SPEC says, to move to R2 before launch. The browser shrinks photos to WebP when JS is on.
- **Tour dates** use US Eastern "today", so a stop ending today stays visible all day. Tours need 2 to 30 stops, no past dates.
- **Alerts** are computed when a tour, a venue, an artist's visibility or a pause toggle changes (not on a schedule). The feed shows the
  newest 500. The cron only sends the digest, and in demo mode it logs to `email_log` instead of sending.
- **Draw, ask and needs** fields on tours follow product-research section 3. Reply-by dates were left out of the prototype.
- **Copy** avoids dashes and exclamation marks everywhere, including seeded bios. Date ranges use a plain hyphen ("Nov 14-16").
- **Safety and FAQ copy** is written from `research/product-research.md` sections 3 to 5, as general information, not legal advice.
- Not built (per SPEC): maps, saved/heart, reviews, chat, phone verification, Turnstile, R2, invite-only mode.

## Demo data

Everything is fictional and marked with a "Demo profile" badge: 30 artists, 20 venues, 4 tours (3 by other artists that raise alerts
for the demo venues, 1 by the demo user's own artist), 62 seeded alerts, 5 hellos (two pending for the demo user, one accepted so
the contact reveal shows, one sent pending, one sent and declined). Private addresses are obvious placeholders. Regenerate with `node scripts/demo-seed.mjs`.
