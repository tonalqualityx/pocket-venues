# Round 2 plan: invite-only signup, Turnstile, R2 photos, pocketvenues.com email

Planned by Opus (2026-11-01) from Mike's rulings. Implementation: Sonnet. Review: Opus.

## Mike's rulings (2026-11-01)
1. Keep contact by accepted hello. No change.
2. **Invite-only to start, and invited members can invite others.**
3. Phone verification: later. Do not build.
4. Email sending on pocketvenues.com: yes. DONE by Opus: Email Sending enabled on the zone, DKIM/SPF/bounce MX records live.
5. Landing page text update: yes (handled separately, not in this repo).
6. Set up Turnstile and R2.

## A. Invite-only signup with member invites

Config: var `INVITE_ONLY` ("true" in wrangler.jsonc and in local dev). Var `INVITES_PER_MEMBER` ("5"). When `INVITE_ONLY` is not "true", the old open signup behaves exactly as today.

Data (new migration 0003):
- `invites`: id, code_hash TEXT UNIQUE (sha256 hex of a 128-bit random code; the code itself is never stored), inviter_user_id (FK users, NOT NULL), invitee_email TEXT (who it was meant for, lowercased; informational), note TEXT (<= 280, optional, shown to the invitee), created_at, expires_at (created + 30 days), used_by_user_id (FK users, NULL), used_at, revoked_at.
- `users.invited_by` INTEGER REFERENCES users(id) (NULL for seed/founders), `users.can_invite` INTEGER NOT NULL DEFAULT 1.
- `login_tokens.invite_id` INTEGER NULL.

Rules:
- Existing accounts always sign in as today. Invites only gate account CREATION.
- `/join?code=...` validates the code (hash lookup; not used, not revoked, not expired, inviter still can_invite and not suspended). Valid: a welcome page naming the inviter's display name (fallback "A Pocket Venues member") and the note, with the sign-in form carrying the code in a hidden field. Invalid: one generic "This invite link does not work" page (no reason given beyond "used, expired or withdrawn"), status 410.
- `/signin` POST with an email that has no account, while INVITE_ONLY and no valid code: create NO token and send nothing, but render the SAME "check your email" response a real account gets, so the form does not reveal who is a member. Under it, always show one line: "New here? Pocket Venues is invite-only for now. Ask a member for an invite, or join the waitlist at pocketvenues.com." In DEMO_MODE the on-screen link already reveals account existence; there, for an unknown email without a code, show "That address does not have an account. Pocket Venues is invite-only for now." (demo only).
- With a valid code, the login token row stores invite_id. At verify (POST /auth/verify), if the email has no user yet: atomically consume the invite (`UPDATE invites SET used_at=?, used_by_user_id=? WHERE id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?` and check changes = 1) and create the user with invited_by = inviter. If consumption fails, do not create the account; show the invalid-invite page. If the email already has an account, ignore the invite (do not consume it).
- Invites are single-use and not bound to the email (people sign up with a different address than the one the inviter knew). Record invitee_email for the inviter's own list only.
- Allowance: a member may have at most INVITES_PER_MEMBER invites that are pending or used, i.e. revoked and expired-unused ones do not count. Admins have no limit. Members with can_invite = 0 see "Inviting is paused on your account" and cannot create invites.
- Rate limit invite creation: max 10 per member per 24 h (on top of the allowance), using the existing rate-limit helper pattern.
- Dashboard: a new "Invite someone" card and an `/invites` page. Form: their email (required, validated), optional note. On create: in DEMO_MODE show the link on screen with a copy button (progressive enhancement; the link is also plain selectable text). Otherwise send an email from FROM_EMAIL ("<inviter name> invited you to Pocket Venues", plain text + simple HTML, the link, the note, one line on what Pocket Venues is) AND show the link once on screen so they can text it themselves. The list shows each invite: email, status (waiting / joined as <display name> / expired / withdrawn), "Withdraw" for waiting ones (CSRF, owner only), and "N of 5 invites left".
- Admin: in the existing admin area, an "Invites" page: recent invites, who invited whom (users.invited_by), toggle can_invite per user, revoke any invite. Admin can create invites without limit (the founder seeding path).
- Seed: demo@pocketvenues.com has 2 used invites (to two seed users) and 1 waiting invite. Some seed users have invited_by set so the tree is visible. Keep the existing seed counts otherwise.
- Copy changes: the sign-in page says "Sign in" (not "or make an account") when INVITE_ONLY; FAQ gets one entry "How do I join?" explaining invites. Home page CTAs that said "Make a profile" point to sign-in for members and say "Have an invite? Use the link in it." Keep the voice of the existing copy (plain, warm, no dashes as punctuation in user-facing text; check tests/copy.test.mjs rules).

