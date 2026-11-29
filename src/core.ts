// The mailbox: everything minimail does with IMAP and SMTP, shared by the Bun server and the Worker.
import { Buffer } from "node:buffer";
import net from "node:net";
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { parseQuery } from "./search";

export type Config = {
  EMAIL: string; PASSWORD: string; FROM?: string; ALIASES?: string; NAME?: string;
  IMAP_HOST?: string; IMAP_PORT?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_DEBUG?: string;
};
export type Item = { f: string; uid: number };
export type Ref = Item & { i: number }; // an attachment of a stored message
export type Upload = { name: string; type: string; data: Uint8Array };
export type Draft = {
  to?: string; cc?: string; bcc?: string; subject?: string; text?: string;
  inReplyTo?: string; references?: string; mid?: string; draft?: number; atts?: Ref[];
};
export type Addr = { name?: string; address?: string };
export type Summary = Item & {
  mid: string; irt: string; refs: string[]; from?: Addr; to: Addr[]; cc: Addr[];
  subject: string; date: string; seen: boolean; flagged: boolean; draft: boolean; att: boolean;
};

const QUERY = { envelope: true, flags: true, bodyStructure: true, internalDate: true, headers: ["references"] };
const PREFIX = /^\s*((re|fwd?|aw|wg|sv|vs|odp|tr|r)(\[\d+\])?\s*:\s*)+/i;
const ids = (s?: string) => s?.match(/<[^<>\s]+>/g) || [];
const hasAttachment = (n: any): boolean => n?.disposition == "attachment" || (n?.childNodes || []).some(hasAttachment);
const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const attName = (a: { filename?: string }, i: number) => a.filename || `attachment-${i + 1}`;
export const SNOOZED = "Snoozed";
// Errors that mean the IMAP connection is gone (not that the server refused the command): worth one retry.
const DROPPED = new Set(["NoConnection", "EConnectionClosed", "StateLogout", "ClosedAfterConnectText", "ClosedAfterConnectTLS", "ECONNRESET", "EPIPE", "ENOTCONN"]);
export const dropped = (e: any) => DROPPED.has(e?.code) || /connection (closed|not available)|socket (is )?closed/i.test(String(e?.message));

// ---- conversations ----
export const key = (m: Summary) => m.mid || `${m.f}:${m.uid}`;
const others = (m: Summary, me: string) =>
  new Set([m.from, ...m.to, ...m.cc].map(a => a?.address?.toLowerCase()).filter((a): a is string => !!a && !me.includes(a)));

// Messages that reference each other (Message-ID, In-Reply-To, References) form a conversation.
// A reply ("Re: …") whose original is missing joins by subject, but only with someone already in that
// conversation and within 60 days, so two unrelated "Re: Invoice" threads don't merge.
export function group(msgs: Summary[], me: string) {
  const parent = new Map<string, string>();
  const root = (x: string): string => { const p = parent.get(x); if (!p || p == x) return x; const r = root(p); parent.set(x, r); return r; };
  const join = (a: string, b: string) => { const ra = root(a), rb = root(b); if (ra != rb) parent.set(rb, ra); };
  for (const m of msgs) for (const id of [m.irt, ...m.refs]) if (id) join(key(m), id);
  const bySubject = new Map<string, Summary>();
  for (const m of [...msgs].sort((a, b) => a.date.localeCompare(b.date))) {
    const s = m.subject.replace(PREFIX, "").trim().toLowerCase();
    if (s.length < 4) continue;
    const last = bySubject.get(s);
    if (last && PREFIX.test(m.subject) && !m.irt) {
      const a = others(last, me), b = others(m, me);
      const shared = (!a.size && !b.size) || [...b].some(x => a.has(x));
      if (shared && +new Date(m.date) - +new Date(last.date) < 60 * 864e5) join(key(last), key(m));
    }
    bySubject.set(s, m);
  }
  const groups = new Map<string, Summary[]>();
  for (const m of msgs) { const r = root(key(m)); groups.set(r, [...(groups.get(r) || []), m]); }
  return [...groups.values()];
}
// SMTP_DEBUG=1 prints the SMTP conversation (login hidden) to the console / Worker logs.
const smtpTrace: string[] = [];
const smtpLine = (lvl: string) => (_: unknown, msg: string, ...args: unknown[]) => {
  let i = 0;
  const line = `smtp ${lvl}: ` + String(msg).replace(/%s/g, () => String(args[i++])).replace(/(AUTH \w+)\s+\S+/g, "$1 [hidden]");
  console.log(line);
  smtpTrace.push(line.slice(0, 300));
  if (smtpTrace.length > 60) smtpTrace.shift();
};
const smtpLog = { info: smtpLine("info"), debug: smtpLine("debug"), error: smtpLine("error"), warn: smtpLine("warn"), trace() {}, fatal() {}, level() {} };

