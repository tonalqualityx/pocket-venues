import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { resolvePlace } from "../lib/geo.js";
import { nowIso, today } from "../lib/dates.js";
import { computeAlerts } from "../lib/alerts.js";
import { LINEUPS, SET_LENGTHS, ARTIST_PAY, DRAW, TOUR_NEEDS } from "../lib/options.js";
import { myArtists, ownedArtist, shape, stopsForTour } from "../lib/queries.js";
import { notFound } from "../views/layout.js";
import { tourEditor } from "../views/forms.js";
import { mutation, requireUser, idParam, halt } from "./util.js";

const MAX_STOPS = 30;

async function ownedTour(env, id, userId) {
  const t = await env.DB.prepare(`SELECT t.* FROM tours t JOIN artists a ON a.id = t.artist_id WHERE t.id = ? AND a.user_id = ?`).bind(id, userId).first();
  return shape(t);
}

const tourValues = (t) => ({ artist: String(t.artist_id), title: t.title, notes: t.notes, draw: t.draw, ask_lineup: t.ask_lineup, ask_set_length: String(t.ask_set_length), ask_pay: t.ask_pay, needs: t.needs, status: t.status });

export async function tourNewPage(ctx) {
  requireUser(ctx);
  const artists = await myArtists(ctx.env, ctx.user.id);
  if (!artists.length) halt(redirect("/dashboard/artists/new"));
  const want = idParam(ctx.url.searchParams.get("artist"));
  const artist = artists.find((a) => a.id === want) || artists[0];
  const values = { artist: String(artist.id), title: "", notes: "", draw: "unsure", ask_lineup: artist.lineup, ask_set_length: String(artist.set_length), ask_pay: artist.payment, needs: [], status: "live" };
  return tourEditor(ctx, { row: null, values, stops: [], artists, artist });
}

function readStopRows(f, form) {
  const n = Math.min(Math.max(parseInt(form.get("nstops"), 10) || 4, 1), 40);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const get = (k) => f.get(`s${i}_${k}`);
    const r = { i, id: idParam(get("id")), place: get("place"), from: get("from"), to: get("to"), flex: !!form.get(`s${i}_flex`) };
    if (!r.place && !r.from && !r.to && !r.id) continue;
    rows.push(r);
  }
  return { n, rows };
}

async function parseTour(ctx, form, existingStopIds = new Set()) {
  const f = new Fields(form);
  const title = f.text("title", { label: "a tour name", min: 2, max: 80, required: true });
  const notes = f.text("notes", { label: "the notes", max: 500, multiline: true });
  const draw = f.choice("draw", DRAW, "unsure");
  const ask_lineup = f.choice("ask_lineup", LINEUPS, "solo");
  const ask_set_length = f.choice("ask_set_length", SET_LENGTHS, "60");
  const ask_pay = f.choice("ask_pay", ARTIST_PAY, "tips");
  const needs = f.multi("needs", TOUR_NEEDS);
  const status = f.choice("status", { live: 1, hidden: 1 }, "live");
  const { n, rows } = readStopRows(f, form);
  const t0 = today();
  const stops = [];
  for (const r of rows) {
    const k = (x) => `s${r.i}_${x}`;
    const place = r.place ? await resolvePlace(ctx.env, r.place) : null;
    if (!r.place) f.fail(k("place"), `Stop ${r.i + 1} needs a town.`);
    else if (!place) f.fail(k("place"), `Stop ${r.i + 1}: we could not find that town. Pick from the list.`);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(r.from) ? r.from : null;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(r.to) ? r.to : from;
    if (!from) f.fail(k("from"), `Stop ${r.i + 1} needs a start date.`);
    else if (to < from) f.fail(k("to"), `Stop ${r.i + 1}: the end date is before the start date.`);
    else if (to < t0 && !(r.id && existingStopIds.has(r.id))) f.fail(k("from"), `Stop ${r.i + 1}: that date has passed.`);
    stops.push({ ...r, placeRow: place, from, to });
  }
  if (stops.length < 2) f.fail("stops", "Add at least two stops. A tour needs somewhere to start and somewhere to go.");
  if (stops.length > MAX_STOPS) f.fail("stops", `A tour can have up to ${MAX_STOPS} stops.`);
  return { f, n, stops, row: { title, notes, draw, ask_lineup, ask_set_length, ask_pay, needs: JSON.stringify(needs), status } };
}

const stopViews = (stops) => stops.map((s) => ({ id: s.id, place: s.place, from: s.from || s.rawFrom, to: s.to, flex: s.flex }));
const rawStopViews = (rows) => rows.map((r) => ({ id: r.id, place: r.place, from: r.from, to: r.to, flex: r.flex }));

