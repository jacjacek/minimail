// Service worker: makes minimail installable, keeps the page and its scripts for starts without a connection, and
// shows notifications. A push carries nothing (see src/push.ts), so the worker asks minimail what's new and shows that.
// Then it gets the Inbox ready for when the notification is opened: the list (kept under MAIL, and sent to an open
// page) and the new messages themselves (in the page's own store of messages, IndexedDB), so they're there at once.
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
  // Older Home Screen installations launch at /. In an iPhone or iPad Home Screen app (its storage is its own, not
  // Safari's) the mailbox leaves a mark (app.js), and those launches go straight to it: the home page is never
  // loaded, so it can't show for a moment. Elsewhere the home page sends such launches on (landing/site.js);
  // offline, they go straight to the cached mailbox.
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
  for (const a of new Set((d?.latest || []).map(m => m.a || 0))) await ready(a).catch(() => {});
})()));

// The Inbox of account a as the page asks for it (app.js: load), and its new messages, small ones only (app.js: warm).
const AHEAD = 10, SMALL = 400_000;
async function ready(a) {
  const get = (path, body) => fetch(path, { credentials: "same-origin", ...(body && { method: "POST", body: JSON.stringify(body) }),
    headers: { "X-Account": String(a), ...(body && { "Content-Type": "application/json" }) } }).then(r => (r.ok ? r.json() : Promise.reject()));
  const d = { ...(await get("/api/threads?f=INBOX&n=100")), at: Date.now() };
  await (await caches.open(MAIL)).put(`/inbox?a=${a}`, new Response(JSON.stringify(d), { headers: { "Content-Type": "application/json" } }));
  for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "inbox", a, ...d });
  const db = await idb(), k = m => `a${a}:${m.f}:${m.uid}`;
  const unread = d.list.filter(t => t.unread).slice(0, AHEAD).flatMap(t => t.msgs.filter(m => !m.seen && !m.draft && !(m.size > SMALL)));
  const todo = (await Promise.all(unread.map(async m => !(await req(db.transaction("msgs").objectStore("msgs").get(k(m)))) && m))).filter(Boolean);
  if (!todo.length) return;
  const { list } = await get("/api/msgs", { items: todo.slice(0, AHEAD).map(({ f, uid }) => ({ f, uid })) });
  const os = db.transaction("msgs", "readwrite").objectStore("msgs"), at = Date.now();
  for (const b of list) if ((b.html?.length || 0) + (b.text?.length || 0) < 4e6) os.put({ k: k(b), at, b });
  await new Promise(ok => { os.transaction.oncomplete = os.transaction.onerror = ok; });
}
// The page's store of messages (net.js: kept), opened the same way.
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function idb() {
  const r = indexedDB.open("minimail", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("msgs", { keyPath: "k" }).createIndex("at", "at");
  return req(r);
}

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
