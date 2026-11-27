import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { resolvePlace } from "../lib/geo.js";
import { nowIso, today } from "../lib/dates.js";
import { computeAlerts } from "../lib/alerts.js";
import { GENRE_SET, TRAVEL, MEDIUMS, LINEUPS, SET_LENGTHS, ORIGINALS, ARTIST_PAY, PA, ACCENTS, VENUE_TYPES, CAPACITY, FORMATS, SOUND, OFFERS, VENUE_PAY, ALERT_RADII } from "../lib/options.js";
import { artistBySlug, venueBySlug, ownedArtist, ownedVenue, upcomingStopsForArtist, isVisible, tourById, stopsForTour, artistPublicById } from "../lib/queries.js";
import { notFound } from "../views/layout.js";
import { savedFor } from "../lib/saves.js";
import { artistProfile, venueProfile, tourPage } from "../views/profile.js";
import { artistEditor, venueEditor, artistValuesFromRow, venueValuesFromRow, artistDefaults, venueDefaults } from "../views/forms.js";
import { ARTIST_TABS, VENUE_TABS, hasTab, tabUrl } from "../lib/tabs.js";
import { mutation, requireUser, saveImage, deleteImage, uniqueSlug, idParam, halt } from "./util.js";

/** Mark the member onboarded, once: signing in then goes to the dashboard instead of /welcome. */
export async function markOnboarded(env, userId) {
  await env.DB.prepare(`UPDATE users SET onboarded_at = COALESCE(onboarded_at, ?) WHERE id = ?`).bind(nowIso(), userId).run();
}

export const PROFILE_CAP = 5; // artist profiles and venue profiles, each, per user

export const capMessage = (kind) => `You can have up to ${PROFILE_CAP} ${kind} profiles. Hide or delete one you no longer use to make room.`;

export async function atCap(env, table, userId) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(userId).first();
  return (r?.n || 0) >= PROFILE_CAP;
}

// ---------- public pages ----------
export async function artistPage(ctx) {
  const a = await artistBySlug(ctx.env, ctx.params.slug);
  if (!a) return notFound(ctx);
  const owner = !!ctx.user && ctx.user.id === a.user_id;
  if (!isVisible(a) && !owner) return notFound(ctx);
  const stops = await upcomingStopsForArtist(ctx.env, a.id);
  return artistProfile(ctx, a, { stops: isVisible(a) || owner ? stops : [], owner, saved: await savedFor(ctx, { artists: [a] }) });
}

export async function venuePage(ctx) {
  const v = await venueBySlug(ctx.env, ctx.params.slug);
  if (!v) return notFound(ctx);
  const owner = !!ctx.user && ctx.user.id === v.user_id;
  if (!isVisible(v) && !owner) return notFound(ctx);
  return venueProfile(ctx, v, { owner, saved: await savedFor(ctx, { venues: [v] }) });
}

export async function tourViewPage(ctx) {
  const id = idParam(ctx.params.id);
  const tour = id && (await tourById(ctx.env, id));
  if (!tour) return notFound(ctx);
  const artist = await artistPublicById(ctx.env, tour.artist_id);
  const owner = !!ctx.user && !!artist && ctx.user.id === artist.user_id;
  const live = tour.status === "live" && !tour.admin_hidden && isVisible(artist);
  if (!live && !owner) return notFound(ctx);
  const t0 = today();
  const stops = (await stopsForTour(ctx.env, tour.id)).filter((s) => owner || s.date_to >= t0);
  return tourPage(ctx, { tour, artist, stops, owner });
}

// ---------- the editors: one tab at a time ----------
// Each tab has one reader. It validates only its own fields and returns only its own columns, so saving a tab can never touch
// another tab's data. Column names are fixed in this file (never from a request), so building the UPDATE from them is safe.

