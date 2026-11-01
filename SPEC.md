# Pocket Venues — Prototype Spec (v0.1, 2026-11-01)

Source of truth for the overnight prototype build. Product intent comes from the Drive docs
(Pocket Venues Discovery, Technical Plan, Random Notes) plus Mike's 2026-11-01 rulings:
side project, NOT WordPress, Cloudflare if possible, touring "passing through" alerts for venues,
best-designed sites in the space as design inspiration, make assumptions and move.

Research inputs: `research/design-patterns.md` (design), `research/product-research.md` (competitors, risk).

## 1. Infrastructure (decided)

Everything on Cloudflare, one **Worker with static assets** (Pages' successor; Pages Functions
can't run Cron Triggers, which touring-alert digests need, and lack Workers Logs).

| Need | Cloudflare piece |
|---|---|
| Pages + API | Worker `pocket-venues`, server-rendered HTML + small vanilla JS; `public/` as static assets |
| Data | D1 database `pocket-venues` (SQLite) |
| Photos | Stored in D1 `images` table as client-resized WebP (<= 1200px, <= 400 KB) for the prototype. Move to R2 before launch. |
| Login email + touring alert email | `send_email` binding (Email Sending, keyless). Prototype sender `forms@becomeindelible.com` (already onboarded). Onboard pocketvenues.com before launch. |
| Digests | Cron Trigger, daily 13:00 UTC: touring alerts digest |
| Bot defence | Honeypot + min-fill-time on public forms (Turnstile before launch) |
| Geo | Census 2024 Gazetteer places + active county subdivisions -> `places` table (~40.8k US places, lat/lng). Default "near" = nearest place to `request.cf` lat/lng. |

**Zero npm dependencies.** Only wrangler (already installed globally) for dev/deploy. Tests use Node's
built-in `node:test` + `fetch`. Browser QA uses the existing Wright Playwright venv + axe-core file
already on disk. No Leaflet/maps in v1 (dependency + tile-provider cost); distance shown as text.

Environments:
- Local: `wrangler dev` + local D1.
- Preview: `https://pocket-venues.mike-837.workers.dev` (workers.dev, Indelible Inc. account
  837a694aa534ca841f0eb2a8fb59bf8a). The live landing page at pocketvenues.com is NOT touched.
- Vars: `DEMO_MODE=true` on local + preview: sign-in link is shown on screen instead of emailed and
  NO email is sent (protects sender reputation; test addresses would bounce). Cron logs what it
  would send. `DEMO_MODE=false` = real email.

## 2. Product scope for the prototype

Free two-sided discovery. Hosts find artists near them; artists find spaces near them; touring
artists post "passing through" dates and venues on the route get alerted. NO booking, payments,
messaging, reviews, ticketing (per discovery doc). Contact happens off-platform.

### Accounts
- One user account (email only, passwordless magic link, 15 min single-use token, hashed at rest).
- Session cookie `pv_session`: 32 random bytes, stored hashed, HttpOnly, Secure, SameSite=Lax, 30 days.
- A user owns any number of artist profiles and venue profiles. Dashboard manages all of them.
- Email verified = signed in at least once via the link (badge "Email verified" on profiles, plus
  "Member since <month year>").
- Phone verification: NOT in the prototype (SMS cost + vendor). Flagged for launch.

### Artist profile
name, slug, one photo (optional; generated placeholder art otherwise), genres (1-5 from preset
list), bio (<= 200 words, enforced), home place (city-level), travel radius (10/25/50/100/250 mi or
"I tour"), lineup (solo / duo / trio / band 4+), set length (30/45/60/90+ min), originals vs covers
(originals / mostly originals / mix / covers), payment expectation (tips / hat or donation /
guarantee with optional minimum $ / flexible), up to 3 embedded tracks (Spotify, SoundCloud,
YouTube, Bandcamp URLs -> validated and rendered as click-to-load embeds; never auto-load third-party
iframes), website + one social link, contact method (email / phone / website / Instagram / other) + value (revealed only on accepted
hellos), accent color (one of 6 swatches, Bandcamp-style),
needs (power outlet, PA provided?, space to stay when touring), all-ages friendly (y/n).
Status: active / hidden.

### Venue (host space) profile
name, slug, one photo (optional), type (living room / backyard / barn or farm / café or restaurant /
studio or loft / other), capacity band (under 10 / 10-20 / 20-30 / 30-50 / 50+), description (<= 200
words), genres they like, show formats (listening-room house concert / background music / featured
set / open circle), sound level (acoustic only / amplified OK / loud is fine — the rural-vs-apartment
difference from Random Notes), what they offer (food, place to stay, PA/sound, piano, parking),
payment model (tips / suggested donation / flat fee / door split / flexible), all-ages (y/n),
accessibility note (short text), place (city-level, public), **private street address (owner-only,
never rendered to anyone else, never in API responses to others)**, contact method + value,
touring alerts on/off + alert radius (25/50/100/150 mi) + optional genre filter.

### Contact = connection requests (safety; replaces public contact fields)
Research (product-research.md section 5, design-patterns.md) is clear that public contact details are
the main safety and scraping risk. Ruling for the prototype (assumption, Mike can reverse): no
contact info is ever shown publicly or to signed-in strangers. Instead:
- A signed-in user picks one of their own profiles and sends a **hello** to another profile: a
  short note (20-800 chars) + optional proposed date window. Max 10 hellos per user per day.
- The recipient sees it in **Dashboard > Hellos** with Accept / Not this time / Block.
- **Accept** reveals each side's profile contact method + value to the other (only to them, only
  for that connection). Not this time = sender sees "Not this time" with no reason. Block = sender
  can never send to any of that user's profiles again, and recipient never sees them in alerts.
