// Helpers for the page that only compute: text, dates, replies, matching, encoding. Nothing here touches the page
// as it loads, so the tests (test/page.test.ts) import this file too.
export const LOCALE = "pl"; // dates and times

export const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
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
