// Suspend and restore a member, and the admin action log (card 1.7, plan sections 6.18, 6.21 and 7.3).
import test from "node:test";
import assert from "node:assert/strict";
import { Client, adminUser, demoUser, newUser, createArtist, createVenue, createTour, future, sql, stripTags, rnd, TS_TOKEN, BASE } from "./helpers.mjs";

const idOf = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;
const NOTE = "Hello there, I would love to play your space sometime this year.";
const ADMIN_ID = 2;
const lastLog = (action, targetId) => sql(`SELECT * FROM admin_log WHERE action = '${action}'${targetId ? ` AND target_id = ${targetId}` : ""} ORDER BY id DESC LIMIT 1`)[0];
const logCount = () => sql(`SELECT COUNT(*) AS n FROM admin_log`)[0].n;

test("suspend and restore routes and the action log are admin only", async () => {
  const demo = await demoUser();
  const m = await newUser("guarded");
  const id = idOf(m.email);
  for (const p of ["/admin/log", `/admin/members/${id}/suspend`]) {
    assert.equal((await new Client().get(p)).status, 404, `signed out ${p}`);
    assert.equal((await demo.get(p)).status, 404, `non-admin ${p}`);
  }
  assert.equal((await demo.post(`/admin/users/${id}/suspend`, { reason: "x", confirm: "1" })).status, 404);
  assert.equal((await demo.post(`/admin/users/${id}/restore`, {})).status, 404);
  assert.equal(sql(`SELECT suspended_at FROM users WHERE id = ${id}`)[0].suspended_at, null);
  const admin = await adminUser();
  assert.equal((await admin.get("/admin/log")).status, 200);
  assert.equal((await admin.get(`/admin/members/${id}/suspend`)).status, 200);
  assert.equal((await admin.get("/admin/members/999999999/suspend")).status, 404);
  assert.equal((await admin.post("/admin/users/999999999/suspend", { reason: "x", confirm: "1" })).status, 404);
  assert.equal((await admin.post("/admin/users/999999999/restore", {})).status, 404);
});

test("an admin cannot suspend their own account", async () => {
  const admin = await adminUser();
  const page = await admin.get(`/admin/members/${ADMIN_ID}`);
  assert.match(stripTags(page.text), /You cannot suspend your own account/);
  assert.doesNotMatch(page.text, new RegExp(`/admin/members/${ADMIN_ID}/suspend`));
  assert.equal((await admin.get(`/admin/members/${ADMIN_ID}/suspend`)).status, 403);
  const r = await admin.post(`/admin/users/${ADMIN_ID}/suspend`, { reason: "testing myself", confirm: "1" });
  assert.equal(r.status, 403);
  assert.match(stripTags(r.text), /cannot suspend their own account/);
  assert.equal(sql(`SELECT suspended_at FROM users WHERE id = ${ADMIN_ID}`)[0].suspended_at, null);
  assert.equal((await admin.get("/admin")).status, 200, "the admin is still signed in");
});

