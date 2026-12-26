// Events in calendar files (iCalendar, RFC 5545): what the page shows of them, and what you typed written back into them.
// ical.js does the reading and writing. What a file says beyond that stays in it as it was.
import ICAL from "ical.js";
import { fail } from "./http";
import type { When } from "./ics";
import { zoneIn, zoneText } from "./zones";

export type Cal = { id: string; url: string; name: string; write: boolean };
/** Who you are to a calendar: whether an address is one of yours, and the one you invite people from. */
export type Me = { is: (address: string) => boolean; address: string };
/** text: its name, then its address in a line below, as Apple writes them. */
export type Start = { text: string; at: string; by: string };
/** One event as the page shows it; each day of a repeating one is an event of its own. */
export type CalEvent = {
  id: string; // its file on the server
  rid: string; // which day of a repeating event this is ("" when it doesn't repeat): when that one was to start
  cal: string; summary: string; location: string; notes: string; link: string; start: When; end: When;
  zone: string; // the time zone it's written in, if it is in one
  repeats: boolean; repeat: string; until: string; // the rule ("FREQ=WEEKLY"), and the last day it may happen on
  place: string; from: Start | null; // where the location is ("52.23,21.01"), and where you set out for it from
  alerts: (number | string)[]; // minutes from its start, or from the midnight its day starts with: -15, 540; "go-10": from when you have to leave
  travel: number; free: boolean; // minutes to get there; and whether you're free all the same
  files: { key: string; name: string; link: string }[]; // link: "" for one this server gives out (calendar.ts: file)
  people: { name: string; address: string; status: string }[]; organizer: string; mine: boolean; edit: boolean;
};
/** What you typed. What isn't there stays as it is; guests are as in a mail's To field, files the keys of those that stay. */
export type Edit = Partial<Pick<CalEvent, "id" | "rid" | "cal" | "summary" | "location" | "place" | "from" | "notes" | "link" | "zone" | "repeat" | "until" | "alerts" | "travel" | "free">>
  & { start?: Pick<When, "at">; end?: Pick<When, "at">; guests?: string; files?: string[]; all?: boolean };

// ---- times: an instant ("…Z"), or a day or a time with no zone, as it's written ----
const floating = (t: ICAL.Time) => t.zone == ICAL.Timezone.localTimezone;
export const when = (t: ICAL.Time): When => ({ at: t.isDate || floating(t) ? t.toString() : t.toJSDate().toISOString(), tz: "", allDay: t.isDate });
const ms = (t: ICAL.Time) => t.toJSDate().getTime();
function time(w: Pick<When, "at">, zone?: ICAL.Timezone) {
  if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?Z?)?)?$/.test(w?.at) || isNaN(+new Date(w.at))) throw fail(400, "Pick a date and time");
  if (!w.at.endsWith("Z")) return ICAL.Time.fromString(w.at.length == 16 ? `${w.at}:00` : w.at, undefined as any);
  const t = ICAL.Time.fromJSDate(new Date(w.at), true);
  return zone && zone != ICAL.Timezone.localTimezone && zone != ICAL.Timezone.utcTimezone ? t.convertToZone(zone) : t;
}
const minutes = (d: unknown) => Math.round((d instanceof ICAL.Duration ? d.toSeconds() : typeof d == "string" && ICAL.Duration.isValueString(d) ? ICAL.Duration.fromString(d).toSeconds() : 0) / 60);
// A zone by its name, written into the file if it isn't there.
function named(vcal: ICAL.Component, id: string, year: number) {
  try { if (!vcal.getTimeZoneByID(id)) vcal.addSubcomponent(ICAL.Component.fromString(zoneText(id, year))); } catch {}
  const z = vcal.getTimeZoneByID(id); if (!z) throw fail(400, "Pick another time zone");
  return z;
}

