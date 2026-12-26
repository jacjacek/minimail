// The way to an event (src/way.ts), against answers as HERE and OSRM give them.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { findWay, tryKey } from "../src/way";

const real = globalThis.fetch; let asked: URL[] = [], answer: (url: URL) => Response;
beforeEach(() => { asked = []; globalThis.fetch = (async (u: string) => { const url = new URL(u); asked.push(url); return answer(url); }) as any; spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { globalThis.fetch = real; (console.error as any).mockRestore(); });
const why = (p: Promise<unknown>) => p.then(() => "", e => `${e.status} ${e.message}`), WAY = { from: "52.2309,21.0025", to: "52.1657,20.9671" };
const osrm = (duration: number) => Response.json({ code: "Ok", routes: [{ duration, distance: 9004 }] }), here = (...durations: number[]) => Response.json({ routes: [{ id: "x", sections: durations.map(duration => ({ type: "vehicle", summary: { duration, length: 9004, baseDuration: 900 } })) }] });
const mode = (url: URL) => url.searchParams.get("transportMode");

test("without a key, and on a bike or on foot, there's no traffic in it", async () => {
  answer = () => osrm(1261.4);
  expect(await findWay({ ...WAY, by: "bike" }, "KEY")).toMatchObject({ minutes: 22, traffic: false, lanes: 0 }); expect(await findWay({ ...WAY, by: "ev", at: "2099-01-05T08:00", zone: "Europe/Warsaw" })).toMatchObject({ minutes: 22, traffic: false, lanes: 0 });
  expect(asked.map(String)).toEqual(["bike", "car"].map(by => `https://routing.openstreetmap.de/routed-${by}/route/v1/driving/21.0025,52.2309;20.9671,52.1657?overview=false`));
  for (const x of [{ to: "../x" }, { by: "rocket" }, { by: "constructor" }, { from: "" }]) expect(await why(findWay({ ...WAY, by: "car", ...x }, "KEY"))).toBe("400 Pick both places");
  expect(asked.length).toBe(2);
});

test("with one, a car's has the traffic of the hour you have to be there", async () => {
  answer = () => here(1200, 301);
  expect(await findWay({ ...WAY, by: "car", at: "2099-01-05T08:00", zone: "Europe/Warsaw" }, "KEY")).toMatchObject({ minutes: 26, traffic: true, lanes: 0 });
  expect(asked[0].origin + asked[0].pathname).toBe("https://router.hereapi.com/v8/routes"); expect(Object.fromEntries(asked[0].searchParams)).toEqual({ transportMode: "car", origin: WAY.from, destination: WAY.to, return: "summary", arrivalTime: "2099-01-05T07:00:00Z", apiKey: "KEY" });
  await findWay({ ...WAY, by: "car", at: "2020-01-05T08:00", zone: "Europe/Warsaw" }, "KEY"); expect(asked[1].searchParams.has("arrivalTime")).toBe(false); // that's gone: as it is now
});

test("an electric one takes the bus lanes, as a taxi does, when that's quicker", async () => {
  answer = url => here(mode(url) == "taxi" ? 1260 : 1980); expect(await findWay({ ...WAY, by: "ev" }, "KEY")).toEqual({ minutes: 21, traffic: true, lanes: 12, travel: 25, nokey: false }); expect(asked.map(mode)).toEqual(["car", "taxi"]);
  answer = url => here(mode(url) == "taxi" ? 2000 : 1980); expect(await findWay({ ...WAY, by: "ev" }, "KEY")).toMatchObject({ minutes: 33, traffic: true, lanes: 0 });
  answer = url => (mode(url) == "taxi" ? Response.json({ title: "Malformed request" }, { status: 400 }) : here(1980)); expect(await findWay({ ...WAY, by: "ev" }, "KEY")).toMatchObject({ minutes: 33, traffic: true, lanes: 0 });
});

test("a key that's refused leaves the way without traffic", async () => {
  answer = url => (url.host == "router.hereapi.com" ? Response.json({ error: "Unauthorized", error_description: "apiKey invalid" }, { status: 401 }) : osrm(600));
  expect(await findWay({ ...WAY, by: "ev" }, "BAD")).toMatchObject({ minutes: 10, traffic: false, lanes: 0 }); expect(JSON.stringify((console.error as any).mock.calls)).not.toContain("BAD");
});

test("says when a key would bring the traffic, and tries the one you paste", async () => {
  const nokey = (by: string, key = "") => findWay({ ...WAY, by }, key).then(x => x.nokey), GOOD = "a_-9".repeat(11);
  answer = url => (url.host != "router.hereapi.com" ? osrm(600) : url.searchParams.get("apiKey") == GOOD ? here(600) : url.searchParams.get("apiKey") == "BUSY" ? Response.json({ error: "Too Many Requests" }, { status: 429 }) : Response.json({ error: "Unauthorized" }, { status: 401 }));
  expect([await nokey("car"), await nokey("ev"), await nokey("bike"), await nokey("car", "OLD"), await nokey("car", GOOD), await nokey("car", "BUSY")]).toEqual([true, true, false, true, false, false]);
  expect(await tryKey(` ${GOOD}\n`)).toBe(GOOD); expect(await why(tryKey("b".repeat(43)))).toBe("400 HERE doesn't accept this key");
  asked = []; for (const x of ["", undefined, "two words of a sentence here", "short", { a: 1 }]) expect(await why(tryKey(x))).toBe("400 That isn't a key from HERE"); expect(asked).toEqual([]);
  answer = () => new Response("<html>", { status: 503 }); expect(await why(tryKey(GOOD))).toBe("502 Can't reach HERE"); expect(JSON.stringify((console.error as any).mock.calls)).not.toContain(GOOD);
});

test("no way there, or no answer: said so", async () => {
  answer = () => Response.json({ code: "NoRoute", message: "Impossible" }, { status: 400 }); expect(await why(findWay({ ...WAY, by: "car" }))).toBe("404 There's no way there");
  answer = () => new Response("<html>busy", { status: 503 }); expect(await why(findWay({ ...WAY, by: "car" }))).toBe("502 Can't reach the map");
  answer = () => Response.json({ message: "Too many" }, { status: 429 }); expect(await why(findWay({ ...WAY, by: "car" }))).toBe("502 Can't reach the map");
});
