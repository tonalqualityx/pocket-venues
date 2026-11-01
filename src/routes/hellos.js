import { html, raw, safeHref } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { nowIso, addMinutes, fmtRange, isDate, fmtMonthYear } from "../lib/dates.js";
import { label, CONTACT_METHODS, REPORT_REASONS } from "../lib/options.js";
import { myArtists, myVenues, artistBySlug, venueBySlug, isVisible } from "../lib/queries.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { icon, csrfInput, textareaField, textField, selectField, choiceGroup, errorSummary, emptyState, demoBadge, artistMedia, venueMedia } from "../views/components.js";
import { artistArt, venueArt } from "../lib/art.js";
import { mutation, requireUser, idParam, halt } from "./util.js";

export const HELLO_DAILY_CAP = 10;
const NOTE_MIN = 20;
const NOTE_MAX = 800;

async function target(ctx, to) {
  const m = String(to || "").match(/^(a|v):([a-z0-9-]{1,80})$/);
  if (!m) return null;
  const row = m[1] === "a" ? await artistBySlug(ctx.env, m[2]) : await venueBySlug(ctx.env, m[2]);
  if (!row || !isVisible(row)) return null;
  return { type: m[1] === "a" ? "artist" : "venue", short: m[1], row };
}

async function myProfiles(ctx) {
  const [a, v] = await Promise.all([myArtists(ctx.env, ctx.user.id), myVenues(ctx.env, ctx.user.id)]);
  return [...a.map((r) => ({ type: "artist", short: "a", row: r })), ...v.map((r) => ({ type: "venue", short: "v", row: r }))];
}

async function composer(ctx, { t, mine, values, errors = {}, status = 200 }) {
  const opts = Object.fromEntries(mine.map((p) => [`${p.short}:${p.row.id}`, `${p.row.name} (${p.type})`]));
  const media = t.type === "artist" ? artistMedia(t.row) : venueMedia(t.row);
  const body = html`<section class="wrap narrow section">
    <p class="crumbs"><a href="/${t.short === "a" ? "a" : "v"}/${t.row.slug}">${t.row.name}</a> / Say hello</p>
    <h1 class="h2">Say hello to ${t.row.name}</h1>
    <div class="hello-target"><div class="hello-art">${media}</div><p class="muted">${t.row.place_name}, ${t.row.place_state}. Nothing is shared with ${t.row.name} until they say yes.</p></div>
    <form class="stack" method="post" action="/hello/new" novalidate>
      ${csrfInput(ctx)}
      <input type="hidden" name="to" value="${t.short}:${t.row.slug}">
      ${values.alert ? html`<input type="hidden" name="alert" value="${values.alert}">` : ""}
      ${errorSummary(errors)}
      ${selectField({ name: "from", label: "Say hello as", options: opts, value: values.from, hint: "They will see this profile.", error: errors.from })}
      ${textareaField({ name: "note", label: "Your note", value: values.note || "", chars: NOTE_MAX, rows: 7, required: true, error: errors.note, hint: `A few honest sentences. Who you are, what you have in mind. ${NOTE_MIN} to ${NOTE_MAX} characters.` })}
      <div class="stop-dates">
        ${textField({ name: "date_from", label: "Earliest date", type: "date", value: values.date_from || "", optional: true, error: errors.date_from })}
        ${textField({ name: "date_to", label: "Latest date", type: "date", value: values.date_to || "", optional: true, error: errors.date_to })}
      </div>
      <div class="lock-note">${icon("shield")}<p>Keep your address and phone number to yourself until you have talked and feel comfortable. New here? Read the <a href="/safety">safety guide</a>.</p></div>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Send hello</button><a class="btn btn-ghost" href="/${t.short === "a" ? "a" : "v"}/${t.row.slug}">Cancel</a></div>
    </form>
  </section>`;
  return page(ctx, { title: `Say hello to ${t.row.name}`, body, noindex: true, status });
}

