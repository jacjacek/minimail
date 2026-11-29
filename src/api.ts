// The mail part of the JSON API. Uses only web-standard APIs, so it runs on Bun and on Workers.
// Sign-in is checked before this (src/auth.ts), and src/app.ts picks the account.
import { VIEWABLE, type Draft, type Mailbox, type Upload } from "./core";

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

// `local`: the request passed without a password (loopback), so there is nothing to sign out of.
export async function route(req: Request, mb: Mailbox, { local = false } = {}): Promise<Response> {
  const url = new URL(req.url), p = url.searchParams, path = url.pathname;
  const item = () => ({ f: p.get("f")!, uid: Number(p.get("uid")) });
  try {
    if (req.method == "GET") {
      if (path == "/api/folders") return json({ identities: mb.identities, limit: mb.limit, local, list: await mb.folders() });
      if (path == "/api/threads") return json(await mb.threads(p.get("f") || "INBOX", p.get("q") || "", Number(p.get("n")) || 100, { wait: p.get("wait") != "0" }));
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
        for (const v of form.getAll("file") as (string | File)[]) if (typeof v != "string") uploads.push({ name: v.name, type: v.type, data: new Uint8Array(await v.arrayBuffer()) });
        return json(await mb.saveDraft(JSON.parse(String(form.get("json") || "{}")) as Draft, uploads));
      }
      if (req.headers.get("content-type")?.split(";")[0] != "application/json") return json({ error: "Expected JSON" }, 415);
      const b: any = await req.json();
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
