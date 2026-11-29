// Signing in: password or passkey, sessions you can see and sign out one by one, and a limit on wrong passwords.
// Runs on Bun and in the Durable Object; everything it remembers goes through the Store.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { Store } from "./store";

const enc = new TextEncoder();
export const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const sha256 = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

// Same-length digests compared byte by byte, so the time taken says nothing about the password.
async function same(a: string, b: string) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d == 0;
}

export const LIMITS = { perIp: 5, ipWindow: 15 * 60_000, total: 30, totalWindow: 60 * 60_000 };
const YEAR = 365 * 24 * 3600;
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

type Session = { created: number; seen: number; agent: string; how: "password" | "passkey" };
type Passkey = { id: string; publicKey: string; counter: number; transports?: string[]; name: string; created: number; used?: number };
type Count = { n: number; since: number };
export type Who = { session?: string; local?: boolean }; // who is asking: a session (by its hash) or the local owner

// "Safari on iPhone", "Chrome on Mac": enough to recognise your own devices in the list.
export function device(ua = "") {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return [app, os].filter(Boolean).join(" on ") || "Unknown device";
}

export function createAuth(store: Store, opts: { password?: string; label?: string; now?: () => number } = {}) {
  const now = opts.now || Date.now;
  const pending = new Map<string, number>(); // WebAuthn challenges waiting for an answer → expiry
  const challenge = (c: string) => { pending.set(c, now() + 5 * 60_000); if (pending.size > 200) pending.delete(pending.keys().next().value!); };
  const take = (c: string) => { const t = pending.get(c); pending.delete(c); return !!t && t > now(); };

  const cookieOf = (req: Request) => req.headers.get("cookie")?.match(/(?:^|;\s*)mm=([A-Za-z0-9_-]{20,})/)?.[1] || "";
  const secure = (url: URL) => (url.protocol == "https:" ? "; Secure" : "");
  const setCookie = (url: URL, token: string, age = YEAR) => `mm=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure(url)}`;

  async function startSession(req: Request, url: URL, how: Session["how"]) {
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const id = hex(await sha256(token)); // only the hash is stored, so the store can't be used to sign in
    await store.put(`session:${id}`, { created: now(), seen: now(), agent: device(req.headers.get("user-agent") || ""), how } satisfies Session);
    return setCookie(url, token);
  }
  async function sessionOf(req: Request) {
    const token = cookieOf(req);
    if (!token) return;
    const id = hex(await sha256(token)), s = await store.get<Session>(`session:${id}`);
    if (!s) return;
    if (now() - s.seen > 3600_000) await store.put(`session:${id}`, { ...s, seen: now() }); // "last active", to the hour
    return id;
  }

  // Wrong passwords: at most 5 per address in 15 minutes and 30 in total per hour. Passkeys are not limited.
  async function limited(ip: string) {
    const [a, b] = await Promise.all([store.get<Count>(`limit:ip:${ip}`), store.get<Count>("limit:all")]);
    const over = (c: Count | undefined, max: number, win: number) => (c && now() - c.since < win && c.n >= max ? c.since + win : 0);
    return Math.max(over(a, LIMITS.perIp, LIMITS.ipWindow), over(b, LIMITS.total, LIMITS.totalWindow));
  }
  async function failed(ip: string) {
    const bump = async (key: string, win: number) => {
      const c = await store.get<Count>(key);
      await store.put(key, c && now() - c.since < win ? { ...c, n: c.n + 1 } : { n: 1, since: now() });
    };
    await Promise.all([bump(`limit:ip:${ip}`, LIMITS.ipWindow), bump("limit:all", LIMITS.totalWindow)]);
  }
  const tooMany = (until: number) => {
    const min = Math.max(1, Math.ceil((until - now()) / 60_000));
    return json({ error: `Too many wrong passwords. Try again in ${min} min, or sign in with a passkey.` }, 429, { "Retry-After": String(min * 60) });
  };

  const passkeys = async () => [...(await store.list<Passkey>("passkey:")).values()];
  const rp = (url: URL) => ({ rpID: url.hostname, origin: url.origin });

  /** Checks the request. Returns a Response to send right away, or who is asking. */
  // trustLoopback: the server listens on this machine only, so a request addressed to localhost needs no password.
  // (The hostname check also stops DNS-rebinding pages, whose requests carry their own hostname.)
  async function gate(req: Request, { ip = "", trustLoopback = false } = {}): Promise<Response | Who> {
    const url = new URL(req.url), path = url.pathname, pw = opts.password;
    const origin = req.headers.get("origin");
    const upgrade = req.headers.get("upgrade")?.toLowerCase() == "websocket";
    if ((req.method != "GET" || upgrade) && origin && origin != url.origin) return json({ error: "Bad origin" }, 403);
    if (req.method == "GET" && /^\/api\/(login|logout|passkey\/)/.test(path)) return json({ error: "Use POST" }, 405);

    if (trustLoopback && LOCAL.includes(url.hostname)) {
      if (path == "/api/auth") return json({ signedIn: true, passkeys: false, local: true });
      if (path == "/api/logout" || path == "/api/login") return json({ ok: true, local: true });
      return { local: true };
    }
    if (!pw) return json({ error: "Set APP_PASSWORD to use minimail here" }, 503);
    const body = async (): Promise<any> => (req.headers.get("content-type")?.startsWith("application/json") ? await req.json().catch(() => ({})) : {});

    if (path == "/api/auth") return json({ signedIn: !!(await sessionOf(req)), passkeys: (await passkeys()).length > 0 });
    if (path == "/api/login") {
      const until = await limited(ip);
      if (until) return tooMany(until);
      const { password = "" } = await body();
      if (!(await same(String(password), pw))) {
        await failed(ip);
        await new Promise(r => setTimeout(r, 300));
        const left = await limited(ip);
        return left ? tooMany(left) : json({ error: "Wrong password" }, 401);
      }
      return json({ ok: true }, 200, { "Set-Cookie": await startSession(req, url, "password") });
    }
    if (path == "/api/passkey/login/options") {
      const options = await generateAuthenticationOptions({ rpID: rp(url).rpID, userVerification: "preferred" });
      challenge(options.challenge);
      return json(options);
    }
    if (path == "/api/passkey/login/verify") {
      const { response } = await body();
      const key = response?.id && (await store.get<Passkey>(`passkey:${response.id}`));
      if (!key) return json({ error: "This passkey isn't registered here. Sign in with the password." }, 401);
      try {
        const v = await verifyAuthenticationResponse({
          response, expectedChallenge: take, expectedOrigin: rp(url).origin, expectedRPID: rp(url).rpID, requireUserVerification: false,
          credential: { id: key.id, publicKey: unb64url(key.publicKey), counter: key.counter, transports: key.transports as any },
        });
        if (!v.verified) throw new Error("not verified");
        await store.put(`passkey:${key.id}`, { ...key, counter: v.authenticationInfo.newCounter, used: now() });
      } catch {
        return json({ error: "The passkey didn't check out. Try again or use the password." }, 401);
      }
      return json({ ok: true }, 200, { "Set-Cookie": await startSession(req, url, "passkey") });
    }

    const session = await sessionOf(req);
    if (path == "/api/logout") {
      if (session) await store.delete(`session:${session}`);
      return json({ ok: true }, 200, { "Set-Cookie": setCookie(url, "", 0) });
    }
    if (!session) return json({ error: "Sign in" }, 401);
    return { session };
  }

  /** Your devices and passkeys. Only for someone already signed in (or the local owner). */
  async function manage(req: Request, who: Who): Promise<Response | null> {
    const url = new URL(req.url), path = url.pathname;
    if (!path.startsWith("/api/sessions") && !path.startsWith("/api/passkey")) return null;
    const b: any = req.method == "POST" ? await req.json().catch(() => ({})) : {};

    if (path == "/api/sessions" && req.method == "GET") {
      const list = [...(await store.list<Session>("session:")).entries()]
        .map(([k, s]) => ({ id: k.slice(8, 24), ...s, current: k.slice(8) == who.session }))
        .sort((a, b) => b.seen - a.seen);
      return json({ list, passwordSet: !!opts.password });
    }
    if (path == "/api/sessions/end" && req.method == "POST") { // { id } signs out one device, { others: true } every other one
      for (const k of (await store.list<Session>("session:")).keys()) {
        const id = k.slice(8);
        if (id == who.session) continue;
        if (b.others || id.startsWith(String(b.id || "-"))) await store.delete(k);
      }
      return json({ ok: true });
    }
    if (path == "/api/passkeys" && req.method == "GET") {
      return json({ list: (await passkeys()).map(({ id, name, created, used }) => ({ id, name, created, used })).sort((a, b) => a.created - b.created) });
    }
    if (path == "/api/passkey/register/options" && req.method == "POST") {
      if (!opts.password) return json({ error: "Passkeys need APP_PASSWORD to be set" }, 400);
      const options = await generateRegistrationOptions({
        rpName: "minimail", rpID: rp(url).rpID, userName: opts.label || "minimail", userDisplayName: opts.label || "minimail",
        userID: Uint8Array.from(enc.encode("minimail-owner")), attestationType: "none",
        excludeCredentials: (await passkeys()).map(k => ({ id: k.id, transports: k.transports as any })),
        authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
      });
      challenge(options.challenge);
      return json(options);
    }
    if (path == "/api/passkey/register/verify" && req.method == "POST") {
      try {
        const v = await verifyRegistrationResponse({
          response: b.response, expectedChallenge: take, expectedOrigin: rp(url).origin, expectedRPID: rp(url).rpID, requireUserVerification: false,
        });
        if (!v.verified || !v.registrationInfo) throw new Error("not verified");
        const c = v.registrationInfo.credential;
        const name = String(b.name || device(req.headers.get("user-agent") || "")).slice(0, 60);
        await store.put(`passkey:${c.id}`, { id: c.id, publicKey: b64url(c.publicKey), counter: c.counter, transports: c.transports, name, created: now() } satisfies Passkey);
        return json({ ok: true, id: c.id, name });
      } catch (e: any) {
        return json({ error: `Couldn't add the passkey: ${e.message}` }, 400);
      }
    }
    if (path == "/api/passkey/remove" && req.method == "POST") {
      await store.delete(`passkey:${b.id}`);
      return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  }

  return { gate, manage };
}
export type Auth = ReturnType<typeof createAuth>;
