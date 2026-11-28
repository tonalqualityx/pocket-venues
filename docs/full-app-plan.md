# Pocket Venues: the full-application plan

Written 2026-11-25 for the Citadel project "Pocket Venues: the artist and venue app (side project)". Starts from `docs/inventory.md` (what exists) and `research/full-app-screens.md` plus `research/design-patterns.md` (sample screens). This file decides what the full app is, screen by screen, and how it gets built. The build cards are filed from it.

**The point.** The private preview already does the hard parts: invite-only accounts, profiles for artists and spaces, search by distance, the hello that reveals contact only when both sides agree, and touring alerts. What it lacks is the signed-in side a real app needs: a place to see what is waiting for you, an inbox, emails when someone says hello, account controls, and an admin section for running it. Phase 1 builds that. Phase 2 makes joining, editing and finding easier. Phase 3 adds a map and the last pieces. Everything stays free, gated and invite-only on the preview.

## 1. Ground rules for every card

- **Free for artists and venues.** Nothing in the build charges anyone, and nothing in it rules out paid options or merch later (Mike, 2026-11-24: "It's intended to be free."; plan card requirement 5). Section 9 says how room is left.
- **A feature needs a source.** Every feature below cites Mike's words, a Drive doc (Discovery, Technical Plan, Random Notes) or the Nov 1 spec (`SPEC.md`, which makes sections 2 to 4 of `research/design-patterns.md` binding). A feature with none is in section 4, "Not planned".
- **Out of scope everywhere:** spending money, contacting venues or artists, opening the app to the public (project notes). The preview stays behind its key and stays invite-only unless an admin flips the switch on purpose.
- **Same stack, same law.** One Cloudflare Worker, D1, server-rendered HTML, small vanilla JS, zero npm dependencies (SPEC section 1; Mike, 2026-11-01: "We won't do Wordpress." and Cloudflare "if possible"). No new package without the dependency bar in `~/.claude/CLAUDE.md`. The design tokens, type, copy voice (no dashes, no exclamation marks) and the security rules in SPEC carry over to every new screen.
- **The gate.** `bash scripts/qa.sh` exits 0 before any card closes (run through the memory guard). A new page joins the Playwright and axe smoke at 1440 and 390. A new mutating route gets the tests SPEC section "Security requirements" lists.
- **SPEC.md stays the source of truth for what is built.** Each card updates SPEC and README for what it changed.

## 2. Where the preview stands

Full detail in `docs/inventory.md` (as of 2026-11-25, before phase 1). In short: public browse, profiles, tours and passing-through alerts, hellos, invites, Turnstile, photos (D1 until R2 is on), reports, a preview gate and demo mode are built.

**Phase 1 is built** (2026-11-25 to 26, commits `e071076` to `c2b1de6`): signed-in navigation, the dashboard, the hellos inbox and hello page, hello and accept emails with the notification settings screen and the alerts set-up card, the account page with blocked people, and the admin home, members, settings, suspend and restore, action log, reports queue and email log.

**Phase 2 is built** (2026-11-26 to 27, commits `77eee1c` to `4e967a8`): the tabbed profile editors with a live preview, the search summary with filter chips, the phone filter sheet and date presets, the three-step tour editor, the trust line and the sticky Say hello bar, stepped onboarding with a safety step, Saved with hearts, and the hello safety line, report glosses and empty states. The gate is green on `4e967a8`: 310 tests and 276 page checks. Things a phase 3 card needs to know:

- Migrations `0001` to `0012` are all applied to the preview database (`0005` to `0012` on 2026-11-27, card 3.4). The next free number is `0013`.
- Draft profiles from onboarding are `status = 'draft'` and only the safety step publishes them. A suspended member's profiles and tours carry `admin_hidden = 2`. Every public list, the map included, keeps to `status = 'active'` and leaves out hidden and suspended members the way the browse queries in `src/lib/queries.js` do.
- The editor tabs are listed in `src/lib/tabs.js`; each tab is its own page (`?tab=music`) and saves through `POST /dashboard/{artists|venues}/:id/edit/:tab`, which writes only that tab's fields. Medium belongs on the artist Music tab.
- Browse's chips are links built in `src/routes/browse.js`; the sheet script is `public/js/browse.js`; the sheet's count comes from `GET /api/count`, which runs the same filters as the pages. The map pill and any new filter join that chip row and that count. The query string is the shareable state: a new filter is one more parameter, never a required one.
- A new profile starts with the account email as its private contact; the Contact tab changes it. A profile's public link never changes on rename.
- The browser smoke points the local default place at Fairbanks, AK for one check and puts Burlington, VT back afterwards; a smoke run killed midway leaves Fairbanks until the next reset.
- SPEC.md's short QA list (item 2) now names every empty state the smoke checks and points to `tests/empty-states.test.mjs` for the rest; README's deploy step 7 lists every migration, `0001` to `0012` (done in the design review, 3.3).
- `/admin/invites` shows "Paused while suspended" and no toggle for a suspended member (done in the design review, 3.3).
- Real email delivery on the preview is unproven; the admin test send is the way to prove it.
- The repo has no GitHub remote yet (card "Put the Pocket Venues repo on GitHub (private)").

**Phase 3 is built** up to the redeploy (2026-11-27): the browse map (`6ad4b44`, no migration), artist medium and its filter (`df34a6b`, migration `0012_medium.sql`) and the final design review (3.3, below). **The preview is redeployed** (card 3.4, 2026-11-27): migrations `0005` to `0012` applied, the full app running at the private preview address, still behind the preview key and invite-only, with the remote smoke green (250 page checks, 0 failures).

