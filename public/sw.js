// minimail's service worker: only for notifications. The push it receives is empty (see src/push.ts), so it asks
// minimail what's new and shows that. Nothing is cached; the page always loads fresh.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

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
    }
  } catch {}
  await self.registration.showNotification(title, { body, tag: "minimail", renotify: true });
})()));

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    return open.length ? open[0].focus() : self.clients.openWindow("/");
  })());
});
