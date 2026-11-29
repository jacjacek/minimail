// The mail part of the JSON API. Uses only web-standard APIs, so it runs on Bun and on Workers.
// Sign-in is checked before this (src/auth.ts), and src/app.ts picks the account.
import type { Draft, Mailbox, Upload } from "./core";

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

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
        return new Response(a.content as unknown as BodyInit, {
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
