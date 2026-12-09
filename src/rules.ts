// Your rules, kept per account in the Store, and running them. src/app.ts runs them on new mail as it comes (IMAP
// IDLE), every couple of minutes with every page closed, and before the Inbox is listed; core.ts does the IMAP part.
import type { Mailbox, Mark, Rule } from "./core";
import { fail } from "./http";
import { parseQuery } from "./search";
import type { Store } from "./store";

const ACTS = ["", "archive", "trash", "spam", "move"];
const KEEP = 24 * 3600_000; // how long a message minimail put back in the Inbox stays out of the rules' way

// A rule as the page sends it, checked and tidied: a search outside "in:", and something to do with what it finds.
// folders: the account's folder paths, for "move".
export function checkRule(x: any, folders: string[]): Rule {
  const q = String(x?.q ?? "").trim().replace(/\s+/g, " ");
  if (!q) throw fail(400, "Type what the mail should match");
  if (q.length > 500) throw fail(400, "That's too long for a rule");
  if (parseQuery(q).folder) throw fail(400, "A rule looks at mail coming into the Inbox, so it takes no in:");
  const act = String(x.act || "");
  if (!ACTS.includes(act)) throw fail(400, "Unknown action");
  const to = String(x.to || "");
  if (act == "move" && (!to || to == "INBOX" || !folders.includes(to))) throw fail(400, "Pick a folder to move it to");
  const rule: Rule = { id: String(x.id || "") || crypto.randomUUID(), q };
  if (act) rule.act = act as Rule["act"];
  if (act == "move") rule.to = to;
  if (x.read) rule.read = true;
  if (x.star) rule.star = true;
  if (!act && !rule.read && !rule.star) throw fail(400, "Pick what happens to this mail");
  return rule;
}

export function createRules(store: Store, accounts: Mailbox[]) {
  // By address, not by place: accounts can be reordered in the settings.
  const k = (a: number) => accounts[a].email.toLowerCase();
  const list = async (a: number) => (await store.get<Rule[]>(`rules:${k(a)}`)) || [];
  const has = async (a: number) => (await list(a)).length > 0;
  const any = async () => {
    for (const a of accounts.keys()) if (await has(a)) return true;
    return false;
  };
  const mark = (a: number) => store.get<Mark>(`rules-mark:${k(a)}`);

  // A new rule goes last (or at `at`: undo of a delete); an edited one stays where it was.
  async function save(a: number, x: unknown, at?: number) {
    const rule = checkRule(x, (await accounts[a].folders()).map(f => f.path)), rules = await list(a);
    const i = rules.findIndex(r => r.id == rule.id);
    if (i >= 0) rules[i] = rule; else rules.splice(at ?? rules.length, 0, rule);
    await store.put(`rules:${k(a)}`, rules);
    return { rule, list: rules };
  }
  async function remove(a: number, id: string) {
    const rules = await list(a), at = rules.findIndex(r => r.id == id);
    if (at < 0) return { list: rules };
    const [rule] = rules.splice(at, 1);
    await store.put(`rules:${k(a)}`, rules);
    if (!rules.length) await store.delete(`rules-mark:${k(a)}`); // a first rule made later starts from the mail of that day
    return { list: rules, rule, at };
  }
  // Messages minimail is putting back in the Inbox (by Message-ID): left alone, even when a rule matches them.
  async function keep(a: number, mids: string[]) {
    if (!mids.length || !(await has(a))) return;
    const key = `rules-kept:${k(a)}`, now = Date.now(), kept = (await store.get<Record<string, number>>(key)) || {};
    for (const [mid, until] of Object.entries(kept)) if (until < now) delete kept[mid];
    for (const mid of mids) kept[mid] = now + KEEP;
    await store.put(key, kept);
  }

  // New mail, sorted by the rules: answers how many messages they changed. One run at a time for each account;
  // asked while one runs, it looks again once that's done (once, however often it was asked meanwhile).
  const running = new Map<number, Promise<number>>(), queued = new Map<number, Promise<number>>();
  function sort(a: number): Promise<number> {
    const waiting = queued.get(a);
    if (waiting) return waiting;
    const now = running.get(a);
    const next: Promise<number> = (now ? now.catch(() => 0) : Promise.resolve(0)).then(() => {
      if (queued.get(a) == next) queued.delete(a);
      return sortNow(a);
    });
    if (now) queued.set(a, next);
    running.set(a, next);
    next.catch(() => {}).finally(() => { if (running.get(a) == next) running.delete(a); });
    return next;
  }
  async function sortNow(a: number) {
    const rules = await list(a);
    if (!rules.length) return 0;
    const kept = (await store.get<Record<string, number>>(`rules-kept:${k(a)}`)) || {};
    const r = await accounts[a].applyRules(rules, { since: await mark(a), kept: new Set(Object.keys(kept)) });
    if (r.mark) await store.put(`rules-mark:${k(a)}`, r.mark);
    return r.n;
  }
  // One rule on everything in the Inbox now (made with "Also the … in the Inbox now"); answers where moved mail went.
  async function sortAll(a: number, rule: Rule) {
    const { n, undo } = await accounts[a].applyRules([rule], { all: true });
    return { n, undo };
  }

  return { list, has, any, mark, save, remove, keep, sort, sortAll };
}
export type Rules = ReturnType<typeof createRules>;
