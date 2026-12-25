// The calendar that goes with the mailbox, over CalDAV: iCloud's by default, with the same app-specific password as the
// mail. Events stay on that server, where your phone has them too; nothing is kept here. ical.js reads and writes them
// (repeating events, time zones), and the few CalDAV requests it takes are made here.
import { Buffer } from "node:buffer";
import ICAL from "ical.js";
import { imapHost, type Config } from "./core";
import { fail, json, jsonBody } from "./http";
import type { When } from "./ics";

type Cal = { id: string; url: string; name: string; write: boolean };
/** One event as the page shows it; each day of a repeating one is an event of its own. */
export type CalEvent = {
  id: string; // its file on the server
  rid: string; // which day of a repeating event this is ("" when it doesn't repeat): when that one was to start
  cal: string; summary: string; location: string; notes: string; link: string; start: When; end: When;
  repeats: boolean; edit: boolean; people: { name: string; status: string }[]; organizer: string; mine: boolean;
};
export type Edit = Partial<Pick<CalEvent, "id" | "rid" | "cal" | "summary" | "location" | "notes">> & { start: When; end: When };

/** Where an account's calendars are ("" for nowhere): CALDAV_URL, or iCloud's when its mail is there. Only then: the mail's
 *  password goes with it, and one from Google, say, is no business of Apple's. */
export function calendarUrl(cfg: Config) {
  if (cfg.CALDAV_URL) return /^https?:\/\//i.test(cfg.CALDAV_URL) ? cfg.CALDAV_URL : ""; // "off"
  return /(^|\.)(me|icloud)\.com$/i.test(imapHost(cfg)) ? "https://caldav.icloud.com/" : "";
}

// ---- the XML a CalDAV server answers with: elements by name (prefixes dropped), their text and their attributes ----
export type Node = { name: string; attrs: string; text: string; kids: Node[] };
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) =>
  (name ? NAMED[name] ?? all : String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(dec)))));
export function xml(s: string): Node {
  const root: Node = { name: "", attrs: "", text: "", kids: [] }, open = [root];
  for (const [, cdata, end, name, attrs, self, text] of
    s.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s!?\/>]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<[!?][^>]*>|([^<]+)/g)) {
    const at = open.at(-1)!;
    if (cdata != null) at.text += cdata;
    else if (text != null) at.text += plain(text);
    else if (end) { if (open.length > 1) open.pop(); }
    else if (name) {
      const n: Node = { name: name.replace(/^.*:/, ""), attrs, text: "", kids: [] };
      at.kids.push(n); if (!self) open.push(n);
    }
  }
  return root;
}
const all = (n: Node, name: string): Node[] => n.kids.flatMap(k => (k.name == name ? [k] : all(k, name)));

// ---- times: an instant ("…Z"), or a day or a time with no zone, as it's written ----
const floating = (t: ICAL.Time) => t.zone == ICAL.Timezone.localTimezone;
const when = (t: ICAL.Time): When => ({ at: t.isDate || floating(t) ? t.toString() : t.toJSDate().toISOString(), tz: "", allDay: t.isDate });
const ms = (t: ICAL.Time) => t.toJSDate().getTime();
function time(w: Pick<When, "at">, zone?: ICAL.Timezone) {
  if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?Z?)?)?$/.test(w?.at) || isNaN(+new Date(w.at))) throw fail(400, "Pick a date and time");
  if (!w.at.endsWith("Z")) return ICAL.Time.fromString(w.at.length == 16 ? `${w.at}:00` : w.at, undefined as any);
  const t = ICAL.Time.fromJSDate(new Date(w.at), true);
  return zone && zone != ICAL.Timezone.localTimezone && zone != ICAL.Timezone.utcTimezone ? t.convertToZone(zone) : t;
}

