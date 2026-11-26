import { html, raw } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { createLoginLink, signinAllowed, spendLoginToken, tokenEmail, upsertUserOnLogin, startSession, endSession, clearSessionCookie, safeNext, EMAIL_RE } from "../lib/auth.js";
import { inviteOnly, findValidInvite, claimInviteAndCreateUser } from "../lib/invites.js";
import { verifyTurnstile, TURNSTILE_FAIL_MESSAGE } from "../lib/turnstile.js";
import { nowIso } from "../lib/dates.js";
import { Fields } from "../lib/validate.js";
import { page, errorPage } from "../views/layout.js";
import { textField, checkField, choiceGroup, errorSummary, csrfInput, icon, turnstileWidget } from "../views/components.js";
import { mutation, halt } from "./util.js";

const MIN_FILL = 2;

const waitUntilOf = (ctx) => (ctx.execCtx && typeof ctx.execCtx.waitUntil === "function" ? (p) => ctx.execCtx.waitUntil(p) : null);

const heading = (ctx) => (inviteOnly(ctx.env, ctx.settings) ? "Sign in" : "Sign in or make an account");

/** Shown under the sign-in form and the "check your email" answer, so nobody can tell members from non-members. */
const inviteLine = (ctx) =>
  inviteOnly(ctx.env, ctx.settings)
    ? html`<p class="small muted">New here? Pocket Venues is invite-only for now. Ask a member for an invite, or join the waitlist at <a href="https://pocketvenues.com" rel="noopener">pocketvenues.com</a>.</p>`
    : "";

function signinForm(ctx, { email = "", next = "", error = "", invite = "" } = {}) {
  const ts = Math.floor(Date.now() / 1000);
  return html`<form class="stack" method="post" action="/signin" novalidate>
    ${error ? html`<div class="error-summary" role="alert" tabindex="-1" data-focus-me><p>${error}</p></div>` : ""}
    ${textField({ name: "email", label: "Your email address", type: "email", value: email, autocomplete: "email", inputmode: "email", required: true, hint: "We will send you a link. No password to remember." })}
    <input type="hidden" name="next" value="${next}">
    <input type="hidden" name="invite" value="${invite}">
    <input type="hidden" name="_ts" value="${ts}">
    <div class="hp" aria-hidden="true"><label>Leave this field empty<input type="text" name="_hp" value="" tabindex="-1" autocomplete="off"></label></div>
    ${turnstileWidget(ctx, "signin", "Signing in")}
    <button class="btn btn-primary btn-block" type="submit">Email me a sign-in link</button>
  </form>`;
}

export async function signinPage(ctx) {
  if (ctx.user) return redirect(ctx.user.adult_confirmed_at ? "/dashboard" : "/welcome");
  const next = safeNext(ctx.url.searchParams.get("next")) || "";
  return page(ctx, {
    title: "Sign in",
    noindex: true,
    turnstile: true,
    body: html`<section class="wrap auth-wrap"><div class="auth-card">
      <h1 class="h2">${heading(ctx)}</h1>
      <p class="muted">${inviteOnly(ctx.env, ctx.settings) ? "One link, one click." : "One link, one click. The same page works for both."}</p>
      ${signinForm(ctx, { next })}
      ${inviteLine(ctx)}
      <p class="small muted">By continuing you confirm you are 18 or older. Read our <a href="/safety">safety guide</a> before you meet anyone.</p>
    </div></section>`,
  });
}

function invalidInvitePage(ctx) {
  return page(ctx, {
    title: "This invite does not work",
    status: 410,
    noindex: true,
    body: html`<section class="wrap auth-wrap"><div class="auth-card">
      <h1 class="h2">This invite link does not work</h1>
      <p>It may have been used, expired or withdrawn. Ask the person who sent it for a new one.</p>
      <p><a class="btn btn-primary" href="/signin">Sign in</a></p>
    </div></section>`,
  });
}

