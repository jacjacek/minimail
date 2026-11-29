// Service worker: makes minimail installable, opens it from a notification, and keeps the page for starts without a connection.
// Mail itself is never cached here (the page keeps the last list in localStorage).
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
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => (list[0] ? list[0].focus() : self.clients.openWindow("/"))));
});
