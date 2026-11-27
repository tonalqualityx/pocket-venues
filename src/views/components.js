import { html, raw, esc } from "../lib/html.js";
import { artistArt, venueArt } from "../lib/art.js";
import { label, MEDIUMS, GENRES, VENUE_TYPES, CAPACITY, LINEUPS, SET_LENGTHS, ARTIST_PAY, VENUE_PAY } from "../lib/options.js";
import { fmtMonthYear } from "../lib/dates.js";
import { turnstileOn } from "../lib/turnstile.js";

// ---- icons: one inline sprite, referenced with <use href="#i-name"> ----
const ICONS = {
  pin: `<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>`,
  people: `<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.3"/><path d="M17 14.2c2.4.3 4 2.2 4 4.8"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>`,
  music: `<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>`,
  calendar: `<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  bed: `<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.6"/>`,
  food: `<path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v6M9 3v6M17 21V3c-2.2 1.2-3 4-3 7h3"/>`,
  piano: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14M15 5v14M7 5v7M12 5v7M17 5v7"/>`,
  car: `<path d="M5 16l1.4-5.2A2 2 0 0 1 8.3 9.3h7.4a2 2 0 0 1 1.9 1.5L19 16M4 16h16v3H4z"/><circle cx="8" cy="16" r=".6"/><circle cx="16" cy="16" r=".6"/>`,
  speaker: `<rect x="6" y="3" width="12" height="18" rx="2"/><circle cx="12" cy="15" r="3"/><circle cx="12" cy="7.5" r="1"/>`,
  access: `<circle cx="12" cy="5" r="1.7"/><path d="M12 8.5v5h4l2 5M12 11h5M9 21a4 4 0 0 1-1-7"/>`,
  search: `<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>`,
  filter: `<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  arrow: `<path d="M5 12h14M13 6l6 6-6 6"/>`,
  flag: `<path d="M6 21V4M6 5h11l-2 4 2 4H6"/>`,
  shield: `<path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z"/><path d="M9 12l2 2 4-4"/>`,
  mail: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>`,
  bell: `<path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4"/>`,
  user: `<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>`,
  home: `<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>`,
  play: `<path d="M8 5l11 7-11 7z"/>`,
  external: `<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>`,
  star: `<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>`,
  lock: `<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>`,
  camera: `<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>`,
  close: `<path d="M6 6l12 12M18 6L6 18"/>`,
  map: `<path d="M9 4L3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>`,
  list: `<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>`,
  heart: `<path d="M12 20.5s-8-4.9-8-10.9A4.6 4.6 0 0 1 12 6.8a4.6 4.6 0 0 1 8 2.8c0 6-8 10.9-8 10.9z"/>`,
  paw: `<circle cx="7" cy="10" r="1.7"/><circle cx="11" cy="6.5" r="1.7"/><circle cx="16" cy="7.5" r="1.7"/><circle cx="19" cy="12" r="1.7"/><path d="M8 18c0-3 2.5-5 5-5s4.5 2 4.5 4.5c0 2-2 2.5-4 2s-5.5.5-5.5-1.5z"/>`,
};

// Icons that are drawn filled as well as outlined (a pressed heart).
const FILLED = new Set(["heart"]);

