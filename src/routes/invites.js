import { html } from "../lib/html.js";
import { redirect } from "../lib/http.js";
import { EMAIL_RE, rateLimit } from "../lib/auth.js";
import { sendEmail } from "../lib/email.js";
import { nowIso } from "../lib/dates.js";
import { Fields } from "../lib/validate.js";
import { inviteAllowance, inviteOnly, createInvite, inviteLink, invitesLeft, inviteStatus, INVITE_DAILY_LIMIT, INVITE_NOTE_MAX, INVITE_DAYS } from "../lib/invites.js";
import { verifyTurnstile, TURNSTILE_FAIL_MESSAGE } from "../lib/turnstile.js";
import { page, notFound } from "../views/layout.js";
import { textField, textareaField, errorSummary, csrfInput, icon, emptyState, turnstileWidget } from "../views/components.js";
import { mutation, requireUser, idParam } from "./util.js";

const NO_LEFT = "You have used all your invites. Withdraw one that is waiting to get a spot back.";
const STATUS_LABEL = { waiting: "Waiting", expired: "Expired", withdrawn: "Withdrawn" };
const statusBadge = (st, name) =>
  st === "joined" ? html`<span class="badge badge-live">Joined${name ? html` as ${name}` : ""}</span>` : st === "waiting" ? html`<span class="badge badge-tour">Waiting</span>` : html`<span class="badge badge-muted">${STATUS_LABEL[st]}</span>`;

function inviteEmail(who, note, link) {
  const text = `${who} invited you to Pocket Venues.\n\n${note ? `They wrote: ${note}\n\n` : ""}Pocket Venues is a free place for musicians and people with a room to find each other, for house concerts. No fees, no booking agents.\n\nYour invite link works once and lasts ${INVITE_DAYS} days:\n${link}\n\nIf you were not expecting this, you can ignore this email.`;
  const page_ = html`<p>${who} invited you to Pocket Venues.</p>${note ? html`<blockquote>${note}</blockquote>` : ""}<p>Pocket Venues is a free place for musicians and people with a room to find each other, for house concerts. No fees, no booking agents.</p><p><a href="${link}">Accept your invite</a></p><p>The link works once and lasts ${INVITE_DAYS} days. If you were not expecting this, you can ignore this email.</p>`;
  return { text, html: page_.s };
}

async function listFor(ctx) {
  const r = await ctx.env.DB.prepare(
    `SELECT i.id, i.invitee_email, i.note, i.created_at, i.expires_at, i.used_at, i.revoked_at, u.display_name AS joined_name
     FROM invites i LEFT JOIN users u ON u.id = i.used_by_user_id WHERE i.inviter_user_id = ? ORDER BY i.id DESC LIMIT 100`
  ).bind(ctx.user.id).all();
  return r.results;
}

async function invitesView(ctx, { values = {}, errors = {}, status = 200, fresh = null } = {}) {
  const [rows, left] = await Promise.all([listFor(ctx), invitesLeft(ctx.env, ctx.user)]);
  const paused = ctx.user.can_invite === 0;
  const form = paused
    ? html`<p class="notice-inline">Inviting is paused on your account. If you think that is a mistake, use the Report link on any page or ask the person who invited you.</p>`
    : left === 0
      ? html`<p class="muted">You have used all your invites. If one of them goes unused, withdraw it below and the spot comes back.</p>`
      : html`<form class="stack" method="post" action="/invites" novalidate>
          ${csrfInput(ctx)}
          ${errorSummary(errors)}
          ${textField({ name: "email", label: "Their email address", type: "email", value: values.email || "", autocomplete: "off", inputmode: "email", required: true, error: errors.email, hint: "Only so you can keep track. They can sign up with any address." })}
          ${textareaField({ name: "note", label: "A note for them", value: values.note || "", chars: INVITE_NOTE_MAX, rows: 3, optional: true, hint: "They will see this on their invite." })}
          ${turnstileWidget(ctx, "invite", "Sending an invite")}
          <button class="btn btn-primary" type="submit">${icon("mail")}Create invite</button>
        </form>`;
  const body = html`<section class="wrap narrow section">
    <h1 class="h1">Invite someone</h1>
    <p class="lead">Pocket Venues is invite-only for now. Invite a musician or someone with a room you would vouch for.</p>
    <p class="muted" id="left">${left === null ? "As an admin you have no limit." : `${left} of ${inviteAllowance(ctx.env)} invites left.`}</p>
    ${fresh
      ? html`<div class="rail-card invite-fresh" role="status"><h2 class="h3">${icon("check")}Your invite is ready</h2>
          <p>${fresh.emailed ? html`We emailed it to <strong>${fresh.email}</strong>. You can also send the link yourself. It is shown only this once.` : "Send this link to them yourself. It is shown only this once."}</p>
          <p class="invite-link"><input class="input" type="text" name="invite_link" readonly value="${fresh.link}" aria-label="Invite link" data-invite-link></p>
          <p><button class="btn btn-ghost" type="button" data-copy-invite hidden>Copy link</button></p></div>`
      : ""}
    <div class="rail-card">${form}</div>
    <h2 class="h3">Your invites</h2>
    ${rows.length
      ? html`<div class="hello-list">${rows.map((x) => {
          const st = inviteStatus(x);
          return html`<article class="hello-row">
            <div class="hello-head"><h3 class="hello-name">${x.invitee_email || "No email"}</h3><p class="muted small">${statusBadge(st, x.joined_name)} Sent ${x.created_at.slice(0, 10)}${st === "waiting" ? ` · expires ${x.expires_at.slice(0, 10)}` : ""}</p></div>
            ${x.note ? html`<p class="small muted">Your note: ${x.note}</p>` : ""}
            ${st === "waiting" ? html`<div class="hello-actions"><form class="inline" method="post" action="/invites/${x.id}/withdraw">${csrfInput(ctx)}<button class="btn btn-ghost" type="submit">Withdraw</button></form></div>` : ""}
          </article>`;
        })}</div>`
      : emptyState({ title: "No invites yet", text: "When you invite someone, they show up here." })}
  </section>`;
  return page(ctx, { title: "Invite someone", body, noindex: true, status, turnstile: true, scripts: ["/js/invites.js"] });
}

