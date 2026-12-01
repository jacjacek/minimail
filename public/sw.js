// Service worker: makes minimail installable, keeps the page and its scripts for starts without a connection, and
// shows notifications. Mail itself is never cached here (the page keeps the last list in localStorage). A push carries
// nothing (see src/push.ts), so the worker asks minimail what's new and shows that.
const PAGE = "minimail-page", FILES = ["/app", "/app.js", "/compose.js", "/lib.js", "/net.js"];
self.addEventListener("install", e => e.waitUntil((async () => {
  const cache = await caches.open(PAGE);
  await cache.addAll(FILES);
  await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
// The network first, so they're always fresh; the copy from last time only without a connection.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url), at = url.pathname;
  // Older Home Screen installations launch at /. The landing redirects those launches
  // online. Offline, send the navigation straight to the cached mailbox.
  if (url.origin == location.origin && at == "/" && e.request.mode == "navigate") {
    e.respondWith(fetch(e.request).catch(() => Response.redirect(new URL("/app", url))));
    return;
  }
  if (e.request.method != "GET" || url.origin != location.origin || !FILES.includes(at)) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(PAGE).then(c => c.put(at, copy)); }
    return res;
  }).catch(() => caches.match(at).then(r => r || Response.error())));
});

self.addEventListener("push", e => e.waitUntil((async () => {
  let title = "New mail", body = "";
  try {
    const r = await fetch("/api/notify", { credentials: "same-origin" });
    if (r.ok) {
      const d = await r.json(), m = d.latest?.[0];
      if (m) {
        title = (m.from?.name || m.from?.address || "New mail") + (m.account ? ` · ${m.account}` : "");
        body = (m.subject || "(no subject)") + (d.count > 1 ? `\n${d.count} unread` : "");
      }
      if (self.navigator.setAppBadge) self.navigator.setAppBadge(d.count || 0).catch(() => {});
    }
  } catch {}
  await self.registration.showNotification(title, { body, tag: "minimail", renotify: true, icon: "/icon-192.png" });
})()));

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    // An open mailbox shows the new mail at once: it looks again when it comes back on screen, and when told here.
    const mailbox = list.find(client => new URL(client.url).pathname == "/app");
    if (!mailbox) return self.clients.openWindow("/app");
    mailbox.postMessage({ type: "refresh" });
    return mailbox.focus().catch(() => {});
  }));
});
