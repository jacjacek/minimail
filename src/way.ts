// How long the way to an event takes, by OSRM on OpenStreetMap's data (routing.openstreetmap.de). The server asks, so it
// hears of the two places but not who goes; and it asks little, as that's run for everyone, for free. (Places by name are
// looked for by the page itself, public/calendar.js: Photon turns away servers that many share, as Cloudflare's are.)
import { fail } from "./http";

const AT = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, BY = /^(car|bike|foot)$/;
const kept = new Map<string, number>(); // the ways found, as the same is asked again when a form is

/** From one place to another ("52.231838,21.005995"), in minutes. Traffic isn't in it. */
export async function findWay(from: string, to: string, by: string) {
  if (![from, to].every(x => AT.test(x)) || !BY.test(by)) throw fail(400, "Pick both places");
  const turned = (at: string) => at.split(",").reverse().join(); // it wants the longitude first
  const url = `https://routing.openstreetmap.de/routed-${by}/route/v1/driving/${turned(from)};${turned(to)}?overview=false`;
  if (!kept.has(url)) {
    const { code, routes } = await fetch(url, { headers: { "User-Agent": "minimail" }, signal: AbortSignal.timeout(8000) }).then(r => r.json() as any)
      .catch(e => { console.error("way:", e.message); throw fail(502, "Can't reach the map"); });
    if (!routes?.[0]) throw /^No/.test(code) ? fail(404, "There's no way there") : fail(502, "Can't reach the map");
    if (kept.size > 200) kept.clear();
    kept.set(url, Math.ceil(routes[0].duration / 60));
  }
  return { minutes: kept.get(url)! };
}
