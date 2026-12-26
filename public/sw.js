// Service worker: makes minimail installable, keeps the page and its scripts so it opens at once (without a connection
// too), and shows notifications. A push carries nothing about your mail (see src/push.ts), so the worker asks minimail
// what's new and shows that. The answer brings the Inbox along, which is kept before the notification shows: whenever
// you open minimail after it, the new mail is there.
const PAGE = "minimail-page", MAIL = "minimail-mail", HOME = "/home-screen", FILES = ["/app", "/accounts.js", "/app.js", "/calendar.js", "/compose.js", "/lib.js", "/net.js", "/notes.js", "/panes.js", "/rules.js"];
self.addEventListener("install", e => e.waitUntil(renew().then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// The page without the scripts Cloudflare adds to it (analytics, bot detection): they're made for one visit, and would
// make every copy look new.
const plain = html => html.replace(/<script\b(?![^>]*\bsrc="\/app\.js")[^>]*>[\s\S]*?<\/script>/gi, "");
// The page and its scripts as the server has them now.
const read = () => Promise.all(FILES.map(async at => {
  const r = await fetch(at, { cache: "no-cache" }); if (!r.ok) throw new Error(`${at}: ${r.status}`);
  const headers = new Headers(r.headers), csp = headers.get("content-security-policy"), text = await r.text();
  headers.delete("content-encoding"); headers.delete("content-length");
  if (csp) headers.set("content-security-policy", csp.replace(/ 'nonce-[^']*'/g, "")); // it was for those scripts
  return { at, headers, text: at == "/app" ? plain(text) : text };
}));
// Keeps the newest version, and tells the pages open with an older one. All the files must be of one version, or the
// page might not even start: something new is read until two readings agree, as a deploy may land in the middle of one.
async function renew() {
  const cache = await caches.open(PAGE), had = await Promise.all(FILES.map(async at => (await cache.match(at))?.text()));
  let now = await read();
  if (now.every((x, i) => x.text == had[i])) return;
  for (let tries = 0; tries < 4; tries++) {
    const before = now; now = await read();
    if (now.every((x, i) => x.text == before[i].text)) break;
  }
  await Promise.all(now.map(x => cache.put(x.at, new Response(x.text, { headers: x.headers }))));
  if (had.includes(undefined) || now.every((x, i) => x.text == plain(had[i]))) return; // the first copy, or the same version
  for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
    if (new URL(c.url).pathname == "/app") c.postMessage({ type: "version" });
}
// The page says when all of it has loaded (app.js: lookForVersion). Only then is a new version looked for, so its files
// never change halfway through a start. A page that says nothing for a while may be broken: that's looked at too, so the
// next start gets the repaired one.
let loaded = 0;
self.addEventListener("message", e => {
  if (e.data?.type != "loaded") return;
  loaded = Date.now();
  e.waitUntil(renew().catch(() => {}));
});
async function unheard(since) {
  await new Promise(ok => setTimeout(ok, 8000));
  if (loaded < since) await renew().catch(() => {});
}
// The copy kept here, at once. The sample mailbox (/demo) uses the same scripts, but its page isn't kept, so it gets
// them from the network, all from the same version.
async function file(e, at) {
  const asks = at != "/app" && await self.clients.get(e.clientId).catch(() => null);
  const kept = asks && new URL(asks.url).pathname == "/demo" ? null : await caches.match(at, { cacheName: PAGE });
  return kept || fetch(e.request);
}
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
  e.respondWith(file(e, at));
  if (at == "/app" && e.request.mode == "navigate") e.waitUntil(unheard(Date.now()));
});

// Pushes that come together (a mail can wake a device more than once, see src/push.ts) ask minimail side by side, then
// are shown one after another in the order they came: each finds the notification shown before it and replaces it.
// Shown side by side, they each found none to replace, and all of them stayed.
let shown = Promise.resolve();
self.addEventListener("push", e => {
  const asked = news(e.data), turn = shown.then(() => asked).then(show);
  shown = turn.catch(() => {});
  e.waitUntil(turn.then(ahead));
});

// What's new. minimail is also told which of its subscriptions the push was sent to and which this browser holds now,
// so it forgets one this device left behind (src/push.ts: landed). The Inbox it brings is kept right away: a phone may
// stop this worker as soon as the notification shows.
async function news(push) {
  try {
    const asked = Date.now();
    let got = ""; try { got = push?.json()?.s || ""; } catch {}
    const mine = await self.registration.pushManager.getSubscription().catch(() => null);
    const r = await fetch("/api/notify", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ got, mine: mine?.toJSON() }),
    });
    if (!r.ok) return;
    const d = await r.json();
    await Promise.all((d.inbox || []).map(({ a, age, ...inbox }) => keep(a, { ...inbox, at: asked - age }))).catch(() => {});
    return d;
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

// An account's Inbox, kept for the page to open with (net.js: pushed). A page already open shows it now.
async function keep(a, inbox) {
  await (await caches.open(MAIL)).put(`/inbox?a=${a}`, new Response(JSON.stringify(inbox)));
  for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "inbox" });
}
// With the notification up: the Inbox, if minimail had none at hand to bring, and the new messages themselves, so they
// open at once too. Large ones wait to be opened, as in the page (app.js: warm).
async function ahead(d) {
  for (const a of new Set((d?.latest || []).map(m => m.a || 0))) try {
    let list = d.inbox?.find(x => x.a == a)?.list;
    if (!list) {
      const at = Date.now(), r = await fetch("/api/threads?f=INBOX&n=100&wait=0", { headers: { "X-Account": String(a) } }); if (!r.ok) continue;
      const inbox = await r.json(); list = inbox.list;
      await keep(a, { ...inbox, at });
    }
    const uids = new Set(d.latest.filter(m => (m.a || 0) == a).map(m => m.uid));
    const items = list.flatMap(t => t.msgs || []).filter(m => m.f == "INBOX" && uids.has(m.uid) && !(m.size > 400_000)).map(({ f, uid }) => ({ f, uid }));
    if (!items.length) continue;
    const r = await fetch("/api/msgs", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Account": String(a) }, body: JSON.stringify({ items }),
    });
    if (r.ok) await keepMsgs(a, (await r.json()).list);
  } catch {}
}
// Among the messages the page keeps, as it keeps them (net.js: kept).
async function keepMsgs(a, list) {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open("minimail", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("msgs", { keyPath: "k" }).createIndex("at", "at");
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const t = db.transaction("msgs", "readwrite"), at = Date.now();
  for (const b of list) t.objectStore("msgs").put({ k: `a${a}:${b.f}:${b.uid}`, at, b });
  await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
  db.close();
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