/** An invite link: names the inviter and shows the same sign-in form, carrying the code. */
export async function joinPage(ctx) {
  if (ctx.user) return redirect("/dashboard");
  if (!inviteOnly(ctx.env, ctx.settings)) return redirect("/signin");
  const invite = await findValidInvite(ctx.env, ctx.url.searchParams.get("code"));
  if (!invite) return invalidInvitePage(ctx);
  const who = invite.inviter_name || "A Pocket Venues member";
  return page(ctx, {
    title: "You are invited",
    noindex: true,
    turnstile: true,
    body: html`<section class="wrap auth-wrap"><div class="auth-card">
      <p class="eyebrow">You are invited</p>
      <h1 class="h2">${who} invited you to Pocket Venues</h1>
      ${invite.note ? html`<blockquote class="invite-note">${invite.note}</blockquote>` : ""}
      <p class="muted">Pocket Venues is a free place for musicians and people with a room to find each other. Enter your email and we will send you a link to start.</p>
      ${signinForm(ctx, { invite: ctx.url.searchParams.get("code") })}
      <p class="small muted">By continuing you confirm you are 18 or older. Read our <a href="/safety">safety guide</a> before you meet anyone.</p>
    </div></section>`,
  });
}

export async function signinPost(ctx) {
  const form = await mutation(ctx, { auth: false, csrf: false });
  const f = new Fields(form);
  const email = f.get("email").toLowerCase();
  const next = safeNext(f.get("next")) || "";
  const code = f.get("invite");

  // Honeypot: a person never sees this field. Look like success, do nothing.
  if (f.get("_hp") !== "") return checkPage(ctx, { link: null, emailed: true, email });

  const ts = parseInt(f.get("_ts"), 10) || 0;
  const age = Math.floor(Date.now() / 1000) - ts;
  if (ts <= 0 || age < MIN_FILL || age > 86400) {
    return page(ctx, { title: "Sign in", status: 400, noindex: true, turnstile: true, body: html`<section class="wrap auth-wrap"><div class="auth-card"><h1 class="h2">That was quick</h1><p>${age < 0 || age > 86400 || !ts ? "This page is out of date. Please reload it and try again." : "Please take a breath and try again."}</p>${signinForm(ctx, { email, next, invite: code })}</div></section>` });
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return page(ctx, { title: "Sign in", status: 422, noindex: true, turnstile: true, body: html`<section class="wrap auth-wrap"><div class="auth-card"><h1 class="h2">${heading(ctx)}</h1>${signinForm(ctx, { email, next, invite: code, error: "That email address does not look right." })}</div></section>` });
  }
  const human = await verifyTurnstile(ctx.env, ctx.request, form, "signin");
  if (!human.ok) {
    return page(ctx, { title: "Sign in", status: 422, noindex: true, turnstile: true, body: html`<section class="wrap auth-wrap"><div class="auth-card"><h1 class="h2">${heading(ctx)}</h1>${signinForm(ctx, { email, next, invite: code, error: TURNSTILE_FAIL_MESSAGE })}</div></section>` });
  }
  if (!(await signinAllowed(ctx.env, ctx.request, email))) {
    return page(ctx, { title: "Too many tries", status: 429, noindex: true, body: html`<section class="wrap auth-wrap"><div class="auth-card"><h1 class="h2">Too many tries</h1><p>We have sent a few links to this address or network already. Please wait about 15 minutes, then try again. The newest link we sent still works.</p></div></section>` });
  }

  // A suspended member is answered exactly like an address with no account, and never gets a working link. Invite-only: the
  // no-invite answer. Open signup: the "check your email" answer (in demo mode, with a decoy link like the one a stranger gets).
  const member = await ctx.env.DB.prepare(`SELECT suspended_at FROM users WHERE email = ?`).bind(email).first();
  if (member?.suspended_at) {
    if (inviteOnly(ctx.env, ctx.settings)) {
      await createLoginLink(ctx.env, ctx.request, email, next, { unknown: true, waitUntil: waitUntilOf(ctx) });
      return checkPage(ctx, { link: null, emailed: true, email, unknown: true });
    }
    const res = await createLoginLink(ctx.env, ctx.request, email, next, { decoyLink: true, waitUntil: waitUntilOf(ctx) });
    return checkPage(ctx, { link: res.link, emailed: res.emailed, email });
  }

  // Invites only gate account creation. A member signs in as always; a stranger needs a good code.
  let inviteId = null;
  if (inviteOnly(ctx.env, ctx.settings)) {
    if (!member) {
      const invite = code ? await findValidInvite(ctx.env, code) : null;
      // No invite: send nothing and give no working link, but do the same work as for a member (a decoy token and a log row)
      // and answer exactly like a real sign-in, so neither the page nor the response time reveals who is a member.
      if (!invite) {
        await createLoginLink(ctx.env, ctx.request, email, next, { unknown: true, waitUntil: waitUntilOf(ctx) });
        return checkPage(ctx, { link: null, emailed: true, email, unknown: true });
      }
      inviteId = invite.id;
    }
  }
  const res = await createLoginLink(ctx.env, ctx.request, email, next, { inviteId, waitUntil: waitUntilOf(ctx) });
  return checkPage(ctx, { link: res.link, emailed: res.emailed, email });
}