export const ARTIST_READ = {
  async basics(ctx, f) {
    const name = f.text("name", { label: "your name", min: 2, max: 80, required: true });
    const placeText = f.text("place", { label: "a home town", required: true, max: 100 });
    const place = placeText ? await resolvePlace(ctx.env, placeText) : null;
    if (placeText && !place) f.fail("place", "We could not find that town. Type it and pick from the list, like Burlington, VT.");
    const genres = f.multi("genres", GENRE_SET, { min: 1, max: 5, label: "genre" });
    const bio = f.words("bio", { label: "your bio", max: 200, required: true });
    const accent = f.choice("accent", ACCENTS, "clay");
    const status = f.choice("status", { active: 1, hidden: 1 }, "active");
    return { name, ...(place ? { place_id: place.id } : {}), genres: JSON.stringify(genres), bio, accent, status };
  },
  async music(ctx, f) {
    const medium = f.choice("medium", MEDIUMS) || "music";
    const lineup = f.choice("lineup", LINEUPS, "solo");
    const set_length = f.choice("set_length", SET_LENGTHS, "60");
    const originals = f.choice("originals", ORIGINALS, "originals");
    const embeds = f.embeds();
    const website = f.url("website", { label: "Your website" });
    const social = f.url("social", { label: "Your social link" });
    return { medium, lineup, set_length, originals, embeds: JSON.stringify(embeds), website, social };
  },
  async shows(ctx, f) {
    const payment = f.choice("payment", ARTIST_PAY, "tips");
    let payment_min = f.int("payment_min", { min: 0, max: 5000, label: "the guarantee" });
    if (payment !== "guarantee") payment_min = null;
    const travel_radius = Number(f.choice("travel_radius", TRAVEL, "50"));
    const needs_pa = f.choice("needs_pa", PA, "own");
    return { payment, payment_min, travel_radius, needs_pa, needs_power: f.bool("needs_power"), needs_stay: f.bool("needs_stay"), all_ages: f.bool("all_ages") };
  },
  async contact(ctx, f) {
    const c = f.contact();
    return { contact_method: c.method, contact_value: c.value };
  },
};

export const VENUE_READ = {
  async basics(ctx, f) {
    const name = f.text("name", { label: "the name of your space", min: 2, max: 80, required: true });
    const placeText = f.text("place", { label: "a town", required: true, max: 100 });
    const place = placeText ? await resolvePlace(ctx.env, placeText) : null;
    if (placeText && !place) f.fail("place", "We could not find that town. Type it and pick from the list, like Burlington, VT.");
    const description = f.words("description", { label: "your description", max: 200, required: true });
    const status = f.choice("status", { active: 1, hidden: 1 }, "active");
    return { name, ...(place ? { place_id: place.id } : {}), description, status };
  },
  async space(ctx, f) {
    const type = f.choice("type", VENUE_TYPES, "living_room");
    const capacity = f.choice("capacity", CAPACITY, "10-20");
    const sound = f.choice("sound", SOUND, "acoustic");
    const offers = f.multi("offers", OFFERS);
    const access_note = f.text("access_note", { label: "the access note", max: 200 });
    const private_address = f.text("private_address", { label: "the address", max: 200 });
    return { type, capacity, sound, offers: JSON.stringify(offers), access_note, private_address };
  },
  async shows(ctx, f) {
    const genres = f.multi("genres", GENRE_SET, { max: 8, label: "genre" });
    const formats = f.multi("formats", FORMATS);
    const payment = f.choice("payment", VENUE_PAY, "tips");
    return { genres: JSON.stringify(genres), formats: JSON.stringify(formats), payment, all_ages: f.bool("all_ages") };
  },
  async contact(ctx, f) {
    const c = f.contact();
    return { contact_method: c.method, contact_value: c.value };
  },
  async alerts(ctx, f) {
    const alerts_on = f.bool("alerts_on");
    const alert_radius = Number(f.choice("alert_radius", Object.fromEntries(ALERT_RADII.map((r) => [r, 1])), "50"));
    const alert_genres = f.multi("alert_genres", GENRE_SET, { max: 24 });
    return { alerts_on, alert_radius, alert_genres: JSON.stringify(alert_genres), alerts_paused: f.bool("alerts_paused") };
  },
};

// A form that comes without a tab name (an old client, or a new profile) carries whichever tabs have one of these fields.
const ARTIST_MARK = {
  basics: ["name", "place", "bio"],
  music: ["medium", "lineup", "set_length", "originals", "embed1", "embed2", "embed3", "website", "social"],
  shows: ["payment", "travel_radius", "needs_pa"],
  contact: ["contact_method", "contact_value"],
};
const VENUE_MARK = {
  basics: ["name", "place", "description"],
  space: ["type", "capacity", "sound", "access_note", "private_address"],
  shows: ["payment", "formats"],
  contact: ["contact_method", "contact_value"],
  alerts: ["alert_radius", "alerts_on"],
};