**What the final design review changed (card 3.3, 2026-11-27).** Every smoke screen was looked at at 1440 and 390 against design-patterns sections 2 to 4. Most of what was out of line came from one component's CSS reaching another, so the fixes are mostly scoping:
- The phone tab bar's rules no longer reach the page tabs (browse, hellos, saved): page tabs are the same underlined tabs at every width, 16px, and the Hellos counts no longer cover their labels.
- The admin member page's label list (`.member-facts`) no longer reaches the profile facts grid, so ROOM FOR, SOUND, PAY and AGES on venue pages and Good to know on artist pages sit label over value again.
- The dashboard's Getting started list has its own class (`.next-steps`), so the home page's numbered How it works steps line up again, and a long step link wraps beside its icon. The profile chips sit 24px below the card.
- An old rule that centered the hello composer's profile card is gone: the card lines up with the heading and form, with room under the heading, and the On tour tag is left off the compact card.
- Rows with no link inside (your invites, admin invites, admin reports) have their own padding instead of touching the card edge.
- Clay is the one action color: the pine buttons on venue screens (See alerts, View public page, Interested, Set up touring alerts, Save alerts, the alerts feed's empty state) and the marigold Post a tour buttons are clay `btn-primary` now. Marigold stays only as the passing through highlight: the home page's dusk band and the on-tour jump in an artist hero.
- Labels and chips are at least 14px (uppercase labels, chips, badges, the On tour tag, swatch names; the number badges, the phone tab bar labels and the "to" line in a tour date block stay smaller on purpose), fractional label sizes snap to the scale, and every hover shade is a named token, so no raw color sits in a rule outside the placeholder tiles.
- Phone fixes: the search summary shortens a long place and always shows the radius; a long button label wraps inside the screen (the admin member page was 481 px wide); the home page's three choices sit two above one; Account rows keep their arrow on the right; Notifications' Touring alerts heading matches Emails.
- Spacing: room under every admin page title and above its section headings, under the tour editor's title, and above the buttons on the 404, no access and error pages. Saved's title is the same size as the other list pages.
- Copy: the Passing through empty state no longer says new profiles are added every week.
- `/admin/invites` hides Allow inviting for a suspended member (`tests/design-review.test.mjs`), and the 401 private preview page joined the browser and accessibility smoke.

Left as built, on purpose: the profile editors and the hellos tabs scroll sideways on a phone when their tabs do not fit (the chip row pattern); the delete and suspend buttons stay dark red as the destructive action; venues are "spaces" in sentences and "Venues" in navigation, as before. Noted for later, not changed: towns close together overlap on the map at 250 miles, land outside the US is blank, and three demo artists with a medium other than music have music bios.

## 3. Every feature of the full app, with its source

Status: **built** (kept as is, or built in phase 1), **changes** (built, reworked in the phase named), **new** (phase named).

### Accounts and joining

| Feature | Status | Source |
|---|---|---|
| Email magic-link sign-in, sessions, 18+ checkbox, display name | built | SPEC "Accounts" |
| Invite-only signup; invited members invite others; 5 invites each | built | Mike, 2026-11-01: "Invite only to start. And what id like to do is invited users can also invite users"; Random Notes: "We could make the platform invite only to help foster built in trust?" |
| Turnstile on sign-in and invites | built | Mike, 2026-11-01: "Can you set up turnstile and R2?" |
| Stepped onboarding: role choice, then one question per screen per path, skippable photo, live preview at the end, safety guide step | built, phase 2 | SPEC section 3 (design-patterns section 3 "Onboarding" is binding; the prototype deviated to one form); Random Notes: safety resources ("bring 1 or 2 other people", "do not send money") |
| Account page: change display name, email shown, notification settings, blocked people with Unblock | built, phase 1 | SPEC "Accounts" (display name set at first sign-in; the dashboard manages the account) and "Contact" (Block, which had no way to see or undo before phase 1) |

### Profiles

| Feature | Status | Source |
|---|---|---|
| Artist and venue profiles with every SPEC field, up to 5 of each per account, placeholder art, accent color, click-to-load tracks | built | SPEC "Artist profile", "Venue (host space) profile"; Discovery (one account, multiple profiles) |
| Private street address, owner only | built | SPEC "Venue"; Discovery venue "Don't Want: strangers damaging property" |
| Tabbed profile editor with a live preview, public link shown, photo edit on the photo | built, phase 2 | SPEC section 3 ("one sectioned form per profile with a live card preview") |
| Trust line on profiles: Email verified, Member since, Invited by | built, phase 2 (Invited by is new) | SPEC "Accounts" (badges); Random Notes (invite-only for "built in trust"); Mike's invite ruling above |
| Completeness on the owner's profile cards ("3 of 5 done") | built, phase 2 (a checklist exists) | design-patterns section 3 "Account dashboard" (binding via SPEC) |
| Medium on artist profiles (music by default; comedy, theatre, spoken word, other) and a filter for it | new, phase 3 | Technical Plan: Artists "Medium? (music, theatrical, standup...)", marked "is this too much for MVP?" (the full app is past the MVP) |

### Finding each other

| Feature | Status | Source |
|---|---|---|
| Browse artists and venues by place and radius, side filters, nearest first | built | SPEC "Browse / search"; Mike, 2026-11-24: "allows artists and small venues to find each other" |
| Filter chips that scroll sideways, a filter sheet on phones with the result count on its button | built, phase 2 | SPEC "Browse / search" (off-canvas filter sheet on mobile); design-patterns sections 3 and 4 (binding) |
| Saved (heart) artists and venues, and a Saved list | built, phase 2 | design-patterns section 3 "Browse/search" and "Account dashboard" (binding; SPEC deferred it from the prototype only) |
| Map view on browse, town-level circles, no exact points | new, phase 3 | design-patterns section 3 "Browse/search" and section 4 (binding; SPEC deferred it because of a map library and tile cost, so it is drawn in-house, section 8) |
| Date presets on Passing through (This weekend, Next 30 days, Pick dates) | built, phase 2 | SPEC "Passing through" (date window filter); design-patterns section 3 |

### Contact (hellos)

| Feature | Status | Source |
|---|---|---|
| Hello from one of your profiles, Accept reveals contact both ways, Not this time, Block, one open hello per pair, 10 a day | built | SPEC "Contact = connection requests"; Mike, 2026-11-01: "1. I like your approach" |
| Hellos inbox with states, counts, unread dots and a page per hello | built, phase 1 (reworked) | SPEC "Contact" (Dashboard > Hellos with Accept / Not this time / Block) |
| Email when someone says hello and when your hello is accepted, with a setting to turn each off | built, phase 1 | SPEC section 1 (send_email for the app's mail); Mike, 2026-11-01: email sending on pocketvenues.com "4. Yes"; Mike, 2026-11-24, the goal above (a hello nobody hears about does not connect anyone) |
| Safety reminder and link in the hello composer | built, phase 2 | design-patterns section 3 "Trust and safety" (binding); SPEC "Trust & safety" |

### Touring ("passing through")

| Feature | Status | Source |
|---|---|---|
| Tours with 2 to 30 stops, draw, the ask, needs; public Passing through page | built | Mike, 2026-11-01: "some artists may tour and be looking to gig as they pass through areas, so we may want a touring notification for venues." |
| Venue alerts feed, per-artist mute, pause, daily email digest | built | same; SPEC "Passing through" |
| Tour editor as three steps (route, dates per stop with a range picker, what you need) | built, phase 2 | design-patterns section 3 "Passing through post" (binding) |
| Alert settings gathered on the notification settings screen | built, phase 1 (reworked) | SPEC "Venue" (alerts on/off, radius, genres, pause) |

### Trust and safety

| Feature | Status | Source |
|---|---|---|
| Report on every profile, tour and hello, 5 reasons, snapshot kept | built | SPEC "Trust & safety" |
| `/safety`, `/faq`, `/about`; 18+ accounts; all-ages flags | built | SPEC "Trust & safety"; Random Notes (safety resources) |
| Suspend and restore a member, with a reason, logged | built, phase 1 | Discovery Open Questions, safety: "preventing stalking and violence, handling inappropriate submissions"; Random Notes: safety "appears to be a struggle for many (arguably all?) platforms" |
| Admin action log (who hid, suspended, dismissed or changed what, and why) | built, phase 1 | SPEC "Trust & safety" (report log, snapshots) and the settings log built 2026-11-25; Discovery safety question above |

### Admin section

| Feature | Status | Source |
|---|---|---|
| Admin home listing every admin page with counts | built, phase 1 | Mike, 2026-11-24: "It obviously needs an admin section that allows us to change settings (like swap from invite only to self signup)." |
| Signup switch, invite-only or open | built; screen reworked in phase 1 | same |
| More settings: invites per member, the default "near" place, use the visitor's location | built, phase 1 | same; SPEC section 1 and "Invites" (`INVITES_PER_MEMBER`, default near, `request.cf`) |
| Members list and member page | built, phase 1 | same; SPEC "Invites" (admin sees who invited whom) |
| Reports queue with open and resolved tabs | built, phase 1 (reworked) | SPEC "Trust & safety" (`/admin/reports`) |
| Invites admin, photos admin | built | SPEC "Invites", "Photos in R2" |
| Email log, and a test email to the admin's own address | built, phase 1 | SPEC section 1 (demo mode logs mail to `email_log`); Mike, 2026-11-01, email sending "4. Yes" (real sending has never been tried, inventory "Repo and deploy") |

### Platform

| Feature | Status | Source |
|---|---|---|
| Signed-in navigation: bottom tabs on phones, a menu on desktop | built, phase 1 | Mike, 2026-11-24: "There should be quite a bit there" (the new signed-in pages need a home); design-patterns section 4 (design at 390 first) |
| Dashboard that leads with what needs you | built, phase 1 (reworked) | SPEC "Accounts" (dashboard manages all profiles); design-patterns section 3 "Account dashboard" |
| Empty states that say what happened, why and what next, with one button | built, phase 2 | design-patterns section 3 "Empty states" (binding) |
| Photos in R2 | built in code; waits on Mike turning R2 on | Mike, 2026-11-01; card "Move Pocket Venues photos to R2" |
| Preview gate, demo mode, noindex | built | SPEC section 1 |
| Daily cron for cleanup and the digest | built | SPEC "Accounts", "Passing through" |

## 4. Not planned

Each was raised somewhere. None is built in this project. The reason is stated so a later decision starts from it.

| Idea | Where it came from | Why not |
|---|---|---|
| Chat or message threads | design-patterns section 3 | Discovery "Out of Scope": messaging. Mike approved the hello model (2026-11-01). After Accept, people talk off the platform. |
| Booking, payments, ticketing, commission | Side Door's model | Discovery "Out of Scope" and "Not Doing": "take commission on shows". Payments were Side Door's failure (product-research section 1.1). |
| Reviews or "I'd host again" | product-research section 5.5 | Discovery "Out of Scope": reviews. |
| Phone verification | SPEC "flagged for launch" | Mike, 2026-11-01: "This is something we'll add as we get rolling but not yet." SMS costs money, which is out of scope. |
| Identity checks, background checks, a "trusted host" badge | Random Notes; product-research 4.6 and 5 | Costs money or needs reviews (not planned). Invite-only plus "Invited by" is the trust signal for now. |
| Audience features and public event listings | Discovery "Secondary users" and "Out of Scope (maybe future)" | Discovery marks them future. Public listings with an address carry the music-licensing exposure in product-research 4.2. |
| A native phone app | Discovery "Out of Scope (maybe future)" | The web app is built phone-first instead. |
| Venue verification or vetting | Discovery "Out of Scope (maybe future)" | Future in Discovery; needs staff time or money. |
| Song submissions and a "discover" section | Discovery Open Questions | An open question with no answer. |
| Availability calendars (weekly hosting days, blocked dates) | research/full-app-screens.md section 6 | No source in Mike's words, the Drive docs or SPEC. Tours and the hello's date window cover dates. The tour editor borrows the range picker. |
| Bulk Accept on hellos | full-app-screens.md section 2 | No source, and accepting in bulk reveals contact details in bulk. |
| Expiry countdown on hellos, reply-by date on tours | full-app-screens.md section 2; product-research 3 | No source; README records reply-by dates as left out. |
| Host controls on who may say hello; hiding from search while still taking hellos | product-research 5.3 and 5 | No source in Mike's words, the Drive docs or SPEC. Hide, Block and Not this time already exist. |
| Keyword and link filters on free text | product-research 5.12 | No source; reports and suspension cover it at this size. |
| Terms of service and privacy pages | product-research 4.4 | Need a lawyer (money). Needed before the app opens to the public, which is out of scope. The FAQ keeps its "directory, not a party to any event" line. |
| Dark theme | design-patterns section 4 | It says "later, not at launch". |
| Changing a member's email, making someone an admin from the screen | none | No source. Admin stays a database flag. |
| Delete my account; sign out of other devices | none | No source in Mike's words, the Drive docs or SPEC. Both belong with the privacy page before the app opens to the public, which is out of scope. Profile delete and sign out already exist. |

## 5. Page list

New pages are marked **new**; reworked pages **changes**; the rest are built and kept. Phase in brackets.

**Public**
- `/` home, `/artists`, `/venues`, `/passing-through` (changes [2]: chips, filter sheet, date presets, hearts; map toggle [3])
- `/a/:slug` artist, `/v/:slug` venue (changes [2]: trust line, sticky "Say hello" bar on phones, heart)
- `/t/:id` tour
- `/about`, `/safety`, `/faq`, `/signin`, `/auth/verify`, `/join?code=`, 404, the 401 preview page

**Joining**
- `/welcome` role choice (changes [2])
- `/welcome/artist/:step`, `/welcome/venue/:step`, `/welcome/done` (**new** [2])

**Signed in**
- Signed-in navigation on every page (**new** [1])
- `/dashboard` (changes [1])
- `/dashboard/hellos` inbox with tabs (changes [1]); `/dashboard/hellos/:id` one hello (**new** [1]); `/hello/new` composer (changes [2])
- `/dashboard/alerts` (changes [1]: a set-up card when alerts are off)
- `/report` report form (changes [2]: a one-line gloss under each reason)
- `/dashboard/artists/new`, `/:id/edit`, `/dashboard/venues/new`, `/:id/edit` (changes [2]: tabbed editor)
- `/dashboard/tours/new`, `/:id/edit` (changes [2]: three steps)
- `/invites` (changes [1]: states the 30-day expiry beside the copy button)
- `/account` (**new** [1]); `/account/notifications` (**new** [1]); `/account/blocked` (**new** [1])
- `/saved` (**new** [2])

**Admin**
- `/admin` home (**new** [1])
- `/admin/members`, `/admin/members/:id` (**new** [1])
- `/admin/settings` (changes [1])
- `/admin/reports` (changes [1]); `/admin/invites`, `/admin/photos` (kept, join the admin home)
- `/admin/email` (**new** [1])
- `/admin/log` (**new** [1])

## 6. The UI and UX decision for each screen

Sample screens are in `research/shots-full-app/<stem>-desktop.png` and `-mobile.png` (signed-in and admin) and `research/shots/<stem>-*.png` (public, gitignored, on this machine). Each decision names the screen it follows and why.

### 6.1 Signed-in navigation [phase 1]
- **Decision.** Signed-in phones get a bottom tab bar with five tabs: Home (dashboard), Find, Hellos, Alerts, Me. Each tab has an icon and a label, the current one in a pill, and a count badge on Hellos and Alerts. Alerts shows only when the member has a venue; with none, the bar has four tabs. Desktop keeps the current header and adds the same links plus a "Me" menu (Invites, Account, Notifications, Admin for admins, Sign out, as built in phase 1; Saved joins it with card 2.5). Visitors who are not signed in keep today's header and menu.
- **Follows** `github-app-dashboard-home` and `circle-app-inbox-notifications` (floating tab bar, pill on the current tab, counts) and `calcom-app-inbox-bookings-list` (four tabs, More last).
- **Why.** Phase 1 adds five signed-in pages. A bottom bar keeps the two daily jobs, answering hellos and alerts, one tap away on a phone, which design-patterns section 4 makes the first target. No floating add button: there is no single create action people repeat.

### 6.2 Dashboard [phase 1]
- **Decision.** Top to bottom: "Waiting for you" (up to three pending hellos, each with Accept and Not this time on the row, then "See all hellos"); a tile row with counts (new touring alerts, invites left); a welcome card with up to four next steps shown only until each is done (make a profile, add a photo, add a track or turn on alerts, invite someone); then the profile chips and profile cards as today. No charts, no metrics.
- **Follows** `calcom-home-dashboard` (inline Confirm and Reject on the next items), `calendly-app-dashboard-today` (a today-first list), `shopify-app-dashboard-home` (a few tiles with counts), `wordpress-playground-dashboard` (next steps stacked into one column on a phone). Avoids `eventbrite-app-dashboard-sales` (money charts).
- **Why.** The only things that need a member are hellos and alerts, so they lead. Accepting inline is safe because Accept already only reveals contact to that one person.

### 6.3 Hellos inbox [phase 1]
- **Decision.** Tabs with counts: Waiting, Accepted, Sent, Closed (Not this time and Withdrawn). Each row: the other profile's art, name, an Artist or Venue chip, one line of the note, age ("2 days"), a colored status line (Waiting, Accepted, Not this time, Withdrawn) and a dot until opened. A row opens `/dashboard/hellos/:id`: the full note, the date window, the sender's profile card, Accept as the primary button, Not this time beside it, and a "More" menu with Report and then Block, in red, last. Accepted hellos show the contact reveal and the safety link there. No bulk actions.
- **Follows** `peerspace-app-inbox-requests` (status line per row, the best fit for Waiting and Accepted), `meetup-app-inbox-messages` (dot, one-line preview, time), `circle-app-inbox-notifications` (pills with counts), `calcom-bookings-requests` (tabs by state), `calcom-app-inbox-bookings-list` (the risky action last and red). Avoids `wordpress-playground-inbox-comments-queue` (seven links per row).
- **Why.** Today Hellos is one long list with buttons on every row. States as tabs and a page per hello make a busy inbox readable on a phone and keep Block away from a mis-tap.

### 6.4 Hello composer [phase 2]
- **Decision.** Keep the form. Add the line "Keep contact on Pocket Venues until you are comfortable. Read the safety guide." with a link, and show the profile being written to as a small card at the top.
- **Follows** `meetup-app-profile-view` (one big contact button leading here) and design-patterns section 3 "Trust and safety".

### 6.5 Touring alerts feed [phase 1, card 1.5]
- **Decision.** Keep the weekly groups and the Interested and Not this time buttons. When a member has a venue with alerts off, show a dismissible card at the top of the feed, "Get told when artists pass near you", with one button to the settings. The digest email subject is one plain sentence ("2 artists are passing near The Back Room this week").
- **Follows** `github-app-inbox` (the set-up card inside the inbox) and `songkick-app-notifications-alert` (a one-sentence alert).

### 6.6 Notification settings [phase 1]
- **Decision.** One screen, `/account/notifications`, as titled toggles with one sentence each: "Email me when someone says hello", "Email me when someone accepts my hello", "Send my touring alerts digest". Under it, one block per venue with touring alerts on or off, radius, genres and pause (the same controls as the venue editor, saved the same way).
- **Follows** `ghost-notifications-staff` (toggle plus a sentence). Rejects `calcom-notification-preferences` (an event by channel grid): there is one channel, email, so a grid adds nothing.

### 6.7 Account [phase 1]
- **Decision.** A flat list of rows, each opening one screen: Name, Email (shown greyed with "Write to us to change it"), Notifications, Blocked people (with Unblock), Sign out. Deleting the account is not planned (section 4).
- **Follows** `mighty-personal-settings` (a settings hub list), `wordpress-playground-profile-edit` (a locked field clearly greyed). Avoids `wordpress-profile-edit` (one long page).

### 6.8 Invites [phase 1, card 1.8]
- **Decision.** Keep the page. Beside the copy button, state "This link works once and expires on <date>".
- **Follows** `calcom-admin-invite-member` ("Copy invite link (expires after 7 days)").

### 6.9 Profile editors [phase 2]
- **Decision.** One editor with tabs. Artist: Basics (name, town, photo, genres, bio), Music (lineup, set length, originals, tracks, medium in phase 3), Shows (pay, needs, travel radius, all ages), Contact. Venue: Basics, The space (type, capacity, sound, offers, accessibility, private address), Shows (formats, pay, genres, all ages), Contact, Touring alerts. Each tab saves on its own. The live card preview sits to the right on desktop and behind a "Preview" button on phones. The public link (`pocketvenues.com/a/<slug>`) shows under the name as it is typed. Photo is changed with an Edit pill on the photo itself. On the owner's own profile page, each section has an "Edit" link to its tab.
- **Follows** `ghost-profile-edit` (tabs in one editor), `calcom-profile-settings` (public URL while typing), `github-profile-edit` (edit on the photo), `hipcamp-app-profile-view` (edit one part at a time). Avoids `wordpress-profile-edit` and `wordpress-playground-profile-edit` (length).
- **Why.** The current single form is long on a phone. Tabs keep each save small and match the onboarding steps.

### 6.10 Onboarding [phase 2]
- **Decision.** `/welcome` keeps the 18+ checkbox and name, then asks "What brings you here?" as a radio list of three cards: I play, I host, Both. Then one question per screen in a centered card with progress dots and Back and Continue. Artist: name and town; genres as tap-to-pick chips; one track link or Skip; photo or Skip ("We'll make you a placeholder"); preview and publish. Venue: name and town; type and capacity; sound and what you offer; photo or Skip; preview and publish. Before publish, a short safety step: four lines from `/safety` and a checkbox. Then a "You're in" screen with three next things (look around, invite someone, set up alerts). "Both" leads into the second path after the first publishes.
- **Follows** `calcom-onboarding-plan` (role as a radio list), `calcom-onboarding-details` (one step per card, preview beside it), `bandsintown-app-onboarding-follow-artists` (pick genres by tapping), `meetup-app-onboarding-welcome` (a clear "you're in" screen with next steps). Avoids `mighty-onboarding-signup-c` (passwords, social logins).
- **Why.** design-patterns section 3, binding through SPEC, asked for this and the prototype deferred it. A new member reaches a live profile without facing the full editor.

### 6.11 Browse, search and Passing through [phase 2; map phase 3]
- **Decision.** A one-line search summary ("Venues near Burlington, VT · 50 mi") opens the search editor. Under it, chips that scroll sideways for the common filters (genre, venue type or lineup, all ages, offers a bed), filled when set. "Filters" opens a bottom sheet on phones with large option groups and a button that states the count ("Show 12 venues"); desktop keeps the side form. Passing through gets date pills first: This weekend, Next 30 days, Pick dates. Cards get a heart (signed in only). In phase 3 a floating "Map" pill switches to the map on phones; desktop shows list left and map right above 900 px.
- **Follows** `hipcamp-app-search-map-filters` (summary line opens the editor, chips under it), `hipcamp-app-search-filters` (a sheet with a count on its button), `songkick-app-search-filters` and `etsy-app-search-orders-filter` (sideways chips filled when set), `meetup-app-search-events` (date pills first, a floating Map switch), `calcom-bookings-filter` (presets before a custom range), `airbnb-page2` (list and map side by side, heart on the card). Avoids `wordpress-playground-admin-users-search-filter` (stacked control rows).
- **Why.** Filters work today but need a scroll past the form on a phone. The sheet with a count tells people before they tap whether anything matches.

### 6.11a Map view [phase 3]
- **Decision.** A US outline drawn as one inline SVG, with Alaska and Hawaii as insets, built once by a standard-library script from the Census cartographic boundary file and kept in the repo as data. Each town with results gets one circle at the town's `places` point, sized by how many results it holds, with the count inside when there is room. Never a street address or an exact point: venues already show only their town. Tapping a circle shows that town's name and count with a link that searches near it (the existing `near` and `radius` parameters). The map shows the same results the list shows, with the same filters, so the query string is still the whole state. On phones a floating "Map" pill (it reads "List" while the map shows) switches views; on desktop above 900 px the list sits left and the map right. The list stays the main view and the one screen readers use: each circle is a link with a label ("Burlington, VT: 4 venues"), and the map can be skipped.
- **Follows** `meetup-app-search-events` (the floating Map switch), `airbnb-page2` (list and map side by side), `hipcamp-app-search-map-filters` (filters stay above both views).
- **Why.** design-patterns sections 3 and 4 ask for a map; SPEC left it out only because of a map library and tile costs. An SVG drawn in-house has neither, and town circles keep every host's location as vague as the list already does.

### 6.11b Medium [phase 3]
- **Decision.** Artists pick a medium on the Music tab as one radio group: Music (the default), Comedy, Theatre, Spoken word, Other. The artist profile shows it in the facts under the name, and the artist card shows it as a small chip only when it is not Music, so the common case stays clean. `/artists` gets a Medium group in the filter sheet and the desktop side form, a `medium` parameter, the same count on the sheet's button, and a filled chip in the chip row when set. Genres and onboarding stay as they are: a new artist is Music until they change it. Passing through and venue alerts are not filtered by medium.
- **Follows** `songkick-app-search-filters` and `etsy-app-search-orders-filter` (a set filter shows as a filled chip), `hipcamp-app-search-filters` (the sheet with a count).
- **Why.** The Technical Plan names medium ("music, theatrical, standup"); venues hosting a comedy night need to find comics without wading through bands.

### 6.12 Artist and venue profiles [phase 2]
- **Decision.** Keep the layouts. Add the trust line under the name: "Email verified · Member since Nov 2026 · Invited by <name>" (the inviter's display name, never their email; founders show nothing). Add a sticky bottom bar on phones with "Say hello" and the heart. Venue pages keep the town-only line.
- **Follows** `hipcamp-listing` (sticky bottom action bar), `meetup-app-profile-view` (one big contact button), `hipcamp-app-profile-view` (small facts under the name).

### 6.13 Tour editor [phase 2]
- **Decision.** Three steps: the route (add stops as town chips in order), dates for each stop (a calendar where a range shows as one pill and a Done button that says "Set Nov 14 to 16"), then what you need and the ask. The public tour page stays as built (6.22).
- **Follows** design-patterns section 3 "Passing through post" (binding), `hipcamp-app-availability-calendar` (range as one pill, a confirm button that states the result). Avoids `airbnb-app-availability-host-calendar` (prices in cells).

### 6.14 Saved [phase 2]
- **Decision.** `/saved` with two tabs, Artists and Spaces, each a list of the same cards as browse. A heart on any card or profile adds or removes. Saving is private: nobody is told.
- **Follows** `github-app-dashboard-home` (Favorites as a plain list).

### 6.15 Empty states [phase 2]
- **Decision.** Every list that can be empty says what happened, why and what next, with one button, on a sand band. Examples: "No venues within 25 miles yet. Try 100 miles." and "No hellos waiting. Hellos people send you show up here."
- **Follows** design-patterns section 3 "Empty states" (binding).

### 6.16 Admin home [phase 1]
- **Decision.** `/admin` is a plain list of rows with a count on each: Members (total), Reports (open), Invites (waiting), Photos (in D1), Email log (last 24 hours), Settings, Action log. Card 1.6 builds the page with the rows that exist then; cards 1.7 and 1.9 add the Action log and Email log rows. The admin nav on every admin page becomes a link back to this list plus the page title.
- **Follows** `mighty-admin-settings` (admin entry as a plain list).

### 6.17 Admin settings [phase 1]
- **Decision.** Signup is its own section at the top. It shows the current mode as a pill ("Invite-only"). Opening signup sits behind a disclosure, "Let anyone make an account", which leads to a confirm page saying what changes: anyone with an email address can make an account, existing invites keep working, and it can be switched back at any time. Going back to invite-only needs no confirm. Below it, each other setting is a titled row with one sentence and its control: invites per member (0 to 20), the default "near" place (place autocomplete), and "Start searches near the visitor" (on or off). The history list under each shows who changed what and when.
- **Follows** `mighty-admin-privacy-access` (the join question with the current state as a pill, the risky option behind a disclosure), `calcom-admin-team-settings` (titled switches with a sentence). Avoids `wordpress-admin-general-settings` and `wordpress-playground-admin-membership` (a bare checkbox among timezone fields).

### 6.18 Members [phase 1]
- **Decision.** `/admin/members`: one search box (name or email) and three filter chips (All, Suspended, Admins). Desktop table: name, email, joined, last seen, profiles, invited by, status. On phones the columns drop to name, status and a chevron. `/admin/members/:id`: who they are, who invited them and whom they invited, their profiles with links, their reports, and the actions: Pause inviting, Pause inviting for their whole branch, Suspend (needs a reason, then a confirm page), Restore.
- **Follows** `mighty-admin-members-list` (member table with joined and last active), `wordpress-playground-admin-users-search-filter` (columns drop away on a phone, the row keeps the name), `mighty-admin-invite-requests` (status as a column).

### 6.19 Reports [phase 1]
- **Decision.** Tabs Open and Resolved. Each report shows the reason with its one-line gloss, who reported, when, and the snapshot. Actions sit in one menu: Hide this profile, Hide the sender, Suspend the member, Dismiss. Every action asks for a short note and lands in the action log; resolved reports show what was done and by whom. As built, every action posts to one route, `/admin/reports/:id/act`.
- **Follows** `mastodon-moderation-report` (reasons with a gloss) and `calcom-app-inbox-bookings-list` (one menu, the risky action last).

### 6.20 Email log [phase 1]
- **Decision.** `/admin/email`: the last 100 emails sent or, in demo mode, logged: when, kind (sign-in, invite, hello, accepted, digest, test), the recipient with the middle of the address hidden, and whether it sent. A "Send a test email to me" button sends one fixed message to the signed-in admin's own address, even in demo mode, so real sending can be proven without writing to anyone else.
- **Follows** `squarespace-app-admin-alerts` (title, one sentence, time per row).

### 6.21 Action log [phase 1]
- **Decision.** `/admin/log`: every admin action (setting changed, profile hidden, sender hidden, member suspended or restored, inviting paused, report dismissed) with who, when, what and the note. Read only.
- **Follows** `squarespace-app-admin-alerts` (title, one sentence and time per row) and the settings history built on 2026-11-25 (same rows, one list).

### 6.22 Screens kept as built
These keep their current layout. Each follows its own preview screen (`qa/shots/<name>-1440.png` and `-390.png`, written by the smoke run, gitignored) and the research sample it was built from. Phase 2's empty-state pass and phase 3's final design review touch them only for consistency.

| Screen | Preview screen | Sample it follows | Decision |
|---|---|---|---|
| `/` home | `home` | `hipcamp-home` (Destination and Roadtrip tab, built as the three-way search), `groupmuse-home` | Keep. |
| `/t/:id` tour page | `tour` | `songkick-artist` (dates listed in order), `dice-event` (the date on its own line in one color) | Keep the route list and "The ask". Phase 2's tour editor changes only how a tour is made. |
| `/dashboard/alerts` | `demo-alerts` | design-patterns section 3 "Passing through" (rows by week, Interested and Not this time) | Keep, plus the set-up card in 6.5. |
| `/welcome` | `welcome` | `calcom-onboarding-plan` | Reworked in 6.10. |
| `/about` | `about` | `concertsinyourhome-houseconcerts` (plain "what is a house concert" facts) | Keep. |
| `/safety` | `safety` | `groupmuse-host`, `hipcamp-host` (reassurance in plain lists) | Keep. |
| `/faq` | `faq` | `hipcamp-host` (FAQ accordion) | Keep. |
| `/signin`, `/auth/verify` | `signin`, `signin-sent`, `verify` | `mighty-onboarding-signup-c` (the plain card as the floor), `calcom-signup-page` (one primary button) | Keep: email only, no passwords, no social logins. |
| `/join?code=` | `join-valid`, `join-invalid` | `calcom-signup-page` | Keep. |
| `/report` | `demo-report` | `mastodon-moderation-report` ("Tell us what's going on", each reason with a one-line gloss) | Keep the one-screen form and its five reasons. Phase 2 adds the one-line gloss under each reason, the same gloss admins see in 6.19. |
| 404 | `not-found` | design-patterns section 3 "Empty states" | Keep. |
| 401 preview page | none (outside the smoke run) | the 404 screen | Keep: one line, no navigation. |
| `/invites` | `demo-invites` | `calcom-admin-invite-member` | Keep, plus the expiry line in 6.8. |
| `/admin/invites` | `admin-invites` | `mighty-admin-invite-requests` (status per row), `calcom-admin-invite-member` | Keep; it joins the admin home (6.16) and its member actions also appear on the member page (6.18). |
| `/admin/photos` | `admin-photos` | `calcom-admin-team-settings` (a titled row, one sentence, one control) | Keep: the counts and "Move the next 20 to R2"; it joins the admin home. |

## 7. Admin section and its settings

### 7.1 Who is an admin
`users.is_admin`, set in the database, as today. The screens never grant it (section 4). Admins skip invite limits (SPEC).

### 7.2 Settings (all in the `settings` table, every change in `settings_log`)

| Key | Control | Default when no row | Fails closed to | Source |
|---|---|---|---|---|
| `invite_only` | Invite-only or Open (confirm to open) | `INVITE_ONLY` var, "true" | invite-only | built 2026-11-25; Mike, 2026-11-24 |
| `invites_per_member` | number 0 to 20 | `INVITES_PER_MEMBER` var, 5 | the var's value; 0 means members cannot invite (admins still can) | SPEC "Invites"; Mike, 2026-11-01 (members invite) |
| `default_place` | place autocomplete | `DEFAULT_PLACE` var, "Burlington, VT" | the var's value | SPEC section 1 |
| `use_visitor_location` | on or off | `USE_CF_GEO` var, off | the var's value (off at its default), as built in card 1.8 | SPEC section 1 (`request.cf`) |

Each new setting is one more entry in `SETTING_DEFS` (`src/lib/settings.js`), so the page renders it. Caps on hellos, reports, photos and profiles stay code constants: changing them is rare and a bad value could open abuse.

### 7.3 Moderation
Suspending a member: their sessions end, sign-in answers like any unknown address, their profiles and tours leave every public page, search and alert, their open hellos close, their waiting invites stop working, and `can_invite` goes to 0. Nothing is deleted. Restoring reverses the visibility and sign-in parts; inviting stays paused until an admin allows it. Every step writes the action log.

## 8. Data model changes

New migrations, one per card that needs one. Each takes the next free number in the order the cards land. Phase 1 used `0005` to `0009`; `0010` is `0010_saves.sql`; `0011` is `0011_onboarding.sql`; the medium card takes `0012`. Nothing drops a table or a column. Every migration runs on the preview database only after `qa.sh` is green.

| Migration | Card (phase) | Changes |
|---|---|---|
| `0005_last_seen.sql` | Admin home and members (1, built) | `users.last_seen_at`, set at most once an hour per member |
| `0006_suspend.sql` | Suspend (1, built) | `users.suspended_at`, `users.suspended_reason`, `users.suspended_by`; table `admin_log` (id, admin_user_id, action, target_type, target_id, note, created_at) |
| `0007_reports_queue.sql` | Reports queue and email log (1, built) | `reports.resolved_by`, `reports.resolution`, `reports.resolution_note`, backfilled from `admin_log`; indexes for the resolved tab and the email log |
| `0008_hello_seen.sql` | Hellos inbox (1, built) | `hellos.seen_at` (recipient opened it), `hellos.sender_seen_at` (sender saw the answer) |
| `0009_notifications.sql` | Email notices (1, built) | `users.email_hellos`, `users.email_accepts`, `users.email_digest` (all 1), `users.alerts_card_dismissed_at` |
| `0011_onboarding.sql` | Onboarding (2.2, built) | `users.onboarded_at`; draft profiles use the existing `status` with a new value `draft`, shown only to the owner |
| `0010_saves.sql` | Saved (2.5, built) | table `saves` (user_id, target_type, target_id, created_at; primary key on all three but the date) |
| `0012_medium.sql` | Medium (3.2) | `artists.medium` TEXT NOT NULL DEFAULT 'music' (music, comedy, theatre, spoken_word, other) |

Settings in section 7.2 need no migration (key and value rows). The map needs no table: it draws `places` lat and lng over a US outline SVG generated once by a script from the Census cartographic boundary file (public domain, in the repo as data, not a package).

## 9. Room for paid options or merch later (nothing built)

- No price, plan or payment field anywhere, and no copy that promises "free forever". The home page line "Free for everyone" stays true for what exists.
- Anything paid later would be a new table of entitlements per user or profile, read the way `settings` is read. Nothing in phases 1 to 3 assumes every member is the same, other than the caps, which are constants in one place (`src/lib/options.js` and the route files).
- Merch would be a link on an artist profile. The embed allowlist and the link rules (`rel="nofollow ugc noopener"`) already cover a new link field.
- The Discovery doc's "Not Doing" list stays binding for any paid idea: no fees to browse, no commission on shows, no selling data, no "free to play, pay to win".

## 10. Build phases

Dates are targets for a lower-priority side project; the two-week Dox check reads where it has stalled and does not set the pace. The plan ends on **2027-02-26**, the delivery date already on "Full Pocket Venues app delivered on the private preview".

### Phase 1: the signed-in core and the admin section (built 2026-11-25 to 26; target was 2026-12-23)

| # | Card | Tier | After |
|---|---|---|---|
| 1.1 | Pocket Venues: rerun the full gate and fix stale docs | reasoning | none |
| 1.2 | Pocket Venues: signed-in navigation (phone tab bar, desktop menu) | reasoning | 1.1 |
| 1.3 | Pocket Venues: dashboard leads with what needs you | reasoning | 1.2 |
| 1.4 | Pocket Venues: hellos inbox with states, unread dots and a page per hello | reasoning | 1.2 |
| 1.5 | Pocket Venues: email notices for hellos and the notification settings screen (also the alerts set-up card, 6.5) | standard | 1.4 |
| 1.6 | Pocket Venues: admin home and members pages | reasoning | 1.1 |
| 1.7 | Pocket Venues: suspend and restore a member, with an admin action log | standard | 1.6 |
| 1.8 | Pocket Venues: admin settings screen and three more settings (also the invite expiry line, 6.8) | reasoning | 1.6 |
| 1.9 | Pocket Venues: admin reports queue and email log | reasoning | 1.7 |
| 1.10 | Pocket Venues: account page and blocked people | reasoning | 1.5 |
| P2 | Plan and file Pocket Venues phase 2 build cards | standard | 1.1 to 1.10 |
| P3 | Plan and file Pocket Venues phase 3 build cards | standard | P2, then the phase 2 cards |

Card links are in section 11.

### Phase 2: joining, editing and finding (built 2026-11-26 to 27; target was 2027-02-05)

Filed in this order so that each card builds on the code the one before it leaves. The editor comes first because onboarding reuses its tab sections; Saved comes after the profile pages and browse cards it puts a heart on; the empty-state pass comes last because it touches every list, Saved included.

| # | Card | Plan | Tier | After |
|---|---|---|---|---|
| 2.1 | Pocket Venues: tabbed profile editors with a live preview | 6.9 | reasoning | P2 |
| 2.2 | Pocket Venues: stepped onboarding with a safety step | 6.10; the onboarding migration | standard | 2.1 |
| 2.3 | Pocket Venues: trust line, completeness count and a sticky Say hello bar | 6.12; section 3 Profiles | reasoning | 2.1 |
| 2.4 | Pocket Venues: search summary, filter chips, filter sheet and date presets | 6.11 (not the map) | reasoning | P2 |
| 2.5 | Pocket Venues: saved artists and spaces with hearts | 6.14; the saves migration | reasoning | 2.3, 2.4 |
| 2.6 | Pocket Venues: tour editor in three steps with a range picker | 6.13 | reasoning | P2 |
| 2.7 | Pocket Venues: hello safety line, report glosses and empty states | 6.4, 6.22, 6.15 | reasoning | 2.2, 2.5, 2.6 |

Onboarding is on the standard tier because a draft profile must never reach a public page, search, an alert or Saved. Every phase 2 card blocks P3 and the delivery card.

### Phase 3: the map and the last pieces (cards filed by P3 on 2026-11-27, target 2027-02-24)

The final pass is split in two: the design review and the docs first, then the redeploy, so the deploy runs on a reviewed build and each card fits one working session. The map and medium cards both touch the browse chip row; whichever lands second builds on the first.

| # | Card | Plan | Tier | After |
|---|---|---|---|---|
| 3.1 | Pocket Venues: a map view on browse, drawn from a US outline built by a script | 6.11, 6.11a; section 8 | standard | P3 |
| 3.2 | Pocket Venues: medium on artist profiles and a medium filter | 6.11b; the medium migration | reasoning | P3 |
| 3.3 | Pocket Venues: final design review of every screen, with SPEC and README brought up to date | design-patterns sections 2 to 4; 6.22; section 2 | standard | 3.1, 3.2 |
| 3.4 | Pocket Venues: redeploy the preview with every migration applied | README "Deploy"; section 8 | standard | 3.3 |

The map is on the standard tier because the projection, the insets and the screen-reader path all have to be right at once. The redeploy is on the standard tier because it writes to the preview database. Every phase 3 card blocks the delivery card.

## 11. Filed cards

Filled in when the cards were filed (phase 1 and the planning cards on 2026-11-25, phase 2 on 2026-11-26, phase 3 on 2026-11-27). Each card carries what, why, done when, its tier tag, `repo:pocket-venues` and the plan link, and each blocks "Full Pocket Venues app delivered on the private preview".

| # | Card | Target |
|---|---|---|
| 1.1 | [Rerun the full gate and fix stale docs](https://citadel.becomeindelible.com/tasks/1f5fb7d2-3cef-4b1d-a64f-2d7ed11d4e65) | Dec 2 |
| 1.2 | [Signed-in navigation with a phone tab bar and a desktop menu](https://citadel.becomeindelible.com/tasks/90da6ff5-e8ab-450d-923a-76dbdb936814) | Dec 7 |
| 1.3 | [Dashboard that leads with what needs you](https://citadel.becomeindelible.com/tasks/b92d04d3-cd34-4e63-810e-faa1836aaa22) | Dec 11 |
| 1.4 | [Hellos inbox with states, unread dots and a page per hello](https://citadel.becomeindelible.com/tasks/edf7146d-1ac5-455b-86bf-8234a09012a2) | Dec 14 |
| 1.5 | [Email notices for hellos and the notification settings screen](https://citadel.becomeindelible.com/tasks/00fcbb2d-cbda-404f-a4dc-e71c7fea9ac0) | Dec 18 |
| 1.6 | [Admin home and members pages](https://citadel.becomeindelible.com/tasks/4f901a49-6697-43ac-b1f7-b36f5a0ceb45) | Dec 11 |
| 1.7 | [Suspend and restore a member, with an admin action log](https://citadel.becomeindelible.com/tasks/2b3ca6d5-7db4-4ec4-9ce6-6b4835280851) | Dec 16 |
| 1.8 | [Admin settings screen and three more settings](https://citadel.becomeindelible.com/tasks/af32b5f5-9fe2-48b5-a993-7477fa344675) | Dec 14 |
| 1.9 | [Admin reports queue and email log](https://citadel.becomeindelible.com/tasks/1bfb1b5a-14b4-43c3-94a0-1bd9ef473579) | Dec 18 |
| 1.10 | [Account page and blocked people](https://citadel.becomeindelible.com/tasks/03154cce-5262-41b4-9458-e41403eebda6) | Dec 21 |
| P2 | [Plan and file Pocket Venues phase 2 build cards](https://citadel.becomeindelible.com/tasks/340071da-55ff-44de-b21b-733e004753de) | Jan 4, 2027 |
| 2.1 | [Tabbed profile editors with a live preview](https://citadel.becomeindelible.com/tasks/4fbf958d-59df-4b2e-83ef-b3189e9016f4) | Dec 11 |
| 2.2 | [Stepped onboarding with a safety step](https://citadel.becomeindelible.com/tasks/70112d7f-a6a0-4246-82f4-688406dd614e) | Jan 8, 2027 |
| 2.3 | [Trust line, completeness count and a sticky Say hello bar](https://citadel.becomeindelible.com/tasks/7236f350-c09c-40af-9921-d6b93e42b8fa) | Jan 13, 2027 |
| 2.4 | [Search summary, filter chips, filter sheet and date presets](https://citadel.becomeindelible.com/tasks/be013583-fec2-4fa3-be35-978eff17c39b) | Dec 16 |
| 2.5 | [Saved artists and spaces with hearts](https://citadel.becomeindelible.com/tasks/fdf4914b-b601-4618-bcc2-40b46df61982) | Jan 22, 2027 |
| 2.6 | [Tour editor in three steps with a range picker](https://citadel.becomeindelible.com/tasks/48aeb65e-1d6b-417b-a2ae-66c9a798181c) | Dec 21 |
| 2.7 | [Hello safety line, report glosses and empty states](https://citadel.becomeindelible.com/tasks/abe4b4ab-41db-4f31-9785-8625b773b28d) | Feb 5, 2027 |
| P3 | [Plan and file Pocket Venues phase 3 build cards](https://citadel.becomeindelible.com/tasks/e33588e7-952a-4b9c-b407-aec0e6e93f0a) | Feb 8, 2027 |
| 3.1 | [A map view on browse, drawn from a US outline built by a script](https://citadel.becomeindelible.com/tasks/13fa843b-d113-4dab-8402-04e05425b206) | Feb 15, 2027 |
| 3.2 | [Medium on artist profiles and a medium filter](https://citadel.becomeindelible.com/tasks/58082ac2-6b7c-4849-a2b1-48517c0e93a3) | Feb 12, 2027 |
| 3.3 | [Final design review of every screen, with SPEC and README brought up to date](https://citadel.becomeindelible.com/tasks/f11c9527-5b6d-429f-9e4d-ae3e3ec4a4a6) | Feb 20, 2027 |
| 3.4 | [Redeploy the preview with every migration applied](https://citadel.becomeindelible.com/tasks/3df7c86b-4946-4323-8999-04971271f7e0) | Feb 24, 2027 |

The delivery card, [Full Pocket Venues app delivered on the private preview](https://citadel.becomeindelible.com/tasks/64f8bc03-f3e6-48ce-96af-d8ff1c8f5ef1), is blocked by all twenty three and keeps its 2027-02-26 date, which is this plan's end date. All cards are filed on the project, whose dependencies only set order. Every phase 2 card also blocks P3, and cards 2.1, 2.4 and 2.6 wait on P2. Cards 3.1 and 3.2 wait on P3, 3.3 waits on both, and 3.4 waits on 3.3.