- No chat threads in v1. After accept, people talk off-platform. The accept screen links to /safety.
- Anonymous visitors see "Sign in to say hello". Unaccepted senders never see the contact value.
- Public pages show city-level location only; distances rounded to whole miles; we never geocode
  street addresses. Venue pages carry the line "Exact address is shared only after you both agree."

### Passing through (touring)
An artist profile can have tours: title, notes (<= 500 chars, e.g. draw, ask, what they need), and
2-30 stops, each stop = place + date window (from/to) + "flexible" flag. Only future stops show.
- Public `/passing-through`: upcoming stops, filterable by near + radius + date window + genre.
- On publish/update of a tour, compute alerts: every venue with touring alerts on, whose place is
  within its alert radius of a stop, and (if the venue set a genre filter) sharing a genre. Insert
  `tour_alerts` rows (unique venue+stop).
- Venue owner's dashboard shows an alerts feed (grouped by week) with unseen count badge in the nav.
  Each row: artist tile, "Near <stop city> · Nov 14-16 · 20 mi from <venue>", buttons **Interested**
  (opens the hello composer prefilled from that venue to the artist, with the stop dates) and
  **Not this time** (dismiss). Per-artist mute; "pause alerts" toggle on the venue.
- Tour fields also include: expected draw (I bring ~0-10 / 10-25 / 25+ people / not sure), the ask
  (lineup, set length, pay expectation default from the artist profile), and needs (floor space,
  a bed, a meal, PA, none).
- Alerts never include host names or addresses; artist sees nothing about which venues were alerted.
- Daily cron emails each venue owner a digest of unemailed alerts (DEMO_MODE: log only).

### Browse / search
`/artists` and `/venues`: near (place autocomplete, `/api/places?q=`), radius (10/25/50/100/250 mi,
default 50), genre multi-select, plus side-specific filters (artists: lineup, payment, all-ages,
touring; venues: type, capacity, sound level, offers stay/food, payment). Sort by distance. Paged,
24 per page. Bounding-box prefilter in SQL, haversine in JS. Results are cards; filters are a GET
form (works without JS; JS enhances with autosubmit and an off-canvas filter sheet on mobile).

### Trust & safety (MVP-proportionate)
- Report button on every profile, tour and hello -> `reports` table (reason enum + details); signed-in
  only. Admin page `/admin/reports` (users with is_admin) can hide a profile.
