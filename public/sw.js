// Service worker: makes minimail installable, keeps the page and its scripts for starts without a connection, and
// shows notifications. A push carries nothing about your mail (see src/push.ts), so the worker asks minimail what's new
// and shows that.
// Then it fetches the Inbox, so opening the notification shows the new mail at once: the conversation it names, open.
const PAGE = "minimail-page", MAIL = "minimail-mail", HOME = "/home-screen", FILES = ["/app", "/app.js", "/compose.js", "/lib.js", "/net.js"];
self.addEventListener("install", e => e.waitUntil((async () => {
  const cache = await caches.open(PAGE);
  await cache.addAll(FILES);
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
// The network first, so they're always fresh; the copy from last time only without a connection.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url), at = url.pathname;
  // Older Home Screen installations launch at /. Where the mailbox marked this as an iPhone or iPad Home Screen app
  // (app.js), and offline, they go straight to it; otherwise the home page sends them on (landing/site.js).
  if (url.origin == location.origin && at == "/" && e.request.mode == "navigate") {
    const app = () => Response.redirect(new URL("/app", url));
    e.respondWith(caches.match(HOME, { cacheName: PAGE }).then(home => (home ? app() : fetch(e.request).catch(app))));
    return;
  }
  if (e.request.method != "GET" || url.origin != location.origin || !FILES.includes(at)) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(PAGE).then(c => c.put(at, copy)); }
    return res;
  }).catch(() => caches.match(at).then(r => r || Response.error())));
});

// Pushes that come together (a mail can wake a device more than once, see src/push.ts) ask minimail side by side, then
// are shown one after another in the order they came: each finds the notification shown before it and replaces it.
// Shown side by side, they each found none to replace, and all of them stayed.
let shown = Promise.resolve();
self.addEventListener("push", e => {
  const asked = news(e.data), turn = shown.then(() => asked).then(show);
  shown = turn.catch(() => {});
  e.waitUntil(turn.then(async d => { for (const a of new Set((d?.latest || []).map(m => m.a || 0))) await inbox(a).catch(() => {}); }));
});

// What's new. minimail is also told which of its subscriptions the push was sent to and which this browser holds now,
// so it forgets one this device left behind (src/push.ts: landed).
async function news(push) {
  try {
    let got = ""; try { got = push?.json()?.s || ""; } catch {}
    const mine = await self.registration.pushManager.getSubscription().catch(() => null);
    const r = await fetch("/api/notify", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ got, mine: mine?.toJSON() }),
    });
    if (r.ok) return await r.json();
  } catch {}
}

// One notification at a time, saying what's unread now: the ones shown before go once this one is up. The tag would
// do that, but iOS and iPadOS ignore it and pile up every push (WebKit bug 258922), even two for the same mail.
async function show(d) {
  let title = "New mail", body = "", data = {};
  const m = d?.latest?.[0];
  if (m) {
    title = (m.from?.name || m.from?.address || "New mail") + (m.account ? ` · ${m.account}` : "");
    body = (m.subject || "(no subject)") + (d.count > 1 ? `\n${d.count} unread` : "");
    data = { a: m.a || 0, uid: m.uid }; // which mail opening it shows (app.js: openNotice)
  }
  if (d && self.navigator.setAppBadge) self.navigator.setAppBadge(d.count || 0).catch(() => {});
  const before = await self.registration.getNotifications().catch(() => []);
  await self.registration.showNotification(title, { body, data, tag: "minimail", renotify: true, icon: "/icon-192.png" });
  for (const n of before) n.close();
  return d;
}

// The Inbox as the page asks for it (app.js: load), kept for when the notification is opened (net.js: pushed).
async function inbox(a) {
  const r = await fetch("/api/threads?f=INBOX&n=100", { headers: { "X-Account": String(a) } });
  if (r.ok) await (await caches.open(MAIL)).put(`/inbox?a=${a}`, new Response(JSON.stringify({ ...(await r.json()), at: Date.now() })));
}

// Opened: the mail it names, in the mailbox already open (told so, app.js: openNotice) or in a new one (/app?a=…&uid=…).
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const { a = 0, uid } = e.notification.data || {};
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const mailbox = list.find(client => new URL(client.url).pathname == "/app");
    if (!mailbox) return self.clients.openWindow(uid ? `/app?a=${a}&uid=${uid}` : "/app");
    mailbox.postMessage({ type: "open", a, uid });
    return mailbox.focus();
  }));
});