// ---- reading ----
const MOST = 20_000; // repeats looked through, at most (50 years of days): a rule can say every second
export function parse(ics: string) {
  const vcal = new ICAL.Component(ICAL.parse(ics) as any);
  if (vcal.name != "vcalendar") throw fail(400, "That isn't a calendar event");
  vcal.getTimeZoneByID = (id: string) => zoneIn(vcal, id) ?? null as any;
  return vcal;
}
export const eventsIn = (vcal: ICAL.Component) => vcal.getAllSubcomponents("vevent").map(c => new ICAL.Event(c, { exceptions: [] } as any));
export const isOne = (e: ICAL.Event) => e.isRecurrenceException(); // a day of a repeating event that was changed on its own
export const ridOf = (e: ICAL.Event) => (isOne(e) ? when(e.recurrenceId).at : ""); // which day that is
type Found = { ev: ICAL.Event; start: ICAL.Time; end: ICAL.Time; rid?: ICAL.Time; whole?: ICAL.Event };
/** What happens between two moments, each day of a repeating event by itself. */
export function between(vcal: ICAL.Component, from: number, to: number): Found[] {
  const out: Found[] = [], events = eventsIn(vcal), whole = events.find(e => !isOne(e)), changed = new Set(events.filter(isOne).map(e => ms(e.recurrenceId)));
  const add = (x: Found) => { const s = ms(x.start); if (s < to && (s >= from || ms(x.end) > from)) out.push(x); };
  for (const ev of events) {
    if (!ev.startDate) continue;
    if (isOne(ev) || !ev.isRecurring()) { add({ ev, start: ev.startDate, end: ev.endDate, rid: isOne(ev) ? ev.recurrenceId : undefined, whole }); continue; }
    const long = ev.duration, first = from - long.toSeconds() * 1000 - 2 * 864e5, days = ev.iterator(); // two days: in any time zone
    for (let i = 0, t; i < MOST && (t = days.next()); i++) {
      if (Date.UTC(t.year, t.month - 1, t.day) < first) continue; // years of it, passed quickly: working out the moment takes a while
      const start = t.clone(), end = t.clone(), at = ms(start);
      if (at >= to) break;
      end.addDuration(long);
      if (!changed.has(at)) add({ ev, start, end, rid: start, whole: ev });
    }
  }
  return out;
}

const address = (p: ICAL.Property) => String(p.getFirstParameter("email") || p.getFirstValue() || "").replace(/^mailto:/i, "").trim();
const personName = (p: ICAL.Property) => String(p.getFirstParameter("cn") || address(p));
// Apple's own properties: a place with its spot on the map, the way there, and when to leave for it.
const PLACE = "x-apple-structured-location", TRAVEL = "x-apple-travel-duration", START = "x-apple-travel-start", RELATED = "x-apple-related-travel", ROUTING: Record<string, string> = { car: "CAR", ev: "CAR", bike: "BICYCLE", foot: "WALKING" };
const ELECTRIC = "x-minimail-electric"; // Apple has one kind of car
const spot = (p: ICAL.Property | null) => String(p?.getFirstValue() ?? "").match(/^geo:(-?[\d.]+,-?[\d.]+)/i)?.[1] || "";
const travelOf = (c: ICAL.Component) => Math.max(0, minutes(c.getFirstPropertyValue(TRAVEL)));
function startOf(c: ICAL.Component): Start | null {
  const p = c.getFirstProperty(START), at = spot(p); if (!p || !at) return null;
  const text = ["x-title", "x-address"].map(k => String(p.getFirstParameter(k) || "").replace(/\\n|\n/g, ", ")).filter(Boolean).join("\n"), how = String(p.getFirstParameter("routing") || "").toUpperCase();
  return { text, at, by: p.getFirstParameter(ELECTRIC) ? "ev" : Object.keys(ROUTING).find(k => ROUTING[k] == how) || "" };
}
// An alert's minutes, unless it's of another kind: at a set moment, a place, or the mark Apple leaves for "none".
const alertAt = (a: ICAL.Component) => {
  const p = a.getFirstProperty("trigger"), v = p?.getFirstValue(), other = a.hasProperty("x-apple-proximity") || /^none$/i.test(String(a.getFirstPropertyValue("action")));
  if (!(v instanceof ICAL.Duration) || other || /^end$/i.test(String(p!.getFirstParameter("related") || ""))) return;
  const go = p!.getFirstParameter(RELATED); // so long from when you leave; the trigger itself counts the way in
  return { a, at: go && travelOf(a.parent) ? `go${minutes(go)}` : minutes(v), total: minutes(v) };
};
const alertsIn = (c: ICAL.Component) => c.getAllSubcomponents("valarm").map(alertAt).filter(x => !!x);
/** Whether a file attached to an event is kept by the calendar's own server, which wants the password for it. Anyone who
 *  invites you can attach a link to anywhere, and the password doesn't go there. */
