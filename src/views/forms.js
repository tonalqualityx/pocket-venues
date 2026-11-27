import { html, raw } from "../lib/html.js";
import { GENRES, MEDIUMS, LINEUPS, SET_LENGTHS, ORIGINALS, ARTIST_PAY, TRAVEL, PA, CONTACT_METHODS, ACCENTS, VENUE_TYPES, CAPACITY, FORMATS, SOUND, OFFERS, VENUE_PAY, ALERT_RADII, DRAW, TOUR_NEEDS } from "../lib/options.js";
import { parsePlaceText } from "../lib/geo.js";
import { fmtRange, today, addMonths, STOP_MAX_MONTHS, STOP_MAX_DAYS } from "../lib/dates.js";
import { page } from "./layout.js";
import { slugify } from "../routes/util.js";
import { TABS, PUBLIC_PREFIX, tabUrl, tabSaveUrl } from "../lib/tabs.js";
import { textField, placeField, placeDatalist, textareaField, selectField, choiceGroup, checkField, errorSummary, csrfInput, genreOptions, artistCard, venueCard, artistMedia, venueMedia, icon, fieldShell } from "./components.js";

const MAX_STOP_ROWS = 30;

function accentGroup(value, error) {
  const cur = value || "clay";
  return html`<fieldset class="choices"><legend class="label">Accent color</legend><p class="hint">Colors the top of your profile page.</p><div class="swatch-row">${Object.entries(ACCENTS).map(([k, v]) => html`<label class="swatch swatch-${k}"><input type="radio" name="accent" value="${k}" ${k === cur ? raw("checked") : ""}><span class="swatch-chip" aria-hidden="true"></span><span class="swatch-name">${v}</span></label>`)}</div></fieldset>`;
}

const section = (title, sub, ...children) => html`<section class="form-section"><h2 class="h3">${title}</h2>${sub ? html`<p class="muted">${sub}</p>` : ""}${children}</section>`;

/** The photo, with an Edit pill on it. The real file input is the pill's label target, so it works without JavaScript. */
export function photoEdit(row, error, what, media) {
  return html`<div class="field photo-edit">
    <p class="label" id="photo-label">Photo <span class="opt">optional</span></p>
    <div class="photo-edit-frame">
      ${media}
      <input class="sr-only" id="photo" name="photo" type="file" accept="image/webp,image/jpeg,image/png" data-photo-input aria-describedby="photo-hint photo-hint-x">
      <label class="edit-pill" for="photo">${icon("camera")}<span>Edit</span><span class="sr"> photo</span></label>
    </div>
    <p class="hint" id="photo-hint">${row?.image_id ? "Press Edit to choose a new photo." : `No photo? We make a pretty placeholder from your ${what}. Press Edit to add one.`} WebP, JPEG or PNG, up to 400 KB. Your browser shrinks big photos for you when JavaScript is on.</p>
    <p class="hint" id="photo-hint-x" data-photo-status></p>
    ${error ? html`<p class="error">${icon("flag")}<span>${error}</span></p>` : ""}
    ${row?.image_id ? checkField({ name: "remove_photo", label: "Remove my current photo" }) : ""}
  </div>`;
}

const previewAside = (card, tips) => html`<aside class="editor-side" id="editor-preview" aria-label="Preview" tabindex="-1">
  <div class="preview-box"><p class="preview-label">How your card looks in search</p><div class="preview-card" inert aria-hidden="true" data-preview>${card}</div></div>
  ${tips ? html`<div class="tips">${tips}</div>` : ""}
</aside>`;

/** The public link under the name. A new profile's link follows the name as it is typed; a saved profile's link never changes. */
// live: a new profile, the link follows the typed name. kept: a saved profile's Basics tab, where the link never changes, so a note
// answers the typing instead ("this link stays the same"), shown once the typed name would give a different link.
const publicLink = (kind, slug, live, kept = false) => html`<p class="public-link">Your public link: <span class="public-url">pocketvenues.com/${PUBLIC_PREFIX[kind]}/<span ${live ? raw("data-slug-out") : kept ? raw("data-slug-saved") : ""}>${slug}</span></span>${kept ? html`<span class="public-link-kept" data-slug-kept aria-live="polite"><span hidden> A new name keeps this link, so links you have shared still work.</span></span>` : ""}</p>`;

