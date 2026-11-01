import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { resolvePlace } from "../lib/geo.js";
import { nowIso, today } from "../lib/dates.js";
import { computeAlerts } from "../lib/alerts.js";
import { GENRE_SET, TRAVEL, LINEUPS, SET_LENGTHS, ORIGINALS, ARTIST_PAY, PA, ACCENTS, VENUE_TYPES, CAPACITY, FORMATS, SOUND, OFFERS, VENUE_PAY, ALERT_RADII } from "../lib/options.js";
import { artistBySlug, venueBySlug, ownedArtist, ownedVenue, upcomingStopsForArtist, isVisible, tourById, stopsForTour, artistPublicById } from "../lib/queries.js";
import { notFound } from "../views/layout.js";
import { artistProfile, venueProfile, tourPage } from "../views/profile.js";
import { artistEditor, venueEditor, artistValuesFromRow, venueValuesFromRow, artistDefaults, venueDefaults } from "../views/forms.js";
import { mutation, requireUser, saveImage, deleteImage, uniqueSlug, idParam, halt } from "./util.js";

export const PROFILE_CAP = 5; // artist profiles and venue profiles, each, per user

const capMessage = (kind) => `You can have up to ${PROFILE_CAP} ${kind} profiles. Hide or delete one you no longer use to make room.`;

async function atCap(env, table, userId) {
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
  return artistProfile(ctx, a, { stops: isVisible(a) || owner ? stops : [], owner });
}

export async function venuePage(ctx) {
  const v = await venueBySlug(ctx.env, ctx.params.slug);
  if (!v) return notFound(ctx);
  const owner = !!ctx.user && ctx.user.id === v.user_id;
  if (!isVisible(v) && !owner) return notFound(ctx);
  return venueProfile(ctx, v, { owner });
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

// ---------- artist editor ----------
async function readArtist(ctx, form) {
  const f = new Fields(form);
  const name = f.text("name", { label: "your name", min: 2, max: 80, required: true });
  const placeText = f.text("place", { label: "a home town", required: true, max: 100 });
  const place = placeText ? await resolvePlace(ctx.env, placeText) : null;
  if (placeText && !place) f.fail("place", "We could not find that town. Type it and pick from the list, like Burlington, VT.");
  const genres = f.multi("genres", GENRE_SET, { min: 1, max: 5, label: "genre" });
  const bio = f.words("bio", { label: "your bio", max: 200, required: true });
  const lineup = f.choice("lineup", LINEUPS, "solo");
  const set_length = f.choice("set_length", SET_LENGTHS, "60");
  const originals = f.choice("originals", ORIGINALS, "originals");
  const payment = f.choice("payment", ARTIST_PAY, "tips");
  let payment_min = f.int("payment_min", { min: 0, max: 5000, label: "the guarantee" });
  if (payment !== "guarantee") payment_min = null;
  const travel_radius = Number(f.choice("travel_radius", TRAVEL, "50"));
  const needs_pa = f.choice("needs_pa", PA, "own");
  const needs_power = f.bool("needs_power");
  const needs_stay = f.bool("needs_stay");
  const all_ages = f.bool("all_ages");
  const embeds = f.embeds();
  const website = f.url("website", { label: "Your website" });
  const social = f.url("social", { label: "Your social link" });
  const contact = f.contact();
  const accent = f.choice("accent", ACCENTS, "clay");
  const status = f.choice("status", { active: 1, hidden: 1 }, "active");
  return { f, place, row: { name, genres: JSON.stringify(genres), bio, lineup, set_length, originals, payment, payment_min, travel_radius, needs_pa, needs_power, needs_stay, all_ages, embeds: JSON.stringify(embeds), website, social, contact_method: contact.method, contact_value: contact.value, accent, status } };
}

export async function artistNewPage(ctx) {
  requireUser(ctx);
  const then = ctx.url.searchParams.get("then") === "venue" ? "venue" : "";
  return artistEditor(ctx, { row: null, values: artistDefaults(), then });
}

export async function artistCreate(ctx) {
  const form = await mutation(ctx);
  const { f, place, row } = await readArtist(ctx, form);
  const then = form.get("then") === "venue" ? "venue" : "";
  let imageId = null;
  if (f.ok && (await atCap(ctx.env, "artists", ctx.user.id))) f.fail("limit", capMessage("artist"));
  if (f.ok) {
    const img = await saveImage(ctx.env, ctx.user.id, form.get("photo"));
    if (img.error) f.fail("photo", img.error);
    else imageId = img.imageId || null;
  }
  if (!f.ok) return artistEditor(ctx, { row: null, values: f.values, errors: f.errors, then });
  const slug = await uniqueSlug(ctx.env, "artists", row.name);
  const now = nowIso();
  // One statement checks the cap and inserts, so parallel requests cannot slip past it.
  const res = await ctx.env.DB.prepare(
    `INSERT INTO artists (user_id, slug, name, image_id, genres, bio, place_id, travel_radius, lineup, set_length, originals, payment, payment_min, embeds, website, social,
       contact_method, contact_value, accent, needs_power, needs_pa, needs_stay, all_ages, status, created_at, updated_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
     WHERE (SELECT COUNT(*) FROM artists WHERE user_id = ?) < ?`
  ).bind(ctx.user.id, slug, row.name, imageId, row.genres, row.bio, place.id, row.travel_radius, row.lineup, row.set_length, row.originals, row.payment, row.payment_min, row.embeds, row.website, row.social,
    row.contact_method, row.contact_value, row.accent, row.needs_power, row.needs_pa, row.needs_stay, row.all_ages, row.status, now, now, ctx.user.id, PROFILE_CAP).run();
  if (!res.meta.changes) {
    await deleteImage(ctx.env, imageId);
    return artistEditor(ctx, { row: null, values: f.values, errors: { limit: capMessage("artist") }, then });
  }
  if (then === "venue") return redirect("/dashboard/venues/new?notice=created");
  return redirect(`/dashboard?profile=a:${res.meta.last_row_id}&notice=created`);
}

export async function artistEditPage(ctx) {
  requireUser(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  return artistEditor(ctx, { row: a, values: artistValuesFromRow(a) });
}

export async function artistUpdate(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  const { f, place, row } = await readArtist(ctx, form);
  let imageId = a.image_id;
  let oldImage = null;
  if (f.ok) {
    const img = await saveImage(ctx.env, ctx.user.id, form.get("photo"));
    if (img.error) f.fail("photo", img.error);
    else if (img.imageId) (oldImage = a.image_id), (imageId = img.imageId);
    else if (form.get("remove_photo")) (oldImage = a.image_id), (imageId = null);
  }
  if (!f.ok) return artistEditor(ctx, { row: a, values: f.values, errors: f.errors });
  await ctx.env.DB.prepare(
    `UPDATE artists SET name=?, image_id=?, genres=?, bio=?, place_id=?, travel_radius=?, lineup=?, set_length=?, originals=?, payment=?, payment_min=?, embeds=?, website=?, social=?,
       contact_method=?, contact_value=?, accent=?, needs_power=?, needs_pa=?, needs_stay=?, all_ages=?, status=?, updated_at=? WHERE id = ? AND user_id = ?`
  ).bind(row.name, imageId, row.genres, row.bio, place.id, row.travel_radius, row.lineup, row.set_length, row.originals, row.payment, row.payment_min, row.embeds, row.website, row.social,
    row.contact_method, row.contact_value, row.accent, row.needs_power, row.needs_pa, row.needs_stay, row.all_ages, row.status, nowIso(), a.id, ctx.user.id).run();
  if (oldImage) await deleteImage(ctx.env, oldImage);
  await computeAlerts(ctx.env, { artistId: a.id });
  return redirect(`/dashboard?profile=a:${a.id}&notice=saved`);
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
  ]);
  await deleteImage(ctx.env, a.image_id);
  return redirect("/dashboard?notice=deleted");
}

