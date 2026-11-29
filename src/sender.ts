// What the headers say about who sent a message, for the card that opens on the sender's name: who it came through
// (Sender, a mailing list), who handled it (the SPF and DKIM domains), whether it checked out (SPF, DKIM, DMARC), and
// the program it was written in.
//
// The checks come from Authentication-Results, which the receiving server adds on top of the message. Anyone can put a
// header of that name into a message they send, so the topmost result for each check wins: the receiving server's
// own (iCloud adds one per check, as do Gmail and Fastmail) sits above anything that came with the message.

export type Line = { key: string; line: string };
export type Check = { method: string; result: string; props: Record<string, string> };
export type About = {
  sender?: string;                         // Sender:, when it isn't the From address ("on behalf of")
  list?: { name: string; id: string };     // List-Id
  mailedBy?: string;                       // the envelope sender's domain (SPF), or Return-Path's
  signedBy: string[];                      // domains with a passing DKIM signature
  spf?: string; dkim?: string; dmarc?: string;
  mailer?: string;                         // X-Mailer or User-Agent
  org?: string;                            // Organization
};

const unfold = (l: Line) => l.line.replace(/^[^:]*:\s*/, "").replace(/\r?\n[ \t]+/g, " ").trim();
const domainOf = (s = "") => s.replace(/^.*@/, "").replace(/[<>\s]/g, "").toLowerCase();
const addressIn = (s: string) => s.match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0]?.toLowerCase() || "";

// "icloud.com; dkim=pass (2048-bit) header.d=example.org header.s=k1; spf=pass smtp.mailfrom=a@example.org"
// → one Check per method=result. ARC-Authentication-Results starts with "i=1;", which is skipped.
export function checks(v: string): Check[] {
  for (let i = 0; i < 3; i++) v = v.replace(/\([^()]*\)/g, " "); // comments, nested a little
  return v.split(";").slice(1).flatMap(p => {
    const m = p.trim().match(/^([\w-]+)\s*=\s*([\w-]+)([\s\S]*)$/);
    if (!m || m[1].toLowerCase() == "i") return [];
    const props = Object.fromEntries([...m[3].matchAll(/([\w-]+\.[\w.-]+)\s*=\s*("[^"]*"|[^\s;]+)/g)].map(x => [x[1].toLowerCase(), x[2].replace(/"/g, "")]));
    return [{ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props }];
  });
}

export function about(lines: readonly Line[], from?: { address?: string }): About {
  const all = (k: string) => lines.filter(h => h.key == k).map(unfold);
  const first = (k: string) => all(k)[0] || "";
  // Authentication-Results first, then ARC's copy of what an earlier server saw (a forwarder's, say).
  const found = [...all("authentication-results"), ...all("arc-authentication-results")].flatMap(checks);
  const top = (method: string) => found.find(c => c.method == method);
  const dkim = found.filter(c => c.method == "dkim");
  const signedBy = [...new Set(dkim.filter(c => c.result == "pass").map(c => domainOf(c.props["header.d"] || c.props["header.i"])).filter(Boolean))];
  const spf = top("spf");
  const sender = addressIn(first("sender"));
  const listId = first("list-id"), lm = listId.match(/^(.*?)<([^<>]+)>/);
  const list = listId ? { name: (lm ? lm[1] : "").trim().replace(/^"|"$/g, ""), id: (lm ? lm[2] : listId).trim() } : undefined;
  const mailer = (first("x-mailer") || first("user-agent")).slice(0, 80);
  const out: About = {
    mailedBy: domainOf(spf?.props["smtp.mailfrom"] || first("return-path")) || undefined,
    signedBy, spf: spf?.result, dkim: dkim.length ? (signedBy.length ? "pass" : dkim[0].result) : undefined, dmarc: top("dmarc")?.result,
    sender: sender && sender != from?.address?.toLowerCase() ? sender : undefined,
    list, mailer: mailer || undefined, org: first("organization").slice(0, 80) || undefined,
  };
  for (const k of Object.keys(out) as (keyof About)[]) if (out[k] === undefined) delete out[k];
  return out;
}
