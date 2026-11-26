import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { nowIso, fmtDay } from "../lib/dates.js";
import { REPORT_REASONS, label } from "../lib/options.js";
import { page, notFound } from "../views/layout.js";
import { icon, csrfInput, emptyState } from "../views/components.js";
import { mutation, requireUser, idParam } from "./util.js";
import { gateOn } from "../lib/gate.js";
import { pagination } from "../views/components.js";
import { fmtRange } from "../lib/dates.js";
import { adminNav } from "./admin.js";
import { inviteOnly } from "../lib/invites.js";
import { logAction } from "../lib/adminlog.js";

const ext = (href, text) => html`<a href="${href}" rel="nofollow noopener" target="_blank">${text}${icon("external", "icon-inline")}</a>`;

export async function aboutPage(ctx) {
  return page(ctx, {
    title: "About",
    body: html`<section class="wrap prose-page section">
      <p class="eyebrow">About</p>
      <h1 class="h1">A small, free place for live music at home</h1>
      <p class="lead">Pocket Venues helps musicians and people with a room find each other. That is all it does, and we want to keep it that way.</p>
      <h2 class="h3">What we believe</h2>
      <ul class="bullets">
        <li>Music sounds better in a room with people who came to listen.</li>
        <li>Hosts and artists should not pay a platform to meet each other.</li>
        <li>You should decide who gets your phone number and your address, and when.</li>
      </ul>
      <h2 class="h3">What we do not do</h2>
      <p>We do not book shows, sell tickets, take a cut, handle money, or run a chat inbox. After two people say yes to each other, they talk on their own. We are a directory with a front door that locks.</p>
      <h2 class="h3">A prototype</h2>
      <p>This site is an early version. The profiles marked Demo are made up so you can see how things work. Real profiles are coming soon.</p>
      <p><a class="btn btn-primary" href="/venues">Find a venue</a> <a class="btn btn-ghost" href="/artists">Find an artist</a></p>
    </section>`,
  });
}

export async function safetyPage(ctx) {
  return page(ctx, {
    title: "Safety guide",
    description: "Plain advice for hosts and artists on meeting safely, sharing addresses, and what to do when something feels off.",
    body: html`<section class="wrap prose-page section">
      <p class="eyebrow">Safety guide</p>
      <h1 class="h1">Meet safely, on your terms</h1>
      <p class="lead">Most house concerts are warm and uneventful. A few habits keep them that way. This is general information, not legal advice.</p>
      <div class="safety-grid">
        <section class="rail-card" aria-labelledby="sh"><h2 class="h3" id="sh">${icon("home")}If you host</h2>
          <ul class="bullets">
            <li><strong>Talk first.</strong> Say hello in the app, then trade a few messages or a short call before you share anything else.</li>
            <li><strong>Hold your address back.</strong> Share it only after you have talked and feel comfortable. Pocket Venues never shows it.</li>
            <li><strong>Meet in public first</strong> if you can, or have a friend there the first time.</li>
            <li><strong>Ask for a video or a reference.</strong> A real artist will not mind.</li>
            <li><strong>Be clear about the plan.</strong> Who comes, how long, where people park, and whether anyone is staying over.</li>
            <li><strong>Trust your gut.</strong> You never owe anyone a yes. Not this time is a full answer.</li>
          </ul>
        </section>
        <section class="rail-card" aria-labelledby="sa"><h2 class="h3" id="sa">${icon("music")}If you play</h2>
          <ul class="bullets">
            <li><strong>Tell someone where you are going.</strong> Share the address and the time with a friend before you head out.</li>
            <li><strong>Never pay to play.</strong> Hosts do not charge artists. If someone asks for money up front, walk away and report it.</li>
            <li><strong>Confirm in writing.</strong> Date, time, pay, what you need, and whether there is a place to stay.</li>
            <li><strong>Be careful with lodging.</strong> If you will sleep over, agree on it plainly and ahead of time. Have a backup.</li>
            <li><strong>Check the room.</strong> Look up the host, ask who else will be there, and keep your own transport.</li>
            <li><strong>Leave if it feels wrong.</strong> The show can wait. You cannot.</li>
          </ul>
        </section>
      </div>
      <h2 class="h3">How Pocket Venues protects you</h2>
      <ul class="bullets">
        <li>Contact details are never public. They show up only after someone accepts your hello.</li>
        <li>Venue pages show a town, never a street address.</li>
        <li>You can block anyone. A blocked person cannot write to you again and does not appear in your alerts.</li>
        <li>Every profile, tour and hello has a Report link. A person reads every report.</li>
        <li>Accounts are for people 18 and older. Hosts choose whether their shows are all ages.</li>
      </ul>
      <h2 class="h3">If something goes wrong</h2>
      <ul class="bullets">
        <li>In an emergency, call 911.</li>
        <li>If you are in crisis or worried about someone, call or text 988 any time in the US.</li>
        <li>Use the Report link on the profile or hello so we can act.</li>
      </ul>
      <p class="small muted">Pocket Venues is a directory. We do not vet, book or endorse anyone, and we are not a party to any event. Meetings are at your own risk, so use good judgment.</p>
    </section>`,
  });
}

