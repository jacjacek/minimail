// Cloudflare entry. The page is a static asset; every /api/* request goes to one Durable Object, which checks the
// sign-in, keeps the IMAP connections open between requests, stores sessions and jobs, and wakes itself with an alarm.
import { DurableObject } from "cloudflare:workers";
import { createApp, type App } from "./app";
import type { Store } from "./store";

type Env = Record<string, string | undefined> & { ASSETS: Fetcher; MAILBOX: DurableObjectNamespace<Mailbox> };

export class Mailbox extends DurableObject<Env> {
  app: App;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const s = ctx.storage;
    const store: Store = {
      get: k => s.get(k), put: (k, v) => s.put(k, v), delete: k => s.delete(k), list: p => s.list({ prefix: p }),
    };
    this.app = createApp(env as Record<string, string | undefined>, {
      store,
      async wakeAt(t) {
        const now = await s.getAlarm();
        if (!now || now > t || now < Date.now()) await s.setAlarm(t);
      },
    }, { idleMs: 60_000, cacheBytes: 24 * 2 ** 20, keepPreviews: true });
  }
  async fetch(req: Request) {
    // Only the Worker below talks to this object, and it puts /v2 in front of the path. During a deploy an older Worker
    // may still be running next to this code (or the other way round); requests from it then get a 404 instead of
    // reaching the mailbox, because older versions checked the sign-in in the Worker and this one checks it here.
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/v2/api/")) return new Response("Not found", { status: 404 });
    url.pathname = url.pathname.slice(3);
    req = new Request(url, req);
    const ip = req.headers.get("cf-connecting-ip") || "";
    if (url.pathname != "/api/live") return this.app.fetch(req, { ip });
    if (req.headers.get("upgrade")?.toLowerCase() != "websocket") return new Response("Expected a WebSocket", { status: 426 });
    const who = await this.app.gate(req, { ip });
    if (who instanceof Response) return who;
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const stop = this.app.live(msg => { try { server.send(msg); } catch { stop(); } });
    server.addEventListener("close", () => stop());
    server.addEventListener("error", () => stop());
    return new Response(null, { status: 101, webSocket: client });
  }
  async alarm() {
    await this.app.wake();
  }
}

export default {
  fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    url.pathname = "/v2" + url.pathname; // see Mailbox.fetch
    return env.MAILBOX.get(env.MAILBOX.idFromName("mailbox")).fetch(new Request(url, req));
  },
} satisfies ExportedHandler<Env>;
