import { html, raw } from "../lib/html.js";
import { htmlResponse } from "../lib/http.js";
import { icon, spriteSheet, csrfInput, saveForm } from "./components.js";
import { unseenAlertCount } from "../lib/alerts.js";
import { turnstileOn } from "../lib/turnstile.js";

export const NOTICES = {
  saved: "Saved.",
  created: "Your profile is live.",
  hidden: "Hidden. It no longer shows in search.",
  shown: "It is live again.",
  deleted: "Deleted.",
  signedout: "You are signed out.",
  hello_sent: "Your hello is on its way. They will see it in their dashboard.",
  reported: "Thank you. We will take a look.",
  accepted: "You are connected. Their contact details are below.",
  declined: "Done. They will see a plain Not this time.",
  blocked: "Blocked. They cannot send you hellos or show up in your alerts.",
  dismissed: "Okay, we will skip that one.",
  muted: "Muted. You will not get alerts for that artist.",
  paused: "Alerts are paused.",
  resumed: "Alerts are back on.",
  tour_saved: "Your tour is saved.",
  withdrawn: "Hello withdrawn.",
  invite_withdrawn: "Invite withdrawn. It no longer works.",
  invite_revoked: "Invite withdrawn.",
  can_invite_on: "That member can invite people again.",
  can_invite_off: "Inviting is paused for that member.",
  tree_paused: "Inviting is paused for that member and everyone they invited. Their waiting invites are withdrawn.",
  moved: "Moved a batch of photos to R2.",
  suspended: "Suspended. They are signed out, hidden everywhere and cannot sign in.",
  already_suspended: "That member was already suspended.",
  restored: "Restored. They can sign in and their profiles are back. Inviting stays paused until you allow it.",
  not_suspended: "That member is not suspended.",
  report_done: "Done. The report is resolved and your note is in the action log.",
  report_gone: "Another admin already resolved that report. Nothing changed.",
  report_suspend_failed: "That member could not be suspended right now (already suspended or gone). Nothing changed.",
  test_sent: "Test email sent. Check your own inbox.",
  test_logged: "The test email was tried and did not go through. The email log shows the result.",
  suspended_no_invite: "That member is suspended, so their inviting stays paused. Restore them first.",
  notifications_saved: "Saved. Your email choices are updated.",
  name_saved: "Saved. Your name is updated.",
  unblocked: "Unblocked. They can send you hellos again.",
  alerts_saved: "Saved. Touring alerts for that space are updated.",
};

const LOGO = raw(`<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect x="5" y="3" width="22" height="26" rx="11" class="bm-window"/><rect x="9" y="8" width="14" height="17" rx="7" class="bm-glow"/><path d="M16 8v17M9 16.5h14" class="bm-bars"/></svg>`);

function navLinks(ctx, counts, mobile) {
  const p = ctx.url.pathname;
  const cur = (path) => (p === path || p.startsWith(path + "/") ? raw(' aria-current="page"') : "");
  const links = [
    html`<a href="/venues"${cur("/venues")}>Find a venue</a>`,
    html`<a href="/artists"${cur("/artists")}>Find an artist</a>`,
    html`<a href="/passing-through"${cur("/passing-through")}>Passing through</a>`,
  ];
  if (mobile) links.push(html`<a href="/safety"${cur("/safety")}>Safety</a>`);
  return links;
}

const curAttr = (ctx, test) => (test(ctx.url.pathname) ? raw(' aria-current="page"') : "");
const under = (p, path) => p === path || p.startsWith(path + "/");
const countBadge = (n, what) => (n ? html`<span class="count"><span class="sr">${n} ${what}</span><span aria-hidden="true">${n}</span></span>` : "");

function accountLinks(ctx, counts) {
  // Signed out: exactly the old single Sign in link.
  if (!ctx.user) return [html`<a class="btn btn-quiet" href="/signin">Sign in</a>`];
  const cur = (path) => curAttr(ctx, (p) => under(p, path));
  const links = [html`<a href="/dashboard/hellos"${cur("/dashboard/hellos")}>Hellos${countBadge(counts.hellos, "waiting")}</a>`];
  if (counts.ownsVenue) links.push(html`<a href="/dashboard/alerts"${cur("/dashboard/alerts")}>Alerts${countBadge(counts.alerts, "new")}</a>`);
  links.push(html`<a class="btn btn-quiet" href="/dashboard"${curAttr(ctx, (p) => p === "/dashboard")}>Dashboard</a>`);
  links.push(meMenu(ctx, "me-menu-desktop"));
  return links;
}