export async function invitesPage(ctx) {
  requireUser(ctx);
  if (!inviteOnly(ctx.env)) return notFound(ctx);
  return invitesView(ctx);
}

export async function inviteCreate(ctx) {
  const form = await mutation(ctx);
  if (!inviteOnly(ctx.env)) return notFound(ctx);
  const f = new Fields(form);
  const email = f.get("email").toLowerCase();
  const note = f.text("note", { label: "your note", max: INVITE_NOTE_MAX, multiline: true });
  const values = { email, note };
  if (ctx.user.can_invite === 0) return invitesView(ctx, { values, status: 403 });
  if (!EMAIL_RE.test(email) || email.length > 254) f.fail("email", "That email address does not look right.");
  if (!f.ok) return invitesView(ctx, { values, errors: f.errors, status: 422 });

  const human = await verifyTurnstile(ctx.env, ctx.request, form, "invite");
  if (!human.ok) return invitesView(ctx, { values, errors: { email: TURNSTILE_FAIL_MESSAGE }, status: 422 });

  // Out of invites is its own answer and does not use up the daily limit.
  if ((await invitesLeft(ctx.env, ctx.user)) === 0) return invitesView(ctx, { values, errors: { email: NO_LEFT }, status: 422 });
  // Ten a day on top of the allowance. Admins seeding founders are not limited.
  if (!ctx.user.is_admin && !(await rateLimit(ctx.env, `invite:${ctx.user.id}`, INVITE_DAILY_LIMIT, 86400))) {
    return invitesView(ctx, { values, errors: { email: "That is a lot of invites for one day. Please try again tomorrow." }, status: 429 });
  }
  const made = await createInvite(ctx.env, ctx.user, { email, note });
  if (!made) return invitesView(ctx, { values, errors: { email: NO_LEFT }, status: 422 });

  const link = inviteLink(ctx.env, ctx.request, made.code);
  const demo = String(ctx.env.DEMO_MODE) === "true";
  let emailed = false;
  if (!demo) {
    const who = ctx.user.display_name || "A Pocket Venues member";
    const mail = inviteEmail(who, note, link);
    const sent = await sendEmail(ctx.env, { kind: "invite", to: email, subject: `${who} invited you to Pocket Venues`, text: mail.text, html: mail.html, logBody: false });
    emailed = sent.ok;
  }
  return invitesView(ctx, { fresh: { link, email, emailed } });
}

export async function inviteWithdraw(ctx) {
  await mutation(ctx);
  const id = idParam(ctx.params.id);
  if (!id) return notFound(ctx);
  // Owner only: another member's invite id looks exactly like one that does not exist.
  const res = await ctx.env.DB.prepare(
    `UPDATE invites SET revoked_at = ? WHERE id = ? AND inviter_user_id = ? AND used_at IS NULL AND revoked_at IS NULL`
  ).bind(nowIso(), id, ctx.user.id).run();
  if (!res.meta.changes) return notFound(ctx);
  return redirect("/invites?notice=invite_withdrawn");
}
