import { html, raw } from "../lib/html.js";
import { GENRES, LINEUPS, SET_LENGTHS, ORIGINALS, ARTIST_PAY, TRAVEL, PA, CONTACT_METHODS, ACCENTS, VENUE_TYPES, CAPACITY, FORMATS, SOUND, OFFERS, VENUE_PAY, ALERT_RADII, DRAW, TOUR_NEEDS } from "../lib/options.js";
import { parsePlaceText } from "../lib/geo.js";
import { fmtRange } from "../lib/dates.js";
import { page } from "./layout.js";
import { textField, placeField, placeDatalist, textareaField, selectField, choiceGroup, checkField, errorSummary, csrfInput, genreOptions, artistCard, venueCard, icon, fieldShell } from "./components.js";

function accentGroup(value, error) {
  const cur = value || "clay";
  return html`<fieldset class="choices"><legend class="label">Accent color</legend><p class="hint">Colors the top of your profile page.</p><div class="swatch-row">${Object.entries(ACCENTS).map(([k, v]) => html`<label class="swatch swatch-${k}"><input type="radio" name="accent" value="${k}" ${k === cur ? raw("checked") : ""}><span class="swatch-chip" aria-hidden="true"></span><span class="swatch-name">${v}</span></label>`)}</div></fieldset>`;
}

const section = (title, sub, ...children) => html`<section class="form-section"><h2 class="h3">${title}</h2>${sub ? html`<p class="muted">${sub}</p>` : ""}${children}</section>`;

function photoField(row, error, what) {
  return html`<div class="field">
    <label class="label" for="photo">Photo <span class="opt">optional</span></label>
    <p class="hint">${row?.image_id ? "Choose a new photo to replace the current one." : `No photo? We make a pretty placeholder from your ${what}.`} WebP, JPEG or PNG, up to 400 KB. Your browser shrinks big photos for you when JavaScript is on.</p>
    <input class="input input-file" id="photo" name="photo" type="file" accept="image/webp,image/jpeg,image/png" data-photo-input aria-describedby="photo-hint-x">
    <p class="hint" id="photo-hint-x" data-photo-status></p>
    ${error ? html`<p class="error">${icon("flag")}<span>${error}</span></p>` : ""}
    ${row?.image_id ? checkField({ name: "remove_photo", label: "Remove my current photo" }) : ""}
  </div>`;
}

const previewAside = (card, tips) => html`<aside class="editor-side" aria-label="Preview">
  <div class="preview-box"><p class="preview-label">How your card looks in search</p><div class="preview-card" inert aria-hidden="true" data-preview>${card}</div></div>
  ${tips ? html`<div class="tips">${tips}</div>` : ""}
</aside>`;

// ---------------- artist ----------------
export function artistDefaults() {
  return { name: "", place: "", genres: [], bio: "", lineup: "solo", set_length: "60", originals: "originals", payment: "tips", payment_min: "", travel_radius: "50", accent: "clay", needs_pa: "own", needs_power: "", needs_stay: "", all_ages: "1", website: "", social: "", contact_method: "email", contact_value: "", embed1: "", embed2: "", embed3: "", status: "active" };
}

export function artistValuesFromRow(a) {
  return {
    name: a.name, place: `${a.place_name}, ${a.place_state}`, genres: a.genres, bio: a.bio, lineup: a.lineup, set_length: String(a.set_length), originals: a.originals, payment: a.payment,
    payment_min: a.payment_min ?? "", travel_radius: String(a.travel_radius), accent: a.accent, needs_pa: a.needs_pa, needs_power: a.needs_power ? "1" : "", needs_stay: a.needs_stay ? "1" : "", all_ages: a.all_ages ? "1" : "",
    website: a.website || "", social: a.social || "", contact_method: a.contact_method, contact_value: a.contact_value,
    embed1: a.embeds[0]?.url || "", embed2: a.embeds[1]?.url || "", embed3: a.embeds[2]?.url || "", status: a.status,
  };
}