// ---- events in a file ----
const MOST = 20_000; // repeats looked through, at most (50 years of days): a rule can say every second
const zones = new Map<string, ICAL.Timezone>(); // by how they're written: each file brings its own copy, and working one out takes longer than all the rest
const parse = (ics: string) => {
  const vcal = new ICAL.Component(ICAL.parse(ics) as any);
  if (vcal.name != "vcalendar") throw fail(400, "That isn't a calendar event");
  vcal.getTimeZoneByID = (id: string) => {
    const z = vcal.getAllSubcomponents("vtimezone").find(z => z.getFirstPropertyValue("tzid") == id), k = String(z);
    if (z && !zones.has(k)) zones.set(k, new ICAL.Timezone(z));
    return zones.get(k) ?? null as any;
  };
  return vcal;
};
const eventsIn = (vcal: ICAL.Component) => vcal.getAllSubcomponents("vevent").map(c => new ICAL.Event(c, { exceptions: [] } as any));
const isOne = (e: ICAL.Event) => e.isRecurrenceException(); // a day of a repeating event that was changed on its own
const ridOf = (e: ICAL.Event) => (isOne(e) ? when(e.recurrenceId).at : ""); // which day that is
type Found = { ev: ICAL.Event; start: ICAL.Time; end: ICAL.Time; rid?: ICAL.Time };
/** What happens between two moments, each day of a repeating event by itself. */
export function between(vcal: ICAL.Component, from: number, to: number): Found[] {
  const out: Found[] = [], events = eventsIn(vcal), changed = new Set(events.filter(isOne).map(e => ms(e.recurrenceId)));
  const add = (x: Found) => { const s = ms(x.start); if (s < to && (s >= from || ms(x.end) > from)) out.push(x); };
  for (const ev of events) {
    if (!ev.startDate) continue;
    if (isOne(ev) || !ev.isRecurring()) { add({ ev, start: ev.startDate, end: ev.endDate, rid: isOne(ev) ? ev.recurrenceId : undefined }); continue; }
    const long = ev.duration, first = from - long.toSeconds() * 1000 - 2 * 864e5, days = ev.iterator(); // two days: in any time zone
    for (let i = 0, t; i < MOST && (t = days.next()); i++) {
      if (Date.UTC(t.year, t.month - 1, t.day) < first) continue; // years of it, passed quickly: working out the moment takes a while
      const start = t.clone(), end = t.clone(), at = ms(start);
      if (at >= to) break;
      end.addDuration(long);
      if (!changed.has(at)) add({ ev, start, end, rid: start });
    }
  }
  return out;
}

type Me = (address: string) => boolean;
const address = (p: ICAL.Property) => String(p.getFirstParameter("email") || p.getFirstValue() || "").replace(/^mailto:/i, "").trim();
const personName = (p: ICAL.Property) => String(p.getFirstParameter("cn") || address(p));
function shape({ ev, start, end, rid }: Found, id: string, cal: Cal, me: Me): CalEvent | undefined {
  const c = ev.component, text = (name: string) => String(c.getFirstPropertyValue(name) ?? "");
  const people = c.getAllProperties("attendee"), org = c.getFirstProperty("organizer"), status = (p: ICAL.Property) => String(p.getFirstParameter("partstat") || "").toLowerCase();
  if (text("status").toUpperCase() == "CANCELLED" || people.some(p => status(p) == "declined" && me(address(p)))) return;
  const mine = !org || me(address(org)) || me(String(org.getFirstValue()));
  return {
    id, rid: rid ? when(rid).at : "", cal: cal.id, summary: text("summary"), location: text("location"), notes: text("description"),
    link: /^https?:\/\//i.test(text("url")) ? text("url") : "", start: when(start), end: when(end), repeats: !!rid, mine, edit: cal.write && mine,
    people: people.filter(p => !me(address(p))).map(p => ({ name: personName(p), status: status(p) })), organizer: org && !mine ? personName(org) : "",
  };
}

