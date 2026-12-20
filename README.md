# Pocket Venues prototype

Free, two-sided discovery for house concerts: hosts find artists, artists find rooms, and touring artists post
"passing through" dates so hosts on the route get a heads up. No booking, payments, chat or ticketing.
Source of truth: `SPEC.md`. Research: `research/`.

The code lives in the public GitHub repo `tonalqualityx/pocket-venues` (https://github.com/tonalqualityx/pocket-venues), MIT licensed. The remote is `origin` and the branch is `master`.

One Cloudflare Worker with static assets, D1, `send_email` and a daily cron. Server-rendered HTML, a little
vanilla JS for enhancement only. **Zero npm dependencies** (`package.json` has scripts only; wrangler is global).

## Run the tests

```
npm test                         # or: bash scripts/test.sh
```

One command, no browser, no Cloudflare account and no network (Turnstile's check is answered by `tests/siteverify-stub.mjs`): it builds a fresh local database, starts `wrangler dev` on
127.0.0.1:8787, runs every `node:test` suite against it and stops the server. It needs Node 22.13 or later (for `node:sqlite`), Python 3
(standard library only) and wrangler 4 (`npm i -g wrangler`; without it the script runs `npx wrangler@4`). It exits
with the test runner's exit code, and a full run takes about 4 minutes. `PORT=8790 npm test` runs it on another port.

For a quick check on one area, name its suites: `npm test -- tests/saved.test.mjs` (about 20 seconds, most of it the
database reset). With a server already up from `scripts/dev-start.sh`, `node --test tests/saved.test.mjs` skips the reset.

The tests read and set up the local database through `sql()` in `tests/helpers.mjs`, which opens the dev server's SQLite
file in the test process. `SQL_VIA_WRANGLER=1` sends each query through `wrangler d1 execute` instead, which is much slower.

## Run it locally

```
cp .dev.vars.example .dev.vars   # once: SITE_URL for local origin checks, DEMO_SHOW_ADMIN_LINK for the admin test account, Turnstile test keys
bash scripts/qa.sh               # the whole gate: reset -> start dev -> smoke (screenshots) -> node tests -> stop dev
```

`qa.sh` exits nonzero on any failure and prints a summary. Smoke runs before the node tests on purpose: the tests create
odd profiles (XSS names and the like), and the screenshots in `qa/shots/` should show clean demo data.

The pieces, if you want them one at a time:

```
bash scripts/dev-reset.sh      # fresh local D1: migrate + 40,844 places + demo seed (stop wrangler dev first)
bash scripts/dev-start.sh      # wrangler dev on 127.0.0.1:8787 in the background (pid in .wrangler/dev.pid)
node --test tests/             # unit and server tests against the running server (includes the preview gate suite)
/home/mike/Documents/Wright/.venv-qa/bin/python tests/browser/smoke.py   # Playwright + axe over every page, plus the phone tab bar and Me menus and the browse filter sheet at 390 px, and the Say hello bar and trust line on profile pages (bar visible at 390, hidden at 1440), and Saved (hearts, `/saved`, the bar heart), and the browse map (list and map side by side at 1440, the Map pill and tap card at 390, without JavaScript too); screenshots to qa/shots/
bash scripts/dev-stop.sh       # stop it
```

`PORT=8790 bash scripts/dev-start.sh` plus `BASE_URL=http://127.0.0.1:8790` for the tests and smoke runs on another port.
The preview-gate tests (`tests/gate.test.mjs`) start their own second `wrangler dev` on port 8791 (`GATE_PORT` to change) with
`PREVIEW_KEY` set and a separate, migrations-only database in `.wrangler/state-gate`, and stop it when the suite ends.

Sign in as `demo@pocketvenues.com` (owns 2 artist and 2 venue profiles, has alerts and hellos) or
`admin@pocketvenues.com` (sees `/admin`, `/admin/members`, `/admin/reports`, `/admin/invites`, `/admin/photos`, `/admin/email`, `/admin/settings`, `/admin/log`). Strangers need an invite: the admin makes one on `/invites`,
or open `/join?code=demo-invite-open-door-0001` from the seed. With `DEMO_MODE=true` the sign-in link is shown on screen and no email is sent.

## Layout

```
wrangler.jsonc          Worker, ASSETS (run_worker_first), D1 DB, send_email EMAIL, cron 13:00 UTC, vars
migrations/             0001_init.sql, 0002_hardening.sql (round 1 review fixes), 0003_invites.sql (invites, R2 storage column), 0004_settings.sql (admin settings and their change log), 0005_last_seen.sql (users.last_seen_at for the admin members list), 0006_suspend.sql (member suspension columns and the admin_log table), 0007_reports_queue.sql (what was done on a resolved report, by whom and the note; indexes for the reports and email log pages), 0008_hello_seen.sql (hellos.seen_at and sender_seen_at for the inbox dots and the Hellos badge), 0009_notifications.sql (users.email_hellos, email_accepts, email_digest, all on, and alerts_card_dismissed_at; an email_log index for the daily notice cap), 0010_saves.sql (the private `saves` table behind the hearts), 0011_onboarding.sql (`users.onboarded_at`, set for members who already confirmed 18+), 0012_medium.sql (`artists.medium`, default music)
src/index.js            router, fetch + scheduled handlers
src/lib/                html (the one escaping helper), auth, gate (preview wall), body (streamed size limit), images (metadata stripping), usmap (the browse map) and us-outline (its generated US outline data),
                        cleanup, geo, validate, embeds, art, alerts, queries, email, notices (hello and accept emails, daily cap), dates, invites, turnstile, photos (R2), suspend, adminlog (email.js also takes `force` for the test send)
src/routes/             one module per area (browse.js: the browse pages, quick chips, search summary and `GET /api/count`, the number on the phone filter sheet); src/views/ layout, components, profile pages, editors
public/                 css, js (progressive enhancement; browse.js is the phone filter sheet and its live count, map.js the Map pill and the tap card on the map), self-hosted fonts (OFL.txt included)
scripts/                dev-reset/start/stop, places-sql.py, demo-seed.mjs, us-outline.py (builds src/lib/us-outline.js from the Census state outlines)
seed/                   generated SQL (places.sql, demo.sql)
tests/                  node:test suites (index.js makes `node --test tests/` work on Node 24+; empty-states.test.mjs covers the empty states, the hello composer safety line and target card, and the report glosses; nav.test.mjs covers the signed-in tab bar and Me menu; trust-line.test.mjs covers the trust line, the Say hello bar and the dashboard checklist links; saved.test.mjs covers hearts, `POST /save` and `/saved`; medium.test.mjs covers the artist medium: saving, validation, the profile and card, the `/artists` filter and `/api/count`; map.test.mjs covers the browse map: projection, town counts, links, filters, hidden cases and the pill; design-review.test.mjs holds the final design review's fixes, today the admin invites row of a suspended member), browser/smoke.py (every page in the plan's page list, the 401 private preview page included, plus the tab bar, Me menus and the browse filter sheet at 390 px), fixtures/ (real images made by Chromium)
```

## Deploy

1. `wrangler.jsonc` holds the preview database id `4d5f59d6-665a-47da-a0d2-7b6b5a3c5669`. The private preview is deployed and serving at https://pocket-venues.mike-837.workers.dev (behind a preview key, noindex). **Deployed: commit `4b28a92` on 2026-11-27** (Worker version `d095f629`), with migrations `0001` to `0012` applied; a later deploy updates this line. The bucket `pocket-venues-photos` exists and the deployed Worker carries the `PHOTOS` binding; when the binding is missing the app keeps new photos in D1 (`src/lib/photos.js`). A launch uses a fresh D1 (step 6): `wrangler d1 create pocket-venues` and put its id in `wrangler.jsonc`.
2. `wrangler d1 migrations apply pocket-venues --remote`; load `seed/places.sql` (required) and `seed/demo.sql` (preview only).
3. **Lock the preview before anything else:** `wrangler secret put PREVIEW_KEY` (a long random string). From then on every request
   except `/robots.txt` needs the `pv_preview` cookie. Share the link `https://pocket-venues.mike-837.workers.dev/preview?key=<PREVIEW_KEY>`;
   it sets a 30 day cookie and redirects to the home page. Everything else answers 401 "This is a private preview." Every response is
   `noindex, nofollow` and robots.txt disallows all. Rotate the key by putting a new secret (old cookies stop working at once).
4. Keep `DEMO_MODE=true` and `DEMO_SHOW_ADMIN_LINK=false` on any shared preview. `DEMO_MODE=false` sends real email. `SITE_URL` already
   points at the preview; change it with any custom domain, because origin checks and digest links use it.
5. `wrangler deploy`, run by hand: no script in this repo deploys or touches DNS. The gate (`scripts/qa.sh` and the `dev-*` scripts) is local only.
   Two scripts write to the preview D1 with `--remote`: `scripts/remote-reset-demo.sh` wipes it back to the demo seed, and `scripts/remote-smoke.sh`
   adds invite rows, runs the browser smoke against the preview, and resets it before and after. Preview only. The preview runs the real Turnstile
   widget, which a headless browser cannot pass, so `remote-smoke.sh` also adds a sign-in link for each invite (bound to that invite, as `/join` makes
   one) and a session for the demo member, and the smoke opens those instead of submitting the sign-in form. A remote run therefore skips the
   "sign-in link sent" page and the empty states made on purpose (they need the admin and the local database); `scripts/qa.sh` covers both locally.
   Console errors logged from inside Cloudflare's Turnstile frame are not counted as the page's errors.
6. **Launch on a fresh database, never the preview one.** The preview D1 holds the demo seed, including the public demo invite code
   (`demo-invite-open-door-0001`) and its demo accounts. Create a new D1, apply the migrations there, and point `wrangler.jsonc` at it. Never run
   `demo-seed` or `scripts/remote-reset-demo.sh` against it. (As a backstop, invites from demo accounts are refused unless `DEMO_MODE` is `"true"`.)
7. **Every migration, in order** (step 2's `wrangler d1 migrations apply pocket-venues --remote` runs the ones a database has not had yet): `0001_init.sql`, `0002_hardening.sql`, `0003_invites.sql`, `0004_settings.sql`, `0005_last_seen.sql`, `0006_suspend.sql`, `0007_reports_queue.sql`, `0008_hello_seen.sql`, `0009_notifications.sql`, `0010_saves.sql`, `0011_onboarding.sql` and `0012_medium.sql`. All are additive. All twelve are applied to the preview database (`0005` to `0012` on 2026-11-27, plan card 3.4). Then the round 2 switches (details below): create the R2 bucket, and create a Turnstile widget and set its secret.

### Round 2 config

| Var / secret | What it does |
|---|---|
| `INVITE_ONLY` | The default signup mode, used only while no stored setting exists: invite-only unless the value is exactly `"false"`; a missing or odd value also means invite-only. `"true"` in `wrangler.jsonc`. An admin changes the live mode on `/admin/settings` (stored in D1, no deploy); a stored value wins over this variable. |
| `INVITES_PER_MEMBER` | `"5"`: invites a member may have waiting or used at once. Admins have no limit. The default only: an admin can change the live number (0 to 20; 0 means members cannot invite) on `/admin/settings`, and a missing or bad stored value falls back to this. |
| `DEFAULT_PLACE` / `USE_CF_GEO` | Where "near me" starts, and whether it guesses the visitor's place from `request.cf`. Defaults only: `/admin/settings` can store a default place and an on or off for visitor location; a missing or bad stored value falls back to these. |
| `TURNSTILE_SITE_KEY` | Public site key. Set to the "Pocket Venues" widget (`0x4AAAAAAFvxe8N0XYJtgeCb`, hosts: the workers.dev preview, pocketvenues.com, www) since 2026-11-01; its secret is set. Empty = Turnstile off. |
| `TURNSTILE_SECRET` | Secret for siteverify. Never in a file: `wrangler secret put TURNSTILE_SECRET`. |
| `FROM_EMAIL` | `no-reply@pocketvenues.com` (Email Sending is enabled on that zone). There is no inbox on pocketvenues.com yet (Mike, 2026-11-01); switch to `hello@pocketvenues.com` once one exists. `DEMO_MODE=true` still means nothing is sent. |

**Turnstile.** Locally the dev scripts and `.dev.vars.example` use Cloudflare's documented always-pass test keys
(site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`). They are public values, not credentials. To turn it on for the preview:
create a Turnstile widget for the workers.dev hostname (and later pocketvenues.com) in the Cloudflare dashboard, put the site key in
`TURNSTILE_SITE_KEY` in `wrangler.jsonc`, then `wrangler secret put TURNSTILE_SECRET`. With a real key the server also checks that the widget's
`action` and `hostname` match. The test key skips those checks only when `SITE_URL` is `localhost`, a `*.localhost` name or `127.0.0.1`. Turnstile needs JavaScript, so signing in without JavaScript says so and fails politely while it is on.

**R2 photos.** The binding `PHOTOS` points at bucket `pocket-venues-photos`. Local dev simulates it, no account needed. Before the first deploy:
`wrangler r2 bucket create pocket-venues-photos`. Without the binding the app still works and keeps new photos in D1. After deploying with the
bucket, sign in as an admin, open `/admin/photos` and press "Move the next 20 to R2" until none are left (it is safe to repeat).

**Settings.** `/admin/settings` is the admin page for values that should change without a deploy. Signup comes first: a pill shows invite-only or open, and opening goes through a confirm page (a POST to open without the confirm field only shows that page). Then invites per member (0 to 20), the default place (autocomplete, must be a known place) and whether searches start near the visitor. Each setting shows its change history. Settings live in
the D1 table `settings` (key, value, who, when) with every change also appended to `settings_log`; each request reads them once into `ctx.settings`.
No row means the setting's default applies (the matching Worker variable: `INVITE_ONLY`, `INVITES_PER_MEMBER`, `DEFAULT_PLACE`, `USE_CF_GEO`), and so does a bad stored value or a failed read; a stored signup value that is not exactly `"false"` is invite-only.
A new setting is one more entry in `SETTING_DEFS` in `src/lib/settings.js`; the page renders from that list. Non-admins get 403.

**Dashboard.** `/dashboard` opens with "Waiting for you" (the newest three hellos you received, each with Accept and Not this time on the row, then See all hellos), a tile row (new touring alerts for venue owners, invites left while invite-only is on), a welcome card of next steps that disappears as they are done, then the profile chips and panel. Not this time from the dashboard posts `back=dashboard` (a fixed allowlist, never a URL) to return here. Tests: `tests/dashboard.test.mjs`.

**Hellos inbox.** `/dashboard/hellos` has Waiting, Accepted, Sent and Closed tabs with counts (`?tab=accepted` and so on; Waiting is the default). Rows show the other profile, a one line note, its age, a status line and a dot until opened, and have no buttons. A row opens `/dashboard/hellos/:id`, which only the sender and recipient can see (everyone else, signed out included, and a missing id get a 404; signed out, it offers a Sign in link back to the hello): the full note, the date window, the other profile's card, Accept and Not this time (Withdraw for the sender of a waiting hello), a More menu with Report then Block (red, last), and, once accepted, the contact reveal and the safety link. Opening the page sets `hellos.seen_at` for the recipient (and `sender_seen_at` for the sender of an answered hello), only when empty. The Hellos badge in the tab bar and desktop menu counts hellos you received that are pending and not yet opened. Migration `0008_hello_seen.sql` is additive (two columns and an index; hellos answered before it are marked seen); apply it with the others, `scripts/dev-reset.sh` already does. Tests: `tests/hello-inbox.test.mjs`; the smoke checks the tabs and both hello pages with axe at 1440 and 390, and the open More menu from the keyboard.

**Hello composer and report form.** `/hello/new?to=<a|v>:<slug>` shows the profile you are writing to as a small card at the top (public fields only; a draft, hidden or suspended profile is a 404), and above the Send button the line "Keep contact on Pocket Venues until you are comfortable. Read the safety guide.", with the guide linked. `/report` keeps its one screen and five reasons and shows each reason's one-line explanation under it, the same text admins see on `/admin/reports` (`REPORT_GLOSS` in `src/lib/options.js`; `choiceGroup` takes an optional `hints` map).

**Browse map.** `/venues`, `/artists` and `/passing-through` draw their results as town circles on an inline SVG of the US (plan 6.11a): the list's own results across every page, one circle per town at its `places` point, sized by count, each a link to a search near that town. Desktop shows the list left and the map right from 900 px; phones show the list with a floating Map pill that switches (`view=map` in the query string, so it works without JavaScript). The outline is data in the repo, `src/lib/us-outline.js`, built once by `python3 -I scripts/us-outline.py` from the Census file `cb_2024_us_state_20m.zip` (public domain; downloaded into `data/raw/` if it is missing). Run the script again only to change the outline; it uses the standard library only. No map library, no tiles. Details in SPEC.md under Browse / search, "Map". Tests: `tests/map.test.mjs` and the map checks in `tests/browser/smoke.py`.

**Empty states.** Every list that can be empty says what happened, why and what to do next, with one button, on a sand band (`emptyState()` in `src/views/components.js`): browse results (a wider radius, then clearing filters, then adding your own profile), each hellos tab, the touring alerts feed, saved, the dashboard's tours, your invites, blocked people, the admin lists, a member's short lists on the admin member page and an artist profile's dates (a small band). The full list is in SPEC.md under "Empty states". Tests: `tests/empty-states.test.mjs` (also checks every `emptyState` call in `src/` has an action) and the empty-state checks in `tests/browser/smoke.py`.

**Design review.** The final design review (plan card 3.3, 2026-11-27) checked every smoke screen at 1440 and 390 against design-patterns sections 2 to 4 and fixed what was out of line: CSS that leaked between components (the phone tab bar into the page tabs, the admin member list into the profile facts, the dashboard steps into the home page), padding on link-less rows, clay as the one action color, 14px as the smallest label, named tokens for every hover shade, and a handful of phone layouts. No migration and no new feature. The list is in `docs/full-app-plan.md` section 2 and the rules it set are in SPEC.md section 3. Tests: `tests/design-review.test.mjs` and the smoke.

**Suspend and restore.** On a member's page, Suspend leads to a confirm page that needs a reason. A suspended member is signed out, cannot sign in (they are answered like an address with no account), and their profiles and tours are hidden everywhere until an admin presses Restore on the same page. Nothing is deleted. Restore leaves inviting paused. Every admin action, suspensions included, is listed on `/admin/log`.

**Reports queue.** `/admin/reports` has Open and Resolved tabs. Each report shows the reason with a one-line explanation, who reported it, when, and a snapshot of what was reported. One "Take action" menu offers Dismiss, Hide profile, Hide sender (for a reported hello) and Suspend member, the riskiest last. Every action needs a short note, which goes in the action log; a resolved report shows what was done and by whom. Migration `0007_reports_queue.sql` adds the columns and fills them for reports already resolved when the action log holds their action and admin (additive only; apply it with the others, `scripts/dev-reset.sh` already does).

**Email log.** `/admin/email` lists the last 100 emails (when, kind, recipient with the middle hidden, whether it went; never a full address or a body), and `/admin` shows how many emails were logged in the last 24 hours (sent, demo, failed or not sent). "Send a test email to me" sends one fixed message to the signed-in admin's own address only, for real even in demo mode, so you can prove sending works after setting `DEMO_MODE=false` and the email binding. It logs with kind `test`.

**Invites.** Admins make founders' invites on `/invites` with no limit. `/admin/invites` shows who invited whom and can pause a member's inviting
or withdraw any invite. A new invite's link is shown once with its expiry ("This link works once and expires on <date>"). The seed's waiting invite (`/join?code=demo-invite-open-door-0001`) is a public demo code: it exists only where
`seed/demo.sql` was loaded, so do not load the demo seed on a database that should stay closed.

## Security notes (all covered by tests)

Preview gate: with `PREVIEW_KEY` set, every request (pages, assets, APIs) except `/robots.txt` needs an HMAC cookie; wrong key or no cookie is a
401 page. Magic links: 15 minutes, single use, stored hashed; GET only shows a confirm page naming the account being signed in, POST signs in.
Demo mode answers every email the same way (an admin gets a decoy link unless `DEMO_SHOW_ADMIN_LINK=true`). Session cookie `pv_session`:
32 random bytes, stored hashed, HttpOnly, Secure, SameSite=Lax, 30 days. Every mutating route is POST, needs a session, checks
ownership in SQL (`WHERE id = ? AND user_id = ?`), checks `Origin` against exactly SITE_URL's origin, and checks a per-session CSRF token.
Request bodies are size-limited while they stream (no Content-Length is refused). All text goes through `html` tagged templates. Embed URLs are
rebuilt from an allowlist. Strict CSP (no inline script or style). Public queries list their columns, so `private_address`, `contact_value`
and owner email cannot ride along. Sign-in is limited to 5 per email and 5 per IP per 15 minutes, plus honeypot, a 2 second minimum fill time and Turnstile (fails closed). Invite codes are 128-bit, stored only as a hash,
single use and spent atomically; a stranger without one gets no token and the same answer as a member.
Uploads: WebP/JPEG/PNG only, 400 KB, parsed and rewritten without metadata on the server, stored in R2 (or D1 without the binding) under a random 128-bit key and served only
for a visible profile or to its owner. Caps: 5 artist and 5 venue profiles per person, 20 photo uploads and 10 hellos per day, 10 reports per day.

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
- **Block is silent.** A blocked person gets a neutral "not taking hellos right now". For hellos a block is one way (the blocker may still
  write to the blocked person). For alerts it is symmetric: if either person blocked the other, neither one's artists alert the other's
  venues, in the feed, the rows and the digest. Block is also on accepted connections, for either person, and hides both contact reveals.
- **Hellos:** one open hello per profile pair (also enforced by a unique index); a Not this time blocks the same pair for 30 days; 10 per user
  per rolling 24 hours, enforced atomically. Hellos are never deleted: withdraw sets `withdrawn`, which still counts toward the cap; deleting a
  profile closes its open hellos and keeps the rows. Sending needs a visible (live, not moderator-hidden) from-profile. Any visible profile can
  say hello to any other visible profile owned by someone else. A hello emails its recipient and an accept emails the sender (see "Email notices" below), each with its own switch on `/account/notifications`.
- **Admin sign-in.** The admin link only shows in demo mode when `DEMO_SHOW_ADMIN_LINK=true`, which `.dev.vars` sets locally.
- **Bandcamp** needs a numeric id for a real embed, which is not in a page URL. Page URLs render as a plain "Listen on Bandcamp" link;
  pasted `bandcamp.com/EmbeddedPlayer/album=...` URLs become click-to-load players. Seeded Spotify, YouTube and SoundCloud links are
  format-valid placeholders, not real recordings, so pressing play on them shows the provider's error.
- **Photos** go to R2 when the `PHOTOS` binding exists, else to D1 (`images.data`, base64). `images.storage` says which; R2 rows keep an empty `data`
  because that column is NOT NULL and SQLite cannot relax it without rebuilding the table. The browser shrinks photos to WebP when JS
  is on; the server then strips metadata and re-parses whatever arrives, so a no-JS upload with EXIF GPS is cleaned too.
- **Invites.** A member whose inviting is paused has `can_invite = 0`. Suspending a member also sets it to 0, and restoring leaves it there until an admin allows inviting again. A bad code on `POST /signin` is treated as no code. The invite
  link is shown once and only its hash is stored, so a lost link means making a new invite. Invite creation by admins skips the daily limit as well as the allowance.
- **Tour dates** use US Eastern "today", so a stop ending today stays visible all day. Tours need 2 to 30 stops. Each stop must be a real date from
  today to 18 months ahead, end on or after start, and last at most 14 days (a longer stay is two stops). A stop that has passed is read-only.
- **Profile editors** are tabbed (plan 6.9): artist Basics, Music, Shows, Contact; venue Basics, The space, Shows, Contact, Touring alerts. Each tab is a page (`/dashboard/artists/:id/edit?tab=music`, venues `?tab=space|shows|contact|alerts`) and saves alone with `POST /dashboard/{artists|venues}/:id/edit/:tab`, which updates only that tab's columns. A new profile saves Basics first and then opens the other tabs. The card preview is beside the form on desktop and behind a Preview button on phones; `public/js/editor.js` and `preview.js` are our own. Details in SPEC "Profile editors". Tests: `tests/editor-tabs.test.mjs`; the smoke covers every tab at 1440 and 390.
- **Tour editor** is three steps, Route (towns as chips), Dates (a range picker, one pill per stop, a button that says "Set Nov 14 to 16") and What you need. Each step is one form that carries the other steps' fields as hidden inputs; moving between steps validates only the step being left and writes nothing, and only Save or Post my tour (`go=save`, or a post with no `go`) runs the full validation and writes. `?step=dates` and `?step=needs` open a step of an existing tour. It works without JavaScript (town inputs and date inputs). Tests: `tests/tour-editor.test.mjs`; the smoke covers each step at 1440 and 390. No packages: `public/js/tour-form.js` and `public/js/range-picker.js` are our own.
- **Alerts** are reconciled when a tour, a venue (any saved setting, pause, visibility) or an artist's visibility changes (not on a schedule): rows are
  updated in place, stale unanswered ones are deleted, new matches are added. The feed shows one card per tour, 20 at a time (up to 500 stops read).
  The cron cleans expired tokens, sessions and rate rows, then sends the digest; in demo mode it logs to `email_log` instead of sending.
  A dismissed or answered alert that later stops matching is kept as a record but never shown.
- **Draw, ask and needs** fields on tours follow product-research section 3. Reply-by dates were left out of the prototype.
- **Copy** avoids dashes and exclamation marks everywhere, including seeded bios. Date ranges use a plain hyphen ("Nov 14-16").
- **Safety and FAQ copy** is written from `research/product-research.md` sections 3 to 5, as general information, not legal advice.
- **Migrations.** `0001_init.sql` was edited in place to make profile, hello, tour, stop and image ids `AUTOINCREMENT` (a deleted profile's id must never be
  handed to a new one now that hellos and reports outlive profiles). The preview D1 holds demo seed data; a launch starts from a fresh D1 and migrations applied there, and local dev is reset with `scripts/dev-reset.sh`.
- Not built (per SPEC and plan section 4): reviews, chat, phone verification, deleting an account. The map is built in house (see "Browse map"), with no map library or tiles.

## Demo data

Everything is fictional and marked with a "Demo profile" badge: 30 artists, 20 venues, 4 tours (3 by other artists that raise alerts
for the demo venues, 1 by the demo user's own artist), 62 seeded alerts, 5 hellos (two pending for the demo user, one accepted so
the contact reveal shows, one sent pending, one sent and declined). Private addresses are obvious placeholders. Regenerate with `node scripts/demo-seed.mjs`.

## Citadel project and task map

Project: https://citadel.becomeindelible.com/projects/d221967e-ad2e-4e0c-a72b-4679c6d16bf6 (plan on card
https://citadel.becomeindelible.com/tasks/26f87dfc-ac93-4c5d-8965-cf12b94e48d6). Set up by Dox on 2026-11-25.

| Task | Reads | Writes |
|---|---|---|
| Put the repo on GitHub (private) | whole history | git remote `origin`, this README |
| Gather what exists into one inventory | SPEC.md, README, research/, qa/, Drive "Pocket Venues", preview, pocketvenues.com | `docs/inventory.md` |
| Collect sample screens for the full app | research/shots, research/design-patterns.md | `research/shots-full-app/`, `research/full-app-screens.md` |
| Admin settings page (signup with confirm to open, invites per member, default place, visitor location, change history) | src/routes (admin), migrations/ | `/admin/settings`, migration `0004_settings.sql`, `tests/settings.test.mjs` (built) |
| USPTO search for the name | research/product-research.md s6 | a page emailed to Mike |
| Move photos to R2 (after Mike turns R2 on) | README "R2 photos" | R2 bucket, deploy config |
| Write the full-app plan and file build cards | `docs/inventory.md`, `research/full-app-screens.md` | `docs/full-app-plan.md`, build cards |
| Phase 1 build cards (ten) and the phase 2 and 3 planning cards | `docs/full-app-plan.md` (card list in section 11) | the app, as each card says |
| Email Mike the plan as a page | `docs/full-app-plan.md` | a page emailed to Mike |
| Full app delivered on the private preview | `docs/full-app-plan.md` | the app |

**Onboarding.** A new member's first sign-in lands on `/welcome`: name, "What brings you here?" (I play, I host, Both) and 18+. Then one question per screen with progress dots, Back and Continue: artists give name and town, genres, a track or Skip, a photo or Skip; venues give name and town, type and capacity, sound and offers, a photo or Skip. A preview of the search card follows, then a safety step (four lines from `/safety` and a checkbox) whose button publishes the profile, then "You're in" with three next things. Until that publish the profile is a draft (`status = 'draft'`), seen only by its owner. Both goes through the artist steps, then the venue steps. Signing in returns to `/welcome` until a profile is published (`users.onboarded_at`). Tests: `tests/onboarding.test.mjs`; the smoke walks every step of both paths at 1440 and 390.

**Medium.** An artist picks what they do on the Music tab of the editor: Music (the default), Comedy, Theatre, Spoken word or Other. The profile shows it first in the facts under the name, and the artist card shows a small chip only when it is not Music. `/artists` has a Medium filter (the `medium` parameter, in the phone sheet, the desktop side form, a filled chip, and the same count on the sheet button through `GET /api/count`). Passing through and venue alerts are not filtered by it. Migration `0012_medium.sql` adds the column.

**Saved.** Members save artists and spaces with a heart (cards, profile pages, the phone Say hello bar) and see them on the private `/saved` page (Artists and Spaces tabs, newest first; Saved is the first link in the Me menu). Hearts post `save=artist:12` or `remove=venue:3` to `POST /save` (origin, session and CSRF checked, 64 KB body, `return` only a local path), work without JavaScript and toggle in place with it. Only visible profiles can be saved or listed (same rules as browse); nobody is ever told, and no count is shown. Migration `0010_saves.sql` is additive; `scripts/dev-reset.sh` applies it. Tests: `tests/saved.test.mjs`; the smoke checks `/saved` and the bar heart with axe at 1440 and 390.

**Account hub.** `/account` (in the Me menu on the desktop header and the phone tab) is a flat list of rows that each open one screen: Name (`/account/name`, edits `users.display_name` with the same 2 to 60 character check as `/welcome`), Email (greyed, "Write to us to change it"), Notifications, Blocked people (`/account/blocked`, each with an Unblock POST that deletes only rows where the blocker is the signed-in member) and Sign out. No migration. Deleting the account and signing out of other devices are not built (plan 6.7). Tests: `tests/account.test.mjs`; the smoke checks the three new pages with axe at 1440 and 390.

**Email notices and notification settings.** A hello emails its recipient and an accept emails the hello's sender (`src/lib/notices.js`): the two profile names and a link to the hello page, never the note, an address or contact details. Hello and accept emails together stop at 5 per member per day; the extra is logged as `capped`. `DEMO_MODE=true` logs them to `email_log` instead of sending, like every other email. `/account/notifications` (in the Me menu) has a switch for each email (hello, accepted, touring digest) and each venue's touring alert controls; the digest skips members who turned it off. The alerts page shows a dismissible "Get told when artists pass near you" card while a venue has alerts off. Migration `0009_notifications.sql` is additive (four columns on `users`, all on except the card's date, and one index); `scripts/dev-reset.sh` applies it. Tests: `tests/notifications.test.mjs`; the smoke checks the new page with axe at 1440 and 390.

## License

MIT, see `LICENSE`. Two bundled files keep their own licenses: the self-hosted fonts (`public/fonts/OFL.txt`, SIL Open
Font License) and the vendored axe-core used by the browser smoke test (`tests/browser/vendor/axe-LICENSE.txt`).
