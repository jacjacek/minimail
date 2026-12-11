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
