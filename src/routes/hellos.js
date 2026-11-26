import { html, raw, safeHref } from "../lib/html.js";
import { rateLimit } from "../lib/auth.js";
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
export const REPORT_DAILY_CAP = 10;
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

/** Only visible profiles (live, not hidden by their owner or a moderator) can say hello. */
const visibleOnly = (mine) => mine.filter((p) => isVisible(p.row));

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
  const everyone = await myProfiles(ctx);
  const mine = visibleOnly(everyone);
  if (!mine.length) {
    const hiddenOnly = everyone.length > 0;
    return page(ctx, { title: hiddenOnly ? "Make a profile live first" : "Make a profile first", noindex: true, body: html`<section class="wrap narrow section"><h1 class="h2">${hiddenOnly ? "Make a profile live first" : "Make a profile first"}</h1><p class="lead">${hiddenOnly ? `Your profiles are hidden right now. Hellos go out from a live profile, so ${t.row.name} can see who is asking.` : `Hellos go out from one of your profiles, so ${t.row.name} knows who is asking.`}</p><p>${hiddenOnly ? html`<a class="btn btn-primary" href="/dashboard">Go to your dashboard</a>` : html`<a class="btn btn-primary" href="/dashboard/artists/new">I play music</a> <a class="btn btn-primary btn-pine" href="/dashboard/venues/new">I have a room</a>`}</p></section>` });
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
  const everyone = await myProfiles(ctx);
  const mine = visibleOnly(everyone);
  const fromKey = f.get("from");
  const sender = everyone.find((p) => `${p.short}:${p.row.id}` === fromKey);
  const note = f.text("note", { label: "your note", min: NOTE_MIN, max: NOTE_MAX, required: true, multiline: true });
  const df = f.date("date_from");
  const dt = f.date("date_to");
  if (df && dt && dt < df) f.fail("date_to", "The latest date is before the earliest date.");
  if (!sender) f.fail("from", "Pick one of your own profiles to say hello from.");
  else if (!isVisible(sender.row)) f.fail("from", "That profile is hidden, so it cannot say hello. Make it live first, or pick another.");
  const alertId = idParam(f.get("alert"));
  const values = { ...f.values, from: fromKey, alert: alertId || "" };
  if (!f.ok) return composer(ctx, { t, mine: mine.length ? mine : everyone, values, errors: f.errors, status: 422 });

  const refuse = (status, title, msg) => errorPage(ctx, status, title, msg);
  // Blocked? Say nothing specific.
  const blocked = await ctx.env.DB.prepare(`SELECT 1 AS x FROM blocks WHERE blocker_user_id = ? AND blocked_user_id = ?`).bind(t.row.user_id, ctx.user.id).first();
  if (blocked) return refuse(403, "We could not send that", "This profile is not taking hellos right now.");

  const capRefusal = () => refuse(429, "That is enough for today", `You have sent ${HELLO_DAILY_CAP} hellos in the last day. That is our daily limit, to keep things friendly for hosts. Try again tomorrow.`);
  const since = addMinutes(nowIso(), -1440);

  const dupe = await ctx.env.DB.prepare(
    `SELECT status, created_at FROM hellos WHERE from_type = ? AND from_id = ? AND to_type = ? AND to_id = ? AND (status IN ('pending','accepted') OR (status = 'declined' AND created_at > ?)) LIMIT 1`
  ).bind(sender.type, sender.row.id, t.type, t.row.id, addMinutes(nowIso(), -30 * 1440)).first();
  const dupeRefusal = (declined) => refuse(409, "You already said hello", declined ? "They said not this time recently. Give it a while before you write again." : "You already have a hello open with this profile. You can see it in your dashboard.");
  if (dupe) return dupeRefusal(dupe.status === "declined");

  // One statement counts and inserts, so twelve parallel sends cannot all get under the cap.
  // Hellos are never deleted (withdrawn is a status), so withdrawing cannot make room either.
  let res;
  try {
    res = await ctx.env.DB.prepare(
      `INSERT INTO hellos (from_type, from_id, from_user_id, to_type, to_id, to_user_id, note, date_from, date_to, status, created_at)
       SELECT ?,?,?,?,?,?,?,?,?, 'pending', ?
       WHERE (SELECT COUNT(*) FROM hellos WHERE from_user_id = ? AND created_at > ?) < ?`
    ).bind(sender.type, sender.row.id, ctx.user.id, t.type, t.row.id, t.row.user_id, note, df, dt, nowIso(), ctx.user.id, since, HELLO_DAILY_CAP).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return dupeRefusal(false); // a parallel twin got in first
    throw e;
  }
  if (!res.meta.changes) return capRefusal();
  if (alertId && t.type === "artist") {
    // One answer covers the whole tour card: mark every alert for this artist's tour at this owner's venues.
    await ctx.env.DB.prepare(
      `UPDATE tour_alerts SET responded_at = ?1 WHERE artist_id = ?3 AND venue_id IN (SELECT id FROM venues WHERE user_id = ?2)
         AND tour_id = (SELECT tour_id FROM tour_alerts WHERE id = ?4 AND artist_id = ?3 AND venue_id IN (SELECT id FROM venues WHERE user_id = ?2))`
    ).bind(nowIso(), ctx.user.id, t.row.id, alertId).run();
  }
  return redirect("/dashboard/hellos?tab=sent&notice=hello_sent");
}

