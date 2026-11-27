/**
 * Pocket Venues: one Worker. Server-rendered HTML, D1, send_email, and a daily cron.
 * The Worker routes every request (run_worker_first); /css /js /fonts /img go to ASSETS.
 */
import { loadSession, touchLastSeen } from "./lib/auth.js";
import { loadSettings } from "./lib/settings.js";
import { secure, redirect } from "./lib/http.js";
import { runDigest } from "./lib/alerts.js";
import { cleanupExpired } from "./lib/cleanup.js";
import { gate, withRobots } from "./lib/gate.js";
import { errorPage, notFound } from "./views/layout.js";
import { serveImage } from "./routes/util.js";
import * as auth from "./routes/auth.js";
import * as onboarding from "./routes/onboarding.js";
import * as browse from "./routes/browse.js";
import * as prof from "./routes/profiles.js";
import * as tours from "./routes/tours.js";
import * as dash from "./routes/dashboard.js";
import * as hellos from "./routes/hellos.js";
import * as pages from "./routes/pages.js";
import * as invites from "./routes/invites.js";
import * as admin from "./routes/admin.js";
import * as adminReports from "./routes/adminreports.js";
import * as adminEmail from "./routes/adminemail.js";
import * as account from "./routes/account.js";
import * as saved from "./routes/saved.js";

const routes = [];
function add(method, pattern, handler) {
  const names = [];
  const re = new RegExp("^" + pattern.replace(/:([a-z]+)/g, (_, n) => (names.push(n), "([^/]+)")) + "/?$");
  routes.push({ method, re, names, handler });
}

add("GET", "", browse.homePage);
add("GET", "/search", browse.searchRedirect);
add("GET", "/artists", browse.artistsPage);
add("GET", "/venues", browse.venuesPage);
add("GET", "/passing-through", browse.passingPage);
add("GET", "/api/places", browse.placesApi);
add("GET", "/api/count", browse.countApi);
add("GET", "/a/:slug", prof.artistPage);
add("GET", "/v/:slug", prof.venuePage);
add("GET", "/t/:id", prof.tourViewPage);
add("GET", "/photo/:key", async (ctx) => (await serveImage(ctx.env, ctx.params.key, ctx.user?.id ?? null)) || notFound(ctx));

add("GET", "/signin", auth.signinPage);
add("POST", "/signin", auth.signinPost);
add("GET", "/auth/verify", auth.verifyPage);
add("POST", "/auth/verify", auth.verifyPost);
add("POST", "/signout", auth.signoutPost);
add("GET", "/welcome", onboarding.welcomePage);
add("POST", "/welcome", onboarding.welcomePost);
add("GET", "/welcome/done", onboarding.donePage);
add("GET", "/welcome/:kind", onboarding.startPage);
add("POST", "/welcome/:kind", onboarding.startPost);
add("GET", "/welcome/:kind/:id/:step", onboarding.stepPage);
add("POST", "/welcome/:kind/:id/:step", onboarding.stepPost);
add("GET", "/join", auth.joinPage);

add("GET", "/invites", invites.invitesPage);
add("POST", "/invites", invites.inviteCreate);
add("POST", "/invites/:id/withdraw", invites.inviteWithdraw);

add("GET", "/dashboard", dash.dashboardPage);
add("GET", "/dashboard/artists/new", prof.artistNewPage);
add("POST", "/dashboard/artists/new", prof.artistCreate);
add("GET", "/dashboard/artists/:id/edit", prof.artistEditPage);
add("POST", "/dashboard/artists/:id/edit", prof.artistUpdate);
add("POST", "/dashboard/artists/:id/edit/:tab", prof.artistSaveTab);
add("POST", "/dashboard/artists/:id/delete", prof.artistDelete);
add("POST", "/dashboard/artists/:id/hide", prof.artistHide);
add("GET", "/dashboard/venues/new", prof.venueNewPage);
add("POST", "/dashboard/venues/new", prof.venueCreate);
add("GET", "/dashboard/venues/:id/edit", prof.venueEditPage);
add("POST", "/dashboard/venues/:id/edit", prof.venueUpdate);
add("POST", "/dashboard/venues/:id/edit/:tab", prof.venueSaveTab);
add("POST", "/dashboard/venues/:id/delete", prof.venueDelete);
add("POST", "/dashboard/venues/:id/hide", prof.venueHide);
add("POST", "/dashboard/venues/:id/pause", dash.venuePause);
add("GET", "/dashboard/tours/new", tours.tourNewPage);
add("POST", "/dashboard/tours/new", tours.tourCreate);
add("GET", "/dashboard/tours/:id/edit", tours.tourEditPage);
add("POST", "/dashboard/tours/:id/edit", tours.tourUpdate);
add("POST", "/dashboard/tours/:id/delete", tours.tourDelete);
add("POST", "/dashboard/tours/:id/hide", tours.tourHide);
add("GET", "/dashboard/alerts", dash.alertsPage);
// Before the :id routes, which would otherwise take "setup-card" as an alert id.
add("POST", "/dashboard/alerts/setup-card/dismiss", dash.alertsCardDismiss);
add("POST", "/dashboard/alerts/:id/dismiss", dash.alertDismiss);
add("POST", "/dashboard/alerts/:id/mute", dash.alertMute);
add("GET", "/dashboard/hellos", hellos.helloListPage);
add("GET", "/dashboard/hellos/:id", hellos.helloPage);
add("POST", "/dashboard/hellos/:id/accept", hellos.helloAccept);
add("POST", "/dashboard/hellos/:id/decline", hellos.helloDecline);
add("POST", "/dashboard/hellos/:id/block", hellos.helloBlock);
add("POST", "/dashboard/hellos/:id/withdraw", hellos.helloWithdraw);
add("GET", "/hello/new", hellos.helloNewPage);
add("POST", "/hello/new", hellos.helloSend);
add("GET", "/report", (ctx) => hellos.reportPage(ctx));
add("POST", "/report", hellos.reportPost);

