# Review round 2 (Opus adversarial review, 2026-11-01)

Scope: `git diff 51c8115 45b6076` against qa/plan-round2.md and the round 1 bar. Read only; no code changed, nothing deployed.

**Verdict:** nothing critical or high. The core invite gate holds. You cannot make an account without a valid unused invite while INVITE_ONLY is "true":
- the invite id is stored server side on the login token, so it cannot be tampered with
- claimInvite is one conditional UPDATE, so a code cannot be spent twice
- upsertUserOnLogin is only reached for an existing user or after a successful claim
- the admin routes go through mutation() (Origin + session + CSRF) and then the admin check
- withdraw is owner-only in the SQL and needs CSRF
- the allowance check is atomic inside the INSERT
- Turnstile fails closed on every path
- R2 serving keeps the access check, the allowlisted DB content type, nosniff and the sandbox CSP

The findings below are medium and low. Ranked by severity.

1. **MEDIUM. Account-existence timing oracle on /signin (non-demo).** src/routes/auth.js:116-126, src/lib/auth.js:113-126, src/lib/email.js:10-19.
   An unknown email returns right after one SELECT. A member's email also does an INSERT into login_tokens, an awaited `env.EMAIL.send` (a network call) and an INSERT into email_log. The response body is the same, but the latency gap is large and easy to measure. A script can sort member and non-member addresses by response time, which defeats the "same answer" rule. Turnstile is off in the deployed config (finding 5), so probing is limited only by 5 per IP and 5 per email per 15 minutes. Spreading the probes across many IPs gets around that.
   Fix: make both paths do the same work before responding. For an unknown email, insert a login_tokens row with `decoy = 1` (the column exists) and an email_log row with mode 'suppressed'. Move the actual send into `ctx.waitUntil(...)` for the member path, so the response never waits on the mail API.

2. **MEDIUM. The public demo invite code is live on any database loaded with the seed, and the only database binding is the preview one.** seed/demo.sql:60, scripts/demo-seed.mjs:137-148, scripts/remote-reset-demo.sh, src/lib/invites.js:24-46.
   `demo-invite-open-door-0001` is printed in README, SPEC and the smoke test. Every remote reset re-arms it for 28 days. Its inviter, demo@pocketvenues.com, has can_invite = 1. wrangler.jsonc has a single D1 (`pocket-venues`, the real id). If launch means flipping DEMO_MODE to "false" on this same database, or if anyone ever runs the reset or the seed against a launch DB, anyone who has read the repo can create accounts. Those accounts then get 5 invites each (see finding 3).
   Fix: in findValidInvite and claimInvite, refuse invites whose inviter has `is_demo = 1` unless DEMO_MODE is "true". Add "fresh D1 for launch, never the seeded one" to the README deploy checklist. Optionally, also reject the literal demo code when DEMO_MODE is not "true".

3. **MEDIUM (design). The invite tree has no brake.** migrations/0003_invites.sql:19 (`can_invite DEFAULT 1`), src/lib/invites.js:70-81, src/routes/pages.js:199-209.
   Every new account can invite 5 people at once. One leaked or sold invite therefore grows about 5x per generation (5, 25, 125, ...). Each generation needs only email addresses, and plus-addressing or a catch-all domain covers that because emails are only lowercased. Admin tools are per user: one Pause button per row on a 200-row table. There is no "pause this member and everyone below them" and no bulk revoke. Also, "Hide sender" on a hello report hides the profile but leaves `can_invite = 1`, so a reported abuser keeps inviting. The plan's "inviter not suspended" check has no suspension concept to check against.
   Fix, any of these:
   - new accounts start with can_invite = 0, or a smaller allowance, until they are N days old and have an active profile
   - an admin action that pauses a member's whole subtree via users.invited_by, with a recursive CTE
   - adminHideSender (and hiding a profile from a report) also sets the owner's can_invite = 0

4. **MEDIUM. Invite emails relay member-written text from hello@pocketvenues.com to any address.** src/routes/invites.js:18-22, 99-111.
   The subject carries the inviter's display_name (60 chars, member-chosen). The body carries a 280-char free-text note that can hold URLs. A member can withdraw and recreate invites, so the allowance does not cap sends. Only the 10-a-day limit does, per member. Combined with finding 3, that is a phishing and spam channel signed with the product's DKIM, and a risk to the domain's sending reputation. Nothing caps how many invite emails one recipient can get.
   Fix:
   - keep the note on the /join page only, and out of the email (or strip URLs from it)
   - use a fixed subject ("You are invited to Pocket Venues"), with the inviter's name in the body
   - add a global per-recipient cap, e.g. one invite email per address per 7 days, using rateLimit keyed on the recipient's hash