test("suspending needs the confirm page and a reason, plus the usual CSRF and origin checks", async () => {
  const admin = await adminUser();
  const m = await newUser("confirm");
  const id = idOf(m.email);
  const member = await admin.get(`/admin/members/${id}`);
  assert.ok(member.text.includes(`href="/admin/members/${id}/suspend"`), "the member page links to the confirm page");
  const confirm = await admin.get(`/admin/members/${id}/suspend`);
  const text = stripTags(confirm.text);
  assert.match(text, /Suspend Test confirm\?/);
  for (const effect of [/sessions end/, /like an address with no account/, /leave every public page, search, alert and the digest/, /hellos waiting for an answer are withdrawn/, /waiting invites stop working/]) assert.match(text, effect);
  assert.match(confirm.text, /name="reason"[^>]* required/);
  assert.match(confirm.text, /name="confirm" value="1"/);
  assert.doesNotMatch(text, /[–—!]/);

  const noConfirm = await admin.post(`/admin/users/${id}/suspend`, { reason: "spam" });
  assert.equal(noConfirm.status, 200, "without confirm=1 the confirm page is shown");
  assert.match(stripTags(noConfirm.text), /Suspend Test confirm\?/);
  const noReason = await admin.post(`/admin/users/${id}/suspend`, { reason: "   ", confirm: "1" });
  assert.equal(noReason.status, 422);
  assert.match(stripTags(noReason.text), /Add a reason/);
  const tooLong = await admin.post(`/admin/users/${id}/suspend`, { reason: "x".repeat(501), confirm: "1" });
  assert.equal(tooLong.status, 422);
  assert.equal((await admin.post(`/admin/users/${id}/suspend`, { reason: "spam", confirm: "1" }, { csrf: false })).status, 403);
  assert.equal((await admin.post(`/admin/users/${id}/suspend`, { reason: "spam", confirm: "1" }, { origin: "https://evil.example" })).status, 403);
  assert.equal(sql(`SELECT suspended_at FROM users WHERE id = ${id}`)[0].suspended_at, null, "none of those suspended anyone");
  assert.equal((await m.get("/dashboard")).status, 200, "the member is still signed in");
});