export function spriteSheet() {
  const symbols = Object.entries(ICONS)
    .map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${v}</symbol>`
      + (FILLED.has(k) ? `<symbol id="i-${k}-fill" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${v}</symbol>` : ""))
    .join("");
  return raw(`<svg width="0" height="0" class="sprite" aria-hidden="true" focusable="false"><defs><linearGradient id="g-glow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2B84B"/><stop offset="1" stop-color="#E58F5A"/></linearGradient>${symbols}</defs></svg>`);
}

export const icon = (name, cls = "") => html`<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

// ---- small badges ----
export const demoBadge = () => html`<span class="badge badge-demo">Demo profile</span>`;
export const verifiedBadge = () => html`<span class="badge badge-verified">${icon("check")}Email verified</span>`;
/** Under a profile's name: "Email verified · Member since Nov 2026 · Invited by Ana". The inviter is a display name only, and absent for founders, suspended or hidden inviters, or one with no name. */
export function trustLine(row) {
  const items = [];
  if (row.owner_verified) items.push(html`<span class="trust-item">${icon("check")}Email verified</span>`);
  if (row.member_since) items.push(html`<span class="trust-item">Member since ${fmtMonthYear(row.member_since, true)}</span>`);
  if (row.invited_by_name) items.push(html`<span class="trust-item">Invited by ${row.invited_by_name}</span>`);
  return items.length ? html`<p class="trust-line">${items.map((x, i) => html`${i ? " · " : ""}${x}`)}</p>` : "";
}
export const memberSince = (iso) => html`<span class="muted">Member since ${fmtMonthYear(iso)}</span>`;

export const genreChips = (genres, tone, max = 99) =>
  genres.length ? html`<ul class="chips" aria-label="Genres">${genres.slice(0, max).map((g) => html`<li class="chip chip-${tone}">${g}</li>`)}</ul>` : "";

// ---- media ----
export function artistMedia(a, cls = "") {
  return a.image_key ? html`<div class="art art-photo ${cls}"><img src="/photo/${a.image_key}" alt="" width="400" height="400" loading="lazy" decoding="async"></div>` : artistArt(a.name, cls);
}
export function venueMedia(v, cls = "") {
  return v.image_key ? html`<div class="art art-photo art-photo-v ${cls}"><img src="/photo/${v.image_key}" alt="" width="400" height="300" loading="lazy" decoding="async"></div>` : venueArt(v.name, v.type, cls);
}

const firstSentence = (s, n = 150) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  return t.slice(0, n).replace(/\s+\S*$/, "") + "...";
};

const distanceText = (p) => (p.distance !== undefined ? ` · ${p.distance} mi` : "");

/**
 * The save heart: a submit button that belongs to the one shared save form the layout draws for signed-in members
 * (form="save-form", so it also works inside the browse filter form, where a nested form would be dropped).
 * It posts save=artist:12 or remove=artist:12 to /save, so it works without JavaScript; public/js/app.js only saves in place.
 * Drawn only for a signed-in member, only when the page loaded their saved set, and never on their own profile.
 * `saved` is the Set from savedFor() (null = no heart). variant: "card" (over a card photo), "bar" (phone sticky bar), "hero" (profile page, with a word).
 */
export function heartButton(ctx, type, row, saved, variant = "card") {
  if (!ctx?.user || !saved || !row || row.user_id === ctx.user.id) return "";
  const key = `${type}:${row.id}`;
  const on = saved.has(key);
  const name = on ? `Remove ${row.name} from saved` : `Save ${row.name}`;
  return html`<span class="heart heart-${variant}"><button class="heart-btn" type="submit" form="save-form" name="${on ? "remove" : "save"}" value="${key}" aria-pressed="${on ? "true" : "false"}" aria-label="${name}" data-heart="${key}" data-name="${row.name}">${icon(on ? "heart-fill" : "heart")}${variant === "hero" ? html`<span class="heart-word" aria-hidden="true">${on ? "Saved" : "Save"}</span>` : ""}</button></span>`;
}

/** The shared form every heart button points at. Rendered once per page by the layout, for signed-in members only. */
export function saveForm(ctx) {
  if (!ctx.user) return "";
  const u = new URL(ctx.url);
  u.searchParams.delete("notice");
  return html`<form id="save-form" method="post" action="/save">${csrfInput(ctx)}<input type="hidden" name="return" value="${u.pathname + u.search}"></form>`;
}

export function artistCard(a, heart = "") {
  return html`<article class="card card-artist">
    <div class="card-media">${artistMedia(a)}${a.on_tour ? html`<span class="tag tag-tour">${icon("calendar")}On tour</span>` : ""}${heart}</div>
    <div class="card-body">
      <h3 class="card-title"><a class="card-link" href="/a/${a.slug}">${a.name}</a></h3>
      <p class="card-meta">${a.place_name}, ${a.place_state}${distanceText(a)}</p>
      ${a.medium && a.medium !== "music" ? html`<ul class="chips" aria-label="Medium"><li class="chip chip-artist">${label(MEDIUMS, a.medium)}</li></ul>` : ""}${genreChips(a.genres, "artist", 2)}
      <p class="card-text">${firstSentence(a.bio, 110)}</p>
      <p class="card-foot">${label(LINEUPS, a.lineup)}${a.is_demo ? html` ${demoBadge()}` : ""}</p>
    </div>
  </article>`;
}