export async function faqPage(ctx) {
  const qa = [
    ["What is a house concert?", html`<p>A live show in a home, barn, backyard or small space, usually with 15 to 50 people who came to listen. The host provides the room. The audience usually gives what they can, and it goes to the artist.</p>`],
    ["Does it cost anything?", html`<p>No. Pocket Venues is free for hosts and artists. We do not take a cut, sell tickets or handle money. Whatever the artist and host agree on is between them.</p>`],
    ["Do you book the shows?", html`<p>No. We help you find each other. After you both say yes, you talk on your own and set the details.</p>`],
    ["Is my address public?", html`<p>No. Venue pages show only a town. The street address you enter is visible to you alone, and you decide when to share it.</p>`],
    ["Who sees my phone number or email?", html`<p>Only a person whose hello you accepted, or whose hello accepted yours. Nobody else, ever.</p>`],
    ["Do I need insurance to host?", html`<p>Many homeowners policies include personal liability coverage, but limits and exclusions vary, and alcohol can matter. If you plan to host often, or to charge, call your insurer or agent and ask. We cannot give insurance advice.</p>`],
    ["Do I need a music license?", html`<p>Artists playing their own original songs are not the usual concern. Hosts who present recurring public shows with cover songs can run into licensing rules from groups like ASCAP and BMI. Private, invitation-only gatherings are the lowest risk. Folk Alliance International has an agreement with ASCAP and BMI for private-home house concerts. Read ${ext("https://folk.org/resources/pro-house-concert-agreement", "the Folk Alliance page")} and check with ${ext("https://www.ascap.com", "ASCAP")} or ${ext("https://www.bmi.com", "BMI")} if you are unsure. This is general information, not legal advice.</p>`],
    ["What about noise, zoning and neighbors?", html`<p>Local rules differ from town to town. Talk to the neighbors, keep shows by invitation, end at a sensible hour, and choose acoustic music if walls are thin. Some towns have rules about events at home, so a quick call to the town office is worth it.</p>`],
    ["Can kids come, or play?", html`<p>Accounts are for people 18 and older. Hosts mark whether a show is all ages, and they decide who they welcome. Rules about minors performing, especially for pay, vary by state, so check before you plan one.</p>`],
    ["What if I do not want to host someone?", html`<p>Say Not this time, or block. You never need to give a reason, and they will see only a plain Not this time.</p>`],
    ["What does Passing through do?", html`<p>An artist on the road posts the towns and dates. Hosts who turned on touring alerts and live near the route get a short heads up and can say hello. Hosts' names and addresses are never shown to artists in this step.</p>`],
    ["How do I report a problem?", html`<p>Use the Report link on any profile, tour or hello. A person reads it. In an emergency, call 911.</p>`],
  ];
  if (inviteOnly(ctx.env, ctx.settings)) qa.splice(-1, 0, ["How do I join?", html`<p>Pocket Venues is invite-only for now. A member sends you a link by email or text, and the link lets you make your account. Once you are in, you can invite people you would vouch for, from the Invite someone card on your dashboard. No invite yet? Ask a member, or join the waitlist at ${ext("https://pocketvenues.com", "pocketvenues.com")}.</p>`]);
  return page(ctx, {
    title: "Questions and answers",
    body: html`<section class="wrap prose-page section">
      <p class="eyebrow">Questions and answers</p>
      <h1 class="h1">The things people ask first</h1>
      <p class="lead">Short, plain answers. None of this is legal advice. When money, insurance or licensing is on the line, ask a professional.</p>
      <div class="faq">${qa.map(([q, a], i) => html`<details class="faq-item" ${i === 0 ? raw("open") : ""}><summary>${q}</summary><div class="faq-a">${a}</div></details>`)}</div>
      <p class="small muted">Pocket Venues is a directory. We do not give legal, tax or insurance advice, and we are not a party to any event.</p>
    </section>`,
  });
}

