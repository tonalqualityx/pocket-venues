import { html, raw } from "../lib/html.js";
import { redirect, json } from "../lib/http.js";
import { resolvePlace, defaultPlace, searchPlaces, placeLabel } from "../lib/geo.js";
import { searchArtists, searchVenues, searchStops } from "../lib/queries.js";
import { RADII, GENRES, GENRE_SET, MEDIUMS, LINEUPS, ARTIST_PAY, VENUE_TYPES, CAPACITY, SOUND, VENUE_PAY, label } from "../lib/options.js";
import { fmtRange, fmtDay, today, isDate, thisWeekend, nextDays } from "../lib/dates.js";
import { page } from "../views/layout.js";
import { artistCard, venueCard, heartButton, pagination, emptyState, placeDatalist, icon, genreChips, artistMedia } from "../views/components.js";
import { savedFor } from "../lib/saves.js";
import { artistArt } from "../lib/art.js";
import { inviteOnly } from "../lib/invites.js";
import { mapPanel } from "../lib/usmap.js";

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

function group(legend, name, options, selected, type = "checkbox", tone = "", id = "") {
  const sel = new Set([].concat(selected));
  return html`<fieldset class="fgroup" ${id ? raw(`id="${id}"`) : ""}><legend class="flabel">${legend}</legend><div class="choice-row">${Object.entries(options).map(([k, v]) => html`<label class="choice ${tone}"><input type="${type}" name="${name}" value="${k}" ${sel.has(k) ? raw("checked") : ""}><span>${v}</span></label>`)}</div></fieldset>`;
}
const genreOpts = Object.fromEntries(GENRES.map((g) => [g, g]));
const anyOf = (m) => ({ "": "Any", ...m });
const toggle = (name, text, on) => html`<label class="choice"><input type="checkbox" name="${name}" value="1" ${on ? raw("checked") : ""}><span>${text}</span></label>`;

const NOUNS = { venues: ["venue", "venues"], artists: ["artist", "artists"], passing: ["stop", "stops"] };

/** The full filters. A closed-by-script details on phones (the script turns it into the bottom sheet), the side form on desktop.
 *  The submit button names the result count; the script keeps it current as filters change (see /api/count). */
function filtersShell(body, activeCount, clearHref, kind, total) {
  const [one, many] = NOUNS[kind];
  return html`<details class="filters" id="filters" open data-filters>
    <summary class="filters-toggle">${icon("filter")}Filters${activeCount ? html` <span class="count">${activeCount}</span>` : ""}</summary>
    <div class="filters-body">${body}<div class="filters-actions"><button class="btn btn-primary" type="submit" data-show-button data-count="${total}" data-one="${one}" data-many="${many}">Show results</button>${activeCount ? html`<a class="btn btn-link" href="${clearHref}">Clear filters</a>` : ""}</div></div>
  </details>`;
}

/** One line that says what is being searched; it opens the place and radius editor. Open by default so desktop and no-JS show the editor;
 *  the script closes it on phones (unless the place was not found). */
function searchSummary(kind, c, radius, missed, pill) {
  const word = kind === "venues" ? "Venues" : kind === "artists" ? "Artists" : "Passing through";
  return html`<details class="searchsum" open data-searchsum ${missed ? raw("data-keep-open") : ""}>
    <summary class="searchsum-line"><span class="searchsum-text">${icon("pin")}<span class="searchsum-place">${word} near ${placeLabel(c)}</span><span class="searchsum-radius"> · ${radius} mi</span></span><span class="searchsum-edit">Change</span></summary>
    ${pill}
  </details>`;
}

/** A sideways row of quick filters. Toggle chips are links that flip one filter (they work without JS); group chips link to that group in the
 *  full filters and the script opens the sheet there. A chip that is on is filled and carries aria-current. */
