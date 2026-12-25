// Rules: what the page may save, how several rules add up, what counts as new mail, and when the server sorts it
// (with a fake mailbox).
import { expect, test } from "bun:test";
import { createApp } from "../src/app";
import type { Mailbox, Mark } from "../src/core";
import { checkRule, createRules, once, plan, type Rule } from "../src/rules";
import { memoryStore } from "../src/store";

const FOLDERS = ["INBOX", "Archive", "Receipts"];
const tick = () => new Promise(r => setTimeout(r, 5));

test("a rule needs a search outside in: and something to do", () => {
  const err = (x: unknown) => { try { checkRule(x, FOLDERS); return ""; } catch (e: any) { expect(e.status).toBe(400); return e.message; } };
  expect(err({ q: "  ", act: "archive" })).toMatch(/match/);
  expect(err({ q: "from:shop in:all", act: "archive" })).toMatch(/in:/);
  expect(err({ q: "from:shop" })).toMatch(/what happens/);
  expect(err({ q: "from:shop", act: "delete" })).toMatch(/Unknown/);
  expect(err({ q: "from:shop", act: "move", to: "Nowhere" })).toMatch(/folder/);
  expect(err({ q: "from:shop", act: "move", to: "INBOX" })).toMatch(/folder/);
});

test("a rule is tidied: spaces, and only the fields it uses", () => {
  const r = checkRule({ id: "r1", q: " from:shop   faktura ", act: "move", to: "Receipts", read: 1, star: 0, extra: "x" }, FOLDERS);
  expect(r).toEqual({ id: "r1", q: "from:shop faktura", act: "move", to: "Receipts", read: true });
  expect(checkRule({ q: "from:news", act: "archive", to: "Receipts" }, FOLDERS)).toEqual({ id: expect.any(String), q: "from:news", act: "archive" });
  expect(checkRule({ q: "from:boss", star: true }, FOLDERS)).toMatchObject({ star: true });
  expect(checkRule({ q: "from:boss", read: true }, FOLDERS).id).toMatch(/^[0-9a-f-]{36}$/);
});

test("several rules on one message: marks add up, the first rule that moves it decides where", () => {
  const r = (o: Partial<Rule>): Rule => ({ id: "x", q: "x", ...o });
  const a = r({ read: true }), b = r({ act: "archive" }), c = r({ act: "move", to: "Receipts", star: true });
  expect(Object.fromEntries(plan([[a, [1, 2]], [b, [2, 3]], [c, [3, 4]]]))).toEqual({
    1: { read: true, star: false }, 2: { read: true, star: false, rule: b }, 3: { read: false, star: true, rule: b }, 4: { read: false, star: true, rule: c },
  });
});

test("a rule kept many times over becomes one that does what they did together", () => {
  const r = (id: string, q: string, o: Partial<Rule>): Rule => ({ id, q, ...o });
  expect(once([r("1", "from:shop", { act: "archive", read: true }), r("2", "from:shop", { act: "archive", read: true }), r("3", 'FROM:"Shop"', { act: "archive", read: true })]))
    .toEqual([{ id: "1", q: "from:shop", act: "archive", read: true }]);
  // Marks add up, the first that moves decides where, from the place it had among the others.
  expect(once([r("1", "from:a", { read: true }), r("2", "faktura", { act: "archive" }), r("3", "from:a", { act: "move", to: "Receipts" }), r("4", "from:a", { act: "trash", star: true })]))
    .toEqual([{ id: "2", q: "faktura", act: "archive" }, { id: "1", q: "from:a", act: "move", to: "Receipts", read: true, star: true }]);
  // The same filters in another order find the same mail; other mail is another rule's.
  expect(once([r("1", "from:a subject:x", { star: true }), r("2", "subject:x from:a", { star: true }), r("3", "from:a subject:y", { star: true }), r("4", "from:a subject:x has:attachment", { star: true })]).map(x => x.id))
    .toEqual(["1", "3", "4"]);
});

