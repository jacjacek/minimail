// Jobs and push, with a fake mailbox and a fake clock-free host (wake() is called by hand).
import { afterEach, expect, test } from "bun:test";
import { createApp } from "../src/app";
import type { Mailbox } from "../src/core";
import { hex, sha256 } from "../src/auth";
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

// A browser's push keys, and how it reads what a push carries (RFC 8291), to check what minimail sends.
async function browser() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey) as ArrayBuffer), auth = crypto.getRandomValues(new Uint8Array(16));
  const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url"), te = new TextEncoder();
  const hkdf = async (salt: BufferSource, ikm: BufferSource, info: string | BufferSource, bytes: number) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: typeof info == "string" ? te.encode(info) : info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), bytes * 8));
  async function read(body: Uint8Array) {
    const salt = body.slice(0, 16), n = body[20], them = body.slice(21, 21 + n);
    const key = await crypto.subtle.importKey("raw", them, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: key }, pair.privateKey, 256);
    const ikm = await hkdf(auth, shared, new Uint8Array([...te.encode("WebPush: info\0"), ...pub, ...them]), 32);
    const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, "Content-Encoding: aes128gcm\0", 16), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(salt, ikm, "Content-Encoding: nonce\0", 12) }, cek, body.slice(21 + n)));
    return JSON.parse(new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2))));
  }
  return { keys: { p256dh: b64(pub), auth: b64(auth) }, read };
}
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const from = (ua: string, path: string, body: unknown) => new Request("http://localhost/api" + path, {
  method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify(body),
});
const idOf = async (endpoint: string) => hex(await sha256(endpoint)).slice(0, 24);
const endpoints = async (store: ReturnType<typeof memoryStore>) => [...(await store.list<any>("push:")).values()].map(s => s.endpoint).sort();

test("a push says, encrypted for that browser, which subscription it was sent to", async () => {
  const { app, set } = setup(), phone = await browser();
  const sent: Request[] = [];
  globalThis.fetch = (async (input: any, init?: any) => { sent.push(new Request(input, init)); return new Response("", { status: 201 }); }) as any;
  const subscribe = () => app.fetch(from(IPHONE, "/push/subscribe", { endpoint: "https://web.push.apple.com/now", keys: phone.keys }));
  await subscribe();
  await app.wake(); // first look: remembers where the Inbox is
  set.top(11);
  await subscribe(); // also asks for a look soon
  await app.wake();
  expect(sent.length).toBe(1);
  expect(sent[0].headers.get("content-encoding")).toBe("aes128gcm");
  expect(await phone.read(new Uint8Array(await sent[0].arrayBuffer()))).toEqual({ s: await idOf("https://web.push.apple.com/now") });
});

test("a push that reaches a device under another subscription: that one goes, so the device is woken once", async () => {
  const { app, store } = setup(), phone = await browser(), mac = await browser();
  const before = "https://web.push.apple.com/before", now = "https://web.push.apple.com/now", other = "https://fcm.googleapis.com/mac";
  await app.fetch(from(IPHONE, "/push/subscribe", { endpoint: before, keys: phone.keys })); // the Home Screen app, added again since
  await app.fetch(from(IPHONE, "/push/subscribe", { endpoint: now, keys: phone.keys }));
  await app.fetch(from(MAC, "/push/subscribe", { endpoint: other, keys: mac.keys }));
  const mine = { endpoint: now, keys: phone.keys };
  const r = await app.fetch(from(IPHONE, "/notify", { got: await idOf(now), mine })); // its own: nothing changes
  expect(r.status).toBe(200);
  expect(await endpoints(store)).toEqual([other, before, now].sort());
  await app.fetch(from(IPHONE, "/notify", { got: await idOf(before), mine }));
  expect(await endpoints(store)).toEqual([other, now].sort());
  // The device's own isn't known (its subscribe didn't get through): it's kept, so the device is still woken.
  await app.fetch(post("/push/unsubscribe", { endpoint: now }));
  await app.fetch(from(IPHONE, "/push/subscribe", { endpoint: before, keys: phone.keys }));
  await app.fetch(from(IPHONE, "/notify", { got: await idOf(before), mine }));
  expect(await endpoints(store)).toEqual([other, now].sort());
});

