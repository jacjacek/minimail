// Rules: what happens to mail as it comes into the Inbox. A rule is a search, as typed in the search field
// (src/search.ts), and what to do with what it finds: archive it, or move it to a folder, Spam or Trash (act; none: it
// stays), and mark it read or star it. There's one rule for a search. Kept per account in the Store; src/app.ts runs
// them on new mail.
import type { Mailbox, Mark } from "./core";
import { fail } from "./http";
import { parseQuery } from "./search";
import type { Store } from "./store";

export type Rule = { id: string; q: string; act?: "archive" | "trash" | "spam" | "move"; to?: string; read?: boolean; star?: boolean };

const ACTS = ["", "archive", "trash", "spam", "move"];
const KEEP = 24 * 3600_000; // how long mail minimail put back in the Inbox stays out of the rules' way
// Mail another app moves back to the Inbox keeps the time it first came: from this long before the last look, it isn't new.
const LATE = 10 * 60_000;

// A rule as the page sends it, checked and tidied. folders: the account's folder paths, for "move".
export function checkRule(x: any, folders: string[]): Rule {
  const q = String(x?.q ?? "").trim().replace(/\s+/g, " ");
  if (!q) throw fail(400, "Type what the mail should match");
  if (q.length > 500) throw fail(400, "That's too long for a rule");
  if (parseQuery(q).folder) throw fail(400, "A rule looks at mail coming into the Inbox, so it takes no in:");
  const act = String(x.act || ""), to = String(x.to || "");
  if (!ACTS.includes(act)) throw fail(400, "Unknown action");
  if (act == "move" && (to == "INBOX" || !folders.includes(to))) throw fail(400, "Pick a folder to move it to");
  if (!act && !x.read && !x.star) throw fail(400, "Pick what happens to this mail");
  const rule: Rule = { id: String(x.id || "") || crypto.randomUUID(), q };
  if (act) rule.act = act as Rule["act"];
  if (act == "move") rule.to = to;
  if (x.read) rule.read = true;
  if (x.star) rule.star = true;
  return rule;
}

// Two searches that find the same mail give the same answer here, whatever their order, quotes and capitals.
const finds = (q: string) => {
  const { criteria, att } = parseQuery(q.toLowerCase(), new Date(0));
  return JSON.stringify([att, Object.entries(criteria || {}).sort(([a], [b]) => (a < b ? -1 : 1))]);
};
// One rule for each search. minimail once kept a rule again each time it was saved (a second tap, a retry), so what's
// stored may hold several: they become one that does what they did together (plan), in the place of the one that moves.
export function once(rules: Rule[]) {
  const out = new Map<string, Rule>();
  for (const r of rules) {
    const k = finds(r.q), was = out.get(k);
    if (!was) { out.set(k, r); continue; }
    const one: Rule = was.act ? { ...was } : { ...r, ...was };
    if (r.read) one.read = true;
    if (r.star) one.star = true;
    if (one.act && !was.act) out.delete(k); // set again below: last
    out.set(k, one);
  }
  return [...out.values()];
}

// What happens to each message the rules found, by UID: marked read or starred if any rule says so, moved by the
// first rule that moves it.
export function plan(found: [Rule, number[]][]) {
  const out = new Map<number, { read: boolean; star: boolean; rule?: Rule }>();
  for (const [r, uids] of found) for (const uid of uids) {
    const p = out.get(uid) || { read: false, star: false };
    p.read ||= !!r.read;
    p.star ||= !!r.star;
    if (r.act) p.rule ??= r;
    out.set(uid, p);
  }
  return out;
}
// Whether a rule's move can happen: not to a folder that's gone, and never deleting for good (with no Trash).
const canMove = (r: Rule, folders: { path: string; use: string | null }[]) =>
  r.act == "trash" ? folders.some(f => f.use == "\\Trash") : r.act != "move" || folders.some(f => f.path == r.to);

// The rules on the Inbox: on these UIDs, or on all of it. Answers how many messages they changed, and where the moved
// ones went (undo).
async function apply(mb: Mailbox, rules: Rule[], uids?: number[]) {
  const found: [Rule, number[]][] = [];
  for (const r of rules) {
    const hits = await mb.find("INBOX", r.q, uids);
    if (hits.length) found.push([r, hits]);
  }
  const undo: { f: string; uids: number[]; to: string }[] = [];
  if (!found.length) return { n: 0, undo };
  const folders = await mb.folders();
  const todo = plan(found.map(([r, hits]) => [canMove(r, folders) ? r : { ...r, act: undefined }, hits]));
  const items = (p: (x: { read: boolean; star: boolean; rule?: Rule }) => unknown) => [...todo].filter(([, x]) => p(x)).map(([uid]) => ({ f: "INBOX", uid }));
  const read = items(x => x.read), star = items(x => x.star); // first: a move gives them new UIDs
  if (read.length) await mb.act(read, "seen");
  if (star.length) await mb.act(star, "star");
  for (const r of new Set([...todo.values()].map(x => x.rule))) {
    if (r) undo.push(...(await mb.act(items(x => x.rule == r), r.act!, r.to)).undo);
  }
  return { n: items(x => x.read || x.star || x.rule).length, undo };
}

