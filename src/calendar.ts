// The calendar that goes with the mailbox, over CalDAV: iCloud's by default, with the same app-specific password as the
// mail. Events stay on that server, where your phone has them too; nothing is kept here. What's in their files is read and
// written in events.ts, and the few CalDAV requests it takes are made here.
import { Buffer } from "node:buffer";
import ICAL from "ical.js";
import { imapHost, type Config } from "./core";
import { between, eventsIn, filesIn, isOne, kept, parse, ridOf, series, shape, single, skip, write, type Cal, type Edit } from "./events";
import { fail, json, jsonBody } from "./http";
import { findWay } from "./way";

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

// ---- the server ----
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");
const ASK_AGAIN = 10 * 60_000; // how long the list of calendars is good for

// mine: whether an address is one of the mailbox's own.
export function createCalendar(cfg: Config, mine: (address: string) => boolean) {
  const root = calendarUrl(cfg);
  if (!root) return undefined;
  const auth = "Basic " + Buffer.from(`${cfg.CALDAV_USER || cfg.EMAIL}:${cfg.CALDAV_PASSWORD || cfg.PASSWORD}`).toString("base64");

  // only: which addresses get the password, when a redirect could lead anywhere.
  async function ask(method: string, url: string, { body, headers, only }: { body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string>; only?: (url: string) => boolean } = {}) {
    for (let hops = 0; ; hops++) {
      const res = await fetch(url, {
        method, body, redirect: "manual", signal: AbortSignal.timeout(20_000),
        headers: { ...((!only || only(url)) && { Authorization: auth }), "User-Agent": "minimail", ...(body && { "Content-Type": "application/xml; charset=utf-8" }), ...headers },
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
      const me = safe(new URL(who, first.url).href), [d] = await props(me, "0", "<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-outbox-URL/>");
      const at = d && hrefs(all(d.props, "calendar-home-set")[0])[0];
      if (at) return { url: safe(new URL(at, d.url).href), me: hrefs(all(d.props, "calendar-user-address-set")[0]).map(a => a.replace(/^mailto:/i, "")), guests: hrefs(all(d.props, "schedule-outbox-URL")[0]).length > 0 };
    } catch (e: any) { failed ??= e; }
    throw failed || fail(502, "The calendar server showed no calendars");
  }
  // Only calendars with events (iCloud lists reminders too), the one for new events first. And what the server does for
  // them: sends invitations to an event's guests (RFC 6638), and keeps files (RFC 8607).
  async function find() {
    const { url, me, guests } = await home(), low = me.map(a => a.toLowerCase()), own = cfg.EMAIL.toLowerCase();
    const [list, files] = await Promise.all([
      props(url, "1", "<d:displayname/><d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/><c:schedule-default-calendar-URL/>"),
      ask("OPTIONS", url).then(async ({ res }) => { await res.text(); return /calendar-managed-attachments/i.test(res.headers.get("dav") || ""); }).catch(() => false),
    ]);
    const first = list.flatMap(x => hrefs(all(x.props, "schedule-default-calendar-URL")[0])).map(h => new URL(h, url).pathname)[0];
    const cals = list.filter(x => all(x.props, "calendar").length && (!all(x.props, "comp").length || all(x.props, "comp").some(c => /["']VEVENT["']/i.test(c.attrs)))).map((x): Cal => {
      const id = new URL(x.url).pathname, can = all(x.props, "privilege").flatMap(p => p.kids.map(k => k.name));
      return { id: id.endsWith("/") ? id : id + "/", url: x.url.endsWith("/") ? x.url : x.url + "/", name: all(x.props, "displayname")[0]?.text.trim() || "Calendar",
        write: !can.length || can.some(k => ["all", "write", "write-content"].includes(k)) };
    });
    cals.sort((a, b) => Number(b.id == first) - Number(a.id == first) || Number(b.write) - Number(a.write));
    return { cals, guests, files, me: { is: (a: string) => mine(a) || low.includes(a.toLowerCase()), address: me[low.indexOf(own)] || me.find(a => a.includes("@")) || cfg.EMAIL } };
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
    const { cals, me, guests, files } = await calendars(), range = `<c:time-range start="${utc(from)}" end="${utc(to)}"/>`;
    const query = `<c:calendar-query ${NS}><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${range}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const lists = await Promise.all(cals.map(async cal => (await look("REPORT", cal.url, "1", query)).flatMap(x => {
      const ics = all(x.props, "calendar-data")[0]?.text; if (!ics) return [];
      try { return between(parse(ics), from, to).map(o => shape(o, new URL(x.url).pathname, cal, me)).filter(e => !!e); }
      catch (e: any) { console.error("calendar:", e.message); return []; } // one event nobody can read doesn't hide the rest
    }))).catch(e => { found = undefined; throw e; }); // a calendar may be gone: look for them again next time
    return { calendars: cals.map(({ id, name, write }) => ({ id, name, write })), guests, files, list: lists.flat() };
  }

  // An event's file: only ever one in a calendar of yours, that takes changes unless it's to look at, and never the
  // calendar itself, which a DELETE would take away whole.
  async function fileIn(id: string, look = false) {
    for (const cal of (await calendars()).cals) {
      const u = new URL(id, cal.url), url = u.origin + u.pathname;
      if ((look || cal.write) && url.startsWith(cal.url) && /^[^/]+$/.test(url.slice(cal.url.length))) return { url, cal };
    }
    throw fail(404, "That event isn't in a calendar you can change");
  }
  const fileAt = async (id: string) => (await fileIn(id)).url;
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
  async function save(e: Edit, now = 0) {
    const { cals, me } = await calendars();
    if (e.id) {
      const url = await fileAt(e.id), { was, vcal, etag } = await there(url);
      const ev = e.rid ? !e.all && single(vcal, e.rid) : eventsIn(vcal).find(x => !isOne(x));
      if (ev) write(vcal, ev, e, me, 0, now); else if (e.all) series(vcal, e, me); else throw fail(404, "That event is gone");
      await put(url, vcal.toString(), same(etag));
      return { id: e.id, was };
    }
    const cal = cals.find(c => c.write && c.id == e.cal) || cals.find(c => c.write);
    if (!cal) throw fail(400, "None of your calendars takes new events");
    const vcal = new ICAL.Component("vcalendar"), ev = new ICAL.Event(), url = new URL(`${ev.uid = crypto.randomUUID().toUpperCase()}.ics`, cal.url);
    vcal.addPropertyWithValue("version", "2.0"); vcal.addPropertyWithValue("prodid", "-//minimail//EN");
    write(vcal, ev, e, me); vcal.addSubcomponent(ev.component);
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

  // Files with an event, kept by the calendar's server: one added, to one day of a repeating event (rid) or to them all,
  // and one given out. Taking one away is a change to the event like any other.
  async function attach({ id = "", rid = "" }, file: File) {
    const url = await fileAt(id), only = rid && `&rid=${rid.length > 10 ? utc(+new Date(rid)) : rid.replace(/-/g, "")}`;
    const { res } = await ask("POST", `${url}?action=attachment-add${only}`, { body: new Uint8Array(await file.arrayBuffer()), headers: {
      "Content-Type": file.type || "application/octet-stream", "Content-Disposition": `attachment; filename="${file.name.replace(/[^ -~]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.name)}` } });
    const said = await res.text();
    if (!res.ok) throw res.status == 413 || res.status == 507 || /max-attachment/.test(said) ? fail(413, `${file.name} is too large for the calendar server`) : fail(502, `The calendar server didn't take ${file.name} (${res.status})`);
    return { ok: true };
  }
  async function file(id: string, rid: string, key: string) {
    const { url, cal } = await fileIn(id, true), events = eventsIn((await there(url)).vcal);
    const ev = events.find(e => rid && ridOf(e) == rid) || events.find(e => !isOne(e)), f = ev && filesIn(ev.component).find(f => f.key == key);
    if (!f || (f.link && !kept(f.link, cal))) throw fail(404, "That file isn't there any more");
    if (!f.link) return { name: f.name, content: Buffer.from(String(f.value), "base64") as Uint8Array<ArrayBuffer> };
    const { res } = await ask("GET", f.link, { only: url => kept(url, cal) }); if (!res.ok) throw fail(502, `The calendar server didn't give out the file (${res.status})`);
    return { name: f.name, content: new Uint8Array(await res.arrayBuffer()) };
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

  return { events, save, remove, restore, attach, file, answered };
}
export type Calendar = NonNullable<ReturnType<typeof createCalendar>>;

/** /api/calendar: what's between two moments, and changes to it. */
export async function calendarRoute(req: Request, cal: Calendar | undefined, hereKey?: string): Promise<Response> {
  if (!cal) throw fail(404, "This mailbox has no calendar");
  const url = new URL(req.url), p = url.searchParams, path = url.pathname.slice("/api/calendar".length);
  if (req.method == "GET" && !path) return json(await cal.events(+new Date(p.get("from") || ""), +new Date(p.get("to") || "")));
  if (req.method == "GET" && path == "/way") return json(await findWay(Object.fromEntries(p), hereKey));
  if (req.method == "GET" && path == "/file") {
    const { name, content } = await cal.file(p.get("id") || "", p.get("rid") || "", p.get("key") || "");
    return new Response(content, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
  }
  if (req.method == "POST" && path == "/attach") {
    const file = (await req.formData()).get("file") as string | File | null; // Workers types say string
    if (!file || typeof file == "string") throw fail(400, "Choose a file");
    return json(await cal.attach({ id: p.get("id") || "", rid: p.get("rid") || "" }, file));
  }
  if (req.method == "POST") {
    const change = { "/save": cal.save, "/remove": cal.remove, "/restore": cal.restore }[path];
    if (change) return json(await change(await jsonBody(req)));
  }
  throw fail(404, "Not found");
}
