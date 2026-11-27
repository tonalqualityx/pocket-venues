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
| Photos | **R2** bucket `pocket-venues-photos` (binding `PHOTOS`), client-resized WebP (<= 1200px, <= 400 KB). The server rewrites every upload without metadata (EXIF/GPS/XMP/comments) and refuses anything that does not parse. Addressed by a random 128-bit key (also the R2 object key). `images.storage` is `'r2'` or `'d1'`; without the binding new photos fall back to D1 (base64 in `images.data`). See "Photos in R2" below. |
| Login email + touring alert email | `send_email` binding (Email Sending, keyless). Sender `no-reply@pocketvenues.com` until pocketvenues.com has an inbox, then `hello@` (Email Sending is enabled on the pocketvenues.com zone). `DEMO_MODE=true` on the preview, so nothing is sent there. |
| Digests | Cron Trigger, daily 13:00 UTC: touring alerts digest |
| Bot defence | Honeypot + min-fill-time on public forms, plus **Turnstile** on sign-in and invite creation (see below) |
| Geo | Census 2024 Gazetteer places + active county subdivisions -> `places` table (~40.8k US places, lat/lng). Default "near" = nearest place to `request.cf` lat/lng. |

**Zero npm dependencies.** Only wrangler (already installed globally) for dev/deploy. Tests use Node's
built-in `node:test` + `fetch`. Browser QA uses the existing Wright Playwright venv + axe-core file
already on disk. No Leaflet/maps in v1 (dependency + tile-provider cost); distance shown as text.

Environments:
- Local: `wrangler dev` + local D1.
- Preview: `https://pocket-venues.mike-837.workers.dev` (workers.dev, Indelible Inc. account
  837a694aa534ca841f0eb2a8fb59bf8a). The live landing page at pocketvenues.com is NOT touched.
  `SITE_URL` in `wrangler.jsonc` is the preview URL; local dev overrides it through `.dev.vars` (see `.dev.vars.example`).
  Origin checks accept exactly SITE_URL's origin.
- **Preview gate (ruling 2026-11-01):** when the Worker has a `PREVIEW_KEY` secret, EVERY request (pages, assets, APIs)
  except `/robots.txt` needs the cookie `pv_preview`, an HMAC (SHA-256, keyed with PREVIEW_KEY) of a fixed string. GET
  `/preview?key=<PREVIEW_KEY>` (constant-time compare) sets it (HttpOnly, Secure, SameSite=Lax, 30 days) and redirects to `/`.
  Without it: a small 401 page "This is a private preview." Every response carries `X-Robots-Tag: noindex, nofollow` and
  robots.txt disallows everything. DEMO_MODE on-screen sign-in links live behind the gate. No PREVIEW_KEY (local) = gate off.
  DEMO_MODE also shows a slim banner on every page: "Prototype. Everything here is made up. Please don't enter real details."
- Vars: `DEMO_MODE=true` on local + preview: sign-in link is shown on screen instead of emailed and
  NO email is sent (protects sender reputation; test addresses would bounce). Cron logs what it
  would send. `DEMO_MODE=false` = real email. Demo mode answers every email identically: an admin address
  without `DEMO_SHOW_ADMIN_LINK=true` gets a decoy link that looks live and never signs anyone in.

## 2. Product scope for the prototype

Free two-sided discovery. Hosts find artists near them; artists find spaces near them; touring
artists post "passing through" dates and venues on the route get alerted. NO booking, payments,
messaging, reviews, ticketing (per discovery doc). Contact happens off-platform.

### Accounts
- One user account (email only, passwordless magic link, 15 min single-use token, hashed at rest).
- Session cookie `pv_session`: 32 random bytes, stored hashed, HttpOnly, Secure, SameSite=Lax, 30 days.
- The "Sign me in" confirm page shows the address being signed in ("You are signing in as ..."), so a login-CSRF link is noticeable.
- The daily cron also deletes expired login tokens, expired sessions and old rate-limit rows.
- A user owns up to **5 artist profiles and 5 venue profiles** (enforced atomically in the INSERT) and may upload **20 photos per day**.
  Dashboard manages all of them.
- Email verified = signed in at least once via the link.
- **Trust line.** Under the name on every artist and venue page: "Email verified · Member since Nov 2026 · Invited by <name>" (`trustLine()` in `src/views/components.js`; the inviter comes from a subselect in `src/lib/queries.js`). Invited by is the inviter's display name, never an email, and is left out for founders (`users.invited_by` NULL), for an inviter with no display name or one saved as an email address, for a suspended inviter, and for an inviter whose profiles are all hidden by a moderator (`admin_hidden`), the same rule browse uses. Venue pages keep the town-only line.
- **Say hello bar.** On artist and venue pages a sticky bar at the foot of the page on phones (below 900 px) holds the name, the town and the page's own Say hello button (Sign in to say hello when signed out). It is hidden from 900 px up, where the page's contact button stays, sits above the signed-in tab bar, and is not shown to the profile's owner.
- **Dashboard checklist.** Each "Make it stronger" step links to the editor tab that holds its field (photo and bio: Basics; song, website or social: Music; a passing through tour: Shows, whose Passing through section links to the tour editor; access note and offers: The space; touring alerts: Touring alerts), done or not; the "N of M done" count sits above them.
- Phone verification: NOT in the prototype (SMS cost + vendor). Flagged for launch.
- **Invite-only signup (ruling 2026-11-01).** While signup is invite-only (the default), an account can only be created with an invite; admins can switch signup to open, or back, on `/admin/settings` with no deploy (stored in D1, who and when recorded); existing accounts
  sign in as always. Invited members can invite others. Contact stays by accepted hello (unchanged).
- A **Turnstile** check and **R2** photos are described in their own sections below.

### Invites
- Config: `INVITE_ONLY` ("true" in `wrangler.jsonc` and in local dev; the default mode only, used while no admin setting is stored: exactly "false" = open signup, anything else = invite-only; a stored admin setting wins and also fails closed unless exactly "false") and `INVITES_PER_MEMBER` ("5"; the default only, used while no admin setting is stored or when the stored value is missing or bad: an admin changes the live number, 0 to 20, on `/admin/settings`).
- Table `invites`: `code_hash` (sha256 hex of a 128-bit random code, unique; the code itself is never stored), `inviter_user_id`, `invitee_email`
  (informational, lowercased), `note` (<= 280, shown to the invitee), `created_at`, `expires_at` (30 days), `used_by_user_id`, `used_at`, `revoked_at`.
  `users.invited_by` (NULL for founders and seed accounts), `users.can_invite` (default 1), `users.last_seen_at` (migration 0005, admin members list), `login_tokens.invite_id`.
- `/join?code=` validates the code (unused, not withdrawn, not expired, inviter still `can_invite`). Valid: a welcome page naming the inviter
  ("A Pocket Venues member" if they have no name) and the note, with the sign-in form carrying the code. Anything else: one generic
  "This invite link does not work" page (410) that says only "used, expired or withdrawn".
- `POST /signin` with an address that has no account and no valid code creates no token and sends nothing, but answers like a real
  sign-in ("check your email"), so the form does not reveal who is a member. A line under it always says Pocket Venues is invite-only and
  points to the waitlist at pocketvenues.com. In DEMO_MODE, where the on-screen link already shows whether an account exists, an unknown
  address instead sees "That address does not have an account. Pocket Venues is invite-only for now."