export async function helloNewPage(ctx) {
  requireUser(ctx);
  const q = ctx.url.searchParams;
  const t = await target(ctx, q.get("to"));
  if (!t) return notFound(ctx);
  if (t.row.user_id === ctx.user.id) return errorPage(ctx, 400, "That one is yours", "You cannot say hello to your own profile.");
  const mine = await myProfiles(ctx);
  if (!mine.length) {
    return page(ctx, { title: "Make a profile first", noindex: true, body: html`<section class="wrap narrow section"><h1 class="h2">Make a profile first</h1><p class="lead">Hellos go out from one of your profiles, so ${t.row.name} knows who is asking.</p><p><a class="btn btn-primary" href="/dashboard/artists/new">I play music</a> <a class="btn btn-primary btn-pine" href="/dashboard/venues/new">I have a room</a></p></section>` });
  }
  let from = q.get("from") || "";
  if (!mine.some((p) => `${p.short}:${p.row.id}` === from) && !mine.some((p) => `${p.short}:${p.row.slug}` === from)) from = `${mine[0].short}:${mine[0].row.id}`;
  else {
    const hit = mine.find((p) => `${p.short}:${p.row.slug}` === from);
    if (hit) from = `${hit.short}:${hit.row.id}`;
  }
  const values = { from, note: "", date_from: "", date_to: "" };
  const alertId = idParam(q.get("alert"));
  if (alertId) {
    const al = await ctx.env.DB.prepare(
      `SELECT al.id, s.date_from, s.date_to, sp.name AS pn, sp.state AS ps, v.id AS vid FROM tour_alerts al JOIN venues v ON v.id = al.venue_id JOIN tour_stops s ON s.id = al.stop_id JOIN places sp ON sp.id = s.place_id
       WHERE al.id = ? AND v.user_id = ? AND al.artist_id = ?`
    ).bind(alertId, ctx.user.id, t.row.id).first();
    if (al && t.type === "artist") {
      values.alert = al.id;
      values.from = `v:${al.vid}`;
      values.date_from = al.date_from;
      values.date_to = al.date_to;
      values.note = `Hi ${t.row.name}, I saw you will be near ${al.pn}, ${al.ps} around ${fmtRange(al.date_from, al.date_to)}. We would love to host you. `;
    }
  }
  return composer(ctx, { t, mine, values });
}

