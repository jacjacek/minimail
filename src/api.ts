// HTTP: the login gate and the JSON API. Uses only web-standard APIs, so it runs on Bun and on Workers.
import { VIEWABLE, type Draft, type Mailbox, type Upload } from "./core";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(data, { status, headers });
const cookie = (req: Request) => req.headers.get("cookie")?.match(/(?:^|;\s*)mm=([0-9a-f]+)/)?.[1] || "";

// A server bound to this machine only (the local Bun server) needs no password. Anywhere else APP_PASSWORD is required:
// you sign in once and get a cookie for a year. The hostname check also stops DNS-rebinding pages from reaching a local server.
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
export const isLoopback = (req: Request) => LOOPBACK.includes(new URL(req.url).hostname);
export async function gate(req: Request, env: { APP_PASSWORD?: string }, { trustLoopback = false } = {}) {
  const url = new URL(req.url), pw = env.APP_PASSWORD;
  if (req.method != "GET" && req.headers.get("origin") && req.headers.get("origin") != url.origin) return json({ error: "Bad origin" }, 403);
  if (trustLoopback && isLoopback(req)) return null;
  if (!pw) return json({ error: "Set APP_PASSWORD to use minimail here" }, 503);
  const token = await hmac(pw, "minimail-session-v1");
  const secure = url.protocol == "https:" ? "; Secure" : "";
  if (url.pathname == "/api/login" && req.method == "POST") {
    const { password = "" } = await req.json().catch(() => ({}));
    if ((await hmac(pw, "minimail-session-v1")) != (await hmac(String(password), "minimail-session-v1"))) {
      await new Promise(r => setTimeout(r, 800)); // slow down guessing
      return json({ error: "Wrong password" }, 401);
    }
    return json({ ok: true }, 200, { "Set-Cookie": `mm=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}` });
  }
  if (url.pathname == "/api/logout" && req.method == "POST") return json({ ok: true }, 200, { "Set-Cookie": `mm=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}` });
  return cookie(req) == token ? null : json({ error: "Sign in" }, 401);
}

// `local`: the request passed without a password (loopback), so there is nothing to sign out of.
export async function route(req: Request, mb: Mailbox, { local = false } = {}): Promise<Response> {
  const url = new URL(req.url), p = url.searchParams, path = url.pathname;
  const item = () => ({ f: p.get("f")!, uid: Number(p.get("uid")) });
  try {
    if (req.method == "GET") {
      if (path == "/api/folders") return json({ identities: mb.identities, limit: mb.limit, local, list: await mb.folders() });
      if (path == "/api/threads") return json(await mb.threads(p.get("f") || "INBOX", p.get("q") || "", Number(p.get("n")) || 100));
      if (path == "/api/msg") return json(await mb.message(item().f, item().uid));
      if (path == "/api/contacts") return json(await mb.contacts(), 200, { "Cache-Control": "private, max-age=600" });
      if (path == "/api/raw") // the message source as text; never rendered, never sniffed
        return new Response(new Uint8Array(await mb.raw(item().f, item().uid)), {
          headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, no-store" },
        });
      if (path == "/api/att") {
        const a = await mb.attachment({ ...item(), i: Number(p.get("i")) });
        const view = p.has("view") && VIEWABLE.includes(a.type);
        return new Response(new Uint8Array(a.content), {
          headers: {
            "Content-Type": view ? a.type : "application/octet-stream",
            "Content-Disposition": `${view ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
            "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600",
          },
        });
      }
    }
    if (req.method == "POST") {
      if (path == "/api/draft") { // multipart: "json" holds the draft, "file" fields are new attachments
        const form = await req.formData();
        const uploads: Upload[] = [];
        for (const v of form.getAll("file")) if (typeof v != "string") uploads.push({ name: v.name, type: v.type, data: new Uint8Array(await v.arrayBuffer()) });
        return json(await mb.saveDraft(JSON.parse(String(form.get("json") || "{}")) as Draft, uploads));
      }
      if (req.headers.get("content-type")?.split(";")[0] != "application/json") return json({ error: "Expected JSON" }, 415);
      const b = await req.json();
      if (path == "/api/act") return json(await mb.act(b.items || [], b.act, b.to));
      if (path == "/api/readall") return json(await mb.readAll(String(b.f)));
      if (path == "/api/send") return json(await mb.send(b));
      if (path == "/api/discard") return json(await mb.discard(Number(b.uid)));
      if (path == "/api/unsubscribe") return json(await mb.unsubscribe(String(b.f), Number(b.uid)));
      if (path == "/api/rsvp") return json(await mb.rsvp({ f: String(b.f), uid: Number(b.uid), i: Number(b.i) }, !!b.accept));
      if (path == "/api/logout") return json({ ok: true, local });
    }
    return json({ error: "Not found" }, 404);
  } catch (e: any) {
    console.error(path, e.message);
    return json({ error: e.responseText || e.message, ...(e.trace && { trace: e.trace }) }, e.status || 500);
  }
}
