// HTTP: the login gate and the JSON API. Uses only web-standard APIs, so it runs on Bun and on Workers.
import type { Draft, Mailbox, Upload } from "./core";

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
export async function gate(req: Request, env: { APP_PASSWORD?: string }, { trustLoopback = false } = {}) {
  const url = new URL(req.url), pw = env.APP_PASSWORD;
  if (req.method != "GET" && req.headers.get("origin") && req.headers.get("origin") != url.origin) return json({ error: "Bad origin" }, 403);
  if (trustLoopback && LOOPBACK.includes(url.hostname)) return null;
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
  if (url.pathname == "/api/logout") return json({ ok: true }, 200, { "Set-Cookie": `mm=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}` });
  return cookie(req) == token ? null : json({ error: "Sign in" }, 401);
}

// Images and PDFs may open in the browser; anything else is always a download.
const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"];

export async function route(req: Request, mb: Mailbox): Promise<Response> {
  const url = new URL(req.url), p = url.searchParams, path = url.pathname;
  try {
    if (req.method == "GET") {
      if (path == "/api/folders") return json({ me: mb.me, list: await mb.folders() });
      if (path == "/api/threads") return json(await mb.threads(p.get("f") || "INBOX", p.get("q") || ""));
      if (path == "/api/msg") return json(await mb.message(p.get("f")!, Number(p.get("uid"))));
      if (path == "/api/att") {
        const a = await mb.attachment({ f: p.get("f")!, uid: Number(p.get("uid")), i: Number(p.get("i")) });
        const view = p.has("view") && VIEWABLE.includes(a.type);
        return new Response(a.content, {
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
      if (path == "/api/act") return json(await mb.act(b.items || [], b.act));
      if (path == "/api/send") return json(await mb.send(b));
      if (path == "/api/discard") return json(await mb.discard(Number(b.uid)));
    }
    return json({ error: "Not found" }, 404);
  } catch (e: any) {
    console.error(path, e.message);
    return json({ error: e.responseText || e.message, ...(e.trace && { trace: e.trace }) }, e.status || 500);
  }
}