// The "Me" disclosure: Saved, Invites, Account, Notifications, Admin (admins only) and Sign out. A plain details element, so it works without JavaScript.
function meMenu(ctx, cls) {
  const p = ctx.url.pathname;
  const here = under(p, "/saved") || under(p, "/invites") || under(p, "/admin") || under(p, "/account");
  return html`<details class="me-menu ${cls}" data-me>
    <summary class="me-summary"${here ? raw(' aria-current="page"') : ""}>${icon("user")}<span class="tab-label">Me</span></summary>
    <div class="me-panel">
      <a href="/saved"${curAttr(ctx, (q) => under(q, "/saved"))}>Saved</a>
      <a href="/invites"${curAttr(ctx, (q) => under(q, "/invites"))}>Invites</a>
      <a href="/account"${curAttr(ctx, (q) => q === "/account" || (under(q, "/account") && !under(q, "/account/notifications")))}>Account</a>
      <a href="/account/notifications"${curAttr(ctx, (q) => under(q, "/account/notifications"))}>Notifications</a>
      ${ctx.user.is_admin ? html`<a href="/admin"${curAttr(ctx, (q) => under(q, "/admin"))}>Admin</a>` : ""}
      <form class="inline" method="post" action="/signout">${csrfInput(ctx)}<button class="btn btn-link" type="submit">Sign out</button></form>
    </div>
  </details>`;
}

// Phone tab bar for signed-in members. Hidden from 900 px up by CSS.
function tabBar(ctx, counts) {
  const p = ctx.url.pathname;
  const tab = (href, ic, label, current, badge = "") =>
    html`<li><a class="tab" href="${href}"${current ? raw(' aria-current="page"') : ""}>${icon(ic)}<span class="tab-label">${label}</span>${badge}</a></li>`;
  const find = counts.ownsVenue && !counts.ownsArtist ? "/artists" : "/venues";
  const findHere = under(p, "/venues") || under(p, "/artists") || under(p, "/passing-through");
  const meHere = under(p, "/saved") || under(p, "/invites") || under(p, "/admin") || under(p, "/account");
  return html`<nav class="tabbar" aria-label="You"><ul class="tabbar-list">
    ${tab("/dashboard", "home", "Home", p === "/dashboard")}
    ${tab(find, "search", "Find", findHere)}
    ${tab("/dashboard/hellos", "mail", "Hellos", under(p, "/dashboard/hellos"), countBadge(counts.hellos, "waiting"))}
    ${counts.ownsVenue ? tab("/dashboard/alerts", "bell", "Alerts", under(p, "/dashboard/alerts"), countBadge(counts.alerts, "new")) : ""}
    <li class="tab-me-item">${meMenu(ctx, "me-menu-bar")}</li>
  </ul></nav>`;
}

export async function page(ctx, opts) {
  const { title, description, body, scripts = [], bodyClass = "", status = 200, noindex = false, bar = "", accent = "", turnstile = false } = opts;
  const counts = { alerts: 0, hellos: 0, ownsVenue: false, ownsArtist: false };
  if (ctx.user) {
    const own = await ctx.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM venues WHERE user_id = ?1) AS v, (SELECT COUNT(*) FROM artists WHERE user_id = ?1) AS a`).bind(ctx.user.id).first();
    counts.ownsVenue = (own?.v || 0) > 0;
    counts.ownsArtist = (own?.a || 0) > 0;
    counts.alerts = await unseenAlertCount(ctx.env, ctx.user.id);
    const r = await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM hellos WHERE to_user_id = ? AND status = 'pending' AND seen_at IS NULL`).bind(ctx.user.id).first();
    counts.hellos = r?.n || 0;
  }
  const notice = NOTICES[ctx.url.searchParams.get("notice")] || null;
  const full = title ? `${title} | Pocket Venues` : "Pocket Venues | Music in living rooms, free for everyone";
  const desc = description || "Pocket Venues is a free place for musicians and people with a room to find each other. House concerts, no fees, no booking agents.";
  const doc = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${full}</title>
