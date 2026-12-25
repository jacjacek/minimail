// Events in calendar files (src/events.ts, src/zones.ts): what you typed goes in, and comes out the same.
import { describe, expect, test } from "bun:test";
import ICAL from "ical.js";
import { between, eventsIn, isOne, kept, parse, ridOf, series, shape, single, skip, write, type Edit } from "../src/events";
import { moment, zoneIn, zoneText } from "../src/zones";

const ME = { is: (a: string) => /^sam@/i.test(a), address: "sam@icloud.com" }, CAL = { id: "/home/", url: "https://p52-caldav.icloud.com/home/", name: "Home", write: true };
const FROM = Date.UTC(2026, 11, 1), TO = Date.UTC(2027, 11, 31);
const made = (e: Edit) => { const vcal = parse("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR"), ev = new ICAL.Event(); write(vcal, ev, { summary: "x", ...e }, ME); vcal.addSubcomponent(ev.component); return parse(vcal.toString()); };
const whole = (vcal: ICAL.Component) => eventsIn(vcal).find(e => !isOne(e))!;
const change = (vcal: ICAL.Component, e: Edit) => { write(vcal, whole(vcal), e, ME); return parse(vcal.toString()); };
const all = (vcal: ICAL.Component, from = FROM, to = TO) => between(vcal, from, to).map(o => shape(o, "a.ics", CAL, ME)!).sort((a, b) => a.start.at.localeCompare(b.start.at));
const starts = (vcal: ICAL.Component) => all(vcal).map(e => e.start.at.slice(0, 16));
const why = (f: () => unknown) => { try { f(); return ""; } catch (e: any) { return `${e.status} ${e.message}`; } };
const at = (a: string, b = a.replace("T10", "T11"), zone = "Europe/Warsaw"): Edit => ({ start: { at: a }, end: { at: b }, zone });

describe("time zones", () => {
  test("written out by name, they say what the clocks do, all year and in the years after", () => {
    for (const id of ["Europe/Warsaw", "Europe/London", "America/New_York", "America/St_Johns", "Asia/Kolkata", "Australia/Sydney", "Australia/Lord_Howe", "Pacific/Auckland", "Asia/Tokyo", "UTC"]) {
      const vcal = ICAL.Component.fromString(`BEGIN:VCALENDAR\r\n${zoneText(id, 2026)}\r\nEND:VCALENDAR`); expect(zoneIn(vcal, id)).toBeDefined();
      const lines = zoneText(id, 2026).split("\r\n");
      for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2029, 0, 1); t += 5 * 864e5 + 36e5) { const w = new Date(t).toISOString().slice(0, 19); expect([id, w, moment(w, id, lines)]).toEqual([id, w, moment(w, id, [])]); }
    }
    expect(() => zoneText("Mars/Olympus", 2026)).toThrow();
  });

  test("an event goes in at the hour typed in its zone, and stays at it when the clocks change", () => {
    const vcal = made({ ...at("2027-03-15T10:00"), repeat: "FREQ=WEEKLY" });
    expect(starts(vcal).slice(0, 4)).toEqual(["2027-03-15T09:00", "2027-03-22T09:00", "2027-03-29T08:00", "2027-04-05T08:00"]);
    expect(String(vcal)).toContain("DTSTART;TZID=Europe/Warsaw:20270315T100000"); expect(all(vcal)[0]).toMatchObject({ zone: "Europe/Warsaw", repeats: true, repeat: "FREQ=WEEKLY", until: "" });
    const there = change(vcal, at("2027-03-15T10:00", undefined, "America/New_York"));
    expect(starts(there).slice(0, 2)).toEqual(["2027-03-15T14:00", "2027-03-22T14:00"]); expect(all(there)[0].zone).toBe("America/New_York");
    expect(why(() => made(at("2027-03-15T10:00", undefined, "Mars/Olympus")))).toBe("400 Pick another time zone");
    expect(String(made({ ...at("2027-03-15", "2027-03-16") }))).not.toContain("VTIMEZONE"); // a day is a day everywhere
  });
});

