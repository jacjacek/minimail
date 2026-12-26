// When to leave, on the day: the way to an event you drive to is worked out again as the traffic changes, and the alerts
// that count from when you leave move with it, in the calendar itself, so your phone rings in time.
import type { Calendar } from "./calendar";
import type { CalEvent } from "./events";
import { findWay } from "./way";

const MIN = 60_000, EVERY = 180 * MIN, AHEAD = 120 * MIN; // how often to look for such events; how long before the first alert it starts

/** When the next of those alerts rings, if one is still to. */
const next = (e: CalEvent, now: number) => Math.min(...e.alerts.filter(a => typeof a == "string").map(a => +new Date(e.start.at) + (Number(a.slice(2)) - e.travel) * MIN).filter(t => t > now));
// Not one that others are invited to: they'd hear of every change. Nor one whose travel time you chose: that has no from.
const drives = (e: CalEvent) => /^(car|ev)$/.test(e.from?.by || "") && !!e.place && !e.start.allDay && e.edit && !e.people.length;

/** Looks at what's next in a calendar. Answers when to look again, and whether something moved. */
export async function lookAgain(cal: Calendar, key: string, now = Date.now()) {
  let at = now + EVERY, moved = false;
  for (const e of (await cal.events(now, now + 14 * 60 * MIN)).list.filter(drives)) {
    if (next(e, now) - now <= AHEAD) try {
      const { traffic, travel } = await findWay({ from: e.from!.at, to: e.place, by: e.from!.by, at: e.start.at }, key);
      // Later than you were told only when it's clearly quicker: better early than back and forth.
      if (traffic && (travel > e.travel || travel <= e.travel - 10)) {
        await cal.save({ id: e.id, rid: e.rid, travel, from: e.from }, now);
        e.travel = travel; moved = true;
      }
    } catch (err: any) { console.error("leave:", err.message); } // changed on the phone meanwhile, or no answer: the next time
    const left = next(e, now) - now; // more and more often as it comes closer; then after it, for the one that may follow
    if (left < Infinity) at = Math.min(at, now + (left > AHEAD ? left - AHEAD : left > 5 * MIN ? left / 2 : left + MIN));
  }
  return { at, moved };
}