export function kept(link: string, cal: Cal) {
  try { const [a, b] = [new URL(link), new URL(cal.url)]; return a.origin == b.origin || (a.protocol == "https:" && [a, b].every(u => u.hostname.endsWith(".icloud.com"))); } catch { return false; }
}
export const filesIn = (c: ICAL.Component) => c.getAllProperties("attach").map((p, i) => {
  const value = p.getFirstValue() as any, link = p.type == "binary" ? "" : String(value);
  return { p, value, link, key: String(p.getFirstParameter("managed-id") || i), name: String(p.getFirstParameter("filename") || p.getFirstParameter("x-filename") || link.match(/([^/?#]+)[?#]?[^/]*$/)?.[1] || "File") };
});
export function shape({ ev, start, end, rid, whole }: Found, id: string, cal: Cal, me: Me): CalEvent | undefined {
  const c = ev.component, text = (name: string) => String(c.getFirstPropertyValue(name) ?? "");
  const people = c.getAllProperties("attendee"), org = c.getFirstProperty("organizer"), status = (p: ICAL.Property) => String(p.getFirstParameter("partstat") || "").toLowerCase();
  if (text("status").toUpperCase() == "CANCELLED" || people.some(p => status(p) == "declined" && me.is(address(p)))) return;
  const mine = !org || me.is(address(org)) || me.is(String(org.getFirstValue()));
  const rule = rid && whole?.component.getFirstPropertyValue("rrule") as ICAL.Recur | undefined, last = rule?.until, zone = whole?.startDate?.zone;
  return {
    id, rid: rid ? when(rid).at : "", cal: cal.id, summary: text("summary"), location: text("location"), notes: text("description"),
    link: /^https?:\/\//i.test(text("url")) ? text("url") : "", start: when(start), end: when(end), repeats: !!rid, mine, edit: cal.write && mine,
    zone: start.isDate || floating(start) || start.zone == ICAL.Timezone.utcTimezone ? "" : start.zone.tzid,
    repeat: rule ? String(rule).replace(/;UNTIL=[^;]*/, "") : "", until: last ? (last.isDate || !zone || floating(last) ? last : last.convertToZone(zone)).toString().slice(0, 10) : "",
    alerts: alertsIn(c).sort((a, b) => b.total - a.total).map(x => x.at), travel: travelOf(c), place: spot(c.getFirstProperty(PLACE)), from: startOf(c), free: text("transp").toUpperCase() == "TRANSPARENT",
    files: filesIn(c).map(({ key, name, link }) => ({ key, name, link: /^https?:/i.test(link) && !kept(link, cal) ? link : "" })),
    people: people.filter(p => !me.is(address(p))).map(p => ({ name: personName(p), address: address(p), status: status(p) })), organizer: org && !mine ? personName(org) : "",
  };
}

// ---- writing ----
const RULE = /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;(INTERVAL|COUNT|BYDAY|BYMONTHDAY|BYMONTH|BYSETPOS|WKST)=[-+\w,]{1,200})*$/;
const gone = () => fail(404, "That event is gone");
// "Nora Ellis <nora@example.com>, ben@example.com", as addresses with their names.
function guestsIn(s: string) {
  const out = new Map<string, string>();
  const rest = s.replace(/(?:"([^"]*)"|([^"<>,;]*?))\s*<([^\s<>,;]+@[^\s<>,;]+)>|[^\s<>,;"]+@[^\s<>,;"]+/g, (all, quoted, name, a) => { out.set(a || all, (quoted || name || "").trim()); return ""; }).replace(/[,;]/g, " ").trim();
  if (rest) throw fail(400, `“${rest}” isn't an address`);
  return out;
}
/** What you typed, on an event new or old. Times that stayed the same stay as they were written, zone and all.
 *  days: how many later it goes than typed (series, below). today: the way there changed on the day, at this moment
 *  (leave.ts), so an alert that rang already doesn't again, and one that should have by now does in two minutes. */
