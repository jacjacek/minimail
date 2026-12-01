// Service worker: makes minimail installable, keeps the page and its scripts for starts without a connection, and
// shows notifications. A push carries nothing (see src/push.ts), so the worker asks minimail what's new and shows that.
// Then it fetches the Inbox, so opening the notification shows the new mail at once.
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

self.addEventListener("push", e => e.waitUntil((async () => {
  let title = "New mail", body = "", d;
  try {
    const r = await fetch("/api/notify", { credentials: "same-origin" });
    if (r.ok) {
      d = await r.json(); const m = d.latest?.[0];
      if (m) {
        title = (m.from?.name || m.from?.address || "New mail") + (m.account ? ` · ${m.account}` : "");
        body = (m.subject || "(no subject)") + (d.count > 1 ? `\n${d.count} unread` : "");
      }
      if (self.navigator.setAppBadge) self.navigator.setAppBadge(d.count || 0).catch(() => {});
    }
  } catch {}
  await self.registration.showNotification(title, { body, tag: "minimail", renotify: true, icon: "/icon-192.png" });
  for (const a of new Set((d?.latest || []).map(m => m.a || 0))) await inbox(a).catch(() => {});
})()));

// The Inbox as the page asks for it (app.js: load), kept for when the notification is opened (net.js: pushed).
async function inbox(a) {
  const r = await fetch("/api/threads?f=INBOX&n=100", { headers: { "X-Account": String(a) } });
  if (r.ok) await (await caches.open(MAIL)).put(`/inbox?a=${a}`, new Response(JSON.stringify({ ...(await r.json()), at: Date.now() })));
}

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const mailbox = list.find(client => new URL(client.url).pathname == "/app");
    return mailbox ? mailbox.focus() : self.clients.openWindow("/app");
  }));
});
