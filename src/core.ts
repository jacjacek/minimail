// The mailbox: everything minimail does with IMAP and SMTP, shared by the Bun server and the Worker.
import { Buffer } from "node:buffer";
import net from "node:net";
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

export type Config = {
  EMAIL: string; PASSWORD: string; FROM?: string; ALIASES?: string;
  IMAP_HOST?: string; IMAP_PORT?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_DEBUG?: string;
};
export type Item = { f: string; uid: number };
export type Ref = Item & { i: number }; // an attachment of a stored message
export type Upload = { name: string; type: string; data: Uint8Array };
export type Draft = {
  to?: string; cc?: string; bcc?: string; subject?: string; text?: string;
  inReplyTo?: string; references?: string; mid?: string; draft?: number; atts?: Ref[];
};
type Addr = { name?: string; address?: string };
type Summary = Item & {
  mid: string; irt: string; refs: string[]; from?: Addr; to: Addr[]; cc: Addr[];
  subject: string; date: string; seen: boolean; flagged: boolean; draft: boolean; att: boolean;
};

const QUERY = { envelope: true, flags: true, bodyStructure: true, internalDate: true, headers: ["references"] };
const PREFIX = /^\s*((re|fwd?|aw|wg|sv|vs|odp|tr|r)(\[\d+\])?\s*:\s*)+/i;
const ids = (s?: string) => s?.match(/<[^<>\s]+>/g) || [];
const hasAttachment = (n: any): boolean => n?.disposition == "attachment" || (n?.childNodes || []).some(hasAttachment);
const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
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

