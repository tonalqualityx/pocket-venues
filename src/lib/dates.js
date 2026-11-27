const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today's date (YYYY-MM-DD) in US Eastern time, so a stop ending today stays visible all day. */
export function today(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const UNKNOWN = "Date to be confirmed";

/** {y, m, d} for a real calendar date string, else null. Never throws. */
function parts(s) {
  if (!isDate(s)) return null;
  const [y, m, d] = String(s).split("-").map(Number);
  return { y, m, d };
}

/** "Nov 14-16", "Nov 28 - Dec 1", "Dec 30, 2026 - Jan 2, 2027". Plain hyphen only. Bad input gives plain words, never "undefined". */
export function fmtRange(from, to) {
  const a = parts(from);
  if (!a) return UNKNOWN;
  const b = (to ? parts(to) : null) || a;
  if (a.y === b.y && a.m === b.m && a.d === b.d) return `${MONTHS[a.m - 1]} ${a.d}`;
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m - 1]} ${a.d}-${b.d}`;
  if (a.y === b.y) return `${MONTHS[a.m - 1]} ${a.d} - ${MONTHS[b.m - 1]} ${b.d}`;
  return `${MONTHS[a.m - 1]} ${a.d}, ${a.y} - ${MONTHS[b.m - 1]} ${b.d}, ${b.y}`;
}

/** "Nov 14". */
export function fmtDay(s) {
  const p = parts(s);
  return p ? `${MONTHS[p.m - 1]} ${p.d}` : UNKNOWN;
}

/** "November 2026", or "Nov 2026" when short. */
export function fmtMonthYear(iso, short = false) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${(short ? MONTHS : MONTHS_LONG)[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Monday of the week containing the date, as YYYY-MM-DD. A bad date falls back to today so callers never throw. */
export function weekStart(s) {
  const base = isDate(s) ? s : today();
  const d = new Date(base + "T00:00:00Z");
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(s, n) {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Add months to a YYYY-MM-DD date, clamping the day (Aug 31 + 6 months = Feb 28). */
export function addMonths(s, n) {
  const [y, m, d] = s.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a, b) {
  return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
}

/** Stops may be at most this far ahead, and last at most this many days. */
export const STOP_MAX_MONTHS = 18;
export const STOP_MAX_DAYS = 14;

export function nowIso() {
  return new Date().toISOString();
}

export function addMinutes(iso, min) {
  return new Date(new Date(iso).getTime() + min * 60000).toISOString();
}

const DAY_MS = 86400000;
function plusDays(ymd, n) {
  return new Date(Date.parse(ymd + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
}

/** The "This weekend" window on passing through: Friday to Sunday. From Friday through Sunday it is today through that Sunday
 *  (Friday is Fri to Sun, Saturday is Sat to Sun, Sunday is that day); Monday to Thursday it is the coming Friday through that Sunday.
 *  Dates are US Eastern, like today(). */
export function thisWeekend(now = new Date()) {
  const t = today(now);
  const dow = new Date(t + "T00:00:00Z").getUTCDay(); // 0 Sunday .. 6 Saturday
  if (dow === 0) return { from: t, to: t };
  if (dow === 6) return { from: t, to: plusDays(t, 1) };
  if (dow === 5) return { from: t, to: plusDays(t, 2) };
  const fri = plusDays(t, 5 - dow);
  return { from: fri, to: plusDays(fri, 2) };
}

/** "Next 30 days": today through the day 30 days from today. */
export function nextDays(n = 30, now = new Date()) {
  const t = today(now);
  return { from: t, to: plusDays(t, n) };
}
