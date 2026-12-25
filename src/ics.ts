// Calendar invitations (.ics): read the event, and write the reply that accepts or declines it (iTIP, RFC 5546).
import ICAL from "ical.js";

type Prop = { name: string; params: Record<string, string>; value: string; raw: string };
export type When = { at: string; tz: string; allDay: boolean };

function prop(raw: string): Prop | undefined {
  let quoted = false, i = 0;
  for (; i < raw.length; i++) { if (raw[i] == '"') quoted = !quoted; else if (raw[i] == ":" && !quoted) break; }
  if (i == raw.length) return;
  const head = raw.slice(0, i).match(/(?:[^;"]|"[^"]*")+/g) || [""];
  const params: Record<string, string> = {};
  for (const p of head.slice(1)) { const k = p.indexOf("="); if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ""); }
  return { name: head[0].toUpperCase(), params, value: raw.slice(i + 1), raw };
}
function read(ics: string) {
  const lines = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter(Boolean);
  let method = "", depth = 0, inEvent = false, inTz = false, done = false;
  const event: Prop[] = [], tz: string[] = [];
  for (const raw of lines) {
    const p = prop(raw); if (!p) continue;
    const v = p.value.trim().toUpperCase();
    if (p.name == "BEGIN") {
      if (v == "VTIMEZONE" && !inEvent) inTz = true;
      if (v == "VEVENT" && !done && !inTz) { inEvent = true; depth = 0; continue; }
      if (inEvent) depth++;
    }
    if (inTz) tz.push(raw);
    if (p.name == "END") {
      if (v == "VTIMEZONE") inTz = false;
      if (inEvent && v == "VEVENT" && depth == 0) { inEvent = false; done = true; continue; }
      if (inEvent) { depth--; continue; }
    }
    if (inEvent && depth == 0) event.push(p);
    else if (!inEvent && !inTz && p.name == "METHOD") method = v;
  }
  return { method, event, tz };
}
const text = (v = "") => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const addr = (v = "") => v.replace(/^mailto:/i, "").trim();
// ---- time zones ----
const zones = new Map<string, ICAL.Timezone>(); // by how they're written: each file brings its own copy, and working one out takes longer than reading the rest
const YEARLY = /^(?=.*FREQ=YEARLY)(?=.*BYMONTH=\d+(;|$))((FREQ=YEARLY|BYMONTH=\d+|(BYDAY|BYMONTHDAY|UNTIL|WKST)=[-+\w,]+)(;|$))+$/;
/** The zone of that name as a file writes it. Not one with rules clocks don't have: whoever sent the file could say every
 *  second since 1601, and that would take forever. */
export function zoneIn(vcal: ICAL.Component, id: string) {
  const z = vcal.getAllSubcomponents("vtimezone").find(z => z.getFirstPropertyValue("tzid") == id), k = String(z ?? ""), parts = z?.getAllSubcomponents() || [];
  if (!parts.length || k.length > 20_000 || !parts.every(c => c.getAllProperties("rrule").every(r => YEARLY.test(String(r.getFirstValue()))))) return;
  if (!zones.has(k)) zones.set(k, new ICAL.Timezone(z));
  return zones.get(k);
}
// The moment it's this time in a zone: by the rules in the file (Outlook has zones of its own), or by the zone's name.
function moment(at: string, id: string, tz: string[]) {
  try {
    const zone = tz.length ? zoneIn(ICAL.Component.fromString(["BEGIN:VCALENDAR", ...tz, "END:VCALENDAR"].join("\r\n")), id) : undefined;
    if (zone) { const t = ICAL.Time.fromString(at, undefined as any); t.zone = zone; return t.toJSDate().toISOString(); }
    const utc = Date.parse(`${at}Z`), ahead = (t: number) => Date.parse(`${new Date(t).toLocaleString("sv", { timeZone: id }).replace(" ", "T")}Z`) - t;
    return new Date(utc - ahead(utc - ahead(utc))).toISOString();
  } catch { return at; } // nobody can tell: as it's written, and the page says in which zone
}
function when(tz: string[], p?: Prop): When | undefined {
  const m = p?.value.trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/);
  if (!m) return;
  const allDay = !m[4], id = p!.params.TZID || "", at = `${m[1]}-${m[2]}-${m[3]}${allDay ? "" : `T${m[4]}:${m[5]}:${m[6]}${m[7] || ""}`}`;
  return { at: id && !allDay && !m[7] ? moment(at, id, tz) : at, tz: id, allDay };
}

export function readInvite(ics: string) {
  const { method, event, tz } = read(ics);
  if (!event.length) return;
  const get = (n: string) => event.find(p => p.name == n);
  const org = get("ORGANIZER");
  return {
    method, uid: get("UID")?.value || "", summary: text(get("SUMMARY")?.value), location: text(get("LOCATION")?.value),
    start: when(tz, get("DTSTART")), end: when(tz, get("DTEND")),
    organizer: org ? { name: org.params.CN || "", address: addr(org.value) } : undefined,
    attendees: event.filter(p => p.name == "ATTENDEE").map(p => ({ name: p.params.CN || "", address: addr(p.value), status: p.params.PARTSTAT || "" })),
  };
}

// Lines longer than 75 bytes are folded (RFC 5545 §3.1).
const utf8 = new TextEncoder();
function fold(line: string) {
  const out: string[] = [];
  let cur = "", bytes = 0;
  for (const ch of line) {
    const n = utf8.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += n;
  }
  return [...out, cur].join("\r\n ");
}
const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
export function replyIcs(ics: string, me: { name?: string; address: string }, accept: boolean) {
  const { event, tz } = read(ics);
  const keep = ["UID", "DTSTART", "DTEND", "DURATION", "RECURRENCE-ID", "SEQUENCE", "SUMMARY", "LOCATION", "ORGANIZER"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = [
    "BEGIN:VCALENDAR", "PRODID:-//minimail//EN", "VERSION:2.0", "METHOD:REPLY", ...tz, "BEGIN:VEVENT",
    ...event.filter(p => keep.includes(p.name)).map(p => p.raw), `DTSTAMP:${stamp}`,
    `ATTENDEE;PARTSTAT=${accept ? "ACCEPTED" : "DECLINED"}${me.name ? `;CN=${quote(me.name)}` : ""}:mailto:${me.address}`,
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}
