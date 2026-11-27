// Saved artists and spaces (plan 6.14): the private /saved page and the POST /save route behind every heart.
// Saving is private. Nothing here writes to notifications, email or alerts, and no save count is shown to anyone.
import { html } from "../lib/html.js";
import { redirect, json } from "../lib/http.js";
import { safeNext } from "../lib/auth.js";
import { savedArtists, savedVenues } from "../lib/queries.js";
import { TARGETS, saveKey, savableTarget, addSave, removeSave } from "../lib/saves.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { artistCard, venueCard, heartButton, pagination, emptyState } from "../views/components.js";
import { mutation, requireUser } from "./util.js";

const PER_PAGE = 24;
const TARGET_VALUE = /^(artist|venue):([1-9]\d{0,11})$/;

/**
 * POST /save. Form fields: _csrf, return (a local path, optional), and exactly one of
 *   save=<type>:<id>    or    remove=<type>:<id>        (type is artist or venue; id is the profile's number)
 * The member is always the session's user, never anything in the request. Saving twice leaves one row.
 * A profile that is not publicly visible (hidden, draft, moderator-hidden, owner suspended) cannot be saved: it answers 404.
 * Removing only ever deletes the member's own row. Answers 303 back to `return` (or /saved), or {saved: boolean} as JSON when asked with Accept: application/json.
 */
export async function savePost(ctx) {
  // No photo ever posts here, so every encoding gets the 64 KB form limit (multipart included).
  const form = await mutation(ctx, { maxBytes: 64 * 1024 });
  const saveVal = form.get("save");
  const removeVal = form.get("remove");
  if ((saveVal === null) === (removeVal === null)) return errorPage(ctx, 400, "We could not read that", "Please go back and try again.");
  const adding = saveVal !== null;
  const m = TARGET_VALUE.exec(String(adding ? saveVal : removeVal));
  if (!m) return notFound(ctx);
  const type = m[1];
  const id = Number(m[2]);
  if (adding) {
    const t = await savableTarget(ctx.env, type, id);
    if (!t) return notFound(ctx);
    if (t.user_id === ctx.user.id) return errorPage(ctx, 400, "That one is yours", "You cannot save your own profile.");
    await addSave(ctx.env, ctx.user.id, type, id);
  } else {
    await removeSave(ctx.env, ctx.user.id, type, id);
  }
  if ((ctx.request.headers.get("Accept") || "").includes("application/json")) return json({ saved: adding });
  return redirect(safeNext(form.get("return")) || "/saved");
}

const TABS = { artists: "Artists", spaces: "Spaces" };

export async function savedPage(ctx) {
  requireUser(ctx);
  const tab = ctx.url.searchParams.get("tab") === "spaces" ? "spaces" : "artists";
  const [artists, venues] = await Promise.all([savedArtists(ctx.env, ctx.user.id), savedVenues(ctx.env, ctx.user.id)]);
  const counts = { artists: artists.length, spaces: venues.length };
  const all = tab === "artists" ? artists : venues;
  const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
  const pg = Math.min(Math.max(1, Number(ctx.url.searchParams.get("page")) | 0 || 1), pages);
  const items = all.slice((pg - 1) * PER_PAGE, pg * PER_PAGE);
  const saved = new Set([...artists.map((a) => saveKey("artist", a.id)), ...venues.map((v) => saveKey("venue", v.id))]);
  const type = tab === "artists" ? "artist" : "venue";
  const card = (x) => (tab === "artists" ? artistCard(x, heartButton(ctx, type, x, saved)) : venueCard(x, heartButton(ctx, type, x, saved)));
  const tabLink = (key) => html`<li><a class="tab" href="/saved${key === "artists" ? "" : `?tab=${key}`}"${tab === key ? html` aria-current="page"` : ""}>${TABS[key]} <span class="tab-num">${counts[key]}</span></a></li>`;
  const empty =
    tab === "artists"
      ? emptyState({ title: "No saved artists yet", text: "Tap the heart on an artist to keep them here. Only you can see this list.", action: html`<a class="btn btn-primary" href="/artists">Find an artist</a>` })
      : emptyState({ title: "No saved spaces yet", text: "Tap the heart on a space to keep it here. Only you can see this list.", action: html`<a class="btn btn-primary" href="/venues">Find a venue</a>` });
  const body = html`<section class="wrap section saved">
    <h1 class="h1">Saved</h1>
    <p class="lead lead-sm">Only you can see this list. Nobody is told when you save someone.</p>
    <nav class="tabs" aria-label="Saved"><ul>${tabLink("artists")}${tabLink("spaces")}</ul></nav>
    ${items.length ? html`<div class="grid">${items.map(card)}</div>${pagination(new URLSearchParams({ tab }), pg, pages)}` : empty}
  </section>`;
  return page(ctx, { title: "Saved", body, noindex: true });
}