// ---------------- list ----------------
const NAME_SQL = (side) => `COALESCE(CASE h.${side}_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = h.${side}_id) ELSE (SELECT name FROM venues WHERE id = h.${side}_id) END, 'A deleted profile')`;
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
            ${NAME_SQL("to")} AS to_name, ${SLUG_SQL("to")} AS to_slug, ${PLACE_SQL("to")} AS to_place, ${DEMO_SQL("to")} AS to_demo,
            (SELECT suspended_at IS NOT NULL FROM users WHERE id = ${tab === "sent" ? "h.to_user_id" : "h.from_user_id"}) AS other_suspended
     FROM hellos h WHERE ${tab === "sent" ? "h.from_user_id = ?1" : "h.to_user_id = ?1 AND h.status != 'withdrawn'"}
     ORDER BY (h.status = 'pending') DESC, h.created_at DESC LIMIT 100`
  ).bind(ctx.user.id).all();

  // Blocks either way close a connection: neither side sees the other's contact details any more.
  const blockRows = await ctx.env.DB.prepare(`SELECT blocker_user_id, blocked_user_id FROM blocks WHERE blocker_user_id = ?1 OR blocked_user_id = ?1`).bind(ctx.user.id).all();
  const iBlocked = new Set(blockRows.results.filter((b) => b.blocker_user_id === ctx.user.id).map((b) => b.blocked_user_id));
  const blockedMe = new Set(blockRows.results.filter((b) => b.blocked_user_id === ctx.user.id).map((b) => b.blocker_user_id));

  const items = [];
  for (const h of r.results) {
    let contact = null;
    let mineContact = null;
    const other = tab === "sent" ? h.to_user_id : h.from_user_id;
    // A suspended member's connections read as no longer active, and their contact details are hidden, until an admin restores them.
    const closed = iBlocked.has(other) ? "me" : blockedMe.has(other) || h.other_suspended ? "them" : null;
    if (h.status === "accepted" && !closed) {
      // Only parties to an accepted hello ever reach this branch (query is scoped to the viewer).
      if (tab === "received") (contact = await contactOf(ctx.env, h.from_type, h.from_id)), (mineContact = await contactOf(ctx.env, h.to_type, h.to_id));
      else (contact = await contactOf(ctx.env, h.to_type, h.to_id)), (mineContact = await contactOf(ctx.env, h.from_type, h.from_id));
    }
    items.push({ h, contact, mineContact, closed });
  }
  const counts = await ctx.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM hellos WHERE to_user_id = ? AND status = 'pending') AS rec`).bind(ctx.user.id).first();

  const nameLink = (slug, type, name) => (slug ? html`<a href="/${type === "artist" ? "a" : "v"}/${slug}">${name}</a>` : html`${name}`);
  const blockForm = (h) => html`<form class="inline" method="post" action="/dashboard/hellos/${h.id}/block">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Block</button></form>`;
  const closedNote = (closed) => (closed === "me" ? html`<p class="muted small">${icon("shield")} You blocked this person. Their contact details and yours are hidden from each other.</p>` : html`<p class="muted small">This connection is no longer active.</p>`);

  const received = (x) => {
    const { h } = x;
    return html`<article class="hello-row hello-${h.status}">
      <div class="hello-head"><h3 class="hello-name">${nameLink(h.from_slug, h.from_type, h.from_name)} ${h.from_demo ? demoBadge() : ""} <span class="badge badge-${h.from_type === "artist" ? "artist" : "venue"}">${h.from_type === "artist" ? "Artist" : "Venue"}</span></h3><p class="muted small">${h.from_place || ""}${h.from_place ? " · " : ""}to ${h.to_name}</p></div>
      <p class="hello-note">${h.note}</p>
      ${h.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(h.date_from, h.date_to || h.date_from)}</p>` : ""}
      ${h.status === "pending"
        ? html`<div class="hello-actions">
            <form class="inline" method="post" action="/dashboard/hellos/${h.id}/accept">${csrfInput(ctx)}<button class="btn btn-primary" type="submit">Accept</button></form>
            <form class="inline" method="post" action="/dashboard/hellos/${h.id}/decline">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Not this time</button></form>
            ${blockForm(h)}
            <a class="link-quiet" href="/report?type=hello&amp;id=${h.id}">${icon("flag", "icon-inline")}Report</a>
          </div>`
        : h.status === "accepted"
          ? x.closed
            ? html`<div class="reveal reveal-closed">${closedNote(x.closed)}</div>`
            : html`<div class="reveal"><p class="reveal-title">${icon("check")}You are connected</p><div class="contact-grid">${contactBlock(x.contact, `${h.from_name}`)}${contactBlock(x.mineContact, `You (${h.to_name})`)}</div><p class="small muted">Take it from here by email or phone. Before you share your address, read the <a href="/safety">safety guide</a>.</p><div class="hello-actions">${blockForm(h)}<a class="link-quiet" href="/report?type=hello&amp;id=${h.id}">${icon("flag", "icon-inline")}Report</a></div></div>`
          : html`<p class="muted small">You said not this time.</p>`}
    </article>`;
  };
  const sent = (x) => {
    const { h } = x;
    return html`<article class="hello-row hello-${h.status}">
      <div class="hello-head"><h3 class="hello-name">To ${nameLink(h.to_slug, h.to_type, h.to_name)} ${h.to_demo ? demoBadge() : ""}</h3><p class="muted small">${h.to_place || ""}${h.to_place ? " · " : ""}from ${h.from_name}</p></div>
      <p class="hello-note">${h.note}</p>
      ${h.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(h.date_from, h.date_to || h.date_from)}</p>` : ""}
      ${h.status === "pending"
        ? html`<div class="hello-actions"><span class="badge badge-muted">Waiting for a reply</span><form class="inline" method="post" action="/dashboard/hellos/${h.id}/withdraw">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Withdraw</button></form></div>`
        : h.status === "accepted"
          ? x.closed
            ? html`<div class="reveal reveal-closed">${closedNote(x.closed)}</div>`
            : html`<div class="reveal"><p class="reveal-title">${icon("check")}${h.to_name} said yes</p><div class="contact-grid">${contactBlock(x.contact, h.to_name)}</div><p class="small muted">Take it from here by email or phone. Before you share your address, read the <a href="/safety">safety guide</a>.</p><div class="hello-actions">${blockForm(h)}<a class="link-quiet" href="/report?type=hello&amp;id=${h.id}">${icon("flag", "icon-inline")}Report</a></div></div>`
          : h.status === "withdrawn"
            ? html`<p><span class="badge badge-muted">Withdrawn</span></p>`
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

/**
 * Block. The recipient can block from a pending or accepted hello; the sender can block once it is accepted.
 * Either way the pair is closed: contact details disappear for both people and alerts stop in both directions.
 */
export async function helloBlock(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const h = id && (await ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ?1 AND (to_user_id = ?2 OR (from_user_id = ?2 AND status = 'accepted'))`).bind(id, ctx.user.id).first());
  if (!h) return notFound(ctx);
  const other = h.to_user_id === ctx.user.id ? h.from_user_id : h.to_user_id;
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(`INSERT OR IGNORE INTO blocks (blocker_user_id, blocked_user_id, created_at) VALUES (?,?,?)`).bind(ctx.user.id, other, nowIso()),
    ctx.env.DB.prepare(`UPDATE hellos SET status = 'declined', responded_at = ? WHERE to_user_id = ? AND from_user_id = ? AND status = 'pending'`).bind(nowIso(), ctx.user.id, other),
  ]);
  return redirect(h.to_user_id === ctx.user.id ? "/dashboard/hellos?notice=blocked" : "/dashboard/hellos?tab=sent&notice=blocked");
}

