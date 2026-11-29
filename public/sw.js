// Service worker: makes minimail installable, keeps the page for starts without a connection, and shows notifications.
// Mail itself is never cached here (the page keeps the last list in localStorage). A push carries nothing
// (see src/push.ts), so the worker asks minimail what's new and shows that.
const PAGE = "minimail-page";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.mode != "navigate") return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(PAGE).then(c => c.put("/", copy)); }
    return res;
  }).catch(() => caches.match("/").then(r => r || Response.error())));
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
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => (list[0] ? list[0].focus() : self.clients.openWindow("/"))));
});
