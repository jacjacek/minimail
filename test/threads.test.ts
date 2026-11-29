import { expect, test } from "bun:test";
import { group, type Summary } from "../src/core";

const me = "me@example.com", isMe = (a: string) => a == me;
let n = 0;
const msg = (o: Partial<Summary>): Summary => ({
  f: "INBOX", uid: ++n, mid: `<m${n}@x>`, irt: "", refs: [], to: [{ address: me }], cc: [], subject: "", date: "2026-01-01T00:00:00Z",
  seen: true, flagged: false, draft: false, att: false, size: 0, ...o,
});
const ids = (groups: Summary[][]) => groups.map(g => g.map(m => m.uid).sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);

test("replies join by In-Reply-To and References", () => {
  const a = msg({ subject: "Plan" }), b = msg({ subject: "Re: Plan", irt: a.mid }), c = msg({ subject: "Re: Plan", refs: [a.mid, b.mid] });
  expect(ids(group([a, b, c], isMe))).toEqual([[a.uid, b.uid, c.uid]]);
});

test("a reply without headers joins by subject when someone is already in the conversation", () => {
  const a = msg({ subject: "Invoice 11/2026", from: { address: "anna@x.pl" }, date: "2026-11-01T10:00:00Z" });
  const b = msg({ subject: "Re: Invoice 11/2026", from: { address: "anna@x.pl" }, date: "2026-11-02T10:00:00Z" });
  expect(ids(group([a, b], isMe))).toEqual([[a.uid, b.uid]]);
});

test("two unrelated 'Re: Invoice' threads from different people stay apart", () => {
  const a = msg({ subject: "Re: Invoice", from: { address: "anna@x.pl" }, date: "2026-11-01T10:00:00Z" });
  const b = msg({ subject: "Re: Invoice", from: { address: "bob@y.pl" }, date: "2026-11-02T10:00:00Z" });
  expect(ids(group([a, b], isMe))).toEqual([[a.uid], [b.uid]]);
});

test("the subject fallback stops after 60 days", () => {
  const a = msg({ subject: "Report", from: { address: "anna@x.pl" }, date: "2026-01-01T10:00:00Z" });
  const b = msg({ subject: "Re: Report", from: { address: "anna@x.pl" }, date: "2026-05-01T10:00:00Z" });
  expect(ids(group([a, b], isMe))).toEqual([[a.uid], [b.uid]]);
});
