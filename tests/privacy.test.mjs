import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, Client, stripTags, rnd, BASE } from "./helpers.mjs";
import { firstHelloId, helloIds } from "./helpers.mjs";

const PUBLIC_PAGES = ["/", "/venues?radius=250", "/venues?radius=250&page=2", "/artists?radius=250", "/passing-through?radius=250", "/about", "/safety", "/faq", "/api/places?q=mont"];

test("private street address never appears in any non-owner response", async () => {
  const owner = await newUser("host");
  const stranger = await newUser("stranger");
  const addr = `${1000 + Math.floor(Math.random() * 8000)} Quince Hollow Lane ${rnd(5)}`;
  const contact = `private-${rnd(8)}@example.test`;
  const ven = await createVenue(owner, { name: "Hidden Address " + rnd(4), private_address: addr, contact_value: contact });
  const art = await createArtist(owner, { contact_value: `artist-${rnd(8)}@example.test` });

  const viewers = { anonymous: new Client(), stranger };
  const urls = [...PUBLIC_PAGES, `/v/${ven.slug}`, `/a/${art.slug}`, `/venues?near=${encodeURIComponent("Montpelier, VT")}&radius=10`, `/hello/new?to=v:${ven.slug}`, "/dashboard", "/dashboard/alerts", "/dashboard/hellos"];
  for (const [who, client] of Object.entries(viewers)) {
    for (const u of urls) {
      const r = await client.get(u);
      for (const secret of [addr, contact, art.form.contact_value, owner.email]) {
        assert.equal(r.text.includes(secret), false, `${who} saw "${secret}" at ${u}`);
        assert.equal(r.text.includes(encodeURIComponent(secret)), false, `${who} saw encoded "${secret}" at ${u}`);
      }
      assert.equal(r.text.includes("Quince Hollow"), false, `${who} at ${u}`);
    }
  }

  // Owner: sees the address only inside the edit form, never on the public page.
  const edit = await owner.get(`/dashboard/venues/${ven.id}/edit?tab=space`);
  assert.ok(edit.text.includes(addr), "owner sees their own address in the editor");
  const ownPublic = await owner.get(`/v/${ven.slug}`);
  assert.equal(ownPublic.text.includes(addr), false, "not even on the owner's public view");
  for (const u of ["/dashboard", "/dashboard/alerts", `/v/${ven.slug}`, "/venues?radius=250"]) {
    assert.equal((await owner.get(u)).text.includes(addr), false, `owner at ${u}`);
  }
  assert.match(stripTags(ownPublic.text), /Exact address is shared only after you both agree/);
});

test("demo seed addresses and contact values are not on any public page", async () => {
  const anon = new Client();
  const seen = [];
  const slugs = new Set();
  for (const u of ["/venues?radius=250", "/venues?radius=250&page=2", "/artists?radius=250", "/artists?radius=250&page=2"]) {
    const r = await anon.get(u);
    seen.push(r.text);
    for (const m of r.text.matchAll(/href="\/([av])\/([a-z0-9-]+)"/g)) slugs.add(`/${m[1]}/${m[2]}`);
  }
  assert.ok(slugs.size >= 40, "crawled the demo profiles: " + slugs.size);
  for (const s of slugs) seen.push((await anon.get(s)).text);
  const all = seen.join("\n");
  assert.equal(/not a real address/.test(all), false, "no seeded private address");
  assert.equal(/@example\.invalid/.test(all), false, "no seeded contact value");
  assert.equal(/seed\.pocketvenues\.invalid/.test(all), false, "no owner email");
  assert.equal(/demo@pocketvenues\.com/.test(all), false);
});

test("contact details stay hidden until a hello is accepted, and then only the two people see them", async () => {
  const a = await newUser("player");
  const h = await newUser("hoster");
  const nosy = await newUser("nosy");
  const aContact = `player-${rnd(8)}@example.test`;
  const hContact = `host-${rnd(8)}@example.test`;
  const art = await createArtist(a, { contact_value: aContact });
  const ven = await createVenue(h, { contact_value: hContact });

  const sent = await a.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "We would love to play your room this spring, if you have a free weekend." });
  assert.equal(sent.status, 303);

  // Sender's Sent tab while pending: no contact value.
  const sentTab = await a.get("/dashboard/hellos?tab=sent");
  assert.match(stripTags(sentTab.text), /Waiting/);
  assert.equal(sentTab.text.includes(hContact), false, "unaccepted sender never sees the contact value");
  // Recipient while pending: sees the note and sender profile, not the sender's contact.
  const inbox = await h.get("/dashboard/hellos");
  assert.match(inbox.text, /We would love to play your room/);
  assert.equal(inbox.text.includes(aContact), false, "recipient does not see the sender's contact before accepting");
  const hid = await firstHelloId(h);
  const pending = await h.get(`/dashboard/hellos/${hid}`);
  assert.equal(pending.text.includes(aContact), false, "the hello page does not show the sender's contact before accepting");

  const acc = await h.post(`/dashboard/hellos/${hid}/accept`, {});
  assert.equal(acc.status, 303);
  const after = await h.get(`/dashboard/hellos/${hid}`);
  assert.ok(after.text.includes(aContact), "recipient now sees the artist's contact");
  assert.ok(after.text.includes(hContact), "and their own");
  assert.match(after.text, /safety guide/);
  const aAfter = await a.get(`/dashboard/hellos/${hid}`);
  assert.ok(aAfter.text.includes(hContact), "sender now sees the host's contact");

  // Everyone else still sees nothing, on every page.
  for (const who of [nosy, new Client()]) {
    for (const u of ["/dashboard/hellos", "/dashboard/hellos?tab=sent", "/dashboard/hellos?tab=accepted", `/dashboard/hellos/${hid}`, `/v/${ven.slug}`, `/a/${art.slug}`, "/dashboard"]) {
      const r = await who.get(u);
      assert.equal(r.text.includes(aContact) || r.text.includes(hContact), false, u);
    }
  }
});
