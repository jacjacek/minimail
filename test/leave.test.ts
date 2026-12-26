// When to leave, on the day (src/leave.ts): a morning goes by, the traffic changes, and a phone rings by what's in the calendar.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import ICAL from "ical.js";
import type { Calendar } from "../src/calendar";
import { between, type Edit, eventsIn, parse, shape, single, write } from "../src/events";
import { lookAgain } from "../src/leave";

const real = globalThis.fetch, MIN = 60_000, ME = { is: (a: string) => a == "sam@x.org", address: "sam@x.org" }, CAL = { id: "/c/", url: "https://x/c/", name: "Home", write: true };
const HOME = { text: "Home", at: "52.2,21.0", by: "car" }, EVENT: Edit = { summary: "Dentist", location: "Quay Dental", place: "52.3,21.1", from: HOME, travel: 30, alerts: ["go-10", "go0"], start: { at: "2027-01-04T12:00" }, end: { at: "2027-01-04T13:00" }, zone: "Europe/Warsaw" };
const NOON = +new Date("2027-01-04T11:00:00Z"), clock = (t: number) => new Date(t + 60 * MIN).toISOString().slice(11, 16);
let ics = "", saves = 0, traffic: (now: number) => number | Response, now = 0, asked = 0;
beforeEach(() => { saves = asked = 0; spyOn(console, "error").mockImplementation(() => {}); globalThis.fetch = (async (u: string) => { asked++; const x = u.startsWith("https://router.hereapi.com/") ? traffic(now) : Response.json({ code: "Ok", routes: [{ duration: 60 }] }); return x instanceof Response ? x : Response.json({ routes: [{ sections: [{ summary: { duration: x * 60 } }] }] }); }) as any; });
afterEach(() => { globalThis.fetch = real; (console.error as any).mockRestore(); });
function made(e: Partial<Edit> = {}) {
  const vcal = parse("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR"), ev = new ICAL.Event(); ev.uid = "1"; write(vcal, ev, { ...EVENT, ...e }, ME); vcal.addSubcomponent(ev.component); ics = vcal.toString();
}
const cal = {
  events: async (from: number, to: number) => ({ list: between(parse(ics), from, to).map(o => shape(o, "/c/1.ics", CAL, ME)!) }),
  save: async (e: Edit, now: number) => { saves++; const vcal = parse(ics); write(vcal, e.rid ? single(vcal, e.rid)! : eventsIn(vcal)[0], e, ME, 0, now); ics = vcal.toString(); },
} as unknown as Calendar;
const events = (from = NOON - 6 * 60 * MIN, to = NOON + 60 * MIN) => cal.events(from, to).then(x => x.list);
/** What rings between two moments, by the triggers alone, as a phone goes. */
const rung = (from: number, to: number) => between(parse(ics), from, NOON + 60 * MIN).flatMap(o => o.ev.component.getAllSubcomponents("valarm").map(a => ({ at: o.start.toJSDate().getTime() + (a.getFirstPropertyValue("trigger") as ICAL.Duration).toSeconds() * 1000, uid: a.getFirstPropertyValue("uid") }))).filter(x => x.at > from && x.at <= to);
async function morning(from = NOON - 5 * 60 * MIN) {
  const rings: string[] = [], looks: string[] = [];
  for (now = from; now < NOON;) { looks.push(clock(now)); const { at } = await lookAgain(cal, "KEY", now), to = Math.min(at, NOON); expect(at).toBeGreaterThan(now); rings.push(...rung(now, to).map(x => clock(x.at))); now = at; }
  return { rings: rings.sort(), looks };
}

test("nothing changes: it rings when it would, and nothing is written", async () => {
  made(); traffic = () => 28; const { rings, looks } = await morning();
  expect(rings).toEqual(["11:20", "11:30"]); expect(saves).toBe(0); expect(looks.slice(0, 3)).toEqual(["07:00", "09:20", "10:20"]); expect(asked).toBeLessThan(10);
});

test("a jam two hours before: it rings earlier, once", async () => {
  made(); traffic = t => (t > NOON - 110 * MIN ? 48 : 28);
  expect((await morning()).rings).toEqual(["11:00", "11:10"]); expect(saves).toBe(1); expect((await events())[0]).toMatchObject({ travel: 50, alerts: ["go0", "go-10"], from: HOME, location: "Quay Dental", place: "52.3,21.1" });
});

test("a jam after the first one rang: only the other moves, and at once if you should have left", async () => {
  made(); traffic = t => (t > NOON - 40 * MIN ? 55 : 28); const { rings } = await morning(); // since 11:20
  expect(rings[0]).toBe("11:20"); expect(rings.length).toBe(2); expect(rings[1] > "11:20" && rings[1] < "11:30").toBe(true);
});

test("quicker: later, but only when clearly so; and never twice", async () => {
  made({ travel: 60 }); traffic = () => 33; expect((await morning()).rings).toEqual(["11:15", "11:25"]);
  made({ travel: 40 }); saves = 0; traffic = () => 33; expect((await morning()).rings).toEqual(["11:10", "11:20"]); expect(saves).toBe(0);
  made({ travel: 60 }); traffic = t => (t > NOON - 68 * MIN ? 20 : 58); const { rings } = await morning(); expect(rings[0]).toBe("10:50"); expect(rings.length).toBe(2); // the first rang for an hour's way
});

test("left alone: a time you chose, a bike, guests, no alert to leave, and what HERE doesn't know", async () => {
  traffic = () => 90;
  for (const e of [{ from: null }, { from: { ...HOME, by: "bike" } }, { alerts: [-30] }, { place: "" }, { guests: "ben@x.org" }]) { made(e); expect((await morning()).looks).toEqual(["07:00", "10:00"]); }
  expect([saves, asked]).toEqual([0, 0]);
  made(); traffic = () => new Response("{}", { status: 503 }); expect((await morning()).rings).toEqual(["11:20", "11:30"]); expect(saves).toBe(0); // OSRM's empty roads don't count
});

test("a repeating one: only that day's way, and the others keep theirs", async () => {
  made({ repeat: "FREQ=DAILY" }); traffic = () => 45; const { rings } = await morning(); expect(rings).toEqual(["11:05", "11:15"]); expect(saves).toBe(1);
  expect((await events(NOON - 60 * MIN, NOON + 3 * 1440 * MIN + MIN)).map(e => [e.start.at.slice(8, 10), e.travel]).sort()).toEqual([["04", 45], ["05", 30], ["06", 30], ["07", 30]]);
});