// One at a time for each account: asked while one runs, the next starts once it's done.
export function queue() {
  const last = new Map<number, Promise<unknown>>();
  return <T>(a: number, fn: () => Promise<T>) => {
    const run = (last.get(a) || Promise.resolve()).catch(() => {}).then(fn);
    last.set(a, run);
    return run;
  };
}

export function createRules(store: Store, accounts: Map<number, Mailbox>) {
  const box = (a: number) => {
    const mb = accounts.get(a); if (!mb) throw new Error("that account is gone");
    return mb;
  };
  // By address, not by place: accounts can be reordered in the settings.
  const k = (a: number) => box(a).email.toLowerCase();
  const list = async (a: number) => once((await store.get<Rule[]>(`rules:${k(a)}`)) || []);
  const has = async (a: number) => (await list(a)).length > 0;
  const any = async () => {
    for (const a of accounts.keys()) if (await has(a)) return true;
    return false;
  };

  const changing = queue(), inTurn = queue(); // changes to the list don't wait for a run over the mail, which can take a while

  // A new rule goes last (or at `at`: undo of a delete); a changed one stays where it was. A new one for a search that
  // has a rule already changes that one, so a rule saved twice is still one. was: the rule as it was before.
  async function save(a: number, x: any, at?: number) {
    const rule = checkRule(x, x?.act == "move" ? (await box(a).folders()).map(f => f.path) : []);
    return changing(a, async () => {
      const rules = await list(a), own = rules.findIndex(r => r.id == rule.id), same = rules.findIndex(r => finds(r.q) == finds(rule.q));
      if (own >= 0 && same >= 0 && same != own) throw fail(400, "Another rule already looks for this mail");
      const i = own >= 0 ? own : same, was = i >= 0 ? rules[i] : undefined;
      if (was) { rule.id = was.id; rules[i] = rule; } else rules.splice(at ?? rules.length, 0, rule);
      await store.put(`rules:${k(a)}`, rules);
      return { rule, was, list: rules };
    });
  }
  const remove = (a: number, id: string) => changing(a, async () => {
    const rules = await list(a), at = rules.findIndex(r => r.id == id);
    if (at < 0) return { list: rules };
    const [rule] = rules.splice(at, 1);
    await store.put(`rules:${k(a)}`, rules);
    if (!rules.length) await store.delete(`rules-mark:${k(a)}`); // a first rule made later starts from the mail of that day
    return { list: rules, rule, at };
  });
  // Mail minimail is putting back in the Inbox (by Message-ID): left alone for a while, even when a rule matches it.
  async function keep(a: number, mids: string[]) {
    if (!mids.length || !(await has(a))) return;
    const key = `rules-kept:${k(a)}`, now = Date.now(), kept = (await store.get<Record<string, number>>(key)) || {};
    for (const [mid, until] of Object.entries(kept)) if (until < now) delete kept[mid];
    for (const mid of mids) kept[mid] = now + KEEP;
    await store.put(key, kept);
  }

  // New mail, sorted: what came since the last look, except what minimail put back and what came long before (moved
  // back by another app). The first look only marks where the Inbox ends. Answers how many messages the rules changed.
  const sort = (a: number) => inTurn(a, async () => {
    const rules = await list(a);
    if (!rules.length) return 0;
    const since = await store.get<Mark>(`rules-mark:${k(a)}`), now = Date.now();
    const kept = (await store.get<Record<string, number>>(`rules-kept:${k(a)}`)) || {};
    const { mark, list: news } = await box(a).arrivals(since);
    const fresh = news.filter(m => !(kept[m.mid] > now) && m.date >= (since?.at || 0) - LATE).map(m => m.uid);
    const { n } = fresh.length ? await apply(box(a), rules, fresh) : { n: 0 };
    await store.put(`rules-mark:${k(a)}`, mark);
    return n;
  });
  // One rule on everything in the Inbox now ("Also the 3 in the Inbox now").
  const sortAll = (a: number, rule: Rule) => inTurn(a, () => apply(box(a), [rule]));
  // What a search finds in the Inbox now, for the form of a rule: how many, and the newest of them.
  async function look(a: number, q: string) {
    const uids = (await box(a).find("INBOX", q)).sort((x, y) => y - x);
    return { n: uids.length, some: uids.length ? await box(a).peek("INBOX", uids.slice(0, 20)) : [] };
  }

  /** The account is being removed: nothing about it stays. */
  const forget = async (a: number) => { for (const x of ["rules", "rules-mark", "rules-kept"]) await store.delete(`${x}:${k(a)}`); };

  return { list, any, save, remove, keep, sort, sortAll, look, forget };
}
