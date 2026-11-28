// Cloudflare entry. The page is a static asset; /api/* is checked here and then handled by one Durable Object,
// which keeps the IMAP connection open between requests (and closes it after a quiet minute).
import { DurableObject } from "cloudflare:workers";
import { createMailbox, type Config, type Mailbox as Box } from "./core";
import { gate, route } from "./api";

type Env = Config & { APP_PASSWORD?: string; ASSETS: Fetcher; MAILBOX: DurableObjectNamespace<Mailbox> };

export class Mailbox extends DurableObject<Env> {
  box: Box;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.box = createMailbox(env, { idleMs: 60_000 });
  }
  fetch(req: Request) {
    return route(req, this.box);
  }
}

export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const stop = await gate(req, env);
    if (stop) return stop;
    return env.MAILBOX.get(env.MAILBOX.idFromName("mailbox")).fetch(req);
  },
} satisfies ExportedHandler<Env>;
