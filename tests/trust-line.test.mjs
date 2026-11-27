// The trust line under a profile's name, the Say hello bar, and the dashboard checklist links (card 2.3, plan 6.12).
import test from "node:test";
import assert from "node:assert/strict";
import { Client, newUser, createArtist, createVenue, sql, stripTags } from "./helpers.mjs";

const uid = (email) => sql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;
const trust = (html) => {
  const m = html.match(/<p class="trust-line">([\s\S]*?)<\/p>/);
  return m ? stripTags(m[1]).replace(/\s+/g, " ").trim() : null;
};
const setInviter = (member, inviterId) => sql(`UPDATE users SET invited_by = ${inviterId === null ? "NULL" : inviterId} WHERE email = '${member.email}'`);

test("a founder's trust line has no Invited by", async () => {
  const c = await newUser("founder");
  const a = await createArtist(c);
  const v = await createVenue(c);
  setInviter(c, null);
  const guest = new Client();
  for (const url of [`/a/${a.slug}`, `/v/${v.slug}`]) {
    const t = trust((await guest.get(url)).text);
    assert.match(t, /^Email verified · Member since [A-Z][a-z]{2} \d{4}$/, `${url}: ${t}`);
    assert.doesNotMatch(t, /Invited by/);
  }
});

test("an invited member's trust line shows the inviter's display name and never an email", async () => {
  const inviter = await newUser("sponsor");
  await createArtist(inviter);
  const c = await newUser("guest");
  const a = await createArtist(c);
  const v = await createVenue(c);
  setInviter(c, uid(inviter.email));
  const guest = new Client();
  for (const url of [`/a/${a.slug}`, `/v/${v.slug}`]) {
    const r = await guest.get(url);
    assert.match(trust(r.text), /· Invited by Test sponsor$/, url);
    assert.ok(!r.text.includes(inviter.email), "the inviter's email is not on the page");
  }
  // a display name saved as an email address is never shown
  sql(`UPDATE users SET display_name = '${inviter.email}' WHERE email = '${inviter.email}'`);
  const re = await guest.get(`/a/${a.slug}`);
  assert.doesNotMatch(trust(re.text), /Invited by/);
  assert.ok(!re.text.includes(inviter.email), "an email saved as a display name stays off the page");
  // no display name: leave Invited by out, never fall back to the email
  sql(`UPDATE users SET display_name = NULL WHERE email = '${inviter.email}'`);
  const r = await guest.get(`/a/${a.slug}`);
  assert.doesNotMatch(trust(r.text), /Invited by/);
  assert.ok(!r.text.includes(inviter.email));
});

test("Invited by is left out when the inviter is suspended or hidden", async () => {
  const inviter = await newUser("gone");
  const ia = await createArtist(inviter);
  const c = await newUser("kept");
  const a = await createArtist(c);
  setInviter(c, uid(inviter.email));
  const guest = new Client();
  assert.match(trust((await guest.get(`/a/${a.slug}`)).text), /Invited by Test gone/);
  // every profile of the inviter hidden by a moderator
  sql(`UPDATE artists SET admin_hidden = 1 WHERE id = ${ia.id}`);
  assert.doesNotMatch(trust((await guest.get(`/a/${a.slug}`)).text), /Invited by/);
  sql(`UPDATE artists SET admin_hidden = 0 WHERE id = ${ia.id}`);
  assert.match(trust((await guest.get(`/a/${a.slug}`)).text), /Invited by Test gone/);
  // suspended, the way suspendMember leaves them
  sql(`UPDATE users SET suspended_at = '2026-11-20T00:00:00.000Z' WHERE email = '${inviter.email}'`);
  sql(`UPDATE artists SET admin_hidden = 2 WHERE id = ${ia.id}`);
  const r = await guest.get(`/a/${a.slug}`);
  assert.equal(r.status, 200);
  const t = trust(r.text);
  assert.match(t, /^Email verified · Member since/);
  assert.doesNotMatch(t, /Invited by/);
  assert.ok(!stripTags(r.text).includes("Test gone"));
});