export async function tourCreate(ctx) {
  const form = await mutation(ctx);
  const aid = idParam(form.get("artist"));
  const artist = aid && (await ownedArtist(ctx.env, aid, ctx.user.id));
  if (!artist) return notFound(ctx);
  const { f, n, stops, row } = await parseTour(ctx, form);
  if (!f.ok) {
    const artists = await myArtists(ctx.env, ctx.user.id);
    return tourEditor(ctx, { row: null, values: { ...f.values, artist: String(artist.id), needs: f.values.needs || [] }, stops: rawStopViews(readStopRows(f, form).rows), artists, artist, errors: f.errors, rows: n });
  }
  const now = nowIso();
  const res = await ctx.env.DB.prepare(
    `INSERT INTO tours (artist_id, title, notes, draw, ask_lineup, ask_set_length, ask_pay, needs, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(artist.id, row.title, row.notes, row.draw, row.ask_lineup, row.ask_set_length, row.ask_pay, row.needs, row.status, now, now).run();
  const tid = res.meta.last_row_id;
  await ctx.env.DB.batch(stops.map((s, i) => ctx.env.DB.prepare(`INSERT INTO tour_stops (tour_id, place_id, date_from, date_to, flexible, position) VALUES (?,?,?,?,?,?)`).bind(tid, s.placeRow.id, s.from, s.to, s.flex ? 1 : 0, i)));
  await computeAlerts(ctx.env, { tourId: tid });
  if (form.get("more")) return redirect(`/dashboard/tours/${tid}/edit?rows=${stops.length + 3}&notice=tour_saved`);
  return redirect(`/dashboard?profile=a:${artist.id}&notice=tour_saved`);
}

export async function tourEditPage(ctx) {
  requireUser(ctx);
  const id = idParam(ctx.params.id);
  const t = id && (await ownedTour(ctx.env, id, ctx.user.id));
  if (!t) return notFound(ctx);
  const artist = await ownedArtist(ctx.env, t.artist_id, ctx.user.id);
  const stops = (await stopsForTour(ctx.env, t.id)).map((s) => ({ id: s.id, place: `${s.place_name}, ${s.place_state}`, from: s.date_from, to: s.date_to, flex: !!s.flexible }));
  const rows = Math.min(Math.max(parseInt(ctx.url.searchParams.get("rows"), 10) || 0, stops.length + 1, 4), 40);
  return tourEditor(ctx, { row: t, values: tourValues(t), stops, artists: [artist], artist, rows });
}

export async function tourUpdate(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const t = id && (await ownedTour(ctx.env, id, ctx.user.id));
  if (!t) return notFound(ctx);
  const artist = await ownedArtist(ctx.env, t.artist_id, ctx.user.id);
  const existing = await stopsForTour(ctx.env, t.id);
  const existingMap = new Map(existing.map((s) => [s.id, s]));
  const { f, n, stops, row } = await parseTour(ctx, form, new Set(existingMap.keys()));
  if (!f.ok) {
    return tourEditor(ctx, { row: t, values: { ...f.values, artist: String(artist.id), needs: f.values.needs || [] }, stops: rawStopViews(readStopRows(f, form).rows), artists: [artist], artist, errors: f.errors, rows: n });
  }
  const keep = new Set();
  const stmts = [
    ctx.env.DB.prepare(`UPDATE tours SET title=?, notes=?, draw=?, ask_lineup=?, ask_set_length=?, ask_pay=?, needs=?, status=?, updated_at=? WHERE id = ?`)
      .bind(row.title, row.notes, row.draw, row.ask_lineup, row.ask_set_length, row.ask_pay, row.needs, row.status, nowIso(), t.id),
  ];
  stops.forEach((s, i) => {
    const old = s.id && existingMap.get(s.id);
    if (old) {
      keep.add(old.id);
      const changed = old.place_id !== s.placeRow.id || old.date_from !== s.from || old.date_to !== s.to;
      stmts.push(ctx.env.DB.prepare(`UPDATE tour_stops SET place_id=?, date_from=?, date_to=?, flexible=?, position=? WHERE id = ? AND tour_id = ?`).bind(s.placeRow.id, s.from, s.to, s.flex ? 1 : 0, i, old.id, t.id));
      if (changed) stmts.push(ctx.env.DB.prepare(`DELETE FROM tour_alerts WHERE stop_id = ?`).bind(old.id));
    } else {
      stmts.push(ctx.env.DB.prepare(`INSERT INTO tour_stops (tour_id, place_id, date_from, date_to, flexible, position) VALUES (?,?,?,?,?,?)`).bind(t.id, s.placeRow.id, s.from, s.to, s.flex ? 1 : 0, i));
    }
  });
  for (const old of existing) if (!keep.has(old.id)) stmts.push(ctx.env.DB.prepare(`DELETE FROM tour_stops WHERE id = ? AND tour_id = ?`).bind(old.id, t.id));
  await ctx.env.DB.batch(stmts);
  await computeAlerts(ctx.env, { tourId: t.id });
  if (form.get("more")) return redirect(`/dashboard/tours/${t.id}/edit?rows=${stops.length + 3}&notice=tour_saved`);
  return redirect(`/dashboard?profile=a:${artist.id}&notice=tour_saved`);
}

export async function tourDelete(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const t = id && (await ownedTour(ctx.env, id, ctx.user.id));
  if (!t) return notFound(ctx);
  if (!form.get("confirm")) return redirect(`/dashboard/tours/${t.id}/edit`);
  await ctx.env.DB.prepare(`DELETE FROM tours WHERE id = ?`).bind(t.id).run();
  return redirect(`/dashboard?profile=a:${t.artist_id}&notice=deleted`);
}

export async function tourHide(ctx) {
  const form = await mutation(ctx);
  const id = idParam(ctx.params.id);
  const t = id && (await ownedTour(ctx.env, id, ctx.user.id));
  if (!t) return notFound(ctx);
  const status = form.get("status") === "live" ? "live" : "hidden";
  await ctx.env.DB.prepare(`UPDATE tours SET status = ?, updated_at = ? WHERE id = ?`).bind(status, nowIso(), t.id).run();
  if (status === "live") await computeAlerts(ctx.env, { tourId: t.id });
  return redirect(`/dashboard?profile=a:${t.artist_id}&notice=${status === "live" ? "shown" : "hidden"}`);
}
