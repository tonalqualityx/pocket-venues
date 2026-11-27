import { html, raw, safeHref } from "../lib/html.js";
import { rateLimit } from "../lib/auth.js";
import { redirect } from "../lib/http.js";
import { Fields } from "../lib/validate.js";
import { nowIso, addMinutes, fmtRange, isDate, fmtMonthYear } from "../lib/dates.js";
import { label, CONTACT_METHODS, REPORT_REASONS, REPORT_GLOSS } from "../lib/options.js";
import { myArtists, myVenues, artistBySlug, venueBySlug, artistPublicById, venuePublicById, isVisible } from "../lib/queries.js";
import { page, notFound, errorPage } from "../views/layout.js";
import { icon, csrfInput, textareaField, textField, selectField, choiceGroup, errorSummary, emptyState, demoBadge, artistMedia, venueMedia, artistCard, venueCard, heartButton } from "../views/components.js";
import { savedFor } from "../lib/saves.js";
import { artistArt, venueArt } from "../lib/art.js";
import { mutation, requireUser, idParam, halt } from "./util.js";
import { notifyHello, later } from "../lib/notices.js";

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
  // The profile being written to, as the same card browse and saved use. target() only resolves a live, visible profile, and the card shows public fields only.
  const card = t.type === "artist" ? artistCard(t.row) : venueCard(t.row);
  const body = html`<section class="wrap narrow section">
    <p class="crumbs"><a href="/${t.short === "a" ? "a" : "v"}/${t.row.slug}">${t.row.name}</a> / Say hello</p>
    <h1 class="h2">Say hello to ${t.row.name}</h1>
    <div class="hello-target" data-hello-target>${card}<p class="muted hello-target-note">Nothing is shared with ${t.row.name} until they say yes.</p></div>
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
      <div class="lock-note">${icon("shield")}<p>Keep contact on Pocket Venues until you are comfortable. <a href="/safety">Read the safety guide</a>.</p></div>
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
    return page(ctx, { title: hiddenOnly ? "Make a profile live first" : "Make a profile first", noindex: true, body: html`<section class="wrap narrow section"><h1 class="h2">${hiddenOnly ? "Make a profile live first" : "Make a profile first"}</h1><p class="lead">${hiddenOnly ? `Your profiles are hidden right now. Hellos go out from a live profile, so ${t.row.name} can see who is asking.` : `Hellos go out from one of your profiles, so ${t.row.name} knows who is asking.`}</p><p>${hiddenOnly ? html`<a class="btn btn-primary" href="/dashboard">Go to your dashboard</a>` : html`<a class="btn btn-primary" href="/dashboard/artists/new">I play music</a> <a class="btn btn-primary" href="/dashboard/venues/new">I have a room</a>`}</p></section>` });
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
  else if (!isVisible(sender.row)) f.fail("from", sender.row.status === "draft" ? "That profile is a draft, so it cannot say hello. Publish it first, or pick another." : "That profile is hidden, so it cannot say hello. Make it live first, or pick another.");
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
  // Tell the recipient (unless they turned hello emails off). Names and a link only: never the note.
  await later(ctx, notifyHello(ctx.env, res.meta.last_row_id, "hello"));
  if (alertId && t.type === "artist") {
    // One answer covers the whole tour card: mark every alert for this artist's tour at this owner's venues.
    await ctx.env.DB.prepare(
      `UPDATE tour_alerts SET responded_at = ?1 WHERE artist_id = ?3 AND venue_id IN (SELECT id FROM venues WHERE user_id = ?2)
         AND tour_id = (SELECT tour_id FROM tour_alerts WHERE id = ?4 AND artist_id = ?3 AND venue_id IN (SELECT id FROM venues WHERE user_id = ?2))`
    ).bind(nowIso(), ctx.user.id, t.row.id, alertId).run();
  }
  return redirect("/dashboard/hellos?tab=sent&notice=hello_sent");
}

// ---------------- inbox and hello page ----------------
const NAME_SQL = (side) => `COALESCE(CASE h.${side}_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = h.${side}_id) ELSE (SELECT name FROM venues WHERE id = h.${side}_id) END, 'A deleted profile')`;
const SLUG_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT slug FROM artists WHERE id = h.${side}_id) ELSE (SELECT slug FROM venues WHERE id = h.${side}_id) END`;
const DEMO_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT is_demo FROM artists WHERE id = h.${side}_id) ELSE (SELECT is_demo FROM venues WHERE id = h.${side}_id) END`;
const PLACE_SQL = (side) => `CASE h.${side}_type WHEN 'artist' THEN (SELECT p.name || ', ' || p.state FROM artists a JOIN places p ON p.id = a.place_id WHERE a.id = h.${side}_id) ELSE (SELECT p.name || ', ' || p.state FROM venues v JOIN places p ON p.id = v.place_id WHERE v.id = h.${side}_id) END`;
const IMG_SQL = (side) => `(SELECT key FROM images WHERE id = CASE h.${side}_type WHEN 'artist' THEN (SELECT image_id FROM artists WHERE id = h.${side}_id) ELSE (SELECT image_id FROM venues WHERE id = h.${side}_id) END)`;
const VTYPE_SQL = (side) => `(SELECT type FROM venues WHERE id = h.${side}_id)`;
const SIDE_SQL = (side) => `${NAME_SQL(side)} AS ${side}_name, ${SLUG_SQL(side)} AS ${side}_slug, ${PLACE_SQL(side)} AS ${side}_place, ${DEMO_SQL(side)} AS ${side}_demo, ${IMG_SQL(side)} AS ${side}_image_key, ${VTYPE_SQL(side)} AS ${side}_vtype`;

export const HELLO_TABS = ["waiting", "accepted", "sent", "closed"];
const TAB_LABEL = { waiting: "Waiting", accepted: "Accepted", sent: "Sent", closed: "Closed" };
/** Which tab a hello lives in, for the person looking (user id `me`). */
export function tabOf(h, me) {
  if (h.status === "accepted") return "accepted";
  if (h.status === "pending") return h.to_user_id === me ? "waiting" : "sent";
  return "closed"; // declined (Not this time) and withdrawn, either direction
}
const TAB_WHERE = {
  waiting: "h.to_user_id = ?1 AND h.status = 'pending'",
  accepted: "(h.to_user_id = ?1 OR h.from_user_id = ?1) AND h.status = 'accepted'",
  sent: "h.from_user_id = ?1 AND h.status = 'pending'",
  closed: "(h.to_user_id = ?1 OR h.from_user_id = ?1) AND h.status IN ('declined','withdrawn')",
};
const STATUS_LINE = { pending: "Waiting", accepted: "Accepted", declined: "Not this time", withdrawn: "Withdrawn" };

/** "Just now", "5 minutes", "3 hours", "2 days", "4 months". No "ago": it reads as a label in a row. */
export function ageText(iso, now = Date.now()) {
  const ms = now - new Date(iso).getTime();
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (!(ms >= 60_000)) return "Just now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return plural(min, "minute");
  const hr = Math.floor(min / 60);
  if (hr < 24) return plural(hr, "hour");
  const d = Math.floor(hr / 24);
  if (d < 60) return plural(d, "day");
  return plural(Math.floor(d / 30), "month");
}

const oneLine = (s, n = 140) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, "") + "...";
};

/** The other person's side of a hello, from the viewer's point of view. */
function otherSide(h, me) {
  const side = h.to_user_id === me ? "from" : "to";
  return {
    side,
    mine: side === "to" ? "from" : "to",
    type: h[`${side}_type`],
    name: h[`${side}_name`],
    slug: h[`${side}_slug`],
    place: h[`${side}_place`],
    demo: h[`${side}_demo`],
    image_key: h[`${side}_image_key`],
    vtype: h[`${side}_vtype`],
    user_id: h[`${side}_user_id`],
  };
}
const artOf = (o) => (o.type === "artist" ? artistMedia({ name: o.name, image_key: o.image_key }) : venueMedia({ name: o.name, type: o.vtype || "other", image_key: o.image_key }));
const typeChip = (type) => html`<span class="badge badge-${type === "artist" ? "artist" : "venue"}">${type === "artist" ? "Artist" : "Venue"}</span>`;

/** Unread: the recipient has not opened it; or the sender has not seen an answer (Accepted or Not this time). */
function isUnread(h, me) {
  if (h.to_user_id === me) return !h.seen_at;
  return !h.sender_seen_at && (h.status === "accepted" || h.status === "declined");
}

/** Blocks either way close a connection: neither side sees the other's contact details any more. A suspended member reads as closed too. */
async function connectionClosed(env, me, other) {
  const [b, s] = await Promise.all([
    env.DB.prepare(`SELECT blocker_user_id, blocked_user_id FROM blocks WHERE (blocker_user_id = ?1 AND blocked_user_id = ?2) OR (blocker_user_id = ?2 AND blocked_user_id = ?1)`).bind(me, other).all(),
    env.DB.prepare(`SELECT suspended_at IS NOT NULL AS s FROM users WHERE id = ?`).bind(other).first(),
  ]);
  if (b.results.some((x) => x.blocker_user_id === me)) return "me";
  if (b.results.length || s?.s) return "them";
  return null;
}

export async function helloListPage(ctx) {
  requireUser(ctx);
  const me = ctx.user.id;
  const asked = ctx.url.searchParams.get("tab");
  const tab = HELLO_TABS.includes(asked) ? asked : "waiting"; // ?tab=received (the old name) lands on Waiting
  const [r, c] = await Promise.all([
    ctx.env.DB.prepare(
      `SELECT h.*, ${SIDE_SQL("from")}, ${SIDE_SQL("to")} FROM hellos h WHERE ${TAB_WHERE[tab]}
       ORDER BY h.created_at DESC, h.id DESC LIMIT 100`
    ).bind(me).all(),
    ctx.env.DB.prepare(
      `SELECT ${HELLO_TABS.map((t) => `(SELECT COUNT(*) FROM hellos h WHERE ${TAB_WHERE[t]}) AS ${t}`).join(", ")}`
    ).bind(me).first(),
  ]);

  const row = (h) => {
    const o = otherSide(h, me);
    const unread = isUnread(h, me);
    const href = `/dashboard/hellos/${h.id}`;
    return html`<article class="hello-row hello-${h.status}${unread ? " is-unread" : ""}"><a class="hello-link" href="${href}">
      <span class="hello-thumb">${artOf(o)}</span>
      <span class="hello-main">
        <span class="hello-top"><span class="hello-name">${o.name}</span> ${typeChip(o.type)}${o.demo ? html` ${demoBadge()}` : ""}</span>
        <span class="hello-line">${oneLine(h.note)}</span>
        <span class="hello-meta"><span class="hello-status hello-status-${h.status}">${STATUS_LINE[h.status] || h.status}</span><span class="muted"> · <time datetime="${h.created_at}">${ageText(h.created_at)}</time></span></span>
      </span>
      ${unread ? html`<span class="hello-dot" role="img" aria-label="Unread"></span>` : ""}
    </a></article>`;
  };

  // Every tab says what happened, why and what next, with one button.
  let empty = null;
  if (!r.results.length) {
    const inbox = { href: "/dashboard/hellos", text: "See waiting hellos" };
    let find = { href: "/artists", text: "Find an artist" };
    if (tab === "sent") {
      const [a, v] = await Promise.all([myArtists(ctx.env, me), myVenues(ctx.env, me)]);
      if (a.length && !v.length) find = { href: "/venues", text: "Find a venue" };
    }
    const spec = {
      waiting: ["No hellos waiting", "Hellos people send you show up here. A fuller profile helps people find you.", { href: "/dashboard", text: "Go to your dashboard" }],
      accepted: ["Nothing accepted yet", "When a hello is accepted, contact details for both sides show up here. Hellos still waiting for an answer are in Waiting and Sent.", inbox],
      sent: ["You have no hellos out", "Hellos you send wait here until the other side answers. Open a profile and say hello from there.", find],
      closed: ["Nothing closed", "Hellos answered with Not this time, or withdrawn, are kept here. None have been so far.", inbox],
    }[tab];
    empty = emptyState({ title: spec[0], text: spec[1], action: html`<a class="btn btn-primary" href="${spec[2].href}">${spec[2].text}</a>` });
  }
  const tabs = HELLO_TABS.map((t) => html`<li><a class="tab" href="/dashboard/hellos${t === "waiting" ? "" : `?tab=${t}`}" ${tab === t ? raw('aria-current="page"') : ""}>${TAB_LABEL[t]}${c[t] ? html` <span class="count"><span class="sr">${c[t]}</span><span aria-hidden="true">${c[t]}</span></span>` : ""}</a></li>`);
  const body = html`<section class="wrap narrow-wide section">
    <h1 class="h1">Hellos</h1>
    <nav class="tabs" aria-label="Hellos"><ul>${tabs}</ul></nav>
    <p class="muted">Contact details only appear after someone accepts. Not this time is always a fine answer.</p>
    ${r.results.length ? html`<div class="hello-list">${r.results.map(row)}</div>` : empty}
  </section>`;
  return page(ctx, { title: "Hellos", body, noindex: true });
}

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

/** GET /dashboard/hellos/:id. Only the sender and the recipient; anyone else gets the same 404 as a hello that does not exist. */
export async function helloPage(ctx) {
  // Signed out: the same 404 for every id (nothing about the hello is looked up), with a way to sign in and come back.
  if (!ctx.user) {
    const next = encodeURIComponent(ctx.url.pathname);
    return page(ctx, {
      title: "Page not found",
      status: 404,
      noindex: true,
      body: html`<section class="wrap narrow section"><h1 class="h1">We could not find that page</h1><p class="lead">Hellos are only shown to the two people in them. If this one is yours, sign in to see it.</p><p class="page-actions"><a class="btn btn-primary" href="/signin?next=${next}">Sign in</a></p></section>`,
    });
  }
  requireUser(ctx);
  const me = ctx.user.id;
  const id = idParam(ctx.params.id);
  const h = id && (await ctx.env.DB.prepare(`SELECT h.*, ${SIDE_SQL("from")}, ${SIDE_SQL("to")} FROM hellos h WHERE h.id = ?1 AND (h.to_user_id = ?2 OR h.from_user_id = ?2)`).bind(id, me).first());
  if (!h) return notFound(ctx);
  const isRecipient = h.to_user_id === me;
  const now = nowIso();
  // Opening it marks it seen. Only ever set once (NULL to a time), so reloading changes nothing.
  if (isRecipient && !h.seen_at) {
    await ctx.env.DB.prepare(`UPDATE hellos SET seen_at = ? WHERE id = ? AND to_user_id = ? AND seen_at IS NULL`).bind(now, h.id, me).run();
    h.seen_at = now;
  } else if (!isRecipient && !h.sender_seen_at && (h.status === "accepted" || h.status === "declined")) {
    await ctx.env.DB.prepare(`UPDATE hellos SET sender_seen_at = ? WHERE id = ? AND from_user_id = ? AND sender_seen_at IS NULL`).bind(now, h.id, me).run();
    h.sender_seen_at = now;
  }

  const o = otherSide(h, me);
  const closed = h.status === "accepted" ? await connectionClosed(ctx.env, me, o.user_id) : null;
  const other = o.slug ? (o.type === "artist" ? await artistPublicById(ctx.env, h[`${o.side}_id`]) : await venuePublicById(ctx.env, h[`${o.side}_id`])) : null;
  const savedSet = other && isVisible(other) ? await savedFor(ctx, o.type === "artist" ? { artists: [other] } : { venues: [other] }) : null;
  const card = other && isVisible(other) ? (o.type === "artist" ? artistCard(other, heartButton(ctx, "artist", other, savedSet)) : venueCard(other, heartButton(ctx, "venue", other, savedSet))) : html`<p class="muted">${o.name} is not showing on the site right now.</p>`;

  let reveal = "";
  if (h.status === "accepted") {
    if (closed) {
      reveal = html`<div class="reveal reveal-closed">${closed === "me" ? html`<p class="muted small">${icon("shield")} You blocked this person. Their contact details and yours are hidden from each other.</p>` : html`<p class="muted small">This connection is no longer active.</p>`}</div>`;
    } else {
      // Only the two parties reach this branch (the query above is scoped to the viewer).
      const theirs = await contactOf(ctx.env, o.type, h[`${o.side}_id`]);
      const mine = isRecipient ? await contactOf(ctx.env, h.to_type, h.to_id) : null;
      reveal = html`<div class="reveal"><p class="reveal-title">${icon("check")}${isRecipient ? "You are connected" : `${o.name} said yes`}</p><div class="contact-grid">${contactBlock(theirs, o.name)}${mine ? contactBlock(mine, `You (${h.to_name})`) : ""}</div><p class="small muted">Take it from here by email or phone. Before you share your address, read the <a href="/safety">safety guide</a>.</p></div>`;
    }
  }

  const post = (act, cls, text) => html`<form class="inline" method="post" action="/dashboard/hellos/${h.id}/${act}">${csrfInput(ctx)}<button class="btn ${cls}" type="submit">${text}</button></form>`;
  const canBlock = isRecipient || h.status === "accepted"; // the same rule helloBlock enforces
  const actions =
    h.status === "pending"
      ? isRecipient
        ? html`<div class="hello-actions">${post("accept", "btn-primary", "Accept")}${post("decline", "btn-ghost", "Not this time")}</div>`
        : html`<div class="hello-actions"><span class="badge badge-muted">Waiting for a reply</span>${post("withdraw", "btn-ghost", "Withdraw")}</div>`
      : "";
  const more = html`<details class="more-menu" data-me>
    <summary class="more-summary">More<span class="sr"> actions for this hello</span></summary>
    <div class="more-panel">
      <a href="/report?type=hello&amp;id=${h.id}">${icon("flag", "icon-inline")}Report</a>
      ${canBlock ? html`<form class="inline" method="post" action="/dashboard/hellos/${h.id}/block">${csrfInput(ctx)}<button class="more-block" type="submit">Block</button></form>` : ""}
    </div>
  </details>`;

  const title = isRecipient ? `Hello from ${o.name}` : `Your hello to ${o.name}`;
  const body = html`<section class="wrap narrow section">
    <p class="crumbs"><a href="/dashboard/hellos${{ pending: isRecipient ? "" : "?tab=sent", accepted: "?tab=accepted", declined: "?tab=closed", withdrawn: "?tab=closed" }[h.status] ?? ""}">Hellos</a> / ${title}</p>
    <h1 class="h2">${title}</h1>
    <p class="hello-meta"><span class="hello-status hello-status-${h.status}">${STATUS_LINE[h.status] || h.status}</span><span class="muted"> · <time datetime="${h.created_at}">${ageText(h.created_at)}</time></span>${isRecipient ? html`<span class="muted"> · to ${h.to_name}</span>` : html`<span class="muted"> · from ${h.from_name}</span>`}</p>
    <p class="hello-note hello-note-full">${h.note}</p>
    ${h.date_from ? html`<p class="small">${icon("calendar")} <span class="muted">Dates:</span> ${fmtRange(h.date_from, h.date_to || h.date_from)}</p>` : ""}
    <div class="hello-card"><h2 class="h3">${isRecipient ? "From" : "To"}</h2>${card}</div>
    ${reveal}
    <div class="hello-bar">${actions}${more}</div>
    ${h.status === "declined" ? html`<p class="muted small">${isRecipient ? "You said not this time." : "They said not this time."}</p>` : ""}
    ${h.status === "withdrawn" ? html`<p class="muted small">This hello was withdrawn.</p>` : ""}
  </section>`;
  return page(ctx, { title, body, noindex: true });
}

async function myReceived(ctx) {
  const id = idParam(ctx.params.id);
  return id ? ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ? AND to_user_id = ?`).bind(id, ctx.user.id).first() : null;
}

