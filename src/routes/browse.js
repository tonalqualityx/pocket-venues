import { html, raw } from "../lib/html.js";
import { redirect, json } from "../lib/http.js";
import { resolvePlace, defaultPlace, searchPlaces, placeLabel } from "../lib/geo.js";
import { searchArtists, searchVenues, searchStops } from "../lib/queries.js";
import { RADII, GENRES, GENRE_SET, LINEUPS, ARTIST_PAY, VENUE_TYPES, CAPACITY, SOUND, VENUE_PAY, label } from "../lib/options.js";
import { fmtRange, fmtDay, today, isDate } from "../lib/dates.js";
import { page } from "../views/layout.js";
import { artistCard, venueCard, pagination, emptyState, placeDatalist, icon, genreChips, artistMedia } from "../views/components.js";
import { artistArt } from "../lib/art.js";
import { inviteOnly } from "../lib/invites.js";

async function center(ctx) {
  const q = ctx.url.searchParams;
  const nearText = (q.get("near") || "").trim();
  const def = await defaultPlace(ctx.env, ctx.request, ctx.settings);
  let place = null;
  let missed = false;
  if (nearText) {
    place = await resolvePlace(ctx.env, nearText);
    if (!place) missed = nearText;
  }
  const c = place || def;
  const r = Number(q.get("radius"));
  return { c, missed, radius: RADII.includes(r) ? r : 50, page: Math.max(1, parseInt(q.get("page"), 10) || 1) };
}

const pick = (q, key, map) => {
  const v = q.get(key) || "";
  return Object.prototype.hasOwnProperty.call(map, v) ? v : "";
};
const genresFrom = (q) => q.getAll("genre").filter((g) => GENRE_SET.has(g)).slice(0, 6);

export async function searchRedirect(ctx) {
  const q = ctx.url.searchParams;
  const kind = q.get("kind");
  const dest = kind === "artists" ? "/artists" : kind === "passing" ? "/passing-through" : "/venues";
  const out = new URLSearchParams();
  if (q.get("near")) out.set("near", q.get("near").slice(0, 100));
  if (q.get("radius")) out.set("radius", q.get("radius").slice(0, 4));
  const s = out.toString();
  return redirect(dest + (s ? `?${s}` : ""), { status: 302 });
}

export async function placesApi(ctx) {
  const q = (ctx.url.searchParams.get("q") || "").slice(0, 60);
  const rows = await searchPlaces(ctx.env, q, 8);
  return json({ places: rows.map((p) => ({ label: `${p.name}, ${p.state}` })) });
}

// ---- shared pieces ----
function searchPill({ action, c, radius, missed }) {
  return html`<div class="searchpill" role="search">
    <div class="sp-seg sp-near"><label for="near">Near</label><input id="near" class="sp-input" name="near" value="${placeLabel(c)}" list="place-options" autocomplete="off" data-place-input></div>
    <div class="sp-seg sp-radius"><label for="radius">Within</label><select id="radius" class="sp-input" name="radius">${RADII.map((r) => html`<option value="${r}" ${r === radius ? raw("selected") : ""}>${r} miles</option>`)}</select></div>
    <button class="sp-go" type="submit"><span class="sr">Search</span>${icon("search")}</button>
  </div>${missed ? html`<p class="notice-inline" role="status">We could not find "${missed}". Showing ${placeLabel(c)} instead.</p>` : ""}`;
}

function tabs(active, ctx, c, radius) {
  const qs = (p) => `${p}?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`;
  const item = (key, href, text) => html`<li><a class="tab" href="${href}" ${active === key ? raw('aria-current="page"') : ""}>${text}</a></li>`;
  return html`<nav aria-label="Browse by" class="tabs"><ul>${item("venues", qs("/venues"), "Venues")}${item("artists", qs("/artists"), "Artists")}${item("passing", qs("/passing-through"), "Passing through")}</ul></nav>`;
}

function group(legend, name, options, selected, type = "checkbox", tone = "") {
  const sel = new Set([].concat(selected));
  return html`<fieldset class="fgroup"><legend class="flabel">${legend}</legend><div class="choice-row">${Object.entries(options).map(([k, v]) => html`<label class="choice ${tone}"><input type="${type}" name="${name}" value="${k}" ${sel.has(k) ? raw("checked") : ""}><span>${v}</span></label>`)}</div></fieldset>`;
}
const genreOpts = Object.fromEntries(GENRES.map((g) => [g, g]));
const anyOf = (m) => ({ "": "Any", ...m });
const toggle = (name, text, on) => html`<label class="choice"><input type="checkbox" name="${name}" value="1" ${on ? raw("checked") : ""}><span>${text}</span></label>`;

