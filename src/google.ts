// Signing in with Google: a Gmail account opened with a button instead of an app password (OAuth 2.0). Google asks you
// on its own page and sends you back to /app with a code (public/accounts.js), which is exchanged here for a refresh
// token. That's what's kept for the account, in place of a password; the access tokens the mail servers take last an
// hour and are made from it as they're needed.
// Google only does this for apps it knows. So you make a client of your own there, once, and type its ID and secret in
// the app: they're kept here, under google:client.
import { b64url, sha256 } from "./auth";
import { fail } from "./http";
import type { Store } from "./store";

const MAIL = "https://mail.google.com/"; // the one permission that covers IMAP and SMTP
const HOUR = 3600_000;
type Client = { id: string; secret: string };
type Asked = { verifier: string; back: string; at: number }; // a sign-in under way, under google:asked:<state>
type Token = { token: Promise<string>; until: number };
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

export function createGoogle(store: Store) {
  const client = () => store.get<Client>("google:client");

  // The token server's answer. Its errors come as { error }, which decides what you're told.
  async function ask(to: "token" | "revoke", body: Record<string, string>): Promise<any> {
    const res = await fetch(`https://oauth2.googleapis.com/${to}`, { method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(15_000) })
      .catch(e => { console.error("google:", e.message); throw fail(502, "Can't reach Google"); });
    const d: any = await res.json().catch(() => ({}));
    if (res.ok) return d;
    throw Object.assign(fail(502, d.error == "invalid_client" ? "Google doesn't know this client ID and secret. Check them under Accounts, Google setup."
      : `Google says: ${d.error_description || d.error || res.status}`), { google: d.error });
  }

  /** Keeps the client, as Google's console shows it. */
  async function setUp(b: any) {
    const id = String(b?.id || "").trim(), secret = String(b?.secret || "").trim();
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw fail(400, "The client ID ends with .apps.googleusercontent.com");
    if (!secret || /\s/.test(secret)) throw fail(400, "Type the client secret");
    await store.put("google:client", { id, secret } satisfies Client);
  }

  /** Google's page to go to. back: where it sends you afterwards, as set for the client. email: the account you mean, if it's known. */
  async function start(back: string, email = "") {
    const c = await client(); if (!c) throw fail(400, "Set up signing in with Google first");
    for (const [k, x] of await store.list<Asked>("google:asked:")) if (x.at < Date.now() - HOUR) await store.delete(k);
    const state = random(), verifier = random();
    await store.put(`google:asked:${state}`, { verifier, back, at: Date.now() } satisfies Asked);
    return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
      client_id: c.id, redirect_uri: back, response_type: "code", scope: `openid email profile ${MAIL}`, state,
      code_challenge: b64url(await sha256(verifier)), code_challenge_method: "S256",
      access_type: "offline", prompt: email ? "consent" : "select_account consent", // consent: or a second sign-in brings no refresh token
      ...(email && { login_hint: email }),
    });
  }

  /** You're back, with a code: whose account it is, and the token that opens it. */
  async function finish(b: any) {
    const k = `google:asked:${String(b?.state || "")}`, asked = await store.get<Asked>(k), c = await client();
    await store.delete(k); // it's good for one try
    if (!asked || !c || asked.at < Date.now() - HOUR) throw fail(400, "This sign-in is over. Start it again.");
    const d = await ask("token", {
      grant_type: "authorization_code", code: String(b.code || ""), code_verifier: asked.verifier, redirect_uri: asked.back, client_id: c.id, client_secret: c.secret,
    });
    if (!String(d.scope || "").split(" ").includes(MAIL)) { // a box you can leave empty on Google's page
      await revoke(d.refresh_token || d.access_token);
      throw fail(400, "Google didn't give access to the mail. Allow it on Google's page: it may be a box to tick.");
    }
    let who: { email?: string; name?: string } = {};
    // Straight from Google over TLS, so there's no signature to check.
    try { who = JSON.parse(Buffer.from(String(d.id_token).split(".")[1], "base64url").toString()); } catch {}
    if (!d.refresh_token || !who.email) throw fail(502, "Google's answer was incomplete. Try again.");
    keep(d.refresh_token, d);
    return { email: who.email, name: who.name || "", refresh: d.refresh_token as string };
  }

  // ---- access tokens, by the refresh token they come from ----
  const tokens = new Map<string, Token>();
  const lasts = (d: any) => Date.now() + (Number(d.expires_in) || 3600) * 1000 - 5 * 60_000;
  const keep = (refresh: string, d: any) => void tokens.set(refresh, { token: Promise.resolve(d.access_token), until: lasts(d) });
  /** One that works now. fresh: the last one was refused, so a new one. */
  function token(refresh: string, email: string, fresh = false): Promise<string> {
    const had = tokens.get(refresh);
    if (had && !fresh && had.until > Date.now()) return had.token;
    const t: Token = { until: Date.now() + 60_000, token: renew(refresh, email) }; // asked for once, however many want it
    tokens.set(refresh, t);
    t.token.catch(e => {
      if (e.google == "invalid_grant") t.until = Infinity; // it won't come back to life: signing in again brings another
      else if (tokens.get(refresh) == t) tokens.delete(refresh);
    });
    return t.token;

    async function renew(refresh: string, email: string) {
      const c = await client();
      try {
        const d = await ask("token", { grant_type: "refresh_token", refresh_token: refresh, client_id: c?.id || "", client_secret: c?.secret || "" });
        t.until = lasts(d);
        return d.access_token as string;
      } catch (e: any) {
        // Taken back in the Google Account, ended by a new password there, or made for another client.
        if (/^(invalid_grant|unauthorized_client)$/.test(e.google)) e.message = `Google wants you to sign in again: open Accounts, and Sign in again next to ${email}`;
        throw e;
      }
    }
  }
  /** Gives the access back. Google may be out of reach or have ended it already: then it stays as it is. */
  async function revoke(refresh: string) {
    tokens.delete(refresh);
    await ask("revoke", { token: refresh }).catch(e => console.error("google:", e.message));
  }

  return { ready: async () => !!(await client()), setUp, start, finish, token, revoke };
}