test("profile pages carry the Say hello bar for visitors and not for the owner", async () => {
  const owner = await newUser("barowner");
  const a = await createArtist(owner);
  const v = await createVenue(owner);
  const visitor = await newUser("visitor");
  for (const [url, hello] of [[`/a/${a.slug}`, `/hello/new?to=a:${a.slug}`], [`/v/${v.slug}`, `/hello/new?to=v:${v.slug}`]]) {
    const bar = (await visitor.get(url)).text.match(/<div class="sticky-bar">[\s\S]*?<\/div><\/div>/);
    assert.ok(bar, `bar on ${url}`);
    assert.ok(bar[0].includes(`href="${hello}"`) && /Say hello/.test(bar[0]), `bar points at the page's own hello: ${bar[0]}`);
    assert.doesNotMatch((await owner.get(url)).text, /class="sticky-bar"/, "no bar on your own page");
  }
  const guestBar = (await new Client().get(`/a/${a.slug}`)).text.match(/<div class="sticky-bar">[\s\S]*?<\/div><\/div>/)[0];
  assert.match(guestBar, /href="\/signin\?next=/);
});

test("dashboard checklist steps open the editor tab that holds the field", async () => {
  const c = await newUser("steps");
  const a = await createArtist(c, { bio: "Short bio.", website: "", social: "", embed1: "" });
  const v = await createVenue(c, { description: "Short.", access_note: "", offers: [] });
  const step = (html, text) => {
    const m = html.match(new RegExp(`<li class="[^"]*"><svg[\\s\\S]*?<a href="([^"]+)">${text}</a>`));
    assert.ok(m, `step "${text}" is a link`);
    return m[1].replace(/&amp;/g, "&");
  };
  const ad = (await c.get(`/dashboard?profile=a:${a.id}`)).text;
  assert.match(ad, /\d of 5 done/);
  const ae = `/dashboard/artists/${a.id}/edit`;
  assert.equal(step(ad, "Add a photo"), `${ae}#photo`);
  assert.equal(step(ad, "Write a bio of at least 40 words"), ae);
  assert.equal(step(ad, "Add a song to listen to"), `${ae}?tab=music`);
  assert.equal(step(ad, "Add a website or social link"), `${ae}?tab=music`);
  assert.equal(step(ad, "Post a passing through tour"), `${ae}?tab=shows#tours`);
  const showsTab = (await c.get(`${ae}?tab=shows`)).text;
  assert.ok(showsTab.includes(`id="tours"`) && showsTab.includes(`href="/dashboard/tours/new?artist=${a.id}"`), "the Shows tab carries the Post a tour link");
  const vd = (await c.get(`/dashboard?profile=v:${v.id}`)).text;
  assert.match(vd, /\d of 5 done/);
  const ve = `/dashboard/venues/${v.id}/edit`;
  assert.equal(step(vd, "Add a photo"), `${ve}#photo`);
  assert.equal(step(vd, "Describe your space in at least 40 words"), ve);
  assert.equal(step(vd, "Add an access note"), `${ve}?tab=space`);
  assert.equal(step(vd, "Tell artists what you offer"), `${ve}?tab=space`);
  assert.equal(step(vd, "Turn on touring alerts"), `${ve}?tab=alerts`);
  // each target opens, on the tab it names
  for (const href of [`${ae}?tab=music`, `${ve}?tab=space`, `${ve}?tab=alerts`, `${ae}`]) assert.equal((await c.get(href)).status, 200, href);
  // a step already done still opens its tab
  sql(`UPDATE venues SET alerts_on = 1 WHERE id = ${v.id}`);
  const vd2 = (await c.get(`/dashboard?profile=v:${v.id}`)).text;
  assert.match(vd2, new RegExp(`<li class="is-done"><svg(?:(?!</li>)[\\s\\S])*?<a href="${ve}\\?tab=alerts">Turn on touring alerts</a>`));
});