function chipRow(chips, activeCount) {
  return html`<ul class="fchips" aria-label="Quick filters">
    <li><a class="fchip fchip-filters" href="#filters" data-open-sheet aria-haspopup="dialog">${icon("filter")}Filters${activeCount ? html`<span class="count">${activeCount}<span class="sr"> on</span></span>` : ""}</a></li>
    ${chips.map((ch) => html`<li><a class="fchip ${ch.on ? "is-on" : ""}" href="${ch.href}" ${ch.on ? raw('aria-current="true"') : ""} ${ch.sheet ? raw(`data-open-sheet="${ch.sheet}" aria-haspopup="dialog"`) : ""} ${ch.focus ? raw(`data-focus="${ch.focus}"`) : ""}>${ch.text}</a></li>`)}
  </ul>`;
}
const toggleHref = (path, keep, name) => {
  const p = new URLSearchParams(keep);
  if (p.has(name)) p.delete(name);
  else p.set(name, "1");
  return `${path}?${p}`;
};
const toggleChip = (path, keep, name, text, on) => ({ href: toggleHref(path, keep, name), text, on });
const genreChip = (genres) => ({ href: "#fg-genre", sheet: "fg-genre", text: genres.length === 0 ? "Genre" : genres.length === 1 ? `Genre: ${genres[0]}` : `Genres: ${genres.length}`, on: genres.length > 0 });

function headline(kind, total, radius, c) {
  const noun = kind === "venues" ? (total === 1 ? "space" : "spaces") : kind === "artists" ? (total === 1 ? "artist" : "artists") : total === 1 ? "stop" : "stops";
  return html`<p class="result-count" aria-live="polite"><strong>${total} ${noun}</strong> within ${radius} miles of ${placeLabel(c)}</p>`;
}

// ---- the map (plan 6.11a): the list's own results drawn as town circles; a Map pill switches views on phones ----
const PATHS = { venues: "/venues", artists: "/artists", passing: "/passing-through" };
/** `view=map` shows the map instead of the list on phones (the pill's link, so it works without JS). Desktop shows both. */
const viewFrom = (q) => (q.get("view") === "map" ? "map" : "list");

/** A circle's link: a search near that town, with the filters kept and a tighter radius (25 miles, or 10 when that was the search). */
const townHref = (path, keep, radius) => (t) => {
  const p = new URLSearchParams(keep);
  p.delete("page");
  p.delete("view");
  p.set("near", `${t.name}, ${t.state}`);
  p.set("radius", String(Math.min(radius, 25)));
  return `${path}?${p}`;
};

function mapPill(path, keep, view) {
  const p = new URLSearchParams(keep);
  p.delete("page");
  if (view === "map") p.delete("view");
  else p.set("view", "map");
  const on = view === "map";
  return html`<a class="map-pill" href="${path}?${p}" data-map-toggle>${icon(on ? "list" : "map")}<span data-map-toggle-text>${on ? "List" : "Map"}</span></a>`;
}

/** The results column: the headline and note, then the list and the map side by side (desktop) or one at a time (phones). */
function resultsArea({ kind, res, c, radius, keep, view, note, list }) {
  const path = PATHS[kind];
  const many = NOUNS[kind][1];
  const map = res.total ? mapPanel({ kind, rows: res.all, c, radius, nouns: NOUNS[kind], hrefFor: townHref(path, keep, radius), title: `Map of ${many} near ${placeLabel(c)}` }) : "";
  const shown = map ? view : "list";
  return html`<div class="results" data-results data-view="${shown}">
    ${headline(kind, res.total, radius, c)}
    <p class="muted small">${note}</p>
    <div class="results-split${map ? " has-map" : ""}">
      <div class="results-list" id="results-list">${list}</div>
      ${map}
    </div>
    ${map ? mapPill(path, keep, shown) : ""}
  </div>`;
}
/** Keeps the map view when the filter form is sent from it (the script turns it off and on with the pill). */
const viewInput = (view) => html`<input type="hidden" name="view" value="map" data-view-input ${view === "map" ? "" : raw("disabled")}>`;

const wider = (radius) => RADII.find((r) => r > radius) || null;

/** No results: what happened, why and what next, with one button. A wider radius first; with none left, clearing the filters; with none on, the next step for the member. */
function emptyFor(kind, ctx, c, radius, activeFilters = 0) {
  const w = wider(radius);
  const path = `/${kind === "passing" ? "passing-through" : kind}`;
  const near = encodeURIComponent(placeLabel(c));
  const what = kind === "venues" ? "spaces" : kind === "artists" ? "artists" : "tours";
  const more = kind === "passing" ? "Artists post new tours as they plan them." : "New profiles are added every week.";
  let text;
  let action;
  if (w) {
    text = activeFilters ? `Try ${w} miles, or take a filter off. ${more}` : `Try ${w} miles. ${more}`;
    action = html`<a class="btn btn-primary" href="${path}?near=${near}&amp;radius=${w}">Try ${w} miles</a>`;
  } else if (activeFilters) {
    text = `Take a filter off, or try a different town. ${more}`;
    action = html`<a class="btn btn-primary" href="${path}?near=${near}&amp;radius=${radius}">Clear filters</a>`;
  } else if (kind === "passing") {
    text = "Artists post their routes as they plan them. Try a different town, or look at artists near you.";
    action = html`<a class="btn btn-primary" href="/artists?near=${near}&amp;radius=${radius}">Find an artist</a>`;
  } else {
    text = `Try a different town. ${more}`;
    action = kind === "venues" ? html`<a class="btn btn-primary" href="/dashboard/venues/new">Add your space</a>` : html`<a class="btn btn-primary" href="/dashboard/artists/new">Add your profile</a>`;
  }
  return emptyState({ title: `No ${what} within ${radius} miles yet`, text, action });
}

