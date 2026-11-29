// Everything behind /api, shared by the Bun server and the Durable Object: accounts, sign-in, scheduled jobs
// (send later, snooze), live updates and push. The host gives it a Store and a way to be woken up later.
import { route } from "./api";
import { createAuth, json, type Who } from "./auth";
import { createMailbox, SNOOZED, type Config, type Item, type Mailbox, type PreviewStore } from "./core";
import { createPush } from "./push";
import type { Host } from "./store";

export type Env = Record<string, string | undefined>;
type Moved = { uid: number; mid: string };
type Job = { id: string; at: number; a: number; tries?: number; error?: string }
  & ({ kind: "send"; mid: string } | { kind: "unsnooze"; folder: string; moved: Moved[] });

const CHECK_EVERY = 2 * 60_000; // how often to look for new mail while some device wants push notifications
const FIELDS = ["EMAIL", "PASSWORD", "FROM", "ALIASES", "NAME", "IMAP_HOST", "IMAP_PORT", "SMTP_HOST", "SMTP_PORT"] as const;

// Account 1 is EMAIL, PASSWORD, …; account 2 is EMAIL_2, PASSWORD_2, … and so on up to 9.
export function accountsFrom(env: Env): Config[] {
  const list: Config[] = [];
  for (let i = 1; i <= 9; i++) {
    const s = i == 1 ? "" : `_${i}`;
    if (!env[`EMAIL${s}`]) continue;
    const c: Record<string, string | undefined> = { SMTP_DEBUG: env.SMTP_DEBUG };
    for (const k of FIELDS) c[k] = env[`${k}${s}`];
    list.push(c as Config);
  }
  return list.length ? list : [env as unknown as Config]; // createMailbox explains what's missing
}

