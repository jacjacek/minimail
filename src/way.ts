// How long the way to an event takes. By car, HERE (router.hereapi.com) says so with the traffic there'll be at that hour,
// when there's a key for it (HERE_KEY, or pasted in an event's form); without one, on a bike and on foot it's OSRM (routing.openstreetmap.de), which
// knows no traffic. The server asks, so they hear of the two places but not who goes. (Places by name are looked for by
// the page itself, public/calendar.js: Photon turns away servers that many share, as Cloudflare's are.)
import { fail } from "./http";
import { moment } from "./zones";

const AT = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, BY = /^(car|ev|bike|foot)$/, REFUSED = /^(Unauthorized|Forbidden)$/;
const get = (url: string) => fetch(url, { headers: { "User-Agent": "minimail" }, signal: AbortSignal.timeout(8000) }).then(r => r.json() as any);

/** mode: an electric car may use the bus lanes (in Poland, until the end of 2027). HERE has nothing for that but a taxi,
 *  which takes the lanes it shares with buses, and the traffic beside them doesn't slow it down. */
async function here(mode: "car" | "taxi", from: string, to: string, at: string, key: string) {
  const { routes, title, error } = await get(`https://router.hereapi.com/v8/routes?${new URLSearchParams({ transportMode: mode, origin: from, destination: to, return: "summary", ...(at && { arrivalTime: at }), apiKey: key })}`);
  if (!routes?.[0]) throw new Error(title || error || "no way");
  return Math.ceil(routes[0].sections.reduce((sum: number, s: any) => sum + s.summary.duration, 0) / 60);
}

/** A key you paste, once HERE has answered with it: the way between two places in Warsaw. */
export async function tryKey(typed: unknown) {
  const key = String(typed || "").trim(); if (!/^[\w-]{20,200}$/.test(key)) throw fail(400, "That isn't a key from HERE");
  await here("car", "52.2297,21.0122", "52.2319,21.0067", "", key).catch(e => { throw REFUSED.test(e.message) ? fail(400, "HERE doesn't accept this key") : (console.error("way: HERE:", e.message), fail(502, "Can't reach HERE")); });
  return key;
}

/** From one place to another ("52.231838,21.005995"), in minutes, to be there at a time ("2027-01-04T10:00") by the clocks
 *  of a zone. lanes: how many of them the bus lanes save; travel: rounded up to five, as an event has it;
 *  nokey: with one that works, there would be traffic. */
export async function findWay({ from = "", to = "", by = "", at = "", zone = "" }: Record<string, string>, key = "") {
  if (![from, to].every(x => AT.test(x)) || !BY.test(by)) throw fail(400, "Pick both places");
  const ev = by == "ev", drives = ev || by == "car", then = at && moment(at, zone, []).replace(".000", ""); let nokey = drives && !key;
  const answer = (minutes: number, traffic = false, lanes = 0) => ({ minutes, traffic, lanes, travel: Math.max(5, Math.ceil(minutes / 5) * 5), nokey });
  if (key && drives) {
    const [car, taxi] = await Promise.allSettled((["car", "taxi"] as const).slice(0, ev ? 2 : 1).map(mode => here(mode, from, to, Date.parse(then) > Date.now() ? then : "", key)));
    for (const x of [car, taxi]) if (x?.status == "rejected") console.error("way: HERE:", x.reason.message);
    if (car.status == "fulfilled") {
      const minutes = Math.min(car.value, taxi?.status == "fulfilled" ? taxi.value : Infinity);
      return answer(minutes, true, car.value - minutes);
    }
    nokey = REFUSED.test(car.reason.message);
  }
  const turned = (at: string) => at.split(",").reverse().join(); // it wants the longitude first
  const { code, routes } = await get(`https://routing.openstreetmap.de/routed-${ev ? "car" : by}/route/v1/driving/${turned(from)};${turned(to)}?overview=false`)
    .catch(e => { console.error("way:", e.message); throw fail(502, "Can't reach the map"); });
  if (!routes?.[0]) throw /^No/.test(code) ? fail(404, "There's no way there") : fail(502, "Can't reach the map");
  return answer(Math.ceil(routes[0].duration / 60));
}