const presentTabs = (form, marks) => Object.keys(marks).filter((t) => marks[t].some((k) => form.get(k) !== null));

/** Read the named tabs from a form. Returns the Fields (errors and values), the columns, and the first tab with an error. */
async function readTabs(ctx, form, readers, tabs) {
  const f = new Fields(form);
  const cols = {};
  let failTab = null;
  for (const t of tabs) {
    Object.assign(cols, await readers[t](ctx, f));
    if (!f.ok && !failTab) failTab = t;
  }
  return { f, cols, failTab };
}

/** The columns a tab gets on a brand-new profile when its form was not part of the request. */
export async function defaultCols(ctx, readers, tab, defaults) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(defaults)) {
    if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
    else if (v !== "" && v != null) fd.append(k, v);
  }
  fd.set("contact_value", ctx.user.email); // the account address, until they pick another on the Contact tab
  return readers[tab](ctx, new Fields(fd));
}

export async function updateCols(ctx, table, id, cols) {
  const keys = Object.keys(cols);
  await ctx.env.DB.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(", ")}, updated_at=? WHERE id = ? AND user_id = ?`)
    .bind(...keys.map((k) => cols[k]), nowIso(), id, ctx.user.id).run();
}

/** Insert a profile from its columns. One statement checks the cap and inserts, so parallel requests cannot slip past it. */
export async function insertProfile(ctx, table, slug, cols) {
  const keys = ["user_id", "slug", ...Object.keys(cols), "created_at", "updated_at"];
  const now = nowIso();
  return ctx.env.DB.prepare(`INSERT INTO ${table} (${keys.join(", ")}) SELECT ${keys.map(() => "?").join(",")} WHERE (SELECT COUNT(*) FROM ${table} WHERE user_id = ?) < ?`)
    .bind(ctx.user.id, slug, ...Object.values(cols), now, now, ctx.user.id, PROFILE_CAP).run();
}

/** The photo part of the Basics tab. Returns {error}, or {imageId, oldImage} when the photo changes, or {}. */
export async function readPhoto(ctx, form, row) {
  const img = await saveImage(ctx.env, ctx.user.id, form.get("photo"));
  if (img.error) return { error: img.error };
  if (img.imageId) return { imageId: img.imageId, oldImage: row?.image_id || null };
  if (row && form.get("remove_photo")) return { imageId: null, oldImage: row.image_id };
  return {};
}

// ---------- artist editor ----------
export async function artistNewPage(ctx) {
  requireUser(ctx);
  const then = ctx.url.searchParams.get("then") === "venue" ? "venue" : "";
  return artistEditor(ctx, { row: null, values: artistDefaults(), then });
}

export async function artistCreate(ctx) {
  const form = await mutation(ctx);
  const then = form.get("then") === "venue" ? "venue" : "";
  // A new profile saves Basics first. Any other tab's fields that arrive with it (an old client) are kept; the rest take their defaults.
  const sent = new Set(["basics", ...presentTabs(form, ARTIST_MARK)]);
  const { f, cols } = await readTabs(ctx, form, ARTIST_READ, Object.keys(ARTIST_TABS).filter((t) => sent.has(t)));
  for (const t of Object.keys(ARTIST_TABS)) if (!sent.has(t)) Object.assign(cols, await defaultCols(ctx, ARTIST_READ, t, artistDefaults()));
  let imageId = null;
  if (f.ok && (await atCap(ctx.env, "artists", ctx.user.id))) f.fail("limit", capMessage("artist"));
  if (f.ok) {
    const ph = await readPhoto(ctx, form, null);
    if (ph.error) f.fail("photo", ph.error);
    else imageId = ph.imageId || null;
  }
  if (!f.ok) return artistEditor(ctx, { row: null, values: f.values, errors: f.errors, then });
  const slug = await uniqueSlug(ctx.env, "artists", cols.name);
  const res = await insertProfile(ctx, "artists", slug, { ...cols, image_id: imageId });
  if (!res.meta.changes) {
    await deleteImage(ctx.env, imageId);
    return artistEditor(ctx, { row: null, values: f.values, errors: { limit: capMessage("artist") }, then });
  }
  await markOnboarded(ctx.env, ctx.user.id); // a member who makes a live profile in the full editor is past onboarding too
  if (then === "venue") return redirect("/dashboard/venues/new?notice=created");
  return redirect(`${tabUrl("artist", res.meta.last_row_id, "music")}&notice=created`);
}

export async function artistEditPage(ctx) {
  requireUser(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  const tab = ctx.url.searchParams.get("tab") || "basics";
  if (!hasTab("artist", tab)) return notFound(ctx);
  return artistEditor(ctx, { row: a, values: artistValuesFromRow(a), tab });
}

export const artistSaveTab = (ctx) => saveArtist(ctx, ctx.params.tab);
export const artistUpdate = (ctx) => saveArtist(ctx, null);

/** Save one tab (tab given), or, for the old single form, every tab the request carries (tab null). Never touches a tab it did not read. */
async function saveArtist(ctx, tab) {
  const form = await mutation(ctx);
  if (tab !== null && !hasTab("artist", tab)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  const tabs = tab ? [tab] : presentTabs(form, ARTIST_MARK);
  if (!tabs.length) return redirect(tabUrl("artist", a.id));
  const { f, cols, failTab } = await readTabs(ctx, form, ARTIST_READ, tabs);
  let oldImage = null;
  if (f.ok && tabs.includes("basics")) {
    const ph = await readPhoto(ctx, form, a);
    if (ph.error) f.fail("photo", ph.error);
    else if ("imageId" in ph) (cols.image_id = ph.imageId), (oldImage = ph.oldImage);
  }
  if (!f.ok) return artistEditor(ctx, { row: a, values: { ...artistValuesFromRow(a), ...f.values }, errors: f.errors, tab: failTab || (f.errors.photo ? "basics" : tabs[0]) });
  if (a.status === "draft") delete cols.status; // only the onboarding safety step publishes a draft
  await updateCols(ctx, "artists", a.id, cols);
  if (oldImage) await deleteImage(ctx.env, oldImage);
  await computeAlerts(ctx.env, { artistId: a.id });
  if (tab === null) return redirect(`/dashboard?profile=a:${a.id}&notice=saved`);
  return redirect(`${tabUrl("artist", a.id, tab)}${tab === "basics" ? "?" : "&"}notice=saved`);
}

export async function artistDelete(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  if (!form.get("confirm")) return redirect(`/dashboard/artists/${a.id}/edit`);
  // Hellos are never deleted (they count toward the daily cap and may be evidence). Open ones close; accepted ones stay on record.
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(`UPDATE hellos SET status = 'withdrawn', responded_at = ?2 WHERE status = 'pending' AND ((from_type='artist' AND from_id=?1) OR (to_type='artist' AND to_id=?1))`).bind(a.id, nowIso()),
    ctx.env.DB.prepare(`DELETE FROM artists WHERE id = ? AND user_id = ?`).bind(a.id, ctx.user.id),
    // Saves have no foreign key to a profile: drop the rows so a reused id can never show up in someone's list.
    ctx.env.DB.prepare(`DELETE FROM saves WHERE target_type = 'artist' AND target_id = ?1 AND NOT EXISTS (SELECT 1 FROM artists WHERE id = ?1)`).bind(a.id),
  ]);
  await deleteImage(ctx.env, a.image_id);
  return redirect("/dashboard?notice=deleted");
}

export async function artistHide(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  if (a.status === "draft") return redirect(`/welcome/artist/${a.id}/safety`); // a draft is published by the safety step, never here
  const status = form.get("status") === "active" ? "active" : "hidden";
  await ctx.env.DB.prepare(`UPDATE artists SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(status, nowIso(), a.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { artistId: a.id });
  return redirect(`/dashboard?profile=a:${a.id}&notice=${status === "active" ? "shown" : "hidden"}`);
}