function filtersShell(body, activeCount, clearHref) {
  return html`<details class="filters" open data-filters>
    <summary class="filters-toggle">${icon("filter")}Filters${activeCount ? html` <span class="count">${activeCount}</span>` : ""}</summary>
    <div class="filters-body">${body}<div class="filters-actions"><button class="btn btn-primary" type="submit">Show results</button>${activeCount ? html`<a class="btn btn-link" href="${clearHref}">Clear filters</a>` : ""}</div></div>
  </details>`;
}

function headline(kind, total, radius, c) {
  const noun = kind === "venues" ? (total === 1 ? "space" : "spaces") : kind === "artists" ? (total === 1 ? "artist" : "artists") : total === 1 ? "stop" : "stops";
  return html`<p class="result-count" aria-live="polite"><strong>${total} ${noun}</strong> within ${radius} miles of ${placeLabel(c)}</p>`;
}

const wider = (radius) => RADII.find((r) => r > radius) || null;

function emptyFor(kind, ctx, c, radius) {
  const w = wider(radius);
  const href = `/${kind === "passing" ? "passing-through" : kind}?near=${encodeURIComponent(placeLabel(c))}&radius=${w || radius}`;
  const what = kind === "venues" ? "spaces" : kind === "artists" ? "artists" : "tours";
  return emptyState({
    title: `No ${what} within ${radius} miles yet`,
    text: w ? `Try ${w} miles, or take a filter off. New profiles are added every week.` : "Take a filter off, or try a different town. New profiles are added every week.",
    action: html`<p>${w ? html`<a class="btn btn-primary" href="${href}">Try ${w} miles</a> ` : ""}<a class="btn btn-ghost" href="${kind === "venues" ? "/dashboard/venues/new" : "/dashboard/artists/new"}">${kind === "venues" ? "Add your space" : "Add your profile"}</a></p>`,
  });
}

function baseParams(c, radius, extra = {}) {
  const p = new URLSearchParams();
  p.set("near", placeLabel(c));
  p.set("radius", String(radius));
  return p;
}

// ---- venues ----
export async function venuesPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const f = { radius, page: pg, genres: genresFrom(q), type: pick(q, "type", VENUE_TYPES), capacity: pick(q, "capacity", CAPACITY), sound: pick(q, "sound", SOUND), payment: pick(q, "payment", VENUE_PAY), stay: !!q.get("stay"), food: !!q.get("food"), piano: !!q.get("piano"), all_ages: !!q.get("all_ages") };
  const res = await searchVenues(ctx.env, c, f);
  const active = f.genres.length + ["type", "capacity", "sound", "payment"].filter((k) => f[k]).length + ["stay", "food", "piano", "all_ages"].filter((k) => f[k]).length;
  const keep = baseParams(c, radius);
  for (const k of ["type", "capacity", "sound", "payment"]) if (f[k]) keep.set(k, f[k]);
  for (const k of ["stay", "food", "piano", "all_ages"]) if (f[k]) keep.set(k, "1");
  for (const g of f.genres) keep.append("genre", g);
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Venues near ${placeLabel(c)}</h1>
    ${tabs("venues", ctx, c, radius)}
    <form method="get" action="/venues" class="browse-form" data-autosubmit>
      ${searchPill({ action: "/venues", c, radius, missed })}
      <div class="browse-layout">
        ${filtersShell(html`
          ${group("Kind of space", "type", anyOf(VENUE_TYPES), f.type, "radio", "tone-venue")}
          ${group("Room for", "capacity", anyOf(CAPACITY), f.capacity, "radio", "tone-venue")}
          ${group("Sound", "sound", anyOf(SOUND), f.sound, "radio", "tone-venue")}
          <fieldset class="fgroup"><legend class="flabel">They offer</legend><div class="choice-row">${toggle("stay", "A place to stay", f.stay)}${toggle("food", "Food", f.food)}${toggle("piano", "A piano", f.piano)}${toggle("all_ages", "All ages", f.all_ages)}</div></fieldset>
          ${group("Pay", "payment", anyOf(VENUE_PAY), f.payment, "radio", "tone-venue")}
          ${group("Genres they like", "genre", genreOpts, f.genres, "checkbox", "tone-venue")}
        `, active, `/venues?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`)}
        <div class="results">
          ${headline("venues", res.total, radius, c)}
          <p class="muted small">We show towns, never street addresses. Nearest first.</p>
          ${res.items.length ? html`<div class="grid">${res.items.map(venueCard)}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("venues", ctx, c, radius)}
        </div>
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Venues near ${placeLabel(c)}`, description: "Find a living room, barn, backyard or cafe near you that hosts live music.", body, scripts: ["/js/places.js"] });
}