test("suspending ends sessions, refuses sign-in like an unknown address, hides everything, closes hellos and invites; restore brings sign-in and visibility back", async () => {
  const admin = await adminUser();
  const tag = rnd(5);
  const bad = await newUser("suspendee");
  const badId = idOf(bad.email);
  const art = await createArtist(bad, { name: `Suspended Artist ${tag}`, place: "Presque Isle, ME" });
  const ven = await createVenue(bad, { name: `Suspended Venue ${tag}`, place: "Presque Isle, ME" });
  const tour = await createTour(bad, art.id, { title: `Suspended Tour ${tag}`, stops: [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Albany, NY", from: future(40), to: future(40) }] });

  // A host nearby with alerts on gets an alert for the tour.
  const host = await newUser("suspend-host");
  const hostVen = await createVenue(host, { name: `Alert Host ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const alertRows = () => sql(`SELECT COUNT(*) AS n FROM tour_alerts WHERE tour_id = ${tour.id} AND venue_id = ${hostVen.id}`)[0].n;
  // The host's venue was made after the tour, which reconciles alerts for that venue.
  assert.equal(alertRows(), 1, "the host is alerted before the suspension");

  // A pending hello to them, a pending hello from them, and an accepted connection.
  const writer = await newUser("suspend-writer");
  const wArt = await createArtist(writer, { name: `Writer Artist ${tag}` });
  assert.equal((await writer.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${wArt.id}`, note: NOTE })).status, 303);
  const toThem = sql(`SELECT id FROM hellos WHERE from_user_id = ${idOf(writer.email)} AND to_user_id = ${badId}`)[0].id;
  const friend = await newUser("suspend-friend");
  const fVen = await createVenue(friend, { name: `Friend Venue ${tag}` });
  const fArt = await createArtist(friend, { name: `Friend Artist ${tag}` });
  assert.equal((await bad.post("/hello/new", { to: `v:${fVen.slug}`, from: `a:${art.id}`, note: NOTE })).status, 303);
  assert.equal((await bad.post("/hello/new", { to: `a:${fArt.slug}`, from: `v:${ven.id}`, note: NOTE })).status, 303);
  const fromThem = sql(`SELECT id FROM hellos WHERE from_user_id = ${badId} AND to_type = 'venue' AND to_id = ${fVen.id}`)[0].id;
  const accepted = sql(`SELECT id FROM hellos WHERE from_user_id = ${badId} AND to_type = 'artist' AND to_id = ${fArt.id}`)[0].id;
  assert.equal((await friend.post(`/dashboard/hellos/${accepted}/accept`, {})).status, 303);
  const venContact = ven.form.contact_value;
  assert.ok((await friend.get(`/dashboard/hellos/${accepted}`)).text.includes(venContact), "the friend sees their contact before");

  // A waiting invite of theirs, and an unspent sign-in link.
  const inv = await bad.post("/invites", { email: `their-invite-${rnd(6)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN });
  const code = new URL((inv.text.match(/name="invite_link" readonly value="([^"]+)"/) || [])[1].replace(/&amp;/g, "&")).searchParams.get("code");
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 200, "their invite works before");
  const early = await new Client().requestLink(bad.email, { invite: "" });
  assert.ok(early.link, "an unspent link from before the suspension");

  // Visible before.
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 200);
  assert.equal((await new Client().get(`/v/${ven.slug}`)).status, 200);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 200);
  const search = () => new Client().get(`/artists?near=${encodeURIComponent("Presque Isle, ME")}&radius=25`);
  const vsearch = () => new Client().get(`/venues?near=${encodeURIComponent("Presque Isle, ME")}&radius=25`);
  assert.ok((await search()).text.includes(`Suspended Artist ${tag}`), "in artist search before");
  assert.ok((await vsearch()).text.includes(`Suspended Venue ${tag}`), "in venue search before");
  // A moderator hid one profile before: restore must leave it hidden.
  const modHidden = await createArtist(bad, { name: `Moderator Hidden ${tag}` });
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${modHidden.id}`);

  // ---- suspend ----
  const suspLogs = () => sql(`SELECT COUNT(*) AS n FROM admin_log WHERE action = 'member_suspended' AND target_id = ${badId}`)[0].n;
  const reason = `Repeated unwanted hellos <b>${tag}</b>`;
  const r = await admin.post(`/admin/users/${badId}/suspend`, { reason, confirm: "1" });
  assert.equal(r.status, 303);
  assert.equal(r.location, `/admin/members/${badId}?notice=suspended`);
  const u = sql(`SELECT suspended_at, suspended_reason, suspended_by, can_invite FROM users WHERE id = ${badId}`)[0];
  assert.ok(u.suspended_at);
  assert.equal(u.suspended_reason, reason);
  assert.equal(u.suspended_by, ADMIN_ID);
  assert.equal(u.can_invite, 0);

  // sessions end
  assert.equal(sql(`SELECT COUNT(*) AS n FROM sessions WHERE user_id = ${badId}`)[0].n, 0);
  const dash = await bad.get("/dashboard");
  assert.ok([302, 303].includes(dash.status) && /\/signin/.test(dash.location), "their old cookie no longer signs them in");

  // sign-in answers like an unknown address, even with a valid invite code in hand
  const unknownEmail = `nobody-${rnd(8)}@example.test`;
  const asUnknown = await new Client().requestLink(unknownEmail, { invite: "" });
  const asSuspended = await new Client().requestLink(bad.email);
  assert.equal(asSuspended.status, asUnknown.status);
  assert.equal(asSuspended.link, null, "no working link");
  assert.equal(stripTags(asSuspended.text), stripTags(asUnknown.text), "the same page as an address with no account");
  assert.equal(sql(`SELECT decoy FROM login_tokens WHERE email = '${bad.email}' ORDER BY id DESC LIMIT 1`)[0].decoy, 1, "only a decoy token");
  const v = await new Client().get(early.link);
  assert.equal(v.status, 400, "the link from before the suspension is spent");
  const token = new URL(early.link, BASE).searchParams.get("token");
  assert.equal((await new Client().post("/auth/verify", { token }, { csrf: false })).status, 400);

  // hidden from public pages, search, alerts
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 404);
  assert.equal((await new Client().get(`/v/${ven.slug}`)).status, 404);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 404);
  assert.equal((await host.get(`/a/${art.slug}`)).status, 404, "a signed-in member cannot see it either");
  assert.ok(!(await search()).text.includes(`Suspended Artist ${tag}`), "gone from artist search");
  assert.ok(!(await vsearch()).text.includes(`Suspended Venue ${tag}`), "gone from venue search");
  assert.ok(!(await new Client().get(`/passing-through?near=${encodeURIComponent("Burlington, VT")}&radius=25`)).text.includes(`Suspended Tour ${tag}`), "gone from passing through");
  assert.equal(alertRows(), 0, "the unanswered alert is gone");
  assert.ok(!(await host.get("/dashboard/alerts?limit=400")).text.includes(`Suspended Artist ${tag}`), "gone from the host's alert feed");
  assert.equal(sql(`SELECT admin_hidden FROM artists WHERE id = ${modHidden.id}`)[0].admin_hidden, 1, "a moderator's hide is kept as it was");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM artists WHERE user_id = ${badId}`)[0].n, 2, "nothing is deleted");

  // hellos: pending ones withdrawn both ways, the accepted one closes for the other person
  assert.equal(sql(`SELECT status FROM hellos WHERE id = ${toThem}`)[0].status, "withdrawn");
  assert.equal(sql(`SELECT status FROM hellos WHERE id = ${fromThem}`)[0].status, "withdrawn");
  assert.equal(sql(`SELECT status FROM hellos WHERE id = ${accepted}`)[0].status, "accepted", "the accepted row is kept as a record");
  const fInbox = await friend.get(`/dashboard/hellos/${accepted}`);
  assert.ok(!fInbox.text.includes(venContact), "their contact details are hidden");
  assert.match(stripTags(fInbox.text), /This connection is no longer active/);

  // invites stop
  assert.ok(sql(`SELECT revoked_at FROM invites WHERE inviter_user_id = ${badId}`).every((x) => x.revoked_at), "every waiting invite is withdrawn");
  assert.equal((await new Client().get(`/join?code=${code}`)).status, 410);

  // the log and the admin screens
  assert.equal(suspLogs(), 1);
  const log = lastLog("member_suspended", badId);
  assert.equal(log.admin_user_id, ADMIN_ID);
  assert.equal(log.target_type, "user");
  assert.equal(log.note, reason);
  const logPage = await admin.get("/admin/log");
  assert.ok(!logPage.text.includes(`<b>${tag}</b>`), "the reason is escaped");
  assert.ok(logPage.text.includes(`&lt;b&gt;${tag}&lt;/b&gt;`));
  const times = [...logPage.text.matchAll(/datetime="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(times.length > 1 && times.every((t, i) => i === 0 || times[i - 1] >= t), "newest first");
  const entry = stripTags(logPage.text.split('<li class="log-row"').find((x) => x.includes(`/admin/members/${badId}"`) && x.includes('data-action="member_suspended"')) || "");
  assert.match(entry, /Pocket Venues Admin suspended Test suspendee/);
  assert.ok(entry.includes(`Repeated unwanted hellos <b>${tag}</b>`));
  const mp = await admin.get(`/admin/members/${badId}`);
  const mpText = stripTags(mp.text);
  assert.match(mpText, /Status Suspended/);
  assert.ok(mpText.includes(`Repeated unwanted hellos <b>${tag}</b>`), "the reason shows on the member page");
  assert.match(mpText, /hidden while the member is suspended/);
  assert.match(mp.text, new RegExp(`action="/admin/users/${badId}/restore"`));
  assert.ok((await admin.get("/admin/members?filter=suspended")).text.includes(bad.email), "listed under Suspended");
  assert.ok(!(await admin.get("/admin/members?filter=suspended")).text.includes(host.email));
  assert.equal((await admin.get(`/admin/members/${badId}/suspend`)).status, 303, "the confirm page sends a suspended member back to their page");
  assert.doesNotMatch(mp.text, />Allow inviting</, "no Allow inviting while suspended");
  assert.match(mpText, /Inviting stays paused while they are suspended/);
  const allow = await admin.post(`/admin/users/${badId}/can-invite`, { value: "1", return: `/admin/members/${badId}` });
  assert.equal(allow.location, `/admin/members/${badId}?notice=suspended_no_invite`);
  assert.equal(sql(`SELECT can_invite FROM users WHERE id = ${badId}`)[0].can_invite, 0, "inviting cannot be allowed while suspended");
  const twice = await admin.post(`/admin/users/${badId}/suspend`, { reason: "again", confirm: "1" });
  assert.equal(twice.status, 303);
  assert.equal(suspLogs(), 1, "suspending twice logs once");

  // ---- restore ----
  const back = await admin.post(`/admin/users/${badId}/restore`, { note: `Talked it through ${tag}` });
  assert.equal(back.status, 303);
  assert.equal(back.location, `/admin/members/${badId}?notice=restored`);
  const after = sql(`SELECT suspended_at, suspended_reason, suspended_by, can_invite FROM users WHERE id = ${badId}`)[0];
  assert.equal(after.suspended_at, null);
  assert.equal(after.can_invite, 0, "inviting stays paused");
  assert.equal(lastLog("member_restored", badId).note, `Talked it through ${tag}`);
  assert.equal((await new Client().get(`/a/${art.slug}`)).status, 200);
  assert.equal((await new Client().get(`/v/${ven.slug}`)).status, 200);
  assert.equal((await new Client().get(`/t/${tour.id}`)).status, 200);
  assert.ok((await search()).text.includes(`Suspended Artist ${tag}`), "back in search");
  assert.equal(sql(`SELECT admin_hidden FROM artists WHERE id = ${modHidden.id}`)[0].admin_hidden, 1, "the moderator's hide stays after restore");
  assert.equal(alertRows(), 1, "the host is alerted again");
  assert.ok((await friend.get(`/dashboard/hellos/${accepted}`)).text.includes(venContact), "the accepted connection shows contact again");
  assert.equal(sql(`SELECT status FROM hellos WHERE id = ${toThem}`)[0].status, "withdrawn", "withdrawn hellos stay withdrawn");
  const again = await new Client().requestLink(bad.email, { invite: "" });
  assert.ok(again.link, "they can sign in again");
  assert.equal((await admin.post(`/admin/users/${badId}/restore`, {})).location, `/admin/members/${badId}?notice=not_suspended`);
  assert.match(stripTags((await admin.get(`/admin/members/${badId}`)).text), /Status Inviting paused/);
});