export async function helloSend(ctx) {
  const form = await mutation(ctx);
  const f = new Fields(form);
  const t = await target(ctx, f.get("to"));
  if (!t) return notFound(ctx);
  if (t.row.user_id === ctx.user.id) return errorPage(ctx, 400, "That one is yours", "You cannot say hello to your own profile.");
  const mine = await myProfiles(ctx);
  const fromKey = f.get("from");
  const sender = mine.find((p) => `${p.short}:${p.row.id}` === fromKey);
  const note = f.text("note", { label: "your note", min: NOTE_MIN, max: NOTE_MAX, required: true, multiline: true });
  const df = f.date("date_from");
  const dt = f.date("date_to");
  if (df && dt && dt < df) f.fail("date_to", "The latest date is before the earliest date.");
  if (!sender) f.fail("from", "Pick one of your own profiles to say hello from.");
  const alertId = idParam(f.get("alert"));
  const values = { ...f.values, from: fromKey, alert: alertId || "" };
  if (!f.ok) return composer(ctx, { t, mine, values, errors: f.errors, status: 422 });

  const refuse = (status, title, msg) => errorPage(ctx, status, title, msg);
  // Blocked? Say nothing specific.
  const blocked = await ctx.env.DB.prepare(`SELECT 1 AS x FROM blocks WHERE blocker_user_id = ? AND blocked_user_id = ?`).bind(t.row.user_id, ctx.user.id).first();
  if (blocked) return refuse(403, "We could not send that", "This profile is not taking hellos right now.");

  const since = addMinutes(nowIso(), -1440);
  const cnt = await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM hellos WHERE from_user_id = ? AND created_at > ?`).bind(ctx.user.id, since).first();
  if ((cnt?.n || 0) >= HELLO_DAILY_CAP) return refuse(429, "That is enough for today", `You have sent ${HELLO_DAILY_CAP} hellos in the last day. That is our daily limit, to keep things friendly for hosts. Try again tomorrow.`);

  const dupe = await ctx.env.DB.prepare(
    `SELECT status, created_at FROM hellos WHERE from_type = ? AND from_id = ? AND to_type = ? AND to_id = ? AND (status IN ('pending','accepted') OR (status = 'declined' AND created_at > ?)) LIMIT 1`
  ).bind(sender.type, sender.row.id, t.type, t.row.id, addMinutes(nowIso(), -30 * 1440)).first();
  if (dupe) return refuse(409, "You already said hello", dupe.status === "declined" ? "They said not this time recently. Give it a while before you write again." : "You already have a hello open with this profile. You can see it in your dashboard.");

  await ctx.env.DB.prepare(
    `INSERT INTO hellos (from_type, from_id, from_user_id, to_type, to_id, to_user_id, note, date_from, date_to, status, created_at) VALUES (?,?,?,?,?,?,?,?,?, 'pending', ?)`
  ).bind(sender.type, sender.row.id, ctx.user.id, t.type, t.row.id, t.row.user_id, note, df, dt, nowIso()).run();
  if (alertId) await ctx.env.DB.prepare(`UPDATE tour_alerts SET responded_at = ? WHERE id = ? AND venue_id IN (SELECT id FROM venues WHERE user_id = ?)`).bind(nowIso(), alertId, ctx.user.id).run();
  return redirect("/dashboard/hellos?tab=sent&notice=hello_sent");
}

// ---------------- list ----------------
const NAME_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = h.${side}_id) ELSE (SELECT name FROM venues WHERE id = h.${side}_id) END`;
const SLUG_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT slug FROM artists WHERE id = h.${side}_id) ELSE (SELECT slug FROM venues WHERE id = h.${side}_id) END`;
const DEMO_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT is_demo FROM artists WHERE id = h.${side}_id) ELSE (SELECT is_demo FROM venues WHERE id = h.${side}_id) END`;
const PLACE_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT p.name || ', ' || p.state FROM artists a JOIN places p ON p.id = a.place_id WHERE a.id = h.${side}_id) ELSE (SELECT p.name || ', ' || p.state FROM venues v JOIN places p ON p.id = v.place_id WHERE v.id = h.${side}_id) END`;

async function contactOf(env, type, id) {
  const r = await env.DB.prepare(`SELECT name, contact_method, contact_value FROM ${type === "artist" ? "artists" : "venues"} WHERE id = ?`).bind(id).first();
  return r || null;
}

function contactBlock(c, whose) {
  if (!c) return "";
  const v = c.contact_value;
  let shown = html`${v}`;
  if (c.contact_method === "email") shown = html`<a href="mailto:${v}">${v}</a>`;
  else if (c.contact_method === "website") shown = html`<a href="${safeHref(v)}" rel="nofollow ugc noopener" target="_blank">${v}</a>`;
  return html`<div class="contact-card"><p class="contact-who">${whose}</p><p class="contact-line"><span class="muted">${label(CONTACT_METHODS, c.contact_method)}:</span> <strong>${shown}</strong></p></div>`;
}

export async function helloListPage(ctx) {
  requireUser(ctx);
  const tab = ctx.url.searchParams.get("tab") === "sent" ? "sent" : "received";
  const r = await ctx.env.DB.prepare(
    `SELECT h.*, ${NAME_SQL("from")} AS from_name, ${SLUG_SQL("from")} AS from_slug, ${PLACE_SQL("from")} AS from_place, ${DEMO_SQL("from")} AS from_demo,
            ${NAME_SQL("to")} AS to_name, ${SLUG_SQL("to")} AS to_slug, ${PLACE_SQL("to")} AS to_place, ${DEMO_SQL("to")} AS to_demo
     FROM hellos h WHERE ${tab === "sent" ? "h.from_user_id" : "h.to_user_id"} = ? ORDER BY (h.status = 'pending') DESC, h.created_at DESC LIMIT 100`
  ).bind(ctx.user.id).all();
  const items = [];
  for (const h of r.results) {
    let contact = null;
    let mineContact = null;
    if (h.status === "accepted") {
      // Only parties to an accepted hello ever reach this branch (query is scoped to the viewer).
      if (tab === "received") (contact = await contactOf(ctx.env, h.from_type, h.from_id)), (mineContact = await contactOf(ctx.env, h.to_type, h.to_id));
      else (contact = await contactOf(ctx.env, h.to_type, h.to_id)), (mineContact = await contactOf(ctx.env, h.from_type, h.from_id));
    }
    items.push({ h, contact, mineContact });
  }
  const counts = await ctx.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM hellos WHERE to_user_id = ? AND status = 'pending') AS rec`).bind(ctx.user.id).first();

  const received = (x) => {
    const { h } = x;
    const link = `/${h.from_type === "artist" ? "a" : "v"}/${h.from_slug}`;
    return html`<article class="hello-row hello-${h.status}">
      <div class="hello-head"><h3 class="hello-name"><a href="${link}">${h.from_name}</a> ${h.from_demo ? demoBadge() : ""} <span class="badge badge-${h.from_type === "artist" ? "artist" : "venue"}">${h.from_type === "artist" ? "Artist" : "Venue"}</span></h3><p class="muted small">${h.from_place} · to ${h.to_name}</p></div>
      <p class="hello-note">${h.note}</p>
      ${h.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(h.date_from, h.date_to || h.date_from)}</p>` : ""}
      ${h.status === "pending"
        ? html`<div class="hello-actions">
            <form class="inline" method="post" action="/dashboard/hellos/${h.id}/accept">${csrfInput(ctx)}<button class="btn btn-primary" type="submit">Accept</button></form>
            <form class="inline" method="post" action="/dashboard/hellos/${h.id}/decline">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Not this time</button></form>
            <form class="inline" method="post" action="/dashboard/hellos/${h.id}/block">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Block</button></form>
            <a class="link-quiet" href="/report?type=hello&amp;id=${h.id}">${icon("flag", "icon-inline")}Report</a>
          </div>`
        : h.status === "accepted"
          ? html`<div class="reveal"><p class="reveal-title">${icon("check")}You are connected</p><div class="contact-grid">${contactBlock(x.contact, `${h.from_name}`)}${contactBlock(x.mineContact, `You (${h.to_name})`)}</div><p class="small muted">Take it from here by email or phone. Before you share your address, read the <a href="/safety">safety guide</a>.</p></div>`
          : html`<p class="muted small">You said not this time.</p>`}
    </article>`;
  };
  const sent = (x) => {
    const { h } = x;
    const link = `/${h.to_type === "artist" ? "a" : "v"}/${h.to_slug}`;
    return html`<article class="hello-row hello-${h.status}">
      <div class="hello-head"><h3 class="hello-name">To <a href="${link}">${h.to_name}</a> ${h.to_demo ? demoBadge() : ""}</h3><p class="muted small">${h.to_place} · from ${h.from_name}</p></div>
      <p class="hello-note">${h.note}</p>
      ${h.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(h.date_from, h.date_to || h.date_from)}</p>` : ""}
      ${h.status === "pending"
        ? html`<div class="hello-actions"><span class="badge badge-muted">Waiting for a reply</span><form class="inline" method="post" action="/dashboard/hellos/${h.id}/withdraw">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Withdraw</button></form></div>`
        : h.status === "accepted"
          ? html`<div class="reveal"><p class="reveal-title">${icon("check")}${h.to_name} said yes</p><div class="contact-grid">${contactBlock(x.contact, h.to_name)}</div><p class="small muted">Take it from here by email or phone. Before you share your address, read the <a href="/safety">safety guide</a>.</p></div>`
          : html`<p><span class="badge badge-muted">Not this time</span></p>`}
    </article>`;
  };

  const body = html`<section class="wrap narrow-wide section">
    <h1 class="h1">Hellos</h1>
    <nav class="tabs" aria-label="Hellos"><ul><li><a class="tab" href="/dashboard/hellos" ${tab === "received" ? raw('aria-current="page"') : ""}>Received${counts.rec ? html` <span class="count">${counts.rec}</span>` : ""}</a></li><li><a class="tab" href="/dashboard/hellos?tab=sent" ${tab === "sent" ? raw('aria-current="page"') : ""}>Sent</a></li></ul></nav>
    <p class="muted">Contact details only appear after someone accepts. Not this time is always a fine answer.</p>
    ${items.length ? html`<div class="hello-list">${items.map(tab === "sent" ? sent : received)}</div>` : emptyState({ title: tab === "sent" ? "You have not sent any hellos" : "No hellos yet", text: tab === "sent" ? "Find someone you would like to play with or host, and say hello from their profile." : "When someone wants to connect, their note shows up here. You decide what happens next.", action: html`<p><a class="btn btn-primary" href="/venues">Find a venue</a> <a class="btn btn-ghost" href="/artists">Find an artist</a></p>` })}
  </section>`;
  return page(ctx, { title: "Hellos", body, noindex: true });
}

