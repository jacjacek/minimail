// The way to an event (src/way.ts), against answers as OSRM gives them.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { findWay } from "../src/way";

const real = globalThis.fetch; let asked: string[] = [], answer: any = {};
beforeEach(() => { asked = []; globalThis.fetch = (async (u: string) => { asked.push(String(u)); return answer instanceof Response ? answer : Response.json(answer); }) as any; spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { globalThis.fetch = real; (console.error as any).mockRestore(); });
const why = (p: Promise<unknown>) => p.then(() => "", e => `${e.status} ${e.message}`);

test("the way takes whole minutes, is asked for once, and only between real places", async () => {
  answer = { code: "Ok", routes: [{ duration: 1261.4, distance: 9004 }] };
  for (let i = 0; i < 2; i++) expect(await findWay("52.2309,21.0025", "52.1657,20.9671", "bike")).toEqual({ minutes: 22 });
  expect(asked).toEqual(["https://routing.openstreetmap.de/routed-bike/route/v1/driving/21.0025,52.2309;20.9671,52.1657?overview=false"]);
  for (const [a, b, by] of [["52,21", "../x", "car"], ["52,21", "52,22", "rocket"], ["52,21", "52,22", "constructor"], ["", "52,22", "car"]]) expect(await why(findWay(a, b, by))).toBe("400 Pick both places");
  expect(asked.length).toBe(1);
});

test("no way there, or no answer: said so, and asked again the next time", async () => {
  answer = Response.json({ code: "NoRoute", message: "Impossible" }, { status: 400 }); expect(await why(findWay("52,21", "10,10", "car"))).toBe("404 There's no way there");
  answer = new Response("<html>busy", { status: 503 }); expect(await why(findWay("52,21", "10,10", "car"))).toBe("502 Can't reach the map");
  answer = Response.json({ message: "Too many" }, { status: 429 }); expect(await why(findWay("52,21", "10,10", "car"))).toBe("502 Can't reach the map");
  answer = { code: "Ok", routes: [{ duration: 60 }] }; expect(await findWay("52,21", "10,10", "car")).toEqual({ minutes: 1 }); expect(asked.length).toBe(4);
});