- With a valid code the login token stores `invite_id`. At `POST /auth/verify`, if the email has no account, the invite is claimed atomically
  (`UPDATE ... WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now`, one winner) and the user is created with `invited_by`. If the claim
  fails nothing is created and the generic page shows. An existing account ignores the invite (it is not spent). Invites are single use and not
  bound to the email.
- Allowance: at most `INVITES_PER_MEMBER` invites that are waiting or used (withdrawn and expired-unused ones do not count), checked inside the
  INSERT. Admins have no allowance and no daily limit. A member with `can_invite = 0` sees "Inviting is paused on your account", cannot create
  invites, and their waiting invites stop working. Creation is limited to 10 per member per 24 hours on top of the allowance.
- `/invites` (members): "Invite someone" form (their email, optional note, Turnstile), the list (waiting / joined as <name> / expired / withdrawn),
  "N of 5 invites left", and Withdraw for waiting ones (POST, CSRF, owner only; another member's id is a 404). A new invite's link is shown once on
  screen with a copy button (script-enhanced) and, beside it, "This link works once and expires on <date>" (the invite's own `expires_at`, 30 days out); outside DEMO_MODE it is also emailed from `FROM_EMAIL`. The dashboard shows an "Invites left" tile and a welcome-card step for it (see the Dashboard entry).
- Admin: `/admin/invites` lists recent invites, who invited whom, a Pause/Allow inviting toggle per member (`POST /admin/users/:id/can-invite`) and
  Withdraw on any waiting invite (`POST /admin/invites/:id/revoke`).
- Seed: the demo account has two used invites (to seed users, whose own invitees make a small tree via `invited_by`) and one waiting invite.
  The waiting invite uses the public demo code `demo-invite-open-door-0001`, which only exists in a database loaded with `seed/demo.sql`.

### Turnstile
- `TURNSTILE_SITE_KEY` (var; empty = Turnstile off) and `TURNSTILE_SECRET` (secret). Local dev uses Cloudflare's documented always-pass test keys.
- Protected: `POST /signin` (including the invite variant) and `POST /invites`. The honeypot and minimum fill time stay, and run first.
- The page renders `<div class="cf-turnstile" data-sitekey data-action="signin|invite" ...>` and loads `api.js` from challenges.cloudflare.com on
  those pages only. No inline script. The CSP allows https://challenges.cloudflare.com in `script-src`, `frame-src` and `connect-src` and nothing else new.
- Server check (`src/lib/turnstile.js`): POST to siteverify with secret, response, `remoteip` and an idempotency key, 5 second timeout. Accepts only
  `success === true`, matching `action`, and (unless the site key is the test key) a `hostname` equal to SITE_URL's host. It fails closed: a missing token,
  a network error or a bad answer gives 422 and "We could not check that you are a person. Please try again."
- Turnstile needs JavaScript, so the protected forms carry a `<noscript>` note, and signing in without JavaScript fails politely when it is on.

### Photos in R2
- New uploads: after metadata stripping and validation, `PHOTOS.put(key, bytes, { httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" } })`;
  the `images` row keeps key, type and owner, `storage = 'r2'`, and an empty `data` (the column predates R2 and is NOT NULL). No binding (or an R2 error) = the old D1 path.
- `/photo/<key>` keeps the visibility rule and the same response headers, and streams from R2 when `storage = 'r2'`; a missing object is a 404.
- Removing or replacing a photo, or deleting a profile, deletes the R2 object too (awaited; failures are logged, never shown to the user).
- `/admin/photos` shows counts and `POST /admin/images/move-to-r2` moves the next 20 D1 photos to R2 and flips `storage`. Safe to repeat.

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

### Profile editors (plan 6.9)
One editor per profile, with tabs. **Artist:** Basics (name, town, photo, genres, bio, accent color, visibility), Music (lineup, set length, originals or covers, up to three tracks, website, social link), Shows (pay and smallest guarantee, travel radius, sound, power, place to stay, all ages), Contact. **Venue:** Basics (name, town, about, photo, visibility), The space (type, capacity, sound, offers, access note, private address), Shows (formats, pay, genres, all ages), Contact, Touring alerts (on, radius, genres, pause). Fields the plan did not name sit in the nearest tab: accent color and visibility in Basics, website and social link in Music, sound and power in Shows, the access note in The space. Medium is phase 3.
- **URLs.** Each tab is its own page, so tabs work without JavaScript: `GET /dashboard/artists/:id/edit` (Basics) and `?tab=music|shows|contact`; `GET /dashboard/venues/:id/edit` and `?tab=space|shows|contact|alerts`. An unknown tab, or a tab of the other kind, is a 404. The tab row is a `<nav aria-label="Profile sections">` of links with `aria-current="page"` on the open one. `POST /dashboard/{artists|venues}/:id/edit/:tab` saves one tab and comes back to it with `notice=saved`; an unknown tab is a 404.
- **Each tab saves on its own.** A tab has one reader that validates only its own fields and returns only its own columns; the UPDATE sets just those (column names are fixed in `src/routes/profiles.js`, never from the request). Other tabs' columns are never read, nulled or rewritten. Ownership stays in the SQL (`WHERE id = ? AND user_id = ?`, 404 for anyone else), and every save goes through `mutation()` (same-origin check, session, CSRF). An error shows the same tab with 422 and saves nothing. The old single-form `POST .../edit` still works: it saves only the tabs whose fields it carries (never the others) and redirects to the dashboard.
- **A new profile saves Basics first** (`POST /dashboard/{artists|venues}/new`, Basics fields only), then opens the next tab (`?tab=music` for an artist, `?tab=space` for a venue). Until then the other tabs show as locked text. The other tabs take their defaults, and the contact value starts as the account email (it is only revealed on an accepted hello; the Contact tab changes it). Extra tab fields sent with the create (old clients) are kept. The 5 profile cap and the atomic insert are unchanged.
- **Preview.** The live card sits to the right of the form from 1000 px up. On a phone, with JavaScript, it is behind a Preview button (`aria-expanded`); without JavaScript it shows below the form in its saved state. `public/js/preview.js` updates it as fields change (name, town, bio, genres, lineup, type, capacity, all ages), touching only fields on the open tab.
- **Public link.** Under the name field: `pocketvenues.com/a/<slug>` (venues `/v/`). On a new profile it follows the typed name. A saved profile's link never changes (old shares keep working), so on Basics, as soon as the typed name would give a different link, a note under it says "A new name keeps this link, so links you have shared still work." The link also shows under the heading on the other tabs.
- **Photo.** An Edit pill on the photo opens the file picker (a label for the real file input, so it works without JavaScript).
- **Touring alerts.** The tab holds `id="alerts"`. Every link that used to end in `#alerts` is now `/dashboard/venues/:id/edit?tab=alerts`; with JavaScript an old `...edit#alerts` bookmark is sent to that tab.
- **Owner's profile page.** Only the owner sees an Edit link beside each section (about, listen, good to know, contact, links; for venues also the facts, what we host, offers, access, address, touring alerts), each opening the matching tab.
- Tests: `tests/editor-tabs.test.mjs`; the smoke checks every tab of an artist and a venue with axe at 1440 and 390, the phone Preview button, the typed public link, the Edit pill, `#alerts`, and the tabs without JavaScript.

### Contact = connection requests (safety; replaces public contact fields)
Research (product-research.md section 5, design-patterns.md) is clear that public contact details are
the main safety and scraping risk. Ruling for the prototype (assumption, Mike can reverse): no
contact info is ever shown publicly or to signed-in strangers. Instead:
- A signed-in user picks one of their own profiles and sends a **hello** to another profile: a
  short note (20-800 chars) + optional proposed date window. Max 10 hellos per user per rolling day, enforced atomically
  (one conditional INSERT). Sending needs a **visible** from-profile (live, not hidden by the owner or a moderator).
  **Hellos are never deleted**: withdrawing sets status `withdrawn` (it still counts toward the cap and stays visible to
  an admin); deleting a profile closes its open hellos and keeps the rows.
- **Dashboard** (plan 6.2; `dashboardPage` in `src/routes/dashboard.js`, `dashboardWaiting` in `src/routes/hellos.js`). After "Hi <name>", top to bottom: (1) **Waiting for you**, the newest three pending hellos the member received (the inbox's Waiting set), each row with the other profile's art and name, an Artist or Venue chip, the note on one line, its age, a link to `/dashboard/hellos/:id`, and two buttons on the row, **Accept** (primary) and **Not this time**, then a **See all hellos** link; with none waiting the section is not shown. The buttons are forms posting to the existing `/dashboard/hellos/:id/accept` and `/decline` routes with the CSRF token, so Origin, CSRF and recipient-only ownership are the inbox's own. Accept lands on the hello page as before. Not this time from here also posts a hidden `back=dashboard`: `helloDecline` maps that key through the fixed allowlist `{dashboard: "/dashboard"}` and anything else, or no field, goes to `/dashboard/hellos` as before; the field is never a URL, so there is no open redirect. (2) A **tile row**: **New touring alerts** (unseen count, to `/dashboard/alerts`; only when the member owns a venue, the nav's rule) and **Invites left** (to `/invites`; only while invite-only is in force; the count, "No limit" for admins, or "Paused" with "Inviting is paused on your account"). (3) A **welcome card** ("Getting started") with next steps shown only until done, gone when none are left: make a profile (done once they own any artist or venue; with no profile it is the only step and carries the two buttons, "I play music" and "I have a room", so nothing repeats), add a photo (any profile has `image_id`), add a track or turn on touring alerts (any artist has embeds or any venue has `alerts_on`), invite someone (done once they have created an invite; left out when invites are not in force, inviting is paused on their account, or they have none left). (4) The profile chips and the profile panel as before (`?profile=` switching), then the Safety guide link. No charts or metrics. Tests: `tests/dashboard.test.mjs`.
- **Hellos inbox** (plan 6.3; `helloListPage` and `helloPage` in `src/routes/hellos.js`). `/dashboard/hellos` has four tabs with counts, chosen by `?tab=` (`waiting` is the default; the old `received` and any unknown value land on it): **Waiting** (pending hellos you received), **Accepted** (accepted, either direction), **Sent** (pending hellos you sent) and **Closed** (Not this time and Withdrawn, either direction). Each row links to the hello and carries no buttons: the other profile's art, its name, an Artist or Venue chip, the note on one line (cut short), the age ("2 days"), a status line (Waiting, Accepted, Not this time, Withdrawn) and a dot until opened. The dot shows for the recipient until `seen_at` is set, and for the sender on an accepted or declined hello until `sender_seen_at` is set. No bulk actions.
- **The hello page**, `GET /dashboard/hellos/:id`, is for the hello's sender and recipient only. Anyone else gets a 404: a signed-out visitor (the same page for every id, with a Sign in link that returns to the hello), and a signed-in member who is not a party or an id that does not exist (the same 404 page for both). It shows the full note, the date window, the other profile's card, and the actions: the recipient of a waiting hello gets **Accept** (primary) and **Not this time** beside it; the sender of a waiting hello gets **Withdraw**. A native `<details>` **More** menu holds **Report** and then **Block** (red, last); Block is offered to the recipient at any time and to the sender once accepted, the same rule the block route enforces. An **accepted** hello shows the contact reveal and the link to the safety guide there (and, when the pair is blocked or the other member is suspended, "no longer active" with no contact). The inbox no longer shows contact details. After Accept the person lands on the hello page; after Not this time or Block, on the inbox.
- **Seen.** Migration `0008_hello_seen.sql` adds `hellos.seen_at` (the recipient opened the hello page) and `hellos.sender_seen_at` (the sender opened an answered hello), plus an index on `(to_user_id, seen_at)`. Both are set by the GET of the hello page only when they are NULL, so reloading changes nothing, and the sender opening a hello never sets `seen_at`. Accept, Not this time and Block also set `seen_at` if it was empty. Hellos answered before the migration are marked seen.
- **The Hellos badge** (tab bar and desktop menu) counts hellos you received that are pending and not yet seen (`status = 'pending' AND seen_at IS NULL`). Opening a hello, or answering it, takes it off the count; hellos you sent never count. An accepted connection also has
  Block (for either person): it hides both contact reveals and, like any block, removes the pair from each other's alerts.
- **Email notices** (card 1.5, plan 6.6; `src/lib/notices.js`). When a hello arrives its recipient gets one email, and when a hello is accepted its sender gets one, each sent after the response (`waitUntil`). A notice holds only the two profile names (flattened to one line), a link to `/dashboard/hellos/:id` (which signs in first) and a link to turn it off; it never carries the note, an address, an email address or contact details. A second Accept click accepts nothing new and sends nothing. Each member's switches are `users.email_hellos` and `users.email_accepts` (migration `0009_notifications.sql`, on by default); a suspended member gets nothing. Hello and accept emails together are capped at **5 per member per rolling day**: the cap check and the `email_log` row are one conditional INSERT, so parallel hellos cannot all slip under it, and the extra notice is logged with mode `capped` and no body. With `DEMO_MODE=true` notices are logged to `email_log` (mode `demo`) and not sent. Tests: `tests/notifications.test.mjs`.
- **Account hub**, `/account` (plan 6.7). A flat list of rows, each opening one screen, so no page is long: **Name** (shows the current name, opens `/account/name`), **Email** (shown greyed with a dashed border, not a link, with "Write to us to change it"), **Notifications** (`/account/notifications`), **Blocked people** (`/account/blocked`, with a count) and **Sign out** (a CSRF-protected POST to `/signout`). Deleting the account and signing out of other devices are not built (plan 6.7). Signed out, every account page redirects to sign in; a suspended member has no session, so the same.
- **Name**, `/account/name`. The display name is `users.display_name`, the column `/welcome` sets, checked the same way (2 to 60 characters, required). `POST /account/name` (origin, session and CSRF checked) updates only the signed-in member's row and returns to `/account` with "Saved. Your name is updated." A bad name re-renders the form with a 422 and the error. The page escapes the name everywhere it shows.
- **Blocked people**, `/account/blocked`. Lists the people the member has blocked (`blocks.blocker_user_id` = the member), newest first, each with an **Unblock** button; with none, "You have not blocked anyone." `POST /account/blocked/:id/unblock` (origin, session and CSRF checked) runs `DELETE FROM blocks WHERE blocker_user_id = <session member> AND blocked_user_id = :id`. The blocker always comes from the session and nothing in the form is read, so a member can only remove their own blocks: forging another member's id or a `blocker_user_id` field removes nothing, and a block someone else made against them is untouched. A bad id is a 404; unblocking someone not blocked changes nothing and shows no notice. Tests: `tests/account.test.mjs`.
- **Notification settings**, `/account/notifications` (plan 6.6). Three titled switches (checkboxes with `role="switch"`), one sentence each: "Email me when someone says hello", "Email me when someone accepts my hello", "Send my touring alerts digest", saved together by `POST /account/notifications`. Under them, one block per venue (`#venue-<id>`) with touring alerts on or off, radius, genres (in a disclosure) and pause: the venue editor's fields, read the same way, saved by `POST /account/notifications/venues/:id` (owner only, 404 otherwise) and reconciled with `computeAlerts` at once. A member with no venue gets a line pointing to listing a space. Both routes are POST only with the usual origin, CSRF and session checks; signed out, the page redirects to sign in.
- **Accept** reveals each side's profile contact method + value to the other (only to them, only
  for that connection). Not this time = sender sees "Not this time" with no reason. Block = sender
  can never send to any of that user's profiles again, and recipient never sees them in alerts.
- No chat threads in v1. After accept, people talk off-platform. The accept screen links to /safety.
- Blocks are symmetric for alerts (either side blocking excludes the pair from the feed, alert rows and the digest). Hellos stay one way.
- Anonymous visitors see "Sign in to say hello". Unaccepted senders never see the contact value.
- Public pages show city-level location only; distances rounded to whole miles; we never geocode
  street addresses. Venue pages carry the line "Exact address is shared only after you both agree."

### Passing through (touring)
An artist profile can have tours: title, notes (<= 500 chars, e.g. draw, ask, what they need), and
2-30 stops, each stop = place + date window (from/to) + "flexible" flag. Only future stops show.
**Stop dates are validated as real calendar dates: from today up to 18 months ahead, end on or after start, a window of at most 14 days.
A stop whose end date has passed is read-only in the editor and cannot be changed or dropped.** Date formatting is defensive: it never throws and never prints "undefined".
- **Tour editor in three steps** (plan 6.13; `tourEditor`, `routeRow` and `datesRow` in `src/views/forms.js`, `stepFlow` in `src/routes/tours.js`, scripts `public/js/tour-form.js` and `public/js/range-picker.js`). **Route** (the tour name, who is playing, and the stops as town chips in order: a number, "Town, ST", Move up, Move down and Remove, each button named for its town; a town is added with the places autocomplete and an Add button), **Dates** (one block per stop, headed by its town: a month calendar where the first click sets the start, the second the end and the days draw as one continuous pill, with days before today, past 18 months, or more than 14 days after the start disabled, and a confirm button that states the result, "Set Nov 14 to 16", "Set Nov 30 to Dec 2", "Set Dec 30, 2026 to Jan 2, 2027", or "Set Nov 14" for one day; the stop's "Dates are flexible" box sits under it) and **What you need** (draw, lineup, set length, pay, needs, notes for hosts, and for an existing tour Visibility). Every day is a real button with a full-date `aria-label` and `aria-pressed`, and the month heading is announced. Each upcoming chip also has Change town (the label becomes a labelled town input with the places list; Enter or Save keeps it, Escape or Cancel does not), which changes the town in place and keeps the stop's id, dates and flexible flag. The editor lists stops in the saved route order (`position`), while the public tour page and alerts keep date order (`stopsForTour` takes `byPosition`). Without JavaScript the chips are the town text inputs plus "Add another town", and the calendar is the From and To date inputs. A stop that has passed is a read-only chip or line on every step and is never changed or dropped. No data-model change: a tour is written only by the existing full validation (`parseTour`), so a half-made tour never reaches the database, a public page, search or an alert.
  One form payload is carried across steps. Every step page is one `<form>` posting to the existing `POST /dashboard/tours/new` and `POST /dashboard/tours/:id/edit`; the fields of the steps not on screen ride along as hidden inputs with the same names (`nstops`, `s{i}_id|place|from|to|flex`, `title`, `notes`, `draw`, `ask_*`, `needs`, `status`, `artist`), plus `step` (the step on screen) and the pressed button `go` = `next`, `back`, `route`, `dates`, `needs` or `save`. Moving between steps writes nothing: moving forward validates only the step being left (Route: tour name, 2 to 30 stops, each town resolves; Dates: every stop's dates by the rules above; What you need: the notes length) and an error re-renders that step with 422; moving back is never blocked. `go=route` on the Route step is "Add another town" (one more empty row, up to 30). `go=save`, or a post with no `go` at all (older clients and tests), runs the full `parseTour` and writes exactly as before; an error shows the step that holds the first error (422). A new tour opens on Route and ends on What you need with "Post my tour"; an existing tour opens on Route, `?step=dates` and `?step=needs` open those steps, and every step has "Save tour". The step nav at the top ("1 Route", "2 Dates", "3 What you need", `aria-current="step"`) is a row of submit buttons so edits carry. The old "Save and add more stops" button and `?rows=` are gone (`?rows=` is ignored). Tests: `tests/tour-editor.test.mjs`; the smoke checks each step at 1440 and 390 with axe, and the range picker with a range chosen.
- Public `/passing-through`: upcoming stops, filterable by near + radius + date window + genre.
- Alerts are reconciled (not just inserted) whenever a tour, a venue (alerts toggled, place, radius, genre filter, pause,
  visibility) or an artist's visibility changes: every venue with touring alerts on and not paused, whose place is within its
  alert radius of a stop, and (if the venue set a genre filter) sharing a genre, has a `tour_alerts` row (unique venue+stop).
  Existing rows are updated in place (so dismissed stays dismissed, emailed stays emailed); stale unanswered rows are deleted;
  only genuinely new matches insert. The feed itself also requires alerts on, not paused, and visible profiles.
- Venue owner's dashboard shows an alerts feed (grouped by week) with unseen count badge in the nav. While one of the member's venues has alerts off, a **set-up card** sits at the top of the feed, "Get told when artists pass near you", with one button to that venue's block on `/account/notifications` and a Dismiss button (`POST /dashboard/alerts/setup-card/dismiss`, which sets `users.alerts_card_dismissed_at`; it does not come back). Each alert-on venue's Settings link also goes to its block there.
  **One card per artist tour**, with the stops near the owner's space(s) listed inside ("Near <stop city> · Nov 14-16 · 20 mi from
  <venue>"), one **Interested** (opens the hello composer prefilled from the earliest nearby stop's venue and dates) and one
  **Not this time** (dismisses the whole card). 20 cards at a time with "Show more". Per-artist mute; "pause alerts" toggle on the venue.
  The home page's "Passing through soon" shows one card per artist (soonest stop, "and N more stops"), up to three artists.
- Tour fields also include: expected draw (I bring ~0-10 / 10-25 / 25+ people / not sure), the ask
  (lineup, set length, pay expectation default from the artist profile), and needs (floor space,
  a bed, a meal, PA, none).
- Alerts never include host names or addresses; artist sees nothing about which venues were alerted.
- Daily cron emails each venue owner a digest of unemailed alerts (DEMO_MODE: log only), skipping owners who turned the digest off (`users.email_digest = 0`); their alerts stay unemailed, so turning it back on sends the ones still ahead. The subject is one plain sentence naming the count of artists and the space: "2 artists are passing near The Back Room this week" (two spaces are both named, three or more read "A and 2 other spaces"; "this week" only when every stop starts within seven days). The footer links to `/account/notifications`. Rows are claimed first
  (`UPDATE ... SET emailed_at WHERE emailed_at IS NULL ... RETURNING`) and only claimed rows are sent, so overlapping runs never double send.

### Browse / search
`/artists` and `/venues`: near (place autocomplete, `/api/places?q=`), radius (10/25/50/100/250 mi,
default 50), genre multi-select, plus side-specific filters (artists: lineup, payment, all-ages,
touring; venues: type, capacity, sound level, offers stay/food, payment). Sort by distance. Paged,
24 per page. Bounding-box prefilter in SQL, haversine in JS. Results are cards; filters are a GET
form (works without JS; JS enhances with autosubmit on desktop and a bottom sheet on phones).
- **Browse controls** (card "search summary, filter chips, filter sheet and date presets", plan 6.11 without the map; code `src/routes/browse.js`, script `public/js/browse.js`, styles under "browse" and the sheet in `public/css/app.css`). The same three pages (`/venues`, `/artists`, `/passing-through`) share them. The query string is unchanged (`near`, `radius`, `genre`, `type`, `lineup`, `stay`, `all_ages`, `from`, `to` and the rest), so every shared link still works; nothing new is required.
  - **Search summary.** One line above the chips, "Venues near Burlington, VT · 50 mi" (Artists, Passing through), that opens the place and radius editor. It is a `<details>` inside the form, so it opens without JS (open by default, so a page without the script shows the editor). With the script it is folded to its one line on phones and desktop alike, focus goes to the place field when it opens, Escape folds it again, and it stays open when the place was not found.
  - **Quick chips.** A row that scrolls sideways, each chip at least 44 px high. Venues: Genre, Kind of space (the `type` filter), All ages, A place to stay (the `stay` filter, "offers stay"). Artists: Genre, Lineup, All ages, Passing through soon (`touring`). Passing through: This weekend, Next 30 days, Pick dates, Genre. A first Filters chip (phones only, with the number of filters on) opens the sheet. All ages, A place to stay and Passing through soon are links that flip just that filter and keep the rest, so they work without JS; Genre, Kind of space and Lineup link to that group in the full filters and the script opens the sheet at that group. A chip whose filter is set is filled (pine, with a check mark) and carries `aria-current="true"`; Genre and the single value groups also show the choice in their label ("Genre: Folk", "Genres: 2", "Barn").
  - **Bottom sheet.** Below 900 px (the same breakpoint as the tab bar and header) the script moves the full filters into a modal `<dialog>` docked to the bottom of the screen, labelled "Filters": focus moves in, Escape or the close button or a tap on the backdrop closes it, focus returns to the chip that opened it, the page behind does not scroll. At 900 px and up there is no sheet: the filters are the side form, with autosubmit as before. Without JS the filters are the same open GET form with a "Show results" button.
  - **Count on the button.** The sheet's button reads "Show 12 venues", "Show 1 venue", "Show 3 artists", "Show 5 stops"; with no matches it reads "No venues match" and is disabled (Clear filters stays beside it). It starts as the page's own count and updates about 200 ms after each change in the sheet from `GET /api/count?kind=venues|artists|passing&<the form's query>`, which answers `{"count": N}` (400 for any other kind). That endpoint reads the place, radius and filters with the same functions the pages use and runs the same search (`searchVenues`, `searchArtists`, `searchStops`), so the number is the number of results the page shows. Tests: `tests/browse-sheet.test.mjs` (the count against the headline and the real card count across all pages, for many filter combinations on both sides and for passing through); the Playwright smoke opens the sheet at 390 px with axe.
  - **Passing through date pills.** This weekend and Next 30 days come first and are links that set `from` and `to` (the same two parameters a custom window uses); pressing a pill that is on clears the window. Pick dates opens the full filters at the existing From and To inputs (the custom range) and is filled, as "Custom dates", when a window is set that is neither preset. **This weekend** is Friday to Sunday in US Eastern time: from Monday to Thursday it is the coming Friday through that Sunday; on Friday it is today through Sunday; on Saturday, today through Sunday; on Sunday, just today. **Next 30 days** is today through the day 30 days from today. A stop shows when its dates overlap the window.

### Trust & safety (MVP-proportionate)
- Report button on every profile, tour and hello -> `reports` table (reason enum + details); signed-in
  only, **10 reports per person per day**. Only visible targets can be reported (hidden ones are 404, never named); a hello
  only by someone in it. Each report stores a **snapshot** (the hello note and sender profile, or the profile/tour as reported).
  **Reports queue** (card 1.9, plan 6.19; code `src/routes/adminreports.js`, migration `0007_reports_queue.sql`). `/admin/reports` (users with is_admin; everyone else 404) has two tabs, Open (newest first) and Resolved (most recently resolved first), 25 per page, `?tab=resolved`. Each report shows the target and the reason as a pill with a one-line gloss (`REPORT_GLOSS` in `src/lib/options.js`), the reporter (linked to their member page), the time (UTC), what the reporter wrote and the snapshot. An open report has one menu, "Take action": Dismiss, Hide this profile (or tour; artist, venue and tour reports), Hide the sender's profile (hello reports), and Suspend the member (the owner of the reported thing, or a hello's sender; not offered for yourself or someone already suspended), with the riskiest last. One endpoint, `POST /admin/reports/:id/act` (`action` plus `note`), with the usual origin and CSRF checks. The note is **required** (up to 500 characters, checked on the server): without one, or without an action, the report comes back with the error (422) and nothing changes; an action that does not apply to that report is a 400. The note is the admin's own and is what the action log shows (`report_dismissed`, `profile_hidden`, `sender_hidden`, or `member_suspended`, whose reason is the note). Hide profile and hide sender set `admin_hidden = 1`; hide sender also pauses the sender's inviting; suspend is the normal member suspension (profiles and tours get `admin_hidden = 2`, so restoring clears only those). A resolved report records `resolved_at`, `resolved_by`, `resolution` (`hide_profile`, `hide_sender`, `suspend`, `dismiss`) and `resolution_note`, and shows "what was done by whom" with the note and time. A report resolved by another admin in the meantime redirects with a notice and changes nothing. Migration 0007 fills those columns for reports already resolved when the action log holds the matching row (a dismissal logged against the report, or a hide whose note reads "From report N: ..."), so the Resolved tab shows what was done and by whom for them too; a report with no matching log row (resolved before the action log existed) shows only "Resolved" and the time.
- **Email log** (card 1.9, plan 6.20; `src/routes/adminemail.js`). `/admin/email` (admin only, 404 for others) lists the last 100 rows of `email_log`, newest first: when (UTC), kind (Sign-in, Invite, Hello, Accepted, Digest, Test), the recipient with the middle hidden (`d***a@e***.com`), and the result (Sent, Logged only in demo mode, Failed, Not sent because there is no account for that address, or Not sent because the member reached the daily limit of hello emails). It never shows a full address, a subject or a body. **Send a test email to me** (`POST /admin/email/test`, origin and CSRF checked) sends one fixed message, "Pocket Venues test email", to the signed-in admin's own address only, **really sent even when `DEMO_MODE` is true** (`sendEmail(..., { force: true })`), logged with kind `test` and no body. The route reads no recipient from the request: any `to`, `recipient`, `email` or similar field is ignored. A notice says whether it was sent; the log row says `sent` or `failed`.
- `/safety` guide: for hosts (bring a friend for first meetings, meet in public first, don't share
  your address until you've talked, trust your gut) and artists (tell someone where you're going,
  share the address with a friend, don't pay to play, confirm in writing). Link from every contact
  reveal.
- Minors: accounts are 18+ (checkbox at first sign-in); "all-ages friendly" flags for shows.
- Licensing/insurance: short plain-language FAQ on `/faq` with "not legal advice" and links
  (filled from product-research.md).
- **Suspend and restore a member** (card 1.7, plan 7.3). `/admin/members/:id` has Suspend, which goes to `GET /admin/members/:id/suspend`: a confirm page that lists what changes and needs a reason (required, up to 500 characters). Only that page's form (`POST /admin/users/:id/suspend` with `confirm=1`) suspends; without `confirm` it shows the confirm page and changes nothing, and an empty reason is a 422. An admin can never suspend their own account (403, and the member page says so). Suspending sets `users.suspended_at`, `suspended_reason`, `suspended_by` and `can_invite = 0` (migration 0006) and, in one batch: deletes their sessions; spends their unused sign-in links; hides their artists, venues and tours with `admin_hidden = 2` (every public query already hides any nonzero value, so they leave public pages, search, passing through, alerts and the digest, and their alerts are reconciled at once); withdraws every pending hello sent by or to them; withdraws their waiting invites. Accepted connections are kept and read "This connection is no longer active" to the other person, with contact details hidden, while they are suspended. Sign-in answers a suspended address exactly like one with no account: while invite-only, the no-invite answer (a decoy token, no link, the same page); while signup is open, the usual "check your email" answer with nothing sent, and in demo mode a decoy link that looks live and never signs in, the same page a stranger gets. `loadSession` ignores a suspended member's session, and `POST /auth/verify` refuses one. Nothing is deleted. **Restore** (`POST /admin/users/:id/restore`, optional note) clears the three columns and sets `admin_hidden` back to 0 only where it is 2, so a moderator's own hide stays; it reconciles alerts again. Inviting stays paused until an admin allows it after restoring: while a member is suspended their page shows no Allow inviting, and `POST /admin/users/:id/can-invite` with `value=1` refuses (notice `suspended_no_invite`, nothing changes). Withdrawn hellos and invites stay withdrawn. Code: `src/lib/suspend.js`. Tests: `tests/suspend.test.mjs`.
- **Admin action log** (plan 6.21). Every admin action writes one `admin_log` row (admin, action, target type and id, note, time): suspend and restore (the note is the reason or the restore note), pause or allow inviting (only when it changes), pause a whole branch, make or withdraw an invite as an admin (on `/invites` or `/admin/invites`), change a setting (the note names the setting and the new value), move photos to R2, and the reports actions hide profile, hide sender, suspend and dismiss (the note is the admin's own required note from the reports queue). `GET /admin/log` lists it newest first, 50 per page, read only: who, what (with a link to the member, profile or tour), the note and the time. Actions and their wording are `ADMIN_ACTIONS` in `src/lib/adminlog.js`.
- Signup is invite-only (Mike, 2026-11-01: "Invite only to start. And what id like to do is invited users can also invite users"). See Accounts and Invites. An admin can switch invite-only or open on `/admin/settings` (stored in D1); the `INVITE_ONLY` var is the default when no stored setting exists.

### Signed-in navigation
Visitors who are not signed in see the header and phone menu exactly as before (Sign in link, hamburger with the public links); none of the member navigation is rendered for them. For a signed-in member, `page()` in `src/views/layout.js` counts, once per request with one query, their venues and artist profiles (any row they own, hidden or not), plus the unread waiting hellos (pending, received, `seen_at` empty) and unseen alerts it already read.
- **Phone, below 900 px:** a fixed bottom tab bar (`nav.tabbar`, `aria-label="You"`, safe-area aware, tabs at least 44 px tall) with an icon and a visible label per tab: Home (`/dashboard`, current only on exactly that path), Find, Hellos (`/dashboard/hellos`), Alerts (`/dashboard/alerts`) and Me. Find goes to `/artists` when the member owns a venue and no artist profile, otherwise to `/venues`, and is current on `/venues`, `/artists`, `/passing-through` and their subpaths. Alerts shows only to members who own a venue, so everyone else has four tabs. Hellos and Alerts carry a count badge (visible number hidden from screen readers, plus "3 waiting" or "2 new" as screen reader text); no badge at zero. The current tab has a pill and `aria-current="page"`. Me is a `<details>` disclosure whose panel opens above the bar with Saved, Invites, Account (`/account`), Notifications (`/account/notifications`), Admin (admins only) and Sign out; it is current on `/saved`, `/invites`, `/account` and `/admin` paths (the Account link is current on `/account`, `/account/name` and `/account/blocked`, Notifications on its own page). Saved (`/saved`) is the first link in the Me panel and is current on `/saved`. The page gets bottom room so the footer is never hidden, and the profile pages' Say hello bar (`.sticky-bar`) sits above the tab bar.
- **Phone header, signed in:** the brand and the hamburger only. The menu keeps the public links (Find a venue, Find an artist, Passing through, Safety); the Dashboard button, Alerts, Hellos and Sign out are not there because the bar covers them.
- **Desktop, 900 px and up:** the main links as before, then Hellos and Alerts (Alerts only for venue owners) with the same badges, the Dashboard button, and a Me menu (a `<details>` disclosure, no JavaScript needed) holding Saved, Invites, Account, Notifications, Admin (admins only) and Sign out. The separate Sign out button is gone.
- `public/js/app.js` only adds closing a Me menu on an outside click, on Escape (focus goes back to the button) or when a link is chosen. Tests: `tests/nav.test.mjs`; the smoke checks the bar at 390 and 1440 and the Me menus with axe.

### Saved (plan 6.14; `src/routes/saved.js`, `src/lib/saves.js`, migration `0010_saves.sql`)
- **What it is.** A signed-in member saves artists and spaces with a heart and sees them on the private `/saved` page. Saving is private: nobody is told, and no email, count, notice, alert or notification is written or shown to anyone, the saved profile's owner included. Only the `saves` table changes.
- **Table.** `saves (user_id, target_type, target_id, created_at)`, primary key `(user_id, target_type, target_id)`, `target_type` CHECK in `('artist','venue')`, `user_id` references `users` ON DELETE CASCADE, index `(user_id, target_type, created_at)`. `target_id` has no foreign key (two tables); deleting a profile deletes the saves that point at it, in the same batch. Additive migration, nothing dropped.
- **The heart** (`heartButton()` in `src/views/components.js`). A submit button with `aria-pressed`, named "Save <name>" or "Remove <name> from saved", at least 44 px, filled clay-dark when saved. It belongs to one shared form (`<form id="save-form" method="post" action="/save">`, drawn once per page by the layout for signed-in members, holding the CSRF token and a `return` path) through the `form` attribute, so it also works inside the browse filter form where a nested form would be dropped. It posts `save=<type>:<id>` or `remove=<type>:<id>`. Without JavaScript the post redirects back. `public/js/app.js` saves in place with `fetch` (`Accept: application/json`) and falls back to the normal post on any failure. No inline script or style. Signed-out visitors get no heart and no form. A member gets no heart on their own profiles. The heart is on browse cards (`/artists`, `/venues`, the home page's recent rail, the hello page card), on artist and venue pages (beside Say hello from 900 px up) and in the phone Say hello bar next to Say hello. A page loads the member's saved state for all its cards in one query (`savedFor`).
- **`POST /save`.** `mutation()` rules: Origin exactly the site's, session required (401 signed out), per-session CSRF token, form body at most 64 KB in any encoding, multipart included, and counted as it streams (no Content-Length is a 411, too big a 413). Exactly one of `save` or `remove` with a value matching `artist:<n>` or `venue:<n>` (neither or both is a 400; a malformed value is a 404). The member is always the session's user. Save is `INSERT OR IGNORE`, so twice is one row. Saving one's own profile is a 400. Remove deletes only the member's own row and works on any target. Answers 303 to `return` when it is a plain local path (`safeNext`: starts with a single `/`, no `//`, no backslash, no control characters, at most 300 characters), otherwise `/saved`; or `{"saved": true|false}` when asked with `Accept: application/json`. GET `/save` is a 405.
- **Visibility.** Saving needs the same conditions as browse: `status = 'active'` and `admin_hidden = 0` (a moderator hide is 1, a suspended owner 2). A profile that fails them answers 404 and is never named. `/saved` joins back to the profiles with the same conditions, so a saved profile that is hidden, a draft or owned by a suspended member drops out and returns if shown again; its row is kept. Blocks are not applied, as in browse.
- **`/saved`.** `requireUser`: signed out redirects to `/signin?next=`. Two tabs, Artists and Spaces (`?tab=artists|spaces`, default and unknown value artists), each with a count of visible saves, listing the browse cards (with pressed hearts) newest save first, 24 per page. An empty tab says "No saved artists yet" or "No saved spaces yet" with one link to browse. `noindex`. Tests: `tests/saved.test.mjs`; the smoke saves an artist and a space through the real hearts at 1440 and 390, checks `/saved` and the bar heart with axe, and the no-JS path.

### Onboarding (plan 6.10; `src/routes/onboarding.js`, `src/views/onboarding.js`, migration `0011_onboarding.sql`)
- **Welcome.** `/welcome` asks the display name (2 to 60 characters), "What brings you here?" as a radio list of three cards (**I play**, **I host**, **Both**, stored in `users.role_pref`) and the 18+ checkbox (required). It is open until the member is onboarded, then redirects to `/dashboard`; a Both member whose artist profile is live and who has no space yet can still open it (Back from the first venue step), and Continue then goes to `/welcome/venue`, never to a second artist profile. `POST /welcome` (`mutation()` without the 18+ check, so it can set it) goes to `/welcome/artist` (I play, Both) or `/welcome/venue` (I host).
- **One question per screen.** A centered card with progress dots ("Step N of 7": About you, then six steps; the current dot has `aria-current="step"`), Back on the left and Continue on the right. **Artist:** name and town; genres as tap-to-pick chips (1 to 5); one track link or Skip; a photo or Skip ("we will make you a placeholder"); a preview of the search card; the safety step. **Venue:** name and town; type and capacity; sound and what you offer; a photo or Skip; the preview; the safety step. The fields are the editor's components (`placeField`, `choiceGroup`, `selectField`, `photoEdit`, the cards) with the editor's rules (town must resolve, genres 1 to 5, the track through `parseEmbed`, photos through `saveImage`).
- **URLs.** `GET|POST /welcome/{artist|venue}` is the name step; the POST makes the profile as a **draft** (the 5 per kind cap and the atomic insert apply; every other column takes the editor's defaults and the contact value starts as the account email) and goes to the next step. `GET /welcome/{artist|venue}` with a draft already there resumes it. `GET|POST /welcome/{artist|venue}/:id/{step}` (artist steps `name genres track photo preview safety`, venue `name space sound photo preview safety`): each POST saves only its own columns on the draft and goes to the next step. Ownership is in the SQL (404 for anyone else, an unknown kind or step, and a POST to `preview`); a profile that is no longer a draft redirects to its dashboard panel. Every POST goes through `mutation()`.
- **Draft.** `artists.status` and `venues.status` take a third value, `draft`. Every public query already lists only `status = 'active'` and `admin_hidden = 0`, so a draft is seen by its owner alone: public pages, browse and search, `/api/count`, passing through, tour pages, touring alerts (as artist or venue), the digest, hellos (to or from) and Saved all leave it out, and its photo is served only to the owner. The admin member pages leave drafts out of the profile list and the profile count until they are published. The owner's own page and dashboard say "draft"; the dashboard's show or hide button becomes "Finish and publish", the hide route sends a draft to the safety step instead of publishing it, and the editor's Basics tab shows a note in place of the visibility choice and never publishes a draft.
- **Safety step.** Four lines from `/safety` (the lists live in `src/lib/safety.js`, which `/safety` renders too; artists get the "If you play" lines, venues the "If you host" lines), a link to the whole guide, and the checkbox "I have read these and will keep them in mind". **Publish and continue** without it is a 422 and publishes nothing. With it the draft becomes `active` (`WHERE status = 'draft'`), alerts are recomputed and `users.onboarded_at` is set once. An artist with no genre is sent back to the genres step.
- **Both.** After the artist profile publishes, a Both member goes to `/welcome/venue?notice=artist_live` ("Your artist profile is live. Now tell us about your space.") unless they already have a venue.
- **You're in.** `/welcome/done` names what is live and offers three next things: Look around (`/venues`, or `/artists` for a host only), Invite someone (`/invites`) and Set up alerts (the venue's Touring alerts tab, or `/account/notifications` for an artist only), then a link to the dashboard.
- **Onboarded.** `users.onboarded_at` is set by the first publish, or by making a profile in the full editor. Signing in goes to `/welcome` until it is set. Migration `0011_onboarding.sql` adds the column and marks every member who had already confirmed 18+ as onboarded. The full editor (`/dashboard/artists/new`, `/dashboard/venues/new`) still makes live profiles for members adding another one.
- Tests: `tests/onboarding.test.mjs` (every step, Back, Continue and Skip, errors, ownership, the Both path, a draft never public, in search, in alerts, in a hello or in a digest, and the migration); the smoke walks every step of both paths with axe at 1440 and 390.

### Pages
`/` home · `/artists` · `/venues` · `/a/:slug` · `/v/:slug` · `/passing-through` · `/t/:id` tour ·
`/signin` · `/auth/verify?token=` · `/welcome` (first sign-in: name, role and 18+) · `/welcome/{artist|venue}` · `/welcome/{artist|venue}/:id/{step}` · `/welcome/done` ·
`/dashboard` · `/dashboard/artists/new|:id/edit` · `/dashboard/venues/new|:id/edit` ·
`/dashboard/tours/new?artist=|:id/edit` (`?step=route|dates|needs`) · `/dashboard/alerts` · `/dashboard/hellos` (`?tab=waiting|accepted|sent|closed`) · `/dashboard/hellos/:id` ·
`/hello/new?to=<a|v>:<slug>&from=` · `/saved` (`?tab=artists|spaces`) · `POST /save` · `/safety` · `/faq` · `/about` ·
`/join?code=` · `/invites` · `/account` · `/account/name` · `/account/blocked` · `/account/notifications` · `/search` · `/admin` · `/admin/members` · `/admin/members/:id` · `/admin/members/:id/suspend` · `/admin/log` · `/admin/reports` · `/admin/email` · `/admin/invites` · `/admin/photos` · `/admin/settings` · 404. Sign out = POST `/signout`.
`/search` is a redirect, not a page: GET answers 302 to `/artists` (`kind=artists`), `/passing-through` (`kind=passing`) or `/venues` (anything else, including no `kind`), carrying `near` (cut to 100 characters) and `radius` (cut to 4) when given; it is the target of the search pill's form.
`/admin` is the admin home: one row per admin page with a count (Members in total, Reports open, Invites waiting, Photos still in D1, Email log with how many emails were logged in the last 24 hours, Settings with how many settings there are and the current signup mode, Action log with how many actions it holds). Every other admin page opens with a link back to `/admin` and its own title. `/admin`, `/admin/members`, `/admin/members/:id`, `/admin/members/:id/suspend` and `/admin/log` answer **404** to signed-out visitors and non-admins (never 403 or a redirect), and 404 for an unknown member id.
`/admin/members` has one search box (GET `q`, name or email, bound LIKE parameters with `%` and `_` escaped, output escaped), the chips All, Suspended and Admins (GET `filter`; an unknown value means All), 50 per page. Columns: name, email, joined, last seen, profiles (artists plus venues), invited by, status (Suspended, Admin, Active or Inviting paused, from `suspended_at`, `is_admin` and `can_invite`). At 390 px wide the table shows only name, status and a chevron, and the whole row links to the member page. The Suspended chip lists members with `suspended_at` set (`SUSPENDED_SQL` in `src/routes/admin.js`).
`/admin/members/:id` shows the member, who invited them, whom they invited (up to 100), their profiles with links, reports against their profiles and tours (`reports` rows whose target is one of their artists, venues or tours; hello reports are not attributed to a member) and reports they filed, plus Pause or Allow inviting and Pause inviting for their whole branch. These post to the existing `POST /admin/users/:id/can-invite` and `/pause-tree`, which accept an optional `return` field: it is used only when it is a plain `/admin/...` path (letters, digits, `_`, `-`, `/`; no query, no `//`, no dot segments, no host), otherwise they redirect to `/admin/invites` as before. A suspended member's page shows when and by whom, the reason, and Restore; an active member's page shows Suspend (see Trust & safety).
`users.last_seen_at` (migration 0005) is set for a signed-in member by `touchLastSeen` on each page request, with one conditional UPDATE (`WHERE last_seen_at IS NULL OR last_seen_at < now minus 1 hour`), so it writes at most once an hour; it runs after the response through `ctx.waitUntil` when the platform gives one (tests: `tests/admin-members.test.mjs`).
`/admin/settings` is the admin-only page (403 for others) for values that change without a deploy, rendered from `SETTING_DEFS`. **Signup** is its own section at the top: a pill says "Invite-only" or "Open signup". While invite-only, opening sits behind a disclosure, "Let anyone make an account", that leads to `GET /admin/settings/open-signup`, a confirm page saying what changes (anyone with an email address can make an account, existing invites keep working, it can be switched back at any time). Only that page's form (it carries `confirm=1`) opens signup: `POST /admin/settings` with `invite_only=false` and no `confirm` shows the confirm page and saves nothing. Going back to invite-only is one click with no confirm. Below it, each setting is a titled row with one sentence and its control: **invites per member** (whole number 0 to 20), **default place** (the place autocomplete; must resolve to a known place, stored as its "Name, ST" label) and **start searches near the visitor** (On or Off). Invalid input saves nothing: a number or place shows an error on the page (422), an unknown key or choice is a plain 400. Under each setting is its change history (last 10: when, the value, who). POST saves and appends to `settings_log`. Each is read where its Worker variable used to be read: `inviteAllowance` / `invitesLeft` / `createInvite` (`src/lib/invites.js`) for invites per member, and `defaultPlace` (`src/lib/geo.js`) for default place and visitor location, all from the request's `ctx.settings`. A missing or bad stored value, or a failed settings read, falls back to the variable (`INVITES_PER_MEMBER`, `DEFAULT_PLACE`, `USE_CF_GEO`, which is off unless exactly "true"), and `invite_only` still fails closed to invite-only. 0 invites per member means members cannot invite; admins still can. Tests: `tests/settings.test.mjs`.

### Security requirements (gated by tests)
- Every mutating route is POST, requires session, checks ownership server-side, and checks `Origin`
  is exactly SITE_URL's origin (CSRF). Forms also carry a per-session CSRF token.
- Request bodies are counted while streaming: a POST without Content-Length (chunked) is refused (411), anything over the limit is
  refused (413) even if Content-Length lies. Photo forms may be 1.5 MB, every other form 64 KB.
- Bad percent-encoding in a path is a 404. Any other unexpected error is a friendly 500 page and a log line.
- All user text HTML-escaped by a single `html` tagged-template helper; no raw interpolation.
- Embed URLs: allowlist hosts, rebuilt into canonical embed URLs server-side; never echo arbitrary URL
  into an iframe src. Links get `rel="nofollow ugc noopener"`.
- Private address and owner email never leave the server except to the owner.
- CSP header: default-src 'self'; frame-src for the four embed hosts and challenges.cloudflare.com (Turnstile, also in script-src and connect-src); img-src 'self' data:; no inline
  script (use files in /js); style-src 'self' (+ fonts self-hosted).
- Rate limit sign-in requests per email and per IP (D1 counter, 5/15 min). Invite creation 10 per member per day.
- Image upload: accept only image/webp|jpeg|png <= 400 KB after client resize. The server strips metadata (JPEG: APP1-APP15 and COM
  dropped, JFIF kept; PNG: tEXt/zTXt/iTXt/eXIf/tIME dropped; WebP: EXIF and XMP chunks dropped, VP8X flags and RIFF size fixed),
  re-parses the result (CRCs, markers, chunk sizes) and refuses anything that fails. Photos are served at `/photo/<random 128-bit hex key>`
  only if attached to a visible profile or to the owner, with `Content-Type` from an allowlist and `X-Content-Type-Options: nosniff`.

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
- Saved and hearts are built (see Saved). No reviews. No chat threads (hellos only, see contact section).
- Onboarding follows design-patterns section 3 since plan 6.10: the role choice at /welcome, then one
  question per screen with a preview at the end and a safety step (see Onboarding above).
- Profile switcher in the dashboard = visible avatar chips + "Add profile", per the doc.

Copy voice: plain, warm, short sentences, no hype, no em dashes or en dashes anywhere in UI copy
(use commas, periods, or "to" for ranges like "Nov 14 to 16"... ranges may use a plain hyphen in
compact chips: "Nov 14-16"). No exclamation marks in UI copy.

## 4. Gates (executed; exit code is the gate)
0. **`bash scripts/qa.sh` runs the whole gate**: reset -> start dev -> smoke (screenshots, axe) -> node tests -> stop dev, in that order
   so screenshots show clean demo data, exiting nonzero on any failure. The preview-gate tests start their own second `wrangler dev`
   (own port and database, PREVIEW_KEY set) and stop it when they finish.
1. `node --test tests/` against `wrangler dev` with fresh local D1 (migrate + seed): auth flow,
   ownership (user B cannot edit/delete A's profile or tour), private address absent from every
   non-owner response, contact hidden when anonymous, radius search correctness, tour alert
   matching (in-radius yes, out-of-radius no, genre filter), XSS escaping, CSRF/Origin rejection,
   word limits, embed URL allowlist, rate limit.
2. Playwright smoke (desktop 1440 + mobile 390) over every page + axe-core: 0 violations, plus a real JPEG uploaded through the actual
   form that must render (naturalWidth > 0) on the card and the profile, a check that placeholder initials fit their tiles, and the signed-in navigation (tab bar visible and in view at 390, hidden at 1440, above the Say hello bar, desktop and phone Me menus open and axe clean), and the Say hello bar and trust line on an artist and a venue page (bar visible at 390, hidden at 1440, axe clean), and Saved (hearts toggle in place, `/saved` both tabs with real cards, the heart in the phone bar, the no-JavaScript post).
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
migrations/0001_init.sql  schema (D1 migrations dir; 0010_saves.sql adds `saves`, 0011_onboarding.sql adds `users.onboarded_at`)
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
