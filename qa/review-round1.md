# Review round 1 (Opus adversarial review, 2026-11-01) + design critique (Opus)

## Security / correctness findings (reviewer's ids)
1 CRITICAL (confirmed): DEMO_MODE on-screen magic link lets anyone sign in as any non-admin account on a public preview (src/lib/auth.js:241-245, src/routes/auth.js:548-550). Deface demo data, read seeded private addresses/contacts, unlimited accounts.
2 HIGH (confirmed): tour stop dates only regex-checked (src/routes/tours.js:61-62); 2026-13-45 / 9999-99-99 saved, generated alerts, made /dashboard/alerts 500 for every nearby host (weekStart in src/lib/dates.js:426-430 throws); /passing-through shows "undefined 45".
3 HIGH (confirmed): uploads stored verbatim (EXIF GPS kept when client resize skipped: no JS, or webp <400KB); /photo/<sequential id> serves any image incl. hidden profiles' (src/routes/util.js:76-101, public/js/upload.js:31).
4 HIGH (confirmed): hello daily cap bypass: withdraw deletes row so it stops counting; count+insert not atomic (12 parallel all accepted); withdraw lets abuser erase evidence (src/routes/hellos.js:111-113, 241-246).
5 HIGH (confirmed): admin_hidden profile can still send hellos (src/routes/hellos.js:24-27, 95-101).
6 MED (confirmed): /report?type=&id= leaks names/titles of hidden profiles/tours (src/routes/hellos.js:251-256).
7 MED: hello reports not actionable in admin (no note/sender/action); reports unrate-limited, admin shows newest 100 only (src/routes/pages.js:434-450).
8 MED (confirmed): stale alerts: venue toggles alerts off / moves / changes radius: old alerts remain; dismissed alerts resurrect when artist edits stop dates (delete+reinsert) and would be re-emailed (src/lib/alerts.js:175-222, src/routes/tours.js:129-131).
9 MED: no cap on profiles per user or photo uploads; D1 fill risk (src/routes/profiles.js:80-101,198-219).
10 MED (confirmed): body size limit trusts Content-Length; chunked 20 MB fully buffered (src/routes/util.js:33-34).
11 LOW (confirmed): /a/%E0%A4%A -> 500 (decodeURIComponent throw, src/index.js:121).
12 LOW: artist-side block doesn't stop that host getting alerts for the artist (src/lib/alerts.js:191,222,258).
13 LOW: no block on accepted connections; contact reveal stays.
14 LOW: digest select-send-mark, no claim step: possible double send (src/lib/alerts.js:244-291).
15 LOW: stop end date unbounded (9999-12-31 = permanently On tour); past stops editable to any past date.
16 LOW: login CSRF via attacker's own link.
17 LOW: SITE_URL in wrangler.jsonc = http://127.0.0.1:8787 (trusted origin + digest links); demo mode reveals admin emails; no cleanup of expired tokens/sessions/rate rows.
18 LOW: alert bbox near poles / antimeridian. (Won't fix.)

## Design critique (from qa/shots)
D1 Alerts feed (demo-alerts-390 is ~13,000px tall): one row per stop repeats the same artist 4x. Group by tour: one card per artist tour with the stops near your venue(s) listed inside, "Interested" once per tour (prefill earliest nearby stop window). Paginate or cap (show 20 tours, "Show more").
D2 Home "Passing through soon": 3 cards all the same artist. One card per tour/artist (nearest upcoming stop + "+3 more stops"), up to 3 distinct artists.
D3 Dashboard profile switcher chips: placeholder initials overflow the small avatar circle ("JH", "MF" spill out). Placeholder SVG must scale initials to the rendered size (use viewBox-relative font size) at every size used.
D4 Uploaded photos: verify with a REAL jpeg/png (generate with PIL in the QA venv if available, else a tiny valid jpeg checked into tests/fixtures) that a real upload renders on card + profile at both widths. Test fixtures with fake bytes render as broken images in browse.
D5 Smoke screenshots get polluted by node test data (XSS-named profiles appear on home/browse). Make the QA order: reset, smoke (screenshots), then node tests; or have smoke take screenshots before tests. Screenshots must show clean demo data.
