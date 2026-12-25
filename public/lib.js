// Helpers for the page that only compute: text, dates, replies, matching, encoding. Nothing here touches the page
// as it loads, so the tests (test/page.test.ts) import this file too.
export const LOCALE = "pl"; // dates and times

export const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// A rule is a search; its form has a field for who the mail is from, who it's to and the subject, and one for the rest as
// typed. A filter written twice counts the last time, as in a search (src/search.ts).
export function ruleFields(q) {
  const out = { from: "", to: "", subject: "", rest: "" }, rest = [];
  for (const [all, op, v] of q.matchAll(/(\w+):("[^"]*"|\S+)|"[^"]*"|\S+/g)) {
    const k = op?.toLowerCase(), text = v?.replace(/^"|"$/g, "").trim();
    if (["from", "to", "subject"].includes(k) && text) out[k] = text; else rest.push(all);
  }
  return { ...out, rest: rest.join(" ") };
}
export const ruleQuery = x => ["from", "to", "subject"].map(k => [k, x[k].replace(/"/g, " ").replace(/\s+/g, " ").trim()])
  .filter(([, v]) => v).map(([k, v]) => `${k}:${/\s/.test(v) ? `"${v}"` : v}`).concat(x.rest.trim() || []).join(" ");
// Which mail a rule is for, in words: "From shop.com, subject “invoice”". Other filters stay as typed.
export function ruleName(q) {
  const x = ruleFields(q), filters = /(^|\s)\w+:\S/.test(x.rest);
  const s = [x.from && `from ${x.from}`, x.to && `to ${x.to}`, x.subject && `subject “${x.subject}”`, x.rest && (filters ? x.rest : `with “${x.rest.replace(/"/g, "")}”`)].filter(Boolean).join(", ");
  return filters && s == x.rest ? s : s.slice(0, 1).toUpperCase() + s.slice(1);
}
export const q$ = o => new URLSearchParams(o).toString();
export const who = a => (a ? a.name || a.address : "");
export const full = a => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : "");
export const size = n => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB`;
// A file's name cut in the middle when it doesn't fit: the start ends in "…", the end with its extension stays.
export const fileName = n => {
  const d = n.lastIndexOf("."), k = Math.max(0, (d > 0 && n.length - d <= 8 ? d : n.length) - 5);
  return `<span class="nm"><span>${esc(n.slice(0, k))}</span><span>${esc(n.slice(k))}</span></span>`;
};
// The next or previous of n things (the arrow keys), going round at the ends.
export const cycle = (i, d, n) => (i + d + n) % Math.max(1, n);
// A message's attachments, as the composer keeps them (forwarding, drafts).
export const attRefs = b => b.attachments.map(a => ({ f: b.f, uid: b.uid, i: a.i, name: a.name, size: a.size }));

// ---- dates ----
const hm = d => d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
const daysBetween = (a, b) => Math.round((new Date(b.toDateString()) - new Date(a.toDateString())) / 864e5);
// In the list: the time today, the weekday this week, then the date.
export function day(iso, now = new Date()) {
  const d = new Date(iso), days = daysBetween(d, now);
  if (days < 1) return hm(d);
  if (days < 7) return d.toLocaleDateString(LOCALE, { weekday: "short" });
  const thisYear = d.getFullYear() == now.getFullYear();
  return d.toLocaleDateString(LOCALE, thisYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "numeric", year: "numeric" });
}
export const long = iso => new Date(iso).toLocaleString(LOCALE, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
// Over an open message: the date and time in numbers, "10.12.2026 14:32".
export const stamp = iso => { const d = new Date(iso); return `${d.toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" })} ${hm(d)}`; };
// A time to come (send later, snooze): "today 14:00", "tomorrow 08:00", "pon. 08:00", "3 gru 08:00".
export function when(ts, now = new Date()) {
  const d = new Date(ts), days = daysBetween(now, d), time = hm(d);
  if (days == 0) return `today ${time}`;
  if (days == 1) return `tomorrow ${time}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString(LOCALE, { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" })} ${time}`;
}
// 8:00, n days from now.
export function morning(n, now = new Date()) {
  const x = new Date(now);
  x.setDate(x.getDate() + n); x.setHours(8, 0, 0, 0);
  return +x;
}
// The quick choices for snooze and send later: in three hours (until 18:00), tomorrow morning, next Monday morning.
export function quickTimes(now = new Date()) {
  const later = new Date(+now + 3 * 3600e3); later.setMinutes(0, 0, 0);
  const all = [["Later today", +later], ["Tomorrow morning", morning(1, now)], ["Monday morning", morning((8 - now.getDay()) % 7 || 7, now)]];
  return all.filter(([, t], i) => (i > 0 || now.getHours() < 18) && all.findIndex(x => x[1] == t) == i);
}
// A time as <input type="datetime-local"> wants it.
export const localInput = t => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
// An event's start or end in a calendar invitation ({ at, tz, allDay }), with its time zone when it isn't ours.
export function eventTime(w, timeOnly = false, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const d = new Date(w.at), date = d.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "long" });
  if (w.allDay) return date;
  return (timeOnly ? hm(d) : `${date}, ${hm(d)}`) + (w.tz && !w.at.endsWith("Z") && w.tz != tz ? ` (${w.tz})` : "");
}
// When an invitation's event happens, on one line: the end gets a date only when it's on another day.
export function eventSpan(v) {
  const sameDay = v.end && !v.start.allDay && v.end.at.slice(0, 10) == v.start.at.slice(0, 10);
  return eventTime(v.start) + (v.end && !v.start.allDay ? "–" + eventTime(v.end, sameDay) : "");
}

// ---- the calendar: days as "2026-12-25", events as the server gives them ({ start, end } as above; a day's end is the day after) ----
export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dayAt = k => new Date(`${k}T00:00`);
export const addDays = (k, n) => { const d = dayAt(k); d.setDate(d.getDate() + n); return dayKey(d); };
// The first day of the month n months away.
export const addMonths = (k, n) => { const d = dayAt(k); return dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const monday = k => addDays(k, -((dayAt(k).getDay() + 6) % 7));
// The weeks a month is on, Monday to Sunday, with the days around it that fill them.
export function monthDays(k) {
  const next = addMonths(k, 1), out = [];
  for (let d = monday(addMonths(k, 0)); d < next || out.length % 7; d = addDays(d, 1)) out.push(d);
  return out;
}
// The first and the last day an event is on. One that ends at midnight isn't on the day that starts then.
export function eventDays({ start, end }) {
  if (start.allDay) { const last = addDays(end.at, -1); return [start.at, last > start.at ? last : start.at]; }
  const a = new Date(start.at), b = new Date(end.at);
  return [dayKey(a), dayKey(b > a ? new Date(b - 1) : a)];
}
// What's on a day: all day first, then by the hour.
export const onDay = (list, k) => list.filter(e => { const [a, b] = eventDays(e); return a <= k && k <= b; })
  .sort((x, y) => y.start.allDay - x.start.allDay || new Date(x.start.at) - new Date(y.start.at) || x.summary.localeCompare(y.summary, LOCALE));
const short = k => dayAt(k).toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
const hours = ({ start, end }) => hm(new Date(start.at)) + (end.at == start.at ? "" : "–" + hm(new Date(end.at)));
// When it is, beside its name in the list: the hours, or the days when there are several.
export function eventHours(e) {
  const [a, b] = eventDays(e);
  return a != b ? `${short(a)} – ${short(b)}` : e.start.allDay ? "all day" : hours(e);
}
// The same in full, over an open event.
export function eventWhen(e) {
  const [a, b] = eventDays(e), date = k => dayAt(k).toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (a == b) return date(a) + (e.start.allDay ? "" : `, ${hours(e)}`);
  return e.start.allDay ? `${date(a)} – ${date(b)}` : `${date(a)}, ${hm(new Date(e.start.at))} – ${date(dayKey(new Date(e.end.at)))}, ${hm(new Date(e.end.at))}`;
}
// The days shown side by side: the whole week the day is in, or so many from it on.
export const daysFrom = (k, n) => Array.from({ length: n }, (_, i) => addDays(n == 7 ? monday(k) : k, i));
// What they're called together: "21–27 grudnia 2026"; one by itself, "piątek, 25 grudnia 2026".
export function daysName(days) {
  const f = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long", year: "numeric", ...(days.length == 1 && { weekday: "long" }) });
  return f.formatRange(dayAt(days[0]), dayAt(days.at(-1)));
}
// What lasts a day or longer goes over them, each in a bar from its first day to its last one here, in as few rows as it takes.
const lasts = e => e.start.allDay || new Date(e.end.at) - new Date(e.start.at) >= 864e5;
export function dayBars(list, days) {
  const rows = [], out = [], n = days.length;
  const all = list.filter(lasts).map(e => [e, ...eventDays(e)]).filter(([, a, b]) => b >= days[0] && a <= days[n - 1]);
  for (const [e, a, b] of all.sort((x, y) => (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : x[2] > y[2] ? -1 : 1))) {
    const from = Math.max(0, days.indexOf(a)), to = b > days[n - 1] ? n - 1 : days.indexOf(b);
    let row = rows.findIndex(end => end < from); if (row < 0) row = rows.length;
    rows[row] = to; out.push({ e, from, to, row, before: a < days[0], after: b > days[n - 1] });
  }
  return out;
}
// The rest goes in a day by the clock: from and to in minutes since midnight, and what's on at the same time shares the
// width (of: how many, lane: which one). Something short takes the room of half an hour, or there'd be nothing to read.
const ROOM = 30;
export function dayBlocks(list, k) {
  const mins = (w, other) => { const d = new Date(w.at), on = dayKey(d); return on == k ? d.getHours() * 60 + d.getMinutes() : on < k ? 0 : other; };
  const out = onDay(list, k).filter(e => !lasts(e)).map(e => { const from = Math.min(mins(e.start, 0), 1440 - ROOM); return { e, from, to: Math.max(from + ROOM, mins(e.end, 1440)) }; })
    .sort((x, y) => x.from - y.from || y.to - x.to);
  let ends = [], group = []; // the ones that touch each other, one way or another
  for (const x of out) {
    if (ends.length && x.from >= Math.max(...ends)) { ends = []; group = []; }
    x.lane = ends.findIndex(end => end <= x.from); if (x.lane < 0) x.lane = ends.length;
    ends[x.lane] = x.to; group.push(x);
    for (const y of group) y.of = ends.length;
  }
  return out;
}
export const clock = m => hm(new Date(2026, 0, 1, 0, m)); // minutes since midnight as an hour
// Over a day's events: "today, 25 grudnia", "poniedziałek, 28 grudnia".
export function dayName(k, now = new Date()) {
  const n = daysBetween(now, dayAt(k)), d = dayAt(k), date = d.toLocaleDateString(LOCALE, { day: "numeric", month: "long" });
  return `${n == 0 ? "today" : n == 1 ? "tomorrow" : d.toLocaleDateString(LOCALE, { weekday: "long" })}, ${date}`;
}

// ---- reading and answering ----
// Plain text, split into what was written and the quoted history at the end ("On …, someone wrote:" and the "> " lines).
export function splitQuote(text) {
  const lines = text.replace(/\s+$/, "").split("\n");
  let k = lines.length;
  while (k > 0 && (lines[k - 1].startsWith(">") || !lines[k - 1].trim())) k--;
  if (!lines.slice(k).some(l => l.startsWith(">"))) return [text, ""];
  if (k > 0 && /:\s*$/.test(lines[k - 1]) && /\d|@/.test(lines[k - 1])) k--; // "On …, someone wrote:"
  while (k > 0 && !lines[k - 1].trim()) k--;
  return [lines.slice(0, k).join("\n"), lines.slice(k).join("\n")];
}
export const linkify = s => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, u => `<a href="${u}" target="_blank" rel="noreferrer">${u}</a>`);
const re = (s, p) => (new RegExp(`^${p}:`, "i").test(s) ? s : `${p}: ${s}`);
// Who reply all adds to a plain reply to message m: the other people it went to, never you. isMe says which
// addresses are yours (a message's own body marks them; a conversation's list entry doesn't). A group with nobody in
// it, like "undisclosed-recipients:;", comes as a name with no address and is no one to write to.
export function others(m, isMe = a => a?.me) {
  const target = m.replyTo || m.from;
  return [...(isMe(m.from) ? [] : m.to || []), ...(m.cc || [])].filter(a => a?.address && !isMe(a) && a.address != target?.address);
}
// What a reply, reply all ("all") or forward ("fwd") to message b starts with; text is b as plain text.
export function answer(kind, b, text) {
  if (kind == "fwd") {
    const head = `From: ${full(b.from)}\nDate: ${long(b.date)}\nSubject: ${b.subject}\nTo: ${b.to.map(full).join(", ")}`;
    return { title: "Forward", from: b.as, subject: re(b.subject, "Fwd"), text: `\n\n\n— Forwarded message —\n${head}\n\n${text}` };
  }
  const mine = b.from?.me, target = b.replyTo || b.from;
  const cc = kind == "all" ? others(b) : [];
  return {
    title: kind == "all" ? "Reply all" : "Reply", from: b.as, to: mine ? b.to.map(full).join(", ") : full(target),
    cc: cc.map(full).join(", "), subject: re(b.subject, "Re"),
    text: `\n\n\nOn ${long(b.date)}, ${full(b.from)} wrote:\n` + text.trim().split("\n").map(l => "> " + l).join("\n"),
    inReplyTo: b.mid, references: [...b.references, b.mid].filter(Boolean).join(" "),
  };
}
// The address being typed in a To / Cc / Bcc field: from the last comma before the caret.
export function token(value, caret = value.length) {
  const v = value.slice(0, caret), i = v.lastIndexOf(",");
  return { start: i + 1, text: v.slice(i + 1).trim() };
}
// How well typed letters match a label (the command palette): all of them in order, a match at the start
// first, then fewer letters skipped. -1: no match.
export function fuzzy(label, s) {
  label = label.toLowerCase();
  let i = -1, gaps = 0;
  for (const ch of s) {
    const j = label.indexOf(ch, i + 1);
    if (j < 0) return -1;
    gaps += j - i - 1; i = j;
  }
  return label.startsWith(s) ? 1000 : 500 - gaps;
}

// ---- passkeys and push: binary data as base64url, the way the server sends and takes it ----
export const b64 = {
  dec: s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)),
  enc: b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
};
// A WebAuthn credential as JSON, for the server to check.
export function credJSON(c) {
  const r = c.response, enc = b64.enc;
  const out = {
    id: c.id, rawId: enc(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment || undefined,
    clientExtensionResults: c.getClientExtensionResults?.() || {}, response: { clientDataJSON: enc(r.clientDataJSON) },
  };
  if (r.attestationObject) Object.assign(out.response, { attestationObject: enc(r.attestationObject), transports: r.getTransports?.() || [] });
  if (r.authenticatorData) {
    Object.assign(out.response, { authenticatorData: enc(r.authenticatorData), signature: enc(r.signature), userHandle: r.userHandle ? enc(r.userHandle) : undefined });
  }
  return out;
}

// ---- a mail's colours, made for white, turned for the dark page (app.js) ----
// Colours are [r, g, b, a] (0–255, alpha 0–1). Only lightness changes: a red stays red, a blue link a lighter blue.
export const rgba = s => { const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s || "");
  return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : +m[4]] : null; };