function checkPage(ctx, { link, emailed, email, unknown = false }) {
  const demo = String(ctx.env.DEMO_MODE) === "true";
  let rel = null;
  if (link) {
    const u = new URL(link);
    rel = u.pathname + u.search;
  }
  return page(ctx, {
    title: "Check your email",
    noindex: true,
    body: html`<section class="wrap auth-wrap"><div class="auth-card">
      <h1 class="h2">${demo ? "Your demo sign-in link" : "Check your email"}</h1>
      ${demo
        ? unknown
          ? html`<p>That address does not have an account. Pocket Venues is invite-only for now.</p>`
          : html`<p>This is a demo, so no email is sent. Use the link below to sign in as <strong>${email}</strong>.</p>
            ${rel ? html`<p><a class="btn btn-primary btn-block" data-demo-link href="${rel}">Open my sign-in link</a></p><p class="small muted">The link works once and lasts 15 minutes.</p>` : html`<p class="muted">That account is not available in the demo.</p>`}`
        : html`<p>If <strong>${email}</strong> is a good address, a sign-in link is on its way. It works once and lasts 15 minutes.</p><p class="small muted">Nothing arrived? Check spam, or try again in a minute.</p>`}
      ${inviteLine(ctx)}
    </div></section>`,
  });
}

export async function verifyPage(ctx) {
  const token = ctx.url.searchParams.get("token") || "";
  const email = await tokenEmail(ctx.env, token);
  if (!email) {
    return page(ctx, { title: "Link expired", status: 400, noindex: true, body: html`<section class="wrap auth-wrap"><div class="auth-card"><h1 class="h2">That link did not work</h1><p>Sign-in links work once and expire after 15 minutes. Ask for a new one and use it right away.</p><p><a class="btn btn-primary" href="/signin">Get a new link</a></p></div></section>` });
  }
  return page(ctx, {
    title: "Finish signing in",
    noindex: true,
    body: html`<section class="wrap auth-wrap"><div class="auth-card">
      <h1 class="h2">One more click</h1>
      <p class="signing-as">You are signing in as <strong>${email}</strong>.</p>
      <p>Press the button to finish signing in on this device. If that is not your address, close this page.</p>
      <form method="post" action="/auth/verify" class="stack"><input type="hidden" name="token" value="${token}"><button class="btn btn-primary btn-block" type="submit">Sign me in</button></form>
    </div></section>`,
  });
}