// What you typed, on an event new or old. Times that stayed the same stay as they were written, zone and all.
function write(ev: ICAL.Event, e: Edit) {
  const c = ev.component, had = c.hasProperty("dtstart"), now = ICAL.Time.fromJSDate(new Date(), true);
  const set = (name: string, v = "", ...goes: string[]) => { // goes: what another app keeps beside it, about the old one
    if (v.trim() == String(c.getFirstPropertyValue(name) ?? "").trim()) return;
    for (const n of [name, ...goes]) c.removeAllProperties(n);
    if (v.trim()) c.addPropertyWithValue(name, v.trim());
  };
  if (!e.summary?.trim()) throw fail(400, "Give it a title");
  set("summary", e.summary); set("location", e.location, "x-apple-structured-location"); set("description", e.notes, "x-alt-desc");
  if (!had || when(ev.startDate).at != e.start?.at || when(ev.endDate).at != e.end?.at) {
    const zone = had ? ev.startDate.zone : undefined, start = time(e.start, zone), end = time(e.end, zone);
    if (start.isDate != end.isDate || ms(end) < ms(start) || (start.isDate && ms(end) == ms(start))) throw fail(400, "It ends before it starts");
    ev.startDate = start; ev.endDate = end;
    if (had) ev.sequence = (ev.sequence || 0) + 1;
  }
  c.updatePropertyWithValue("dtstamp", now); c.updatePropertyWithValue("last-modified", now);
}
// One day of a repeating event as an event of its own beside it, to change by itself.
function single(vcal: ICAL.Component, rid: string) {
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
// A repeating event without one of its days.
function skip(vcal: ICAL.Component, rid: string) {
  const events = eventsIn(vcal), whole = events.find(e => !isOne(e))!, t = time({ at: rid }, whole.startDate.zone);
  for (const e of events) if (ridOf(e) == rid) vcal.removeSubcomponent(e.component);
  const p = new ICAL.Property("exdate"), tzid = whole.component.getFirstProperty("dtstart")!.getFirstParameter("tzid");
  if (t.isDate) p.resetType("date");
  if (tzid) p.setParameter("tzid", tzid);
  p.setValue(t); whole.component.addProperty(p);
}

// ---- the server ----
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");
const ASK_AGAIN = 10 * 60_000; // how long the list of calendars is good for

// mine: whether an address is one of the mailbox's own.
export function createCalendar(cfg: Config, mine: Me) {
  const root = calendarUrl(cfg);
  if (!root) return undefined;
  const auth = "Basic " + Buffer.from(`${cfg.CALDAV_USER || cfg.EMAIL}:${cfg.CALDAV_PASSWORD || cfg.PASSWORD}`).toString("base64");

  async function ask(method: string, url: string, { body, headers }: { body?: string; headers?: Record<string, string> } = {}) {
    for (let hops = 0; ; hops++) {
      const res = await fetch(url, {
        method, body, redirect: "manual", signal: AbortSignal.timeout(20_000),
        headers: { Authorization: auth, "User-Agent": "minimail", ...(body && { "Content-Type": "application/xml; charset=utf-8" }), ...headers },
      }).catch(e => { console.error("calendar:", method, e.message); throw fail(502, "Can't reach the calendar server"); });
      const to = res.status >= 300 && res.status < 400 && res.headers.get("location");
      if (to && hops < 5) { url = safe(new URL(to, url).href); continue; }
      if (res.status == 401) throw fail(502, "The calendar server didn't accept the user name and password"); // not 401: that's minimail's own sign-in
      return { url, res };
    }
  }
  // The password goes wherever the server says its calendars are, but never in the clear if it didn't start that way.
  function safe(url: string) {
    if (/^https:/i.test(root) && !/^https:/i.test(url)) throw fail(502, "The calendar server pointed to an address without encryption");
    return url;
  }
  /** PROPFIND and REPORT: what the server has at an address, each thing with the properties it could tell. */
  async function look(method: string, at: string, depth: string, body: string) {
    const { url, res } = await ask(method, at, { body: `<?xml version="1.0" encoding="utf-8"?>${body}`, headers: { Depth: depth } }), text = await res.text();
    if (res.status != 207) throw fail(502, `The calendar server answered with ${res.status}`);
    return all(xml(text), "response").map(r => ({
      url: new URL(r.kids.find(k => k.name == "href")?.text.trim() || "", url).href,
      props: { name: "", attrs: "", text: "", kids: all(r, "propstat").filter(p => / 2\d\d\b/.test(all(p, "status")[0]?.text || "")).flatMap(p => all(p, "prop")).flatMap(p => p.kids) } as Node,
    }));
  }
  const props = (at: string, depth: string, names: string) => look("PROPFIND", at, depth, `<d:propfind ${NS}><d:prop>${names}</d:prop></d:propfind>`);
  const hrefs = (n: Node | undefined) => (n ? all(n, "href").map(h => h.text.trim()) : []);

  // Where the calendars are: the server names you (the principal), and that names the place they're in.
  async function home() {
    let failed: Error | undefined;
    for (const start of new Set([root, new URL("/.well-known/caldav", root).href])) try {
      const [first] = await props(start, "0", "<d:current-user-principal/>"), who = first && hrefs(all(first.props, "current-user-principal")[0])[0];
      if (!who) continue;
      const me = safe(new URL(who, first.url).href), [d] = await props(me, "0", "<c:calendar-home-set/><c:calendar-user-address-set/>");
      const at = d && hrefs(all(d.props, "calendar-home-set")[0])[0];
      if (at) return { url: safe(new URL(at, d.url).href), me: hrefs(all(d.props, "calendar-user-address-set")[0]).map(a => a.replace(/^mailto:/i, "").toLowerCase()) };
    } catch (e: any) { failed ??= e; }
    throw failed || fail(502, "The calendar server showed no calendars");
  }
  // Only calendars with events (iCloud lists reminders too), the one for new events first.
  async function find() {
    const { url, me } = await home();
    const list = await props(url, "1", "<d:displayname/><d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/><c:schedule-default-calendar-URL/>");
    const first = list.flatMap(x => hrefs(all(x.props, "schedule-default-calendar-URL")[0])).map(h => new URL(h, url).pathname)[0];
    const cals = list.filter(x => all(x.props, "calendar").length && (!all(x.props, "comp").length || all(x.props, "comp").some(c => /["']VEVENT["']/i.test(c.attrs)))).map((x): Cal => {
      const id = new URL(x.url).pathname, can = all(x.props, "privilege").flatMap(p => p.kids.map(k => k.name));
      return { id: id.endsWith("/") ? id : id + "/", url: x.url.endsWith("/") ? x.url : x.url + "/", name: all(x.props, "displayname")[0]?.text.trim() || "Calendar",
        write: !can.length || can.some(k => ["all", "write", "write-content"].includes(k)) };
    });
    cals.sort((a, b) => Number(b.id == first) - Number(a.id == first) || Number(b.write) - Number(a.write));
    return { cals, me: (a: string) => mine(a) || me.includes(a.toLowerCase()) };
  }
  let found: { at: number; is: ReturnType<typeof find> } | undefined;
  function calendars() {
    if (!found || Date.now() - found.at > ASK_AGAIN) {
      const f = found = { at: Date.now(), is: find() };
      f.is.catch(() => { if (found == f) found = undefined; });
    }
    return found.is;
  }

  async function events(from: number, to: number) {
    if (!(to > from) || to - from > 400 * 864e5) throw fail(400, "Ask for up to a year");
    const { cals, me } = await calendars(), range = `<c:time-range start="${utc(from)}" end="${utc(to)}"/>`;
    const query = `<c:calendar-query ${NS}><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${range}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const lists = await Promise.all(cals.map(async cal => (await look("REPORT", cal.url, "1", query)).flatMap(x => {
      const ics = all(x.props, "calendar-data")[0]?.text; if (!ics) return [];
      try { return between(parse(ics), from, to).map(o => shape(o, new URL(x.url).pathname, cal, me)).filter(e => !!e); }
      catch (e: any) { console.error("calendar:", e.message); return []; } // one event nobody can read doesn't hide the rest
    }))).catch(e => { found = undefined; throw e; }); // a calendar may be gone: look for them again next time
    return { calendars: cals.map(({ id, name, write }) => ({ id, name, write })), list: lists.flat() };
  }

  // An event's file: only ever one in a calendar of yours that takes changes, and never the calendar itself, which a
  // DELETE would take away whole.
  async function fileAt(id: string) {
    const { cals } = await calendars();
    for (const c of cals) {
      const u = new URL(id, c.url), at = u.origin + u.pathname;
      if (c.write && at.startsWith(c.url) && /^[^/]+$/.test(at.slice(c.url.length))) return at;
    }
    throw fail(404, "That event isn't in a calendar you can change");
  }
  async function get(url: string) {
    const { res } = await ask("GET", url), was = await res.text();
    if (res.status == 404 || res.status == 410) return undefined;
    if (!res.ok) throw fail(502, `The calendar server answered with ${res.status}`);
    return { was, vcal: parse(was), etag: res.headers.get("etag") || "" };
  }
  async function there(url: string) {
    const x = await get(url); if (!x) throw fail(404, "That event is gone");
    return x;
  }
  async function put(url: string, ics: string, headers: Record<string, string> = {}) {
    const { res } = await ask("PUT", url, { body: ics, headers: { "Content-Type": "text/calendar; charset=utf-8", ...headers } }), said = await res.text();
    if (res.ok) return;
    if (/no-uid-conflict/.test(said)) throw fail(409, "That event is in the calendar already");
    throw res.status == 412 ? fail(409, "The event changed meanwhile, so this wasn't saved. Open it again") : fail(502, `The calendar server didn't take it (${res.status})`);
  }
  const same = (etag: string): Record<string, string> => (etag ? { "If-Match": etag } : {});

  // Each change answers with the event's file and what was in it before ("" for a new one), so it can be undone.
  async function save(e: Edit) {
    if (e.id) {
      const url = await fileAt(e.id), { was, vcal, etag } = await there(url);
      const ev = e.rid ? single(vcal, e.rid) : eventsIn(vcal).find(x => !isOne(x));
      if (!ev) throw fail(404, "That event is gone");
      write(ev, e);
      await put(url, vcal.toString(), same(etag));
      return { id: e.id, was };
    }
    const { cals } = await calendars(), cal = cals.find(c => c.write && c.id == e.cal) || cals.find(c => c.write);
    if (!cal) throw fail(400, "None of your calendars takes new events");
    const vcal = new ICAL.Component("vcalendar"), ev = new ICAL.Event(), url = new URL(`${ev.uid = crypto.randomUUID().toUpperCase()}.ics`, cal.url);
    vcal.addPropertyWithValue("version", "2.0"); vcal.addPropertyWithValue("prodid", "-//minimail//EN"); vcal.addSubcomponent(ev.component);
    write(ev, e);
    await put(url.href, vcal.toString(), { "If-None-Match": "*" });
    return { id: url.pathname, was: "" };
  }
  // rid: only that day of a repeating event.
  async function remove({ id = "", rid = "" }) {
    const url = await fileAt(id), { was, vcal, etag } = await there(url);
    if (rid && eventsIn(vcal).some(e => !isOne(e))) { skip(vcal, rid); await put(url, vcal.toString(), same(etag)); }
    else await drop(url);
    return { id, was };
  }
  // Schedule-Reply: if it's an invitation, the server doesn't decline it for you by mail.
  async function drop(url: string) {
    const { res } = await ask("DELETE", url, { headers: { "Schedule-Reply": "F" } }); await res.text();
    if (!res.ok && res.status != 404) throw fail(502, `The calendar server didn't delete it (${res.status})`);
  }
  async function restore({ id = "", was = "" }) {
    const url = await fileAt(id);
    await (was ? put(url, parse(was).toString()) : drop(url));
    return { ok: true };
  }

  // An invitation you answered in the mail (core.ts: rsvp): accepted, it's in the calendar; declined, not any more.
  // Answers whether it's there. It's kept without its organizer and guests, or the calendar server would send them an
  // answer too. One the server got by itself (from another iCloud user) has them, and stays as it is.
  async function answered(ics: string, accept: boolean) {
    const vcal = parse(ics), events = eventsIn(vcal), uid = events[0]?.uid, cal = (await calendars()).cals.find(c => c.write);
    if (!uid || !cal) return false;
    const url = new URL(encodeURIComponent(uid.replace(/[^\w.@-]/g, "_").slice(0, 150)) + ".ics", cal.url).href, had = await get(url);
    const old = had && eventsIn(had.vcal), days = events.every(isOne); // days: it's about single days of a repeating event
    if (old?.some(e => e.component.hasProperty("organizer"))) return true;
    if (!accept) {
      if (days && old?.some(e => !isOne(e))) { for (const e of events) skip(had!.vcal, ridOf(e)); await put(url, had!.vcal.toString(), same(had!.etag)); }
      else if (had) await drop(url);
      return false;
    }
    vcal.removeAllProperties("method");
    for (const { component: c } of events) { c.removeAllProperties("organizer"); c.removeAllProperties("attendee"); c.removeAllSubcomponents("valarm"); }
    const into = days && had ? had.vcal : vcal;
    if (into != vcal) {
      for (const z of vcal.getAllSubcomponents("vtimezone")) if (!into.getTimeZoneByID(String(z.getFirstPropertyValue("tzid")))) into.addSubcomponent(z);
      for (const e of events) {
        for (const o of old!) if (ridOf(o) == ridOf(e)) into.removeSubcomponent(o.component);
        into.addSubcomponent(e.component);
      }
    }
    try { await put(url, into.toString(), had ? same(had.etag) : {}); }
    catch (e: any) { if (e.status != 409) throw e; } // there already, from another app
    return true;
  }

  return { events, save, remove, restore, answered };
}
export type Calendar = NonNullable<ReturnType<typeof createCalendar>>;

/** /api/calendar: what's between two moments, and changes to it. */
export async function calendarRoute(req: Request, cal: Calendar | undefined): Promise<Response> {
  if (!cal) throw fail(404, "This mailbox has no calendar");
  const url = new URL(req.url), p = url.searchParams, path = url.pathname.slice("/api/calendar".length);
  if (req.method == "GET" && !path) return json(await cal.events(+new Date(p.get("from") || ""), +new Date(p.get("to") || "")));
  if (req.method == "POST") {
    const change = { "/save": cal.save, "/remove": cal.remove, "/restore": cal.restore }[path];
    if (change) return json(await change(await jsonBody(req)));
  }
  throw fail(404, "Not found");
}
