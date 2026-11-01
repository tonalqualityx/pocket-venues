import { isDate } from "./dates.js";
import { parseEmbed } from "./embeds.js";

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g;

export const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(CTRL, "").trim();
export const wordCount = (s) => clean(s).split(/\s+/).filter(Boolean).length;

export function validUrl(s) {
  try {
    const u = new URL(s);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && s.length <= 300;
  } catch {
    return false;
  }
}

export function validContact(method, value) {
  const v = clean(value);
  if (!v) return "Add a way for people to reach you.";
  if (v.length > 200) return "That is too long.";
  if (method === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return "That email address does not look right.";
  if (method === "phone" && (v.replace(/\D/g, "").length < 7 || !/^[+()\-.\s\d]{7,25}$/.test(v))) return "That phone number does not look right.";
  if (method === "website" && !validUrl(v)) return "Use a full web address that starts with https://";
  if (method === "instagram" && !(/^@?[A-Za-z0-9._]{1,30}$/.test(v) || validUrl(v))) return "Use your Instagram handle, like @yourname.";
  return null;
}

/** Collects values and errors while reading a FormData. */
export class Fields {
  constructor(form) {
    this.form = form;
    this.errors = {};
    this.values = {};
  }
  get(name) {
    const v = this.form.get(name);
    return typeof v === "string" ? clean(v) : "";
  }
  all(name) {
    return this.form.getAll(name).filter((v) => typeof v === "string").map(clean);
  }
  fail(name, msg) {
    if (!this.errors[name]) this.errors[name] = msg;
  }
  get ok() {
    return Object.keys(this.errors).length === 0;
  }
  text(name, { label, min = 0, max = 200, required = false, multiline = false } = {}) {
    let v = this.get(name);
    if (!multiline) v = v.replace(/\s+/g, " ");
    this.values[name] = v;
    if (!v) {
      if (required) this.fail(name, `Add ${label || name}.`);
      return v;
    }
    if (v.length < min) this.fail(name, `${cap(label || name)} needs at least ${min} characters.`);
    if (v.length > max) this.fail(name, `${cap(label || name)} can be at most ${max} characters.`);
    return v;
  }
  words(name, { label, max = 200, required = false } = {}) {
    const v = this.get(name);
    this.values[name] = v;
    if (!v && required) this.fail(name, `Add ${label || name}.`);
    const n = wordCount(v);
    if (n > max) this.fail(name, `${cap(label || name)} is ${n} words. The limit is ${max}.`);
    if (v.length > max * 20) this.fail(name, `${cap(label || name)} is too long.`);
    return v;
  }
  choice(name, map, def) {
    const v = this.get(name);
    this.values[name] = v;
    if (Object.prototype.hasOwnProperty.call(map, v)) return v;
    if (v && def === undefined) this.fail(name, "Pick one of the choices.");
    return def;
  }
  multi(name, allowed, { min = 0, max = 99, label } = {}) {
    const raw = [...new Set(this.all(name))];
    this.values[name] = raw;
    const set = allowed instanceof Set ? allowed : new Set(Array.isArray(allowed) ? allowed : Object.keys(allowed));
    const ok = raw.filter((x) => set.has(x));
    if (ok.length < min) this.fail(name, `Pick at least ${min} ${label || "choice"}${min > 1 ? "s" : ""}.`);
    if (ok.length > max) this.fail(name, `Pick at most ${max}.`);
    return ok;
  }
  bool(name) {
    const v = this.form.get(name);
    this.values[name] = v ? "1" : "";
    return v ? 1 : 0;
  }
  int(name, { min = 0, max = 1e9, label } = {}) {
    const v = this.get(name);
    this.values[name] = v;
    if (v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      this.fail(name, `${cap(label || name)} should be a whole number from ${min} to ${max}.`);
      return null;
    }
    return n;
  }
  url(name, { label } = {}) {
    const v = this.get(name);
    this.values[name] = v;
    if (!v) return null;
    if (!validUrl(v)) {
      this.fail(name, `${cap(label || "That link")} needs to start with https://`);
      return null;
    }
    return v;
  }
  date(name, { label, required = false } = {}) {
    const v = this.get(name);
    this.values[name] = v;
    if (!v) {
      if (required) this.fail(name, `Pick ${label || "a date"}.`);
      return null;
    }
    if (!isDate(v)) {
      this.fail(name, "That date does not look right.");
      return null;
    }
    return v;
  }
  embeds(prefix = "embed", count = 3) {
    const out = [];
    for (let i = 1; i <= count; i++) {
      const name = `${prefix}${i}`;
      const v = this.get(name);
      this.values[name] = v;
      if (!v) continue;
      const r = parseEmbed(v);
      if (!r.ok) this.fail(name, r.error);
      else if (!out.some((e) => e.url === r.url)) out.push({ kind: r.kind, url: r.url, embed: r.embed });
    }
    return out;
  }
  contact() {
    const method = this.choice("contact_method", { email: 1, phone: 1, website: 1, instagram: 1, other: 1 }, "email");
    const value = this.get("contact_value");
    this.values.contact_value = value;
    const err = validContact(method, value);
    if (err) this.fail("contact_value", err);
    return { method, value };
  }
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