export async function artistHide(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const a = id && (await ownedArtist(ctx.env, id, ctx.user.id));
  if (!a) return notFound(ctx);
  const status = form.get("status") === "active" ? "active" : "hidden";
  await ctx.env.DB.prepare(`UPDATE artists SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(status, nowIso(), a.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { artistId: a.id });
  return redirect(`/dashboard?profile=a:${a.id}&notice=${status === "active" ? "shown" : "hidden"}`);
}

// ---------- venue editor ----------
async function readVenue(ctx, form) {
  const f = new Fields(form);
  const name = f.text("name", { label: "the name of your space", min: 2, max: 80, required: true });
  const type = f.choice("type", VENUE_TYPES, "living_room");
  const capacity = f.choice("capacity", CAPACITY, "10-20");
  const placeText = f.text("place", { label: "a town", required: true, max: 100 });
  const place = placeText ? await resolvePlace(ctx.env, placeText) : null;
  if (placeText && !place) f.fail("place", "We could not find that town. Type it and pick from the list, like Burlington, VT.");
  const description = f.words("description", { label: "your description", max: 200, required: true });
  const genres = f.multi("genres", GENRE_SET, { max: 8, label: "genre" });
  const formats = f.multi("formats", FORMATS);
  const sound = f.choice("sound", SOUND, "acoustic");
  const offers = f.multi("offers", OFFERS);
  const payment = f.choice("payment", VENUE_PAY, "tips");
  const all_ages = f.bool("all_ages");
  const access_note = f.text("access_note", { label: "the access note", max: 200 });
  const private_address = f.text("private_address", { label: "the address", max: 200 });
  const contact = f.contact();
  const alerts_on = f.bool("alerts_on");
  const ar = Number(f.choice("alert_radius", Object.fromEntries(ALERT_RADII.map((r) => [r, 1])), "50"));
  const alert_genres = f.multi("alert_genres", GENRE_SET, { max: 24 });
  const alerts_paused = f.bool("alerts_paused");
  const status = f.choice("status", { active: 1, hidden: 1 }, "active");
  return { f, place, row: { name, type, capacity, description, genres: JSON.stringify(genres), formats: JSON.stringify(formats), sound, offers: JSON.stringify(offers), payment, all_ages, access_note, private_address, contact_method: contact.method, contact_value: contact.value, alerts_on, alert_radius: ar, alert_genres: JSON.stringify(alert_genres), alerts_paused, status } };
}

export async function venueNewPage(ctx) {
  requireUser(ctx);
  return venueEditor(ctx, { row: null, values: venueDefaults() });
}

export async function venueCreate(ctx) {
  const form = await mutation(ctx);
  const { f, place, row } = await readVenue(ctx, form);
  let imageId = null;
  if (f.ok && (await atCap(ctx.env, "venues", ctx.user.id))) f.fail("limit", capMessage("venue"));
  if (f.ok) {
    const img = await saveImage(ctx.env, ctx.user.id, form.get("photo"));
    if (img.error) f.fail("photo", img.error);
    else imageId = img.imageId || null;
  }
  if (!f.ok) return venueEditor(ctx, { row: null, values: f.values, errors: f.errors });
  const slug = await uniqueSlug(ctx.env, "venues", row.name);
  const now = nowIso();
  const res = await ctx.env.DB.prepare(
    `INSERT INTO venues (user_id, slug, name, image_id, type, capacity, description, genres, formats, sound, offers, payment, all_ages, access_note, place_id, private_address,
       contact_method, contact_value, alerts_on, alert_radius, alert_genres, alerts_paused, status, created_at, updated_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
     WHERE (SELECT COUNT(*) FROM venues WHERE user_id = ?) < ?`
  ).bind(ctx.user.id, slug, row.name, imageId, row.type, row.capacity, row.description, row.genres, row.formats, row.sound, row.offers, row.payment, row.all_ages, row.access_note, place.id, row.private_address,
    row.contact_method, row.contact_value, row.alerts_on, row.alert_radius, row.alert_genres, 0, row.status, now, now, ctx.user.id, PROFILE_CAP).run();
  if (!res.meta.changes) {
    await deleteImage(ctx.env, imageId);
    return venueEditor(ctx, { row: null, values: f.values, errors: { limit: capMessage("venue") } });
  }
  const vid = res.meta.last_row_id;
  if (row.alerts_on) await computeAlerts(ctx.env, { venueId: vid });
  return redirect(`/dashboard?profile=v:${vid}&notice=created`);
}

export async function venueEditPage(ctx) {
  requireUser(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  return venueEditor(ctx, { row: v, values: venueValuesFromRow(v) });
}

export async function venueUpdate(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const { f, place, row } = await readVenue(ctx, form);
  let imageId = v.image_id;
  let oldImage = null;
  if (f.ok) {
    const img = await saveImage(ctx.env, ctx.user.id, form.get("photo"));
    if (img.error) f.fail("photo", img.error);
    else if (img.imageId) (oldImage = v.image_id), (imageId = img.imageId);
    else if (form.get("remove_photo")) (oldImage = v.image_id), (imageId = null);
  }
  if (!f.ok) return venueEditor(ctx, { row: v, values: f.values, errors: f.errors });
  await ctx.env.DB.prepare(
    `UPDATE venues SET name=?, image_id=?, type=?, capacity=?, description=?, genres=?, formats=?, sound=?, offers=?, payment=?, all_ages=?, access_note=?, place_id=?, private_address=?,
       contact_method=?, contact_value=?, alerts_on=?, alert_radius=?, alert_genres=?, alerts_paused=?, status=?, updated_at=? WHERE id = ? AND user_id = ?`
  ).bind(row.name, imageId, row.type, row.capacity, row.description, row.genres, row.formats, row.sound, row.offers, row.payment, row.all_ages, row.access_note, place.id, row.private_address,
    row.contact_method, row.contact_value, row.alerts_on, row.alert_radius, row.alert_genres, row.alerts_paused, row.status, nowIso(), v.id, ctx.user.id).run();
  if (oldImage) await deleteImage(ctx.env, oldImage);
  // Recompute whatever changed: alerts toggled, place, radius, genre filter, pause or visibility.
  await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/dashboard?profile=v:${v.id}&notice=saved`);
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
  ]);
  await deleteImage(ctx.env, v.image_id);
  return redirect("/dashboard?notice=deleted");
}

export async function venueHide(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const v = id && (await ownedVenue(ctx.env, id, ctx.user.id));
  if (!v) return notFound(ctx);
  const status = form.get("status") === "active" ? "active" : "hidden";
  await ctx.env.DB.prepare(`UPDATE venues SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`).bind(status, nowIso(), v.id, ctx.user.id).run();
  await computeAlerts(ctx.env, { venueId: v.id });
  return redirect(`/dashboard?profile=v:${v.id}&notice=${status === "active" ? "shown" : "hidden"}`);
}
