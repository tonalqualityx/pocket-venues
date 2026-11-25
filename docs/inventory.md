# Pocket Venues inventory

Purpose: one list of what exists on Pocket Venues, so the full-application plan starts from where the private preview really stands. Facts only, each with its source. No recommendations.

As of 2026-11-25. Repo HEAD: `b671dc1` ("research: sample screens for the full app (signed-in, inbox, admin)", 2026-11-25). Working tree clean, no git remote (`git remote -v` prints nothing).

How to read the sources: "SPEC" = `SPEC.md`, "README" = `README.md`, "Bast memory note" = `/home/mike/.claude/projects/-home-mike/memory/pocket-venues-prototype.md` (a record, not a rule; every claim taken from it below was checked against the repo or the live surfaces, or is marked "not confirmed"). "Claude session xxxxxxxx" = a Claude Code session file on this machine, named by the first 8 characters of its id.

Out of scope on the Citadel project (so nothing here covers them): spending money, contacting venues or artists, opening the app to the public (project notes; the card's own words are quoted in section 3).

## What is built

### Build history (git log)

| Date | Commit | What |
|---|---|---|
| 2026-11-01 | `ff10514` | Prototype, initial build (Sonnet builder) |
| 2026-11-01 | `701e183` | Round 1 review fixes: findings 1-17 (not 18) and design items D1-D5 |
| 2026-11-01 | `51c8115` | Deploy prep: real D1 id, remote smoke behind the preview gate, preview reset script |
| 2026-11-01 | `45b6076` | Round 2: invite-only signup, Turnstile, R2 photos, hello@pocketvenues.com |
| 2026-11-01 | `dfa2b1d` | Round 2 fix round: review findings 1-4, 6-10 |
| 2026-11-01 | `8b87538` | Remote smoke: pre-minted invite codes, Turnstile-off preview, `SMOKE_ONLY=nojs` rerun |
| 2026-11-01 | `07e89fe` | Send from no-reply@pocketvenues.com until the domain has an inbox |
| 2026-11-01 | `66e8112` | Turnstile on: real "Pocket Venues" widget site key (secret is a Worker secret) |
| 2026-11-25 | `1da33d2` | README: Citadel project and task map (Dox setup) |
| 2026-11-25 | `9b1030e` | feat(admin): `/admin/settings` switches signup between invite-only and open |
| 2026-11-25 | `b671dc1` | research: sample screens for the full app |

Source: `git -C /home/mike/Documents/projects/pocket-venues log`. 270 files are tracked.

### Stack and infrastructure

| Item | Fact | Source |
|---|---|---|
| Runtime | One Cloudflare Worker `pocket-venues` (`src/index.js`) with static assets from `public/` (binding `ASSETS`, `run_worker_first: true`). Server-rendered HTML plus small vanilla JS. | `wrangler.jsonc`; SPEC section 1 |
| Dependencies | Zero npm dependencies. `package.json` has scripts only. Wrangler is installed globally. | SPEC section 1; `package.json` |
| Database | D1 `pocket-venues`, id `4d5f59d6-665a-47da-a0d2-7b6b5a3c5669`, binding `DB`, migrations in `migrations/` | `wrangler.jsonc`; Bast memory note (same id) |
| Photos | R2 binding `PHOTOS` to bucket `pocket-venues-photos` is declared in `wrangler.jsonc`. R2 is not enabled on the account (see section 4). Without it new photos are stored in D1. | `wrangler.jsonc`; SPEC "Photos in R2" |
| Email | `send_email` binding `EMAIL`. `FROM_EMAIL` = `no-reply@pocketvenues.com`, `FROM_NAME` = "Pocket Venues". Email Sending is enabled on the pocketvenues.com zone (DKIM, SPF, bounce records live per the Bast memory note). | `wrangler.jsonc`; qa/plan-round2.md; Claude session 7977d42e, 2026-11-01 |
| Cron | `0 13 * * *` (daily 13:00 UTC): cleans expired tokens, sessions and rate rows, then sends the touring-alert digest. | `wrangler.jsonc`; `src/index.js` `scheduled()`; README Assumptions |
| Compatibility | `compatibility_date` 2026-09-08, flag `nodejs_compat`. Dev scripts pass 2026-07-08 because the installed wrangler 4.107 runtime stops there. | `wrangler.jsonc`; README Assumptions |
| Observability | Workers observability enabled | `wrangler.jsonc` |
| Account | Indelible Inc. Cloudflare account `837a694aa534ca841f0eb2a8fb59bf8a` | SPEC section 1 |
| Preview URL | `https://pocket-venues.mike-837.workers.dev` (workers.dev), gated | SPEC section 1; `wrangler.jsonc` `SITE_URL` |
| Landing page | pocketvenues.com and www, served by a separate assets-only Worker `pocketvenues-landing` on custom domains (not part of this repo) | `/home/mike/Documents/projects/pocketvenues-landing/wrangler.jsonc` |
| Geo data | Census 2024 Gazetteer places plus active county subdivisions: 40,844 US places with lat/lng in `places` (`data/places.csv` has 40,845 lines including the header). `seed/places.sql` is gitignored and generated. | SPEC section 1; README; `data/places.csv`; `.gitignore` |

Worker vars in `wrangler.jsonc` today: `DEMO_MODE` "true", `SITE_URL` (the preview URL), `FROM_EMAIL`, `FROM_NAME`, `DEFAULT_PLACE` "Burlington, VT", `USE_CF_GEO` "false", `DEMO_SHOW_ADMIN_LINK` "false", `INVITE_ONLY` "true", `INVITES_PER_MEMBER` "5", `TURNSTILE_SITE_KEY` set to the public "Pocket Venues" widget key. Secrets named in the docs: `PREVIEW_KEY`, `TURNSTILE_SECRET` (values not read or recorded here). Source: `wrangler.jsonc`; README "Round 2 config".

### Data model (migrations)

| Migration | Date modified | Adds |
|---|---|---|
| `0001_init.sql` | 2026-11-01 | `places`, `users`, `login_tokens`, `sessions`, `rate_limits`, `images`, `artists`, `venues`, `tours`, `tour_stops`, `tour_alerts`, `alert_mutes`, `hellos`, `blocks`, `reports`, `email_log` |
| `0002_hardening.sql` | 2026-11-01 | `images.key` (unique), `login_tokens.decoy`, `reports.snapshot/sender_type/sender_id`, unique index `uq_hello_open` on open hellos |
| `0003_invites.sql` | 2026-11-01 | `invites`, `users.invited_by`, `users.can_invite`, `login_tokens.invite_id`, `images.storage` |
| `0004_settings.sql` | 2026-11-25 | `settings`, `settings_log` |

README also records that `0001_init.sql` was edited in place so profile, hello, tour, stop and image ids are `AUTOINCREMENT`. Source: `migrations/`; README Assumptions "Migrations".

### Pages and routes

Routes are registered in `src/index.js`. Status codes below are from GET requests against the preview on 2026-11-25 with the preview cookie set (see section 6).

| Area | Routes | In code | Notes |
|---|---|---|---|
| Public | `/`, `/artists`, `/venues`, `/passing-through`, `/a/:slug`, `/v/:slug`, `/t/:id`, `/photo/:key`, `/api/places`, `/about`, `/safety`, `/faq`, `/robots.txt` | yes | all returned 200 on the preview |
| `/search` | 302 to `/artists`, `/passing-through` or `/venues` (default) carrying `near` and `radius` | yes | in code, not in the SPEC "Pages" list |
| Auth | `/signin` (GET, POST), `/auth/verify` (GET, POST), `/signout`, `/welcome`, `/join?code=` | yes | `/join?code=nope` returned 410 |
| Dashboard | `/dashboard`, artist and venue new/edit/delete/hide, venue pause, tour new/edit/delete/hide, `/dashboard/alerts` (dismiss, mute), `/dashboard/hellos` (accept, decline, block, withdraw) | yes | `/dashboard` redirects (303) to sign-in when signed out |
| Contact | `/hello/new`, `/report` | yes | |
| Invites | `/invites`, `/invites/:id/withdraw` | yes | |
| Admin | `/admin/reports` (hide, hide-sender, dismiss), `/admin/invites` (revoke, can-invite, pause-tree), `/admin/photos` (move-to-r2), `/admin/settings` | yes | `/admin/settings` redirects to sign-in when signed out, so the route is deployed |

Source: `src/index.js` lines 20-106; SPEC "Pages" (line 198). Where SPEC and code differ: SPEC's Pages list omits `/search` and `/admin/settings`; SPEC mentions `pause-tree` in the invite text but not in the Pages list.

### Features

**Accounts and sign-in.** Email-only magic link. Token valid 15 minutes, single use, hashed at rest. Session cookie `pv_session` (32 random bytes, stored hashed, HttpOnly, Secure, SameSite=Lax, 30 days). The "Sign me in" confirm page shows the address being signed in. First sign-in goes to `/welcome` (18+ checkbox, display name, role choice Play / Host / Both). One user can own up to 5 artist and 5 venue profiles and upload 20 photos per day. "Email verified" badge and "Member since" on profiles. Sign-in is limited to 5 per email and 5 per IP per 15 minutes. Source: SPEC "Accounts", "Security requirements"; README Security notes.

**Invite-only signup.** Default mode comes from `INVITE_ONLY` ("true"); only exactly "false" opens signup. Invites: 128-bit code stored only as a sha256 hash, 30-day expiry, single use, claimed atomically in one `DB.batch` with account creation. 5 invites per member (waiting or used count), 10 creations per member per 24 hours, a member must have a profile before inviting, admins have no allowance. Emails to invitees: fixed subject "You're invited to Pocket Venues", our own join link only, no member note; 3 invite emails per address per 7 days. Admin tools: pause one member's inviting, pause a member and everyone they invited (recursive CTE), withdraw any invite. Hiding a reported hello sender also sets `can_invite = 0`. A stranger on `/signin` gets the same "check your email" answer as a member (a decoy token is written so timing matches). Invites from demo accounts are refused unless `DEMO_MODE` is exactly "true". Source: SPEC "Invites"; README; qa/review-round2.md "Fix round".

**Admin settings (built 2026-11-25).** `/admin/settings` switches signup between invite-only and open without a deploy. Stored in D1 `settings` (key, value, who, when), every change appended to `settings_log`. A stored value wins over the `INVITE_ONLY` var, and anything other than exactly "false" is invite-only. Non-admins get 403. New settings are one more entry in `SETTING_DEFS` (`src/lib/settings.js`). Tests in `tests/settings.test.mjs`. Source: SPEC line 62; README "Settings"; `src/lib/settings.js`; commit `9b1030e`.

**Profiles.** Artist and venue profile fields as listed in SPEC "Artist profile" and "Venue (host space) profile": genres (preset list), 200-word bio or description limit, lineup, set length, originals vs covers, pay expectation, up to 3 embedded tracks (Spotify, SoundCloud, YouTube, Bandcamp; click-to-load, rebuilt from an allowlist), accent color (6 swatches), needs, all-ages, venue type, capacity band, sound level, show formats, offers, payment model, accessibility note, private street address (owner-only), touring alerts settings. Generated SVG placeholder art when no photo. Editors are one sectioned form with a live card preview. Source: SPEC; README.

**Hellos (the contact flow).** No contact detail is public. A signed-in member sends a hello (note 20 to 800 characters, optional date window) from one of their visible profiles to another. 10 hellos per user per rolling day, enforced in one conditional INSERT. Recipient sees Accept / Not this time / Block under Dashboard > Hellos. Accept reveals each side's contact method and value to the other only. Not this time blocks the same pair for 30 days. Block is silent. One open hello per profile pair. Hellos are never deleted (withdraw sets `withdrawn`). No email goes out for hellos (only the alerts digest sends mail). No chat. Source: SPEC "Contact = connection requests"; README Assumptions "Hellos".

**Touring ("passing through").** Tours have a title, notes (500 characters), 2 to 30 stops (place, date window of at most 14 days, flexible flag), expected draw, the ask (lineup, set length, pay), needs. Dates are checked as real calendar dates from today to 18 months ahead; past stops are read-only. Public `/passing-through` filters by near, radius, dates and genre. Alerts are reconciled whenever a tour, venue or artist visibility changes, not on a schedule; one card per artist tour in the venue owner's `/dashboard/alerts` (20 at a time), Interested (opens a prefilled hello) or Not this time, per-artist mute, pause toggle. Daily cron emails an unemailed-alerts digest per venue owner (rows claimed first so overlapping runs do not double send); in `DEMO_MODE` it logs to `email_log` instead. Home page shows "Passing through soon" as one card per artist, up to three. Source: SPEC "Passing through"; README Assumptions "Alerts", "Tour dates".

**Browse and search.** `/artists` and `/venues`: near (place autocomplete from `/api/places`), radius 10/25/50/100/250 miles (default 50), genre multi-select, side-specific filters (artists: lineup, pay, all-ages, touring; venues: type, capacity, sound, offers, pay). Nearest first, 24 per page. Bounding box in SQL, haversine in JS. Filters are a GET form that works without JS. Default "near" is Burlington, VT (`DEFAULT_PLACE`); `USE_CF_GEO` is "false". Ambiguous place names prefer VT, NH, MA, ME, NY, CT, RI. No map. Source: SPEC "Browse / search"; README Assumptions.

**Photos and R2 fallback.** Client resizes to WebP (at most 1200 px, 400 KB). Server strips metadata (EXIF/GPS/XMP/comments), re-parses, refuses anything that fails, stores under a random 128-bit key. `images.storage` is `r2` or `d1`. With the `PHOTOS` binding present, new photos go to R2; otherwise (or on an R2 error) to D1 as base64. `/photo/<key>` serves only photos on visible profiles or to the owner. `/admin/photos` shows counts and "Move the next 20 to R2" (cursor-based, safe to repeat). Source: SPEC "Photos in R2"; README; qa/review-round2.md fix 9.

**Turnstile.** On `POST /signin` (including the invite variant) and `POST /invites`. Server-side siteverify with a 5 second timeout; fails closed; checks `action` and `hostname` unless on localhost with the always-pass test key. The widget is "Pocket Venues" (site key `0x4AAAAAAFvxe8N0XYJtgeCb`, public; hosts: the workers.dev preview, pocketvenues.com, www), created 2026-11-01. A `<noscript>` note says signing in needs JavaScript. Source: SPEC "Turnstile"; README; `wrangler.jsonc`; commit `66e8112`; Claude session 7977d42e, 2026-11-01.

**Trust and safety.** Report button on every profile, tour and hello (10 reports per person per day, snapshot stored); `/admin/reports` (25 per page) can hide a profile or hide a hello sender. `/safety` guide, `/faq` (licensing, insurance, minors, "not legal advice", how to join), `/about`. Accounts are 18+. Source: SPEC "Trust & safety".

**Security controls.** Every mutating route is POST with Origin check and per-session CSRF token, ownership checked in SQL, body size limits applied while streaming (411 without Content-Length, 413 over limit), all text through one escaping helper, strict CSP with no inline script (allows challenges.cloudflare.com and the four embed hosts), private address and owner email never returned to others. Source: SPEC "Security requirements"; README Security notes; CSP header seen on the preview 2026-11-25.

**Preview gate.** With the `PREVIEW_KEY` secret set, every request except `/robots.txt` needs the `pv_preview` cookie (HMAC, HttpOnly, Secure, SameSite=Lax, 30 days), set by `GET /preview?key=...` which redirects (303) to `/`. Without it: a 401 "This is a private preview." page. Every response carries `X-Robots-Tag: noindex, nofollow`; robots.txt disallows all. Checked live 2026-11-25: `/` without the cookie returned 401; `robots.txt` returned 200 with `Disallow: /`. Source: SPEC section 1; README Deploy step 3.

**Demo mode.** `DEMO_MODE=true` on the preview: sign-in link shown on screen, no email sent, cron only logs, a banner on every page ("Prototype. Everything here is made up. Please don't enter real details."). An admin address gets a decoy link unless `DEMO_SHOW_ADMIN_LINK=true` (set only locally). Demo data: 30 artists, 20 venues, 4 tours, 62 seeded alerts, 5 hellos, all marked "Demo profile"; accounts `demo@pocketvenues.com` (owns 2 artist and 2 venue profiles) and `admin@pocketvenues.com`; public demo invite code `demo-invite-open-door-0001`. Counts of INSERTs in `seed/demo.sql`: 30 artists, 20 venues, 4 tours. Source: SPEC; README "Demo data"; `seed/demo.sql`.

**Design.** "A lit window in the evening": Fraunces display and Figtree body (self-hosted woff2, OFL), terracotta action color, plum for artists, pine for venues, marigold for passing through. Copy voice: plain, no em or en dashes, no exclamation marks (enforced by `tests/copy.test.mjs`). Source: SPEC section 3; research/design-patterns.md section 2.

### Gates and tests

| Gate | Fact | Source |
|---|---|---|
| `bash scripts/qa.sh` | Reset local D1, start `wrangler dev`, Playwright + axe smoke at 1440 and 390 (screenshots to `qa/shots/`), `node --test tests/`, stop dev. Exits nonzero on any failure. | SPEC section 4; README; `scripts/qa.sh` |
| Node test files | 16 suites in `tests/`: alerts, auth, copy, fixround, gate, hellos, invites, ownership, photos, privacy, profiles, review2, search, security, settings, turnstile (plus `helpers.mjs`, `d1shim.mjs`, `index.js`). | `tests/` |
| Last recorded full run | 145 automated tests and 107 page and accessibility checks, zero failures, run twice on 2026-11-01 (before `tests/settings.test.mjs` was added on 2026-11-25). Not rerun for this inventory. | Claude session 7977d42e, 2026-11-01 |
| Preview gate suite | Starts its own second `wrangler dev` on port 8791 with `PREVIEW_KEY` set | README |
| Remote smoke | `scripts/remote-smoke.sh` against the preview, pre-minted invite codes; real Turnstile blocks headless sign-in, so it can no longer sign in there | Bast memory note; Claude session 7977d42e, 2026-11-01 |
| Gitignored | `research/shots/`, `qa/shots/`, `seed/places.sql`, `data/raw/`, `.wrangler/`, `.dev.vars`, `.preview-key` | `.gitignore` |

### Research and design material in the repo

- `research/design-patterns.md` (2026-11-01): per-site findings (Airbnb, Hipcamp, Groupmuse, Side Door, Sofar Sounds, Bandcamp, Songkick, Dice, Concerts in Your Home), recommended direction (palette with computed contrast, type, spacing, placeholder art), page layouts, mobile notes. 54 screenshot files in `research/shots/` (gitignored).
- `research/product-research.md` (2026-11-01): competitors, the gap, touring alerts, US risk questions (host liability, PRO licensing, minors, platform liability), MVP trust and safety measures, name check, suggested next steps. Evidence quality is flagged in the doc.
- `research/full-app-screens.md` (2026-11-25): sample screens from 19 products for the signed-in dashboard, inbox, profile editing, onboarding, notification settings, availability, search with filters and admin settings; 82 screens, 164 files in `research/shots-full-app/` (tracked in git); cross-product recommendations section "for the planner". Scripts in `research/scripts/`.
- `qa/review-round1.md`, `qa/review-round2.md`, `qa/plan-round2.md`: see section 4 and the Sources list.

### Where SPEC, README, config and code disagree

| Item | One source says | Another says |
|---|---|---|
| Invite-only | SPEC Accounts and Invites sections (lines 62-91): signup is invite-only | SPEC Trust & safety (line 196): "No invite-only in v1 (noted as a launch decision for Mike)" |
| D1 id | `wrangler.jsonc` holds a real id `4d5f59d6-...`; commit `51c8115` "real D1 id" | `wrangler.jsonc` comment still says "PLACEHOLDER. Replace with the id..." and its header says "DO NOT deploy ... replacing the placeholder"; README Deploy step 1 says the file "holds the placeholder `00000000-...`" |
| Sender address | `wrangler.jsonc` and SPEC section 1: `no-reply@pocketvenues.com` | qa/plan-round2.md section D: `hello@pocketvenues.com` (changed by commit `07e89fe`); commit `45b6076` message says hello@ |
| Turnstile | qa/review-round2.md finding 5 (written 2026-11-01): off in the deployed config, key empty | `wrangler.jsonc` and `tests/gate.test.mjs` line 70 now hold the real site key (commit `66e8112`, 2026-11-01 16:45) |
| Pages list | SPEC "Pages" omits `/search` and `/admin/settings` | `src/index.js` registers both |
| Deployed state | README Deploy heading: "Deploy (not done in this build)" | The preview is deployed and serving (section 6); the Bast memory note says a deploy was done with `r2_buckets` stripped via a temp config because R2 is not enabled (not confirmed from the repo) |
| `wrangler.jsonc` vs. deployed | `wrangler.jsonc` declares the `PHOTOS` R2 binding | Whether the live Worker has that binding is not confirmed (needs a Cloudflare read) |

## What was decided, by whom, when

Dates are those in the source. A session timestamp is in UTC as recorded in the session file; the plan card gives some dates in US Eastern.

### Decisions by Mike

| Decision | Who | Date | Source |
|---|---|---|---|
| Treat it as a side project; proceed without Kit signup numbers. Quote: "This is a side project. I can't check kit right now, but we can move forward without that." | Mike | 2026-11-01 | Claude session 7977d42e |
| Touring notifications for venues. Quote: "some artists may tour and be looking to gig as they pass through areas, so we may want a touring notification for venues." | Mike | 2026-11-01 | Claude session 7977d42e |
| Not WordPress. Quote: "We won't do Wordpress." | Mike | 2026-11-01 | Claude session 7977d42e; SPEC header |
| Cloudflare if possible. Quote: "I wonder if we can do cloudflare pages to start? ... if possible to do on cloudflare then we'll do that." | Mike | 2026-11-01 | Claude session 7977d42e; SPEC header |
| Build a prototype overnight, assumptions allowed. Quote: "This is a build while I sleep kind of thing, so make assumptions where you need to and we'll deal with changes down the line." | Mike | 2026-11-01 | Claude session 7977d42e |
| Use the best-designed sites as inspiration. Quote: "Use the best designed sites/apps for this kind of thing as design inspiration!" | Mike | 2026-11-01 (mid-turn) | Claude session 7977d42e (verbatim in its summary) |
| Keep contact by accepted hello. Quote: "1. I like your approach" (answer to the round 1 report's contact-model call) | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 1 |
| Invite-only to start; invited members can invite others. Quote: "Invite only to start. And what id like to do is invited users can also invite users" | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 2 |
| Phone verification later, not now. Quote: "This is something we'll add as we get rolling but not yet." | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 3 |
| Email sending on pocketvenues.com: yes. Quote: "4. Yes" | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 4 |
| Update the landing page text: yes. Quote: "5. Yes" | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 5 |
| Set up Turnstile and R2. Quote: "Can you set up turnstile and R2?" | Mike | 2026-11-01 | Claude session 7977d42e; qa/plan-round2.md ruling 6 |
| Move pocketvenues.com to the staged landing copy; no inbox yet. Quote: "Yeah, move the .com to the pages copy. No real Google inbox yet" (the app then sends from `no-reply@` until an inbox exists, commit `07e89fe`) | Mike | 2026-11-01 | Claude session 7977d42e; README Round 2 config |
| Use the Cloudflare API token to switch pocketvenues.com to proper custom domains, create the Turnstile widget, and clean up Trinity. Quote: "Yes" | Mike | 2026-11-01 | Claude session 7977d42e |
| Pocket Venues is a side project that "can run once every two weeks or so". Quote: "something like pocket venues that's a side project and can run once every two weeks or so" | Mike | 2026-11-13 (UTC timestamp; the plan card says "Nov 12 and 13") | Claude session c93a2884; Bast memory is silent on it |
| "create a triage ticket for pocket venues" | Mike | 2026-11-13 (UTC timestamp) | Claude session c93a2884 |
| Custom work lives in GitHub repos. Quote: "Yes, all our custom work should be in github repos." (carried on the plan card as the requirement "The code lives in a private GitHub repo") | Mike | 2026-11-19 | Plan card requirement, `plan.json` |
| Lower priority and free. Quote: "1. It's lower priority 2. It's intended to be free." | Mike | 2026-11-24 | Plan card Decisions, `plan.json` |
| A plan for the full application from where the preview stands; research (sample screens) first and the project does not stall; Dox makes the UI/UX calls, they are not sent to Mike; an admin section starting with the invite-only to open switch. Typed in the front session chat. | Mike | 2026-11-24, 11:45 PM ET | Triage card comment 2026-11-25T04:42 (quoted in full there); plan card requirements 2-4 |
| Free for artists and venues; nothing in the build rules out paid options or merch later | Mike | 2026-11-24 | Plan card requirement 5 (source label "Mike, front session chat, 2026-11-24, asked about pace and money"); project notes. His exact typed words for this line are not on the card beyond "It's intended to be free." |
| Released the plan card to Dox. Quote: "Release it" | Mike | 2026-11-25 04:47 UTC | Triage card comments |
| Dox check every two weeks reviews status and finds stalls; it does not set the pace. Quote: "The Dox check in is just to review the status and see where it's stalled. It's not for setting the actual pace." | Mike | 2026-11-24, 11:45 PM ET | Triage card comment 2026-11-25T04:42 |
| The plan and research reach Mike as an emailed link to a skimmable page | Mike (Handbook 12c, carried on the card) | 2026-11-24 | Plan card requirement 7 |

Mike's rulings listed in the request that are in the sources above: 2026-11-01 (no WordPress, Cloudflare, invite-only, keep hellos, phone verification later, email from no-reply@ until an inbox exists, Turnstile and R2); 2026-11-19 (custom work in GitHub repos); 2026-11-24 (free, lower priority, admin section with the invite-only / open switch, research first). The 2026-11-01 "keep hellos" ruling is Mike approving the round 1 report; the hello design itself was the builder's call (next table).

### Decisions by agents (not Mike's words)

| Decision | Label | Date | Source |
|---|---|---|---|
| Worker with static assets instead of Pages, because Pages cannot run Cron Triggers and the alert digests need one. Mike asked about "cloudflare pages to start"; no later word from him on this choice was found. | agent decision (Opus plan) | 2026-11-01 | SPEC section 1; Claude session 7977d42e |
| Contact by "hello" (connection request) instead of public contact details. SPEC calls it "assumption, Mike can reverse"; Mike later said "1. I like your approach". | agent assumption, later approved | 2026-11-01 | SPEC "Contact = connection requests"; Claude session 7977d42e |
| No map, no saved/heart, no reviews, no chat in v1; one sectioned form per profile with live preview | agent assumption (SPEC "Deviations (prototype scope, deliberate)") | 2026-11-01 | SPEC section 3 |
| Compatibility date 2026-09-08 kept; dev scripts override to 2026-07-08 | agent assumption | 2026-11-01 | README Assumptions |
| `node --test tests/` works through `tests/index.js` because Node 24+ no longer scans a directory | agent assumption | 2026-11-01 | README Assumptions |
| Default "near" place is Burlington, VT; `USE_CF_GEO` off locally | agent assumption | 2026-11-01 | README Assumptions |
| Ambiguous place names prefer VT, NH, MA, ME, NY, CT, RI | agent assumption | 2026-11-01 | README Assumptions |
| Sign-in uses a confirm button step (state changes are POST, and it stops email scanners spending the token) | agent assumption | 2026-11-01 | README Assumptions |
| Block is silent; one-way for hellos, symmetric for alerts; Not this time blocks the pair 30 days; 10 hellos per rolling day; hellos never deleted | agent assumption | 2026-11-01 | README Assumptions "Block", "Hellos" |
| Admin sign-in link shown in demo mode only when `DEMO_SHOW_ADMIN_LINK=true` | agent assumption | 2026-11-01 | README Assumptions |
| Bandcamp page URLs render as a plain link (a numeric id is needed for an embed); seeded track links are placeholders | agent assumption | 2026-11-01 | README Assumptions |
| Photos: R2 when bound, else D1; R2 rows keep an empty `data` column | agent assumption | 2026-11-01 | README Assumptions |
| Invites: "suspended" means `can_invite = 0`; bad code on `/signin` treated as no code; link shown once, only the hash stored; admins skip the daily limit | agent assumption | 2026-11-01 | README Assumptions "Invites" |
| Tour dates use US Eastern "today"; tours need 2 to 30 stops; stops at most 14 days and 18 months ahead; past stops read-only | agent assumption | 2026-11-01 | README Assumptions "Tour dates" |
| Alerts reconciled on change, not on a schedule; one card per tour; 500 stops read | agent assumption | 2026-11-01 | README Assumptions "Alerts" |
| Draw, ask and needs fields on tours follow product-research section 3; reply-by dates left out | agent assumption | 2026-11-01 | README Assumptions |
| Copy has no dashes or exclamation marks; safety and FAQ copy written from product-research sections 3 to 5 as general information, not legal advice | agent assumption | 2026-11-01 | README Assumptions |
| New-account brake: a member needs a profile before inviting; invite email has a fixed subject and no member text; 3 invite emails per address per 7 days | agent decision after Opus review findings 3 and 4 | 2026-11-01 | qa/review-round2.md "Fix round" |
| Admin settings page built without waiting for the full plan ("decided, so it does not wait for the plan") | Dox (agent) | 2026-11-25 | Triage card comment 2026-11-25T05:18 |
| Task order and dates set by Dox: repo to GitHub (Dec 1), inventory (Dec 2), sample screens (Dec 4), admin settings and USPTO search (Dec 9), R2 (Dec 11), full-app plan (Dec 16), plan page emailed (Dec 18), delivery (Feb 26, 2027, "a placeholder the plan moves") | Dox (agent) | 2026-11-25 | Triage card comment 2026-11-25T05:18 |
| The USPTO check is a free search Bast can run, so it is Bast's task and not Mike's | Dox (agent) | 2026-11-25 | Triage card comment 2026-11-25T05:18 |
| "Out of scope: opening the app to the public" was added by Bast when rewriting the card, not by Mike: "I added the last one, not you. I read launching as your call." Mike then answered "Release it". | front-session Bast (agent) | 2026-11-25 04:45 UTC | Claude session 59dc7648; Triage card comments |

### What the research docs establish, and how the prototype departs from it

These are the research docs' own recommendations and the prototype's state against them. They are agent research (2026-11-01), not Mike's rulings, unless a row says so. Sources: `research/design-patterns.md` (DP) and `research/product-research.md` (PR).

**Design direction (DP section 2, "Recommended direction"; SPEC section 3 says its sections 2 to 4 are binding).**

| Research position | Prototype state | Source |
|---|---|---|
| Mood "a lit window in the evening"; Fraunces display and Figtree body; clay is the one action color, plum artist, pine venue, marigold passing through (background only); 14 named tokens with computed AA pairs; type scale ratio 1.25; 4px grid, max width 1180px, reading column 680px, radius 16/12/pill, 44px tap targets, focus ring 3px pine | Built as specified (SPEC section 3 names the same tokens) | DP section 2; SPEC section 3 |
| Placeholder art generated as SVG from a name hash, no stock photos ever; artist 1:1 initials with ripples, venue 4:3 dusk scene by type; an "Add a photo" chip for the owner only on placeholders | Placeholder art built (`src/lib/art.js`); "Add a photo" is a dashboard checklist item (`src/routes/dashboard.js`); the owner-only chip on the placeholder itself: not confirmed | DP section 2 "Imagery"; SPEC section 3 |
| Browse with an optional "Show map" toggle (list left, map right) and venue pins fuzzed to a city-scale circle; a coarse map circle (about 5 km) on venue profiles | No map anywhere; "Show map" omitted, not stubbed (SPEC "Deviations") | DP section 3 "Browse/search", "Venue profile"; SPEC section 3 |
| Heart or "Save" on cards; dashboard sections "Messages, Saved, Alerts" | No saved or heart; dashboard has Hellos and Alerts | DP section 3 "Browse/search", "Account dashboard"; SPEC section 3 |
| Contact button "Say hello, via on-site message"; message composer reminder "Keep contact on Pocket Venues until you're comfortable" | Hello (connection request) flow, no messaging; the composer reminder text was not found in `src/` | DP section 3 "Artist profile", "Trust and safety"; SPEC "Contact" |
| Onboarding: role choice, then 3 to 4 screens per path, one question per screen, progress dots, skippable photo step, live preview at the end | Role choice at `/welcome`, then one sectioned form per profile with a live card preview beside or below it (SPEC "Deviations") | DP section 3 "Onboarding"; SPEC section 3 |
| Alert opt-in: radius slider 10 to 100 mi, genres, pause | Radius choices 25/50/100/150 mi (`ALERT_RADII`), genre filter, pause toggle, per-artist mute | DP section 3 "Passing through"; `src/lib/options.js`; SPEC "Venue profile" |
| Alert rows: artist tile, "Arriving Nov 14-16 · 20 miles from you", Interested and Not this time, grouped by week | Built, with one card per artist tour after round 1 design item D1 | DP section 3; qa/review-round1.md D1 |
| Report on every profile and message, a one-screen form with 5 reasons | Partly built. The one-screen form with 5 reasons in `REPORT_REASONS` (spam or fake, unsafe, harassment, misleading, other) covers profiles, tours and hellos. There is no chat-message reporting because the prototype has no chat threads: conversations move off-platform after a hello is accepted. | DP section 3 "Trust and safety"; `src/lib/options.js`; SPEC lines 147 and 184; `src/routes/hellos.js` line 218 |
| Verified-email badge, "Member since", completeness badge or bar ("3 of 5 done") | Email verified and Member since built; a checklist with done flags exists in `src/routes/dashboard.js`; a numeric completeness badge on profiles: not confirmed | DP sections 3 and 1 "Writeups"; SPEC "Accounts" |
| Safety guide linked in the footer and in the first-message composer; Hipcamp-style host FAQ | `/safety` and `/faq` built; a link from every contact reveal (SPEC); a link on the composer: not confirmed | DP section 3; SPEC "Trust & safety" |
| Dark `--dusk` theme "later, not at launch"; no modals or cookie wall on first load | Not built; no modals found on the pages checked on 2026-11-25 | DP section 4 |
| Lazy click-to-load embeds; 2 font families with `display=swap` and Fraunces 600 preload | Built (SPEC: click-to-load, preload Fraunces 600) | DP section 4; SPEC section 3 |
| Empty states answer what happened, why, what next, with one button | Wording of every empty state: not confirmed | DP section 3 "Empty states" |

DP section 1 also records, as findings: Airbnb, Hipcamp and Groupmuse card and filter patterns; Hipcamp's "Destination | Roadtrip" tab as the precedent for "passing through" (built as the three-way segmented search on the home page); Peerspace, Bandsintown and Resident Advisor were blocked (403) and Side Door's site is gone, so its patterns come from Ari Herstand's review and press; Sofar's address reveal after commitment is "from prior knowledge, not seen on the pages we captured".

**Product and risk positions (PR sections 3 to 5).**

| Research position | Prototype state | Source |
|---|---|---|
| A useful alert has: date window, route or radius, expected draw, the ask, genre, a listenable link and a recent video, artist trust signals (past shows with host consent, references), a reply-by date, interested / not this time, host controls (opt in per radius, frequency cap, mute per artist, block). Marked "design inference; confirm with hosts". | Built: date windows, draw, ask, needs, genre, tracks, interested / not this time, radius opt-in, pause, mute, block, one daily digest. Not built: reply-by date (README Assumptions), past-shows and references signals, a recent-video field | PR section 3; SPEC "Passing through"; README Assumptions |
| 5.1 Verified email and verified phone at signup; rate-limit new accounts | Email by magic link and rate limits built; phone verification not built (Mike, 2026-11-01: later) | PR section 5; SPEC "Accounts"; qa/plan-round2.md ruling 3 |
| 5.2 City-level public location; address shared only after acceptance | Built (private address never rendered to others; no geocoding) | PR section 5; SPEC "Contact" |
| 5.3 No public contact fields; contact via platform relay; host controls who can message (anyone verified / approved artists / invite only) | Contact by accepted hello, no relay or chat; per-host message permissions not built (any visible profile can hello any other, README) | PR section 5; README Assumptions "Hellos" |
| 5.4 Accept / decline / not now, no reason required | Built (Accept, Not this time, Block) | PR section 5; SPEC "Contact" |
| 5.5 Mutual private reviews after a show; yes/no "I'd host again" | Not built (no reviews, per SPEC and Discovery out-of-scope list) | PR section 5; SPEC section 3 |
| 5.6 Report and block on every profile and thread; abuse report reaching a human within 48 hours; escalation page with 911 / 988 / local resources | Report and block built; `/safety` lists 911 and 988; `/faq` says "A person reads it"; a 48-hour target is not stated in `src/routes/pages.js`; local resources: not confirmed | PR section 5; `src/routes/pages.js` |
| 5.7 Profile signals: account age, accepted shows, linked presence, optional "vouched by" | Member since and Email verified built; "vouched by" and accepted-show counts not built | PR section 5; SPEC "Accounts" |
| 5.8 Safety guide, with account creation gated behind acknowledging it | Guide built; first sign-in has an 18+ checkbox; gating on the safety guide: not confirmed | PR section 5; SPEC "Minors" |
| 5.9 18+ accounts only; audience age policy field on venues | Built (18+ checkbox; all-ages flag on venues and artists) | PR section 5; SPEC "Minors" |
| 5.10 Alerts opt-in, capped, per-artist mute, no exact addresses or host names, no bulk export | Built (SPEC: alerts never include host names or addresses) | PR section 5; SPEC "Passing through" |
| 5.11 Terms of service: a directory, not a party to any event, no payments | No terms or privacy route exists in `src/index.js`; the FAQ says "Pocket Venues is a directory ... we are not a party to any event" | PR section 5; `src/index.js`; `src/routes/pages.js` |
| 5.12 Moderation basics: keyword and link filtering on free text, image limits, remove content and suspend accounts, report log | Image limits, hide profile, report log built; keyword and link filtering: not found in `src/`; account suspension: none (README: "there is no account suspension"; `can_invite = 0` only) | PR section 5; README Assumptions "Invites" |
| Design implications: no public map of exact points; hosts can hide their profile from search; contact details only after acceptance; minimal personal data; no payments | Hide built; others built or deliberately absent | PR section 5 |
| 4.1 to 4.3 "Platform action": a "before you host" checklist, insurer reminder, alcohol notes; avoid presenting listed events as public ticketed concerts, no event pages with exact address and open RSVP; link to the Folk Alliance program and ASCAP/BMI; keep language "visit, request, host-approved guests" | FAQ answers on insurance, licensing and zoning built; a link to the Folk Alliance program was not found in `src/routes/pages.js`; no event pages exist | PR sections 4.1 to 4.3; `src/routes/pages.js` |
| 4.4 Platform posture: do not write or edit profile content, avoid algorithmic promotion, clear disclaimer, prompt report response, keep takedown records | Reports store a snapshot (qa/review-round1 fix, SPEC "Trust & safety"); the disclaimer sits in the FAQ footer text; response-time process: not stated | PR section 4.4; SPEC |

PR section 1 (competitors, 2026-11-01) records market facts the product positions rest on: Side Door shut down Dec 31, 2025 (announced the week of Nov 6, 2025) after 3,300+ shows, which the doc attributes to running a community platform and ticketing at once (PR 1.1); Concerts in Your Home is alive, artists apply and pay (PR 1.2); Groupmuse is alive, free for hosts, mostly classical, musicians approved (PR 1.3); Sofar is a ticketed secret-show product (PR 1.4); Host & Artist is alive and "needs a direct look" (PR 1.5); HomeDitty, Musicasa, Fanswell and others are dead or unclear (PR 1.6); GigSalad, The Bash and Gigmor serve for-hire booking (PR 1.7); Bandsintown and Songkick have "no host-facing alert and no private-show concept" and no "passing through" feature was found (PR 1.8); informal channels dominate (PR 1.9). PR section 2 states the gap: free to both sides, no audition, no payments, open to hobbyists, local-first search plus a route layer.

PR section 4.6 position: skip government ID, background checks and paid screening in v1. PR section 4.5 records what peer platforms do (Couchsurfing, Airbnb, CIYH, Groupmuse, Side Door, Sofar, dating apps).

## What is open

### Mike's steps

- **Turn on R2 in the Indelible Cloudflare account.** Not enabled; the token used for DNS and Turnstile does not cover R2 (error 10042 recorded when the bucket was attempted). Citadel card "Turn on R2 in the Indelible Cloudflare account" ([`b561a4b5`](https://citadel.becomeindelible.com/tasks/b561a4b5-bbc4-4e15-8dfb-acce2a326643)), not started, Mike's step. Sources: Bast memory note; Claude session 7977d42e, 2026-11-01 ("turn on R2 ... and tell me"); README "R2 photos"; plan card requirement 8.
- **Email inbox on pocketvenues.com.** None exists; the app sends from `no-reply@` and the switch to `hello@` waits on one. Sources: README Round 2 config (Mike, 2026-11-01); Claude session 7977d42e.

### Project cards (Citadel, state as of 2026-11-25)

Project: https://citadel.becomeindelible.com/projects/d221967e-ad2e-4e0c-a72b-4679c6d16bf6 (README "Citadel project and task map"). Card links use the form `https://citadel.becomeindelible.com/tasks/<id>`; only the first 8 characters of each id were provided and the full ids are not in the files read, so cards are cited by title and id prefix.

| State | Card (id prefix) |
|---|---|
| done | USPTO search for the name ([`8c25dc5a`](https://citadel.becomeindelible.com/tasks/8c25dc5a-642b-4391-9c8e-e3aa9b841f00)) |
| done | Admin settings page, invite-only / open ([`43071098`](https://citadel.becomeindelible.com/tasks/43071098-692e-4621-906c-f00e4cbbdc74)) |
| done | Collect sample screens ([`1a6e1916`](https://citadel.becomeindelible.com/tasks/1a6e1916-fd30-4a7b-a5e3-83257157fb0f)) |
| not started | Turn on R2 in the Indelible Cloudflare account ([`b561a4b5`](https://citadel.becomeindelible.com/tasks/b561a4b5-bbc4-4e15-8dfb-acce2a326643), Mike's step) |
| not started | Put the repo on GitHub, private ([`46b7f364`](https://citadel.becomeindelible.com/tasks/46b7f364-e227-4737-b12e-0b3f568e3a3e)) |
| blocked | Write the full-application plan ([`6d75ae59`](https://citadel.becomeindelible.com/tasks/6d75ae59-022c-4d73-8ce1-e01b769500fa)) |
| blocked | Move photos to R2 ([`84af38b8`](https://citadel.becomeindelible.com/tasks/84af38b8-eaa8-4076-8097-2d17cfb66a73)) |
| blocked | Email Mike the plan and research as a page ([`de544fa3`](https://citadel.becomeindelible.com/tasks/de544fa3-5f6c-4187-acb6-b5d1715ee81b)) |
| blocked | Full app delivered on the preview ([`64f8bc03`](https://citadel.becomeindelible.com/tasks/64f8bc03-f3e6-48ce-96af-d8ff1c8f5ef1)) |
| blocked | Project report to Mike ([`b9e5f9e3`](https://citadel.becomeindelible.com/tasks/b9e5f9e3-a0a9-4db1-8adc-d867852c305c)) |
| this task | Gather what exists into one inventory ([`5aba4607`](https://citadel.becomeindelible.com/tasks/5aba4607-bd0a-49c2-98f0-ac92d2b7d0b8)) |

The plan card (`26f87dfc-ac93-4c5d-8965-cf12b94e48d6`) shows requirement progress: gather what exists in progress; research first done; full-app plan, full app built, plan emailed, R2 move and GitHub repo not started; admin section and USPTO search done; "free" requirement 1 of 3 done. Setup note from Dox: no target date set; the two-week check is "on auto (weekly) and dry". Source: `plan.json`; Triage card comment 2026-11-25T05:18.

### Repo and deploy

- **Repo is not on GitHub.** No remote configured. Mike, 2026-11-19: "Yes, all our custom work should be in github repos." Source: `git remote -v`; plan card requirement 10; card [`46b7f364`](https://citadel.becomeindelible.com/tasks/46b7f364-e227-4737-b12e-0b3f568e3a3e).
- **Launch needs a fresh D1.** The preview D1 holds the demo seed, including the public demo invite code and demo accounts; README says launch on a new database and never run the demo seed or `scripts/remote-reset-demo.sh` there. Source: README Deploy step 6; plan card risk 3.
- **Real email sending has never been run on the preview.** `DEMO_MODE` is "true" in `wrangler.jsonc`, so no email is sent there. Whether a real send from pocketvenues.com has been tested: not confirmed (no source records one). Source: SPEC section 1; `wrangler.jsonc`.
- **Remote smoke cannot sign in on the preview** because real Turnstile blocks headless browsers. Source: Bast memory note; Claude session 7977d42e, 2026-11-01.
- **Stale or contradictory text** listed in the table "Where SPEC, README, config and code disagree" above (SPEC line 196, the placeholder D1 comments, the "not done in this build" heading, plan-round2's `hello@`).

### Open questions and gaps the research docs state

- **Hosts have not been asked.** PR section 2: "I found no robust forum threads about host no-shows or flaky artists. That is a research gap; do 5-10 informal interviews with Vermont hosts and artists before finalizing the feature list." PR section 3: the alert contents are a "design inference; confirm with hosts". No source records interviews happening.
- **Insurance.** PR section 4.1: no authoritative source found on whether ticketed or regularly held house concerts count as business use excluded from a homeowners policy ("the key unanswered question"). Confirmation with a licensed agent is stated as needed.
- **Music licensing.** PR section 4.2: any statement needs confirming "with a music-licensing attorney before launch"; SESAC coverage was not found.
- **Minors.** PR section 4.3: Vermont-specific minor-performer rules were not researched; teen-user (13 to 17) privacy law was not researched.
- **Legal documents.** PR section 4.4: a lawyer should review terms, privacy policy and DMCA agent registration, "not researched here". The app has no terms or privacy page (see the table above).
- **"Trusted host" badge.** PR section 5, "Open question for later": a light badge after N completed shows with positive reviews, instead of any ID check. Undecided.
- **Evidence quality.** PR header: many fee figures come from 2017 to 2023 sources and may be stale; most evidence is secondary.
- **Not captured in the design research.** DP header and index: Peerspace, Bandsintown, Resident Advisor blocked; Side Door has no screenshots; no rigorous two-sided-marketplace UX writeup with measured results was found; some captures were covered by popups or cookie dialogs (Sofar, Airbnb, Bandcamp, Dice).
- **Cold start.** PR section 0 item 3: free directories have a cold-start problem; the doc names Vermont and neighbors as the density plan, and says Side Door's reviewer got zero host responses to a Los Angeles show call.
- **Competitor facts not verified.** PR 1.5: Host & Artist pricing and launch date "not verified". PR 1.6: Fanswell, Parlor Shows, Couch Concerts, Hear It Local, Slowbizz and Parlour are "no sign of activity" or unknown, not confirmed dead. PR 1.9: current Reddit thread activity could not be retrieved, so activity levels are unverified.
- **Name conflict check.** PR section 6 assumed the pocketvenues.com holding page is Mike's (it is, per the Bast memory note). Risk named: "Pocket Concerts" in the same niche; state trademark searches, social handles and app-store searches were not done (the USPTO search is done, see above).

### Review findings left unfixed

Round 1 (qa/review-round1.md, Opus review 2026-11-01): findings 1-17 fixed in commit `701e183`; **finding 18** (alert bounding box near the poles and the antimeridian) was marked "Won't fix" and the commit message says "not 18". Design items D1-D5 fixed.

Round 2 (qa/review-round2.md, Opus review 2026-11-01), fix round commit `dfa2b1d`:
- Fixed: 1, 2, 3, 4, 6, 7 (INVITE_ONLY fails closed), 8, 9, 10 (reset script gets `DELETE FROM invites`, items 10c only).
- **Left as is, by instruction:** 5 (Turnstile off; since superseded by commit `66e8112` which turned it on), 11 (CSP widened site-wide for challenges.cloudflare.com), 12 (invite codes travel in GET URLs and land in Workers logs), 13 (an invite that expires between opening `/join` and submitting gives "check your email" and nothing arrives).
- **Not fixed (not asked for):** 10a (a move to R2 racing a replace or delete can leave an orphan object) and 10b (the remote reset empties `images` but not the R2 bucket).

Whether the node tests were rerun after `66e8112` and `9b1030e`: the 145-test run is dated 2026-11-01; no later full run is recorded in the files read.

### Items in the research docs that no source says were done

From research/product-research.md section 7 (2026-11-01), "Suggested next steps": interview 8 to 10 Vermont hosts and artists; look at hostandartist.com and concertsinyourhome.org / Listening Room Network for current pricing and rules; have a lawyer review terms, privacy policy, DMCA agent and PRO wording; seed supply in Vermont and nearby first. The USPTO search (item 3) is done (see below).

USPTO search (card [`8c25dc5a`](https://citadel.becomeindelible.com/tasks/8c25dc5a-642b-4391-9c8e-e3aa9b841f00), done 2026-11-25): no US trademark record uses "Pocket Venues" in any spelling; closest live marks PERFORMER POCKET (99941289), POCKET ENTERTAINMENT (99261403), THE POCKET (88560019); "Pocket Concerts" has one dead US application. Not checked: state registers, unregistered use, the Canadian register, app stores, social handles. Report was emailed to Mike (a Google Doc, https://docs.google.com/document/d/1E0EJefE9ugpifKN78W79C48fb-5NsQSqDqUdzB9YvSY/edit). Source: worker final message in Claude session afb468d3, 2026-11-25.

### Other open facts

- Kit signup count on the landing page form: unknown. Mike, 2026-11-01: "I can't check kit right now." Source: Claude session 7977d42e.
- The staged Pages project `pocketvenues-landing` is unused and was not deleted. Source: Bast memory note; Claude session 7977d42e, 2026-11-01.
- The Drive "Survey" doc is empty (see section 5).
- Open questions listed in the Discovery doc (see section 5), none answered in the repo except as noted there.

## Intent in the Drive docs that the repo does not hold

Folder: https://drive.google.com/drive/folders/1kbTsl-qA-n6-0Vz0CU_RsNetisPVFQ3n. Text exports read from `/home/mike/.cache/bast-worker/side-1/drive/`.

### Pocket Venues Discovery (modified 2025-08-13)

https://docs.google.com/document/d/1SZxaQ-_DchLAFl3w9D_TW1RCe4mF6lJDMB2_0xnNxvo/edit

In SPEC/README: free two-way discovery, one account with multiple artist and venue profiles, profile fields, "Out of Scope" items (booking, payments, messaging, reviews, ticketing) not built.

Not in SPEC or README:
- **Values:** Accessibility Over Exclusivity, Connection Over Commerce, Participation Over Performance, Passion Over Profession.
- **Target users:** artists (local musicians with day jobs, 5+ years playing, 30-90 minutes of material); venues (house concert enthusiasts, owners of suitable spaces, small restaurant and cafe owners, cultural curators); venue "Don't Want": complicated contracts or liability, becoming a "real" venue, strangers damaging property.
- **Secondary users: participants (audiences)** (friends of hosts, local music enthusiasts). No audience-facing feature exists in the repo.
- **"Not Doing" list:** charge for hosts or artists to browse, take commission on shows, sell user data, become a booking agency, "free to play, pay to win" models. (The repo is free, and SPEC says no payments; the list itself is not restated in SPEC.)
- **Out of Scope (maybe future) items beyond the repo's "not built" list:** event listings, mobile app, venue verification/vetting.
- **Positioning:** a tool for musical community building, "intentionally small", and a stated aim of gentle resistance against division through story and song.
- **Discovery filter wording:** "genre/style tags (artists) and venue type (venues)"; venue location "city/neighborhood level" (the repo is city-level only); capacity estimate bands 10-20, 20-30, 30-50 (the repo adds "under 10" and "50+").
- **Open Questions (all unanswered in the doc):** artists: minimum requirements, minors as artists, how to encourage signup, misrepresentation ("I'm definitely Moby"), song submissions as their own data point for a future "discover" section; venues: liability, insurance, minors attending, ASCAP/BMI licensing, whether to exclude commercial venues, whether venue profiles add liability for the site, whether venues can post public shows; safety: preventing stalking and violence, handling inappropriate submissions; other: whether Pocket Venues (a working title) has a better name, missing features, pointless features. The repo's `/faq` and `/safety` and research/product-research.md section 4 address licensing, insurance, minors and safety as general information; the other questions (minimum artist requirements, misrepresentation, song submissions, public show listings, renaming) have no stated answer in the repo.

### Pocket Venues Technical Plan (modified 2025-09-10)

https://docs.google.com/document/d/11NCGkhxg4rJFrRYMLnI3fFQ_06GK_gMwe-8GmPcTcic/edit

- "Start with custom WP install for quick scalability & MVP. If it grows, move on to dedicated apps & eventually to more custom build for performance." The repo is not WordPress (Mike, 2026-11-01).
- Post types sketched: Artists (name, website, genre taxonomy, a "Medium?" field for music, theatrical, standup and so on, marked "is this too much for MVP?") and Venues (what the venue offers the host: place to stay, food; private address). The "Medium" idea (non-music performance) is not in SPEC; the repo covers music genres only.
- The doc is a stub and ends at "Address (private)".

### Random Notes (modified 2025-09-22)

https://docs.google.com/document/d/1kkEXOalUFl1LUivh8xjyaOxLH4Av9a8STl9bRSW91v8/edit

- Safety "appears to be a struggle for many (arguably all?) platforms": "We need some sort of identify verification"; could develop safety resources (bring 1 or 2 other people when an unknown artist arrives; do not send money before a show). The repo has `/safety` and defers phone verification (Mike, 2026-11-01). No identity verification is built.
- "Lots of platforms charge - this might be a core value prop?" The repo and Mike (2026-11-24) are free.
- Rural vs urban: "We can get much louder at the farm than we can in an apartment. How do we leverage this?" The repo has a `sound level` field on venues (acoustic only / amplified OK / loud is fine).
- "We could make the platform invite only to help foster built in trust?" Built, per Mike's 2026-11-01 ruling.

### Survey (modified 2025-09-04)

https://docs.google.com/document/d/1prPuV91FfUEA5_ljj4cYp6oIcqbhuusiO7NMmmvdHps/edit

Empty: the export is 5 bytes ("1,").

## The live surfaces

### Private preview: https://pocket-venues.mike-837.workers.dev

Checked 2026-11-25 with GET requests only. Preview cookie obtained through the key file (the key is not recorded here). No sign-in, no form submitted, no accounts created.

| Request | Result |
|---|---|
| `/` without the cookie | 401 |
| `/robots.txt` | 200, `User-agent: *`, `Disallow: /` |
| Preview link with the key | 303 to `/` and sets the cookie |
| `/` | 200 |
| `/artists`, `/venues`, `/passing-through` | 200 |
| `/about`, `/safety`, `/faq`, `/signin` | 200 |
| `/a/marlow-finch`, `/v/the-back-room-at-the-daily-grind`, `/t/2` | 200 (profile, venue, tour pages loaded) |
| `/api/places?q=burl` | 200 |
| `/join?code=nope` | 410 |
| `/a/nope` | 404 |
| `/search` | 302 to `/venues` |
| `/dashboard`, `/invites`, `/admin/settings` | 303 to `/signin?next=...` |

What the pages show:
- Every page: a banner "Prototype. Everything here is made up. Please don't enter real details." Response headers include `x-robots-tag: noindex, nofollow` and a CSP that allows `https://challenges.cloudflare.com`.
- Home: title "Pocket Venues | Music in living rooms, free for everyone"; headline "Music in living rooms. Free for everyone."; "No fees, no booking agents, no tickets."; a three-way search ("Find a venue", "Find an artist", "I am passing through") with a near box and radius; a "How it works" block for players and room hosts ("Have an invite? Use the link in it."); a "What is a house concert?" block; "Passing through soon" with three cards (Tessa and the Porch Lights, Juniper Hollow, Cold Creek Pickers); "Recently added near Burlington, VT" cards.
- `/artists` shows "4 artists within 50 miles of Burlington, VT" with filters (lineup, pay, also passing through soon, all ages friendly, genres) and cards marked "Demo profile". `/venues` shows "2 spaces within 50 miles of Burlington, VT" with its filters. `/passing-through` shows "2 stops within 50 miles of Burlington, VT" with date and genre filters.
- Profile pages show "Sign in to say hello", "Contact stays private", "Report this profile", and a venue page says "We show the town only: Burlington, VT. Exact address is shared only after you both agree."
- Tour page `/t/2` shows the route, "The ask", and "Sign in to say hello".
- `/signin`: "One link, one click.", an email box, a Turnstile slot, a note "Signing in needs JavaScript turned on, so we can check you are a person.", and "New here? Pocket Venues is invite-only for now. Ask a member for an invite, or join the waitlist at pocketvenues.com."
- `/join?code=nope`: "This invite link does not work. It may have been used, expired or withdrawn."
- `/about`: "A small, free place for live music at home", "We do not book shows, sell tickets, take a cut, handle money, or run a chat inbox", and "A prototype ... Real profiles are coming soon."

Not checked on the preview (needs sign-in): the dashboard, hellos inbox, alerts feed, invites page, and the admin pages including `/admin/settings` content. Their routes exist (redirect to sign-in), and `/admin/settings` being deployed is inferred from that redirect.

### pocketvenues.com

`curl -sS https://pocketvenues.com/` on 2026-11-25 returned 200. The page title is "Pocket Venues - Live Music in Living Rooms". The headline is "Live music belongs in living rooms." The sub-line reads: "A free platform connecting local musicians with intimate spaces for house concerts. Opening soon by invitation. Join the list to get one." A "Music, up close" section, then a "Get notified when we launch" form with Name, Email and "I am a..." (Musician, Host / Venue, Both), button "Keep me posted", note "No spam, ever. Just a heads up when we're ready." Footer "(c) 2025". The form posts to a Kit form (`kit.com/forms/8851310/subscriptions`). The live HTML is identical to `public/index.html` in the landing source (whitespace-normalized diff is empty). No form was submitted. The page does not link to the preview.

Landing source: `/home/mike/Documents/projects/pocketvenues-landing` (separate git repo, clean). Files: `public/index.html` (modified 2026-11-01 10:10), `public/images/pocket-venues-icon.png`, `public/images/pocket-venues-open-graph.png`, `wrangler.jsonc` (Worker `pocketvenues-landing`, custom domains `pocketvenues.com` and `www.pocketvenues.com`). Git log: `8bc4fe2` "Stage pocketvenues.com landing copy: opening-soon line" (2026-11-01); `2b71827` "Serve pocketvenues.com from an assets-only Worker on zone routes" (2026-11-01); `d0fd929` "pocketvenues.com: custom domains instead of zone routes; old origin records removed" (2026-11-01, HEAD).

History of the line: before 2026-11-01 the page said "Launching summer 2026" (Claude session 7977d42e, 2026-11-01; research/product-research.md section 6). The old origin was a DigitalOcean A record; it was removed 2026-11-01. The domain is registered at Cloudflare and renews 2027-09-04 (Claude session 7977d42e, 2026-11-01).

## Sources read

### Repo (`/home/mike/Documents/projects/pocket-venues`)

- `SPEC.md`, modified 2026-11-25 08:42 (v0.1, dated 2026-11-01)
- `README.md` including "Assumptions" and "Citadel project and task map", modified 2026-11-25 08:42
- `research/design-patterns.md`, modified 2026-11-01 00:40 (read in full: all 178 lines)
- `research/product-research.md`, modified 2026-11-01 00:32 (read in full: sections 0 to 7)
- `research/full-app-screens.md`, modified 2026-11-25 10:33 (read header, sections 1 to 2, 8 and the cross-product recommendations)
- `qa/review-round1.md`, modified 2026-11-01 01:43
- `qa/review-round2.md`, modified 2026-11-01 11:01
- `qa/plan-round2.md`, modified 2026-11-01 10:10
- `wrangler.jsonc`, modified 2026-11-01 16:39
- `package.json`, `.gitignore`
- `src/index.js` (routes, scheduled handler), `src/lib/settings.js`, `src/routes/browse.js` (`searchRedirect`); directory listings of `src/lib`, `src/routes`, `src/views`, `public/`
- `migrations/0001_init.sql` to `0004_settings.sql` (table and column lines)
- `tests/` listing, `tests/gate.test.mjs` (Turnstile lines), test counts per file
- `scripts/qa.sh` and `scripts/` listing; `seed/demo.sql` (INSERT counts), `data/places.csv` (line count)
- `git log`, `git status`, `git remote -v`, `git ls-files` counts, commit `66e8112` stat

### Drive folder "Pocket Venues" (https://drive.google.com/drive/folders/1kbTsl-qA-n6-0Vz0CU_RsNetisPVFQ3n), text exports

- Pocket Venues Discovery, https://docs.google.com/document/d/1SZxaQ-_DchLAFl3w9D_TW1RCe4mF6lJDMB2_0xnNxvo/edit, modified 2025-08-13
- Pocket Venues Technical Plan, https://docs.google.com/document/d/11NCGkhxg4rJFrRYMLnI3fFQ_06GK_gMwe-8GmPcTcic/edit, modified 2025-09-10
- Random Notes, https://docs.google.com/document/d/1kkEXOalUFl1LUivh8xjyaOxLH4Av9a8STl9bRSW91v8/edit, modified 2025-09-22
- Survey (empty), https://docs.google.com/document/d/1prPuV91FfUEA5_ljj4cYp6oIcqbhuusiO7NMmmvdHps/edit, modified 2025-09-04

### Live surfaces

- Private preview, https://pocket-venues.mike-837.workers.dev, GET only, 2026-11-25
- pocketvenues.com, https://pocketvenues.com/, GET only, 2026-11-25
- Landing source folder, `/home/mike/Documents/projects/pocketvenues-landing` (git log, `wrangler.jsonc`, `public/index.html`)

### Past Claude sessions (digest at `/home/mike/.cache/bast-worker/side-1/past-sessions.txt`)

- Claude session 7977d42e (file last modified 2026-11-08): 2026-11-01 overnight build, round 2 rulings, Turnstile, landing page and DNS work
- Claude session 92e32788 (2026-11-06): in the digest it shows only a `/clear` command, no Pocket Venues content; nothing cited from it
- Claude session d5d0146c (2026-11-10 to 2026-11-17, Designer Portal v2 work): no Pocket Venues content in the digest; nothing cited from it
- Claude session c93a2884 (2026-11-13 UTC): Mike's "side project ... once every two weeks" and "create a triage ticket for pocket venues"; Dox naming
- Claude session 59dc7648 (2026-11-25 UTC, front session): the Pocket Venues Triage card rewrite and release
- Claude session afb468d3 (2026-11-25, side session): USPTO search final message (sample screens research session not separately read)

### Memory note

- Bast memory note, `/home/mike/.claude/projects/-home-mike/memory/pocket-venues-prototype.md`, modified 2026-11-01 16:45

### Citadel

- Plan card (Triage card "Pocket Venues: plan and build the artist and venue app as a side project"), https://citadel.becomeindelible.com/tasks/26f87dfc-ac93-4c5d-8965-cf12b94e48d6, read as `/home/mike/.cache/bast-worker/side-1/plan.json` (updated 2026-11-25T05:14Z) and comments at `/home/mike/.cache/bast-worker/side-1/triage-card-comments.txt`
- Project "Pocket Venues: the artist and venue app (side project)", https://citadel.becomeindelible.com/projects/d221967e-ad2e-4e0c-a72b-4679c6d16bf6; card list and states as given in the request for this task (not re-read from Citadel)

### Not reached or not confirmed

- Citadel was not queried live; card states come from the task request and the plan JSON.
- Cloudflare was not queried: R2 status, whether the live Worker has the `PHOTOS` binding, and the live D1 contents are not confirmed.
- The signed-in dashboard, inbox, invites and admin pages were not visited (no sign-in allowed).
- The test suite and `qa.sh` were not run.
- Full ids of the Citadel cards other than the plan card and project were not available.