// keepPreviews: keep list previews in the store too (the Worker: its memory goes when the Durable Object sleeps).
export function createApp(env: Env, host: Host, opts: { idleMs?: number; cacheBytes?: number; trustLoopback?: boolean; keepPreviews?: boolean; mailboxes?: Mailbox[] } = {}) {
  const store = host.store;
  const keepIn = (prefix: string): PreviewStore => ({
    async get(keys) {
      const out = new Map<string, string>();
      await Promise.all(keys.map(async k => { const v = await store.get<string>(prefix + k); if (typeof v == "string") out.set(k, v); }));
      return out;
    },
    async put(entries) { await Promise.all(entries.map(([k, v]) => store.put(prefix + k, v))); },
  });
  const accounts = opts.mailboxes || accountsFrom(env).map(cfg =>
    // One set for every account: a Message-ID is the same message whichever mailbox it reached (the rest name the account).
    createMailbox(cfg, { idleMs: opts.idleMs, cacheBytes: opts.cacheBytes, keep: opts.keepPreviews ? keepIn("pv:") : undefined }));
  const auth = createAuth(store, { password: env.APP_PASSWORD, label: accounts[0].email });
  const push = createPush(store);
  const pages = new Set<(msg: string) => void>(); // open pages, for live updates
  const tell = (msg: object) => { const s = JSON.stringify(msg); pages.forEach(p => p(s)); };

  // ---- jobs: send later and snooze, run when due ----
  const jobs = async () => [...(await store.list<Job>("job:")).values()];
  async function plan() {
    const times = (await jobs()).map(j => j.at);
    if (await push.count()) times.push((await store.get<number>("check:next")) || Date.now());
    if (times.length) await host.wakeAt(Math.max(Date.now() + 1000, Math.min(...times)));
  }
  async function run(j: Job) {
    const mb = accounts[j.a];
    try {
      if (!mb) throw new Error("That account is gone");
      if (j.kind == "send") {
        const d = await mb.draftByMid(j.mid);
        if (d) await mb.send(d); // a draft that's gone was sent or deleted by hand: nothing to do
      } else await mb.unsnooze(j.folder, j.moved);
      await store.delete(`job:${j.id}`);
      tell({ type: "changed", a: j.a, kind: j.kind });
      if (j.kind == "unsnooze") await store.put("check:next", 0); // let push devices know it's back
    } catch (e: any) {
      const tries = (j.tries || 0) + 1;
      console.error(`job ${j.kind}:`, e.message);
      if (tries >= 5) await store.delete(`job:${j.id}`); // the draft stays in Drafts, so nothing is lost
      else await store.put(`job:${j.id}`, { ...j, tries, error: e.message, at: Date.now() + tries * 5 * 60_000 });
    }
  }
  // New mail since the last look, per account: wake the devices that asked for notifications.
  async function check() {
    let fresh = 0;
    for (const [a, mb] of accounts.entries()) {
      try {
        const last = await store.get<number>(`check:top:${a}`);
        const u = await mb.unread(last ?? Number.MAX_SAFE_INTEGER);
        if (last !== undefined) fresh += u.fresh;
        if (u.top != last) await store.put(`check:top:${a}`, u.top);
      } catch (e: any) { console.error("check:", e.message); }
    }
    if (fresh) await push.notify((await store.get<string>("site:origin")) || "mailto:minimail@localhost");
  }
  let waking: Promise<void> | undefined;
  function wake() {
    return (waking ??= (async () => {
      try {
        for (const j of await jobs()) if (j.at <= Date.now()) await run(j);
        if (await push.count() && ((await store.get<number>("check:next")) || 0) <= Date.now()) {
          await store.put("check:next", Date.now() + CHECK_EVERY);
          await check();
        }
        await plan();
      } finally { waking = undefined; }
    })());
  }
  const soon = async () => { await store.put("check:next", 0); await host.wakeAt(Date.now() + 2000); };

  // Conversations carry when a draft goes out (scheduled) or a snoozed one comes back (until).
  function noted(mb: Mailbox, a: number): Mailbox {
    return {
      ...mb,
      async threads(f: string, q = "", n = 100, opts?: { wait?: boolean }) {
        const res: any = await mb.threads(f, q, n, opts), list: any[] = res.list;
        const scheduled = new Map<string, number>(), until = new Map<string, number>();
        for (const j of await jobs()) {
          if (j.a != a) continue;
          if (j.kind == "send") scheduled.set(j.mid, j.at);
          else for (const m of j.moved) { if (m.uid) until.set(`${j.folder}:${m.uid}`, j.at); if (m.mid) until.set(`${j.folder}:${m.mid}`, j.at); }
        }
        for (const t of list) for (const m of t.msgs) {
          const s = m.mid && scheduled.get(m.mid), u = until.get(`${m.f}:${m.uid}`) || (m.mid && until.get(`${m.f}:${m.mid}`));
          if (s) t.scheduled = s;
          if (u) t.until = u;
        }
        return res;
      },
    };
  }

  const body = async (req: Request) => {
    if (req.headers.get("content-type")?.split(";")[0] != "application/json") throw Object.assign(new Error("Expected JSON"), { status: 415 });
    return req.json() as Promise<any>;
  };
  const later = (at: unknown) => {
    const t = Number(at);
    if (!(t > Date.now() + 30_000) || t > Date.now() + 366 * 864e5) throw Object.assign(new Error("Pick a time in the future"), { status: 400 });
    return t;
  };

  async function handle(req: Request, who: Who): Promise<Response> {
    const url = new URL(req.url), path = url.pathname;
    try {
      const managed = await auth.manage(req, who);
      if (managed) return managed;
      const a = Math.min(accounts.length - 1, Math.max(0, Number(url.searchParams.get("a") ?? req.headers.get("x-account") ?? 0) || 0));
      const mb = accounts[a];

      if (path == "/api/accounts") {
        const list = await Promise.all(accounts.map(async (m, i) => ({
          a: i, name: m.name, email: m.email, unseen: (await m.folders().catch(() => [])).find(x => x.use == "\\Inbox")?.unseen || 0,
        })));
        return json({ list });
      }
      if (req.method == "POST" && path == "/api/schedule") { // { mid, at }: send the draft with this Message-ID at this time
        const b = await body(req), at = later(b.at);
        if (!b.mid) return json({ error: "Save the draft first" }, 400);
        for (const j of await jobs()) if (j.kind == "send" && j.mid == b.mid && j.a == a) await store.delete(`job:${j.id}`);
        await store.put(`job:${crypto.randomUUID()}`, { id: "", kind: "send", a, mid: b.mid, at } as Job);
        await fixIds();
        await plan();
        return json({ ok: true, at });
      }
      if (req.method == "POST" && path == "/api/schedule/cancel") {
        const b = await body(req);
        for (const j of await jobs()) if (j.kind == "send" && j.mid == b.mid && j.a == a) await store.delete(`job:${j.id}`);
        return json({ ok: true });
      }
      if (req.method == "POST" && path == "/api/snooze") { // { items, until }
        const b = await body(req), at = later(b.until);
        const { folder, moved } = await mb.snooze(b.items as Item[]);
        if (moved.length) await store.put(`job:${crypto.randomUUID()}`, { id: "", kind: "unsnooze", a, folder, moved, at } as Job);
        await fixIds();
        await plan();
        return json({ ok: true, until: at });
      }
      if (req.method == "POST" && path == "/api/unsnooze") { // { items } in Snoozed: bring them back now
        const items = ((await body(req)).items || []) as Item[];
        const uids = new Set(items.map(i => Number(i.uid)));
        await mb.unsnooze(items[0]?.f || SNOOZED, items.map(i => ({ uid: Number(i.uid), mid: "" })));
        for (const j of await jobs()) {
          if (j.kind != "unsnooze" || j.a != a) continue;
          const left = j.moved.filter(m => !uids.has(m.uid));
          if (left.length == j.moved.length) continue;
          if (left.length) await store.put(`job:${j.id}`, { ...j, moved: left }); else await store.delete(`job:${j.id}`);
        }
        return json({ ok: true });
      }
      if (path == "/api/push/key") return json({ key: (await push.keys()).publicKey, devices: await push.count() });
      if (req.method == "POST" && path == "/api/push/subscribe") {
        await push.subscribe(String((await body(req)).endpoint || ""), req.headers.get("user-agent") || "");
        await store.put("site:origin", url.origin);
        await soon();
        return json({ ok: true, devices: await push.count() });
      }
      if (req.method == "POST" && path == "/api/push/unsubscribe") {
        await push.unsubscribe(String((await body(req)).endpoint || ""));
        return json({ ok: true, devices: await push.count() });
      }
      if (req.method == "POST" && path == "/api/push/test") return json({ ok: true, sent: await push.notify(url.origin) });
      if (path == "/api/notify") { // what the service worker shows after a push
        const all = await Promise.all(accounts.map(async (m, i) => ({ i, name: m.name, u: await m.unread(0, 3).catch(() => null) })));
        const count = all.reduce((n, x) => n + (x.u?.count || 0), 0);
        const latest = all.flatMap(x => (x.u?.latest || []).map(l => ({ ...l, account: accounts.length > 1 ? x.name : "", a: x.i })));
        return json({ count, latest });
      }
      return route(req, noted(mb, a), { local: !!who.local });
    } catch (e: any) {
      console.error(path, e.message);
      return json({ error: e.message }, e.status || 500);
    }
  }
  // Jobs are stored under job:<id>; keep the id inside the job too.
  async function fixIds() {
    for (const [k, j] of await store.list<Job>("job:")) if (!j.id) await store.put(k, { ...j, id: k.slice(4) });
  }

  // A page subscribes to changes in every account's Inbox (seen through IMAP IDLE) and to finished jobs.
  function live(send: (msg: string) => void) {
    pages.add(send);
    const stops = accounts.map((mb, a) => mb.watch(kind => {
      send(JSON.stringify({ type: "changed", a, kind }));
      if (kind == "exists") soon().catch(() => {});
    }));
    send(JSON.stringify({ type: "hello", accounts: accounts.length }));
    return () => { pages.delete(send); stops.forEach(s => s()); };
  }

  /** Signs the request in, then answers it. /api/live is answered by the host (it needs a WebSocket). */
  async function fetch(req: Request, { ip = "" } = {}) {
    const who = await auth.gate(req, { ip, trustLoopback: opts.trustLoopback });
    return who instanceof Response ? who : handle(req, who);
  }

  const gate = (req: Request, { ip = "" } = {}) => auth.gate(req, { ip, trustLoopback: opts.trustLoopback });
  return { fetch, gate, wake, live, accounts };
}
export type App = ReturnType<typeof createApp>;
