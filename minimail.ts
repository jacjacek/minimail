// Local server: bun minimail.ts → http://localhost:8025 (reads .env next to this file).
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createApp } from "./src/app";
import { headersFor, parseHeaders } from "./src/headers";
import { memoryStore, type Host } from "./src/store";

const env = Bun.env as Record<string, string | undefined>;
const dir = import.meta.dir, pub = `${dir}/public`;
const hostname = env.HOST || "127.0.0.1", trustLoopback = ["127.0.0.1", "localhost", "::1"].includes(hostname);

// What minimail remembers besides your mail (sessions, passkeys, push devices, rules, scheduled jobs, accounts added in the app): .minimail/data.json.
const dataDir = env.DATA_DIR || `${dir}/.minimail`, file = `${dataDir}/data.json`;
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const store = memoryStore(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, data => {
  writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
});

// One timer stands in for the Durable Object's alarm.
let timer: ReturnType<typeof setTimeout> | undefined, timerAt = Infinity;
const host: Host = {
  store,
  async wakeAt(t) {
    if (timer && t >= timerAt) return;
    clearTimeout(timer);
    timerAt = t;
    timer = setTimeout(() => {
      timer = undefined; timerAt = Infinity;
      app.wake().catch(e => console.error("wake:", e.message));
    }, Math.min(Math.max(0, t - Date.now()), 2 ** 31 - 1));
  },
};
// A mail's picture is fetched only from a public address, and a name may point into this computer's network.
const app = createApp(env, host, { trustLoopback, lookup: h => lookup(h, { all: true }).then(a => a.map(x => x.address)) });
await app.ready();

// The page's headers come from public/_headers, the same file Cloudflare reads.
const rules = parseHeaders(existsSync(`${pub}/_headers`) ? readFileSync(`${pub}/_headers`, "utf8") : "");
function serveStatic(path: string) {
  const name = path == "/" ? "/index.html" : path == "/app" || path == "/demo" ? "/app.html" : path == "/privacy" ? "/privacy.html" : decodeURIComponent(path);
  if (name.includes("..") || /\/[._]/.test(name)) return new Response("", { status: 404 });
  const f = Bun.file(pub + name), headers = new Headers();
  for (const [k, v] of headersFor(rules, path)) headers.set(k, v);
  return f.exists().then(ok => (ok ? new Response(f, { headers }) : new Response("", { status: 404 })));
}

const server = Bun.serve<{ stop?: () => void }>({
  hostname,
  port: Number(env.PORT || 8025),
  maxRequestBodySize: 64 * 1024 * 1024,
  async fetch(req, server) {
    const url = new URL(req.url), ip = server.requestIP(req)?.address || "";
    if (url.pathname == "/api/live") { // live updates: a WebSocket, after the same sign-in check
      const who = await app.gate(req, { ip });
      if (who instanceof Response) return who;
      if (server.upgrade(req, { data: {} })) return;
      return new Response("Expected a WebSocket", { status: 426 });
    }
    if (url.pathname.startsWith("/api/")) return app.fetch(req, { ip });
    if (url.pathname == "/app/" || url.pathname == "/app.html") {
      url.pathname = "/app";
      return Response.redirect(url, 308);
    }
    return serveStatic(url.pathname);
  },
  websocket: {
    open(ws) { ws.data.stop = app.live(msg => ws.send(msg)); },
    message() {},
    close(ws) { ws.data.stop?.(); },
  },
});
app.wake().catch(e => console.error("wake:", e.message)); // jobs that came due while minimail was off
console.log(`minimail → ${server.url} · ${[...app.accounts.values()].map(a => a.email).join(", ")}`);