/** The tab row. Each tab is its own page (a link), so it works without JavaScript. Before the profile exists only Basics is open. */
function editorTabs(kind, row, tab) {
  const tabs = TABS[kind];
  return html`<nav class="editor-tabs" aria-label="Profile sections"${row ? "" : raw(' tabindex="0"')}><ul>${Object.entries(tabs).map(([k, name]) => {
    if (k === tab) return row
      ? html`<li><a class="editor-tab is-current" href="${tabUrl(kind, row.id, k)}" data-tab="${k}" aria-current="page">${name}</a></li>`
      : html`<li><span class="editor-tab is-current" aria-current="page">${name}</span></li>`;
    if (!row) return html`<li><span class="editor-tab is-locked">${name}<span class="sr"> (opens after you save the basics)</span></span></li>`;
    return html`<li><a class="editor-tab" href="${tabUrl(kind, row.id, k)}" data-tab="${k}">${name}</a></li>`;
  })}</ul></nav>`;
}

/** The page every editor tab sits in: heading, tab row, one form for this tab, and the live card preview. */
function editorPage(ctx, { kind, row, tab, errors, then, panel, card, tips, newTitle, newCrumb, newLabel, doc }) {
  const editing = !!row;
  const tabName = TABS[kind][tab];
  const body = html`<section class="wrap section">
    <p class="crumbs"><a href="/dashboard">Dashboard</a> / ${editing ? (kind === "artist" ? "Edit artist profile" : "Edit venue") : newCrumb}</p>
    <h1 class="h2">${editing ? `Edit ${row.name}` : newTitle}</h1>
    ${editing && tab !== "basics" ? publicLink(kind, row.slug, false) : ""}
    <div class="editor">
      <div class="editor-main">
        ${editorTabs(kind, row, tab)}
        <form class="editor-form" method="post" action="${editing ? tabSaveUrl(kind, row.id, tab) : `/dashboard/${kind}s/new`}"${tab === "basics" ? raw(' enctype="multipart/form-data"') : ""} novalidate data-preview-form="${kind}" data-editor-tab="${tab}">
          ${csrfInput(ctx)}
          ${then ? html`<input type="hidden" name="then" value="${then}">` : ""}
          ${errorSummary(errors)}
          ${panel}
          <div class="form-actions"><button class="btn btn-primary" type="submit">${editing ? "Save changes" : newLabel}</button><button class="btn btn-ghost preview-toggle" type="button" hidden aria-expanded="false" aria-controls="editor-preview" data-preview-toggle>Preview</button><a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
          ${editing ? html`<p class="hint save-note">Each tab saves on its own. ${tabName} changes are saved when you press Save changes.</p>` : html`<p class="hint save-note">Save the basics first. Then the other tabs open.</p>`}
        </form>
      </div>
      ${previewAside(card, tips)}
    </div>
    ${editing ? deleteBlock(ctx, `/dashboard/${kind}s/${row.id}/delete`, kind === "artist" ? "artist profile" : "venue", row.name) : ""}
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: editing ? `${tabName}, edit ${row.name}` : doc, body, noindex: true, status: Object.keys(errors).length ? 422 : 200, scripts: ["/js/places.js", "/js/upload.js", "/js/preview.js", "/js/editor.js"] });
}

function deleteBlock(ctx, action, what, name) {
  return html`<section class="danger-zone" aria-labelledby="dz-h"><h2 class="h4" id="dz-h">Delete this ${what}</h2>
    <p>This removes ${name} for good, along with its tours and hellos. You can hide it instead if you might come back.</p>
    <form method="post" action="${action}" class="inline-form">${csrfInput(ctx)}${checkField({ name: "confirm", label: `Yes, delete ${name}` })}<button class="btn btn-danger" type="submit">Delete forever</button></form></section>`;
}

/** A draft has no visibility choice: it is published from the onboarding steps, after the safety step. */
const draftNote = (kind, row) => section("Visibility", "", html`<p>This profile is a draft. Only you can see it. <a href="/welcome/${kind}/${row.id}/preview">Finish setting it up</a> to publish it.</p>`);
const visibility = (label, v) => section("Visibility", "", selectField({ name: "status", label, options: { active: "Live, shows in search", hidden: "Hidden, only you can see it" }, value: v.status }));

// ---------------- artist ----------------
export function artistDefaults() {
  return { name: "", place: "", genres: [], bio: "", medium: "music", lineup: "solo", set_length: "60", originals: "originals", payment: "tips", payment_min: "", travel_radius: "50", accent: "clay", needs_pa: "own", needs_power: "", needs_stay: "", all_ages: "1", website: "", social: "", contact_method: "email", contact_value: "", embed1: "", embed2: "", embed3: "", status: "active" };
}

export function artistValuesFromRow(a) {
  return {
    name: a.name, place: `${a.place_name}, ${a.place_state}`, genres: a.genres, bio: a.bio, medium: a.medium, lineup: a.lineup, set_length: String(a.set_length), originals: a.originals, payment: a.payment,
    payment_min: a.payment_min ?? "", travel_radius: String(a.travel_radius), accent: a.accent, needs_pa: a.needs_pa, needs_power: a.needs_power ? "1" : "", needs_stay: a.needs_stay ? "1" : "", all_ages: a.all_ages ? "1" : "",
    website: a.website || "", social: a.social || "", contact_method: a.contact_method, contact_value: a.contact_value,
    embed1: a.embeds[0]?.url || "", embed2: a.embeds[1]?.url || "", embed3: a.embeds[2]?.url || "", status: a.status,
  };
}

export function artistEditor(ctx, { row, values, errors = {}, then = "", tab = "basics" }) {
  const v = { ...artistDefaults(), ...values };
  const editing = !!row;
  if (!editing) tab = "basics";
  const pl = parsePlaceText(v.place);
  const mock = { slug: "preview", name: v.name || "Your name", place_name: pl.name || "Your town", place_state: pl.state || "", genres: v.genres.length ? v.genres : ["Folk"], bio: v.bio || "A few words about your music show up here.", medium: v.medium, lineup: v.lineup, accent: v.accent, image_key: row?.image_key || null, on_tour: false, is_demo: false };
  const panels = {
    basics: () => html`${section("The basics", "",
        textField({ name: "name", label: "Artist or band name", value: v.name, error: errors.name, maxlength: 80, required: true, autocomplete: "off", dataset: "data-slug-source" }),
        publicLink("artist", editing ? row.slug : v.name ? slugify(v.name) : "your-name", !editing, editing),
        placeField({ name: "place", label: "Home town", value: v.place, error: errors.place }),
        choiceGroup({ name: "genres", legend: "Genres", options: genreOptions(), value: v.genres, type: "checkbox", hint: "Pick 1 to 5.", error: errors.genres, tone: "tone-artist" }),
        textareaField({ name: "bio", label: "Your bio", value: v.bio, words: 200, rows: 7, error: errors.bio, hint: "Write like you would tell a host over coffee. 200 words at most.", required: true }),
      )}
      ${section("Photo and color", "", photoEdit(row, errors.photo, "name", artistMedia(mock, "photo-art")), accentGroup(v.accent))}
      ${editing ? (row.status === "draft" ? draftNote("artist", row) : visibility("Visibility", v)) : ""}`,
    music: () => html`${section("How you play", "",
        choiceGroup({ name: "medium", legend: "What you do", options: MEDIUMS, value: v.medium, error: errors.medium, tone: "tone-artist" }),
        choiceGroup({ name: "lineup", legend: "Lineup", options: LINEUPS, value: v.lineup, error: errors.lineup, tone: "tone-artist" }),
        choiceGroup({ name: "set_length", legend: "Usual set length", options: SET_LENGTHS, value: v.set_length, error: errors.set_length, tone: "tone-artist" }),
        choiceGroup({ name: "originals", legend: "Originals or covers", options: ORIGINALS, value: v.originals, error: errors.originals, tone: "tone-artist" }),
      )}
      ${section("Listen", "Paste up to three links. They stay as plain play buttons until someone presses play.",
        textField({ name: "embed1", label: "Link 1", value: v.embed1, error: errors.embed1, optional: true, type: "url", placeholder: "https://open.spotify.com/track/...", autocomplete: "off" }),
        textField({ name: "embed2", label: "Link 2", value: v.embed2, error: errors.embed2, optional: true, type: "url", autocomplete: "off" }),
        textField({ name: "embed3", label: "Link 3", value: v.embed3, error: errors.embed3, optional: true, type: "url", autocomplete: "off" }),
        html`<p class="hint">Works with Bandcamp, Spotify, SoundCloud and YouTube links.</p>`,
        textField({ name: "website", label: "Website", value: v.website, error: errors.website, optional: true, type: "url", autocomplete: "url" }),
        textField({ name: "social", label: "One social link", value: v.social, error: errors.social, optional: true, type: "url" }),
      )}`,
    shows: () => html`${section("What you hope for", "",
        choiceGroup({ name: "payment", legend: "What you hope for", options: ARTIST_PAY, value: v.payment, error: errors.payment, tone: "tone-artist" }),
        textField({ name: "payment_min", label: "Smallest guarantee, in dollars", value: v.payment_min, type: "number", inputmode: "numeric", min: 0, max: 5000, optional: true, error: errors.payment_min, hint: "Only used if you chose Guarantee." }),
        choiceGroup({ name: "travel_radius", legend: "How far you will travel", options: TRAVEL, value: v.travel_radius, error: errors.travel_radius, tone: "tone-artist" }),
      )}
      ${section("What you need", "Hosts like to know before they say yes.",
        choiceGroup({ name: "needs_pa", legend: "Sound", options: PA, value: v.needs_pa, tone: "tone-artist" }),
        checkField({ name: "needs_power", label: "I need a power outlet", checked: v.needs_power }),
        checkField({ name: "needs_stay", label: "I often need a place to stay when I tour", checked: v.needs_stay }),
        checkField({ name: "all_ages", label: "My shows are all ages friendly", checked: v.all_ages }),
      )}
      ${editing ? html`<section class="form-section" id="tours"><h2 class="h3">Passing through</h2><p class="muted">Post the towns and dates of a tour, and hosts near the route hear about it.</p><p><a class="btn btn-primary" href="/dashboard/tours/new?artist=${row.id}">${icon("plus")}Post a tour</a></p></section>` : ""}`,
    contact: () => section("How people reach you", "Never shown on your page. After you accept a hello, the person who sent it sees this, and you see theirs.",
        selectField({ name: "contact_method", label: "Contact method", options: CONTACT_METHODS, value: v.contact_method }),
        textField({ name: "contact_value", label: "Your email, phone, or handle", value: v.contact_value, error: errors.contact_value, required: true, autocomplete: "off" }),
      ),
  };
  return editorPage(ctx, {
    kind: "artist", row, tab, errors, then, panel: panels[tab](), card: artistCard(mock),
    tips: html`<h2 class="h4">A good profile</h2><ul><li>Say what a night with you feels like.</li><li>Add one song to listen to.</li><li>Be plain about what you need.</li></ul>`,
    newTitle: "Make your artist profile", newCrumb: "New artist profile", newLabel: "Create my profile", doc: "New artist profile",
  });
}

// ---------------- venue ----------------
export function venueDefaults() {
  return { name: "", place: "", type: "living_room", capacity: "10-20", description: "", genres: [], formats: ["listening"], sound: "acoustic", offers: [], payment: "tips", all_ages: "1", access_note: "", private_address: "", contact_method: "email", contact_value: "", alerts_on: "", alert_radius: "50", alert_genres: [], alerts_paused: "", status: "active" };
}
export function venueValuesFromRow(r) {
  return { name: r.name, place: `${r.place_name}, ${r.place_state}`, type: r.type, capacity: r.capacity, description: r.description, genres: r.genres, formats: r.formats, sound: r.sound, offers: r.offers, payment: r.payment, all_ages: r.all_ages ? "1" : "", access_note: r.access_note, private_address: r.private_address, contact_method: r.contact_method, contact_value: r.contact_value, alerts_on: r.alerts_on ? "1" : "", alert_radius: String(r.alert_radius), alert_genres: r.alert_genres, alerts_paused: r.alerts_paused ? "1" : "", status: r.status };
}

export function venueEditor(ctx, { row, values, errors = {}, tab = "basics" }) {
  const v = { ...venueDefaults(), ...values };
  const editing = !!row;
  if (!editing) tab = "basics";
  const pl = parsePlaceText(v.place);
  const mock = { slug: "preview", name: v.name || "Your space", place_name: pl.name || "Your town", place_state: pl.state || "", type: v.type, capacity: v.capacity, description: v.description || "A few words about your room show up here.", all_ages: !!v.all_ages, owner_name: ctx.user.display_name, image_key: row?.image_key || null, genres: v.genres };
  const panels = {
    basics: () => html`${section("The basics", "",
        textField({ name: "name", label: "Name of your space", value: v.name, error: errors.name, maxlength: 80, required: true, hint: "Something friendly, like The Maple Street Parlor.", autocomplete: "off", dataset: "data-slug-source" }),
        publicLink("venue", editing ? row.slug : v.name ? slugify(v.name) : "your-space", !editing, editing),
        placeField({ name: "place", label: "Town", value: v.place, error: errors.place, hint: "Shown on your page. Type a town and pick it from the list." }),
        textareaField({ name: "description", label: "About your space", value: v.description, words: 200, rows: 7, error: errors.description, required: true, hint: "What is the room like? What do nights there feel like? 200 words at most." }),
      )}
      ${section("Photo", "", photoEdit(row, errors.photo, "name and type", venueMedia(mock, "photo-art")))}
      ${editing ? (row.status === "draft" ? draftNote("venue", row) : visibility("Show this space in search?", v)) : ""}`,
    space: () => html`${section("The space", "",
        selectField({ name: "type", label: "What kind of space is it?", options: VENUE_TYPES, value: v.type }),
        choiceGroup({ name: "capacity", legend: "How many people fit?", options: CAPACITY, value: v.capacity, tone: "tone-venue" }),
        choiceGroup({ name: "sound", legend: "Sound level", options: SOUND, value: v.sound, tone: "tone-venue", hint: "Neighbors close by? Choose acoustic only." }),
        choiceGroup({ name: "offers", legend: "What you offer", options: OFFERS, value: v.offers, type: "checkbox", tone: "tone-venue" }),
        textField({ name: "access_note", label: "Access note", value: v.access_note, optional: true, maxlength: 200, error: errors.access_note, hint: "Stairs, step-free entry, parking distance. A short line." }),
      )}
      ${section("Your private address", "",
        html`<div class="lock-note">${icon("lock")}<p>Only you can see this. It never appears on your page, in search, in alerts, or in any message. You decide when to share it.</p></div>`,
        textField({ name: "private_address", label: "Street address", value: v.private_address, error: errors.private_address, optional: true, autocomplete: "street-address", maxlength: 200 }),
      )}`,
    shows: () => section("The music", "",
        choiceGroup({ name: "formats", legend: "What you host", options: FORMATS, value: v.formats, type: "checkbox", tone: "tone-venue" }),
        choiceGroup({ name: "payment", legend: "How artists are paid", options: VENUE_PAY, value: v.payment, tone: "tone-venue" }),
        choiceGroup({ name: "genres", legend: "Genres you like", options: genreOptions(), value: v.genres, type: "checkbox", hint: "Pick up to 8. Helps artists know if you are a fit.", error: errors.genres, tone: "tone-venue" }),
        checkField({ name: "all_ages", label: "All ages are welcome", checked: v.all_ages }),
      ),
    contact: () => section("How people reach you", "Never shown on your page. After you accept a hello, the person who sent it sees this, and you see theirs.",
        selectField({ name: "contact_method", label: "Contact method", options: CONTACT_METHODS, value: v.contact_method }),
        textField({ name: "contact_value", label: "Your email, phone, or handle", value: v.contact_value, error: errors.contact_value, required: true, autocomplete: "off" }),
      ),
    alerts: () => html`<div id="alerts">${section("Touring alerts", "Get a heads up when an artist is passing through near you. You always choose whether to say hello. Artists never see who was alerted.",
        checkField({ name: "alerts_on", label: "Alert me when artists pass through", checked: v.alerts_on }),
        choiceGroup({ name: "alert_radius", legend: "How close", options: Object.fromEntries(ALERT_RADII.map((r) => [r, `Within ${r} miles`])), value: v.alert_radius, tone: "tone-venue" }),
        choiceGroup({ name: "alert_genres", legend: "Only these genres", options: genreOptions(), value: v.alert_genres, type: "checkbox", hint: "Leave all unchecked to hear about everyone.", tone: "tone-venue" }),
        checkField({ name: "alerts_paused", label: "Pause alerts for now", checked: v.alerts_paused }),
      )}</div>`,
  };
  return editorPage(ctx, {
    kind: "venue", row, tab, errors, panel: panels[tab](), card: venueCard(mock),
    tips: html`<h2 class="h4">A good listing</h2><ul><li>Describe the room and the quiet.</li><li>Say how many people feel right.</li><li>Be honest about sound and neighbors.</li></ul>`,
    newTitle: "Tell us about your space", newCrumb: "New venue", newLabel: "Create my venue", doc: "New venue",
  });
}

// ---------------- tour ----------------
// The tour editor is three steps (Route, Dates, What you need). Every step is one form that posts the whole tour: the fields of the steps
// not on screen ride along as hidden inputs with the same names, so moving between steps loses nothing and nothing is saved until Save.
const TOUR_STEPS = [["route", "Route"], ["dates", "Dates"], ["needs", "What you need"]];
const hid = (name, value) => html`<input type="hidden" name="${name}" value="${value ?? ""}">`;

/** Hidden inputs for one stop. `skip` names the fields that are on screen as real controls. A passed stop only ever carries its id. */
function carryStop(i, s, skip = []) {
  const p = (k) => `s${i}_${k}`;
  return html`${s.id ? hid(p("id"), s.id) : ""}${s.past ? "" : html`${skip.includes("place") ? "" : hid(p("place"), s.place)}${skip.includes("dates") ? "" : html`${hid(p("from"), s.from)}${hid(p("to"), s.to)}`}${skip.includes("flex") || !s.flex ? "" : hid(p("flex"), "1")}`}`;
}

const pastNote = html`<p class="hint">This stop has passed, so it stays as it was.</p>`;

/** A town row on the Route step. Without JavaScript this is the town input; with it, a chip stands in for the row and this row holds the values. */
function routeRow(i, s = {}, errors = {}) {
  const p = (k) => `s${i}_${k}`;
  if (s.past) {
    // A stop that has already happened is part of the record. It stays as it is and cannot be edited.
    return html`<fieldset class="stop-row stop-past" data-stop data-past data-label="${s.place}">
      <legend class="label">Stop ${i + 1}</legend>
      ${hid(p("id"), s.id)}
      <p class="with-icon">${icon("calendar")}<span><strong>${s.place}</strong>, ${fmtRange(s.from, s.to)}</span></p>
      ${pastNote}
    </fieldset>`;
  }
  return html`<fieldset class="stop-row" data-stop>
    <legend class="label">Stop ${i + 1}</legend>
    ${carryStop(i, s, ["place"])}
    ${placeField({ name: p("place"), label: "Town", value: s.place || "", error: errors[p("place")], required: false, hint: "" })}
  </fieldset>`;
}

/** A stop's dates on the Dates step. The From and To inputs are the no-JavaScript fallback; range-picker.js puts a calendar over them. */
function datesRow(i, s = {}, errors = {}, lim) {
  const p = (k) => `s${i}_${k}`;
  if (s.past) {
    return html`<fieldset class="stop-row stop-past" data-stop>
      <legend class="label">Stop ${i + 1}: ${s.place}</legend>
      ${hid(p("id"), s.id)}
      <p class="with-icon">${icon("calendar")}<span>${fmtRange(s.from, s.to)}</span></p>
      ${pastNote}
    </fieldset>`;
  }
  return html`<fieldset class="stop-row" data-stop data-range data-today="${lim.today}" data-latest="${lim.latest}" data-maxdays="${STOP_MAX_DAYS}">
    <legend class="label">Stop ${i + 1}: ${s.place || "No town yet"}</legend>
    ${carryStop(i, s, ["dates", "flex"])}
    <div class="stop-dates" data-range-inputs>
      ${textField({ name: p("from"), label: "From", type: "date", value: s.from || "", error: errors[p("from")] })}
      ${textField({ name: p("to"), label: "To", type: "date", value: s.to || "", error: errors[p("to")] })}
    </div>
    ${checkField({ name: p("flex"), label: "Dates are flexible", checked: s.flex })}
  </fieldset>`;
}

function stepNav(step) {
  const at = TOUR_STEPS.findIndex(([k]) => k === step);
  return html`<nav class="tour-steps" aria-label="Tour steps"><ol>${TOUR_STEPS.map(([k, name], i) => i === at
    ? html`<li><span class="tour-step is-current" aria-current="step"><span class="tour-step-n">${i + 1}</span> ${name}</span></li>`
    : html`<li><button class="tour-step" type="submit" name="go" value="${k}"><span class="tour-step-n">${i + 1}</span> ${name}</button></li>`)}</ol></nav>`;
}

export function tourEditor(ctx, { row, values, stops, artists, artist, errors = {}, step = "route", blank = 0 }) {
  const v = values;
  const editing = !!row;
  if (!TOUR_STEPS.some(([k]) => k === step)) step = "route";
  const t0 = today();
  const lim = { today: t0, latest: addMonths(t0, STOP_MAX_MONTHS) };
  const needs = Array.isArray(v.needs) ? v.needs : [];
  const room = Math.max(MAX_STOP_ROWS - stops.length, 0);
  const rows = step === "route" ? Math.min(Math.max(blank, 1), room) : 0;
  const stepErrors = errors.stops ? html`<p class="error">${icon("flag")}<span>${errors.stops}</span></p>` : "";
  // what each step shows; everything else is carried
  const showArtist = step === "route";
  const showAsk = step === "needs";
  const carriedArtist = showArtist && !editing ? "" : hid("artist", artist.id);
  const carried = html`${carriedArtist}
    ${step === "route" ? "" : hid("title", v.title)}
    ${showAsk ? "" : html`${hid("notes", v.notes)}${hid("draw", v.draw)}${hid("ask_lineup", v.ask_lineup)}${hid("ask_set_length", v.ask_set_length)}${hid("ask_pay", v.ask_pay)}${needs.map((x) => hid("needs", x))}`}${showAsk && editing ? "" : hid("status", v.status || "live")}`;

  let main;
  if (step === "route") {
    main = html`${section("The tour", "Venues near your route get a heads up. They never see anything about you that is not on your public profile.",
        editing ? html`<p class="with-icon">${icon("music")}<span>Playing as <strong>${artist.name}</strong></span></p>` : selectField({ name: "artist", label: "Which artist profile?", options: Object.fromEntries(artists.map((a) => [a.id, a.name])), value: v.artist }),
        textField({ name: "title", label: "Name this tour", value: v.title, maxlength: 80, error: errors.title, required: true, hint: "Like Fall Northeast Run." }),
      )}
      ${section("Your route", "Add the towns in the order you will play them. At least two, up to 30. You pick the dates next.",
        stepErrors,
        html`<div data-route-js hidden>
          <ol class="stop-chips" data-chips aria-label="Your route, in order"></ol>
          <div class="add-town">
            <div class="field"><label class="label" for="add-town-input">Add a town</label><p class="hint" id="add-town-hint">Type a town and pick it from the list, like Burlington, VT.</p>
            <input class="input" id="add-town-input" name="add_town" type="text" list="place-options" autocomplete="off" data-place-input data-add-input aria-describedby="add-town-hint"></div>
            <button class="btn btn-ghost" type="button" data-add-town>${icon("plus")}Add</button>
          </div>
          <p class="sr-only" role="status" data-chips-status></p>
        </div>`,
        html`<div class="stops" data-stops>${stops.map((s, i) => routeRow(i, s, errors))}${Array.from({ length: rows }, (_, k) => routeRow(stops.length + k, {}, errors))}</div>`,
        html`<p data-no-js-add><button class="btn btn-ghost" type="submit" name="go" value="route">${icon("plus")}Add another town</button></p>`,
      )}`;
  } else if (step === "dates") {
    main = section("Dates for each stop", `Pick the first and last day of each stop. A stop can last up to ${STOP_MAX_DAYS} days and can be up to ${STOP_MAX_MONTHS} months ahead.`,
      stepErrors,
      html`<div class="stops">${stops.map((s, i) => datesRow(i, s, errors, lim))}</div>`);
  } else {
    main = html`${section("The ask", "",
        choiceGroup({ name: "draw", legend: "People you expect to bring", options: DRAW, value: v.draw, tone: "tone-artist" }),
        choiceGroup({ name: "ask_lineup", legend: "Lineup", options: LINEUPS, value: v.ask_lineup, tone: "tone-artist" }),
        choiceGroup({ name: "ask_set_length", legend: "Set length", options: SET_LENGTHS, value: v.ask_set_length, tone: "tone-artist" }),
        choiceGroup({ name: "ask_pay", legend: "What you hope for", options: ARTIST_PAY, value: v.ask_pay, tone: "tone-artist" }),
        choiceGroup({ name: "needs", legend: "What you need", options: TOUR_NEEDS, value: needs, type: "checkbox", tone: "tone-artist" }),
        textareaField({ name: "notes", label: "Notes for hosts", value: v.notes, chars: 500, rows: 4, optional: true, error: errors.notes, hint: "Who you are bringing, what a night looks like, what you need." }),
      )}
      ${editing ? section("Visibility", "", selectField({ name: "status", label: "Show this tour?", options: { live: "Live, venues near the route are told", hidden: "Hidden, only you can see it" }, value: v.status })) : ""}`;
  }
  // stops not on the Dates and Route screens ride along; on Route the rows above carry their own dates
  const stopCarry = step === "needs" ? stops.map((s, i) => carryStop(i, s)) : "";
  const total = stops.length + rows;
  const nextBtn = html`<button class="btn btn-primary" type="submit" name="go" value="next">Next</button>`;
  const backBtn = html`<button class="btn btn-ghost" type="submit" name="go" value="back">Back</button>`;
  const saveBtn = html`<button class="btn ${step === "needs" ? "btn-primary" : "btn-ghost"}" type="submit" name="go" value="save">${editing ? "Save tour" : "Post my tour"}</button>`;
  const actions = step === "route"
    ? html`${nextBtn}${editing ? saveBtn : ""}`
    : step === "dates"
      ? html`${nextBtn}${backBtn}${editing ? saveBtn : ""}`
      : html`${saveBtn}${backBtn}`;
  const heading = editing ? `Edit ${row.title}` : "Post a passing through tour";
  const body = html`<section class="wrap section">
    <p class="crumbs"><a href="/dashboard">Dashboard</a> / ${editing ? "Edit tour" : "New tour"}</p>
    <h1 class="h2">${heading}</h1>
    <form class="editor-form editor-narrow tour-form" method="post" action="${editing ? `/dashboard/tours/${row.id}/edit` : "/dashboard/tours/new"}" novalidate data-tour-form data-step="${step}">
      ${csrfInput(ctx)}
      <button class="sr-only" type="submit" name="go" value="${step === "needs" ? "save" : "next"}" tabindex="-1">${step === "needs" ? (editing ? "Save tour" : "Post my tour") : "Next"}</button>
      <input type="hidden" name="step" value="${step}">
      <input type="hidden" name="nstops" value="${total}" data-nstops>
      ${stepNav(step)}
      ${errorSummary(errors)}
      ${carried}
      ${stopCarry}
      ${main}
      <div class="form-actions">${actions}<a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
    </form>
    ${editing ? deleteBlock(ctx, `/dashboard/tours/${row.id}/delete`, "tour", row.title) : ""}
    ${placeDatalist()}
  </section>`;
  const scripts = ["/js/places.js", ...(step === "route" ? ["/js/tour-form.js"] : step === "dates" ? ["/js/range-picker.js"] : [])];
  return page(ctx, { title: editing ? "Edit tour" : "New tour", body, noindex: true, status: Object.keys(errors).length ? 422 : 200, scripts });
}