5. **LOW (config). Turnstile is off in the deployed config.** wrangler.jsonc:50 (`"TURNSTILE_SITE_KEY": ""`), tests/gate.test.mjs:70 asserts it stays empty.
   Every Turnstile protection exists only in local dev. Plan item B ("Set up Turnstile") is built but not switched on. Findings 1, 3 and 4 get worse while it is off. Enabling it means a widget, the site key in wrangler.jsonc, `wrangler secret put TURNSTILE_SECRET`, and updating the gate test's assertion.

6. **LOW. The test-key skip depends only on the site key.** src/lib/turnstile.js:114-121.
   With TURNSTILE_SITE_KEY set to the always-pass test key, the action and hostname checks are skipped on any host. Production cannot accept test tokens by accident unless the secret is also the test secret: a real secret rejects the dummy token, and a real site key with the test secret fails the action and hostname checks. So the only open combination is "both test values", which looks like "Turnstile on" in the README and UI.
   Fix: allow the skip only when SITE_URL's hostname is 127.0.0.1 or localhost, and fail closed otherwise.

7. **LOW. INVITE_ONLY fails open.** src/lib/invites.js:10.
   Signup reopens if the value is anything other than exactly "true": a missing var, "TRUE", "1", or a future wrangler named environment (named envs do not inherit `vars`). Nothing warns when that happens.
   Fix: open signup only when the value is exactly "false", and treat missing as invite-only.

8. **LOW. Claim and account creation are not atomic.** src/routes/auth.js:178-184.
   claimInvite commits first. Then a separate INSERT creates the user, and a third statement writes used_by_user_id. If the INSERT throws or the isolate dies in between, the invite is spent with no account. It shows as "Joined" with no name and still counts against the inviter's allowance.
   Fix: run claim + insert + used_by update as one `DB.batch`, or wrap the insert in try/catch and call releaseInvite on failure.

9. **LOW. The move-to-R2 queue can jam.** src/lib/photos.js:159-173.
   A row that keeps failing (bad base64, a persistent R2 error) stays 'd1'. The SELECT always takes the lowest 20 'd1' ids, so 20 such rows stop the move for good while the admin page keeps offering "Move the next 20".
   Fix: pass an `id > ?` cursor from the form, or mark failed rows (e.g. storage = 'd1-failed') so they are skipped.

10. **LOW. Ways to leave orphan R2 objects.** src/lib/photos.js:161-166 with src/routes/util.js:153-157, and scripts/remote-reset-demo.sh.
    - (a) If the move route SELECTs a 'd1' row, the owner then replaces or deletes the photo, and the move's put lands afterwards, the object has no row. The conditional UPDATE changes 0 rows and no cleanup runs.
    - (b) The remote reset runs `DELETE FROM images` but never empties the bucket, so every preview reset leaves objects behind.
    - (c) The reset also has no `DELETE FROM invites`. It relies on the FK cascade from `DELETE FROM users`. D1 enforces FKs, so this works today. If the cascade ever does not fire, the seed's invite INSERT hits UNIQUE(code_hash) and the reset aborts.

    None of these serve data, because serving needs a row.
    Fix: in the move route, delete the object when the UPDATE changes 0 rows. Add `DELETE FROM invites` to the reset. List and clear the bucket on reset, or accept the orphans on the preview.

11. **INFO. The CSP is widened site-wide, not only on the Turnstile pages.** src/lib/http.js:3-15.
    The script and frame allowance for challenges.cloudflare.com is now on every page, and connect-src gained it as well, though Turnstile does not need it there. The origin is not attacker-controllable, so this is acceptable. Tightening means a per-response CSP when `turnstile: true`.

12. **INFO. Invite codes travel in GET URLs.** src/routes/auth.js:67-86.
    `/join?code=` URLs land in Workers observability logs (enabled in wrangler.jsonc). The codes are bearer secrets for 30 days, visible to anyone with dashboard log access. The Referrer-Policy is strict-origin-when-cross-origin, so they do not leak through Referer. Acceptable for now.

13. **INFO (by design, noted).** In non-demo mode, someone whose invite expired or was withdrawn between opening /join and submitting the form gets "check your email", and nothing arrives. Showing the invalid-invite page there would reveal membership to anyone who submits a junk code with a target's email. Keeping it silent is the right call, but support should expect "I never got the link" from this case.

Checked and fine:
- The token is single-use (an atomic UPDATE ... RETURNING), and so is the invite.
- An existing account never spends an invite (the claim is skipped, and it is released if the account appears mid-flight).
- Codes are 128-bit and stored only as a hash.
- In non-demo mode, the response body, status and headers are the same for members and non-members (only the timing differs, see finding 1).
- adminInviteRevoke, adminCanInvite and adminMoveToR2 all require Origin + CSRF + admin, and they are idempotent.
- R2 keys are validated against a 32-hex pattern before get. A row marked 'r2' with no binding returns 404.
- An R2 put failure falls back to D1. A D1 insert failure after the put deletes the object.
- R2 delete errors are logged and swallowed, as the plan asks.
- Turnstile fails closed on a network error, a timeout, non-JSON, success != true, a wrong action or a wrong host. Replay is handled by siteverify's own duplicate check.
- The modified older tests (gate, review2, security) were adapted, not weakened.