## B. Turnstile

- Config: var `TURNSTILE_SITE_KEY` (empty string = Turnstile off), secret `TURNSTILE_SECRET`. Local dev (.dev.vars / .dev.vars.example) uses Cloudflare's documented always-pass TEST keys: site key `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`. These are public test values, not credentials.
- Protect: POST /signin (including the invite variant) and POST /invites (create). The honeypot and min-fill checks stay.
- Render: `<div class="cf-turnstile" data-sitekey="..." data-action="signin|invite" data-theme="light" data-size="flexible">` plus `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer>` on those pages only. No inline script. CSP: add https://challenges.cloudflare.com to script-src and frame-src (and connect-src if needed) ONLY; keep everything else as strict as today.
- Verify server-side: POST to https://challenges.cloudflare.com/turnstile/v0/siteverify with secret, response (`cf-turnstile-response`), remoteip (CF-Connecting-IP), and an idempotency_key. Accept only success === true AND action matches AND (when not using the test site key) hostname matches SITE_URL's host. Timeout 5 s; on network failure FAIL CLOSED with a friendly "We could not check that you are a person. Please try again." (422). Put it in src/lib/turnstile.js with fetch injectable so node tests can stub it.
- No-JS: Turnstile cannot run without JS. When Turnstile is on, show a <noscript> note on the protected forms: "Signing in needs JavaScript turned on, so we can check you are a person." Update the smoke test's no-JS expectations accordingly (the no-JS sign-in path is expected to fail politely when Turnstile is on; other no-JS checks stay).
- Tests: node tests stub siteverify (success, failure, wrong action, network error -> 422). The browser smoke runs against local dev with the always-pass test key, so the real widget loads and passes; make sure smoke waits for the hidden `cf-turnstile-response` input to be filled before submitting.

## C. R2 for photos

- Binding `PHOTOS` -> bucket `pocket-venues-photos` in wrangler.jsonc (r2_buckets). Local dev simulates R2 (no account needed).
- New uploads: after the existing metadata-stripping/validation, `PHOTOS.put(key, bytes, { httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" } })`, and the images row keeps key, mime, dims, owner, with `data` NULL and a new column `storage TEXT NOT NULL DEFAULT 'd1'` set to 'r2'. If the binding is absent, fall back to today's D1 path (so a deploy without R2 still works).
- Serving: the existing image route reads by key; storage 'r2' -> `PHOTOS.get(key)` streamed with the same headers the D1 path sends today (content-type, nosniff, cache). Missing object -> 404.
- Deleting/replacing a photo also deletes the R2 object (await it; log failures, never fail the user's request because of cleanup).
- `scripts/images-to-r2.mjs` or an admin-only POST /admin/images/move-to-r2: moves D1-stored images to R2 in batches of 20 and flips storage. Pick the admin route (it runs inside the Worker with both bindings; simplest and testable). Idempotent.
- Tests: upload -> stored in R2 (assert via the served bytes and the images row storage = 'r2'), delete removes the object, the move route moves a D1 image.

## D. Email from pocketvenues.com

- FROM_EMAIL -> `hello@pocketvenues.com` in wrangler.jsonc. (Sending is enabled on the zone.) DEMO_MODE stays "true" on the preview, so nothing is sent there.

## Docs + gates
- Update SPEC.md (contact unchanged; add invites, Turnstile, R2 sections; remove "not built" lines that are now built) and README.md (config vars, the test keys, how Mike enables R2, how to set TURNSTILE_SECRET, the move-to-r2 route).
- Gates: `bash scripts/qa.sh` must exit 0 (all four steps PASS). Add node tests for every rule in A (including: unknown email in invite-only mode creates no token; used/revoked/expired codes fail; double-consume race only creates one account; allowance and can_invite enforced; withdraw is owner-only + CSRF) and B and C. Smoke: pages /join (valid + invalid), /invites at 1440 and 390 with axe clean.
