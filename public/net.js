// Talking to the server, and what this browser keeps for minimail (localStorage).
import { b64, credJSON } from "./lib.js";

// Which account is open; the server can have several.
export let acct = (() => { try { return Number(localStorage.getItem("mm:acct")) || 0; } catch { return 0; } })();
export function setAcct(a) { acct = a; store.set("acct", a); }
// What the page does when the connection goes or comes back, and when the server wants a sign-in (app.js sets them).
export const hooks = { offline(on) {}, signIn() {} };

// ---- storage in this browser: the last list (shown at once next time), settings, unsaved drafts ----
export const store = {
  // The cached list and folders are per account; settings and backups are for the whole browser.
  key: k => "mm:" + (acct && /^(folders|threads:)/.test(k) ? `a${acct}:` : "") + k,
  get(k) { try { return JSON.parse(localStorage.getItem(store.key(k))); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(store.key(k), JSON.stringify(v)); } catch {} },
  del(k) { localStorage.removeItem(store.key(k)); },
  clear(only = "") { for (const k of Object.keys(localStorage)) if (k.startsWith("mm:" + only)) localStorage.removeItem(k); },
};

// GET without a body; POST with JSON, or FormData as it is. Errors carry the server's message.
export async function api(path, body, { acct: a = acct } = {}) {
  const init = body instanceof FormData ? { method: "POST", body }
    : body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  let r;
  try { r = await fetch(path, { ...init, headers: { "X-Account": String(a), ...init.headers } }); }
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
  await api("/api/push/subscribe", { endpoint: sub.endpoint });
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