export function artistEditor(ctx, { row, values, errors = {}, then = "" }) {
  const v = { ...artistDefaults(), ...values };
  const editing = !!row;
  const pl = parsePlaceText(v.place);
  const mock = { slug: "preview", name: v.name || "Your name", place_name: pl.name || "Your town", place_state: pl.state || "", genres: v.genres.length ? v.genres : ["Folk"], bio: v.bio || "A few words about your music show up here.", lineup: v.lineup, accent: v.accent, image_key: row?.image_key || null, on_tour: false, is_demo: false };
  const body = html`<section class="wrap section">
    <p class="crumbs"><a href="/dashboard">Dashboard</a> / ${editing ? "Edit artist profile" : "New artist profile"}</p>
    <h1 class="h2">${editing ? `Edit ${row.name}` : "Make your artist profile"}</h1>
    <div class="editor">
      <form class="editor-form" method="post" action="${editing ? `/dashboard/artists/${row.id}/edit` : "/dashboard/artists/new"}" enctype="multipart/form-data" novalidate data-preview-form="artist">
        ${csrfInput(ctx)}
        ${then ? html`<input type="hidden" name="then" value="${then}">` : ""}
        ${errorSummary(errors)}
        ${section("The basics", "", 
          textField({ name: "name", label: "Artist or band name", value: v.name, error: errors.name, maxlength: 80, required: true, autocomplete: "off" }),
          placeField({ name: "place", label: "Home town", value: v.place, error: errors.place }),
          choiceGroup({ name: "genres", legend: "Genres", options: genreOptions(), value: v.genres, type: "checkbox", hint: "Pick 1 to 5.", error: errors.genres, tone: "tone-artist" }),
          textareaField({ name: "bio", label: "Your bio", value: v.bio, words: 200, rows: 7, error: errors.bio, hint: "Write like you would tell a host over coffee. 200 words at most.", required: true }),
          photoField(row, errors.photo, "name"),
        )}
        ${section("How you play", "", 
          choiceGroup({ name: "lineup", legend: "Lineup", options: LINEUPS, value: v.lineup, error: errors.lineup, tone: "tone-artist" }),
          choiceGroup({ name: "set_length", legend: "Usual set length", options: SET_LENGTHS, value: v.set_length, error: errors.set_length, tone: "tone-artist" }),
          choiceGroup({ name: "originals", legend: "Originals or covers", options: ORIGINALS, value: v.originals, error: errors.originals, tone: "tone-artist" }),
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
        ${section("Listen", "Paste up to three links. They stay as plain play buttons until someone presses play.",
          textField({ name: "embed1", label: "Link 1", value: v.embed1, error: errors.embed1, optional: true, type: "url", placeholder: "https://open.spotify.com/track/...", autocomplete: "off" }),
          textField({ name: "embed2", label: "Link 2", value: v.embed2, error: errors.embed2, optional: true, type: "url", autocomplete: "off" }),
          textField({ name: "embed3", label: "Link 3", value: v.embed3, error: errors.embed3, optional: true, type: "url", autocomplete: "off" }),
          html`<p class="hint">Works with Bandcamp, Spotify, SoundCloud and YouTube links.</p>`,
          textField({ name: "website", label: "Website", value: v.website, error: errors.website, optional: true, type: "url", autocomplete: "url" }),
          textField({ name: "social", label: "One social link", value: v.social, error: errors.social, optional: true, type: "url" }),
        )}
        ${section("How people reach you", "Never shown on your page. After you accept a hello, the person who sent it sees this, and you see theirs.",
          selectField({ name: "contact_method", label: "Contact method", options: CONTACT_METHODS, value: v.contact_method }),
          textField({ name: "contact_value", label: "Your email, phone, or handle", value: v.contact_value, error: errors.contact_value, required: true, autocomplete: "off" }),
        )}
        ${section("Make it yours", "", accentGroup(v.accent), editing ? selectField({ name: "status", label: "Visibility", options: { active: "Live, shows in search", hidden: "Hidden, only you can see it" }, value: v.status }) : "")}
        <div class="form-actions"><button class="btn btn-primary" type="submit">${editing ? "Save changes" : "Create my profile"}</button><a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
      </form>
      ${previewAside(artistCard(mock), html`<h2 class="h4">A good profile</h2><ul><li>Say what a night with you feels like.</li><li>Add one song to listen to.</li><li>Be plain about what you need.</li></ul>`)}
    </div>
    ${editing ? deleteBlock(ctx, `/dashboard/artists/${row.id}/delete`, "artist profile", row.name) : ""}
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: editing ? `Edit ${row.name}` : "New artist profile", body, noindex: true, status: Object.keys(errors).length ? 422 : 200, scripts: ["/js/places.js", "/js/upload.js", "/js/preview.js"] });
}

function deleteBlock(ctx, action, what, name) {
  return html`<section class="danger-zone" aria-labelledby="dz-h"><h2 class="h4" id="dz-h">Delete this ${what}</h2>
    <p>This removes ${name} for good, along with its tours and hellos. You can hide it instead if you might come back.</p>
    <form method="post" action="${action}" class="inline-form">${csrfInput(ctx)}${checkField({ name: "confirm", label: `Yes, delete ${name}` })}<button class="btn btn-danger" type="submit">Delete forever</button></form></section>`;
}

// ---------------- venue ----------------
export function venueDefaults() {
  return { name: "", place: "", type: "living_room", capacity: "10-20", description: "", genres: [], formats: ["listening"], sound: "acoustic", offers: [], payment: "tips", all_ages: "1", access_note: "", private_address: "", contact_method: "email", contact_value: "", alerts_on: "", alert_radius: "50", alert_genres: [], alerts_paused: "", status: "active" };
}
export function venueValuesFromRow(r) {
  return { name: r.name, place: `${r.place_name}, ${r.place_state}`, type: r.type, capacity: r.capacity, description: r.description, genres: r.genres, formats: r.formats, sound: r.sound, offers: r.offers, payment: r.payment, all_ages: r.all_ages ? "1" : "", access_note: r.access_note, private_address: r.private_address, contact_method: r.contact_method, contact_value: r.contact_value, alerts_on: r.alerts_on ? "1" : "", alert_radius: String(r.alert_radius), alert_genres: r.alert_genres, alerts_paused: r.alerts_paused ? "1" : "", status: r.status };
}

export function venueEditor(ctx, { row, values, errors = {} }) {
  const v = { ...venueDefaults(), ...values };
  const editing = !!row;
  const pl = parsePlaceText(v.place);
  const mock = { slug: "preview", name: v.name || "Your space", place_name: pl.name || "Your town", place_state: pl.state || "", type: v.type, capacity: v.capacity, description: v.description || "A few words about your room show up here.", all_ages: !!v.all_ages, owner_name: ctx.user.display_name, image_key: row?.image_key || null, genres: v.genres };
  const body = html`<section class="wrap section">
    <p class="crumbs"><a href="/dashboard">Dashboard</a> / ${editing ? "Edit venue" : "New venue"}</p>
    <h1 class="h2">${editing ? `Edit ${row.name}` : "Tell us about your space"}</h1>
    <div class="editor">
      <form class="editor-form" method="post" action="${editing ? `/dashboard/venues/${row.id}/edit` : "/dashboard/venues/new"}" enctype="multipart/form-data" novalidate data-preview-form="venue">
        ${csrfInput(ctx)}
        ${errorSummary(errors)}
        ${section("The space", "",
          textField({ name: "name", label: "Name of your space", value: v.name, error: errors.name, maxlength: 80, required: true, hint: "Something friendly, like The Maple Street Parlor.", autocomplete: "off" }),
          selectField({ name: "type", label: "What kind of space is it?", options: VENUE_TYPES, value: v.type }),
          choiceGroup({ name: "capacity", legend: "How many people fit?", options: CAPACITY, value: v.capacity, tone: "tone-venue" }),
          placeField({ name: "place", label: "Town", value: v.place, error: errors.place, hint: "Shown on your page. Type a town and pick it from the list." }),
          textareaField({ name: "description", label: "About your space", value: v.description, words: 200, rows: 7, error: errors.description, required: true, hint: "What is the room like? What do nights there feel like? 200 words at most." }),
          photoField(row, errors.photo, "name and type"),
        )}
        ${section("Your private address", "",
          html`<div class="lock-note">${icon("lock")}<p>Only you can see this. It never appears on your page, in search, in alerts, or in any message. You decide when to share it.</p></div>`,
          textField({ name: "private_address", label: "Street address", value: v.private_address, error: errors.private_address, optional: true, autocomplete: "street-address", maxlength: 200 }),
        )}
        ${section("The music", "",
          choiceGroup({ name: "genres", legend: "Genres you like", options: genreOptions(), value: v.genres, type: "checkbox", hint: "Pick up to 8. Helps artists know if you are a fit.", error: errors.genres, tone: "tone-venue" }),
          choiceGroup({ name: "formats", legend: "What you host", options: FORMATS, value: v.formats, type: "checkbox", tone: "tone-venue" }),
          choiceGroup({ name: "sound", legend: "Sound level", options: SOUND, value: v.sound, tone: "tone-venue", hint: "Neighbors close by? Choose acoustic only." }),
          choiceGroup({ name: "offers", legend: "What you offer", options: OFFERS, value: v.offers, type: "checkbox", tone: "tone-venue" }),
          choiceGroup({ name: "payment", legend: "How artists are paid", options: VENUE_PAY, value: v.payment, tone: "tone-venue" }),
          checkField({ name: "all_ages", label: "All ages are welcome", checked: v.all_ages }),
          textField({ name: "access_note", label: "Access note", value: v.access_note, optional: true, maxlength: 200, error: errors.access_note, hint: "Stairs, step-free entry, parking distance. A short line." }),
        )}
        ${section("How people reach you", "Never shown on your page. After you accept a hello, the person who sent it sees this, and you see theirs.",
          selectField({ name: "contact_method", label: "Contact method", options: CONTACT_METHODS, value: v.contact_method }),
          textField({ name: "contact_value", label: "Your email, phone, or handle", value: v.contact_value, error: errors.contact_value, required: true, autocomplete: "off" }),
        )}
        ${section("Touring alerts", "Get a heads up when an artist is passing through near you. You always choose whether to say hello. Artists never see who was alerted.",
          checkField({ name: "alerts_on", label: "Alert me when artists pass through", checked: v.alerts_on }),
          choiceGroup({ name: "alert_radius", legend: "How close", options: Object.fromEntries(ALERT_RADII.map((r) => [r, `Within ${r} miles`])), value: v.alert_radius, tone: "tone-venue" }),
          choiceGroup({ name: "alert_genres", legend: "Only these genres", options: genreOptions(), value: v.alert_genres, type: "checkbox", hint: "Leave all unchecked to hear about everyone.", tone: "tone-venue" }),
          editing ? checkField({ name: "alerts_paused", label: "Pause alerts for now", checked: v.alerts_paused }) : "",
        )}
        ${editing ? section("Visibility", "", selectField({ name: "status", label: "Show this space in search?", options: { active: "Live, shows in search", hidden: "Hidden, only you can see it" }, value: v.status })) : ""}
        <div class="form-actions"><button class="btn btn-primary" type="submit">${editing ? "Save changes" : "Create my venue"}</button><a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
      </form>
      ${previewAside(venueCard(mock), html`<h2 class="h4">A good listing</h2><ul><li>Describe the room and the quiet.</li><li>Say how many people feel right.</li><li>Be honest about sound and neighbors.</li></ul>`)}
    </div>
    ${editing ? deleteBlock(ctx, `/dashboard/venues/${row.id}/delete`, "venue", row.name) : ""}
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: editing ? `Edit ${row.name}` : "New venue", body, noindex: true, status: Object.keys(errors).length ? 422 : 200, scripts: ["/js/places.js", "/js/upload.js", "/js/preview.js"] });
}