test("with open signup, a suspended address gets the same answer as a stranger, and its demo link never signs in", async () => {
  const admin = await adminUser();
  const bad = await newUser("open-suspendee");
  const badId = idOf(bad.email);
  assert.equal((await admin.post(`/admin/users/${badId}/suspend`, { reason: "open signup check", confirm: "1" })).status, 303);
  assert.equal((await admin.post("/admin/settings", { key: "invite_only", value: "false", confirm: "1" })).status, 303);
  try {
    const stranger = `stranger-${rnd(8)}@example.test`;
    const a = await new Client().requestLink(stranger, { invite: "" });
    const b = await new Client().requestLink(bad.email, { invite: "" });
    assert.equal(b.status, a.status);
    assert.ok(a.link && b.link, "both get a link on screen in demo mode");
    const norm = (t, email) => stripTags(t).split(email).join("EMAIL");
    assert.equal(norm(b.text, bad.email), norm(a.text, stranger), "the same page apart from the address");
    const c = new Client();
    assert.equal((await c.get(b.link)).status, 200, "the decoy looks live");
    const token = new URL(b.link, BASE).searchParams.get("token");
    const v = await c.post("/auth/verify", { token }, { csrf: false });
    assert.equal(v.status, 400, "but never signs in");
    assert.equal(sql(`SELECT COUNT(*) AS n FROM sessions WHERE user_id = ${badId}`)[0].n, 0);
  } finally {
    await admin.post("/admin/settings", { key: "invite_only", value: "true" });
    await admin.post(`/admin/users/${badId}/restore`, {});
  }
  assert.equal(sql(`SELECT value FROM settings WHERE key = 'invite_only'`)[0].value, "true", "signup is invite-only again");
});