## Fix round (2026-11-01)

Findings 1-4, 6-10 fixed; 5 and 11-13 left as they were, as asked. In-process tests use a real SQLite (node:sqlite) behind the D1 interface (`tests/d1shim.mjs`, built from the real migrations); end to end checks run against the dev server. New tests are in `tests/fixround.test.mjs`.

1. **Timing.** `createLoginLink` takes `{unknown, waitUntil}`. A stranger's address now gets a decoy token (`decoy = 1`, cannot sign anyone in) in the response, and the `email_log` row (mode `suppressed`) is written after the response. A member's token is written in the response and the mail call plus its log row go through `ctx.execCtx.waitUntil`, so the response never waits on the mail API. Both paths now do one token INSERT before answering. Invite emails are sent through `waitUntil` the same way. Demo mode (nothing is sent) keeps its writes inline so its log rows are deterministic. Tests: decoy + suppressed row, a blocked mail API does not delay the member path, and the end to end stranger path. The old "no token for a stranger" test was changed to expect the decoy.
2. **Demo invite.** `findValidInvite` and the claim refuse any invite whose inviter has `is_demo = 1` unless `DEMO_MODE` is exactly `"true"`. README deploy checklist item 6: launch on a fresh database, never the preview one. Test: refused for DEMO_MODE false / missing / "TRUE" / empty, and not spent.
3. **Brake.** (a) `hasProfile` (any artist or venue row): members see "Make your profile first, then you can invite people." instead of the form, and POST /invites returns 403 with it; admins exempt. (b) `adminHideSender` also sets `can_invite = 0` on the profile owner (admins never). (c) Admin Invites page has "Pause inviting for this member and everyone they invited" (POST `/admin/users/:id/pause-tree`, admin + CSRF): `pauseInviteTree` sets `can_invite = 0` on the user and all descendants through `users.invited_by` (recursive CTE) and revokes their waiting invites; used invites and admins are untouched. Tests: profile gate end to end, tree of 3 generations vs another tree vs an admin, the admin route (404 for members, 403 without CSRF), and the hide-sender assertion in review2. Existing invite tests now make a profile first.
4. **Invite email.** Subject is fixed: "You're invited to Pocket Venues". The body has the inviter's display name in plain text and our own join link only; no note, no other member text. The note shows on /join only (form hint says so). `invite-mail:<sha256 of address>` rate limit: 3 emails per address per 7 days across all members; past that the invite is created, the link is shown with a line saying nothing was emailed, and nothing is sent. Tests: email content (only link is ours, name escaped), and the 4th invite to one address, then a second member hitting the same cap. The cap counter also runs in demo mode (nothing is sent there anyway) so it can be tested.
6. **Test key.** The always-pass key skips the action/hostname checks only when `SITE_URL` host is `localhost` or `127.0.0.1`; anywhere else, including an unparseable SITE_URL, it fails closed. Test covers localhost, 127.0.0.1, workers.dev, pocketvenues.com, a lookalike host and empty.
7. **INVITE_ONLY.** `inviteOnly` is `value !== "false"`: only exactly `"false"` opens signup; missing, "TRUE", "0", " false" etc. mean invite-only. The gate test server already passes `INVITE_ONLY:false`, so no config change. README row updated.
8. **Atomic claim.** `claimInviteAndCreateUser` runs claim + user insert + `used_by_user_id` as one `DB.batch` (one transaction). If the insert throws, the batch rolls back and the invite is unspent (the request gets the friendly 500 page); if the address already has an account, the claim is released and they just sign in. Tests: success, an insert forced to fail by a trigger leaves the invite unspent and still usable, existing-account keeps the invite, spent invite creates nothing.
9. **Move to R2.** `movePhotosToR2(env, batch, afterId)` selects `id > afterId` and returns `next` (last id handled, null on a short batch). The admin page passes it as a hidden `after` field and the redirect carries `&after=`. Test: 20 failing rows then 5 good ones; the cursor reaches the good ones and the bad rows stay in D1.
10. **Reset script.** `scripts/remote-reset-demo.sh` now has `DELETE FROM invites` before `DELETE FROM users`. Not run. The R2 orphan items (10a, 10b) were not asked for and are unchanged.

Left as is: 5 (Turnstile key arrives when the widget exists; the gate test still asserts it is empty), 11, 12, 13.