// ---------------- tour ----------------
export function stopRow(i, s = {}, errors = {}) {
  const p = (k) => `s${i}_${k}`;
  if (s.past) {
    // A stop that has already happened is part of the record. It stays as it is and cannot be edited.
    return html`<fieldset class="stop-row stop-past" data-stop>
      <legend class="label">Stop ${i + 1}</legend>
      <input type="hidden" name="${p("id")}" value="${s.id}">
      <p class="with-icon">${icon("calendar")}<span><strong>${s.place}</strong>, ${fmtRange(s.from, s.to)}</span></p>
      <p class="hint">This stop has passed, so it stays as it was.</p>
    </fieldset>`;
  }
  return html`<fieldset class="stop-row" data-stop>
    <legend class="label">Stop ${i + 1}</legend>
    ${s.id ? html`<input type="hidden" name="${p("id")}" value="${s.id}">` : ""}
    ${placeField({ name: p("place"), label: "Town", value: s.place || "", error: errors[p("place")], required: false, hint: "" })}
    <div class="stop-dates">
      ${textField({ name: p("from"), label: "From", type: "date", value: s.from || "", error: errors[p("from")] })}
      ${textField({ name: p("to"), label: "To", type: "date", value: s.to || "", error: errors[p("to")] })}
    </div>
    ${checkField({ name: p("flex"), label: "Dates are flexible", checked: s.flex })}
  </fieldset>`;
}