export async function robots(ctx) {
  // On a private preview nothing is for crawlers.
  const text = gateOn(ctx.env) ? "User-agent: *\nDisallow: /\n" : "User-agent: *\nDisallow: /dashboard\nDisallow: /admin\nDisallow: /api\nDisallow: /hello\nDisallow: /auth\nDisallow: /report\n";
  return new Response(text, { headers: { "Content-Type": "text/plain" } });
}

// ---------------- admin ----------------
const REPORTS_PER_PAGE = 25;

function requireAdmin(ctx) {
  if (!ctx.user || !ctx.user.is_admin) return false;
  return true;
}

function parseSnapshot(s) {
  try {
    const v = JSON.parse(s || "null");
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

const profileLink = (p) => (p && p.slug ? html`<a href="/${p.type === "artist" ? "a" : "v"}/${p.slug}">${p.name}</a>` : html`${p?.name || "a deleted profile"}`);

/** What the report was about, as it stood when it was filed. */
function snapshotView(x) {
  const sn = parseSnapshot(x.snapshot);
  if (!sn) return x.details ? "" : html`<p class="muted small">No snapshot was saved for this older report.</p>`;
  if (sn.kind === "hello") {
    return html`<div class="report-snap"><p class="small muted">The hello, as it was reported${sn.sent_at ? ` (sent ${String(sn.sent_at).slice(0, 10)}, ${sn.status})` : ""}</p>
      <p class="hello-note">${sn.note}</p>
      ${sn.date_from ? html`<p class="small">${icon("calendar")} ${fmtRange(sn.date_from, sn.date_to || sn.date_from)}</p>` : ""}
      <p class="small">From: ${profileLink({ ...sn.sender })} (${sn.sender?.type}) to ${profileLink({ ...sn.recipient })} (${sn.recipient?.type})</p></div>`;
  }
  return html`<div class="report-snap"><p class="small muted">As it was when reported</p><p><strong>${sn.name}</strong>${sn.artist ? html` by ${sn.artist}` : ""}</p>${sn.text ? html`<p class="hello-note">${sn.text}</p>` : ""}</div>`;
}

export async function adminReports(ctx) {
  if (!requireAdmin(ctx)) return notFound(ctx);
  const pageNo = Math.max(1, parseInt(ctx.url.searchParams.get("page"), 10) || 1);
  const counts = await ctx.env.DB.prepare(`SELECT COUNT(*) AS total, SUM(resolved_at IS NULL) AS open FROM reports`).first();
  const total = counts?.total || 0;
  const pages = Math.max(1, Math.ceil(total / REPORTS_PER_PAGE));
  const cur = Math.min(pageNo, pages);
  const r = await ctx.env.DB.prepare(
    `SELECT r.*, u.email AS reporter_email,
       CASE r.target_type WHEN 'artist' THEN (SELECT name FROM artists WHERE id = r.target_id) WHEN 'venue' THEN (SELECT name FROM venues WHERE id = r.target_id)
            WHEN 'tour' THEN (SELECT title FROM tours WHERE id = r.target_id) ELSE 'a hello' END AS target_name,
       CASE r.target_type WHEN 'artist' THEN (SELECT slug FROM artists WHERE id = r.target_id) WHEN 'venue' THEN (SELECT slug FROM venues WHERE id = r.target_id) ELSE NULL END AS target_slug
     FROM reports r JOIN users u ON u.id = r.reporter_user_id ORDER BY (r.resolved_at IS NULL) DESC, r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`
  ).bind(REPORTS_PER_PAGE, (cur - 1) * REPORTS_PER_PAGE).all();
  const body = html`<section class="wrap section">
    ${adminNav("Reports")}
    <h1 class="h1">Reports</h1>
    <p class="muted">${counts?.open || 0} open of ${total}. Hiding a profile removes it from search and public pages. The owner can still see it.</p>
    ${r.results.length
      ? html`<div class="hello-list">${r.results.map((x) => html`<article class="hello-row ${x.resolved_at ? "hello-declined" : ""}">
          <div class="hello-head"><h2 class="hello-name">${x.target_type}: ${x.target_slug ? html`<a href="/${x.target_type === "artist" ? "a" : "v"}/${x.target_slug}">${x.target_name || "deleted"}</a>` : x.target_name || "deleted"}</h2><p class="muted small">${label(REPORT_REASONS, x.reason)} · reported by ${x.reporter_email} · ${x.created_at.slice(0, 10)}</p></div>
          ${x.details ? html`<p class="hello-note">${x.details}</p>` : ""}
          ${snapshotView(x)}
          ${x.resolved_at ? html`<p class="muted small">Resolved ${x.resolved_at.slice(0, 10)}</p>` : html`<div class="hello-actions">
            ${["artist", "venue", "tour"].includes(x.target_type) ? html`<form class="inline" method="post" action="/admin/reports/${x.id}/hide">${csrfInput(ctx)}<button class="btn btn-danger" type="submit">Hide profile</button></form>` : ""}
            ${x.target_type === "hello" && x.sender_id ? html`<form class="inline" method="post" action="/admin/reports/${x.id}/hide-sender">${csrfInput(ctx)}<button class="btn btn-danger" type="submit">Hide sender profile</button></form>` : ""}
            <form class="inline" method="post" action="/admin/reports/${x.id}/dismiss">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Dismiss</button></form></div>`}
        </article>`)}</div>${pagination(new URLSearchParams(), cur, pages)}`
      : emptyState({ title: "No reports", text: "Nothing to look at. That is a good sign." })}
  </section>`;
  return page(ctx, { title: "Reports", body, noindex: true });
}

/** The action log note for a report action, until the reports queue asks the admin for one (card 1.9). */
const reportNote = (rep) => `From report ${rep.id}: ${label(REPORT_REASONS, rep.reason)}`;

export async function adminHide(ctx) {
  await mutation(ctx);
  if (!requireAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const rep = id && (await ctx.env.DB.prepare(`SELECT * FROM reports WHERE id = ?`).bind(id).first());
  if (!rep) return notFound(ctx);
  const table = { artist: "artists", venue: "venues", tour: "tours" }[rep.target_type];
  if (table) await ctx.env.DB.prepare(`UPDATE ${table} SET admin_hidden = 1 WHERE id = ?`).bind(rep.target_id).run();
  await ctx.env.DB.prepare(`UPDATE reports SET resolved_at = ? WHERE id = ?`).bind(nowIso(), id).run();
  if (table) await logAction(ctx.env, { adminId: ctx.user.id, action: "profile_hidden", targetType: rep.target_type, targetId: rep.target_id, note: reportNote(rep) });
  else await logAction(ctx.env, { adminId: ctx.user.id, action: "report_dismissed", targetType: "report", targetId: id, note: reportNote(rep) });
  return redirect("/admin/reports");
}

/** For a reported hello: hide the profile that sent it. The hello and the snapshot stay as evidence. */
export async function adminHideSender(ctx) {
  await mutation(ctx);
  if (!requireAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  const rep = id && (await ctx.env.DB.prepare(`SELECT * FROM reports WHERE id = ? AND target_type = 'hello' AND sender_id IS NOT NULL`).bind(id).first());
  if (!rep) return notFound(ctx);
  const table = { artist: "artists", venue: "venues" }[rep.sender_type];
  if (table) {
    await ctx.env.DB.prepare(`UPDATE ${table} SET admin_hidden = 1 WHERE id = ?`).bind(rep.sender_id).run();
    // A reported sender stops inviting too (admins are never paused).
    await ctx.env.DB.prepare(`UPDATE users SET can_invite = 0 WHERE is_admin = 0 AND id = (SELECT user_id FROM ${table} WHERE id = ?)`).bind(rep.sender_id).run();
  }
  await ctx.env.DB.prepare(`UPDATE reports SET resolved_at = ? WHERE id = ?`).bind(nowIso(), id).run();
  await logAction(ctx.env, table
    ? { adminId: ctx.user.id, action: "sender_hidden", targetType: rep.sender_type, targetId: rep.sender_id, note: reportNote(rep) }
    : { adminId: ctx.user.id, action: "report_dismissed", targetType: "report", targetId: id, note: reportNote(rep) });
  return redirect("/admin/reports");
}

export async function adminDismiss(ctx) {
  await mutation(ctx);
  if (!requireAdmin(ctx)) return notFound(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  const rep = await ctx.env.DB.prepare(`SELECT id, reason FROM reports WHERE id = ?`).bind(id).first();
  if (!rep) return notFound(ctx);
  await ctx.env.DB.prepare(`UPDATE reports SET resolved_at = ? WHERE id = ?`).bind(nowIso(), id).run();
  await logAction(ctx.env, { adminId: ctx.user.id, action: "report_dismissed", targetType: "report", targetId: id, note: reportNote(rep) });
  return redirect("/admin/reports");
}