export function write(vcal: ICAL.Component, ev: ICAL.Event, e: Edit, me: Me, days = 0, today = 0) {
  const c = ev.component, fresh = !c.hasProperty("dtstart"), now = ICAL.Time.fromJSDate(new Date(), true);
  const add = (name: string, value: any, params: Record<string, string> = {}, type = "", to = c) => {
    const p = new ICAL.Property(name); if (type) p.resetType(type);
    p.setValue(value); for (const [k, v] of Object.entries(params)) if (v) p.setParameter(k, v);
    to.addProperty(p);
  };
  const set = (v: string | undefined, name: string, ...goes: string[]) => { // goes: what another app keeps beside it, about the old one
    if (v === undefined || v.trim() == String(c.getFirstPropertyValue(name) ?? "").trim()) return;
    for (const n of [name, ...goes]) c.removeAllProperties(n);
    if (v.trim()) c.addPropertyWithValue(name, v.trim());
  };
  if ((fresh || e.summary !== undefined) && !e.summary?.trim()) throw fail(400, "Give it a title");
  if (e.repeat && !RULE.test(e.repeat)) throw fail(400, "It can't repeat like that");
  set(e.summary, "summary"); set(e.location, "location", PLACE); set(e.notes, "description", "x-alt-desc");
  set(e.link?.trim() && !/^[a-z][a-z\d+.-]*:/i.test(e.link.trim()) ? `https://${e.link.trim()}` : e.link, "url");

  const onMap = (name: string, text: string, at: string, more = {}) => {
    if (!/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(at)) throw fail(400, "Pick the place again");
    const [title, ...address] = text.trim().split("\n"); add(name, `geo:${at}`, { ...more, "x-address": address.join(", "), "x-apple-radius": "100", "x-title": title }, "uri");
  };
  if (e.place !== undefined && e.location !== undefined) { c.removeAllProperties(PLACE); if (e.place && e.location.trim()) onMap(PLACE, e.location, e.place); }

  const { start: a, end: b } = e, zoned = e.zone && a && a.at.length > 10 ? named(vcal, e.zone, Number(a.at.slice(0, 4))) : undefined;
  const later = !!a && !!b && (fresh || !!zoned || when(ev.startDate).at != a.at || when(ev.endDate).at != b.at);
  if (fresh && !later) throw fail(400, "Pick a date and time");
  if (later) {
    const [start, end] = [a, b].map(w => {
      const t = time(w, zoned || (fresh ? undefined : ev.startDate.zone));
      if (zoned && !t.isDate && !w.at.endsWith("Z")) t.zone = zoned;
      return t.adjust(days, 0, 0, 0);
    });
    if (start.isDate != end.isDate || ms(end) < ms(start) || (start.isDate && ms(end) == ms(start))) throw fail(400, "It ends before it starts");
    ev.startDate = start; ev.endDate = end;
  }
  if (e.repeat !== undefined) {
    for (const p of ["rrule", "rdate", "exdate", "exrule"]) c.removeAllProperties(p);
    if (e.repeat) {
      const rule = ICAL.Recur.fromString(e.repeat), start = ev.startDate, end = ev.endDate;
      if (e.until) {
        const last = time({ at: start.isDate ? e.until : `${e.until}T23:59` }); if (!last.isDate) last.zone = start.zone;
        rule.until = last.isDate || floating(last) ? last : last.convertToZone(ICAL.Timezone.utcTimezone);
      }
      c.addPropertyWithValue("rrule", rule);
      // It starts on the first day the rule means: every Monday, typed on a Friday, starts next week.
      const it = rule.iterator(start); let first = it.next(); while (first && first.compare(start) < 0) first = it.next();
      if (!first) throw fail(400, "It stops repeating before it starts");
      if (first.compare(start)) { const long = end.subtractDate(start), x = first.clone(); x.addDuration(long); ev.startDate = first.clone(); ev.endDate = x; }
    }
  }
  if ((later || e.repeat !== undefined) && !fresh) ev.sequence = (ev.sequence || 0) + 1;

  if (e.free !== undefined) c.updatePropertyWithValue("transp", e.free ? "TRANSPARENT" : "OPAQUE");
  const had = alertsIn(c); // before the way changes: some of them count from when you leave
  if (e.travel !== undefined) {
    for (const p of [TRAVEL, START]) c.removeAllProperties(p);
    if (e.travel > 0) add(TRAVEL, ICAL.Duration.fromSeconds(e.travel * 60), {}, "duration");
    if (e.travel > 0 && e.from) onMap(START, e.from.text, e.from.at, { routing: ROUTING[e.from.by], ...(e.from.by == "ev" && { [ELECTRIC]: "1" }) });
  }
  const way = travelOf(c), rings = (a: ICAL.Component, at: number | string) => {
    const lead = Number(String(at).replace("go", "")); if (!Number.isFinite(lead)) throw fail(400, "Pick another alert");
    const go = typeof at == "string" && way > 0, soonest = today ? Math.ceil((today - ms(ev.startDate)) / 6e4) + 2 : -Infinity;
    a.removeAllProperties("trigger"); add("trigger", ICAL.Duration.fromSeconds(Math.max(go ? lead - way : lead, soonest) * 60), go ? { [RELATED]: String(ICAL.Duration.fromSeconds(lead * 60)) } : {}, "", a);
  };
  for (const x of had) if (e.alerts && !e.alerts.includes(x.at)) c.removeSubcomponent(x.a); else if (e.travel !== undefined && typeof x.at == "string" && ms(ev.startDate) + x.total * 6e4 > today) rings(x.a, x.at);
  for (const at of new Set(e.alerts)) if (!had.some(x => x.at == at)) {
    const a = new ICAL.Component("valarm"); c.addSubcomponent(a);
    a.addPropertyWithValue("uid", crypto.randomUUID().toUpperCase()); a.addPropertyWithValue("action", "DISPLAY"); a.addPropertyWithValue("description", "Reminder"); rings(a, at);
  }
  // Told when to leave for a place on the map, the phone may also watch the traffic itself ("Time to Leave").
  if (e.alerts?.some(at => typeof at == "string") && way && c.hasProperty(PLACE)) c.updatePropertyWithValue("x-apple-travel-advisory-behavior", "AUTOMATIC");
  if (e.files) for (const f of filesIn(c)) if (!e.files.includes(f.key)) c.removeProperty(f.p);
  if (e.guests !== undefined) {
    const want = guestsIn(e.guests), low = new Set([...want.keys()].map(x => x.toLowerCase())), had = new Set<string>();
    for (const p of c.getAllProperties("attendee")) {
      const who = address(p).toLowerCase(); had.add(who);
      if (!me.is(who) && who.includes("@") && !low.has(who)) c.removeProperty(p);
    }
    for (const [who, cn] of want) if (!had.has(who.toLowerCase()) && !me.is(who)) add("attendee", `mailto:${who}`, { cn, cutype: "INDIVIDUAL", role: "REQ-PARTICIPANT", partstat: "NEEDS-ACTION", rsvp: "TRUE" });
    const all = c.getAllProperties("attendee");
    if (all.some(p => !me.is(address(p)))) { // the calendar server sends the invitations, in the organizer's name
      if (!c.hasProperty("organizer")) add("organizer", `mailto:${me.address}`);
      if (!all.some(p => me.is(address(p)))) add("attendee", `mailto:${me.address}`, { cutype: "INDIVIDUAL", role: "CHAIR", partstat: "ACCEPTED" });
    } else for (const p of ["organizer", "attendee"]) c.removeAllProperties(p);
  }
  c.updatePropertyWithValue("dtstamp", now); c.updatePropertyWithValue("last-modified", now);
}
/** One day of a repeating event as an event of its own beside it, to change by itself. */
export function single(vcal: ICAL.Component, rid: string) {
  const events = eventsIn(vcal), had = events.find(e => ridOf(e) == rid), whole = events.find(e => !isOne(e));
  if (had || !whole) return had;
  const c = new ICAL.Component(structuredClone(whole.component.toJSON()) as any);
  for (const p of ["rrule", "rdate", "exdate", "exrule"]) c.removeAllProperties(p);
  vcal.addSubcomponent(c);
  const one = new ICAL.Event(c), start = time({ at: rid }, whole.startDate.zone), end = start.clone();
  end.addDuration(whole.duration);
  one.recurrenceId = start; one.startDate = start.clone(); one.endDate = end;
  return one;
}
function without(whole: ICAL.Event, t: ICAL.Time) {
  const p = new ICAL.Property("exdate"), tzid = whole.component.getFirstProperty("dtstart")!.getFirstParameter("tzid");
  if (t.isDate) p.resetType("date");
  if (tzid) p.setParameter("tzid", tzid);
  p.setValue(t); whole.component.addProperty(p);
}
/** A repeating event without one of its days. */
export function skip(vcal: ICAL.Component, rid: string) {
  const events = eventsIn(vcal), whole = events.find(e => !isOne(e))!;
  for (const e of events) if (ridOf(e) == rid) vcal.removeSubcomponent(e.component);
  without(whole, time({ at: rid }, whole.startDate.zone));
}
/** Every day of a repeating event at once: they all move by as much as the one you had open. */
export function series(vcal: ICAL.Component, e: Edit, me: Me) {
  const events = eventsIn(vcal), ones = events.filter(isOne), whole = events.find(x => !isOne(x)); if (!whole) throw gone();
  // The day on the calendar, in the zone it was typed in, as a number.
  const day = (t: ICAL.Time) => Date.parse(t.isDate || floating(t) || !e.zone ? t.toString().slice(0, 10) : new Date(ms(t)).toLocaleString("sv", { timeZone: e.zone }).slice(0, 10)) / 864e5;
  const first = whole.startDate.clone(), open = ones.find(x => ridOf(x) == e.rid)?.startDate.clone() ?? time({ at: e.rid || when(first).at }, first.zone);
  const out = whole.component.getAllProperties("exdate").flatMap(p => p.getValues() as ICAL.Time[]);
  write(vcal, whole, e, me, e.repeat === "" ? 0 : day(first) - day(open)); // one that repeats no more stays on the day you had open
  for (const x of ones) write(vcal, x, { ...e, start: undefined, end: undefined, repeat: undefined }, me);
  if ((!e.start && e.repeat === undefined) || !(ones.length || out.length)) return;
  // The days changed or taken out by themselves move along, as long as they're still among its days.
  const start = whole.startDate, by = day(start) - day(first), moved = (t: ICAL.Time) => start.clone().adjust(day(t) + by - day(start), 0, 0, 0);
  const last = Math.max(...ones.map(x => ms(moved(x.recurrenceId))), ...out.map(t => ms(moved(t)))), left = new Set<string>(), days = whole.iterator();
  whole.component.removeAllProperties("exdate");
  for (let i = 0, t; whole.isRecurring() && i < MOST && (t = days.next()) && ms(t) <= last; i++) left.add(t.toString());
  for (const t of out) if (left.has(moved(t).toString())) without(whole, moved(t));
  for (const x of ones) {
    const t = moved(x.recurrenceId);
    if (!left.has(t.toString())) { vcal.removeSubcomponent(x.component); continue; }
    if (!x.startDate.compare(x.recurrenceId)) { const end = t.clone(); end.addDuration(whole.duration); x.startDate = t.clone(); x.endDate = end; } // changed otherwise, not in time
    x.recurrenceId = t;
  }
}
