// Search queries: plain words plus a few filters, turned into an IMAP SEARCH.
//   from:anna  to:me  subject:"umowa najmu"  is:unread  is:starred  has:attachment
//   after:2026-01-01  before:2026-06-30  newer:7d  older:1y  larger:5M  in:sent  in:all
// Words that aren't filters are searched together (as one phrase) in subject, sender, recipients and body.
import type { SearchObject } from "imapflow";

export type Query = {
  criteria: SearchObject | null; // null: no IMAP criteria, list the folder as usual
  att: boolean;                  // keep only messages with attachments
  folder: string;                // "", "all", or a folder to search instead of the open one ("sent", "Work", …)
  text: string;                  // the plain words
};

const UNITS: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };
const SIZES: Record<string, number> = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
const TEXT = ["from", "to", "cc", "bcc", "subject", "body"] as const;
const IS: Record<string, Pick<SearchObject, "seen" | "flagged" | "answered">> = {
  unread: { seen: false }, read: { seen: true }, starred: { flagged: true }, flagged: { flagged: true }, unstarred: { flagged: false },
  answered: { answered: true }, replied: { answered: true },
};

function date(v: string) {
  const d = new Date(/^\d{4}-\d{2}(-\d{2})?$/.test(v) ? v + (v.length == 7 ? "-01" : "") + "T00:00:00" : v);
  return isNaN(+d) ? null : d;
}
function ago(v: string, now: Date) {
  const m = v.match(/^(\d+)([dwmy])$/i);
  return m ? new Date(+now - Number(m[1]) * UNITS[m[2].toLowerCase()] * 864e5) : null;
}
function bytes(v: string) {
  const m = v.match(/^(\d+(?:\.\d+)?)([kmg])?b?$/i);
  return m ? Math.round(Number(m[1]) * (m[2] ? SIZES[m[2].toLowerCase()] : 1)) : null;
}

export function parseQuery(q: string, now = new Date()): Query {
  const c: SearchObject = {}, words: string[] = [];
  let att = false, folder = "";
  // One filter, op:v. Returns false for one it doesn't know (or a value it can't read): that is searched as text.
  const apply = (op: string, v: string) => {
    const lv = v.toLowerCase();
    const set = <K extends keyof SearchObject>(k: K, x: SearchObject[K] | null) => !!x && ((c[k] = x), true);
    if ((TEXT as readonly string[]).includes(op)) return set(op as (typeof TEXT)[number], v);
    switch (op) {
      case "is": return !!IS[lv] && (Object.assign(c, IS[lv]), true);
      case "has": return /^attachments?$|^files?$/.test(lv) && ((att = true), true); // checked on the message structure; iCloud ignores HEADER Content-Type
      case "after": case "since": return set("since", date(v));
      case "before": return set("before", date(v));
      case "newer": return set("since", ago(v, now));
      case "older": return set("before", ago(v, now));
      case "larger": return set("larger", bytes(v));
      case "smaller": return set("smaller", bytes(v));
      case "in": return !!v && ((folder = ["all", "anywhere", "everywhere", "*"].includes(lv) ? "all" : v), true);
    }
    return false;
  };
  for (const [, op, rawVal, quoted, word] of q.matchAll(/(\w+):("[^"]*"|\S+)|"([^"]*)"|(\S+)/g)) {
    if (!op) words.push(quoted ?? word);
    else if (!apply(op.toLowerCase(), rawVal.replace(/^"|"$/g, ""))) words.push(`${op}:${rawVal}`);
  }
  const text = words.join(" ").trim();
  if (text) c.or = [{ subject: text }, { from: text }, { to: text }, { body: text }];
  if (att && !Object.keys(c).length) c.all = true; // "has:attachment" alone: look through the newest messages
  return { criteria: Object.keys(c).length ? c : null, att, folder, text };
}