function baseParams(c, radius, extra = {}) {
  const p = new URLSearchParams();
  p.set("near", placeLabel(c));
  p.set("radius", String(radius));
  return p;
}

// ---- the filters, read once and used by both the pages and the count ----
const venueFilters = (q, radius, pg) => ({ radius, page: pg, genres: genresFrom(q), type: pick(q, "type", VENUE_TYPES), capacity: pick(q, "capacity", CAPACITY), sound: pick(q, "sound", SOUND), payment: pick(q, "payment", VENUE_PAY), stay: !!q.get("stay"), food: !!q.get("food"), piano: !!q.get("piano"), all_ages: !!q.get("all_ages") });
const artistFilters = (q, radius, pg) => ({ radius, page: pg, genres: genresFrom(q), medium: pick(q, "medium", MEDIUMS), lineup: pick(q, "lineup", LINEUPS), payment: pick(q, "payment", ARTIST_PAY), all_ages: !!q.get("all_ages"), touring: !!q.get("touring") });
const stopFilters = (q, radius, pg) => ({ radius, page: pg, genres: genresFrom(q), from: isDate(q.get("from")) ? q.get("from") : "", to: isDate(q.get("to")) ? q.get("to") : "" });
const KINDS = {
  venues: { filters: venueFilters, search: searchVenues },
  artists: { filters: artistFilters, search: searchArtists },
  passing: { filters: stopFilters, search: searchStops },
};

/** GET /api/count?kind=venues|artists|passing&<the same query the page takes>: how many results that query has.
 *  It reads the place, radius and filters with the page's own code and runs the page's own search, so the number on the sheet button
 *  is the number of results the page will show. */
export async function countApi(ctx) {
  const kind = ctx.url.searchParams.get("kind");
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return json({ error: "kind" }, { status: 400 });
  const { c, radius } = await center(ctx);
  const res = await KINDS[kind].search(ctx.env, c, KINDS[kind].filters(ctx.url.searchParams, radius, 1));
  return json({ count: res.total });
}

// ---- venues ----
export async function venuesPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const f = venueFilters(q, radius, pg);
  const res = await searchVenues(ctx.env, c, f);
  const saved = await savedFor(ctx, { venues: res.items });
  const active = f.genres.length + ["type", "capacity", "sound", "payment"].filter((k) => f[k]).length + ["stay", "food", "piano", "all_ages"].filter((k) => f[k]).length;
  const keep = baseParams(c, radius);
  for (const k of ["type", "capacity", "sound", "payment"]) if (f[k]) keep.set(k, f[k]);
  for (const k of ["stay", "food", "piano", "all_ages"]) if (f[k]) keep.set(k, "1");
  for (const g of f.genres) keep.append("genre", g);
  const view = viewFrom(q);
  if (view === "map") keep.set("view", "map");
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Venues near ${placeLabel(c)}</h1>
    ${tabs("venues", ctx, c, radius)}
    <form method="get" action="/venues" class="browse-form" data-autosubmit data-browse data-kind="venues">
      ${viewInput(view)}
      ${searchSummary("venues", c, radius, missed, searchPill({ action: "/venues", c, radius, missed }))}
      ${chipRow([genreChip(f.genres), { href: "#fg-type", sheet: "fg-type", text: f.type ? VENUE_TYPES[f.type] : "Kind of space", on: !!f.type }, toggleChip("/venues", keep, "all_ages", "All ages", f.all_ages), toggleChip("/venues", keep, "stay", "A place to stay", f.stay)], active)}
      <p class="sr" role="status" data-count-live></p>
      <div class="browse-layout">
        ${filtersShell(html`
          ${group("Kind of space", "type", anyOf(VENUE_TYPES), f.type, "radio", "tone-venue", "fg-type")}
          ${group("Room for", "capacity", anyOf(CAPACITY), f.capacity, "radio", "tone-venue")}
          ${group("Sound", "sound", anyOf(SOUND), f.sound, "radio", "tone-venue")}
          <fieldset class="fgroup"><legend class="flabel">They offer</legend><div class="choice-row">${toggle("stay", "A place to stay", f.stay)}${toggle("food", "Food", f.food)}${toggle("piano", "A piano", f.piano)}${toggle("all_ages", "All ages", f.all_ages)}</div></fieldset>
          ${group("Pay", "payment", anyOf(VENUE_PAY), f.payment, "radio", "tone-venue")}
          ${group("Genres they like", "genre", genreOpts, f.genres, "checkbox", "tone-venue", "fg-genre")}
        `, active, `/venues?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`, "venues", res.total)}
        ${resultsArea({ kind: "venues", res, c, radius, keep, view, note: "We show towns, never street addresses. Nearest first.", list: res.items.length ? html`<div class="grid">${res.items.map((v) => venueCard(v, heartButton(ctx, "venue", v, saved)))}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("venues", ctx, c, radius, active) })}
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Venues near ${placeLabel(c)}`, description: "Find a living room, barn, backyard or cafe near you that hosts live music.", body, scripts: ["/js/places.js", "/js/browse.js", "/js/map.js"] });
}

