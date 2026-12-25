// Time zones in calendar files. A file brings the rules of its zones along (VTIMEZONE); one we write needs them too.
import ICAL from "ical.js";

const zones = new Map<string, ICAL.Timezone>(); // by how they're written: each file brings its own copy, and working one out takes longer than reading the rest
const YEARLY = /^(?=.*FREQ=YEARLY)(?=.*BYMONTH=\d+(;|$))((FREQ=YEARLY|BYMONTH=\d+|(BYDAY|BYMONTHDAY|UNTIL|WKST)=[-+\w,]+)(;|$))+$/;
/** The zone of that name as a file writes it. Not one with rules clocks don't have: whoever sent the file could say every
 *  second since 1601, and that would take forever. */
export function zoneIn(vcal: ICAL.Component, id: string) {
  const z = vcal.getAllSubcomponents("vtimezone").find(z => z.getFirstPropertyValue("tzid") == id), k = String(z ?? ""), parts = z?.getAllSubcomponents() || [];
  if (!parts.length || k.length > 20_000 || !parts.every(c => c.getAllProperties("rrule").every(r => YEARLY.test(String(r.getFirstValue()))))) return;
  if (!zones.has(k)) zones.set(k, new ICAL.Timezone(z));
  return zones.get(k);
}

// How far a zone's clocks are ahead of UTC at a moment, in ms. An error for a name nobody knows.
const ahead = (id: string, t: number) => Date.parse(`${new Date(t).toLocaleString("sv", { timeZone: id }).replace(" ", "T")}Z`) - t;

/** The moment it's this time in a zone: by the rules in the file (Outlook has zones of its own), or by the zone's name. */
export function moment(at: string, id: string, tz: string[]) {
  try {
    const zone = tz.length ? zoneIn(ICAL.Component.fromString(["BEGIN:VCALENDAR", ...tz, "END:VCALENDAR"].join("\r\n")), id) : undefined;
    if (zone) { const t = ICAL.Time.fromString(at, undefined as any); t.zone = zone; return t.toJSDate().toISOString(); }
    const utc = Date.parse(`${at}Z`);
    return new Date(utc - ahead(id, utc - ahead(id, utc))).toISOString();
  } catch { return at; } // nobody can tell: as it's written, and the page says in which zone
}

/** A zone written out by its name: the times its clocks change this year ("the last Sunday in March, at two"), every year. */
export function zoneText(id: string, year: number) {
  const parts: string[] = [], offset = (ms: number) => (ms < 0 ? "-" : "+") + new Date(Math.abs(ms)).toISOString().slice(11, 16).replace(":", "");
  const part = (start: Date, from: number, to: number, rule: string[] = []) => {
    const name = to > from ? "DAYLIGHT" : "STANDARD";
    parts.push(`BEGIN:${name}`, `DTSTART:${start.toISOString().slice(0, 19).replace(/[-:]/g, "")}`, ...rule, `TZOFFSETFROM:${offset(from)}`, `TZOFFSETTO:${offset(to)}`, `END:${name}`);
  };
  for (let m = 0; m < 12; m++) {
    let a = Date.UTC(year, m), b = Date.UTC(year, m + 1);
    const from = ahead(id, a), to = ahead(id, b); if (from == to) continue;
    while (b - a > 6e4) { const mid = a + Math.floor((b - a) / 12e4) * 6e4; if (ahead(id, mid) == from) a = mid; else b = mid; }
    const at = new Date(b + from), month = at.getUTCMonth(), day = at.getUTCDate(); // what the clocks say as they change
    const nth = day + 7 > new Date(Date.UTC(year, month + 1, 0)).getUTCDate() ? -1 : Math.ceil(day / 7);
    const first = new Date(at); // the same Sunday in 1970, so that it's in force for whatever comes after
    first.setUTCFullYear(1970, month + (nth < 0 ? 1 : 0), nth < 0 ? 0 : 7 * nth - 6);
    while (first.getUTCDay() != at.getUTCDay()) first.setUTCDate(first.getUTCDate() + Math.sign(nth));
    part(first, from, to, [`RRULE:FREQ=YEARLY;BYMONTH=${month + 1};BYDAY=${nth}${["SU", "MO", "TU", "WE", "TH", "FR", "SA"][at.getUTCDay()]}`]);
  }
  if (!parts.length) { const same = ahead(id, Date.UTC(year, 0)); part(new Date(0), same, same); }
  return ["BEGIN:VTIMEZONE", `TZID:${id}`, ...parts, "END:VTIMEZONE"].join("\r\n");
}
