// Jobs and push, with a fake mailbox and a fake clock-free host (wake() is called by hand).
import { afterEach, expect, test } from "bun:test";
import { createApp } from "../src/app";
import type { Mailbox } from "../src/core";
import { createPush } from "../src/push";
import { memoryStore } from "../src/store";

function fake() {
  const log: string[] = [];
  let failSend = false, unseenTop = 10;
  const mb = {
    me: "me@x", name: "Me", email: "me@x",
    folders: async () => [{ path: "INBOX", name: "INBOX", use: "\\Inbox", unseen: 1 }],
    threads: async () => ({ list: [{ id: "t1", msgs: [{ f: "Drafts", uid: 7, mid: "<d1@x>" }, { f: "Snoozed", uid: 3, mid: "<s1@x>" }] }], more: false }),
    draftByMid: async (mid: string) => (mid == "<d1@x>" ? { mid, to: "a@x", subject: "Hi", draft: 7 } : undefined),
    send: async (d: any) => { if (failSend) throw new Error("SMTP down"); log.push(`send ${d.mid}`); return { ok: true }; },
    snooze: async (items: any[]) => ({ folder: "Snoozed", moved: items.map(i => ({ uid: 3, mid: "<s1@x>" })) }),
    unsnooze: async (f: string, list: any[]) => { log.push(`unsnooze ${f} ${list.map(m => m.uid)}`); },
    unread: async (after: number) => ({ count: 2, fresh: unseenTop > after ? 1 : 0, top: unseenTop, latest: [] }),
    rescue: async (r: any, ours: string[]) => { log.push(`rescue ${r.top}${ours.length ? ` ours ${ours}` : ""}`); return { top: 5 }; },
    watch: () => () => {},
  } as unknown as Mailbox;
  return { mb, log, set: { failSend: (v: boolean) => (failSend = v), top: (v: number) => (unseenTop = v) } };
}
const post = (path: string, body: unknown) => new Request("http://localhost/api" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function setup() {
  const store = memoryStore(), wakes: number[] = [], f = fake();
  const app = createApp({ EMAIL: "me@x", PASSWORD: "x" }, { store, wakeAt: async t => { wakes.push(t); } }, { trustLoopback: true, mailboxes: [f.mb] });
  return { app, store, wakes, ...f };
}

test("send later: scheduled drafts show in the list and go out when due", async () => {
  const { app, store, log, wakes } = setup();
  const at = Date.now() + 60_000;
  expect((await app.fetch(post("/schedule", { mid: "<d1@x>", at }))).status).toBe(200);
  expect(wakes.at(-1)).toBe(at);
  const { list } = await (await app.fetch(new Request("http://localhost/api/threads?f=Drafts"))).json();
  expect(list[0].scheduled).toBe(at);
  await app.wake();
  expect(log).toEqual([]); // not yet
  for (const [k, j] of await store.list<any>("job:")) await store.put(k, { ...j, at: Date.now() - 1 });
  await app.wake();
  expect(log).toEqual(["send <d1@x>"]);
  expect((await store.list("job:")).size).toBe(0);
});

test("a failed send is retried later, then given up after 5 tries", async () => {
  const { app, store, set } = setup();
  set.failSend(true);
  await app.fetch(post("/schedule", { mid: "<d1@x>", at: Date.now() + 60_000 }));
  for (let i = 1; i <= 5; i++) {
    for (const [k, j] of await store.list<any>("job:")) await store.put(k, { ...j, at: Date.now() - 1 });
    await app.wake();
    const jobs = [...(await store.list<any>("job:")).values()];
    if (i < 5) expect(jobs[0]).toMatchObject({ tries: i, error: "SMTP down" });
    else expect(jobs.length).toBe(0);
  }
});

test("snooze brings messages back when due, and the list shows until when", async () => {
  const { app, store, log } = setup();
  const until = Date.now() + 3600_000;
  expect((await app.fetch(post("/snooze", { items: [{ f: "INBOX", uid: 9 }], until }))).status).toBe(200);
  const { list } = await (await app.fetch(new Request("http://localhost/api/threads?f=Snoozed"))).json();
  expect(list[0].until).toBe(until);
  for (const [k, j] of await store.list<any>("job:")) await store.put(k, { ...j, at: Date.now() - 1 });
  await app.wake();
  expect(log).toEqual(["unsnooze Snoozed 3"]);
});

test("times in the past are refused", async () => {
  const { app } = setup();
  expect((await app.fetch(post("/schedule", { mid: "<d1@x>", at: Date.now() }))).status).toBe(400);
  expect((await app.fetch(post("/snooze", { items: [], until: 0 }))).status).toBe(400);
});

test("new mail wakes subscribed devices once, with an empty push signed by our key", async () => {
  const { app, set } = setup();
  const sent: Request[] = [];
  globalThis.fetch = (async (input: any, init?: any) => { sent.push(new Request(input, init)); return new Response("", { status: 201 }); }) as any;
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/abc" }));
  await app.wake(); // first look: remembers where the Inbox is
  expect(sent.length).toBe(0);
  set.top(11);
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/abc" })); // also asks for a look soon
  await app.wake();
  expect(sent.length).toBe(1);
  expect(sent[0].headers.get("authorization")).toStartWith("vapid t=");
  expect(await sent[0].text()).toBe("");
});

test("gone subscriptions are removed", async () => {
  const store = memoryStore(), push = createPush(store);
  await push.subscribe("https://push.example.net/old", "");
  globalThis.fetch = (async () => new Response("", { status: 410 })) as any;
  await push.notify("https://mail.example.com");
  expect(await push.count()).toBe(0);
});

test("a device that comes back with a new endpoint is woken once, at the new one", async () => {
  const { app } = setup();
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/first" }));
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/other-device" }));
  const r = await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/second", old: "https://push.example.net/first" }));
  expect((await r.json()).devices).toBe(2);
});

test("the VAPID token verifies with the public key", async () => {
  const push = createPush(memoryStore());
  const header = await push.vapid("https://push.example.net/abc", "https://mail.example.com");
  const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
  const [h, p, s] = token.split(".");
  const un = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  expect(JSON.parse(new TextDecoder().decode(un(p)))).toMatchObject({ aud: "https://push.example.net", sub: "https://mail.example.com" });
  const pub = await crypto.subtle.importKey("raw", un(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, un(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
});

test("keeping mail out of Spam: a look every time, starting afresh each time it's turned on", async () => {
  const { app, store, log } = setup();
  await app.wake();
  expect(log).toEqual([]); // off, and no devices: nothing to look at
  expect(await (await app.fetch(post("/spam", { keep: true }))).json()).toEqual({ ok: true, keep: true });
  await app.wake();
  await store.put("check:next", 0);
  await app.wake();
  expect(log).toEqual(["rescue undefined", "rescue 5"]);
  await store.put("rescue:0:ours", ["<a@x>"]); // sent to Spam from minimail: it stays there
  await store.put("check:next", 0);
  await app.wake();
  expect(log.at(-1)).toBe("rescue 5 ours <a@x>");
  await app.fetch(post("/spam", { keep: false }));
  expect(await store.list("rescue:")).toEqual(new Map());
  await app.wake();
  expect(log.length).toBe(3);
});