// ---- artists ----
export async function artistsPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const f = artistFilters(q, radius, pg);
  const res = await searchArtists(ctx.env, c, f);
  const saved = await savedFor(ctx, { artists: res.items });
  const active = f.genres.length + ["medium", "lineup", "payment"].filter((k) => f[k]).length + ["all_ages", "touring"].filter((k) => f[k]).length;
  const keep = baseParams(c, radius);
  for (const k of ["medium", "lineup", "payment"]) if (f[k]) keep.set(k, f[k]);
  for (const k of ["all_ages", "touring"]) if (f[k]) keep.set(k, "1");
  for (const g of f.genres) keep.append("genre", g);
  const view = viewFrom(q);
  if (view === "map") keep.set("view", "map");
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Artists near ${placeLabel(c)}</h1>
    ${tabs("artists", ctx, c, radius)}
    <form method="get" action="/artists" class="browse-form" data-autosubmit data-browse data-kind="artists">
      ${viewInput(view)}
      ${searchSummary("artists", c, radius, missed, searchPill({ action: "/artists", c, radius, missed }))}
      ${chipRow([genreChip(f.genres), { href: "#fg-medium", sheet: "fg-medium", text: f.medium ? MEDIUMS[f.medium] : "Medium", on: !!f.medium }, { href: "#fg-lineup", sheet: "fg-lineup", text: f.lineup ? LINEUPS[f.lineup] : "Lineup", on: !!f.lineup }, toggleChip("/artists", keep, "all_ages", "All ages", f.all_ages), toggleChip("/artists", keep, "touring", "Passing through soon", f.touring)], active)}
      <p class="sr" role="status" data-count-live></p>
      <div class="browse-layout">
        ${filtersShell(html`
          ${group("Medium", "medium", anyOf(MEDIUMS), f.medium, "radio", "tone-artist", "fg-medium")}
          ${group("Lineup", "lineup", anyOf(LINEUPS), f.lineup, "radio", "tone-artist", "fg-lineup")}
          ${group("Pay", "payment", anyOf(ARTIST_PAY), f.payment, "radio", "tone-artist")}
          <fieldset class="fgroup"><legend class="flabel">Also</legend><div class="choice-row">${toggle("touring", "Passing through soon", f.touring)}${toggle("all_ages", "All ages friendly", f.all_ages)}</div></fieldset>
          ${group("Genres", "genre", genreOpts, f.genres, "checkbox", "tone-artist", "fg-genre")}
        `, active, `/artists?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`, "artists", res.total)}
        ${resultsArea({ kind: "artists", res, c, radius, keep, view, note: "Nearest first. Every artist lives in or near the town shown.", list: res.items.length ? html`<div class="grid">${res.items.map((a) => artistCard(a, heartButton(ctx, "artist", a, saved)))}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("artists", ctx, c, radius, active) })}
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Artists near ${placeLabel(c)}`, description: "Find musicians who play living rooms, barns and backyards near you.", body, scripts: ["/js/places.js", "/js/browse.js", "/js/map.js"] });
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

/** "This weekend", "Next 30 days" (links that set the date window, presets first) and "Pick dates" (the custom window in the full filters). */
function datePills(keep, from, to) {
  const hrefFor = (w) => {
    const p = new URLSearchParams(keep);
    p.delete("page");
    p.set("from", w.from);
    p.set("to", w.to);
    return `/passing-through?${p}`;
  };
  const clearHref = () => {
    const p = new URLSearchParams(keep);
    p.delete("from");
    p.delete("to");
    return `/passing-through?${p}`;
  };
  const weekend = thisWeekend();
  const month = nextDays(30);
  const isWeekend = from === weekend.from && to === weekend.to;
  const isMonth = from === month.from && to === month.to;
  const custom = !!(from || to) && !isWeekend && !isMonth;
  return [
    { href: isWeekend ? clearHref() : hrefFor(weekend), text: "This weekend", on: isWeekend },
    { href: isMonth ? clearHref() : hrefFor(month), text: "Next 30 days", on: isMonth },
    { href: "#fg-dates", sheet: "fg-dates", focus: "from", text: custom ? "Custom dates" : "Pick dates", on: custom },
  ];
}

export async function passingPage(ctx) {
  const { c, missed, radius, page: pg } = await center(ctx);
  const q = ctx.url.searchParams;
  const f = stopFilters(q, radius, pg);
  const { from, to } = f;
  const res = await searchStops(ctx.env, c, f);
  const active = f.genres.length + (from ? 1 : 0) + (to ? 1 : 0);
  const keep = baseParams(c, radius);
  if (from) keep.set("from", from);
  if (to) keep.set("to", to);
  for (const g of f.genres) keep.append("genre", g);
  const view = viewFrom(q);
  if (view === "map") keep.set("view", "map");
  const body = html`<section class="wrap section browse">
    <h1 class="h2">Passing through near ${placeLabel(c)}</h1>
    <p class="lead lead-sm">Artists on the road post their dates here. If you have a room on the route, say hello.</p>
    ${tabs("passing", ctx, c, radius)}
    <form method="get" action="/passing-through" class="browse-form" data-autosubmit data-browse data-kind="passing">
      ${viewInput(view)}
      ${searchSummary("passing", c, radius, missed, searchPill({ action: "/passing-through", c, radius, missed }))}
      ${chipRow([...datePills(keep, from, to), genreChip(f.genres)], active)}
      <p class="sr" role="status" data-count-live></p>
      <div class="browse-layout">
        ${filtersShell(html`
          <fieldset class="fgroup" id="fg-dates"><legend class="flabel">Dates</legend><div class="date-pair"><div class="field"><label class="label" for="from">From</label><input class="input" type="date" id="from" name="from" value="${from}"></div><div class="field"><label class="label" for="to">To</label><input class="input" type="date" id="to" name="to" value="${to}"></div></div></fieldset>
          ${group("Genres", "genre", genreOpts, f.genres, "checkbox", "tone-artist", "fg-genre")}
        `, active, `/passing-through?near=${encodeURIComponent(placeLabel(c))}&radius=${radius}`, "passing", res.total)}
        ${resultsArea({ kind: "passing", res, c, radius, keep, view, note: "Soonest first. Only future dates show.", list: res.items.length ? html`<div class="stopgrid">${res.items.map((s) => stopCard(s))}</div>${pagination(keep, res.page, res.pages)}` : emptyFor("passing", ctx, c, radius, active) })}
      </div>
    </form>
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: `Passing through near ${placeLabel(c)}`, description: "Touring musicians and the dates they will be near you.", body, scripts: ["/js/places.js", "/js/browse.js", "/js/map.js"] });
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
  const newVenues = newest(venues.items);
  const newArtists = newest(artists.items);
  const saved = await savedFor(ctx, { venues: newVenues, artists: newArtists });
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
    ${newVenues.length + newArtists.length
      ? html`<div class="rail">${newVenues.map((v) => venueCard(v, heartButton(ctx, "venue", v, saved)))}${newArtists.map((a) => artistCard(a, heartButton(ctx, "artist", a, saved)))}</div>
    <p class="rail-more"><a class="btn btn-ghost" href="/venues">Browse all venues</a> <a class="btn btn-ghost" href="/artists">Browse all artists</a></p>`
      : emptyState({ title: `No profiles within 100 miles of ${placeLabel(c)} yet`, text: "New profiles are added every week. Look further out to see who is around.", action: html`<a class="btn btn-primary" href="/venues?near=${encodeURIComponent(placeLabel(c))}&amp;radius=250">Look within 250 miles</a>` })}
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