// ---- artists ----
export async function artistsPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const f = { radius, page: pg, genres: genresFrom(q), lineup: pick(q, "lineup", LINEUPS), payment: pick(q, "payment", ARTIST_PAY), all_ages: !!q.get("all_ages"), touring: !!q.get("touring") };
  const res = await searchArtists(ctx.env, c, f);
  const active = f.genres.length + ["lineup", "payment"].filter((k) => f[k]).length + ["all_ages", "touring"].filter((k) => f[k]).length;
  const keep = baseParams(c, radius);
  for (const k of ["lineup", "payment"]) if (f[k]) keep.set(k, f[k]);
  for (const k of ["all_ages", "touring"]) if (f[k]) keep.set(k, "1");
  for (const g of f.genres) keep.append("genre", g);
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Artists near ${placeLabel(c)}</h1>
    ${tabs("artists", ctx, c, radius)}
    <form method="get" action="/artists" class="browse-form" data-autosubmit>
      ${searchPill({ action: "/artists", c, radius, missed })}
      <div class="browse-layout">
        ${filtersShell(html`
          ${group("Lineup", "lineup", anyOf(LINEUPS), f.lineup, "radio", "tone-artist")}
          ${group("Pay", "payment", anyOf(ARTIST_PAY), f.payment, "radio", "tone-artist")}
          <fieldset class="fgroup"><legend class="flabel">Also</legend><div class="choice-row">${toggle("touring", "Passing through soon", f.touring)}${toggle("all_ages", "All ages friendly", f.all_ages)}</div></fieldset>
          ${group("Genres", "genre", genreOpts, f.genres, "checkbox", "tone-artist")}
        `, active, `/artists?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`)}
        <div class="results">
          ${headline("artists", res.total, radius, c)}
          <p class="muted small">Nearest first. Every artist lives in or near the town shown.</p>
          ${res.items.length ? html`<div class="grid">${res.items.map(artistCard)}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("artists", ctx, c, radius)}
        </div>
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Artists near ${placeLabel(c)}`, description: "Find musicians who play living rooms, barns and backyards near you.", body, scripts: ["/js/places.js"] });
}

// ---- passing through ----
function stopCard(s, more = 0) {
  return html`<article class="stopcard">
    <div class="stopcard-date"><span class="sd-month">${fmtDay(s.date_from).split(" ")[0]}</span><span class="sd-day">${fmtDay(s.date_from).split(" ")[1]}</span>${s.date_to !== s.date_from ? html`<span class="sd-to">to ${fmtDay(s.date_to)}</span>` : ""}</div>
    <div class="stopcard-art">${s.image_key ? html`<div class="art art-photo"><img src="/photo/${s.image_key}" alt="" width="96" height="96" loading="lazy"></div>` : artistArt(s.name)}</div>
    <div class="stopcard-body">
      <h3 class="card-title"><a class="card-link" href="/t/${s.tour_id}">${s.name}</a></h3>
      <p class="card-meta">${icon("pin")}${s.place_name}, ${s.place_state} · ${s.distance} mi away${s.flexible ? " · dates flexible" : ""}</p>
      <p class="card-meta">${s.tour_title}</p>
      ${more > 0 ? html`<p class="card-meta stop-more">and ${more} more ${more === 1 ? "stop" : "stops"}</p>` : ""}
      ${genreChips(s.genres, "artist", 3)}
    </div>
  </article>`;
}

