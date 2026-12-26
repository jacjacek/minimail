// Talking to the server, and what this browser keeps for minimail (localStorage).
import { b64, credJSON } from "./lib.js";

// The sample mailbox on the home page is this page at /demo, with a pretend server and storage in the browser
// (demo.js). It loads before anything here or in app.js runs.
if (location.pathname == "/demo") await import("./demo.js");

// Which account is open; the server can have several.
export let acct = (() => { try { return Number(localStorage.getItem("mm:acct")) || 0; } catch { return 0; } })();
export function setAcct(a) { acct = a; store.set("acct", a); }
// What the page does when the connection goes or comes back, and when the server wants a sign-in (app.js sets them).
export const hooks = { offline(on) {}, signIn() {} };

// ---- storage in this browser: the last list (shown at once next time), settings, unsaved drafts ----
export const store = {
  // The cached list, folders and notes are per account (a); settings and backups are for the whole browser.
  key: (k, a = acct) => "mm:" + (a && /^(folders|threads:|calendar$|notes)/.test(k) ? `a${a}:` : "") + k,
  get(k, a) { try { return JSON.parse(localStorage.getItem(store.key(k, a))); } catch { return null; } },
  set(k, v, a) { try { localStorage.setItem(store.key(k, a), JSON.stringify(v)); } catch {} },
  del(k, a) { localStorage.removeItem(store.key(k, a)); },
  /** Forgets what's kept of accounts other than these: they were removed. */
  keepOnly(list) {
    const gone = Object.keys(localStorage).filter(k => { const a = k.match(/^mm:a(\d+):/)?.[1]; return a && !list.includes(Number(a)); });
    for (const k of gone) localStorage.removeItem(k);
    if (gone.length) kept.clear();
  },
  clear(only = "") { for (const k of Object.keys(localStorage)) if (k.startsWith("mm:" + only)) localStorage.removeItem(k); },
};

// ---- messages already read or fetched ahead, kept in this browser (IndexedDB) so they open at once, after a reload too ----
// A message's content never changes on the server (only its flags do), so a copy is good for as long as it's kept.
const KEEP = 600; // messages; the ones fetched longest ago go first
let db;
const idb = () => (db ??= new Promise((ok, no) => {
  const r = indexedDB.open("minimail", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("msgs", { keyPath: "k" }).createIndex("at", "at");
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}).catch(() => null)); // private browsing and the like: nothing is kept, messages come from the server
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kk = k => `a${acct}:${k}`;
export const kept = {
  /** keys → Map of key → message, for those kept */
  async get(keys) {
    const out = new Map(), d = await idb(); if (!d || !keys.length) return out;
    try {
      const os = d.transaction("msgs").objectStore("msgs");
      await Promise.all(keys.map(async k => { const v = await done(os.get(kk(k))); if (v) out.set(k, v.b); }));
    } catch {}
    return out;
  },
  /** [key, message][] */
  async put(entries) {
    const d = await idb(); if (!d || !entries.length) return;
    try {
      const os = d.transaction("msgs", "readwrite").objectStore("msgs"), at = Date.now();
      for (const [k, b] of entries) if ((b.html?.length || 0) + (b.text?.length || 0) < 4e6) os.put({ k: kk(k), at, b });
      let extra = (await done(os.count())) - KEEP; if (extra <= 0) return;
      const cur = os.index("at").openKeyCursor();
      cur.onsuccess = () => { const c = cur.result; if (c && extra-- > 0) { os.delete(c.primaryKey); c.continue(); } };
    } catch {}
  },
  async clear() {
    await globalThis.caches?.delete(MAIL).catch(() => {});
    const d = await idb(); try { d && await done(d.transaction("msgs", "readwrite").objectStore("msgs").clear()); } catch {}
  },
};
// The Inbox without waiting for the mailbox, with when it was read (at, by this device's clock): as it came with a
// notification (sw.js), and as the server last read it (src/app.ts: lastInbox). Null if there's none.
const MAIL = "minimail-mail";
export const pushed = () => globalThis.caches?.match(`/inbox?a=${acct}`, { cacheName: MAIL }).then(r => r?.json()).catch(() => null);
export async function lastRead() {
  const asked = Date.now(), d = await api("/api/inbox").catch(() => null);
  return d?.list ? { ...d, at: asked - d.age } : null;
}

// GET without a body; POST with JSON, or FormData as it is. Errors carry the server's message.
// A phone that brings the app back from the background often fails its first requests: the connection it kept died
// while the app slept. A GET (it changes nothing) asks once more a moment later before it says there's no connection.
export async function api(path, body, { acct: a = acct } = {}) {
  const init = body instanceof FormData ? { method: "POST", body }
    : body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  const ask = () => fetch(path, { ...init, headers: { "X-Account": String(a), ...init.headers } });
  let r;
  try { r = await ask().catch(e => { if (body) throw e; return new Promise(ok => setTimeout(ok, 400)).then(ask); }); }
  catch { hooks.offline(true); throw Object.assign(new Error("No connection"), { offline: true }); }
  hooks.offline(false);
  const d = await r.json().catch(() => ({}));
  if (r.status == 401 && !/^\/api\/(login|passkey\/login)/.test(path)) { hooks.signIn(); throw new Error("Sign in"); }
  if (!r.ok) throw Object.assign(new Error(d.error || (r.status == 413 ? "That's too large to upload" : r.statusText)), { status: r.status });
  return d;
}

// ---- notifications on this device: Web Push, so they come even with minimail closed ----
export const pushable = () => "serviceWorker" in navigator && "PushManager" in window;
export async function pushOn() {
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { key } = await api("/api/push/key");
  let sub = await reg.pushManager.getSubscription();
  if (sub?.options.applicationServerKey && b64.enc(sub.options.applicationServerKey) != key) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64.dec(key) });
  // The address this device had before, if it changed: minimail forgets it, so this device isn't woken twice. The keys
  // let a push say which subscription it was sent to (sw.js), so one this device left behind is forgotten too.
  const old = store.get("pushEndpoint");
  await api("/api/push/subscribe", { endpoint: sub.endpoint, keys: sub.toJSON().keys, ...(old && old != sub.endpoint && { old }) });
  store.set("pushEndpoint", sub.endpoint);
}
export async function pushOff() {
  const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (sub) { await api("/api/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
}

// ---- passkeys ----
const withIds = list => (list || []).map(x => ({ ...x, id: b64.dec(x.id) }));
export async function addPasskey() {
  const o = await api("/api/passkey/register/options", {});
  const publicKey = { ...o, challenge: b64.dec(o.challenge), user: { ...o.user, id: b64.dec(o.user.id) }, excludeCredentials: withIds(o.excludeCredentials) };
  await api("/api/passkey/register/verify", { response: credJSON(await navigator.credentials.create({ publicKey })) });
}
export async function passkeyLogin() {
  const o = await api("/api/passkey/login/options", {});
  const publicKey = { ...o, challenge: b64.dec(o.challenge), allowCredentials: withIds(o.allowCredentials) };
  await api("/api/passkey/login/verify", { response: credJSON(await navigator.credentials.get({ publicKey })) });
}
