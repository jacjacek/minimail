// Rules: what the page may save, how several rules add up, and when the server runs them (with a fake mailbox).
import { expect, test } from "bun:test";
import { createApp } from "../src/app";
import { plan, type Mailbox, type Mark, type Rule } from "../src/core";
import { checkRule, createRules } from "../src/rules";
import { memoryStore } from "../src/store";

const FOLDERS = ["INBOX", "Archive", "Receipts"];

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
  expect(checkRule({ q: "from:news", act: "archive", to: "Receipts" }, FOLDERS)).toMatchObject({ act: "archive" });
  expect(checkRule({ q: "from:news", act: "archive", to: "Receipts" }, FOLDERS).to).toBeUndefined();
  expect(checkRule({ q: "from:boss", read: true }, FOLDERS).id).toMatch(/^[0-9a-f-]{36}$/);
});

test("several rules on one message: marks add up, the first rule that moves it decides where", () => {
  const r = (o: Partial<Rule>): Rule => ({ id: "x", q: "x", ...o });
  const p = plan([[r({ read: true }), [1, 2], undefined], [r({ act: "archive" }), [2, 3], "Archive"], [r({ act: "move", star: true }), [3], "Receipts"]]);
  expect(Object.fromEntries(p)).toEqual({
    1: { read: true, star: false }, 2: { read: true, star: false, to: "Archive" }, 3: { read: false, star: true, to: "Archive" },
  });
});

// A mailbox that records what the rules asked of it. top: the newest UID in its Inbox.
function fake() {
  const log: string[] = [];
  let top = 10, gate: Promise<void> | null = null;
  const mb = {
    name: "Me", email: "Me@x",
    folders: async () => FOLDERS.map(path => ({ path, name: path, use: path == "INBOX" ? "\\Inbox" : null, unseen: 0 })),
    threads: async () => ({ list: [{ id: "t", msgs: [{ f: "INBOX", uid: top, mid: "<m@x>" }] }], more: false }),
    applyRules: async (rules: Rule[], o: { since?: Mark; kept?: Set<string>; all?: boolean }) => {
      if (gate) await gate;
      log.push(o.all ? `all ${rules.map(r => r.q)}` : `new ${rules.length} since ${o.since?.uid ?? "-"} kept ${[...(o.kept || [])]}`);
      const n = o.since && top > o.since.uid ? 1 : 0;
      return { mark: o.all ? undefined : { validity: "1", uid: top, at: Date.now() }, n, undo: o.all ? [{ f: "Archive", uids: [7], to: "INBOX" }] : [] };
    },
    matching: async (q: string) => q.length,
    watch: (fn: (kind: string) => void) => { watchers.push(fn); return () => {}; },
    unread: async () => ({ count: 0, fresh: 0, top: 0, latest: [] }),
  };
  const watchers: ((kind: string) => void)[] = [];
  const set = { top: (n: number) => (top = n), hold: () => { let open = () => {}; gate = new Promise(r => (open = r)); return () => { gate = null; open(); }; } };
  return { mb: mb as unknown as Mailbox, log, set, watchers };
}
const post = (path: string, body: unknown) => new Request("http://localhost/api" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function setup() {
  const store = memoryStore(), wakes: number[] = [], f = fake();
  const app = createApp({ EMAIL: "me@x", PASSWORD: "x" }, { store, wakeAt: async t => { wakes.push(t); } }, { trustLoopback: true, mailboxes: [f.mb] });
  return { app, store, wakes, ...f };
}

test("saving a rule marks where the Inbox is, and new mail is sorted every few minutes from then on", async () => {
  const { app, store, wakes, log, set } = setup();
  const res = await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  expect(res.status).toBe(200);
  const { rule, list } = await res.json();
  expect(list).toEqual([rule]);
  expect(log).toEqual(["new 1 since - kept "]); // the first look only marks
  expect(await store.get("rules-mark:me@x")).toMatchObject({ uid: 10 });
  expect(wakes.length).toBe(1); // checks are planned, with no device asking for push
  set.top(11);
  await store.put("check:next", 0);
  await app.wake();
  expect(log.at(-1)).toBe("new 1 since 10 kept ");
  expect(await store.get("rules-mark:me@x")).toMatchObject({ uid: 11 });
});

test("a rule can also sort what's already in the Inbox, with undo", async () => {
  const { app, log } = setup();
  const d = await (await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" }, existing: true }))).json();
  expect(log[0]).toBe("all from:news");
  expect(d.undo).toEqual([{ f: "Archive", uids: [7], to: "INBOX" }]);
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

test("new mail seen through IDLE is sorted before the page hears of it", async () => {
  const { app, log, set, watchers } = setup();
  await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  const heard: string[] = [];
  app.live(msg => heard.push(JSON.parse(msg).type));
  set.top(12);
  watchers[0]("exists");
  await new Promise(r => setTimeout(r, 10));
  expect(log.at(-1)).toBe("new 1 since 10 kept ");
  expect(heard).toEqual(["hello", "changed"]);
});

test("the Inbox is sorted before it's listed, only when it has mail the rules haven't seen", async () => {
  const { app, log, set } = setup();
  await app.fetch(post("/rules", { rule: { q: "from:news", act: "archive" } }));
  const list = () => app.fetch(new Request("http://localhost/api/threads?f=INBOX"));
  await list();
  expect(log.length).toBe(1); // nothing new: no extra look
  set.top(13);
  await list();
  expect(log.length).toBe(2);
});

test("messages minimail puts back in the Inbox are left alone", async () => {
  const store = memoryStore(), f = fake(), rules = createRules(store, [f.mb]);
  await rules.keep(0, ["<a@x>"]); // no rules yet: nothing to remember
  expect(await store.get("rules-kept:me@x")).toBeUndefined();
  await rules.save(0, { q: "from:news", act: "archive" });
  await rules.keep(0, ["<b@x>"]);
  await rules.sort(0);
  expect(f.log.at(-1)).toBe("new 1 since - kept <b@x>");
});

test("one sort at a time: asked again meanwhile, it looks once more", async () => {
  const store = memoryStore(), f = fake(), rules = createRules(store, [f.mb]);
  await rules.save(0, { q: "from:news", act: "archive" });
  const open = f.set.hold();
  const runs = [rules.sort(0), rules.sort(0), rules.sort(0), rules.sort(0)];
  open();
  await Promise.all(runs);
  expect(f.log.length).toBe(2);
});