// ---------- venue editor ----------
export async function venueNewPage(ctx) {
  requireUser(ctx);
  return venueEditor(ctx, { row: null, values: venueDefaults() });
}

export async function venueCreate(ctx) {
  const form = await mutation(ctx);
  const sent = new Set(["basics", ...presentTabs(form, VENUE_MARK)]);
  const { f, cols } = await readTabs(ctx, form, VENUE_READ, Object.keys(VENUE_TABS).filter((t) => sent.has(t)));
  for (const t of Object.keys(VENUE_TABS)) if (!sent.has(t)) Object.assign(cols, await defaultCols(ctx, VENUE_READ, t, venueDefaults()));
  let imageId = null;
  if (f.ok && (await atCap(ctx.env, "venues", ctx.user.id))) f.fail("limit", capMessage("venue"));
  if (f.ok) {
    const ph = await readPhoto(ctx, form, null);
    if (ph.error) f.fail("photo", ph.error);
    else imageId = ph.imageId || null;
  }
  if (!f.ok) return venueEditor(ctx, { row: null, values: f.values, errors: f.errors });
  const slug = await uniqueSlug(ctx.env, "venues", cols.name);
  cols.alerts_paused = 0; // a new venue is never paused
  const res = await insertProfile(ctx, "venues", slug, { ...cols, image_id: imageId });
  if (!res.meta.changes) {
    await deleteImage(ctx.env, imageId);
    return venueEditor(ctx, { row: null, values: f.values, errors: { limit: capMessage("venue") } });
  }
  const vid = res.meta.last_row_id;
  await markOnboarded(ctx.env, ctx.user.id);
  if (cols.alerts_on) await computeAlerts(ctx.env, { venueId: vid });
  return redirect(`${tabUrl("venue", vid, "space")}&notice=created`);
}