export function venueCard(v, heart = "") {
  return html`<article class="card card-venue">
    <div class="card-media">${venueMedia(v)}${heart}</div>
    <div class="card-body">
      <h3 class="card-title"><a class="card-link" href="/v/${v.slug}">${v.name}</a></h3>
      <p class="card-meta">${label(VENUE_TYPES, v.type)} in ${v.place_name}, ${v.place_state}${distanceText(v)}</p>
      <ul class="chips" aria-label="Details"><li class="chip chip-venue">Seats about ${label(CAPACITY, v.capacity).toLowerCase()}</li>${v.all_ages ? html`<li class="chip chip-venue">All ages</li>` : ""}</ul>
      <p class="card-text">${firstSentence(v.description, 110)}</p>
      <p class="card-foot">Hosted by ${String(v.owner_name || "a neighbor").split(" ")[0]}${v.is_demo ? html` ${demoBadge()}` : ""}</p>
    </div>
  </article>`;
}

// ---- forms ----
let uid = 0;
const nid = (name) => `f-${name}-${++uid}`;

function describedBy(id, hint, error) {
  const ids = [hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ");
  return ids ? raw(` aria-describedby="${ids}"`) : "";
}

export function fieldShell({ id, label: lbl, hint, error, optional, children, cls = "" }) {
  return html`<div class="field ${cls} ${error ? "has-error" : ""}">
    <label class="label" for="${id}">${lbl}${optional ? html` <span class="opt">optional</span>` : ""}</label>
    ${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ""}
    ${children}
    ${error ? html`<p class="error" id="${id}-err">${icon("flag")}<span>${error}</span></p>` : ""}
  </div>`;
}

export function textField({ name, label: lbl, value = "", hint, error, type = "text", optional, maxlength, list, autocomplete, inputmode, placeholder, required, min, max, cls = "", dataset = "" }) {
  const id = nid(name);
  return fieldShell({
    id, label: lbl, hint, error, optional, cls,
    children: html`<input class="input" id="${id}" name="${name}" type="${type}" value="${value}"${describedBy(id, hint, error)}${error ? raw(' aria-invalid="true"') : ""}${maxlength ? raw(` maxlength="${+maxlength}"`) : ""}${list ? raw(` list="${esc(list)}"`) : ""}${autocomplete ? raw(` autocomplete="${esc(autocomplete)}"`) : ""}${inputmode ? raw(` inputmode="${esc(inputmode)}"`) : ""}${placeholder ? raw(` placeholder="${esc(placeholder)}"`) : ""}${required ? raw(" required") : ""}${min !== undefined ? raw(` min="${esc(min)}"`) : ""}${max !== undefined ? raw(` max="${esc(max)}"`) : ""}${dataset ? raw(" " + dataset) : ""}>`,
  });
}

export function placeField({ name, label: lbl, value = "", hint, error, optional, required = true }) {
  return textField({ name, label: lbl, value, hint: hint ?? "Type a town and pick it from the list, like Burlington, VT.", error, optional, list: "place-options", autocomplete: "off", required, dataset: 'data-place-input' });
}

export const placeDatalist = () => raw(`<datalist id="place-options"></datalist>`);

export function textareaField({ name, label: lbl, value = "", hint, error, rows = 5, words, chars, optional, required }) {
  const id = nid(name);
  const limit = words ? ` data-max-words="${+words}"` : chars ? ` data-max-chars="${+chars}"` : "";
  return fieldShell({
    id, label: lbl, hint, error, optional,
    children: html`<textarea class="input textarea" id="${id}" name="${name}" rows="${rows}"${describedBy(id, hint, error)}${error ? raw(' aria-invalid="true"') : ""}${raw(limit)}${required ? raw(" required") : ""}>${value}</textarea>
      ${words || chars ? html`<p class="count" data-count-for="${id}">${words ? `${words} words at most` : `${chars} characters at most`}</p>` : ""}`,
  });
}

export function selectField({ name, label: lbl, options, value, hint, error, optional }) {
  const id = nid(name);
  return fieldShell({
    id, label: lbl, hint, error, optional,
    children: html`<select class="input select" id="${id}" name="${name}"${describedBy(id, hint, error)}>${Object.entries(options).map(([k, v]) => html`<option value="${k}" ${String(k) === String(value) ? raw("selected") : ""}>${v}</option>`)}</select>`,
  });
}

/**
 * A fieldset of radios or checkboxes drawn as chips.
 * `hints` is an optional map of option key to one muted line drawn under that option; the line is tied to its input with aria-describedby.
 * Without `hints` the markup is the plain chip row every other caller gets.
 */
export function choiceGroup({ name, legend, options, value, type = "radio", hint, error, tone = "", cls = "", hints = null }) {
  const id = nid(name);
  const sel = new Set((Array.isArray(value) ? value : [value]).map(String));
  const chip = (k, v, hid) => html`<label class="choice ${tone}"><input type="${type}" name="${name}" value="${k}" ${sel.has(String(k)) ? raw("checked") : ""}${hid ? raw(` aria-describedby="${hid}"`) : ""}><span>${v}</span></label>`;
  const item = ([k, v], i) => {
    const text = hints && hints[k];
    if (!text) return chip(k, v, "");
    const hid = `${id}-o${i}-hint`;
    return html`<div class="choice-item">${chip(k, v, hid)}<p class="choice-hint" id="${hid}">${text}</p></div>`;
  };
  return html`<fieldset class="choices ${cls} ${error ? "has-error" : ""}"${describedBy(id, hint, error)}>
    <legend class="label">${legend}</legend>
    ${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ""}
    <div class="choice-row">${Object.entries(options).map(item)}</div>
    ${error ? html`<p class="error" id="${id}-err">${icon("flag")}<span>${error}</span></p>` : ""}
  </fieldset>`;
}

export function checkField({ name, label: lbl, checked, hint }) {
  const id = nid(name);
  return html`<div class="field field-check"><label class="check" for="${id}"><input id="${id}" type="checkbox" name="${name}" value="1" ${checked ? raw("checked") : ""}${hint ? raw(` aria-describedby="${id}-hint"`) : ""}><span>${lbl}</span></label>${hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : ""}</div>`;
}

export const genreOptions = () => Object.fromEntries(GENRES.map((g) => [g, g]));

export function errorSummary(errors) {
  const items = Object.values(errors || {});
  if (!items.length) return "";
  return html`<div class="error-summary" role="alert" tabindex="-1" data-focus-me><h2 class="error-title">Please fix a few things</h2><ul>${items.slice(0, 8).map((e) => html`<li>${e}</li>`)}</ul></div>`;
}

/** The Turnstile widget for a form, or nothing when Turnstile is off. The page must also pass turnstile: true to page(). */
export const turnstileWidget = (ctx, action, needs) =>
  turnstileOn(ctx.env)
    ? html`<div class="cf-turnstile" data-sitekey="${ctx.env.TURNSTILE_SITE_KEY}" data-action="${action}" data-theme="light" data-size="flexible"></div>
        <noscript><p class="small muted">${needs} needs JavaScript turned on, so we can check you are a person.</p></noscript>`
    : "";

export const csrfInput = (ctx) => html`<input type="hidden" name="_csrf" value="${ctx.session?.csrf || ""}">`;

export function pagination(base, page, pages) {
  if (pages <= 1) return "";
  const u = (p) => {
    const q = new URLSearchParams(base);
    q.set("page", String(p));
    return "?" + q.toString();
  };
  return html`<nav class="pager" aria-label="Pages">${page > 1 ? html`<a class="btn btn-ghost" href="${u(page - 1)}" rel="prev">Previous</a>` : ""}<span class="pager-now">Page ${page} of ${pages}</span>${page < pages ? html`<a class="btn btn-ghost" href="${u(page + 1)}" rel="next">Next</a>` : ""}</nav>`;
}

/**
 * An empty list, on a sand band: what happened (title), why and what next (text), and one button (`action`, one <a class="btn btn-primary">).
 * `size: "small"` is the compact band for a short list inside a record page (smaller padding, an h3 title); it is still sand with one button.
 * `attrs` is an optional fixed attribute string for the band, such as "data-blocked-empty" (never built from user input).
 */
export function emptyState({ title, text, action, attrs = "", size = "" }) {
  const small = size === "small";
  const tag = small ? "h3" : "h2";
  return html`<div class="empty${small ? " empty-sm" : ""}"${attrs ? raw(" " + attrs) : ""}>${raw(`<${tag} class="empty-title">`)}${title}${raw(`</${tag}>`)}<p>${text}</p>${action ? html`<p class="empty-action">${action}</p>` : ""}</div>`;
}

export { LINEUPS, SET_LENGTHS, ARTIST_PAY, VENUE_PAY };
