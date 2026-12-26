// Everything behind /api, shared by the Bun server and the Durable Object: accounts, sign-in, scheduled jobs
// (send later, snooze), rules, live updates and push. The host gives it a Store and a way to be woken up later.
import { ADDED, accountGoogle, accountsFrom, accountTyped, type Env } from "./accounts";
import { route } from "./api";
import { createAuth, type Who } from "./auth";
import { calendarRoute, createCalendar, type Calendar } from "./calendar";
import { createMailbox, messageCache, SNOOZED, type Config, type Item, type Mailbox, type Moved, type PreviewStore, type Rescue } from "./core";
import { createGoogle } from "./google";
import { fail, json, jsonBody, within } from "./http";
import { lookAgain } from "./leave";
import { notesRoute } from "./notes";
import { picture } from "./picture";
import { createPush } from "./push";
import { createRules, queue } from "./rules";
import type { Host } from "./store";
import { tryKey } from "./way";

/** The Inbox as it was last read (see lastInbox below); `at`: when. */
type Last = { at: number; list: { msgs: Item[] }[]; more: boolean };
type Unread = Awaited<ReturnType<Mailbox["unread"]>>;
type Job = { id: string; at: number; a: number; tries?: number; error?: string }
  & ({ kind: "send"; mid: string } | { kind: "unsnooze"; folder: string; moved: Moved[] });

const CHECK_EVERY = 2 * 60_000; // how often to look for new mail while there are rules, or devices that want push notifications

// A time for send later or snooze: in the future, and within a year.
function later(at: unknown) {
  const t = Number(at);
  if (!(t > Date.now() + 30_000) || t > Date.now() + 366 * 864e5) throw fail(400, "Pick a time in the future");
  return t;
}

type Options = { lookup?: (host: string) => Promise<string[]>; idleMs?: number; cacheBytes?: number; trustLoopback?: boolean; keepPreviews?: boolean; mailboxes?: Mailbox[] };