// An Inbox that records what the rules did to it. mail(from): a message comes in, with the next UID.
function fake(folders = FOLDERS) {
  type Msg = { uid: number; mid: string; from: string; date: number };
  let inbox: Msg[] = [], junk: Msg[] = [], next = 1, busy = 0, overlap = false, failNext = false, failAct = false;
  const log: string[] = [], watchers: ((kind: string) => void)[] = [];
  const mb = {
    name: "Me", email: "Me@x",
    folders: async () => folders.map(path => ({ path, name: path, use: path == "INBOX" ? "\\Inbox" : path == "Trash" ? "\\Trash" : null, unseen: 0 })),
    arrivals: async (since?: Mark) => {
      overlap ||= busy++ > 0;
      await tick();
      busy--;
      if (failNext) { failNext = false; throw new Error("dropped"); }
      const top = Math.max(0, next - 1), at = Date.now();
      if (!since) return { mark: { validity: "1", uid: top, at }, list: [] };
      return { mark: { validity: "1", uid: top, at }, list: inbox.filter(m => m.uid > since.uid) };
    },
    find: async (_f: string, q: string, uids?: number[]) =>
      inbox.filter(m => `from:${m.from}` == q.split(" ")[0] && (!uids || uids.includes(m.uid))).map(m => m.uid),
    peek: async (_f: string, uids: number[]) => uids.map(uid => ({ uid, from: { address: inbox.find(m => m.uid == uid)!.from }, subject: `No. ${uid}` })),
    act: async (items: { uid: number }[], action: string, to?: string) => {
      const uids = items.map(i => i.uid);
      if (failAct) { failAct = false; throw new Error("dropped"); }
      log.push(`${action}${to ? ` ${to}` : ""} ${uids}`);
      if (action == "seen") return { ok: true, undo: [], gone: false };
      inbox = inbox.filter(m => !uids.includes(m.uid));
      return { ok: true, undo: [{ f: to || action, uids: uids.map(u => u + 100), to: "INBOX" }], gone: false };
    },
    watch: (fn: (kind: string) => void) => { watchers.push(fn); return () => {}; },
    unread: async () => ({ count: 0, fresh: 0, top: 0, latest: [] }),
    rescue: async () => { log.push("rescue"); inbox.push(...junk); junk = []; return {}; }, // what the spam filter took, back
  };
  const mail = (from: string, { mid = `<${next}@x>`, date = Date.now() } = {}) => inbox.push({ uid: next++, mid, from, date });
  const spam = (from: string) => junk.push({ uid: next++, mid: `<${next}@x>`, from, date: Date.now() });
  return { mb: mb as unknown as Mailbox, log, mail, spam, watchers, overlap: () => overlap, fail: () => (failNext = true), failAct: () => (failAct = true) };
}

test("new mail is sorted: marked first, then moved; the first look only marks where the Inbox ends", async () => {
  const f = fake(), rules = createRules(memoryStore(), new Map([[0, f.mb]]));
  f.mail("news"); // already there: yours to sort
  await rules.save(0, { q: "from:news", act: "archive", read: true, star: true });
  expect(await rules.sort(0)).toBe(0);
  f.mail("news"); f.mail("anna");
  expect(await rules.sort(0)).toBe(1);
  expect(f.log).toEqual(["seen 2", "star 2", "archive 2"]);
  expect(await rules.sort(0)).toBe(0);
});

test("mail minimail put back, and mail that came long before, are left alone", async () => {
  const store = memoryStore(), f = fake(), rules = createRules(store, new Map([[0, f.mb]]));
  await rules.keep(0, ["<a@x>"]); // no rules yet: nothing to remember
  expect(await store.get("rules-kept:me@x")).toBeUndefined();
  await rules.save(0, { q: "from:news", act: "archive" });
  await rules.sort(0);
  await rules.keep(0, ["<back@x>"]);
  f.mail("news", { mid: "<back@x>" }); f.mail("news", { date: Date.now() - 3600_000 }); f.mail("news");
  expect(await rules.sort(0)).toBe(1);
  expect(f.log).toEqual(["archive 3"]);
});