test("subscriptions from before keys were kept go once a push without any reaches a device that has keys", async () => {
  const { app, store } = setup(), phone = await browser();
  const old1 = "https://web.push.apple.com/old1", old2 = "https://web.push.apple.com/old2", now = "https://web.push.apple.com/now";
  const mac = "https://fcm.googleapis.com/mac-old";
  for (const endpoint of [old1, old2]) await app.fetch(from(IPHONE, "/push/subscribe", { endpoint }));
  await app.fetch(from(MAC, "/push/subscribe", { endpoint: mac }));
  // Not yet: the device's own has no keys either, so this push may well have been for it.
  await app.fetch(from(IPHONE, "/notify", { got: "", mine: { endpoint: old2 } }));
  expect((await endpoints(store)).length).toBe(3);
  await app.fetch(from(IPHONE, "/push/subscribe", { endpoint: now, keys: phone.keys }));
  await app.fetch(from(IPHONE, "/notify", { got: "", mine: { endpoint: now, keys: phone.keys } }));
  expect(await endpoints(store)).toEqual([mac, now].sort()); // a Mac's isn't this kind of device: it stays
});

test("keys that aren't a browser's are not kept", async () => {
  const { app, store } = setup();
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/a", keys: { p256dh: "abc", auth: "def" } }));
  expect([...(await store.list<any>("push:")).values()][0].keys).toBeUndefined();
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

const get = async (app: ReturnType<typeof setup>["app"], path: string) => (await app.fetch(new Request("http://localhost/api" + path))).json();

test("the Inbox as last read is answered at once, until something is done to the mail", async () => {
  const { app, mb } = setup();
  Object.assign(mb, { act: async () => ({ ok: true, undo: [], gone: false }), messages: async () => [] });
  expect(await get(app, "/inbox")).toEqual({});
  await get(app, "/threads?f=Sent");
  await get(app, "/threads?f=INBOX&q=anna");
  expect(await get(app, "/inbox")).toEqual({}); // only the Inbox itself
  const { list } = await get(app, "/threads?f=INBOX&wait=0");
  const last = await get(app, "/inbox");
  expect(last.list).toEqual(list);
  expect(last.age).toBeWithin(0, 1000);
  await app.fetch(post("/msgs", { items: [] })); // reading ahead changes nothing
  expect((await get(app, "/inbox")).list).toEqual(list);
  await app.fetch(post("/act", { items: [{ f: "INBOX", uid: 1 }], act: "archive" }));
  expect(await get(app, "/inbox")).toEqual({});
});

test("a list read while something was being done to the mail isn't kept, nor one whose previews are still coming", async () => {
  const { app, mb } = setup();
  let go = () => {};
  const list: any[] = [];
  Object.assign(mb, { act: async () => ({ ok: true }), threads: () => new Promise(ok => { go = () => ok({ list, more: false }); }) });
  const reading = get(app, "/threads?f=INBOX");
  await Bun.sleep(5);
  await app.fetch(post("/act", { items: [], act: "archive" }));
  go();
  await reading;
  expect(await get(app, "/inbox")).toEqual({});
  Object.assign(mb, { threads: async () => ({ list, more: false, pending: true }) });
  await get(app, "/threads?f=INBOX&wait=0");
  expect(await get(app, "/inbox")).toEqual({});
});

test("a push comes once the Inbox with the new mail is read, and brings it without asking the mailbox again", async () => {
  const { app, set, mb, log } = setup();
  const list = [{ id: "t11", msgs: [{ f: "INBOX", uid: 11, mid: "<n@x>" }] }], latest = [{ uid: 11, from: { address: "anna@x" }, subject: "Hi" }];
  const unread = mb.unread;
  Object.assign(mb, {
    unread: async (after: number, n?: number) => { log.push("unread"); return { ...(await unread(after, n)), latest }; },
    threads: async () => { log.push("inbox"); return { list, more: false }; },
  });
  globalThis.fetch = (async () => { log.push("push"); return new Response("", { status: 201 }); }) as any;
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/abc" }));
  await app.wake(); // first look: remembers where the Inbox is
  set.top(11);
  await app.fetch(post("/push/subscribe", { endpoint: "https://push.example.net/abc" })); // also asks for a look soon
  await app.wake();
  expect(log).toEqual(["unread", "unread", "inbox", "push"]);
  const d = await (await app.fetch(post("/notify", {}))).json();
  expect(d).toMatchObject({ count: 2, latest: [{ uid: 11, a: 0 }], inbox: [{ a: 0, unseen: 2, list, more: false }] });
  expect(log.length).toBe(4);
});
