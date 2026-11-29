// Search queries: plain words plus a few filters, turned into an IMAP SEARCH.
//   from:anna  to:me  subject:"umowa najmu"  is:unread  is:starred  has:attachment
//   after:2026-01-01  before:2026-06-30  newer:7d  older:1y  larger:5M  in:sent  in:all
// Words that aren't filters are searched together (as one phrase) in subject, sender, recipients and body.

export type Query = {
  criteria: Record<string, any> | null; // null: no IMAP criteria, list the folder as usual
  att: boolean;                         // keep only messages with attachments
  folder: string;                       // "", "all", or a folder to search instead of the open one ("sent", "Work", …)
  text: string;                         // the plain words
};

const UNITS: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };
const SIZES: Record<string, number> = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 };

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
  const c: Record<string, any> = {}, words: string[] = [];
  let att = false, folder = "";
  for (const [, op, rawVal, quoted, word] of q.matchAll(/(\w+):("[^"]*"|\S+)|"([^"]*)"|(\S+)/g)) {
    if (!op) { words.push(quoted ?? word); continue; }
    const v = rawVal.replace(/^"|"$/g, ""), lv = v.toLowerCase();
    const ok = (() => {
      switch (op.toLowerCase()) {
        case "from": case "to": case "cc": case "bcc": case "subject": case "body": return v ? ((c[op.toLowerCase()] = v), true) : false;
        case "is":
          if (lv == "unread") c.seen = false; else if (lv == "read") c.seen = true;
          else if (lv == "starred" || lv == "flagged") c.flagged = true; else if (lv == "unstarred") c.flagged = false;
          else if (lv == "answered" || lv == "replied") c.answered = true; else return false;
          return true;
        case "has": return /^attachments?$|^files?$/.test(lv) ? ((att = true), true) : false; // checked on the message structure; iCloud ignores HEADER Content-Type
        case "after": case "since": { const d = date(v); return d ? ((c.since = d), true) : false; }
        case "before": { const d = date(v); return d ? ((c.before = d), true) : false; }
        case "newer": { const d = ago(v, now); return d ? ((c.since = d), true) : false; }
        case "older": { const d = ago(v, now); return d ? ((c.before = d), true) : false; }
        case "larger": { const n = bytes(v); return n ? ((c.larger = n), true) : false; }
        case "smaller": { const n = bytes(v); return n ? ((c.smaller = n), true) : false; }
        case "in": return v ? ((folder = ["all", "anywhere", "everywhere", "*"].includes(lv) ? "all" : v), true) : false;
      }
      return false;
    })();
    if (!ok) words.push(`${op}:${rawVal}`); // not a filter we know: search for it as text
  }
  const text = words.join(" ").trim();
  if (text) c.or = [{ subject: text }, { from: text }, { to: text }, { body: text }];
  if (att && !Object.keys(c).length) c.all = true; // "has:attachment" alone: look through the newest messages
  return { criteria: Object.keys(c).length ? c : null, att, folder, text };
}
