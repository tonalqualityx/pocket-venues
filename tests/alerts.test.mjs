import test from "node:test";
import assert from "node:assert/strict";
import { newUser, createArtist, createVenue, createTour, future, sql, stripTags, rnd, BASE } from "./helpers.mjs";
import { firstHelloId, helloIds } from "./helpers.mjs";

const rows = (html) => html.split('<article class="alert-row').slice(1).map((x) => stripTags(x.split("</article>")[0]));
// limit=400: the page shows 20 tour cards at a time, and earlier test runs leave many cards in the demo feed
const feed = async (c, venue) => rows((await c.get(`/dashboard/alerts?${venue ? "venue=" + venue.id + "&" : ""}limit=400`)).text);
const has = (list, s) => list.some((r) => r.includes(s));

async function setVenue(c, v, over) {
  const r = await c.post(`/dashboard/venues/${v.id}/edit`, { ...v.form, status: "active", ...over });
  assert.equal(r.status, 303, "venue update " + stripTags(r.text).slice(0, 200));
}

test("tour alerts: radius, genre filter, muted artist, paused venue, venue with alerts off", async () => {
  const player = await newUser("alertplayer");
  const tag = rnd(5);

  // Each venue gets its own owner: one person may hold at most five venues.
  // The stop is Burlington, VT. Montpelier is about 38 miles away, Albany NY about 140.
  const hosts = new Map();
  const mk = async (name, over) => {
    const host = await newUser("alerthost");
    const v = await createVenue(host, { name: `${name} ${tag}`, alert_radius: "50", ...over });
    hosts.set(v.id, host);
    return v;
  };
  const inR = await mk("In Radius", { place: "Montpelier, VT", alerts_on: "1" });
  const tight = await mk("Tight Radius", { place: "Montpelier, VT", alerts_on: "1", alert_radius: "25" });
  const far = await mk("Far Away", { place: "Albany, NY", alerts_on: "1", alert_radius: "100" });
  const farOk = await mk("Far But Wide", { place: "Albany, NY", alerts_on: "1", alert_radius: "150" });
  const genreNo = await mk("Wants Jazz", { place: "Montpelier, VT", alerts_on: "1", alert_genres: ["Jazz"] });
  const genreYes = await mk("Wants Folk", { place: "Montpelier, VT", alerts_on: "1", alert_genres: ["Folk", "Jazz"] });
  const off = await mk("Alerts Off", { place: "Montpelier, VT" });
  const paused = await mk("Paused", { place: "Montpelier, VT", alerts_on: "1" });
  await setVenue(hosts.get(paused.id), paused, { alerts_on: "1", alerts_paused: "1" });
  const muted = await mk("Muted Artist", { place: "Montpelier, VT", alerts_on: "1" });
  const hiddenV = await mk("Hidden Venue", { place: "Montpelier, VT", alerts_on: "1" });
  await hosts.get(hiddenV.id).post(`/dashboard/venues/${hiddenV.id}/hide`, { status: "hidden" });
  const all = [inR, tight, far, farOk, genreNo, genreYes, off, paused, muted, hiddenV];

  const art = await createArtist(player, { name: "Alert Artist " + tag, genres: ["Folk", "Americana"] });
  const tour = await createTour(player, art.id, { title: "Alert Run " + tag, stops: [{ place: "Burlington, VT", from: future(40), to: future(42) }, { place: "Portland, OR", from: future(80), to: future(81) }] });

  const got = async (v) => (await feed(hosts.get(v.id), v)).filter((r) => r.includes(`Alert Artist ${tag}`));
  const gets = async (v) => (await got(v)).length > 0;
  assert.ok(await gets(inR), "in radius");
  assert.ok(await gets(genreYes), "genre match (shares Folk)");
  assert.ok(await gets(muted), "not muted yet");
  assert.ok(await gets(farOk), "Albany is inside a 150 mile radius");
  assert.equal(await gets(tight), false, "38 miles is outside a 25 mile radius");
  assert.equal(await gets(far), false, "Albany is outside a 100 mile radius");
  assert.equal(await gets(genreNo), false, "genre filter honored");
  assert.equal(await gets(off), false, "alerts off");
  assert.equal(await gets(paused), false, "paused venue excluded");
  assert.equal(await gets(hiddenV), false, "hidden venue excluded");
  const qualifying = [];
  for (const v of all) if (await gets(v)) qualifying.push(v.name);
  assert.equal(qualifying.length, 4, "exactly the four venues that qualify: " + qualifying);
  const row = (await got(inR))[0];
  assert.match(row, /Near Burlington, VT/);
  assert.match(row, /(\d+) mi from In Radius/);
  assert.match(row, /\b(Nov|Dec|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct) \d+/);
  assert.equal(row.includes("Portland, OR"), false, "no one is near the Oregon stop");

  // the artist sees nothing about who was alerted
  const artistView = (await player.get(`/t/${tour.id}`)).text + (await player.get("/dashboard")).text + (await player.get("/dashboard/alerts")).text;
  assert.equal(artistView.includes(`In Radius ${tag}`), false);
  assert.equal(artistView.includes(hosts.get(inR.id).email), false);

  // Mute: an artist muted for one venue disappears from that venue only.
  const mutedHost = hosts.get(muted.id);
  const first = (await mutedHost.get(`/dashboard/alerts?venue=${muted.id}&limit=400`)).text.split('<article class="alert-row').slice(1).find((x) => x.includes(`Alert Artist ${tag}`));
  const aid = first.match(/\/dashboard\/alerts\/(\d+)\/mute/)[1];
  assert.equal((await mutedHost.post(`/dashboard/alerts/${aid}/mute`, { venue: muted.id })).status, 303);
  assert.equal(await gets(muted), false, "muted");
  assert.ok(await gets(inR), "other venues unaffected");
  // A later tour from the muted artist raises no alert for the muted venue.
  await createTour(player, art.id, { title: "Second Run " + tag, stops: [{ place: "Burlington, VT", from: future(120), to: future(121) }, { place: "Albany, NY", from: future(130), to: future(131) }] });
  assert.equal((await got(muted)).length, 0, "muted venue stays quiet");
  assert.equal((await got(inR)).length, 2, "new tour reached the unmuted venue as its own card");

  // Un-pausing and turning alerts on later backfills existing tours.
  await setVenue(hosts.get(paused.id), paused, { alerts_on: "1" });
  assert.ok(await gets(paused), "resumed venue picks up existing tours");
  await setVenue(hosts.get(off.id), off, { alerts_on: "1" });
  assert.ok(await gets(off), "turning alerts on backfills");

  // Dismiss: not this time removes that tour's card
  const inHost = hosts.get(inR.id);
  const rowOf = async () => (await inHost.get(`/dashboard/alerts?venue=${inR.id}&limit=400`)).text.split('<article class="alert-row').slice(1).filter((x) => x.includes(`Alert Artist ${tag}`));
  const before = await rowOf();
  const d = before[0].match(/\/dashboard\/alerts\/(\d+)\/dismiss/)[1];
  assert.equal((await inHost.post(`/dashboard/alerts/${d}/dismiss`, { venue: inR.id })).status, 303);
  assert.equal((await rowOf()).length, before.length - 1, "Not this time removes that one card");
});