add("GET", "/account", account.accountPage);
add("GET", "/account/name", account.namePage);
add("POST", "/account/name", account.nameSave);
add("GET", "/account/blocked", account.blockedPage);
add("POST", "/account/blocked/:id/unblock", account.unblock);
add("GET", "/account/notifications", account.notificationsPage);
add("POST", "/account/notifications", account.notificationsSave);
add("POST", "/account/notifications/venues/:id", account.venueAlertsSave);

add("GET", "/saved", saved.savedPage);
add("POST", "/save", saved.savePost);

add("GET", "/about", pages.aboutPage);
add("GET", "/safety", pages.safetyPage);
add("GET", "/faq", pages.faqPage);
add("GET", "/robots.txt", pages.robots);
add("GET", "/admin", admin.adminHome);
add("GET", "/admin/members", admin.adminMembers);
add("GET", "/admin/members/:id", admin.adminMember);
add("GET", "/admin/members/:id/suspend", admin.adminSuspendPage);
add("GET", "/admin/log", admin.adminLog);
add("GET", "/admin/reports", adminReports.adminReports);
add("POST", "/admin/reports/:id/act", adminReports.adminReportAct);
add("GET", "/admin/email", adminEmail.adminEmail);
add("POST", "/admin/email/test", adminEmail.adminEmailTest);
add("GET", "/admin/invites", admin.adminInvites);
add("POST", "/admin/invites/:id/revoke", admin.adminInviteRevoke);
add("POST", "/admin/users/:id/can-invite", admin.adminCanInvite);
add("POST", "/admin/users/:id/pause-tree", admin.adminPauseTree);
add("POST", "/admin/users/:id/suspend", admin.adminSuspend);
add("POST", "/admin/users/:id/restore", admin.adminRestore);
add("GET", "/admin/photos", admin.adminPhotos);
add("POST", "/admin/images/move-to-r2", admin.adminMoveToR2);
add("GET", "/admin/settings", admin.adminSettings);
add("GET", "/admin/settings/open-signup", admin.adminOpenSignup);
add("POST", "/admin/settings", admin.adminSettingsSave);

const STATIC = /^\/(css|js|fonts|img)\//;

async function handle(request, env, execCtx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/{2,}/g, "/");

  const closed = await gate(request, env, path);
  if (closed) return closed;

  if (STATIC.test(path)) {
    const res = await env.ASSETS.fetch(request);
    const h = secure(new Headers(res.headers));
    h.set("Cache-Control", path.startsWith("/fonts/") ? "public, max-age=31536000, immutable" : "public, max-age=300");
    return new Response(res.body, { status: res.status, headers: h });
  }

  const method = request.method === "HEAD" ? "GET" : request.method;
  const session = await loadSession(env, request).catch(() => null);
  const ctx = { request, env, execCtx, url, method: request.method, user: session?.user || null, session: session?.session || null, params: {} };
  // One cheap read per page request: admin settings (signup mode) take effect on the next request, no deploy.
  ctx.settings = await loadSettings(env);
  // A signed-in member's last seen time, written at most once an hour and after the response when the platform allows.
  if (ctx.user) await touchLastSeen(env, ctx.user, typeof execCtx?.waitUntil === "function" ? (p) => execCtx.waitUntil(p) : null);

  let matched = null;
  let pathExists = false;
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    pathExists = true;
    if (r.method !== method) continue;
    matched = { r, m };
    break;
  }
  try {
    if (!matched) {
      if (pathExists) return await errorPage(ctx, 405, "That is not allowed here", "Use the buttons on the page instead.");
      return await notFound(ctx);
    }
    // A path with broken percent-encoding (/a/%E0%A4%A) is just a page that does not exist.
    try {
      matched.r.names.forEach((n, i) => (ctx.params[n] = decodeURIComponent(matched.m[i + 1])));
    } catch {
      return await notFound(ctx);
    }
    const res = await matched.r.handler(ctx);
    return request.method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
  } catch (e) {
    if (e instanceof Response) return e;
    console.error("pocket-venues error:", e?.stack || e?.message || e);
    try {
      return await errorPage(ctx, 500, "Something broke on our side", "It is not you. Please try again in a moment.");
    } catch {
      return new Response("Something broke on our side.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }
}

export default {
  async fetch(request, env, execCtx) {
    let res;
    try {
      res = await handle(request, env, execCtx);
    } catch (e) {
      // Last resort: nothing above should throw, but a friendly page beats a stack trace.
      console.error("pocket-venues fatal:", e?.stack || e?.message || e);
      res = new Response("Something broke on our side. Please try again in a moment.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return withRobots(res, env);
  },

  async scheduled(event, env, execCtx) {
    execCtx.waitUntil(
      (async () => {
        try {
          await cleanupExpired(env);
        } catch (e) {
          console.error("cleanup failed:", e?.message || e);
        }
        await runDigest(env);
      })()
    );
  },
};
