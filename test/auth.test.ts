import { describe, expect, test } from "bun:test";
import { encodeCBOR } from "@levischuck/tiny-cbor";
import { b64url, createAuth, LIMITS } from "../src/auth";
import { memoryStore } from "../src/store";

const ORIGIN = "https://mail.example.com";
const req = (path: string, init: RequestInit & { json?: unknown; cookie?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  if (init.cookie) headers.set("cookie", init.cookie);
  headers.set("user-agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1");
  return new Request(ORIGIN + path, { method: init.json !== undefined ? "POST" : init.method || "GET", headers, body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
};
const cookieFrom = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
const setup = (now = { t: Date.now() }) => {
  const store = memoryStore();
  return { store, now, auth: createAuth(store, { password: "correct horse", label: "me@example.com", now: () => now.t }) };
};

describe("password and sessions", () => {
  test("signs in, keeps the session, signs out for real", async () => {
    const { auth } = setup();
    expect(await auth.gate(req("/api/folders"))).toBeInstanceOf(Response);
    const r = (await auth.gate(req("/api/login", { json: { password: "correct horse" } }))) as Response;
    expect(r.status).toBe(200);
    const cookie = cookieFrom(r);
    expect(r.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    const who = await auth.gate(req("/api/folders", { cookie }));
    expect(who).toHaveProperty("session");
    await auth.gate(req("/api/logout", { json: {}, cookie }));
    expect(((await auth.gate(req("/api/folders", { cookie }))) as Response).status).toBe(401); // the old cookie is dead
  });

  test("refuses other origins and GET on sign-in routes", async () => {
    const { auth } = setup();
    expect(((await auth.gate(req("/api/login", { json: {}, headers: { origin: "https://evil.example" } }))) as Response).status).toBe(403);
    expect(((await auth.gate(req("/api/logout"))) as Response).status).toBe(405);
  });

  test("limits wrong passwords per address and lets them try again later", async () => {
    const { auth, now } = setup();
    let last: Response | undefined;
    for (let i = 0; i < LIMITS.perIp + 1; i++) last = (await auth.gate(req("/api/login", { json: { password: "nope" } }), { ip: "1.2.3.4" })) as Response;
    expect(last!.status).toBe(429);
    expect(((await auth.gate(req("/api/login", { json: { password: "correct horse" } }), { ip: "1.2.3.4" })) as Response).status).toBe(429);
    expect(((await auth.gate(req("/api/login", { json: { password: "correct horse" } }), { ip: "5.6.7.8" })) as Response).status).toBe(200);
    now.t += LIMITS.ipWindow + 1;
    expect(((await auth.gate(req("/api/login", { json: { password: "correct horse" } }), { ip: "1.2.3.4" })) as Response).status).toBe(200);
  });

  test("lists devices and signs out the others", async () => {
    const { auth } = setup();
    const a = cookieFrom((await auth.gate(req("/api/login", { json: { password: "correct horse" } }))) as Response);
    const b = cookieFrom((await auth.gate(req("/api/login", { json: { password: "correct horse" } }))) as Response);
    const who = (await auth.gate(req("/api/sessions", { cookie: a }))) as any;
    const list = await (await auth.manage(req("/api/sessions", { cookie: a }), who))!.json();
    expect(list.list.length).toBe(2);
    expect(list.list.find((s: any) => s.current).agent).toBe("Safari on iPhone");
    await auth.manage(req("/api/sessions/end", { json: { others: true }, cookie: a }), who);
    expect(await auth.gate(req("/api/folders", { cookie: a }))).toHaveProperty("session");
    expect(((await auth.gate(req("/api/folders", { cookie: b }))) as Response).status).toBe(401);
  });

  test("a server on this machine only needs no password on localhost", async () => {
    const { auth } = setup();
    const local = new Request("http://localhost:8025/api/folders");
    expect(await auth.gate(local, { trustLoopback: true })).toEqual({ local: true });
    expect(((await auth.gate(local))) as Response).toBeInstanceOf(Response);
  });
});

// A software authenticator: enough of WebAuthn to register a passkey and sign in with it.
async function authenticator() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const id = crypto.getRandomValues(new Uint8Array(16));
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("mail.example.com")));
  const un = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const cat = (...parts: Uint8Array[]) => { const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
  const clientData = (type: string, challenge: string) => new TextEncoder().encode(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
  const der = (raw: Uint8Array) => { // WebAuthn ES256 signatures are DER, WebCrypto gives r||s
    const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] == 0) i++; b = b.slice(i); return b[0] & 0x80 ? cat(new Uint8Array([0]), b) : b; };
    const r = int(raw.slice(0, 32)), s = int(raw.slice(32));
    return cat(new Uint8Array([0x30, r.length + s.length + 4, 2, r.length]), r, new Uint8Array([2, s.length]), s);
  };
  let counter = 0;
  return {
    async create(o: any) {
      const cose = encodeCBOR(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, un(jwk.x!)], [-3, un(jwk.y!)]]));
      const authData = cat(rpHash, new Uint8Array([0x45, 0, 0, 0, 0]), new Uint8Array(16), new Uint8Array([0, id.length]), id, cose);
      const cd = clientData("webauthn.create", o.challenge);
      return { id: b64url(id), rawId: b64url(id), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64url(cd), attestationObject: b64url(encodeCBOR(new Map<string, any>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]))), transports: ["internal"] } };
    },
    async get(o: any) {
      counter++;
      const authData = cat(rpHash, new Uint8Array([0x05, 0, 0, 0, counter]));
      const cd = clientData("webauthn.get", o.challenge);
      const signed = cat(authData, new Uint8Array(await crypto.subtle.digest("SHA-256", cd)));
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed));
      return { id: b64url(id), rawId: b64url(id), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64url(cd), authenticatorData: b64url(authData), signature: b64url(der(sig)) } };
    },
  };
}

describe("passkeys", () => {
  test("register while signed in, then sign in with it; replayed answers fail", async () => {
    const { auth } = setup();
    const cookie = cookieFrom((await auth.gate(req("/api/login", { json: { password: "correct horse" } }))) as Response);
    const who = (await auth.gate(req("/api/passkeys", { cookie }))) as any;
    const dev = await authenticator();

    const regOpts = await (await auth.manage(req("/api/passkey/register/options", { json: {}, cookie }), who))!.json();
    const reg = await auth.manage(req("/api/passkey/register/verify", { json: { response: await dev.create(regOpts) }, cookie }), who);
    expect((await reg!.json()).ok).toBe(true);
    expect((await (await auth.manage(req("/api/passkeys", { cookie }), who))!.json()).list[0].name).toBe("Safari on iPhone");
    expect((await ((await auth.gate(req("/api/auth"))) as Response).json()).passkeys).toBe(true);

    const loginOpts = await ((await auth.gate(req("/api/passkey/login/options", { json: {} }))) as Response).json();
    const answer = await dev.get(loginOpts);
    const ok = (await auth.gate(req("/api/passkey/login/verify", { json: { response: answer } }))) as Response;
    expect(ok.status).toBe(200);
    expect(await auth.gate(req("/api/folders", { cookie: cookieFrom(ok) }))).toHaveProperty("session");
    const again = (await auth.gate(req("/api/passkey/login/verify", { json: { response: answer } }))) as Response;
    expect(again.status).toBe(401); // the challenge was used up
  });
});