async function myReceived(ctx) {
  const id = idParam(ctx.params.id);
  return id ? ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ? AND to_user_id = ?`).bind(id, ctx.user.id).first() : null;
}

export async function helloAccept(ctx) {
  await mutation(ctx);
  const h = await myReceived(ctx);
  if (!h) return notFound(ctx);
  if (h.status !== "pending") return redirect("/dashboard/hellos");
  await ctx.env.DB.prepare(`UPDATE hellos SET status = 'accepted', responded_at = ? WHERE id = ? AND to_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
  return redirect("/dashboard/hellos?notice=accepted");
}
export async function helloDecline(ctx) {
  await mutation(ctx);
  const h = await myReceived(ctx);
  if (!h) return notFound(ctx);
  await ctx.env.DB.prepare(`UPDATE hellos SET status = 'declined', responded_at = ? WHERE id = ? AND to_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
  return redirect("/dashboard/hellos?notice=declined");
}
export async function helloBlock(ctx) {
  await mutation(ctx);
  const h = await myReceived(ctx);
  if (!h) return notFound(ctx);
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(`INSERT OR IGNORE INTO blocks (blocker_user_id, blocked_user_id, created_at) VALUES (?,?,?)`).bind(ctx.user.id, h.from_user_id, nowIso()),
    ctx.env.DB.prepare(`UPDATE hellos SET status = 'declined', responded_at = ? WHERE to_user_id = ? AND from_user_id = ? AND status = 'pending'`).bind(nowIso(), ctx.user.id, h.from_user_id),
  ]);
  return redirect("/dashboard/hellos?notice=blocked");
}
export async function helloWithdraw(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const h = id && (await ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ? AND from_user_id = ?`).bind(id, ctx.user.id).first());
  if (!h) return notFound(ctx);
  if (h.status === "pending") await ctx.env.DB.prepare(`DELETE FROM hellos WHERE id = ? AND from_user_id = ? AND status = 'pending'`).bind(h.id, ctx.user.id).run();
  return redirect("/dashboard/hellos?tab=sent&notice=withdrawn");
}