- `/safety` guide: for hosts (bring a friend for first meetings, meet in public first, don't share
  your address until you've talked, trust your gut) and artists (tell someone where you're going,
  share the address with a friend, don't pay to play, confirm in writing). Link from every contact
  reveal.
- Minors: accounts are 18+ (checkbox at first sign-in); "all-ages friendly" flags for shows.
- Licensing/insurance: short plain-language FAQ on `/faq` with "not legal advice" and links
  (filled from product-research.md).
- No invite-only in v1 (noted as a launch decision for Mike).

### Pages
`/` home · `/artists` · `/venues` · `/a/:slug` · `/v/:slug` · `/passing-through` · `/t/:id` tour ·
`/signin` · `/auth/verify?token=` · `/welcome` (first sign-in: 18+ and display name) ·
`/dashboard` · `/dashboard/artists/new|:id/edit` · `/dashboard/venues/new|:id/edit` ·
`/dashboard/tours/new?artist=|:id/edit` · `/dashboard/alerts` · `/dashboard/hellos` ·
`/hello/new?to=<a|v>:<slug>&from=` · `/safety` · `/faq` · `/about` ·
`/admin/reports` · 404. Sign out = POST `/signout`.

### Security requirements (gated by tests)
- Every mutating route is POST, requires session, checks ownership server-side, and checks `Origin`
  matches the site (CSRF). Forms also carry a per-session CSRF token.
- All user text HTML-escaped by a single `html` tagged-template helper; no raw interpolation.
- Embed URLs: allowlist hosts, rebuilt into canonical embed URLs server-side; never echo arbitrary URL
  into an iframe src. Links get `rel="nofollow ugc noopener"`.
- Private address and owner email never leave the server except to the owner.
- CSP header: default-src 'self'; frame-src for the four embed hosts; img-src 'self' data:; no inline
  script (use files in /js); style-src 'self' (+ fonts self-hosted).
- Rate limit sign-in requests per email and per IP (D1 counter, 5/15 min).
- Image upload: accept only image/webp|jpeg|png <= 400 KB after client resize; served with
  `Content-Type` from an allowlist and `X-Content-Type-Options: nosniff`.

### Seed / demo data
Clearly fictional demo profiles (marked "Demo profile" badge): ~30 artists, ~20 venues, 4 tours,
concentrated in VT/NH/MA/ME plus a handful in NY, PA, NC, CO, OR so radius search visibly works.
A demo user owns several profiles (`demo@pocketvenues.com`) so the multi-profile dashboard shows.
No real people, no real addresses (private address fields use obviously fake values).

## 3. Design (from research/design-patterns.md; follow it, sections 2-4 are binding)

Mood "a lit window in the evening": warm paper, Fraunces display + Figtree body (self-host woff2,
OFL, downloaded from Google Fonts into public/fonts; preload Fraunces 600), terracotta (clay) as the
single action color, plum = artist, pine = venue, marigold = passing through (background only, ink
text). Use the exact palette tokens, AA pairs, type scale, spacing, radius, focus ring and the
hash-generated SVG placeholder art (artist initials + ripples 1:1; venue dusk scenes by type with
string lights 4:3) from design-patterns.md section 2. Page layouts per section 3, mobile per
section 4.

Deviations (prototype scope, deliberate):
- No map in v1 (no map library or tile provider). "Show map" is omitted, not stubbed.
- No Saved/heart. No reviews. No chat threads (hellos only, see contact section).
- Onboarding: step 0 role choice (Play / Host / Both) at /welcome, then ONE sectioned form per
  profile with a live card preview beside it (desktop) / below it (mobile), not one question per screen.
- Profile switcher in the dashboard = visible avatar chips + "Add profile", per the doc.

Copy voice: plain, warm, short sentences, no hype, no em dashes or en dashes anywhere in UI copy
(use commas, periods, or "to" for ranges like "Nov 14 to 16"... ranges may use a plain hyphen in
compact chips: "Nov 14-16"). No exclamation marks in UI copy.

## 4. Gates (executed; exit code is the gate)
1. `node --test tests/` against `wrangler dev` with fresh local D1 (migrate + seed): auth flow,
   ownership (user B cannot edit/delete A's profile or tour), private address absent from every
   non-owner response, contact hidden when anonymous, radius search correctness, tour alert
   matching (in-radius yes, out-of-radius no, genre filter), XSS escaping, CSRF/Origin rejection,
   word limits, embed URL allowlist, rate limit.
2. Playwright smoke (desktop 1440 + mobile 390) over every page + axe-core: 0 violations.
3. Screenshots reviewed (design critique pass).
4. Deploy to workers.dev, remote D1 migrate + seed, rerun smoke against the preview URL.

## 5. Implementation layout (for the builder)

```
wrangler.jsonc            name pocket-venues, main src/index.js, assets ./public (binding ASSETS,
                          run_worker_first: true so the Worker routes HTML; static files under
                          /css /js /fonts /img served by ASSETS), d1 DB, send_email EMAIL,
                          triggers.crons ["0 13 * * *"], vars DEMO_MODE/SITE_URL/FROM_EMAIL/FROM_NAME,
                          observability on, compatibility_date 2026-09-08 + nodejs_compat
                          (match ~/Documents/scp-feedback/wrangler.jsonc conventions).
migrations/0001_init.sql  schema (D1 migrations dir)
scripts/build-places.py   (exists) -> data/places.csv
scripts/places-sql.py     data/places.csv -> seed/places.sql (multi-row INSERTs, batches of 500)
seed/demo.sql             fictional demo users/profiles/tours (generated by scripts/demo-seed.mjs
                          so place ids resolve by name+state)
src/index.js              router + fetch + scheduled handlers
src/lib/*.js              html (escaping tagged template), db, auth, csrf, geo, validate, embeds,
                          placeholder-art (SVG from name hash), email, alerts
src/views/*.js            layout + one module per page
public/css/app.css        design tokens + components (no framework)
public/js/*.js            progressive enhancement only (place autocomplete, filter sheet,
                          image resize->WebP upload, click-to-load embeds, live card preview)
public/fonts/             Fraunces + Figtree woff2 (OFL; include OFL.txt)
tests/*.test.mjs          node:test suites (run against BASE_URL, default http://127.0.0.1:8787)
tests/browser/smoke.py    Playwright + axe (axe from /home/mike/Documents/Wright/sites/zorp-portal/
                          node_modules/axe-core/axe.min.js, copied into tests/browser/vendor/)
scripts/dev-reset.sh      fresh local D1: delete .wrangler/state d1 dir by ABSOLUTE path, migrate, seed
README.md                 how to run, test, deploy; what's demo-only
```
