// Web Push that says nothing about your mail: the push only wakes the phone, and the service worker then asks minimail
// what's new. All a push carries is which of minimail's subscriptions it was sent to, encrypted for that browser
// (RFC 8291), so a device that a push reaches under another subscription can say so, and the one it left goes.
// The VAPID key pair is made on first use and kept in the Store, so there's nothing to configure.
import { b64url, device, hex, sha256, unb64url } from "./auth";
import { fail } from "./http";
import type { Store } from "./store";

const enc = new TextEncoder();
type Keys = { publicKey: string; privateJwk: JsonWebKey };
/** What a browser's PushSubscription gives for encrypting to it (its toJSON().keys). */
export type PushKeys = { p256dh: string; auth: string };
type Sub = { endpoint: string; created: number; agent: string; keys?: PushKeys };

const idOf = async (endpoint: string) => hex(await sha256(endpoint)).slice(0, 24);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};
// Keys as a browser gives them: a P-256 public key and a 16-byte secret. Anything else isn't kept.
function keysOf(k: any): PushKeys | undefined {
  try {
    const key = unb64url(String(k?.p256dh || "")), auth = unb64url(String(k?.auth || ""));
    if (key.length == 65 && key[0] == 4 && auth.length == 16) return { p256dh: String(k.p256dh), auth: String(k.auth) };
  } catch {}
}

async function hkdf(salt: BufferSource, ikm: BufferSource, info: BufferSource, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}
/** The text encrypted for one browser (RFC 8291), as a single aes128gcm record (RFC 8188). */
export async function encrypt(keys: PushKeys, text: string) {
  const them = unb64url(keys.p256dh), auth = unb64url(keys.auth);
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const us = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey) as ArrayBuffer);
  const by = { name: "ECDH", public: await crypto.subtle.importKey("raw", them, { name: "ECDH", namedCurve: "P-256" }, false, []) };
  const shared = await crypto.subtle.deriveBits(by, pair.privateKey, 256);
  const ikm = await hkdf(auth, shared, join(enc.encode("WebPush: info\0"), them, us), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(text), Uint8Array.of(2))));
  const head = new Uint8Array(21); // salt, record size, and the length of the key that follows
  head.set(salt);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = us.length;
  return join(head, us, sealed);
}

export function createPush(store: Store) {
  async function keys(): Promise<Keys> {
    const have = await store.get<Keys>("vapid");
    if (have) return have;
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const made = {
      publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey) as ArrayBuffer)),
      privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey) as JsonWebKey,
    };
    await store.put("vapid", made);
    return made;
  }

  // The Authorization header the push service checks (RFC 8292): a JWT signed with our key, plus the public key.
  async function vapid(endpoint: string, subject: string) {
    const k = await keys();
    const part = (o: object) => b64url(enc.encode(JSON.stringify(o)));
    const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
    const key = await crypto.subtle.importKey("jwk", { ...k.privateJwk, key_ops: ["sign"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head)));
    return `vapid t=${head}.${b64url(sig)}, k=${k.publicKey}`;
  }

  const subs = async () => [...(await store.list<Sub>("push:")).entries()];

  // `old`: the endpoint the same device had before, if the browser gave it a new one. It goes, or both would be woken.
  async function subscribe(endpoint: string, ua: string, old = "", k?: unknown) {
    if (!/^https:\/\//.test(endpoint)) throw fail(400, "Not a push endpoint");
    if (old && old != endpoint) await store.delete(`push:${await idOf(old)}`);
    const keys = keysOf(k);
    await store.put(`push:${await idOf(endpoint)}`, { endpoint, created: Date.now(), agent: device(ua), ...(keys && { keys }) } satisfies Sub);
  }
  async function unsubscribe(endpoint: string) {
    await store.delete(`push:${await idOf(endpoint)}`);
  }

  // A push reached a service worker. `got`: the subscription it was sent to (from the push), none for a push without
  // one; `mine`: the subscription that service worker holds now. A browser can keep delivering to a subscription it
  // replaced (iOS does, after the Home Screen app is added again), so a device could be woken once for each it ever had.
  // Such a push lands under another subscription: the one it was sent to goes, and the device keeps its current one.
  async function landed(got: string, mine: { endpoint?: unknown; keys?: unknown } | undefined, ua: string) {
    const endpoint = String(mine?.endpoint || "");
    if (!/^https:\/\//.test(endpoint)) return;
    const id = await idOf(endpoint), have = await store.get<Sub>(`push:${id}`);
    if (got) {
      if (got == id || !/^[0-9a-f]{24}$/.test(got)) return;
      await store.delete(`push:${got}`);
      if (!have?.keys) await subscribe(endpoint, ua, "", mine?.keys); // so the device is still woken, at its own
      return;
    }
    // Pushes from before minimail kept a browser's keys carry nothing. One that reaches a device whose own subscription
    // has keys came through another: the ones without keys from this kind of device go. One from a different device of
    // the same kind, if any, comes back when minimail next opens there (app.js: renewPush).
    if (!have?.keys) return;
    for (const [k, s] of await subs()) if (!s.keys && s.agent == have.agent) await store.delete(k);
  }

  // Wakes every subscribed device. Subscriptions the push service no longer knows are removed.
  async function notify(subject: string) {
    let sent = 0;
    for (const [k, s] of await subs()) {
      try {
        const body = s.keys ? await encrypt(s.keys, JSON.stringify({ s: k.slice(5) })) : "";
        const r = await fetch(s.endpoint, {
          method: "POST", body,
          headers: {
            Authorization: await vapid(s.endpoint, subject), TTL: String(12 * 3600), Urgency: "high",
            ...(s.keys && { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream" }),
          },
        });
        if (r.status == 404 || r.status == 410) await store.delete(k);
        else if (r.ok) sent++;
        else console.error("push:", r.status, (await r.text()).slice(0, 200));
      } catch (e: any) {
        console.error("push:", e.message);
      }
    }
    return sent;
  }

  return { keys, vapid, subscribe, unsubscribe, landed, notify, count: async () => (await subs()).length };
}
export type Push = ReturnType<typeof createPush>;