export async function venueEditPage(ctx) {
  requireUser(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const tab = ctx.url.searchParams.get("tab") || "basics";
  if (!hasTab("venue", tab)) return notFound(ctx);
  return venueEditor(ctx, { row: v, values: venueValuesFromRow(v), tab });
}

export const venueSaveTab = (ctx) => saveVenue(ctx, ctx.params.tab);
export const venueUpdate = (ctx) => saveVenue(ctx, null);

async function saveVenue(ctx, tab) {
  const form = await mutation(ctx);
  if (tab !== null && !hasTab("venue", tab)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const tabs = tab ? [tab] : presentTabs(form, VENUE_MARK);
  if (!tabs.length) return redirect(tabUrl("venue", v.id));
  const { f, cols, failTab } = await readTabs(ctx, form, VENUE_READ, tabs);
  let oldImage = null;
  if (f.ok && tabs.includes("basics")) {
    const ph = await readPhoto(ctx, form, v);
    if (ph.error) f.fail("photo", ph.error);
    else if ("imageId" in ph) (cols.image_id = ph.imageId), (oldImage = ph.oldImage);
  }
  if (!f.ok) return venueEditor(ctx, { row: v, values: { ...venueValuesFromRow(v), ...f.values }, errors: f.errors, tab: failTab || (f.errors.photo ? "basics" : tabs[0]) });
  if (v.status === "draft") delete cols.status; // only the onboarding safety step publishes a draft
  await updateCols(ctx, "venues", v.id, cols);
  if (oldImage) await deleteImage(ctx.env, oldImage);
  // Recompute whatever changed: alerts toggled, place, radius, genre filter, pause or visibility.
  await computeAlerts(ctx.env, { venueId: v.id });
  if (tab === null) return redirect(`/dashboard?profile=v:${v.id}&notice=saved`);
  return redirect(`${tabUrl("venue", v.id, tab)}${tab === "basics" ? "?" : "&"}notice=saved`);
}

export async function venueDelete(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  if (!form.get("confirm")) return redirect(`/dashboard/venues/${v.id}/edit`);
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(`UPDATE hellos SET status = 'withdrawn', responded_at = ?2 WHERE status = 'pending' AND ((from_type='venue' AND from_id=?1) OR (to_type='venue' AND to_id=?1))`).bind(v.id, nowIso()),
    ctx.env.DB.prepare(`DELETE FROM venues WHERE id = ? AND user_id = ?`).bind(v.id, ctx.user.id),
    ctx.env.DB.prepare(`DELETE FROM saves WHERE target_type = 'venue' AND target_id = ?1 AND NOT EXISTS (SELECT 1 FROM venues WHERE id = ?1)`).bind(v.id),
  ]);
  await deleteImage(ctx.env, v.image_id);
  return redirect("/dashboard?notice=deleted");
}

export async function venueHide(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  if (v.status === "draft") return redirect(`/welcome/venue/${v.id}/safety`); // a draft is published by the safety step, never here
  const status = form.get("status") === "active" ? "active" : "hidden";
  await ctx.env.DB.prepare(`UPDATE venues SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(status, nowIso(), v.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/dashboard?profile=v:${v.id}&notice=${status === "active" ? "shown" : "hidden"}`);
}
