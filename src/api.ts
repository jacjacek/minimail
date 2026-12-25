// The mail part of the JSON API. Uses only web-standard APIs, so it runs on Bun and on Workers.
// Sign-in is checked before this (src/auth.ts), and src/app.ts picks the account and turns errors into answers.
import type { Calendar } from "./calendar";
import { VIEWABLE, type Draft, type Item, type Mailbox, type Upload } from "./core";
import { json, jsonBody } from "./http";

// `local`: the request passed without a password (loopback), so there is nothing to sign out of. `calendar`: the one that
// goes with this mailbox, if there is one.
export async function route(req: Request, mb: Mailbox, { local = false, calendar }: { local?: boolean; calendar?: Calendar } = {}): Promise<Response> {
  const url = new URL(req.url), p = url.searchParams, path = url.pathname;
  const f = p.get("f") || "", uid = Number(p.get("uid"));
  if (req.method == "GET") {
    if (path == "/api/folders") return json({ identities: mb.identities, limit: mb.limit, local, calendar: !!calendar, list: await mb.folders() });
    if (path == "/api/threads") {
      const wait = p.get("wait") != "0";
      return json(await mb.threads(f || "INBOX", p.get("q") || "", Number(p.get("n")) || 100, { wait }));
    }
    if (path == "/api/msg") return json(await mb.message(f, uid));
    if (path == "/api/person") return json(await mb.person(p.get("address") || ""), 200, { "Cache-Control": "private, max-age=300" });
    if (path == "/api/contacts") return json(await mb.contacts(), 200, { "Cache-Control": "private, max-age=600" });
    if (path == "/api/raw") { // the message source as text; never rendered, never sniffed
      const headers = {
        "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox", "Cache-Control": "private, no-store",
      };
      return new Response(new Uint8Array(await mb.raw(f, uid)), { headers });
    }
    if (path == "/api/att") {
      const a = await mb.attachment({ f, uid, i: Number(p.get("i")) });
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
      for (const v of form.getAll("file") as (string | File)[]) { // Workers types say string[]
        if (typeof v != "string") uploads.push({ name: v.name, type: v.type, data: new Uint8Array(await v.arrayBuffer()) });
      }
      return json(await mb.saveDraft(JSON.parse(String(form.get("json") || "{}")) as Draft, uploads));
    }
    const b = await jsonBody(req);
    if (path == "/api/msgs") return json({ list: await mb.messages(((b.items || []) as Item[]).map(i => ({ f: String(i.f), uid: Number(i.uid) }))) });
    if (path == "/api/act") return json(await mb.act(b.items || [], b.act, b.to));
    if (path == "/api/readall") return json(await mb.readAll(String(b.f)));
    if (path == "/api/send") return json(await mb.send(b));
    if (path == "/api/discard") return json(await mb.discard(Number(b.uid)));
    if (path == "/api/unsubscribe") return json(await mb.unsubscribe(String(b.f), Number(b.uid)));
    if (path == "/api/rsvp") {
      const { ics } = await mb.rsvp({ f: String(b.f), uid: Number(b.uid), i: Number(b.i) }, !!b.accept);
      // The answer is sent by now, whatever the calendar says. inCalendar: undefined without one, null when it didn't work.
      const inCalendar = await calendar?.answered(ics, !!b.accept).catch(e => (console.error("calendar:", e.message), null));
      return json({ ok: true, inCalendar });
    }
    if (path == "/api/logout") return json({ ok: true, local });
  }
  return json({ error: "Not found" }, 404);
}