export async function passingPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const from = isDate(q.get("from")) ? q.get("from") : "";
  const to = isDate(q.get("to")) ? q.get("to") : "";
  const f = { radius, page: pg, genres: genresFrom(q), from, to };
  const res = await searchStops(ctx.env, c, f);
  const active = f.genres.length + (from ? 1 : 0) + (to ? 1 : 0);
  const keep = baseParams(c, radius);
  if (from) keep.set("from", from);
  if (to) keep.set("to", to);
  for (const g of f.genres) keep.append("genre", g);
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Passing through near ${placeLabel(c)}</h1>
    <p class="lead lead-sm">Artists on the road post their dates here. If you have a room on the route, say hello.</p>
    ${tabs("passing", ctx, c, radius)}
    <form method="get" action="/passing-through" class="browse-form" data-autosubmit>
      ${searchPill({ action: "/passing-through", c, radius, missed })}
      <div class="browse-layout">
        ${filtersShell(html`
          <fieldset class="fgroup"><legend class="flabel">Dates</legend><div class="date-pair"><div class="field"><label class="label" for="from">From</label><input class="input" type="date" id="from" name="from" value="${from}"></div><div class="field"><label class="label" for="to">To</label><input class="input" type="date" id="to" name="to" value="${to}"></div></div></fieldset>
          ${group("Genres", "genre", genreOpts, f.genres, "checkbox", "tone-artist")}
        `, active, `/passing-through?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`)}
        <div class="results">
          ${headline("passing", res.total, radius, c)}
          <p class="muted small">Soonest first. Only future dates show.</p>
          ${res.items.length ? html`<div class="stopgrid">${res.items.map((s) => stopCard(s))}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("passing", ctx, c, radius)}
        </div>
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Passing through near ${placeLabel(c)}`, description: "Touring musicians and the dates they will be near you.", body, scripts: ["/js/places.js"] });
}

// ---- home ----
/** Under invite-only, a visitor who is not signed in gets a way in for members and a pointer for everyone else. */
function joinCta(ctx, href, text, cls) {
  if (inviteOnly(ctx.env, ctx.settings) && !ctx.user) return html`<p><a class="${cls}" href="/signin">Sign in</a></p><p class="small muted">Have an invite? Use the link in it.</p>`;
  return html`<p><a class="${cls}" href="${href}">${text}</a></p>`;
}

