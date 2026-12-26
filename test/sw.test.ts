// The service worker (public/sw.js), run against a pretend browser: what a push shows and what it tells minimail.
import { expect, test } from "bun:test";

const code = await Bun.file(new URL("../public/sw.js", import.meta.url)).text();
const later = (ms: number) => new Promise(r => setTimeout(r, ms));

function worker(answer: object) {
  const on: Record<string, (e: any) => void> = {}, shown: any[] = [], asked: any[] = [];
  const registration = {
    pushManager: { getSubscription: async () => ({ toJSON: () => ({ endpoint: "https://web.push.apple.com/now", keys: { p256dh: "k", auth: "a" } }) }) },
    getNotifications: async () => shown.filter(n => !n.closed),
    async showNotification(title: string, opts: object) { await later(5); shown.push({ title, ...opts, closed: false, close() { this.closed = true; } }); },
  };
  const self = { addEventListener: (type: string, fn: (e: any) => void) => (on[type] = fn), registration, navigator: {}, clients: {} };
  const caches = { open: async () => ({ put: async () => {} }) };
  // Answers come back in a different order than they were asked, as they can over a network.
  let n = 0;
  const fetch = async (url: string, init?: any) => {
    if (url == "/api/notify") asked.push(JSON.parse(init.body));
    await later([30, 10, 20][n++ % 3]);
    return Response.json(url == "/api/notify" ? answer : { list: [] });
  };
  new Function("self", "caches", "fetch", "location", code)(self, caches, fetch, { origin: "https://mail.example.com" });
  const push = (data: unknown) => {
    let done: Promise<unknown> = Promise.resolve();
    on.push({ data: data && { json: () => data }, waitUntil: (p: Promise<unknown>) => (done = p) });
    return done;
  };
  return { push, shown, asked };
}

const mail = { count: 1, latest: [{ uid: 41, from: { name: "Anna" }, subject: "Plan", a: 0 }] };

test("pushes that come together leave one notification, not one each", async () => {
  const sw = worker(mail);
  await Promise.all([sw.push({ s: "aaa" }), sw.push({ s: "bbb" }), sw.push(null)]);
  expect(sw.shown.length).toBe(3);
  expect(sw.shown.filter(n => !n.closed).map(n => [n.title, n.body, n.data])).toEqual([["Anna", "Plan", { a: 0, uid: 41 }]]);
});

test("minimail hears which subscription each push was sent to, and which this browser holds", async () => {
  const sw = worker(mail);
  await Promise.all([sw.push({ s: "aaa" }), sw.push(null)]);
  const mine = { endpoint: "https://web.push.apple.com/now", keys: { p256dh: "k", auth: "a" } };
  expect(sw.asked).toEqual([{ got: "aaa", mine }, { got: "", mine }]);
});

// A cache and pages that keep what they're given, for what the worker keeps.
function browser(serve: (path: string) => string | object) {
  const on: Record<string, (e: any) => void> = {}, log: string[] = [], told: any[] = [], cached = new Map<string, Response>();
  const cache = {
    match: async (k: string) => cached.get(k)?.clone(),
    put: async (k: string, r: Response) => { cached.set(k, r); log.push(`keep ${k}`); },
  };
  const page = { url: "https://mail.example.com/app", postMessage: (m: any) => told.push(m) };
  const self = {
    addEventListener: (type: string, fn: (e: any) => void) => (on[type] = fn), navigator: {}, skipWaiting: async () => {},
    clients: { matchAll: async () => [page], get: async (id: string) => ({ url: `https://mail.example.com/${id}` }) },
    registration: {
      pushManager: { getSubscription: async () => null }, getNotifications: async () => [],
      showNotification: async (title: string) => { log.push(`show ${title}`); },
    },
  };
  const fetch = async (r: any) => {
    const path = typeof r == "string" ? r : new URL(r.url).pathname, a = serve(path);
    log.push(`ask ${path}`);
    return typeof a == "string" ? new Response(a, { headers: { "Content-Security-Policy": "script-src 'self' 'nonce-abc'" } }) : Response.json(a);
  };
  new Function("self", "caches", "fetch", "location", code)(self, { open: async () => cache, match: cache.match }, fetch, { origin: "https://mail.example.com" });
  const send = async (type: string, e: object = {}) => {
    let done: Promise<unknown> = Promise.resolve();
    on[type]({ ...e, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  const load = async (path: string, clientId = "app") => {
    let answer: Promise<Response> | undefined;
    on.fetch({ request: { url: "https://mail.example.com" + path, method: "GET", mode: "cors" }, clientId, respondWith: (p: Promise<Response>) => (answer = p), waitUntil() {} });
    return (await answer)!;
  };
  return { send, load, log, told, cached };
}

test("the Inbox a push brings is kept before the notification shows, with when it was read", async () => {
  const list = [{ id: "t", msgs: [{ f: "INBOX", uid: 41, size: 900_000 }] }];
  const b = browser(() => ({ ...mail, inbox: [{ a: 0, age: 5000, unseen: 1, list, more: false }] }));
  await b.send("push", { data: null });
  expect(b.log).toEqual(["ask /api/notify", "keep /inbox?a=0", "show Anna"]); // the message is large: it waits to be opened
  const kept = await b.cached.get("/inbox?a=0")!.json();
  expect(kept).toMatchObject({ list, unseen: 1, more: false });
  expect(Date.now() - kept.at).toBeWithin(5000, 6000);
  expect(b.told).toEqual([{ type: "inbox" }]);
});

test("the page starts from the copy kept here; a new version is kept whole, and the page hears of it", async () => {
  let version = 1, asked = 0, late = false;
  const app = (v: number) => `<h1>${v}</h1><script type="module" src="/app.js"></script>`;
  // late: a deploy that reaches the page's own file first and the scripts only later
  const b = browser(path => { asked++; return path == "/app" ? `${app(version)}<script nonce="${asked}">added(${asked})</script>` : `${path} ${late && asked <= 6 ? version - 1 : version}`; });
  await b.send("install");
  expect(b.told).toEqual([]); // the first copy is no news
  const page = await b.load("/app");
  expect(await page.text()).toBe(app(1)); // without what was added for one visit
  expect(page.headers.get("content-security-policy")).toBe("script-src 'self'");
  b.log.length = 0;
  expect(await (await b.load("/app.js")).text()).toBe("/app.js 1");
  expect(b.log).toEqual([]); // no network
  await b.load("/app.js", "demo");
  expect(b.log).toEqual(["ask /app.js"]); // the sample's page isn't kept, so neither are its scripts
  await b.send("message", { data: { type: "loaded" } });
  expect(b.told).toEqual([]); // nothing new
  version = 2; late = true; asked = 0;
  await b.send("message", { data: { type: "loaded" } });
  expect(b.told).toEqual([{ type: "version" }]);
  expect(await (await b.load("/app")).text()).toBe(app(2));
  for (const f of ["/accounts.js", "/app.js", "/calendar.js", "/compose.js", "/lib.js", "/net.js", "/notes.js", "/panes.js", "/rules.js"]) expect(await (await b.load(f)).text()).toBe(`${f} 2`);
});