export const css = ([r, g, b, a]) => a < 1 ? `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})` : `rgb(${r}, ${g}, ${b})`;
const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), l = (hi + lo) / 2, d = hi - lo;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1)), h = hi == r ? ((g - b) / d + 6) % 6 : hi == g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, i = Math.floor(h / 60) % 6;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][i];
  return [r, g, b].map(v => Math.round((v + m) * 255));
}
// Blended over what's under it (for a see-through background).
export const over = (top, under) => top[3] >= 1 ? top : [0, 1, 2].map(i => Math.round(top[i] * top[3] + under[i] * (1 - top[3]))).concat(1);
// A light background (or border) goes dark, the lighter the darker: white is the page's own black. A strong colour of middle
// lightness (a yellow button) and anything already dark stay as they are.
export function darkBg(c) {
  const [h, s, l] = hsl(c);
  if (lum(c) < 0.3 || (s >= 0.5 && l <= 0.65)) return c;
  return [...rgb([h, s * Math.min(1, (1 - l) * 4), 0.065 + (1 - l) * 0.45]), c[3]]; // a near-white tint stays a hint of its colour, not brown
}
// A picture with see-through parts (a logo) whose ink would all but vanish on the dark background it now sits on: a black
// wordmark on white, say. Pixels are RGBA, as a canvas gives them. A picture with a backdrop of its own isn't one.
export function sinks(px, bg) {
  let clear = 0, ink = 0, lost = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) { clear++; continue; }
    ink++; if (contrast([px[i], px[i + 1], px[i + 2]], bg) < 1.6) lost++;
  }
  return clear >= (clear + ink) * 0.05 && ink > 0 && lost >= ink * 0.6;
}
// Text that doesn't read on a dark background turns light, as dark as it was (black text is the page's own light grey),
// then lighter still if it needs to; text that reads already, or sits on a light background, stays as it is.
export function readableOn(c, bg) {
  if (contrast(c, bg) >= 4.5 || lum(bg) > 0.2) return c;
  let [h, s, l] = hsl(c), out;
  l = Math.max(l, 0.88 - l * 0.4); out = [...rgb([h, s, l]), c[3]];
  while (l < 0.94 && contrast(out, bg) < 4.5) out = [...rgb([h, s, l = Math.min(0.94, l + 0.04)]), c[3]];
  return out;
}
