// Web Push without a payload: the push only wakes the phone, and the service worker then asks minimail
// what's new. Nothing about your mail passes through Apple's, Google's or Mozilla's push servers.
// The VAPID key pair is made on first use and kept in the Store, so there's nothing to configure.
import { b64url, device } from "./auth";
import type { Store } from "./store";

const enc = new TextEncoder();
type Keys = { publicKey: string; privateJwk: JsonWebKey };
type Sub = { endpoint: string; created: number; agent: string };

const idOf = async (endpoint: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(endpoint)))].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");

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

  async function subscribe(endpoint: string, ua: string) {
    if (!/^https:\/\//.test(endpoint)) throw Object.assign(new Error("Not a push endpoint"), { status: 400 });
    await store.put(`push:${await idOf(endpoint)}`, { endpoint, created: Date.now(), agent: device(ua) } satisfies Sub);
  }
  async function unsubscribe(endpoint: string) {
    await store.delete(`push:${await idOf(endpoint)}`);
  }

  // Wakes every subscribed device. Subscriptions the push service no longer knows are removed.
  async function notify(subject: string) {
    let sent = 0;
    for (const [k, s] of await subs()) {
      try {
        const r = await fetch(s.endpoint, {
          method: "POST", body: "",
          headers: { Authorization: await vapid(s.endpoint, subject), TTL: String(12 * 3600), Urgency: "high" },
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

  return { keys, vapid, subscribe, unsubscribe, notify, count: async () => (await subs()).length, list: subs };
}
export type Push = ReturnType<typeof createPush>;