export function tourEditor(ctx, { row, values, stops, artists, artist, errors = {}, rows }) {
  const v = values;
  const editing = !!row;
  const n = rows ?? Math.max(4, stops.length + 1);
  const body = html`<section class="wrap section">
    <p class="crumbs"><a href="/dashboard">Dashboard</a> / ${editing ? "Edit tour" : "New tour"}</p>
    <h1 class="h2">${editing ? `Edit ${row.title}` : "Post a passing through tour"}</h1>
    <form class="editor-form editor-narrow" method="post" action="${editing ? `/dashboard/tours/${row.id}/edit` : "/dashboard/tours/new"}" novalidate data-tour-form>
      ${csrfInput(ctx)}
      <input type="hidden" name="nstops" value="${n}" data-nstops>
      ${errorSummary(errors)}
      ${section("The tour", "Venues near your route get a heads up. They never see anything about you that is not on your public profile.",
        editing ? html`<input type="hidden" name="artist" value="${artist.id}"><p class="with-icon">${icon("music")}<span>Playing as <strong>${artist.name}</strong></span></p>` : selectField({ name: "artist", label: "Which artist profile?", options: Object.fromEntries(artists.map((a) => [a.id, a.name])), value: v.artist }),
        textField({ name: "title", label: "Name this tour", value: v.title, maxlength: 80, error: errors.title, required: true, hint: "Like Fall Northeast Run." }),
        textareaField({ name: "notes", label: "Notes for hosts", value: v.notes, chars: 500, rows: 4, optional: true, error: errors.notes, hint: "Who you are bringing, what a night looks like, what you need." }),
      )}
      ${section("The ask", "",
        choiceGroup({ name: "draw", legend: "People you expect to bring", options: DRAW, value: v.draw, tone: "tone-artist" }),
        choiceGroup({ name: "ask_lineup", legend: "Lineup", options: LINEUPS, value: v.ask_lineup, tone: "tone-artist" }),
        choiceGroup({ name: "ask_set_length", legend: "Set length", options: SET_LENGTHS, value: v.ask_set_length, tone: "tone-artist" }),
        choiceGroup({ name: "ask_pay", legend: "What you hope for", options: ARTIST_PAY, value: v.ask_pay, tone: "tone-artist" }),
        choiceGroup({ name: "needs", legend: "What you need", options: TOUR_NEEDS, value: v.needs, type: "checkbox", tone: "tone-artist" }),
      )}
      ${section("The stops", "Add at least two. Each stop can last up to 14 days and can be up to 18 months ahead. Leave extra rows empty. Only future dates show.",
        errors.stops ? html`<p class="error">${icon("flag")}<span>${errors.stops}</span></p>` : "",
        html`<div class="stops" data-stops>${Array.from({ length: n }, (_, i) => stopRow(i, stops[i] || {}, errors))}</div>`,
        html`<p><button class="btn btn-ghost" type="submit" name="more" value="1" data-add-stop>${icon("plus")}Save and add more stops</button></p>`,
      )}
      ${editing ? section("Visibility", "", selectField({ name: "status", label: "Show this tour?", options: { live: "Live, venues near the route are told", hidden: "Hidden, only you can see it" }, value: v.status })) : ""}
      <div class="form-actions"><button class="btn btn-primary" type="submit">${editing ? "Save tour" : "Post my tour"}</button><a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
    </form>
    ${editing ? deleteBlock(ctx, `/dashboard/tours/${row.id}/delete`, "tour", row.title) : ""}
    ${placeDatalist()}
  </section>`;
  return page(ctx, { title: editing ? "Edit tour" : "New tour", body, noindex: true, status: Object.keys(errors).length ? 422 : 200, scripts: ["/js/places.js", "/js/tour-form.js"] });
}