export async function verifyPost(ctx) {
  const form = await mutation(ctx, { auth: false, csrf: false });
  const token = String(form.get("token") || "");
  const spent = await spendLoginToken(ctx.env, token);
  if (!spent) return errorPage(ctx, 400, "That link did not work", "Sign-in links work once and expire after 15 minutes. Head back and ask for a new one.");
  let user = await ctx.env.DB.prepare(`SELECT * FROM users WHERE email = ?`).bind(spent.email).first();
  // Suspending spends their unused links, so this only catches a link spent in the same moment. Same answer as a dead link.
  if (user?.suspended_at) return errorPage(ctx, 400, "That link did not work", "Sign-in links work once and expire after 15 minutes. Head back and ask for a new one.");
  if (!user && inviteOnly(ctx.env, ctx.settings)) {
    // A new account. Spend the invite first (atomic), then create the user. An existing account never spends an invite.
    // Claim and account creation are one D1 batch (one transaction): if the user insert fails, the invite is not spent.
    const out = spent.invite_id ? await claimInviteAndCreateUser(ctx.env, spent.invite_id, spent.email) : "invalid";
    if (out === "invalid") return invalidInvitePage(ctx);
    user = await upsertUserOnLogin(ctx.env, spent.email); // "exists": the account appeared in between, so sign in and keep the invite
  } else {
    user = await upsertUserOnLogin(ctx.env, spent.email);
  }
  const { cookie } = await startSession(ctx.env, user.id);
  const dest = user.adult_confirmed_at ? safeNext(spent.next) || "/dashboard" : "/welcome";
  return redirect(dest, { cookies: [cookie] });
}

export async function signoutPost(ctx) {
  if (!ctx.user) {
    await mutation(ctx, { auth: false, csrf: false });
    return redirect("/");
  }
  await mutation(ctx, { adult: false });
  await endSession(ctx.env, ctx.request);
  return redirect("/?notice=signedout", { cookies: [clearSessionCookie()] });
}

// ---- welcome (first sign-in) ----
export async function welcomePage(ctx) {
  if (!ctx.user) halt(redirect("/signin?next=/welcome"));
  if (ctx.user.adult_confirmed_at) return redirect("/dashboard");
  return welcomeView(ctx, {}, {});
}

function welcomeView(ctx, values, errors) {
  return page(ctx, {
    title: "Welcome",
    noindex: true,
    status: Object.keys(errors).length ? 422 : 200,
    body: html`<section class="wrap auth-wrap"><div class="auth-card auth-wide">
      <h1 class="h2">Welcome. Let us get you set up</h1>
      <p class="muted">Two quick things, then you can build a profile.</p>
      <form class="stack" method="post" action="/welcome" novalidate>
        ${csrfInput(ctx)}
        ${errorSummary(errors)}
        ${textField({ name: "display_name", label: "What should people call you?", value: values.display_name || ctx.user.display_name || "", autocomplete: "name", required: true, error: errors.display_name, hint: "Your first name is fine. Hosts show up as Hosted by and your first name." })}
        ${choiceGroup({ name: "role", legend: "What brings you here?", options: { play: "I play music", host: "I have a room to host", both: "Both" }, value: values.role || "play", error: errors.role })}
        ${checkField({ name: "adult", label: "I am 18 or older", checked: values.adult })}
        ${errors.adult ? html`<p class="error">${icon("flag")}<span>${errors.adult}</span></p>` : ""}
        <button class="btn btn-primary" type="submit">Continue</button>
      </form>
    </div></section>`,
  });
}

export async function welcomePost(ctx) {
  const form = await mutation(ctx, { adult: false });
  const f = new Fields(form);
  const name = f.text("display_name", { label: "your name", min: 2, max: 60, required: true });
  const role = f.choice("role", { play: 1, host: 1, both: 1 }, "play");
  const adult = f.bool("adult");
  if (!adult) f.fail("adult", "Pocket Venues is for people 18 and older. Check the box to continue.");
  if (!f.ok) return welcomeView(ctx, { ...f.values, adult }, f.errors);
  await ctx.env.DB.prepare(`UPDATE users SET display_name = ?, role_pref = ?, adult_confirmed_at = COALESCE(adult_confirmed_at, ?) WHERE id = ?`)
    .bind(name, role, new Date().toISOString(), ctx.user.id).run();
  const dest = role === "host" ? "/dashboard/venues/new" : role === "both" ? "/dashboard/artists/new?then=venue" : "/dashboard/artists/new";
  return redirect(dest);
}