export async function helloAccept(ctx) {
  await mutation(ctx);
  const h = await myReceived(ctx);
  if (!h) return notFound(ctx);
  if (h.status === "pending") {
    const res = await ctx.env.DB.prepare(`UPDATE hellos SET status = 'accepted', responded_at = ?1, seen_at = COALESCE(seen_at, ?1) WHERE id = ? AND to_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
    // Only the request that actually accepted it emails the sender, so a double click sends one notice.
    if (res.meta.changes) await later(ctx, notifyHello(ctx.env, h.id, "accepted"));
  }
  return redirect(`/dashboard/hellos/${h.id}?notice=accepted`);
}
// Where Not this time may send the member back to. A fixed allowlist: the form says a key, never a URL.
const DECLINE_BACK = { dashboard: "/dashboard" };
export async function helloDecline(ctx) {
  const form = await mutation(ctx);
  const h = await myReceived(ctx);
  if (!h) return notFound(ctx);
  await ctx.env.DB.prepare(`UPDATE hellos SET status = 'declined', responded_at = ?1, seen_at = COALESCE(seen_at, ?1) WHERE id = ? AND to_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
  const back = Object.hasOwn(DECLINE_BACK, String(form.get("back") || "")) ? DECLINE_BACK[form.get("back")] : "/dashboard/hellos";
  return redirect(`${back}?notice=declined`);
}

/**
 * The dashboard's "Waiting for you" (plan 6.2): the newest three hellos the member received and has not answered,
 * the same set as the inbox's Waiting tab, each with Accept and Not this time on the row. Nothing at all when none wait.
 * The buttons post to the inbox's own accept and decline routes; Not this time carries back=dashboard to return here.
 */
export async function dashboardWaiting(ctx) {
  const me = ctx.user.id;
  const r = await ctx.env.DB.prepare(
    `SELECT h.*, ${SIDE_SQL("from")}, ${SIDE_SQL("to")} FROM hellos h WHERE ${TAB_WHERE.waiting} ORDER BY h.created_at DESC, h.id DESC LIMIT 3`
  ).bind(me).all();
  if (!r.results.length) return "";
  const row = (h) => {
    const o = otherSide(h, me);
    return html`<article class="hello-row hello-pending hello-row-dash"><a class="hello-link" href="/dashboard/hellos/${h.id}">
      <span class="hello-thumb">${artOf(o)}</span>
      <span class="hello-main">
        <span class="hello-top"><span class="hello-name">${o.name}</span> ${typeChip(o.type)}${o.demo ? html` ${demoBadge()}` : ""}</span>
        <span class="hello-line">${oneLine(h.note)}</span>
        <span class="hello-meta"><span class="muted"><time datetime="${h.created_at}">${ageText(h.created_at)}</time></span></span>
      </span>
    </a>
    <div class="hello-actions hello-actions-row">
      <form class="inline" method="post" action="/dashboard/hellos/${h.id}/accept">${csrfInput(ctx)}<button class="btn btn-primary" type="submit">Accept<span class="sr"> hello from ${o.name}</span></button></form>
      <form class="inline" method="post" action="/dashboard/hellos/${h.id}/decline">${csrfInput(ctx)}<input type="hidden" name="back" value="dashboard"><button class="btn btn-ghost" type="submit">Not this time<span class="sr"> for ${o.name}</span></button></form>
    </div></article>`;
  };
  return html`<section class="dash-waiting" aria-labelledby="wait-h"><h2 class="h3" id="wait-h">Waiting for you</h2>
    <div class="hello-list">${r.results.map(row)}</div>
    <p><a class="btn btn-link" href="/dashboard/hellos">See all hellos</a></p></section>`;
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
    ctx.env.DB.prepare(`UPDATE hellos SET status = 'declined', responded_at = ?1, seen_at = COALESCE(seen_at, ?1) WHERE to_user_id = ? AND from_user_id = ? AND status = 'pending'`).bind(nowIso(), ctx.user.id, other),
  ]);
  return redirect(h.to_user_id === ctx.user.id ? "/dashboard/hellos?notice=blocked" : "/dashboard/hellos?tab=accepted&notice=blocked");
}

/** Withdraw keeps the row (status 'withdrawn'): it still counts toward the cap and stays reportable. */
export async function helloWithdraw(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  const h = id && (await ctx.env.DB.prepare(`SELECT * FROM hellos WHERE id = ? AND from_user_id = ?`).bind(id, ctx.user.id).first());
  if (!h) return notFound(ctx);
  if (h.status === "pending") await ctx.env.DB.prepare(`UPDATE hellos SET status = 'withdrawn', responded_at = ? WHERE id = ? AND from_user_id = ? AND status = 'pending'`).bind(nowIso(), h.id, ctx.user.id).run();
  return redirect("/dashboard/hellos?tab=closed&notice=withdrawn");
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
      ${choiceGroup({ name: "reason", legend: "What is going on?", options: REPORT_REASONS, value: values.reason || "", error: errors.reason, cls: "choices-stack", hints: REPORT_GLOSS })}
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