/** Withdraw keeps the row (status 'withdrawn'): it still counts toward the daily cap and stays reportable. */
export async function helloWithdraw(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const h = id && (await ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ? AND from_user_id = ?`).bind(id, ctx.user.id).first());
  if (!h) return notFound(ctx);
  if (h.status === "pending") await ctx.env.DB.prepare(`UPDATE hellos SET status = 'withdrawn', responded_at = ? WHERE id = ? AND from_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
  return redirect("/dashboard/hellos?tab=sent&notice=withdrawn");
}

// ---------------- reports ----------------
const clip = (s, n) => String(s || "").slice(0, n);

/**
 * What can be reported, and a snapshot of it. Only things a stranger could see (live profiles and tours) or
 * hellos you are part of. Anything else is simply not found, so a hidden title never leaks.
 */
async function reportTarget(ctx, type, id) {
  if (!id) return null;
  const db = ctx.env.DB;
  if (type === "artist") {
    const r = await db.prepare(`SELECT id, name, slug, bio FROM artists WHERE id = ? AND status = 'active' AND admin_hidden = 0`).bind(id).first();
    return r && { id: r.id, name: r.name, snapshot: { kind: "artist", name: r.name, slug: r.slug, text: clip(r.bio, 400) } };
  }
  if (type === "venue") {
    const r = await db.prepare(`SELECT id, name, slug, description FROM venues WHERE id = ? AND status = 'active' AND admin_hidden = 0`).bind(id).first();
    return r && { id: r.id, name: r.name, snapshot: { kind: "venue", name: r.name, slug: r.slug, text: clip(r.description, 400) } };
  }
  if (type === "tour") {
    const r = await db.prepare(
      `SELECT t.id, t.title, t.notes, a.name AS artist_name, a.slug AS artist_slug FROM tours t JOIN artists a ON a.id = t.artist_id
       WHERE t.id = ? AND t.status = 'live' AND t.admin_hidden = 0 AND a.status = 'active' AND a.admin_hidden = 0`
    ).bind(id).first();
    return r && { id: r.id, name: r.title, snapshot: { kind: "tour", name: r.title, text: clip(r.notes, 400), artist: r.artist_name, slug: r.artist_slug } };
  }
  if (type === "hello") {
    const h = await db.prepare(`SELECT * FROM hellos WHERE id = ? AND (to_user_id = ? OR from_user_id = ?)`).bind(id, ctx.user.id, ctx.user.id).first();
    if (!h) return null;
    const who = async (t, pid) => (await db.prepare(`SELECT id, name, slug FROM ${t === "artist" ? "artists" : "venues"} WHERE id = ?`).bind(pid).first()) || null;
    const [sender, recipient] = await Promise.all([who(h.from_type, h.from_id), who(h.to_type, h.to_id)]);
    return {
      id: h.id,
      name: "a hello",
      sender_type: h.from_type,
      sender_id: h.from_id,
      snapshot: {
        kind: "hello",
        note: h.note,
        date_from: h.date_from,
        date_to: h.date_to,
        status: h.status,
        sent_at: h.created_at,
        sender: { type: h.from_type, id: h.from_id, name: sender?.name || null, slug: sender?.slug || null },
        recipient: { type: h.to_type, id: h.to_id, name: recipient?.name || null, slug: recipient?.slug || null },
      },
    };
  }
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
  if (!(await rateLimit(ctx.env, `report:${ctx.user.id}`, REPORT_DAILY_CAP, 86400))) {
    return errorPage(ctx, 429, "That is enough reports for today", `You have sent ${REPORT_DAILY_CAP} reports in a day, which is our limit. If something is urgent, call 911 or see the safety guide.`);
  }
  await ctx.env.DB.prepare(`INSERT INTO reports (reporter_user_id, target_type, target_id, reason, details, created_at, snapshot, sender_type, sender_id) VALUES (?,?,?,?,?,?,?,?,?)`)
    .bind(ctx.user.id, type, id, reason, details, nowIso(), JSON.stringify(tg.snapshot), tg.sender_type || null, tg.sender_id || null).run();
  return redirect("/dashboard?notice=reported");
}