// ---------------- reports ----------------
async function reportTarget(ctx, type, id) {
  if (!id) return null;
  if (type === "artist") return ctx.env.DB.prepare(`SELECT id, name FROM artists WHERE id = ?`).bind(id).first();
  if (type === "venue") return ctx.env.DB.prepare(`SELECT id, name FROM venues WHERE id = ?`).bind(id).first();
  if (type === "tour") return ctx.env.DB.prepare(`SELECT id, title AS name FROM tours WHERE id = ?`).bind(id).first();
  if (type === "hello") return ctx.env.DB.prepare(`SELECT id, 'a hello' AS name FROM hellos WHERE id = ? AND (to_user_id = ? OR from_user_id = ?)`).bind(id, ctx.user.id, ctx.user.id).first();
  return null;
}

export async function reportPage(ctx, errors = {}, values = {}) {
  requireUser(ctx);
  const type = ctx.url.searchParams.get("type") || values.type;
  const id = idParam(ctx.url.searchParams.get("id") || values.id);
  const tg = await reportTarget(ctx, type, id);
  if (!tg) return notFound(ctx);
  const body = html`<section class="wrap narrow section">
    <h1 class="h2">Report ${tg.name}</h1>
    <p class="muted">A person reads every report. We will look and take action if something breaks our rules. The other side is not told who reported.</p>
    <form class="stack" method="post" action="/report" novalidate>
      ${csrfInput(ctx)}<input type="hidden" name="type" value="${type}"><input type="hidden" name="id" value="${id}">
      ${errorSummary(errors)}
      ${choiceGroup({ name: "reason", legend: "What is going on?", options: REPORT_REASONS, value: values.reason || "", error: errors.reason, cls: "choices-stack" })}
      ${textareaField({ name: "details", label: "Anything else we should know", value: values.details || "", chars: 500, rows: 4, optional: true, error: errors.details })}
      <p class="small">In an emergency, call 911. Our <a href="/safety">safety guide</a> has more help.</p>
      <div class="form-actions"><button class="btn btn-primary" type="submit">Send report</button><a class="btn btn-ghost" href="/dashboard">Cancel</a></div>
    </form></section>`;
  return page(ctx, { title: "Report", body, noindex: true, status: Object.keys(errors).length ? 422 : 200 });
}

export async function reportPost(ctx) {
  const form = await mutation(ctx);
  const f = new Fields(form);
  const type = f.get("type");
  const id = idParam(f.get("id"));
  const tg = await reportTarget(ctx, type, id);
  if (!tg) return notFound(ctx);
  const reason = f.choice("reason", REPORT_REASONS);
  if (!reason) f.fail("reason", "Pick the closest reason.");
  const details = f.text("details", { label: "the details", max: 500, multiline: true });
  if (!f.ok) {
    ctx.url.searchParams.set("type", type);
    ctx.url.searchParams.set("id", String(id));
    return reportPage(ctx, f.errors, { type, id, reason: f.values.reason, details });
  }
  await ctx.env.DB.prepare(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, details, created_at) VALUES (?,?,?,?,?,?)`).bind(ctx.user.id, type, id, reason, details, nowIso()).run();
  return redirect("/dashboard?notice=reported");
}