export async function homePage(ctx) {
  const c = await defaultPlace(ctx.env, ctx.request, ctx.settings);
  const [venues, artists, stops] = await Promise.all([
    searchVenues(ctx.env, c, { radius: 100, page: 1, genres: [] }),
    searchArtists(ctx.env, c, { radius: 100, page: 1, genres: [] }),
    searchStops(ctx.env, c, { radius: 250, page: 1, genres: [] }),
  ]);
  // One card per artist: the soonest stop, and how many more are coming. Up to three different artists.
  const byArtist = new Map();
  for (const st of stops.items) {
    if (!byArtist.has(st.artist_id)) byArtist.set(st.artist_id, { first: st, more: 0 });
    else byArtist.get(st.artist_id).more++;
  }
  const soon = [...byArtist.values()].slice(0, 3);
  const newest = (a) => a.slice().sort((x, y) => String(y.created_at).localeCompare(String(x.created_at))).slice(0, 4);
  const body = html`
  <section class="hero">
    <div class="wrap hero-wrap">
      <div class="hero-copy">
        <p class="eyebrow">Free for everyone</p>
        <h1 class="display">Music in living rooms. Free for everyone.</h1>
        <p class="lead">Pocket Venues helps musicians and people with a room find each other. No fees, no booking agents, no tickets. Just a good night, close to home.</p>
        <form class="hero-search" method="get" action="/search" data-home-search>
          <fieldset class="seg"><legend class="sr">What are you looking for</legend>
            <label class="seg-opt"><input type="radio" name="kind" value="venues" checked><span>Find a venue</span></label>
            <label class="seg-opt"><input type="radio" name="kind" value="artists"><span>Find an artist</span></label>
            <label class="seg-opt seg-tour"><input type="radio" name="kind" value="passing"><span>I am passing through</span></label>
          </fieldset>
          <div class="searchpill">
            <div class="sp-seg sp-near"><label for="home-near">Near</label><input id="home-near" class="sp-input" name="near" value="${placeLabel(c)}" list="place-options" autocomplete="off" data-place-input></div>
            <div class="sp-seg sp-radius"><label for="home-radius">Within</label><select id="home-radius" class="sp-input" name="radius">${RADII.map((r) => html`<option value="${r}" ${r === 50 ? raw("selected") : ""}>${r} miles</option>`)}</select></div>
            <button class="sp-go" type="submit"><span class="sr">Search</span>${icon("search")}</button>
          </div>
        </form>
        ${placeDatalist()}
      </div>
      <div class="hero-art-scene" aria-hidden="true">
        <svg viewBox="0 0 360 420" focusable="false" class="scene">
          <path d="M20 40Q180 96 340 40" class="scene-wire" fill="none"/>
          ${[40, 90, 140, 190, 240, 290, 330].map((x, i) => raw(`<circle cx="${x}" cy="${(52 + 24 * Math.sin((x / 360) * Math.PI)).toFixed(1)}" r="6" class="scene-bulb"/>`))}
          <rect x="60" y="110" width="240" height="290" rx="120" class="scene-frame"/>
          <rect x="78" y="128" width="204" height="254" rx="102" fill="url(#g-glow)"/>
          <path d="M180 128v254M78 255h204" class="scene-bars" fill="none"/>
          <path d="M120 382c0-38 18-64 40-64s40 26 40 64z" class="scene-fig"/>
          <circle cx="160" cy="300" r="15" class="scene-fig"/>
          <path d="M214 382v-34l28-8 22 4v38z" class="scene-fig"/>
          <path d="M232 340l24-44" class="scene-neck" fill="none"/>
        </svg>
      </div>
    </div>
  </section>

  <section class="wrap section" aria-labelledby="how-h">
    <h2 class="h2" id="how-h">How it works</h2>
    <div class="how-grid">
      <div class="how-card how-artist"><h3 class="h3">${icon("music")}If you play</h3><ol class="steps"><li><strong>Make a profile.</strong> A few words, a photo or two, a song to listen to.</li><li><strong>Find rooms near you.</strong> Browse by town and how far you will drive.</li><li><strong>Say hello.</strong> If they say yes, you swap contact details and take it from there.</li></ol>${joinCta(ctx, "/dashboard/artists/new", "Make an artist profile", "btn btn-primary")}</div>
      <div class="how-card how-venue"><h3 class="h3">${icon("home")}If you have a room</h3><ol class="steps"><li><strong>Tell us about your space.</strong> Your address stays private until you choose.</li><li><strong>Turn on touring alerts.</strong> We tell you when an artist is passing near you.</li><li><strong>Say yes or not this time.</strong> No reasons needed. You are always in charge.</li></ol>${joinCta(ctx, "/dashboard/venues/new", "List your space", "btn btn-primary")}</div>
    </div>
  </section>

  <section class="band band-sand" aria-labelledby="hc-h">
    <div class="wrap house-concert">
      <div><h2 class="h2" id="hc-h">What is a house concert?</h2><p class="lead">A real musician, in a real room, with people who came to listen. It is older than the internet and it still works.</p></div>
      <ul class="factlist">
        <li>${icon("people")}<span><strong>15 to 50 people.</strong> Friends, neighbors, friends of friends.</span></li>
        <li>${icon("food")}<span><strong>The host provides a room</strong> and often a snack. They do not profit.</span></li>
        <li>${icon("star")}<span><strong>The audience gives what they can.</strong> Most often a suggested donation, passed to the artist.</span></li>
        <li>${icon("music")}<span><strong>Artists bring their own gear</strong> and play for the people in the room.</span></li>
      </ul>
    </div>
  </section>

  ${soon.length
    ? html`<section class="band band-marigold" aria-labelledby="pt-h"><div class="wrap">
        <div class="band-head"><h2 class="h2" id="pt-h">${icon("calendar")}Passing through soon</h2><a class="link-strong" href="/passing-through">See all dates</a></div>
        <div class="stopgrid stopgrid-3">${soon.map((x) => stopCard(x.first, x.more))}</div>
      </div></section>`
    : ""}

  <section class="wrap section" aria-labelledby="new-h">
    <div class="band-head"><h2 class="h2" id="new-h">Recently added near ${placeLabel(c)}</h2></div>
    <div class="rail">${newest(venues.items).map(venueCard)}${newest(artists.items).map(artistCard)}</div>
    <p class="rail-more"><a class="btn btn-ghost" href="/venues">Browse all venues</a> <a class="btn btn-ghost" href="/artists">Browse all artists</a></p>
  </section>

  <section class="band band-dusk" aria-labelledby="trust-h">
    <div class="wrap trust">
      <div><h2 class="h2" id="trust-h">Meet safely, on your terms</h2><p class="lead">Nobody sees your phone number or address. You only share them after you both say yes.</p></div>
      <ul class="trustlist"><li>${icon("lock")}<span>Contact details stay private until you accept a hello.</span></li><li>${icon("shield")}<span>Block or report anyone with one click.</span></li><li>${icon("check")}<span>Every profile belongs to someone with a confirmed email.</span></li></ul>
      <p><a class="btn btn-tour" href="/safety">Read the safety guide</a></p>
    </div>
  </section>`;
  return page(ctx, { body, scripts: ["/js/places.js"] });
}