// keepPreviews: keep list previews in the store too (the Worker: its memory goes when the Durable Object sleeps).
export function createApp(env: Env, host: Host, opts: Options = {}) {
  const store = host.store;
  const keepIn = (prefix: string): PreviewStore => ({
    async get(keys) {
      const out = new Map<string, string>();
      await Promise.all(keys.map(async k => {
        const v = await store.get<string>(prefix + k);
        if (typeof v == "string") out.set(k, v);
      }));
      return out;
    },
    async put(entries) { await Promise.all(entries.map(([k, v]) => store.put(prefix + k, v))); },
  });
  // One preview store for every account: a Message-ID is the same message whichever mailbox it reached.
  const keep = opts.keepPreviews ? keepIn("pv:") : undefined;
  const cache = messageCache(opts.cacheBytes);
  const google = createGoogle(store);
  const mailbox = (a: number, cfg: Config) => createMailbox(cfg, {
    idleMs: opts.idleMs, cache, keep, backToInbox: mids => rules.keep(a, mids), toSpam: keys => ours(a, keys),
    token: cfg.GOOGLE ? fresh => google.token(cfg.GOOGLE!, cfg.EMAIL, fresh) : undefined,
  });
  // By number: those in the settings are 0, 1, … in their order; one added in the app gets the next number from ADDED up,
  // and none is used twice. So what's kept by number (jobs, a page's own copies) never passes to another account.
  // The calendar beside each mailbox, if it has one, is asked only when you look at it.
  const accounts = new Map<number, Mailbox>(), calendars = new Map<number, Calendar | undefined>();
  const pages = new Map<(msg: string) => void, Map<number, () => void>>(); // open pages, for live updates: how to stop watching each account
  const unwatch = (a: number) => { for (const stops of pages.values()) { stops.get(a)?.(); stops.delete(a); } };
  function open(a: number, mb: Mailbox, cfg?: Config) {
    unwatch(a); // it's there already, with the password it had
    accounts.set(a, mb);
    calendars.set(a, cfg && createCalendar(cfg, address => mb.identities.some(x => x.address.toLowerCase() == address.toLowerCase())));
    for (const [send, stops] of pages) watch(a, send, stops);
  }
  const rules = createRules(store, accounts);
  const sort = (a: number) => rules.sort(a).catch(e => (console.error("rules:", e.message), 0));
  const settings = accountsFrom(env);
  (opts.mailboxes || settings.map((cfg, a) => mailbox(a, cfg))).forEach((mb, a) => open(a, mb, settings[a]));
  const auth = createAuth(store, { password: env.APP_PASSWORD, label: accounts.get(0)!.email });
  const push = createPush(store);
  const tell = (msg: object) => { const s = JSON.stringify(msg); for (const send of pages.keys()) send(s); };

  // ---- the Inbox as last read, per account ----
  // Reading it takes seconds when the mail connection has to open first. So the last one is kept: a page shows it at
  // once and then asks for a fresh one, and a push brings it along (sw.js), so the mail a notification is about is in
  // the list before you see the notification. Anything done to the mail here (touched) drops it: what's kept is never
  // behind what you did.
  const lastKey = (a: number) => `last:${accounts.get(a)?.email}`;
  const touches: Record<number, number> = {};
  const news = new Map<number, Unread & { at: number }>(); // what the look for new mail (check) just found, for the push it sends
  async function touched(a: number) {
    touches[a] = (touches[a] || 0) + 1; news.delete(a);
    await store.delete(lastKey(a));
  }
  const lastInbox = async (a: number) => {
    const last = await store.get<Last>(lastKey(a));
    return last && { age: Date.now() - last.at, list: last.list, more: last.more }; // its age: a phone's clock may differ
  };
  async function keepInbox(a: number, last: Last, touch: number | undefined) {
    const was = await store.get<Last>(lastKey(a));
    if (touch == touches[a] && (was?.at || 0) <= last.at && accounts.has(a)) await store.put(lastKey(a), last); // else it's behind already
  }

  // ---- jobs: send later and snooze, run when due. A job is kept under job:<id>. ----
  const jobs = async () => [...(await store.list<Job>("job:")).entries()].map(([k, j]) => ({ ...j, id: k.slice(4) }));
  const saveJob = (j: Job) => store.put(`job:${j.id}`, j);
  const dropJob = (j: Job) => store.delete(`job:${j.id}`);
  async function cancelSend(a: number, mid: string) {
    for (const j of await jobs()) if (j.kind == "send" && j.mid == mid && j.a == a) await dropJob(j);
  }
  // Keep mail out of Spam: a switch in the list's menu. While it's on, mail you or a rule send to Spam is noted (by
  // spamKey, under rescue:<a>:ours), so it stays there; anything else that comes into Spam goes back to the Inbox.
  const rescuing = async () => !!(await store.get<boolean>("spam:keep"));
  async function ours(a: number, keys: string[]) {
    if (!keys.length || !(await rescuing())) return;
    const k = `rescue:${a}:ours`;
    await store.put(k, [...((await store.get<string[]>(k)) || []), ...keys].slice(-500));
  }
  // New mail is looked at every few minutes (check), with every page closed, while that, rules or notifications need it.
  const looking = async () => (await rescuing()) || (await push.count()) > 0 || (await rules.any());
  async function plan() {
    const times = (await jobs()).map(j => j.at);
    if (await looking()) times.push((await store.get<number>("check:next")) || Date.now());
    if (await leaving()) times.push((await store.get<number>("way:next")) || Date.now());
    if (times.length) await host.wakeAt(Math.max(Date.now() + 1000, Math.min(...times)));
  }
  async function run(j: Job) {
    const mb = accounts.get(j.a);
    try {
      if (!mb) throw new Error("That account is gone");
      if (j.kind == "send") {
        const d = await mb.draftByMid(j.mid);
        if (d) await mb.send(d); // a draft that's gone was sent or deleted by hand: nothing to do
      } else await mb.unsnooze(j.folder, j.moved);
      await touched(j.a);
      await dropJob(j);
      tell({ type: "changed", a: j.a, kind: j.kind });
      if (j.kind == "unsnooze") await store.put("check:next", 0); // let push devices know it's back
    } catch (e: any) {
      const tries = (j.tries || 0) + 1;
      console.error(`job ${j.kind}:`, e.message);
      if (tries >= 5) await dropJob(j); // the draft stays in Drafts, so nothing is lost
      else await saveJob({ ...j, tries, error: e.message, at: Date.now() + tries * 5 * 60_000 });
    }
  }
  // New mail since the last look, per account: what came into Spam goes back to the Inbox (if you asked),
  // the rules sort it with the rest, then the devices that asked for notifications hear of what's new (not of what a
  // rule moved away or marked read).
  async function check() {
    let fresh = 0;
    const rescue = await rescuing(), devices = await push.count();
    for (const [a, mb] of [...accounts]) {
      try {
        if (rescue) {
          const was = (await store.get<Rescue>(`rescue:${a}`)) || {}, mine = (await store.get<string[]>(`rescue:${a}:ours`)) || [];
          await store.put(`rescue:${a}`, await mb.rescue(was, mine));
        }
      } catch (e: any) { console.error("spam:", e.message); }
      await sort(a);
      if (!devices) continue;
      try {
        const last = await store.get<number>(`check:top:${a}`), touch = touches[a];
        const u = await mb.unread(last ?? Number.MAX_SAFE_INTEGER);
        if (last !== undefined && u.fresh) {
          fresh += u.fresh;
          await noted(mb, a).threads("INBOX").catch(e => console.error("inbox:", e.message)); // kept, for the push to bring
          if (touch == touches[a]) news.set(a, { ...u, at: Date.now() });
        }
        if (u.top != last) await store.put(`check:top:${a}`, u.top);
      } catch (e: any) { console.error("check:", e.message); }
    }
    if (fresh && devices) await push.notify((await store.get<string>("site:origin")) || "mailto:minimail@localhost");
  }
  // Events you drive to, as the traffic changes (leave.ts). way:next is when to look at them again.
  const hereKey = async () => (await store.get<string>("here:key")) || env.HERE_KEY || ""; // the one you pasted in the app first
  const leaving = async () => [...calendars.values()].some(Boolean) && !!(await hereKey());
  async function leave() {
    const held = Date.now() + 36e5; let at = Infinity; await store.put("way:next", held);
    const key = await hereKey();
    for (const [a, cal] of [...calendars]) if (cal) try {
      const next = await lookAgain(cal, key); at = Math.min(at, next.at);
      if (next.moved) tell({ type: "changed", a, kind: "calendar" });
    } catch (e: any) { console.error("leave:", e.message); at = Math.min(at, Date.now() + 15 * 60_000); }
    if (await store.get("way:next") == held) await store.put("way:next", at); // unless an event was saved meanwhile
  }
  let waking: Promise<void> | undefined;
  function wake() {
    return (waking ??= (async () => {
      try {
        await ready();
        for (const j of await jobs()) if (j.at <= Date.now()) await run(j);
        if (await looking() && ((await store.get<number>("check:next")) || 0) <= Date.now()) {
          await store.put("check:next", Date.now() + CHECK_EVERY);
          await check();
        }
        if ((await leaving()) && ((await store.get<number>("way:next")) || 0) <= Date.now()) await leave();
        await plan();
      } finally { waking = undefined; }
    })());
  }
  const soon = async () => { await store.put("check:next", 0); await host.wakeAt(Date.now() + 2000); };

  // Conversations carry when a draft goes out (scheduled) or a snoozed one comes back (until). The Inbox is kept (above).
  // A draft to be sent later is known by its Message-ID, which changes as it's saved again in Gmail: its job follows.
  function noted(mb: Mailbox, a: number): Mailbox {
    return {
      ...mb,
      async saveDraft(d, uploads) {
        const res = await mb.saveDraft(d, uploads);
        if (d.mid && res.mid != d.mid) for (const j of await jobs()) if (j.kind == "send" && j.a == a && j.mid == d.mid) await saveJob({ ...j, mid: res.mid });
        return res;
      },
      async threads(f, q = "", n = 100, how) {
        const at = Date.now(), touch = touches[a];
        const res = await mb.threads(f, q, n, how);
        const scheduled = new Map<string, number>(), until = new Map<string, number>();
        for (const j of await jobs()) {
          if (j.a != a) continue;
          if (j.kind == "send") scheduled.set(j.mid, j.at);
          else for (const m of j.moved) for (const id of [m.uid, m.mid]) if (id) until.set(`${j.folder}:${id}`, j.at);
        }
        type Msg = { f: string; uid: number; mid: string; scheduled?: number };
        for (const t of res.list as { scheduled?: number; until?: number; msgs: Msg[]; drafts?: Msg[] }[]) {
          for (const d of t.drafts || []) { const s = d.mid && scheduled.get(d.mid); if (s) d.scheduled = s; } // a reply that goes out later
          for (const m of t.msgs) {
            const s = m.mid && scheduled.get(m.mid), u = until.get(`${m.f}:${m.uid}`) || (m.mid && until.get(`${m.f}:${m.mid}`));
            if (s) t.scheduled = s;
            if (u) t.until = u;
          }
        }
        if (f == "INBOX" && !q && n == 100 && !("pending" in res))
          await keepInbox(a, { at, list: res.list, more: res.more }, touch).catch(e => console.error("inbox:", e.message));
        return res;
      },
    };
  }

  async function handle(req: Request, who: Who): Promise<Response> {
    const url = new URL(req.url), path = url.pathname, post = req.method == "POST";
    try {
      const managed = await auth.manage(req, who);
      if (managed) return managed;
      if (path == "/api/img") return await picture(url.searchParams.get("u") || "", { lookup: opts.lookup }); // a mail's picture, for its pixels
      const a = Number(url.searchParams.get("a") ?? req.headers.get("x-account") ?? 0) || 0, mb = accounts.get(a)!; // none: refused below

      if (path == "/api/accounts") {
        // The counts tell several accounts apart; with one, the page has it from its folders.
        const list = await Promise.all([...accounts].map(async ([i, m]) => (
          { a: i, name: m.name, email: m.email, added: i >= ADDED, unseen: accounts.size > 1 ? await within(10_000, m.unseen()).catch(() => 0) : 0 })));
        const byGoogle = new Set([...await store.list<Config>("account:")].filter(([, cfg]) => cfg.GOOGLE).map(([k]) => Number(k.slice(8))));
        return json({ list: list.map(x => ({ ...x, google: byGoogle.has(x.a) })), google: await google.ready(), keepOutOfSpam: await rescuing() });
      }
      if (post && path == "/api/accounts/add") { const b = await jsonBody(req); return json(await changing(0, () => add(b))); }
      if (post && path == "/api/accounts/remove") { const b = await jsonBody(req); return json(await changing(0, () => remove(Number(b.a)))); }
      if (post && path == "/api/google/setup") { await google.setUp(await jsonBody(req)); return json({ ok: true }); }
      if (post && path == "/api/google/start") return json({ url: await google.start(`${url.origin}/app`, String((await jsonBody(req)).email || "")) });
      if (post && path == "/api/google/finish") { const b = await jsonBody(req); return json(await changing(0, () => addGoogle(b))); }
      // Removed on another device, say. Never another account in its place: what's asked is about this one's mail.
      if (!mb && !/^\/api\/(spam|push|notify)\b/.test(path)) throw fail(404, "This account isn't in minimail any more");
      if (path == "/api/inbox") return json((await lastInbox(a)) || {}); // as last read, at once
      if (post && path == "/api/spam") { // { keep }. Turned on, it starts from what's in Spam then.
        const keep = !!(await jsonBody(req)).keep;
        await store.put("spam:keep", keep);
        for (const k of (await store.list("rescue:")).keys()) await store.delete(k);
        if (keep) await soon();
        return json({ ok: true, keep });
      }
      if (post && path == "/api/schedule") { // { mid, at }: send the draft with this Message-ID at this time
        const b = await jsonBody(req), at = later(b.at);
        if (!b.mid) return json({ error: "Save the draft first" }, 400);
        await cancelSend(a, b.mid);
        await saveJob({ id: crypto.randomUUID(), kind: "send", a, mid: b.mid, at });
        await plan();
        return json({ ok: true, at });
      }
      if (post && path == "/api/schedule/cancel") {
        await cancelSend(a, (await jsonBody(req)).mid);
        return json({ ok: true });
      }
      if (post && path == "/api/snooze") { // { items, until }
        const b = await jsonBody(req), at = later(b.until);
        const { folder, moved } = await mb.snooze(b.items as Item[]);
        await touched(a);
        if (moved.length) await saveJob({ id: crypto.randomUUID(), kind: "unsnooze", a, folder, moved, at });
        await plan();
        return json({ ok: true, until: at });
      }
      if (post && path == "/api/unsnooze") { // { items } in Snoozed: bring them back now
        const items = ((await jsonBody(req)).items || []) as Item[];
        const uids = new Set(items.map(i => Number(i.uid)));
        await mb.unsnooze(items[0]?.f || SNOOZED, items.map(i => ({ uid: Number(i.uid), mid: "" })));
        await touched(a);
        for (const j of await jobs()) {
          if (j.kind != "unsnooze" || j.a != a) continue;
          const left = j.moved.filter(m => !uids.has(m.uid));
          if (left.length == j.moved.length) continue;
          await (left.length ? saveJob({ ...j, moved: left }) : dropJob(j));
        }
        return json({ ok: true });
      }
      if (path.startsWith("/api/calendar")) {
        const key = post && path == "/api/calendar/key" && await tryKey((await jsonBody(req)).key); if (key) await store.put("here:key", key);
        const res = key ? json({ ok: true }) : await calendarRoute(req, calendars.get(a), await hereKey());
        if ((await leaving()) && (post || !(await store.get("way:next")))) { await store.put("way:next", Date.now() + 60_000); await plan(); }
        return res;
      }
      if (path.startsWith("/api/notes")) { // by: the page that asks, which knows what it changed; the others look again
        const res = await notesRoute(req, mb.notes);
        if (post && res.ok) tell({ type: "changed", a, kind: "notes", by: url.searchParams.get("by") });
        return res;
      }
      if (path == "/api/rules") {
        if (!post) return json({ list: await rules.list(a) });
        const b = await jsonBody(req), saved = await rules.save(a, b.rule, typeof b.at == "number" ? b.at : undefined);
        // "Also the 3 in the Inbox now". The rule is saved by now, so the page hears that it is, even when this fails:
        // told only of the failure, you'd save it again.
        const done = b.existing && await rules.sortAll(a, saved.rule).catch(e => (console.error("rules:", e.message), { failed: e.responseText || e.message }));
        if (done) await touched(a);
        await sort(a); // from now on (a first rule: from here)
        await plan();
        return json({ ...saved, ...done });
      }
      if (path == "/api/rules/test") return json(await rules.look(a, url.searchParams.get("q") || "")); // as you type a rule
      if (post && path == "/api/rules/remove") return json(await rules.remove(a, String((await jsonBody(req)).id || "")));
      if (path == "/api/push/key") return json({ key: (await push.keys()).publicKey, devices: await push.count() });
      if (post && path == "/api/push/subscribe") {
        const b = await jsonBody(req);
        await push.subscribe(String(b.endpoint || ""), req.headers.get("user-agent") || "", String(b.old || ""), b.keys);
        await store.put("site:origin", url.origin);
        await soon();
        return json({ ok: true, devices: await push.count() });
      }
      if (post && path == "/api/push/unsubscribe") {
        await push.unsubscribe(String((await jsonBody(req)).endpoint || ""));
        return json({ ok: true, devices: await push.count() });
      }
      if (post && path == "/api/push/test") return json({ ok: true, sent: await push.notify(url.origin) });
      if (path == "/api/notify") { // what the service worker shows after a push. Posted: with which subscription it came (sw.js).
        if (post) {
          const b = await jsonBody(req);
          await push.landed(String(b.got || ""), b.mine, req.headers.get("user-agent") || "").catch(e => console.error("push:", e.message));
        }
        const all = await Promise.all([...accounts].map(async ([i, m]) => {
          const found = news.get(i); // by the look that sent this push, a moment ago: nothing to ask the mailbox
          return { i, name: m.name, u: found && Date.now() - found.at < 60_000 ? found : await m.unread(0, 3).catch(() => null) };
        }));
        const count = all.reduce((n, x) => n + (x.u?.count || 0), 0);
        const latest = all.flatMap(x => (x.u?.latest || []).map(l => ({ ...l, account: accounts.size > 1 ? x.name : "", a: x.i })));
        const inbox = []; // the lists that show the newest of these, for the page to open with
        for (const { i, u } of all) {
          const uid = u?.latest[0]?.uid, last = uid && (await lastInbox(i));
          if (last && last.list.some(t => t.msgs.some(m => m.f == "INBOX" && m.uid == uid))) inbox.push({ a: i, unseen: u.count, ...last });
        }
        return json({ count, latest, inbox });
      }
      try { return await route(req, noted(mb, a), { local: !!who.local, calendar: calendars.get(a) }); }
      finally { if (post && path != "/api/msgs" && path != "/api/logout") await touched(a); } // done, or perhaps in part
    } catch (e: any) {
      console.error(path, e.message);
      return json({ error: e.responseText || e.message, ...(e.trace && { trace: e.trace }) }, e.status || 500);
    }
  }

  // A page subscribes to changes in every account's Inbox (seen through IMAP IDLE) and to finished jobs. New mail is
  // sorted by the rules before the page hears of it, and what came while no page was open, as one opens.
  function live(send: (msg: string) => void) {
    const stops = new Map<number, () => void>();
    pages.set(send, stops);
    send(JSON.stringify({ type: "hello", accounts: accounts.size }));
    for (const a of accounts.keys()) watch(a, send, stops);
    return () => { pages.delete(send); stops.forEach(stop => stop()); };
  }
  function watch(a: number, send: (msg: string) => void, stops: Map<number, () => void>) {
    const say = (kind: string) => send(JSON.stringify({ type: "changed", a, kind }));
    stops.set(a, accounts.get(a)!.watch(kind => {
      if (kind != "exists") return say(kind);
      sort(a).then(() => say(kind));
      soon().catch(() => {});
    }));
    sort(a).then(n => n && say("sorted"));
  }

  // ---- accounts added in the app, kept under account:<number> with their password (or Google's token), which only goes to the mail server ----
  let reading: Promise<void> | undefined;
  /** The accounts added in the app are open too. Everything that comes from outside waits for this. */
  const ready = () => (reading ??= (async () => {
    const list = [...await store.list<Config>("account:")].map(([k, cfg]) => [Number(k.slice(8)), cfg] as const);
    for (const [a, cfg] of list.sort(([x], [y]) => x - y)) open(a, mailbox(a, cfg), cfg);
  })().catch(e => { reading = undefined; throw e; }));
  const changing = queue(); // one change to the accounts at a time: tapped twice, the second finds what the first did
  const sameAddress = (email: string) => [...accounts].filter(([, m]) => m.email.toLowerCase() == email.toLowerCase()).map(([a]) => a);

  // Adds an account, once the mail server has let it in. An address added before gets the new password, or Google's token.
  const add = (b: any) => admit(String(b?.email || "").trim(), had => accountTyped(b, had));
  async function addGoogle(b: any) {
    const x = await google.finish(b), had = await store.get<Config>(`account:${sameAddress(x.email)[0]}`);
    return admit(x.email, had => accountGoogle(x, had)).catch(async e => {
      if (!had?.GOOGLE) await google.revoke(x.refresh); // it won't be used, so it doesn't stay open either
      throw e;
    });
  }
  async function admit(email: string, settings: (had?: Config) => Config) {
    const [was] = sameAddress(email);
    if (was < ADDED) throw fail(400, "This account is in minimail already, set on the server");
    const had = was ? await store.get<Config>(`account:${was}`) : undefined, cfg = settings(had);
    const a = was || Math.max(ADDED, (await store.get<number>("account-next")) || 0), mb = mailbox(a, cfg);
    await mb.check();
    if (!was) await store.put("account-next", a + 1);
    await store.put(`account:${a}`, cfg);
    open(a, mb, cfg);
    if (had?.GOOGLE && !cfg.GOOGLE) await google.revoke(had.GOOGLE);
    await soon(); // from now on: new mail is what comes after this look
    tell({ type: "accounts" });
    return { ok: true, a, email: mb.email, again: !!was };
  }
  // Removes one, with everything kept about it here. Its mail stays where it is, and what was snoozed goes back to the
  // Inbox now, as nothing would bring it back later (left: how many messages couldn't, with the mailbox out of reach).
  async function remove(a: number) {
    const mb = accounts.get(a);
    if (!mb) return { ok: true, left: 0 }; // removed already
    if (a < ADDED) throw fail(400, "This account is set on the server, so it's removed there");
    let left = 0;
    for (const j of await jobs()) {
      if (j.a != a) continue;
      if (j.kind == "unsnooze" && (left || !(await within(20_000, mb.unsnooze(j.folder, j.moved)).then(() => true, e => (console.error("unsnooze:", e.message), false))))) left += j.moved.length;
      await dropJob(j);
    }
    const cfg = await store.get<Config>(`account:${a}`);
    if (cfg?.GOOGLE) await google.revoke(cfg.GOOGLE);
    await touched(a);
    if (sameAddress(mb.email).length == 1) await rules.forget(a); // kept by address: the settings may have it too
    for (const k of [`rescue:${a}`, `rescue:${a}:ours`, `check:top:${a}`, `account:${a}`]) await store.delete(k);
    unwatch(a); accounts.delete(a); calendars.delete(a);
    tell({ type: "accounts" });
    return { ok: true, left };
  }

  /** Checks the sign-in: a Response to send right away, or who is asking. */
  const gate = async (req: Request, { ip = "" } = {}) => { await ready(); return auth.gate(req, { ip, trustLoopback: opts.trustLoopback }); };
  /** Signs the request in, then answers it. /api/live is answered by the host (it needs a WebSocket). */
  async function fetch(req: Request, { ip = "" } = {}) {
    const who = await gate(req, { ip });
    return who instanceof Response ? who : handle(req, who);
  }
  return { fetch, gate, wake, live, ready, accounts };
}
export type App = ReturnType<typeof createApp>;