export function createMailbox(cfg: Config, { idleMs = 10 * 60_000 } = {}) {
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
  let conn: Promise<ImapFlow> | undefined, idle: ReturnType<typeof setTimeout> | undefined;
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
  async function box<T>(path: string, fn: (c: ImapFlow) => Promise<T>) {
    const c = await client(), lock = await c.getMailboxLock(path);
    try { return await fn(c); } finally { lock.release(); }
  }

  // ---- folders ----
  let folderCache: { path: string; name: string; use: string | null; unseen: number }[] = [];
  async function folders() {
    const list = await (await client()).list({ statusQuery: { unseen: true } });
    return (folderCache = list
      .filter(f => !f.flags.has("\\Noselect") && f.path != "Notes") // Notes = iCloud notes, not mail
      .map(f => ({ path: f.path, name: f.name, use: f.path == "INBOX" ? "\\Inbox" : f.specialUse || null, unseen: f.status?.unseen || 0 })));
  }
  async function special(use: string, create?: string) {
    const found = (folderCache.length ? folderCache : await folders()).find(f => f.use == use)?.path;
    if (found || !create) return found;
    await (await client()).mailboxCreate(create).catch(() => {});
    folderCache = [];
    return create;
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
  // The newest n messages in a folder, or the newest n search results.
  const recent = (f: string, n: number, q = "") => box(f, async c => {
    const exists = (c.mailbox as any).exists as number;
    const range = q
      ? ((await c.search({ or: [{ subject: q }, { from: q }, { to: q }, { body: q }] }, { uid: true })) || []).slice(-n)
      : exists ? `${Math.max(1, exists - n + 1)}:*` : [];
    const out: Summary[] = [];
    if (!range.length) return out;
    for await (const m of c.fetch(range as any, QUERY as any, { uid: !!q })) out.push(summary(f, m));
    return out;
  });

  async function threads(f: string, q = "") {
    const [inbox, sent, drafts, trash, junk] = await Promise.all(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk"].map(u => special(u)));
    const own = await recent(f, 150, q);
    if (f == drafts) return own.sort(byDateDesc).map(m => toThread([m], () => true));
    // Your replies live in Sent (and replies to you in the Inbox), so read the other side too to complete conversations.
    const context = f == sent ? inbox : [trash, junk].includes(f) ? undefined : sent;
    const extra = context && context != f ? await contextOf(context) : [];
    const ownMids = new Set(own.map(m => m.mid).filter(Boolean));
    const all = [...own, ...extra.filter(m => !m.mid || !ownMids.has(m.mid))];
    return group(all).filter(g => g.some(m => m.f == f)).map(g => toThread(g, m => m.f == f)).sort(byDateDesc).slice(0, 100);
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
  const key = (m: Summary) => m.mid || `${m.f}:${m.uid}`;
  const mine = (a?: Addr) => !!a?.address && me.includes(a.address.toLowerCase());

  // Conversations: messages that reference each other (Message-ID, In-Reply-To, References),
  // plus replies ("Re: …") whose original is missing but whose subject matches.
  function group(msgs: Summary[]) {
    const parent = new Map<string, string>();
    const root = (x: string): string => { const p = parent.get(x); if (!p || p == x) return x; const r = root(p); parent.set(x, r); return r; };
    const join = (a: string, b: string) => { const ra = root(a), rb = root(b); if (ra != rb) parent.set(rb, ra); };
    for (const m of msgs) for (const id of [m.irt, ...m.refs]) if (id) join(key(m), id);
    const bySubject = new Map<string, string>();
    for (const m of [...msgs].sort((a, b) => a.date.localeCompare(b.date))) {
      const s = m.subject.replace(PREFIX, "").trim().toLowerCase();
      if (s.length < 4) continue;
      const seen = bySubject.get(s);
      if (seen && PREFIX.test(m.subject) && !m.irt) join(seen, key(m));
      else if (!seen) bySubject.set(s, key(m));
    }
    const groups = new Map<string, Summary[]>();
    for (const m of msgs) { const r = root(key(m)); groups.set(r, [...(groups.get(r) || []), m]); }
    return [...groups.values()];
  }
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
      msgs: g.map(({ refs, irt, ...m }) => ({ ...m, here: here(m), mine: mine(m.from) })),
    };
  }

  // ---- full messages ----
  const parsedCache = new Map<string, ParsedMail>(); // small: the last few opened messages
  async function parsed(f: string, uid: number, markSeen = false) {
    const k = `${f}:${uid}`;
    let mail = parsedCache.get(k);
    if (!mail) {
      const m = await box(f, c => c.fetchOne(String(uid), { source: true }, { uid: true }));
      if (!m || !m.source) throw fail(404, "Message not found");
      mail = await simpleParser(m.source);
      parsedCache.set(k, mail);
      if (parsedCache.size > 8) parsedCache.delete(parsedCache.keys().next().value!);
    }
    if (markSeen) await box(f, c => c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }));
    return mail;
  }
  const addrs = (x: any): Addr[] => (x ? [].concat(x).flatMap((v: any) => v.value) : []);
  async function message(f: string, uid: number) {
    const mail = await parsed(f, uid, true);
    let html = mail.html || "";
    for (const a of mail.attachments) if (a.cid) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
    return {
      f, uid, subject: mail.subject || "", date: mail.date, html, text: mail.text || "",
      from: addrs(mail.from)[0], replyTo: addrs(mail.replyTo)[0], to: addrs(mail.to), cc: addrs(mail.cc), bcc: addrs(mail.bcc),
      mid: mail.messageId || "", inReplyTo: mail.inReplyTo || "", references: [].concat((mail.references as any) || []),
      attachments: mail.attachments
        .map((a, i) => ({ i, name: a.filename || `attachment-${i + 1}`, size: a.size, type: a.contentType, inline: !!a.cid && !a.filename }))
        .filter(a => !a.inline),
    };
  }
  async function attachment({ f, uid, i }: Ref) {
    const a = (await parsed(f, uid)).attachments[i];
    if (!a) throw fail(404, "Attachment not found");
    return { name: a.filename || `attachment-${i + 1}`, type: a.contentType || "application/octet-stream", content: a.content };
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
      for (const uid of uids) parsedCache.delete(`${f}:${uid}`);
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
    return { mail, mid, raw: await new MailComposer(mail as any).compile().build() };
  }
  async function saveDraft(d: Draft, uploads: Upload[] = []) {
    const folder = (await special("\\Drafts", "Drafts"))!;
    const { mail, mid, raw } = await build(d, uploads);
    const res: any = await (await client()).append(folder, raw, ["\\Draft", "\\Seen"]);
    let uid: number | undefined = res?.uid;
    if (!uid) uid = ((await box(folder, c => c.search({ header: { "message-id": mid } }, { uid: true }))) || []).at(-1);
    if (d.draft && d.draft != uid) await discard(d.draft);
    if (!uid) throw fail(500, "Draft saved, but the server didn't say where");
    return { f: folder, uid, mid, atts: mail.attachments.map((a, i) => ({ f: folder, uid: uid!, i, name: a.filename, size: a.content.length })) };
  }
  async function discard(uid: number) {
    const folder = await special("\\Drafts");
    if (folder) await box(folder, c => c.messageDelete(String(uid), { uid: true })).catch(() => {});
    if (folder) parsedCache.delete(`${folder}:${uid}`);
    return { ok: true };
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
      if (sent) await client().then(c => c.append(sent, raw, ["\\Seen"])).catch((e: Error) => console.error("sent copy:", e.message));
      stage = "removing the draft";
      if (d.draft) await discard(d.draft);
      return { ok: true };
    } catch (e: any) {
      if (cfg.SMTP_DEBUG) e.trace = [`stage: ${stage}`, ...smtpTrace, `code=${e.code} command=${e.command}`, ...String(e.stack).split("\n").slice(0, 8)];
      throw e;
    }
  }

  return { me, folders, threads, message, attachment, act, saveDraft, discard, send };
}
export type Mailbox = ReturnType<typeof createMailbox>;
