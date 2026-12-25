// The calendar, against a small CalDAV server in memory that answers the way iCloud does: no prefixes in its XML, files
// in CDATA, and the calendars on another host than the one asked first.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createApp } from "../src/app";
import { calendarUrl, createCalendar, xml, type Edit } from "../src/calendar";
import type { Config, Mailbox } from "../src/core";
import { readInvite } from "../src/ics";
import { memoryStore } from "../src/store";

const CFG: Config = { EMAIL: "sam@icloud.com", PASSWORD: "secret" }, HOME = "/123/calendars/";
const T = (at: string) => ({ at, tz: "", allDay: at.length == 10 });
const FROM = +new Date("2026-12-01T00:00Z"), TO = +new Date("2027-01-31T00:00Z");
const ics = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...events.flatMap(e => ["BEGIN:VEVENT", "DTSTAMP:20260101T000000Z", ...e, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
// Mondays at 18:00 in Warsaw, as a phone writes them.
const WARSAW = ["BEGIN:VTIMEZONE", "TZID:Europe/Warsaw", "BEGIN:DAYLIGHT", "DTSTART:19810329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "END:DAYLIGHT",
  "BEGIN:STANDARD", "DTSTART:19961027T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE"].join("\r\n");
const YOGA = ics(["UID:yoga", "SUMMARY:Yoga", "DTSTART;TZID=Europe/Warsaw:20261005T180000", "DTEND;TZID=Europe/Warsaw:20261005T190000", "RRULE:FREQ=WEEKLY"]).replace("BEGIN:VEVENT", `${WARSAW}\r\nBEGIN:VEVENT`);

const realFetch = globalThis.fetch;
let files: Map<string, string>, asked: { method: string; url: string; headers: Headers }[], etag = 0, password = "secret", moved = "";
function server(req: Request, body: string): Response {
  const { host, pathname: path } = new URL(req.url), answer = (inner: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><multistatus xmlns="DAV:">${inner}</multistatus>`, { status: 207 });
  const one = (href: string, prop: string) => `<response><href>${href}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat><propstat><prop><owner/></prop><status>HTTP/1.1 404 Not Found</status></propstat></response>`;
  if (req.headers.get("authorization") != `Basic ${btoa(`sam@icloud.com:${password}`)}`) return new Response("", { status: 401 });
  if (req.method == "PROPFIND" && host == "caldav.icloud.com") {
    if (path == "/") return moved ? new Response(null, { status: 301, headers: { location: moved } }) : answer(one("/", "<current-user-principal><href>/123/principal/</href></current-user-principal>"));
    if (path == "/123/principal/") return answer(one(path, `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">https://p52-caldav.icloud.com:443${HOME}</href></calendar-home-set>
      <calendar-user-address-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">mailto:Sam.Lee@me.com</href></calendar-user-address-set>`));
  }
  if (host != "p52-caldav.icloud.com") return new Response("", { status: 404 });
  const cal = (id: string, name: string, kind: string, can: string) => one(`${HOME}${id}/`, `<displayname>${name}</displayname><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype>
    <supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name="${kind}"/></supported-calendar-component-set><current-user-privilege-set>${can}</current-user-privilege-set>`);
  if (req.method == "PROPFIND") return answer(one(HOME, "<resourcetype><collection/></resourcetype>") + cal("holidays", "Holidays", "VEVENT", "<privilege><read/></privilege>") + cal("work", "Work &amp; more", "VEVENT", "<privilege><all/></privilege>")
    + cal("home", "Home", "VEVENT", "<privilege><write/></privilege>") + cal("reminders", "Reminders", "VTODO", "<privilege><all/></privilege>")
    + one(`${HOME}inbox/`, `<resourcetype><collection/><schedule-inbox xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><schedule-default-calendar-URL xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">${HOME}home/</href></schedule-default-calendar-URL>`));
  if (req.method == "REPORT") return answer([...files].filter(([p]) => p.startsWith(path)).map(([p, s]) => one(p, `<calendar-data xmlns="urn:ietf:params:xml:ns:caldav"><![CDATA[${s}]]></calendar-data>`)).join(""));
  const had = files.get(path), tag = had && `"${had.length}-${etag}"`;
  if (req.method == "GET") return had ? new Response(had, { headers: { etag: tag! } }) : new Response("", { status: 404 });
  if (req.method == "PUT") {
    if ((req.headers.get("if-none-match") == "*" && had) || (req.headers.has("if-match") && req.headers.get("if-match") != tag)) return new Response("", { status: 412 });
    files.set(path, body); return new Response("", { status: had ? 204 : 201 });
  }
  if (req.method == "DELETE") return new Response(null, { status: files.delete(path) ? 204 : 404 });
  return new Response("", { status: 405 });
}
beforeEach(() => {
  files = new Map(); asked = []; password = "secret"; moved = "";
  globalThis.fetch = (async (url: string, init: any) => {
    const req = new Request(url, { method: init.method, headers: init.headers });
    asked.push({ method: init.method, url, headers: req.headers });
    return server(req, init.body || "");
  }) as any;
  spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { globalThis.fetch = realFetch; (console.error as any).mockRestore(); });

const open = () => createCalendar(CFG, a => a == "sam@icloud.com")!;
const list = async (cal = open()) => (await cal.events(FROM, TO)).list.sort((a, b) => a.start.at.localeCompare(b.start.at));
const starts = async (cal = open()) => (await list(cal)).map(e => `${e.summary} ${e.start.at}`);
const put = (name: string, s: string, cal = "home") => { files.set(`${HOME}${cal}/${name}.ics`, s); return `${HOME}${cal}/${name}.ics`; };
const status = (p: Promise<unknown>) => p.then(() => 0, e => e.status);

describe("where it is", () => {
  test("iCloud's beside iCloud's mail, another by its address, none otherwise", () => {
    expect(calendarUrl(CFG)).toBe("https://caldav.icloud.com/");
    expect(calendarUrl({ ...CFG, IMAP_HOST: "imap.fastmail.com" })).toBe("");
    expect(calendarUrl({ ...CFG, EMAIL: "sam@gmail.com" })).toBe(""); // its servers needn't be set, and its password isn't Apple's to see
    expect(calendarUrl({ ...CFG, EMAIL: "sam@gmail.com", IMAP_HOST: "imap.mail.me.com" })).toBe("https://caldav.icloud.com/");
    expect(calendarUrl({ ...CFG, IMAP_HOST: "imap.fastmail.com", CALDAV_URL: "https://caldav.fastmail.com/" })).toBe("https://caldav.fastmail.com/");
    expect(calendarUrl({ ...CFG, CALDAV_URL: "off" })).toBe("");
    expect(createCalendar({ ...CFG, CALDAV_URL: "off" }, () => false)).toBeUndefined();
  });

  test("calendars with events are found, the default one first, those you can't change last", async () => {
    const { calendars } = await open().events(FROM, TO);
    expect(calendars).toEqual([
      { id: `${HOME}home/`, name: "Home", write: true }, { id: `${HOME}work/`, name: "Work & more", write: true }, { id: `${HOME}holidays/`, name: "Holidays", write: false },
    ]);
  });

  test("they're looked for once, not each time", async () => {
    const cal = open(); await cal.events(FROM, TO); asked = []; await cal.events(FROM, TO);
    expect(asked.map(a => a.method)).toEqual(["REPORT", "REPORT", "REPORT"]);
  });

  test("a wrong password says so, without signing you out of the mail (401), and is tried again", async () => {
    const cal = open(); password = "changed";
    expect(await cal.events(FROM, TO).catch(e => [e.status, e.message])).toEqual([502, "The calendar server didn't accept the user name and password"]);
    password = "secret"; expect(await list(cal)).toEqual([]);
  });

  test("the password doesn't follow a redirect to an address without encryption", async () => {
    moved = "http://caldav.icloud.com/elsewhere/";
    expect(await status(open().events(FROM, TO))).toBe(502);
    expect(asked.filter(a => a.url.startsWith("http:"))).toEqual([]);
  });

  test("XML: prefixes, CDATA, entities, comments and a > inside an attribute", () => {
    const [a] = xml(`<?xml version="1.0"?><!-- <no/> --><d:a x="1>2"><c:b/>q &amp; &#x17c;&#322; &what;<![CDATA[<raw> &amp;]]></d:a>`).kids;
    expect([a.name, a.kids.map(k => k.name), a.text]).toEqual(["a", ["b"], "q & żł &what;<raw> &amp;"]);
  });
});

describe("events", () => {
  test("a new one is saved in the default calendar, and Undo takes it away", async () => {
    const cal = open(), made = await cal.save({ summary: " Zażółć, gęślą; jaźń ", location: "Kraków, Rynek 1", notes: "one\ntwo", start: T("2026-12-28T09:00:00.000Z"), end: T("2026-12-28T10:00:00.000Z") });
    expect(made.id).toMatch(/^\/123\/calendars\/home\/[\dA-F-]{36}\.ics$/);
    expect(files.get(made.id)).toMatch(/\r\nUID:[\dA-F-]{36}\r\n/);
    expect(await list(cal)).toEqual([{
      id: made.id, rid: "", cal: `${HOME}home/`, summary: "Zażółć, gęślą; jaźń", location: "Kraków, Rynek 1", notes: "one\ntwo", link: "", start: T("2026-12-28T09:00:00.000Z"), end: T("2026-12-28T10:00:00.000Z"),
      repeats: false, edit: true, mine: true, people: [], organizer: "",
    }]);
    await cal.restore(made); expect(files.size).toBe(0);
  });

  test("a zone is the one in its own file, whatever another file calls by that name", async () => {
    const file = (uid: string, zone: string) => ics([`UID:${uid}`, `SUMMARY:${uid}`, "DTSTART;TZID=Europe/Warsaw:20261228T100000", "DTEND;TZID=Europe/Warsaw:20261228T110000"]).replace("BEGIN:VEVENT", `${zone}\r\nBEGIN:VEVENT`);
    put("a", file("a", WARSAW)); put("b", file("b", WARSAW.replaceAll("+0200", "+0600").replaceAll("+0100", "+0500"))); put("c", file("c", WARSAW));
    expect(await starts()).toEqual(["b 2026-12-28T05:00:00.000Z", "a 2026-12-28T09:00:00.000Z", "c 2026-12-28T09:00:00.000Z"]);
  });

  test("in the calendar you chose, but not in one you can't change", async () => {
    const e: Edit = { summary: "x", start: T("2026-12-28"), end: T("2026-12-29") };
    expect((await open().save({ ...e, cal: `${HOME}work/` })).id).toStartWith(`${HOME}work/`);
    expect((await open().save({ ...e, cal: `${HOME}holidays/` })).id).toStartWith(`${HOME}home/`);
  });

  test("editing keeps what isn't shown here, and a zone it was written in", async () => {
    const id = put("a", ics(["UID:a", "SUMMARY:Dentist", "DTSTART;TZID=Europe/Warsaw:20261228T100000", "DTEND;TZID=Europe/Warsaw:20261228T110000", "X-MINE:kept"]).replace("BEGIN:VEVENT", `${WARSAW}\r\nBEGIN:VEVENT`)), cal = open();
    const { was } = await cal.save({ id, summary: "Dentist", start: T("2026-12-28T11:30:00.000Z"), end: T("2026-12-28T12:00:00.000Z") });
    expect(files.get(id)).toContain("DTSTART;TZID=Europe/Warsaw:20261228T123000"); expect(files.get(id)).toContain("X-MINE:kept");
    await cal.restore({ id, was }); expect(await starts(cal)).toEqual(["Dentist 2026-12-28T09:00:00.000Z"]);
  });

  test("all day and back to hours", async () => {
    const cal = open(), { id } = await cal.save({ summary: "Trip", start: T("2026-12-29"), end: T("2027-01-02") });
    expect((await list(cal))[0]).toMatchObject({ start: T("2026-12-29"), end: T("2027-01-02") });
    await cal.save({ id, summary: "Trip", start: T("2026-12-29T08:00:00.000Z"), end: T("2026-12-29T09:00:00.000Z") });
    expect((await list(cal))[0]).toMatchObject({ start: T("2026-12-29T08:00:00.000Z"), end: T("2026-12-29T09:00:00.000Z") });
  });

  test("what makes no sense isn't saved", async () => {
    const cal = open(), at = T("2026-12-28T09:00:00.000Z");
    expect(await status(cal.save({ summary: " ", start: at, end: at }))).toBe(400);
    expect(await status(cal.save({ summary: "x", start: at, end: T("2026-12-28T08:00:00.000Z") }))).toBe(400);
    expect(await status(cal.save({ summary: "x", start: at, end: T("2026-12-29") }))).toBe(400);
    expect(await status(cal.save({ summary: "x", start: T("tomorrow"), end: at }))).toBe(400);
    expect(await status(cal.events(FROM, NaN))).toBe(400);
    expect(files.size).toBe(0);
  });

  test("one changed elsewhere meanwhile isn't overwritten", async () => {
    const id = put("a", ics(["UID:a", "SUMMARY:A", "DTSTART:20261228T100000Z", "DTEND:20261228T110000Z"])), cal = open(), real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any) => { if (init.method == "PUT") etag++; return real(url, init); }) as any;
    expect(await status(cal.save({ id, summary: "B", start: T("2026-12-28T10:00:00.000Z"), end: T("2026-12-28T11:00:00.000Z") }))).toBe(409);
    expect(await starts(cal)).toEqual(["A 2026-12-28T10:00:00.000Z"]);
  });

  test("only files in calendars you can change are touched, and never a calendar itself", async () => {
    const cal = open(); put("h", ics(["UID:h", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20261225"]), "holidays"); await list(cal); asked = [];
    for (const id of [`${HOME}holidays/h.ics`, "/456/calendars/home/a.ics", `${HOME}home/../../../456/a.ics`, "https://example.com/123/calendars/home/a.ics", "//example.com/a.ics",
      "", `${HOME}home/`, `${HOME}home/?a.ics`, `${HOME}home/#a.ics`, `${HOME}home/a/b.ics`, `${HOME}home/a.ics/..`]) {
      expect(await status(cal.remove({ id }))).toBe(404); expect(await status(cal.restore({ id, was: YOGA }))).toBe(404);
    }
    expect(asked).toEqual([]);
  });

  test("a file nobody can read doesn't hide the rest; cancelled and declined ones don't show", async () => {
    put("bad", "BEGIN:VCALENDAR\r\nnonsense"); put("ok", ics(["UID:ok", "SUMMARY:Fine", "DTSTART;VALUE=DATE:20261230"]));
    put("off", ics(["UID:off", "SUMMARY:Off", "STATUS:CANCELLED", "DTSTART:20261228T100000Z"]));
    put("no", ics(["UID:no", "SUMMARY:No", "ORGANIZER:mailto:ann@example.com", "ATTENDEE;PARTSTAT=DECLINED:mailto:sam.lee@me.com", "DTSTART:20261228T100000Z"]));
    expect(await starts()).toEqual(["Fine 2026-12-30"]);
  });

  test("someone else's is theirs to change; you see who's coming", async () => {
    put("m", ics(["UID:m", "SUMMARY:Review", "ORGANIZER;CN=Ann:mailto:ann@example.com", "ATTENDEE;CN=Sam;PARTSTAT=ACCEPTED:mailto:sam@icloud.com", "ATTENDEE;CN=Leo;PARTSTAT=TENTATIVE:mailto:leo@example.com", "DTSTART:20261228T100000Z", "DTEND:20261228T110000Z"]));
    expect((await list())[0]).toMatchObject({ organizer: "Ann", mine: false, edit: false, people: [{ name: "Leo", status: "tentative" }] });
  });
});

describe("repeating events", () => {
  test("each day by itself, at the same hour on the clock when it changes", async () => {
    put("yoga", YOGA);
    const { list } = await open().events(+new Date("2026-10-19T00:00Z"), +new Date("2026-11-03T00:00Z"));
    expect(list.map(e => [e.start.at, e.rid == e.start.at, e.repeats])).toEqual([["2026-10-19T16:00:00.000Z", true, true], ["2026-10-26T17:00:00.000Z", true, true], ["2026-11-02T17:00:00.000Z", true, true]]);
  });

  test("a rule that never ends, or asks for every second, still answers", async () => {
    put("s", ics(["UID:s", "SUMMARY:s", "DTSTART:20200101T000000Z", "RRULE:FREQ=SECONDLY"])); put("d", ics(["UID:d", "SUMMARY:d", "DTSTART;VALUE=DATE:20050101", "RRULE:FREQ=DAILY"]));
    const seen = (await list()).filter(e => e.summary == "d").map(e => e.start.at); // the ones at each end depend on the zone the test runs in
    expect(seen).toEqual(expect.arrayContaining(Array.from({ length: 59 }, (_, i) => new Date(Date.UTC(2026, 11, 2 + i)).toISOString().slice(0, 10)))); expect(seen.length).toBeLessThan(63);
  });

  test("changing one day changes only that one, again and again, and Undo puts it back", async () => {
    const id = put("yoga", YOGA), cal = open(), rid = "2026-12-14T17:00:00.000Z", day = async () => (await starts(cal)).slice(0, 3);
    const { was } = await cal.save({ id, rid, summary: "Yoga, later", start: T("2026-12-14T19:00:00.000Z"), end: T("2026-12-14T20:00:00.000Z") });
    expect(await day()).toEqual(["Yoga 2026-12-07T17:00:00.000Z", "Yoga, later 2026-12-14T19:00:00.000Z", "Yoga 2026-12-21T17:00:00.000Z"]);
    expect((await list(cal))[1]).toMatchObject({ rid, repeats: true });
    await cal.save({ id, rid, summary: "Yoga, much later", start: T("2026-12-15T19:00:00.000Z"), end: T("2026-12-15T20:00:00.000Z") });
    expect((await day())[1]).toBe("Yoga, much later 2026-12-15T19:00:00.000Z"); expect(files.get(id)!.match(/BEGIN:VEVENT/g)!.length).toBe(2);
    await cal.restore({ id, was }); expect((await day())[1]).toBe("Yoga 2026-12-14T17:00:00.000Z");
  });

  test("deleting one day, changed or not, or all of them", async () => {
    const id = put("yoga", YOGA), cal = open(), rid = "2026-12-14T17:00:00.000Z";
    await cal.save({ id, rid, summary: "Yoga, later", start: T("2026-12-14T19:00:00.000Z"), end: T("2026-12-14T20:00:00.000Z") });
    await cal.remove({ id, rid }); await cal.remove({ id, rid: "2026-12-21T17:00:00.000Z" });
    expect((await starts(cal)).slice(0, 2)).toEqual(["Yoga 2026-12-07T17:00:00.000Z", "Yoga 2026-12-28T17:00:00.000Z"]);
    await cal.remove({ id }); expect(files.size).toBe(0);
    expect(asked.at(-1)!.headers.get("schedule-reply")).toBe("F"); // nobody gets mail about it
  });

  test("days without hours too", async () => {
    const id = put("d", ics(["UID:d", "SUMMARY:Bins", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=WEEKLY;COUNT=3"])), cal = open();
    await cal.remove({ id, rid: "2026-12-08" }); expect(await starts(cal)).toEqual(["Bins 2026-12-01", "Bins 2026-12-15"]);
  });
});

describe("invitations answered in the mail", () => {
  const invite = (hour: string, ...more: string[]) => ics(["UID:abc_R/2@google.com", "SUMMARY:Review", "ORGANIZER;CN=Ann:mailto:ann@example.com", "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:sam@icloud.com",
    `DTSTART:20270104T${hour}0000Z`, `DTEND:20270104T${hour}3000Z`, ...more, "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT10M", "END:VALARM"]).replace("VERSION:2.0", "VERSION:2.0\r\nMETHOD:REQUEST");

  test("accepted, it's in the calendar, once, at its latest time; declined, it's gone", async () => {
    const cal = open();
    expect(await cal.answered(invite("09"), true)).toBe(true); expect(await cal.answered(invite("11"), true)).toBe(true);
    expect(await starts(cal)).toEqual(["Review 2027-01-04T11:00:00.000Z"]);
    expect([...files.values()][0]).not.toMatch(/ORGANIZER|ATTENDEE|METHOD|VALARM/); // or the calendar server would answer Ann too
    expect(await cal.answered(invite("11"), false)).toBe(false); expect(files.size).toBe(0);
    expect(await cal.answered(invite("11"), false)).toBe(false);
  });

  test("in the mail, too, its time is the moment it happens, whatever zone it was written in", async () => {
    const at = (start: string, zone = "") => readInvite(ics(["UID:z", "SUMMARY:z", `DTSTART${start}`, "DTEND:20270105T230000Z"]).replace("BEGIN:VEVENT", `${zone}${zone && "\r\n"}BEGIN:VEVENT`))!.start!.at;
    const outlook = WARSAW.replace("TZID:Europe/Warsaw", "TZID:(UTC+01:00) Sarajevo\\, Warsaw").replace("19810329", "16010325").replace("19961027", "16011028");
    expect(at(";TZID=Europe/Warsaw:20270104T100000", WARSAW)).toBe("2027-01-04T09:00:00.000Z"); expect(at(";TZID=Europe/Warsaw:20270704T100000", WARSAW)).toBe("2027-07-04T08:00:00.000Z");
    expect(at(';TZID="(UTC+01:00) Sarajevo, Warsaw":20270704T100000', outlook)).toBe("2027-07-04T08:00:00.000Z");
    expect(at(";TZID=America/New_York:20270104T220000")).toBe("2027-01-05T03:00:00.000Z"); expect(at(";TZID=America/New_York:20270704T220000")).toBe("2027-07-05T02:00:00.000Z"); // named, but not written out
    expect(at(";TZID=Asia/Kolkata:20270104T220000", WARSAW)).toBe("2027-01-04T16:30:00.000Z");
    // A zone nobody can tell, or written wrong: as it's written, and the page says which zone.
    expect(at(";TZID=Home:20270104T100000")).toBe("2027-01-04T10:00:00"); expect(at(";TZID=Home:20270104T100000", "BEGIN:VTIMEZONE\r\nTZID:Home\r\nEND:VTIMEZONE")).toBe("2027-01-04T10:00:00");
    expect(at(";TZID=Home:20270104T100000", WARSAW.replace("Europe/Warsaw", "Home").replaceAll("RRULE:FREQ=YEARLY", "RRULE:nonsense"))).toBe("2027-01-04T10:00:00");
    // Rules clocks don't have, which would take forever: by the zone's name instead, here and in the calendar.
    const endless = WARSAW.replace("FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "FREQ=SECONDLY"), began = Date.now();
    expect(at(";TZID=Europe/Warsaw:20270104T100000", endless)).toBe("2027-01-04T09:00:00.000Z"); expect(at(";TZID=Home:20270104T100000", endless.replace("Europe/Warsaw", "Home"))).toBe("2027-01-04T10:00:00");
    put("endless", ics(["UID:e", "SUMMARY:e", "DTSTART;TZID=Europe/Warsaw:20270104T100000"]).replace("BEGIN:VEVENT", `${endless}\r\nBEGIN:VEVENT`));
    expect((await list()).length).toBe(1); expect(Date.now() - began).toBeLessThan(2000);
    expect(at(":20270104T100000Z")).toBe("2027-01-04T10:00:00Z"); expect(at(":20270104T100000")).toBe("2027-01-04T10:00:00"); expect(at(";VALUE=DATE:20270104")).toBe("2027-01-04");
  });

  test("one day of a series goes into the series that's there", async () => {
    const cal = open(), day = (hour: string) => invite(hour, "RECURRENCE-ID:20270111T090000Z").replaceAll(`20270104T${hour}`, `20270111T${hour}`);
    await cal.answered(invite("09", "RRULE:FREQ=WEEKLY;COUNT=3"), true); await cal.answered(day("15"), true);
    expect(await starts(cal)).toEqual(["Review 2027-01-04T09:00:00.000Z", "Review 2027-01-11T15:00:00.000Z", "Review 2027-01-18T09:00:00.000Z"]);
    await cal.answered(day("15"), false); expect(await starts(cal)).toEqual(["Review 2027-01-04T09:00:00.000Z", "Review 2027-01-18T09:00:00.000Z"]);
  });

  test("one the calendar server put there itself stays as it is", async () => {
    const id = put("abc_R_2@google.com", invite("09")), before = files.get(id)!;
    expect(await open().answered(invite("11"), true)).toBe(true); expect(files.get(id)).toBe(before);
  });

  test("the answer goes out whatever happens to the calendar, and the page hears about both", async () => {
    const mb = { me: "sam@icloud.com", name: "Sam", email: "sam@icloud.com", identities: [{ name: "Sam", address: "sam@icloud.com" }], limit: 1, folders: async () => [], unread: async () => ({ count: 0, fresh: 0, top: 0, latest: [] }), watch: () => () => {}, rsvp: async () => ({ ok: true, ics: invite("09") }) } as unknown as Mailbox;
    const app = (more = {}) => createApp({ ...CFG, ...more }, { store: memoryStore(), wakeAt: async () => {} }, { trustLoopback: true, mailboxes: [mb] });
    const get = async (a: ReturnType<typeof app>, path: string, body?: unknown) => { const r = await a.fetch(new Request(`http://localhost/api${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})); return [r.status, await r.json()]; };
    const on = app(), off = app({ CALDAV_URL: "off" });
    expect((await get(on, "/folders"))[1].calendar).toBe(true); expect((await get(off, "/folders"))[1].calendar).toBe(false);
    expect(await get(on, "/rsvp", { f: "INBOX", uid: 1, i: 0, accept: true })).toEqual([200, { ok: true, inCalendar: true }]);
    expect(await get(off, "/rsvp", { f: "INBOX", uid: 1, i: 0, accept: true })).toEqual([200, { ok: true }]);
    const [code, { list }] = await get(on, "/calendar?from=2027-01-01T00:00Z&to=2027-02-01T00:00Z"); expect([code, list.length]).toEqual([200, 1]);
    expect((await get(off, "/calendar?from=2027-01-01&to=2027-02-01"))[0]).toBe(404);
    password = "changed"; const late = app();
    expect(await get(late, "/rsvp", { f: "INBOX", uid: 1, i: 0, accept: true })).toEqual([200, { ok: true, inCalendar: null }]);
  });
});