describe("repeating", () => {
  test("the rules the form can make", () => {
    const days = (repeat: string, until = "", start = "2027-01-04T10:00") => starts(made({ ...at(start), repeat, until })).map(x => x.slice(0, 10));
    expect(days("FREQ=DAILY;INTERVAL=3", "2027-01-12")).toEqual(["2027-01-04", "2027-01-07", "2027-01-10"]);
    expect(days("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "2027-01-25")).toEqual(["2027-01-04", "2027-01-07", "2027-01-18", "2027-01-21"]);
    expect(days("FREQ=MONTHLY;BYMONTHDAY=1,15", "2027-02-15")).toEqual(["2027-01-15", "2027-02-01", "2027-02-15"]);
    expect(days("FREQ=MONTHLY;BYDAY=-1FR", "2027-03-31")).toEqual(["2027-01-29", "2027-02-26", "2027-03-26"]);
    expect(days("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1", "2027-03-31")).toEqual(["2027-02-01", "2027-03-01"]); // the first weekday; the fourth isn't
    expect(days("FREQ=YEARLY;BYMONTH=1,6", "2027-12-31")).toEqual(["2027-01-04", "2027-06-04"]);
    expect(days("FREQ=YEARLY;BYMONTH=6;BYDAY=2SU", "2027-12-31")).toEqual(["2027-06-13"]);
  });

  test("it starts on the first day the rule means, and as long as it was", () => {
    const [e] = all(made({ ...at("2027-01-01T22:00", "2027-01-02T01:30"), repeat: "FREQ=WEEKLY;BYDAY=MO,WE" })); // typed on a Friday
    expect([e.start.at, e.end.at]).toEqual(["2027-01-04T21:00:00.000Z", "2027-01-05T00:30:00.000Z"]);
    expect(all(made({ ...at("2027-01-01", "2027-01-03"), repeat: "FREQ=WEEKLY;BYDAY=SA" }))[0]).toMatchObject({ start: { at: "2027-01-02" }, end: { at: "2027-01-04" } });
  });

  test("the last day counts, all of it, and comes back as typed", () => {
    for (const [a, b] of [["2027-01-04T23:30", "2027-01-05T00:30"], ["2027-01-04", "2027-01-05"]]) {
      const evs = all(made({ ...at(a, b), repeat: "FREQ=DAILY", until: "2027-01-06" })); expect(evs.length).toBe(3); expect(evs[0]).toMatchObject({ repeat: "FREQ=DAILY", until: "2027-01-06" });
    }
    expect(why(() => made({ ...at("2027-01-04T10:00"), repeat: "FREQ=DAILY", until: "2027-01-01" }))).toBe("400 It stops repeating before it starts");
    for (const r of ["FREQ=SECONDLY", "FREQ=DAILY;BYHOUR=1", "nonsense"]) expect(why(() => made({ ...at("2027-01-04T10:00"), repeat: r }))).toBe("400 It can't repeat like that");
  });

  test("all of them at once: they move as the open one did, and so do the days changed or taken out", () => {
    let vcal = made({ ...at("2027-01-04T10:00"), repeat: "FREQ=WEEKLY", until: "2027-02-08" });
    write(vcal, single(vcal, "2027-01-11T09:00:00.000Z")!, { summary: "special" }, ME); // named otherwise
    write(vcal, single(vcal, "2027-01-18T09:00:00.000Z")!, { ...at("2027-01-19T15:00", "2027-01-19T16:00") }, ME); // moved by itself
    skip(vcal, "2027-01-25T09:00:00.000Z"); vcal = parse(String(vcal));
    expect(starts(vcal)).toEqual(["2027-01-04T09:00", "2027-01-11T09:00", "2027-01-19T14:00", "2027-02-01T09:00", "2027-02-08T09:00"]);
    series(vcal, { rid: "2027-02-01T09:00:00.000Z", ...at("2027-02-02T12:00", "2027-02-02T14:00"), location: "Here" }, ME); vcal = parse(String(vcal));
    expect(all(vcal).map(e => `${e.start.at.slice(0, 16)} ${e.end.at.slice(11, 16)} ${e.summary} ${e.location}`)).toEqual(["2027-01-05T11:00 13:00 x Here", "2027-01-12T11:00 13:00 special Here", "2027-01-19T14:00 15:00 x Here", "2027-02-02T11:00 13:00 x Here"]);
    // Opened on the day that was moved by itself, and another rule: the days it doesn't mean are gone.
    series(vcal, { rid: "2027-01-19T11:00:00.000Z", repeat: "FREQ=WEEKLY;INTERVAL=2", until: "2027-02-28" }, ME); vcal = parse(String(vcal));
    expect(starts(vcal)).toEqual(["2027-01-05T11:00", "2027-01-19T14:00", "2027-02-02T11:00", "2027-02-16T11:00"]);
    // It repeats no more: the open one stays, alone.
    series(vcal, { rid: "2027-02-16T11:00:00.000Z", ...at("2027-02-16T12:00", "2027-02-16T13:00"), repeat: "" }, ME); vcal = parse(String(vcal));
    expect(starts(vcal)).toEqual(["2027-02-16T11:00"]); expect(all(vcal)[0].repeats).toBe(false);
  });

  test("a title for all of them leaves every day where it is", () => {
    const vcal = made({ ...at("2027-01-04", "2027-01-05"), repeat: "FREQ=DAILY", until: "2027-01-07" }); skip(vcal, "2027-01-05");
    series(vcal, { rid: "2027-01-06", summary: "new" }, ME);
    expect(all(parse(String(vcal))).map(e => `${e.summary} ${e.start.at}`)).toEqual(["new 2027-01-04", "new 2027-01-06", "new 2027-01-07"]);
    expect(eventsIn(vcal).map(ridOf)).toEqual([""]);
  });
});

describe("the rest of the form", () => {
  const E = at("2027-01-04T10:00");
  test("alerts, the way there, free or busy, a link; and each away again", () => {
    let vcal = made({ ...E, alerts: [-15, -1440], travel: 90, free: true, link: "meet.example.com/a" });
    expect(all(vcal)[0]).toMatchObject({ alerts: [-15, -1440], travel: 90, free: true, link: "https://meet.example.com/a" });
    for (const s of ["TRIGGER:-PT15M", "TRIGGER:-P1D", "X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT1H30M", "TRANSP:TRANSPARENT"]) expect(String(vcal)).toContain(s);
    vcal = change(vcal, { alerts: [], travel: 0, free: false, link: "" });
    expect(all(vcal)[0]).toMatchObject({ alerts: [], travel: 0, free: false, link: "" }); expect(String(vcal)).not.toMatch(/VALARM|TRAVEL|URL/);
  });

  test("what isn't said stays: other alerts, and what other apps keep there", () => {
    const more = ["BEGIN:VALARM", "ACTION:NONE", "TRIGGER;VALUE=DATE-TIME:19760401T005545Z", "END:VALARM", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER;RELATED=END:PT0S", "END:VALARM", "BEGIN:VALARM", "ACTION:AUDIO", "TRIGGER:-PT15M", "X-MINE:kept", "END:VALARM", "URL:message://x", "X-THEIRS:1", "END:VEVENT"].join("\r\n");
    let vcal = parse(String(made(E)).replace("END:VEVENT", more)); expect(all(vcal)[0]).toMatchObject({ alerts: [-15], link: "" });
    vcal = change(vcal, { alerts: [-15, 0], summary: "y" }); expect(all(vcal)[0].alerts).toEqual([0, -15]);
    for (const s of ["ACTION:NONE", "RELATED=END", "X-MINE:kept", "URL:message://x", "X-THEIRS:1"]) expect(String(vcal)).toContain(s);
  });

  test("a place on the map, the way there, and alerts that count from when you leave, as Apple writes them", () => {
    const HOME = { text: "Złota 44\n00-120 Warszawa, Polska", at: "52.2309,21.0025", by: "car" }, text = (v: unknown) => String(v).replace(/\r\n /g, "");
    let vcal = made({ ...E, location: "Pałac Kultury\nPlac Defilad 1, 00-901 Warszawa", place: "52.2318,21.006", from: HOME, travel: 25, alerts: ["go-10", "go0", 0] });
    expect(all(vcal)[0]).toMatchObject({ location: "Pałac Kultury\nPlac Defilad 1, 00-901 Warszawa", place: "52.2318,21.006", from: HOME, travel: 25, alerts: [0, "go0", "go-10"] });
    for (const s of ["LOCATION:Pałac Kultury\\nPlac Defilad 1\\, 00-901 Warszawa", 'X-APPLE-STRUCTURED-LOCATION;X-ADDRESS="Plac Defilad 1, 00-901 Warszawa";X-APPLE-RADIUS=100;X-TITLE=Pałac Kultury;VALUE=URI:geo:52.2318,21.006',
      "X-APPLE-TRAVEL-START;ROUTING=CAR;X-ADDRESS=\"00-120 Warszawa, Polska\"", "TRIGGER;X-APPLE-RELATED-TRAVEL=-PT10M:-PT35M", "TRIGGER;X-APPLE-RELATED-TRAVEL=PT0S:-PT25M", "X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC"]) expect(text(vcal)).toContain(s);
    vcal = change(vcal, { travel: 40, from: { ...HOME, by: "foot" } }); // the way takes longer: they ring earlier
    expect(all(vcal)[0]).toMatchObject({ travel: 40, from: { by: "foot" }, alerts: [0, "go0", "go-10"] }); expect(text(vcal)).toContain("X-APPLE-RELATED-TRAVEL=-PT10M:-PT50M"); expect(text(vcal).match(/BEGIN:VALARM/g)!.length).toBe(3);
    vcal = change(vcal, { travel: 20, from: { ...HOME, by: "ev" } }); expect(all(vcal)[0].from).toEqual({ ...HOME, by: "ev" }); expect(text(vcal)).toContain("ROUTING=CAR"); // a car to Apple
    vcal = change(vcal, { travel: 0, from: null }); expect(all(vcal)[0]).toMatchObject({ travel: 0, from: null }); expect(all(vcal)[0].alerts.sort()).toEqual([-10, 0, 0]); expect(text(vcal)).not.toMatch(/RELATED-TRAVEL|TRAVEL-START/);
    vcal = change(vcal, { location: "At home", place: "" }); expect(all(vcal)[0]).toMatchObject({ location: "At home", place: "" }); expect(text(vcal)).not.toContain("STRUCTURED");
    for (const e of [{ location: "x", place: "1,2;X=3" }, { alerts: ["gone"] }, { travel: 5, from: { text: "x", at: "here", by: "car" } }]) expect(why(() => made({ ...E, ...e }))).toMatch(/^400 Pick/);
  });

  test("the same, from an iPhone", () => {
    const more = ["LOCATION:My Title\\nMy Address", "X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS=My Address;X-APPLE-RADIUS=40;X-TITLE=My Title:geo:52.063921,5.128511", "X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT15M",
      'X-APPLE-TRAVEL-START;ROUTING=TRANSIT;VALUE=URI;X-ADDRESS="1 Road\\\\n2 Town";X-TITLE=Home:geo:52.1,5.1', "BEGIN:VALARM", "TRIGGER;X-APPLE-RELATED-TRAVEL=-PT30M:-PT45M", "ACTION:AUDIO", "END:VALARM", "END:VEVENT"].join("\r\n");
    expect(all(parse(String(made(E)).replace("END:VEVENT", more)))[0]).toMatchObject({ location: "My Title\nMy Address", place: "52.063921,5.128511", travel: 15, alerts: ["go-30"], from: { at: "52.1,5.1", by: "" } });
  });

  test("guests: asked in your name, kept as they answered, and with the last one gone it's yours alone", () => {
    let vcal = made({ ...E, guests: '"Ellis, Nora" <nora@example.com>, ben@example.com, Sam <sam@icloud.com>' });
    expect(all(vcal)[0]).toMatchObject({ mine: true, edit: true, organizer: "", people: [{ name: "Ellis, Nora", address: "nora@example.com", status: "needs-action" }, { name: "ben@example.com", address: "ben@example.com", status: "needs-action" }] });
    const text = String(vcal).replace(/\r\n /g, ""); expect(text).toContain("ORGANIZER:mailto:sam@icloud.com"); expect(text).toMatch(/ATTENDEE;[^\r]*PARTSTAT=ACCEPTED:mailto:sam@icloud.com/); expect(text.match(/ATTENDEE/g)!.length).toBe(3);
    vcal = parse(text.replace("PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:nora", "PARTSTAT=ACCEPTED:mailto:nora"));
    vcal = change(vcal, { guests: "Nora <NORA@example.com>; leo@example.com" });
    expect(all(vcal)[0].people.map(p => `${p.name} ${p.status}`)).toEqual(["Ellis, Nora accepted", "leo@example.com needs-action"]);
    expect(String(change(vcal, { guests: " " }))).not.toMatch(/ATTENDEE|ORGANIZER/);
    expect(why(() => made({ ...E, guests: "nora@example.com, Ben" }))).toBe("400 “Ben” isn't an address");
  });

  test("files: which ones are the calendar server's to give out, and one taken away", () => {
    const files = ["ATTACH;MANAGED-ID=m1;FILENAME=\"Plan, v2.pdf\":https://p52-caldav.icloud.com/att/1", "ATTACH:https://elsewhere.example/dir/map.png?x=1", "ATTACH;ENCODING=BASE64;VALUE=BINARY;FILENAME=note.txt:aGk=", "END:VEVENT"].join("\r\n");
    const vcal = parse(String(made(E)).replace("END:VEVENT", files));
    expect(all(vcal)[0].files).toEqual([{ key: "m1", name: "Plan, v2.pdf", link: "" }, { key: "1", name: "map.png", link: "https://elsewhere.example/dir/map.png?x=1" }, { key: "2", name: "note.txt", link: "" }]);
    expect(all(change(vcal, { files: ["m1"] }))[0].files.map(f => f.name)).toEqual(["Plan, v2.pdf"]);
    expect(["https://p52-calendarws.icloud.com/x", "http://p52-caldav.icloud.com/x", "https://icloud.com.example/x", "https://evil-icloud.com/x", "file:///etc/passwd"].map(x => kept(x, CAL))).toEqual([true, false, false, false, false]);
  });
});
