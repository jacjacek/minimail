// Local server: bun minimail.ts → http://localhost:8025 (reads .env next to this file).
import { createMailbox, type Config } from "./src/core";
import { gate, isLoopback, route } from "./src/api";

const env = Bun.env as unknown as Config & { APP_PASSWORD?: string; HOST?: string; PORT?: string };
const mailbox = createMailbox(env);
const dir = `${import.meta.dir}/public`;
const hostname = env.HOST || "127.0.0.1", trustLoopback = ["127.0.0.1", "localhost", "::1"].includes(hostname);

const server = Bun.serve({
  hostname,
  port: Number(env.PORT || 8025),
  maxRequestBodySize: 64 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) { // the page and its few static files (manifest, icons, service worker)
      const name = url.pathname == "/" ? "/index.html" : url.pathname;
      const file = /^\/[\w-]+\.(html|json|js|png|svg)$/.test(name) && Bun.file(dir + name);
      return file && (await file.exists()) ? new Response(file) : new Response("", { status: 404 });
    }
    return (await gate(req, env, { trustLoopback })) || route(req, mailbox, { local: trustLoopback && isLoopback(req) });
  },
});
console.log(`minimail → ${server.url} · ${env.EMAIL}`);