export function createMailbox(cfg: Config, { idleMs = 10 * 60_000, cacheBytes = 64 * 2 ** 20 } = {}) {
  if (!cfg.EMAIL || !cfg.PASSWORD) throw fail(500, "EMAIL and PASSWORD must be set");
  const auth = { user: cfg.EMAIL, pass: cfg.PASSWORD };
  const imapPort = Number(cfg.IMAP_PORT || 993), smtpPort = Number(cfg.SMTP_PORT || 587);
  const from = cfg.FROM || cfg.EMAIL;
  const me = [cfg.EMAIL, cfg.FROM, cfg.ALIASES].join(" ").toLowerCase(); // every address that is you
  const domain = (from.match(/@([^>\s]+)/)?.[1] || "minimail.local").toLowerCase();
  const smtpHost = cfg.SMTP_HOST || "smtp.mail.me.com";
  const smtp = nodemailer.createTransport({
    host: smtpHost, port: smtpPort, secure: smtpPort == 465, auth,
    name: domain, // the EHLO greeting; a real domain looks better to spam filters than a bare word
    logger: cfg.SMTP_DEBUG ? smtpLog : false,
    // Open the connection by hostname ourselves. Left alone, nodemailer resolves the host and connects to the IP,
    // and on Cloudflare Workers the TLS upgrade then checks the certificate against that IP and drops the connection.
    getSocket: (_: unknown, done: (err: Error | null, socket?: { connection: net.Socket }) => void) => {
      const s = net.connect({ host: smtpHost, port: smtpPort });
      const failed = (e: Error) => done(e);
      s.once("error", failed);
      s.once("connect", () => { s.off("error", failed); done(null, { connection: s }); });
    },
  } as any);

  // One IMAP connection, reused across requests and closed after a quiet period.
  let conn: Promise<ImapFlow> | undefined, idle: any;
  function client() {
    clearTimeout(idle);
    idle = setTimeout(() => { const p = conn; conn = undefined; p?.then(c => c.logout()).catch(() => {}); }, idleMs);
    if (conn) return conn;
    const p: Promise<ImapFlow> = (async () => {
      const c = new ImapFlow({ host: cfg.IMAP_HOST || "imap.mail.me.com", port: imapPort, secure: imapPort == 993, auth, logger: false, disableCompression: true });
      c.on("error", (e: Error) => console.error("imap:", e.message));
      c.on("close", () => { if (conn === p) conn = undefined; });
      await c.connect();
      return c;
    })();
    p.catch(() => { if (conn === p) conn = undefined; });
    return (conn = p);
  }
  // Runs fn on the connection. If the connection turns out to be gone (iCloud drops idle ones), reconnect and try once more.
  async function withClient<T>(fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    try {
      return await fn(await client());
    } catch (e) {
      if (!dropped(e)) throw e;
      const p = conn; conn = undefined; p?.then(c => c.close()).catch(() => {});
      return await fn(await client());
    }
  }
  function box<T>(path: string, fn: (c: ImapFlow) => Promise<T>) {
    return withClient(async c => {
      const lock = await c.getMailboxLock(path);
      try { return await fn(c); } finally { lock.release(); }
    });
  }

  // ---- folders ----
  let folderCache: { path: string; name: string; use: string | null; unseen: number }[] = [];
  async function folders() {
    const list = await withClient(c => c.list({ statusQuery: { unseen: true } }));
    return (folderCache = list
      .filter(f => !f.flags.has("\\Noselect") && f.path != "Notes") // Notes = iCloud notes, not mail
      .map(f => ({ path: f.path, name: f.name, use: f.path == "INBOX" ? "\\Inbox" : f.specialUse || null, unseen: f.status?.unseen || 0 })));
  }
  async function special(use: string, create?: string) {
    const found = (folderCache.length ? folderCache : await folders()).find(f => f.use == use)?.path;
    if (found || !create) return found;
    await withClient(c => c.mailboxCreate(create)).catch(() => {});
    folderCache = [];
    return create;
  }
  // A folder by name, as typed in "in:…": special names first (inbox, sent, drafts, archive, trash, spam), then any folder.
  async function folderNamed(name: string) {
    const list = folderCache.length ? folderCache : await folders(), n = name.toLowerCase();
    const use = { inbox: "\\Inbox", sent: "\\Sent", drafts: "\\Drafts", archive: "\\Archive", trash: "\\Trash", spam: "\\Junk", junk: "\\Junk" }[n];
    const hit = (use && list.find(f => f.use == use)) || list.find(f => f.name.toLowerCase() == n || f.path.toLowerCase() == n);
    if (!hit) throw fail(400, `No folder called "${name}"`);
    return hit.path;
  }

  // ---- summaries and threads ----
  function summary(f: string, m: any): Summary {
    const e = m.envelope || {};
    return {
      f, uid: m.uid, mid: e.messageId || "", irt: ids(e.inReplyTo)[0] || "", refs: ids(m.headers?.toString()),
      from: e.from?.[0], to: e.to || [], cc: e.cc || [], subject: e.subject || "",
      date: new Date(m.internalDate || e.date || 0).toISOString(),
      seen: m.flags?.has("\\Seen"), flagged: m.flags?.has("\\Flagged"), draft: m.flags?.has("\\Draft"), att: hasAttachment(m.bodyStructure),
    };
  }
  // The newest n messages in a folder, or the newest n that match a search.
  type Filter = { criteria: Record<string, any> | null; att?: boolean };
  const recent = (f: string, n: number, q: Filter = { criteria: null }) => box(f, async c => {
    const exists = (c.mailbox as any).exists as number;
    const range = q.criteria
      ? ((await c.search(q.criteria, { uid: true })) || []).slice(q.att ? -4 * n : -n) // with attachments only: look further back
      : exists ? `${Math.max(1, exists - n + 1)}:*` : [];
    const out: Summary[] = [];
    if (!range.length) return out;
    for await (const m of c.fetch(range as any, QUERY as any, { uid: !!q.criteria })) {
      const s = summary(f, m);
      if (!q.att || s.att) out.push(s);
    }
    return q.att ? out.sort((a, b) => b.uid - a.uid).slice(0, n) : out;
  });

  async function threads(f: string, q = "") {
    const query = parseQuery(q);
    if (query.folder == "all") return everywhere(query);
    if (query.folder) f = await folderNamed(query.folder);
    const [inbox, sent, drafts, trash, junk] = await Promise.all(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk"].map(u => special(u)));
    const own = await recent(f, 150, query);
    if (f == drafts) return own.sort(byDateDesc).map(m => toThread([m], () => true));
    // Your replies live in Sent (and replies to you in the Inbox), so read the other side too to complete conversations.
    const context = f == sent ? inbox : [trash, junk].includes(f) ? undefined : sent;
    const extra = context && context != f ? await contextOf(context) : [];
    const ownMids = new Set(own.map(m => m.mid).filter(Boolean));
    const all = [...own, ...extra.filter(m => !m.mid || !ownMids.has(m.mid))];
    return group(all, me).filter(g => g.some(m => m.f == f)).map(g => toThread(g, m => m.f == f)).sort(byDateDesc).slice(0, 100);
  }
  // "in:all": the same search in every folder except Drafts, Trash and Spam, newest conversations first.
  async function everywhere(query: Filter) {
    if (!query.criteria) throw fail(400, "Add something to search for");
    const skip = ["\\Drafts", "\\Trash", "\\Junk"];
    const list = (folderCache.length ? folderCache : await folders()).filter(x => !skip.includes(x.use || ""));
    const found: Summary[] = [];
    for (const x of list) found.push(...(await recent(x.path, 60, query).catch(() => [] as Summary[])));
    return group(found, me).map(g => toThread(g, () => true)).sort(byDateDesc).slice(0, 100);
  }
  // The other side of conversations changes rarely; keep it for 90 s (any change through minimail clears it).
  const contextCache = new Map<string, { at: number; data: Promise<Summary[]> }>();
  function contextOf(f: string) {
    const hit = contextCache.get(f);
    if (hit && Date.now() - hit.at < 90_000) return hit.data;
    const data = recent(f, 200).catch(() => [] as Summary[]);
    contextCache.set(f, { at: Date.now(), data });
    return data;
  }
  const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
  const mine = (a?: Addr) => !!a?.address && me.includes(a.address.toLowerCase());

  function toThread(g: Summary[], here: (m: Summary) => boolean) {
    g.sort((a, b) => a.date.localeCompare(b.date));
    const people: string[] = [];
    for (const m of g) {
      const name = mine(m.from) ? "me" : m.from?.name || m.from?.address || "";
      if (name && !people.includes(name)) people.push(name);
    }
    if (people.length > 1 && people[0] == "me") people.push(people.shift()!);
    return {
      id: key(g[0]), subject: (g[0].subject.replace(PREFIX, "") || g.at(-1)!.subject), date: g.at(-1)!.date,
      unread: g.filter(m => !m.seen).length, flagged: g.some(m => m.flagged), att: g.some(m => m.att), draft: g.some(m => m.draft),
      people, count: g.length,
      msgs: g.map(m => { const { refs, irt, ...rest } = m; return { ...rest, here: here(m), mine: mine(m.from) }; }),
    };
  }

  // ---- full messages ----
  // The last few opened messages, attachments included. Bounded by size, not count: a Durable Object has 128 MB in all.
  const parsedCache = new Map<string, { mail: ParsedMail; bytes: number }>();
  let cachedBytes = 0;
  const uncache = (k: string) => { const hit = parsedCache.get(k); if (hit) { cachedBytes -= hit.bytes; parsedCache.delete(k); } };
  async function parsed(f: string, uid: number) {
    const k = `${f}:${uid}`, hit = parsedCache.get(k);
    if (hit) { parsedCache.delete(k); parsedCache.set(k, hit); return hit.mail; } // most recently used goes last
    const m = await box(f, c => c.fetchOne(String(uid), { source: true }, { uid: true }));
    if (!m || !m.source) throw fail(404, "Message not found");
    const mail = await simpleParser(m.source), bytes = m.source.length * 2; // source + decoded parts, roughly
    if (bytes <= cacheBytes / 2) {
      parsedCache.set(k, { mail, bytes });
      cachedBytes += bytes;
      while (cachedBytes > cacheBytes) uncache(parsedCache.keys().next().value!);
    }
    return mail;
  }
  const addrs = (x: any): Addr[] => (x ? [].concat(x).flatMap((v: any) => v.value) : []);
  // Reading doesn't change anything; the page marks a message read with act("seen").
  async function message(f: string, uid: number) {
    const mail = await parsed(f, uid);
    let html = mail.html || "";
    for (const a of mail.attachments) if (a.cid) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
    return {
      f, uid, subject: mail.subject || "", date: mail.date, html, text: mail.text || "",
      from: addrs(mail.from)[0], replyTo: addrs(mail.replyTo)[0], to: addrs(mail.to), cc: addrs(mail.cc), bcc: addrs(mail.bcc),
      mid: mail.messageId || "", inReplyTo: mail.inReplyTo || "", references: [].concat((mail.references as any) || []),
      attachments: mail.attachments
        .map((a, i) => ({ i, name: attName(a, i), size: a.size, type: a.contentType, inline: !!a.cid && !a.filename }))
        .filter(a => !a.inline),
    };
  }
  async function attachment({ f, uid, i }: Ref) {
    const a = (await parsed(f, uid)).attachments[i];
    if (!a) throw fail(404, "Attachment not found");
    return { name: attName(a, i), type: a.contentType || "application/octet-stream", content: a.content };
  }

  // ---- actions on messages ----
  async function act(items: Item[], action: string) {
    contextCache.clear();
    const byFolder = new Map<string, number[]>();
    for (const { f, uid } of items) byFolder.set(f, [...(byFolder.get(f) || []), Number(uid)]);
    for (const [f, uids] of byFolder) {
      const set = uids.join(",");
      if (action == "seen") await box(f, c => c.messageFlagsAdd(set, ["\\Seen"], { uid: true }));
      else if (action == "unseen") await box(f, c => c.messageFlagsRemove(set, ["\\Seen"], { uid: true }));
      else if (action == "star") await box(f, c => c.messageFlagsAdd(set, ["\\Flagged"], { uid: true }));
      else if (action == "unstar") await box(f, c => c.messageFlagsRemove(set, ["\\Flagged"], { uid: true }));
      else if (action == "archive" || action == "trash") {
        const to = action == "archive" ? (await special("\\Archive", "Archive"))! : await special("\\Trash");
        if (action == "archive" && to == f) continue;
        if (!to || to == f) await box(f, c => c.messageDelete(set, { uid: true })); // already in Trash: delete for good
        else await box(f, c => c.messageMove(set, to, { uid: true }));
      } else throw fail(400, `Unknown action: ${action}`);
      for (const uid of uids) uncache(`${f}:${uid}`);
    }
    return { ok: true };
  }

  // ---- writing: drafts live in the Drafts folder, attachments travel by reference ----
  async function build(d: Draft, uploads: Upload[] = []) {
    const attachments = [];
    for (const r of d.atts || []) {
      const a = await attachment(r);
      attachments.push({ filename: a.name, contentType: a.type, content: a.content });
    }
    for (const u of uploads) attachments.push({ filename: u.name, contentType: u.type || undefined, content: Buffer.from(u.data) });
    const mid = d.mid || `<${crypto.randomUUID()}@${domain}>`;
    const mail = {
      from, to: d.to || undefined, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject || "", text: d.text || "",
      inReplyTo: d.inReplyTo || undefined, references: d.references || undefined, messageId: mid, date: new Date(), attachments,
    };
    const node: any = new MailComposer(mail as any).compile();
    node.keepBcc = true; // the stored copy (draft or Sent) keeps Bcc; SMTP never sends it
    return { mail, mid, raw: await node.build() as Buffer };
  }
  async function saveDraft(d: Draft, uploads: Upload[] = []) {
    const folder = (await special("\\Drafts", "Drafts"))!;
    const { mail, mid, raw } = await build(d, uploads);
    const res: any = await withClient(c => c.append(folder, raw, ["\\Draft", "\\Seen"]));
    let uid: number | undefined = res?.uid;
    if (!uid) uid = ((await box(folder, c => c.search({ header: { "message-id": mid } }, { uid: true }))) || []).at(-1);
    if (d.draft && d.draft != uid) await discard(d.draft);
    if (!uid) throw fail(500, "Draft saved, but the server didn't say where");
    return { f: folder, uid, mid, atts: mail.attachments.map((a, i) => ({ f: folder, uid: uid!, i, name: a.filename, size: a.content.length })) };
  }
  async function discard(uid: number) {
    const folder = await special("\\Drafts");
    if (folder) await box(folder, c => c.messageDelete(String(uid), { uid: true })).catch(() => {});
    if (folder) uncache(`${folder}:${uid}`);
    return { ok: true };
  }
  // A draft by its Message-ID (it keeps the same one across saves), as something send() takes.
  async function draftByMid(mid: string): Promise<Draft | undefined> {
    const folder = await special("\\Drafts");
    if (!folder || !mid) return;
    const uid = ((await box(folder, c => c.search({ header: { "message-id": mid } }, { uid: true }))) || []).at(-1);
    if (!uid) return;
    const m = await message(folder, uid);
    const list = (x: Addr[]) => x.map(a => (a.name ? `${JSON.stringify(a.name)} <${a.address}>` : a.address)).join(", ");
    return {
      to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject, text: m.text, mid: m.mid, draft: uid,
      inReplyTo: m.inReplyTo, references: m.references.join(" "), atts: m.attachments.map(a => ({ f: folder, uid, i: a.i })),
    };
  }
  async function send(d: Draft) {
    if (!d.to && !d.cc && !d.bcc) throw fail(400, "Add a recipient");
    let stage = "building the message";
    try {
      const { mail, raw } = await build(d);
      stage = "sending over SMTP";
      smtpTrace.length = 0;
      await smtp.sendMail(mail as any);
      contextCache.clear();
      stage = "saving a copy in Sent";
      const sent = await special("\\Sent");
      if (sent) await withClient(c => c.append(sent, raw, ["\\Seen"])).catch((e: Error) => console.error("sent copy:", e.message));
      stage = "removing the draft";
      if (d.draft) await discard(d.draft);
      return { ok: true };
    } catch (e: any) {
      if (cfg.SMTP_DEBUG) e.trace = [`stage: ${stage}`, ...smtpTrace, `code=${e.code} command=${e.command}`, ...String(e.stack).split("\n").slice(0, 8)];
      throw e;
    }
  }

  // ---- snoozing: messages wait in the Snoozed folder and come back to the Inbox as unread ----
  type Moved = { uid: number; mid: string };
  async function snooze(items: Item[]) {
    contextCache.clear();
    const to = (await folders()).find(x => x.path == SNOOZED)?.path || (await special("\\Snoozed", SNOOZED))!;
    const moved: Moved[] = [];
    const byFolder = new Map<string, number[]>();
    for (const { f, uid } of items) byFolder.set(f, [...(byFolder.get(f) || []), Number(uid)]);
    for (const [f, uids] of byFolder) {
      if (f == to) continue;
      await box(f, async c => {
        const mids = new Map<number, string>();
        for await (const m of c.fetch(uids.join(","), { envelope: true }, { uid: true })) mids.set(m.uid, m.envelope?.messageId || "");
        const res: any = await c.messageMove(uids.join(","), to, { uid: true });
        for (const uid of uids) moved.push({ uid: res?.uidMap?.get(uid) || 0, mid: mids.get(uid) || "" });
      });
      for (const uid of uids) uncache(`${f}:${uid}`);
    }
    return { folder: to, moved };
  }
  async function unsnooze(folder: string, list: Moved[]) {
    contextCache.clear();
    await box(folder, async c => {
      const uids = new Set<number>();
      for (const m of list) {
        let hit = m.uid ? ((await c.search({ uid: String(m.uid) }, { uid: true })) || [])[0] : undefined;
        if (!hit && m.mid) hit = ((await c.search({ header: { "message-id": m.mid } }, { uid: true })) || []).at(-1);
        if (hit) uids.add(hit);
      }
      if (!uids.size) return;
      const set = [...uids].join(",");
      await c.messageFlagsRemove(set, ["\\Seen"], { uid: true });
      await c.messageMove(set, "INBOX", { uid: true });
    });
  }

  // ---- new mail: a summary for notifications, and a second connection that waits in IMAP IDLE ----
  async function unread(after = 0, limit = 3) {
    return box("INBOX", async c => {
      const uids = ((await c.search({ seen: false }, { uid: true })) || []).sort((a, b) => a - b);
      const latest: { uid: number; from?: Addr; subject: string }[] = [];
      const last = uids.slice(-limit);
      if (last.length) for await (const m of c.fetch(last.join(","), { envelope: true }, { uid: true }))
        latest.push({ uid: m.uid, from: m.envelope?.from?.[0], subject: m.envelope?.subject || "" });
      return { count: uids.length, fresh: uids.filter(u => u > after).length, top: uids.at(-1) || 0, latest: latest.reverse() };
    });
  }

  const listeners = new Set<(kind: string) => void>();
  let watcher: ImapFlow | undefined, retry = 0, retryTimer: any, pending: any;
  const changed = (kind: string) => { clearTimeout(pending); pending = setTimeout(() => listeners.forEach(l => l(kind)), 300); };
  async function startWatcher() {
    if (watcher || !listeners.size) return;
    const c = new ImapFlow({ host: cfg.IMAP_HOST || "imap.mail.me.com", port: imapPort, secure: imapPort == 993, auth, logger: false, disableCompression: true, maxIdleTime: 5 * 60_000 });
    watcher = c;
    c.on("error", (e: Error) => console.error("imap watch:", e.message));
    c.on("exists", () => changed("exists"));
    c.on("expunge", () => changed("expunge"));
    c.on("flags", () => changed("flags"));
    c.on("close", () => {
      if (watcher !== c) return;
      watcher = undefined;
      if (listeners.size) retryTimer = setTimeout(startWatcher, Math.min(60_000, 2000 * 2 ** retry++));
    });
    try {
      await c.connect();
      await c.mailboxOpen("INBOX"); // imapflow goes into IDLE on its own while nothing else is asked
      retry = 0;
    } catch (e: any) {
      console.error("imap watch:", e.message);
      c.close();
    }
  }
  function watch(fn: (kind: string) => void) {
    listeners.add(fn);
    startWatcher();
    return () => {
      listeners.delete(fn);
      if (listeners.size) return;
      clearTimeout(retryTimer);
      const c = watcher; watcher = undefined; c?.logout().catch(() => c.close());
    };
  }

  return {
    me, name: cfg.NAME || cfg.EMAIL, email: cfg.EMAIL, folders, threads, message, attachment, act, saveDraft, discard, send,
    draftByMid, snooze, unsnooze, unread, watch,
  };
}
export type Mailbox = ReturnType<typeof createMailbox>;