test("a blocked artist does not reach the blocker's alerts, and your own venue never alerts you", async () => {
  const host = await newUser("blk-host");
  const player = await newUser("blk-player");
  const tag = rnd(5);
  const art = await createArtist(player, { name: "Blocked Player " + tag, genres: ["Folk"] });
  const mine = await createArtist(host, { name: "Host Own Act " + tag });
  const ven = await createVenue(host, { name: `Blocker Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const own = await createVenue(player, { name: `Own Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  // the player says hello, the host blocks
  assert.equal((await player.post("/hello/new", { to: `v:${ven.slug}`, from: `a:${art.id}`, note: "Hello from a friendly stranger who plays folk music." })).status, 303);
  const id = (await firstHelloId(host));
  assert.equal((await host.post(`/dashboard/hellos/${id}/block`, {})).status, 303);
  await createTour(player, art.id, { stops: [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Albany, NY", from: future(40), to: future(41) }] });
  assert.equal(has(await feed(host), `Blocked Player ${tag}`), false, "blocked artist not in alerts");
  assert.equal(has(await feed(player), `Blocked Player ${tag}`), false, "own venue never alerts you about your own artist");
  // Blocks are symmetric for alerts: the blocker's own artist does not alert the blocked person's venue either.
  await createTour(host, mine.id, { stops: [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Albany, NY", from: future(40), to: future(41) }] });
  assert.equal(has(await feed(player), `Host Own Act ${tag}`), false, "either side blocking excludes the pair");
  // Control: a third person with a venue still hears about the host's artist.
  const third = await newUser("blk-third");
  await createVenue(third, { name: `Third Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  await createTour(host, mine.id, { title: "Control Run " + tag, stops: [{ place: "Burlington, VT", from: future(50), to: future(51) }, { place: "Albany, NY", from: future(60), to: future(61) }] });
  assert.ok(has(await feed(third), `Host Own Act ${tag}`), "an unrelated venue still gets the alert");
});

test("hidden tours and hidden artists raise no alerts, and an alert can start a hello", async () => {
  const host = await newUser("hid-host");
  const player = await newUser("hid-player");
  const tag = rnd(5);
  await createVenue(host, { name: `Hid Venue ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  const art = await createArtist(player, { name: "Hid Artist " + tag });
  await player.post(`/dashboard/artists/${art.id}/hide`, { status: "hidden" });
  const hiddenTour = await createTour(player, art.id, { stops: [{ place: "Burlington, VT", from: future(30), to: future(31) }, { place: "Albany, NY", from: future(40), to: future(41) }] });
  assert.equal(has(await feed(host), `Hid Artist ${tag}`), false, "hidden artist");
  await player.post(`/dashboard/artists/${art.id}/hide`, { status: "active" });
  assert.ok(has(await feed(host), `Hid Artist ${tag}`), "showing the artist again brings the alert back");
  await player.post(`/dashboard/tours/${hiddenTour.id}/hide`, { status: "hidden" });
  assert.equal(has(await feed(host), `Hid Artist ${tag}`), false, "hidden tour");
  await player.post(`/dashboard/tours/${hiddenTour.id}/hide`, { status: "live" });

  // Interested: opens the composer from the venue, prefilled with the stop dates.
  const html = (await host.get("/dashboard/alerts?limit=400")).text;
  const mineRow = html.split('<article class="alert-row').slice(1).find((x) => x.includes(`Hid Artist ${tag}`));
  const href = mineRow.match(/href="(\/hello\/new\?to=a:[^"]+)"/)[1].replace(/&amp;/g, "&");
  const composer = await host.get(href);
  assert.equal(composer.status, 200);
  assert.match(composer.text, /saw you will be near Burlington, VT/);
  assert.match(composer.text, new RegExp(`value="${future(30)}"`));
  const alertId = href.match(/alert=(\d+)/)[1];
  // (the from value in the link is a slug; the composer form converts it to an id)
  const m = composer.text.match(/<option value="(v:\d+)" selected>/);
  assert.ok(m, "composer preselects the venue");
  const ok = await host.post("/hello/new", { to: href.match(/to=(a:[a-z0-9-]+)/)[1], from: m[1], note: "Hi, we saw you will be near Burlington and would love to host you.", alert: alertId, date_from: future(30), date_to: future(31) });
  assert.equal(ok.status, 303);
  const rowAfter = (await host.get("/dashboard/alerts?limit=400")).text.split('<article class="alert-row').slice(1).find((x) => x.includes(`Hid Artist ${tag}`));
  assert.match(stripTags(rowAfter), /You said hello/);
});

test("the daily digest emails each venue owner once, with the right alerts", async () => {
  const host = await newUser("digest-host");
  const other = await newUser("digest-other");
  const player = await newUser("digest-player");
  const tag = rnd(5);
  await createVenue(host, { name: `Digest One ${tag}`, place: "Montpelier, VT", alerts_on: "1" });
  await createVenue(host, { name: `Digest Two ${tag}`, place: "Burlington, VT", alerts_on: "1" });
  await createVenue(host, { name: `Digest Off ${tag}`, place: "Burlington, VT" });
  await createVenue(other, { name: `Digest Elsewhere ${tag}`, place: "Asheville, NC", alerts_on: "1" });
  const art = await createArtist(player, { name: "Digest Artist " + tag });
  const tour = await createTour(player, art.id, { title: "Digest Tour " + tag, stops: [{ place: "Burlington, VT", from: future(35), to: future(36) }, { place: "Albany, NY", from: future(45), to: future(45) }] });

  const run = async () => {
    const r = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("0 13 * * *")}`);
    assert.equal(r.status, 200);
  };
  const logs = async (email, wait = true) => {
    for (let i = 0; i < (wait ? 20 : 1); i++) {
      const got = sql(`SELECT subject, body, mode FROM email_log WHERE kind = 'digest' AND to_email = '${email}' ORDER BY id`);
      if (got.length) return got;
      await new Promise((r) => setTimeout(r, 500));
    }
    return [];
  };
  await run();
  const mail = await logs(host.email);
  assert.equal(mail.length, 1, "one digest per owner");
  assert.equal(mail[0].mode, "demo", "demo mode logs instead of sending");
  // One plain sentence naming the count and the spaces (plan 6.5). Other artists may pass near these towns too, so the count varies.
  assert.match(mail[0].subject, new RegExp(`^\\d+ artists? (is|are) passing near Digest (One|Two) ${tag} and Digest (One|Two) ${tag}( this week)?$`));
  const body = mail[0].body;
  assert.match(body, /Digest Artist/);
  assert.match(body, /near Burlington, VT/);
  assert.match(body, new RegExp(`/t/${tour.id}`));
  assert.ok(body.includes(`from Digest One ${tag}`) && body.includes(`from Digest Two ${tag}`), "both alert-enabled venues are listed");
  assert.equal(body.includes(`Digest Off ${tag}`), false, "venue with alerts off is not listed");
  assert.equal(body.includes("Albany"), false, "the Albany stop is beyond both venues' 50 mile radius");
  assert.match(body, /\/dashboard\/alerts/);
  assert.equal((await logs(other.email, false)).length, 0, "no alerts for the Asheville venue, so no email");
  assert.equal(sql(`SELECT COUNT(*) AS n FROM email_log WHERE kind='digest' AND to_email = '${player.email}'`)[0].n, 0, "the artist is never emailed about who was alerted");

  // Idempotent: a second run sends nothing new to the same person.
  await run();
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await logs(host.email, false)).length, 1, "emailed alerts are not emailed again");
  const unsent = sql(`SELECT COUNT(*) AS n FROM tour_alerts al JOIN venues v ON v.id = al.venue_id JOIN users u ON u.id = v.user_id WHERE u.email = '${host.email}' AND al.emailed_at IS NULL`)[0].n;
  assert.equal(unsent, 0);

  // A new tour afterwards produces a fresh, separate digest.
  await createTour(player, art.id, { title: "Digest Tour B " + tag, stops: [{ place: "Montpelier, VT", from: future(70), to: future(71) }, { place: "Albany, NY", from: future(75), to: future(75) }] });
  await run();
  for (let i = 0; i < 20 && (await logs(host.email, false)).length < 2; i++) await new Promise((r) => setTimeout(r, 500));
  assert.equal((await logs(host.email, false)).length, 2);
});
