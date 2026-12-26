// How long the way to an event takes. By car, HERE (router.hereapi.com) says so with the traffic there'll be at that hour,
// when there's a key for it (HERE_KEY); without one, on a bike and on foot it's OSRM (routing.openstreetmap.de), which
// knows no traffic. The server asks, so they hear of the two places but not who goes. (Places by name are looked for by
// the page itself, public/calendar.js: Photon turns away servers that many share, as Cloudflare's are.)
import { fail } from "./http";
import { moment } from "./zones";

const AT = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, BY = /^(car|ev|bike|foot)$/;
const get = (url: string) => fetch(url, { headers: { "User-Agent": "minimail" }, signal: AbortSignal.timeout(8000) }).then(r => r.json() as any);

/** mode: an electric car may use the bus lanes (in Poland, until the end of 2027). HERE has nothing for that but a taxi,
 *  which takes the lanes it shares with buses, and the traffic beside them doesn't slow it down. */
async function here(mode: "car" | "taxi", from: string, to: string, at: string, key: string) {
  const { routes, title, error } = await get(`https://router.hereapi.com/v8/routes?${new URLSearchParams({ transportMode: mode, origin: from, destination: to, return: "summary", ...(at && { arrivalTime: at }), apiKey: key })}`);
  if (!routes?.[0]) throw new Error(title || error || "no way");
  return Math.ceil(routes[0].sections.reduce((sum: number, s: any) => sum + s.summary.duration, 0) / 60);
}

/** From one place to another ("52.231838,21.005995"), in minutes, to be there at a time ("2027-01-04T10:00") by the clocks
 *  of a zone. lanes: how many of them the bus lanes save; travel: rounded up to five, as an event has it. */
export async function findWay({ from = "", to = "", by = "", at = "", zone = "" }: Record<string, string>, key = "") {
  if (![from, to].every(x => AT.test(x)) || !BY.test(by)) throw fail(400, "Pick both places");
  const ev = by == "ev", answer = (minutes: number, traffic = false, lanes = 0) => ({ minutes, traffic, lanes, travel: Math.max(5, Math.ceil(minutes / 5) * 5) }), then = at && moment(at, zone, []).replace(".000", "");
  if (key && (ev || by == "car")) {
    const [car, taxi] = await Promise.allSettled((["car", "taxi"] as const).slice(0, ev ? 2 : 1).map(mode => here(mode, from, to, Date.parse(then) > Date.now() ? then : "", key)));
    for (const x of [car, taxi]) if (x?.status == "rejected") console.error("way: HERE:", x.reason.message);
    if (car.status == "fulfilled") {
      const minutes = Math.min(car.value, taxi?.status == "fulfilled" ? taxi.value : Infinity);
      return answer(minutes, true, car.value - minutes);
    }
  }
  const turned = (at: string) => at.split(",").reverse().join(); // it wants the longitude first
  const { code, routes } = await get(`https://routing.openstreetmap.de/routed-${ev ? "car" : by}/route/v1/driving/${turned(from)};${turned(to)}?overview=false`)
    .catch(e => { console.error("way:", e.message); throw fail(502, "Can't reach the map"); });
  if (!routes?.[0]) throw /^No/.test(code) ? fail(404, "There's no way there") : fail(502, "Can't reach the map");
  return answer(Math.ceil(routes[0].duration / 60));
}