test("a rule never deletes for good, and one whose folder is gone leaves the move to the next", async () => {
  const store = memoryStore(), f = fake(), rules = createRules(store, new Map([[0, f.mb]])); // no Trash
  await store.put("rules:me@x", [
    { id: "1", q: "from:a", act: "move", to: "Gone" }, { id: "2", q: "from:a is:unread", act: "trash" }, { id: "3", q: "from:a newer:1y", act: "archive" },
    { id: "4", q: "from:b", act: "trash", read: true },
  ]);
  await rules.sort(0);
  f.mail("a"); f.mail("b");
  expect(await rules.sort(0)).toBe(2);
  expect(f.log).toEqual(["seen 2", "archive 1"]);
});

test("one sort at a time for each account, and one that failed doesn't stop the next", async () => {
  const f = fake(), rules = createRules(memoryStore(), new Map([[0, f.mb]]));
  await rules.save(0, { q: "from:news", act: "archive" });
  f.fail();
  const runs = await Promise.allSettled([rules.sort(0), rules.sort(0), rules.sort(0)]);
  expect(runs.map(r => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
  expect(f.overlap()).toBe(false);
});

const post = (path: string, body: unknown) => new Request("http://localhost/api" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function setup() {
  const store = memoryStore(), wakes: number[] = [], f = fake();
  const app = createApp({ EMAIL: "me@x", PASSWORD: "x" }, { store, wakeAt: async t => { wakes.push(t); } }, { trustLoopback: true, mailboxes: [f.mb] });
  return { app, store, wakes, ...f };
}

test("saving a rule marks the Inbox, and new mail is sorted every few minutes from then on", async () => {
  const { app, store, wakes, log, mail } = setup();
  mail("news");
  const res = await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  expect(res.status).toBe(200);
  const { rule, list } = await res.json();
  expect(list).toEqual([rule]);
  expect(await store.get("rules-mark:me@x")).toMatchObject({ uid: 1 });
  expect(wakes.length).toBe(1); // checks are planned, with no device asking for push
  mail("news");
  await store.put("check:next", 0);
  await app.wake();
  expect(log).toEqual(["archive 2"]);
});

test("mail the spam filter took is brought back first, then sorted like the rest", async () => {
  const { app, store, log, spam } = setup();
  await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  await app.fetch(post("/spam", { keep: true }));
  spam("news");
  await app.wake();
  expect(log).toEqual(["rescue", "archive 1"]);
  expect(await store.get("check:next")).toBeGreaterThan(Date.now());
});

test("a rule can also sort what's in the Inbox already, with undo", async () => {
  const { app, log, mail } = setup();
  mail("news"); mail("anna");
  const d = await (await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" }, existing: true }))).json();
  expect(d).toMatchObject({ n: 1, undo: [{ f: "archive", uids: [101], to: "INBOX" }] });
  expect(log).toEqual(["archive 1"]);
});

test("the form shows what a search finds in the Inbox now: how many, and the newest of them, up to twenty", async () => {
  const { app, mail } = setup();
  mail("news"); mail("news"); mail("anna"); mail("news"); mail("news");
  const look = async (q: string) => (await app.fetch(new Request(`http://localhost/api/rules/test?q=${encodeURIComponent(q)}`))).json();
  expect(await look("from:news")).toMatchObject({ n: 4, some: [{ uid: 5, subject: "No. 5" }, { uid: 4 }, { uid: 2 }, { uid: 1 }] });
  for (let i = 0; i < 21; i++) mail("news");
  const many = await look("from:news");
  expect([many.n, many.some.length, many.some[0].uid, many.some[19].uid]).toEqual([25, 20, 26, 7]);
  expect(await look("from:bob")).toEqual({ n: 0, some: [] });
});

test("a rule saved many times is one: tapped again while the first is on its way, asked again, or typed another way", async () => {
  const { app, store } = setup();
  const save = async (rule: object) => (await app.fetch(post("/rules", { rule, existing: true }))).json();
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => save({ q: "from:news", act: "archive" })));
  expect(new Set(all.map(d => d.rule.id)).size).toBe(1);
  expect(all.map(d => d.list.length)).toEqual([1, 1, 1, 1, 1]);
  expect(all[0].was).toBeUndefined();
  const d = await save({ id: "another", q: 'From:"NEWS"', read: true }); // what it does now is what was asked last
  expect(d).toMatchObject({ was: { q: "from:news", act: "archive" }, list: [{ id: all[0].rule.id, q: 'From:"NEWS"', read: true }] });
  expect((await store.get<Rule[]>("rules:me@x"))!.length).toBe(1);
  // Different ones saved at the same time are all kept.
  await Promise.all(["a", "b", "c"].map(x => save({ q: `from:${x}`, read: true })));
  expect((await store.get<Rule[]>("rules:me@x"))!.length).toBe(4);
});

test("a rule is saved even when the mail in the Inbox couldn't be sorted, and the page hears both", async () => {
  const { app, mail, failAct } = setup();
  mail("news"); failAct();
  const res = await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" }, existing: true }));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ rule: { q: "from:news" }, list: [{ q: "from:news" }], failed: "dropped" });
});

test("a rule can't be changed into one there is already", async () => {
  const { app } = setup();
  const save = async (rule: object) => (await app.fetch(post("/rules", { rule }))).json();
  const a = (await save({ q: "from:a", read: true })).rule;
  await save({ q: "from:b", read: true });
  expect((await save({ ...a, q: "from:b" })).error).toMatch(/Another rule/);
  expect((await save({ ...a, q: "from:c" })).list.map((r: Rule) => r.q)).toEqual(["from:c", "from:b"]);
});

test("copies kept from before are gone from the list at once, and from the store with the next change", async () => {
  const { app, store } = setup();
  await store.put("rules:me@x", ["1", "2", "3", "4"].map(id => ({ id, q: "from:news", act: "archive" })));
  const list = async () => (await (await app.fetch(new Request("http://localhost/api/rules"))).json()).list;
  expect(await list()).toEqual([{ id: "1", q: "from:news", act: "archive" }]);
  await app.fetch(post("/rules/remove", { id: "1" }));
  expect(await store.get("rules:me@x")).toEqual([]);
});

test("removing the last rule forgets the mark; undo puts a rule back where it was", async () => {
  const { app, store } = setup();
  const save = async (q: string) => (await (await app.fetch(post("/rules", { rule: { q, read: true } }))).json()).rule;
  const a = await save("from:a"), b = await save("from:b");
  const gone = await (await app.fetch(post("/rules/remove", { id: a.id }))).json();
  expect(gone).toMatchObject({ at: 0, list: [b] });
  await app.fetch(post("/rules", { rule: gone.rule, at: gone.at }));
  expect((await (await app.fetch(new Request("http://localhost/api/rules"))).json()).list.map((r: Rule) => r.q)).toEqual(["from:a", "from:b"]);
  await app.fetch(post("/rules/remove", { id: a.id }));
  await app.fetch(post("/rules/remove", { id: b.id }));
  expect(await store.get("rules-mark:me@x")).toBeUndefined();
});

test("a page hears of new mail once it's sorted, and what came while none was open is sorted as one opens", async () => {
  const { app, log, mail, watchers } = setup();
  await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  mail("news");
  app.live(msg => log.push(JSON.parse(msg).type));
  await tick(); await tick();
  mail("news");
  watchers[0]("exists");
  await tick(); await tick();
  expect(log).toEqual(["hello", "archive 1", "changed", "archive 2", "changed"]);
});