<meta name="description" content="${desc}">
<meta name="theme-color" content="#FBF6EE">
${noindex ? raw('<meta name="robots" content="noindex">') : ""}
<link rel="icon" href="/img/icon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/Fraunces-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/app.css">
</head>
<body class="${bodyClass} ${accent ? "accent-" + accent : ""}${ctx.user ? " has-tabbar" : ""}">
${spriteSheet()}
<a class="skip" href="#main">Skip to content</a>
${String(ctx.env.DEMO_MODE) === "true" ? html`<div class="proto-banner" role="note"><p>Prototype. Everything here is made up. Please don't enter real details.</p></div>` : ""}
<header class="site-header">
  <div class="wrap header-row">
    <a class="brand" href="/">${LOGO}<span class="brand-name">Pocket Venues</span></a>
    <nav class="nav-desktop" aria-label="Main">${navLinks(ctx, counts, false)}</nav>
    <div class="header-actions nav-desktop">${accountLinks(ctx, counts)}</div>
    <div class="header-mobile">
      ${ctx.user ? "" : html`<a class="btn btn-quiet" href="/signin">Sign in</a>`}
      <details class="menu" data-menu>
        <summary class="menu-btn"><span class="sr">Menu</span><svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></summary>
        <div class="menu-panel">
          <nav aria-label="Menu">${navLinks(ctx, counts, true)}</nav>
        </div>
      </details>
    </div>
  </div>
</header>
${notice ? html`<div class="wrap"><p class="notice" role="status">${icon("check")}<span>${notice}</span></p></div>` : ""}
<main id="main" tabindex="-1">${body}</main>
${bar}
${saveForm(ctx)}
${ctx.user ? tabBar(ctx, counts) : ""}
<footer class="site-footer">
  <div class="wrap footer-grid">
    <div>
      <p class="footer-brand">Pocket Venues</p>
      <p class="footer-text">A free place for musicians and people with a room to find each other. No fees, no booking agents, no ticketing.</p>
      <p class="footer-text small">This is a working prototype. Profiles marked Demo are made up.</p>
    </div>
    <nav aria-label="Footer">
      <ul class="footer-links">
        <li><a href="/about">About</a></li>
        <li><a href="/safety">Safety guide</a></li>
        <li><a href="/faq">Questions and answers</a></li>
        <li><a href="/passing-through">Passing through</a></li>
      </ul>
    </nav>
  </div>
</footer>
${turnstile && turnstileOn(ctx.env) ? raw('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>') : ""}
${scripts.map((s) => html`<script src="${s}" defer></script>`)}
<script src="/js/app.js" defer></script>
</body>
</html>`;
  return htmlResponse(doc, { status });
}

export async function notFound(ctx, msg) {
  return page(ctx, {
    title: "Page not found",
    status: 404,
    noindex: true,
    body: html`<section class="wrap narrow section"><h1 class="h1">We could not find that page</h1><p class="lead">${msg || "The link may be old, or the profile may be hidden."}</p><p class="page-actions"><a class="btn btn-primary" href="/">Back to the front door</a> <a class="btn btn-ghost" href="/venues">Find a venue</a></p></section>`,
  });
}

export async function forbidden(ctx, msg = "You do not have access to that.") {
  return page(ctx, { title: "No access", status: 403, noindex: true, body: html`<section class="wrap narrow section"><h1 class="h1">No access</h1><p class="lead">${msg}</p><p class="page-actions"><a class="btn btn-primary" href="/dashboard">Go to your dashboard</a></p></section>` });
}

export async function errorPage(ctx, status, title, msg) {
  return page(ctx, { title, status, noindex: true, body: html`<section class="wrap narrow section"><h1 class="h1">${title}</h1><p class="lead">${msg}</p><p class="page-actions"><a class="btn btn-primary" href="/">Back to the front door</a></p></section>` });
}