test("every admin action writes the log: inviting, branch, invite withdraw, settings, report hide, hide sender, dismiss", async () => {
  const admin = await adminUser();
  const m = await newUser("logged");
  const id = idOf(m.email);
  const n0 = logCount();
  await admin.post(`/admin/users/${id}/can-invite`, { value: "0" });
  assert.equal(lastLog("inviting_paused", id).admin_user_id, ADMIN_ID);
  await admin.post(`/admin/users/${id}/can-invite`, { value: "0" });
  assert.equal(logCount(), n0 + 1, "a no-change toggle is not logged");
  await admin.post(`/admin/users/${id}/can-invite`, { value: "1" });
  assert.ok(lastLog("inviting_allowed", id));
  await admin.post(`/admin/users/${id}/pause-tree`, {});
  assert.ok(lastLog("branch_paused", id));

  const made = await admin.post("/invites", { email: `revoke-${rnd(6)}@example.test`, note: "", "cf-turnstile-response": TS_TOKEN });
  assert.equal(made.status, 200);
  const invId = sql(`SELECT id FROM invites WHERE inviter_user_id = ${ADMIN_ID} ORDER BY id DESC LIMIT 1`)[0].id;
  assert.equal(lastLog("invite_created", invId).admin_user_id, ADMIN_ID, "an admin's founder invite is logged");
  await admin.post(`/admin/invites/${invId}/revoke`, {});
  assert.ok(lastLog("invite_withdrawn", invId));

  const cur = sql(`SELECT value FROM settings WHERE key = 'invites_per_member'`)[0]?.value;
  await admin.post("/admin/settings", { key: "invites_per_member", value: "7" });
  assert.match(lastLog("setting_changed").note, /Invites per member: 7/);
  await admin.post("/admin/settings", { key: "invites_per_member", value: cur ?? "5" });

  // reports: hide a profile, hide a hello sender, dismiss
  const owner = await newUser("reported");
  const art = await createArtist(owner);
  const reporter = await newUser("reporter");
  const rid = (type, target) => {
    sql(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, details, created_at) VALUES (${idOf(reporter.email)}, '${type}', ${target}, 'spam', 'x', '2026-11-20T00:00:00.000Z')`);
    return sql(`SELECT id FROM reports ORDER BY id DESC LIMIT 1`)[0].id;
  };
  const r1 = rid("artist", art.id);
  assert.equal((await admin.post(`/admin/reports/${r1}/act`, { action: "hide_profile", note: "Hide note 1" })).status, 303);
  const hid = lastLog("profile_hidden", art.id);
  assert.equal(hid.target_type, "artist");
  assert.equal(hid.note, "Hide note 1", "the admin's own note, not a canned one");
  const r2 = rid("artist", art.id);
  assert.equal((await admin.post(`/admin/reports/${r2}/act`, { action: "dismiss", note: "Dismiss note 2" })).status, 303);
  assert.ok(lastLog("report_dismissed", r2));
  assert.equal((await admin.post(`/admin/reports/999999999/act`, { action: "dismiss", note: "n" })).status, 404);
  const sender = await newUser("sender");
  const sArt = await createArtist(sender);
  sql(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, details, created_at, sender_type, sender_id) VALUES (${idOf(reporter.email)}, 'hello', 1, 'harassment', 'x', '2026-11-20T00:00:00.000Z', 'artist', ${sArt.id})`);
  const r3 = sql(`SELECT id FROM reports ORDER BY id DESC LIMIT 1`)[0].id;
  assert.equal((await admin.post(`/admin/reports/${r3}/act`, { action: "hide_sender", note: "Sender note 3" })).status, 303);
  assert.equal(lastLog("sender_hidden", sArt.id).target_type, "artist");

  const page = await admin.get("/admin/log");
  const text = stripTags(page.text);
  for (const s of ["paused inviting for Test logged", "allowed inviting for Test logged", "paused inviting for the whole branch of Test logged", "withdrew an invite to revoke-", "changed a setting", "Invites per member: 7", `hid the artist profile`, "the sender of a reported hello", `dismissed report ${r2}`]) assert.ok(text.includes(s), s);
  assert.doesNotMatch(text, /[–—!]/);
  const home = stripTags((await admin.get("/admin")).text);
  const n = logCount();
  assert.match(home, new RegExp(`Action log ${n} actions?`));
  assert.ok((await admin.get("/admin")).text.includes('href="/admin/log"'));
});
