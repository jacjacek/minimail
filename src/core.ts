// The mailbox: everything minimail does with IMAP and SMTP, shared by the Bun server and the Worker.
import { Buffer } from "node:buffer";
import net from "node:net";
import iconv from "iconv-lite";
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { isFormatted, toHtml, toPlain } from "./format";
import { readInvite, replyIcs } from "./ics";
import { parseQuery } from "./search";

export type Config = {
  EMAIL: string; PASSWORD: string; FROM?: string; ALIASES?: string; NAME?: string; MAX_ATTACHMENTS_MB?: string;
  IMAP_HOST?: string; IMAP_PORT?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_DEBUG?: string;
};
export type Item = { f: string; uid: number };
export type Ref = Item & { i: number }; // an attachment of a stored message
export type Upload = { name: string; type: string; data: Uint8Array };
export type Draft = {
  from?: string; to?: string; cc?: string; bcc?: string; subject?: string; text?: string;
  inReplyTo?: string; references?: string; mid?: string; draft?: number; atts?: Ref[];
};
export type Addr = { name?: string; address?: string };
type TextPart = { part: string; type: string; enc: string; charset: string };
export type Summary = Item & {
  mid: string; irt: string; refs: string[]; from?: Addr; to: Addr[]; cc: Addr[]; tp?: TextPart;
  subject: string; date: string; seen: boolean; flagged: boolean; draft: boolean; att: boolean;
};

const QUERY = { envelope: true, flags: true, bodyStructure: true, internalDate: true, headers: ["references"] };
const PREFIX = /^\s*((re|fwd?|aw|wg|sv|vs|odp|tr|r)(\[\d+\])?\s*:\s*)+/i;
// Images and PDFs may open in the browser; anything else is always a download.
export const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"];
const ids = (s?: string) => s?.match(/<[^<>\s]+>/g) || [];
const hasAttachment = (n: any): boolean => n?.disposition == "attachment" || (n?.childNodes || []).some(hasAttachment);
const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
export const SNOOZED = "Snoozed";
// Errors that mean the IMAP connection is gone (not that the server refused the command): worth one retry.
const DROPPED = new Set(["NoConnection", "EConnectionClosed", "StateLogout", "ClosedAfterConnectText", "ClosedAfterConnectTLS", "ECONNRESET", "EPIPE", "ENOTCONN"]);
export const dropped = (e: any) => DROPPED.has(e?.code) || /connection (closed|not available)|socket (is )?closed/i.test(String(e?.message));

// ---- conversations ----
export const key = (m: Summary) => m.mid || `${m.f}:${m.uid}`;
const others = (m: Summary, isMe: (address: string) => boolean) =>
  new Set([m.from, ...m.to, ...m.cc].map(a => a?.address?.toLowerCase()).filter((a): a is string => !!a && !isMe(a)));

// Messages that reference each other (Message-ID, In-Reply-To, References) form a conversation.
// A reply ("Re: …") whose original is missing joins by subject, but only with someone already in that
// conversation and within 60 days, so two unrelated "Re: Invoice" threads don't merge.
export function group(msgs: Summary[], isMe: (address: string) => boolean) {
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
      const a = others(last, isMe), b = others(m, isMe);
      const shared = (!a.size && !b.size) || [...b].some(x => a.has(x));
      if (shared && +new Date(m.date) - +new Date(last.date) < 60 * 864e5) join(key(last), key(m));
    }
    bySubject.set(s, m);
  }
  const groups = new Map<string, Summary[]>();
  for (const m of msgs) { const r = root(key(m)); groups.set(r, [...(groups.get(r) || []), m]); }
  return [...groups.values()];
}
const mb = (n: number) => `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB`;
function parseAddr(s: string): Addr {
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/);
  return m ? { name: m[1].trim(), address: m[2] } : { name: "", address: s.trim().replace(/^<|>$/g, "") };
}
// The first readable text part of a message, preferring plain text.
function textPart(n: any): TextPart | undefined {
  if (!n) return;
  if (n.childNodes) {
    const kids = n.childNodes.map(textPart).filter(Boolean) as TextPart[];
    return kids.find(k => k.type == "text/plain") || kids[0];
  }
  if (!/^text\/(plain|html)$/i.test(n.type || "") || n.disposition == "attachment") return;
  return { part: n.part || "1", type: n.type.toLowerCase(), enc: (n.encoding || "").toLowerCase(), charset: n.parameters?.charset || "utf-8" };
}
// The first ~200 characters of a (possibly cut-off) text part, without quoted history.
function previewOf(buf: Buffer, tp: TextPart) {
  let raw = buf;
  if (tp.enc == "base64") { const s = buf.toString("latin1").replace(/[^A-Za-z0-9+/]/g, ""); raw = Buffer.from(s.slice(0, s.length - (s.length % 4)), "base64"); }
  if (tp.enc == "quoted-printable") {
    const s = buf.toString("latin1").replace(/=\r?\n/g, "").replace(/=[0-9a-f]?$/i, "");
    raw = Buffer.from(s.replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1");
  }
  let t = iconv.decode(raw, iconv.encodingExists(tp.charset) ? tp.charset : "utf-8");
  if (tp.type == "text/html") {
    t = t.replace(/<(head|style|script|title)[^>]*>[\s\S]*?(<\/\1>|$)/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]*>?/g, " ")
      .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
  }
  const lines = t.split(/\r?\n/), keep: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l) || /^-- ?$/.test(l)) break; // quoted history or the signature
    if (/^(on|w dniu|am|le|el) .{6,}(wrote|napisał\(a\)|napisał|schrieb|a écrit|escribió):\s*$/i.test(l.trim())) break;
    keep.push(l);
  }
  return keep.join(" ").replace(/[\s‌­͏]+/g, " ").trim().slice(0, 200);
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

// Somewhere to keep previews between restarts (the Durable Object's storage); without it they live in memory only.
export type PreviewStore = { get(keys: string[]): Promise<Map<string, string>>; put(entries: [string, string][]): Promise<void> };

export function createMailbox(cfg: Config, { idleMs = 10 * 60_000, cacheBytes = 64 * 2 ** 20, keep }: { idleMs?: number; cacheBytes?: number; keep?: PreviewStore } = {}) {
  if (!cfg.EMAIL || !cfg.PASSWORD) throw fail(500, "EMAIL and PASSWORD must be set");
  const auth = { user: cfg.EMAIL, pass: cfg.PASSWORD };
  const imapPort = Number(cfg.IMAP_PORT || 993), smtpPort = Number(cfg.SMTP_PORT || 587);
  const limit = Number(cfg.MAX_ATTACHMENTS_MB || 20) * 1048576;
  // The addresses you send from: FROM first, then ALIASES (which take FROM's name unless they bring their own).
  const primary = parseAddr(cfg.FROM || cfg.EMAIL);
  const identities: { name: string; address: string }[] = [];
  for (const a of [primary, ...(cfg.ALIASES || "").split(",").filter(s => s.trim()).map(parseAddr)])
    if (a.address && !identities.some(x => x.address.toLowerCase() == a.address!.toLowerCase())) identities.push({ name: a.name || primary.name || "", address: a.address });
  const meSet = new Set([cfg.EMAIL, ...identities.map(a => a.address)].map(s => s.toLowerCase()));
  const mine = (a?: Addr) => !!a?.address && meSet.has(a.address.toLowerCase());
  const isMe = (address: string) => meSet.has(address.toLowerCase());
  const identity = (address?: string) => identities.find(a => a.address.toLowerCase() == (address || "").toLowerCase());
  const domainOf = (address: string) => (address.match(/@([^>\s]+)/)?.[1] || "minimail.local").toLowerCase();
  const domain = domainOf(identities[0].address);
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
    const use = ({ inbox: "\\Inbox", sent: "\\Sent", drafts: "\\Drafts", archive: "\\Archive", trash: "\\Trash", spam: "\\Junk", junk: "\\Junk" } as Record<string, string>)[n];
    const hit = (use && list.find(f => f.use == use)) || list.find(f => f.name.toLowerCase() == n || f.path.toLowerCase() == n);
    if (!hit) throw fail(400, `No folder called "${name}"`);
    return hit.path;
  }

  // ---- summaries and threads ----
  function summary(f: string, m: any): Summary {
    const e = m.envelope || {};
    return {
      f, uid: m.uid, mid: e.messageId || "", irt: ids(e.inReplyTo)[0] || "", refs: ids(m.headers?.toString()),
      from: e.from?.[0], to: e.to || [], cc: e.cc || [], subject: e.subject || "", tp: textPart(m.bodyStructure),
      date: new Date(m.internalDate || e.date || 0).toISOString(),
      seen: m.flags?.has("\\Seen"), flagged: m.flags?.has("\\Flagged"), draft: m.flags?.has("\\Draft"), att: hasAttachment(m.bodyStructure),
    };
  }
  // The newest n messages in a folder, or the newest n that match a search (src/search.ts); `more` says whether older ones exist.
  type Filter = { criteria: Record<string, any> | null; att?: boolean };
  const recent = (f: string, n: number, q: Filter = { criteria: null }, query: object = QUERY) => box(f, async c => {
    validity.set(f, String((c.mailbox as any).uidValidity));
    const exists = (c.mailbox as any).exists as number, wide = q.att ? 4 * n : n; // with attachments only: look further back
    const found = q.criteria ? (await c.search(q.criteria, { uid: true })) || [] : [];
    const range = q.criteria ? found.slice(-wide) : exists ? `${Math.max(1, exists - n + 1)}:*` : [];
    let list: Summary[] = [];
    if (range.length) for await (const m of c.fetch(range as any, query as any, { uid: !!q.criteria })) list.push(summary(f, m));
    if (q.att) list = list.filter(m => m.att).sort((a, b) => b.uid - a.uid).slice(0, n);
    return { list, more: q.criteria ? found.length > wide : exists > n };
  });

  // wait = false: answer at once, with the previews fetched so far, and fetch the rest in the background (pending: true).
  // Previews take most of a cold list's time (a fetch per text part, ~50 ms a message on iCloud).
  async function threads(f: string, q = "", n = 100, { wait = true } = {}) {
    n = Math.min(Math.max(Number(n) || 100, 20), 2000);
    const query = parseQuery(q);
    if (query.folder == "all") return everywhere(query, n, wait);
    if (query.folder) f = await folderNamed(query.folder);
    const [inbox, sent, drafts, trash, junk] = await Promise.all(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk"].map(u => special(u)));
    const { list: own, more } = await recent(f, Math.ceil(n * 1.5), query);
    let out: ReturnType<typeof toThread>[];
    if (f == drafts) out = own.sort(byDateDesc).slice(0, n).map(m => toThread([m], () => true));
    else {
      // Your replies live in Sent (and replies to you in the Inbox), so read the other side too to complete conversations.
      const context = f == sent ? inbox : [trash, junk].includes(f) ? undefined : sent;
      const extra = context && context != f ? await contextOf(context) : [];
      const ownMids = new Set(own.map(m => m.mid).filter(Boolean));
      const all = [...own, ...extra.filter(m => !m.mid || !ownMids.has(m.mid))];
      const groups = group(all, isMe).filter(g => g.some(m => m.f == f));
      out = groups.map(g => toThread(g, m => m.f == f)).sort(byDateDesc);
      out = out.slice(0, n);
    }
    return { ...(await withPreviews(out, wait)), more: more || out.length >= n };
  }
  // "in:all": the same search in every folder except Drafts, Trash and Spam, newest conversations first.
  async function everywhere(query: Filter, n: number, wait: boolean) {
    if (!query.criteria) throw fail(400, "Add something to search for");
    const skip = ["\\Drafts", "\\Trash", "\\Junk"];
    const list = (folderCache.length ? folderCache : await folders()).filter(x => !skip.includes(x.use || ""));
    const found: Summary[] = [];
    for (const x of list) found.push(...(await recent(x.path, 60, query).then(r => r.list, () => [] as Summary[])));
    const out = group(found, isMe).map(g => toThread(g, () => true)).sort(byDateDesc).slice(0, n);
    return { ...(await withPreviews(out, wait)), more: false };
  }
  // The other side of conversations changes rarely; keep it for 90 s (any change through minimail clears it).
  const contextCache = new Map<string, { at: number; data: Promise<Summary[]> }>();
  function contextOf(f: string) {
    const hit = contextCache.get(f);
    if (hit && Date.now() - hit.at < 90_000) return hit.data;
    const data = recent(f, 200).then(r => r.list, () => [] as Summary[]);
    contextCache.set(f, { at: Date.now(), data });
    return data;
  }
  // Previews never change, so each one is fetched once (the first few KB of the text part) and kept: by Message-ID,
  // so a message keeps its preview when it moves to another folder, and in `keep` too, so it survives a restart.
  // Without a Message-ID: by folder and UID (in `keep` also by account and UIDVALIDITY, which changes if UIDs get reused).
  // A draft changes under the same Message-ID, so drafts are kept in memory only.
  const previewCache = new Map<string, string>(), validity = new Map<string, string>();
  const pkey = (m: Summary) => m.mid && !m.draft ? m.mid : `${m.f}:${m.uid}`;
  const skey = (m: Summary) => m.draft ? undefined : m.mid || (validity.has(m.f) ? `${cfg.EMAIL}\n${m.f}\n${validity.get(m.f)}\n${m.uid}` : undefined);
  const missing = (m: Summary) => !!m.tp && !previewCache.has(pkey(m));
  async function restore(msgs: Summary[]) {
    const want = new Map<string, Summary>();
    for (const m of msgs) { const k = missing(m) && skey(m); if (k) want.set(k, m); }
    if (!keep || !want.size) return;
    try { for (const [k, v] of await keep.get([...want.keys()])) previewCache.set(pkey(want.get(k)!), v); }
    catch (e: any) { console.error("previews:", e.message); }
  }
  // One run at a time, so a list asked for while previews download doesn't fetch them twice.
  let previewing: Promise<unknown> = Promise.resolve();
  function previews(msgs: Summary[]) {
    const run = previewing.then(() => fetchPreviews(msgs.filter(missing)));
    previewing = run.catch(e => console.error("previews:", e.message));
    return run;
  }
  // wait: everything. Otherwise: what's there, while the rest downloads; the top of the list (what's on screen) first, so
  // asking again once that's in (the page does, with ?wait=0 again) shows it while the rest still downloads.
  async function withPreviews(out: ReturnType<typeof toThread>[], wait: boolean) {
    const lasts = out.map(t => t.last);
    await restore(lasts);
    if (wait) await previews(lasts);
    else if (lasts.some(missing)) {
      await previewing; // a run started by the previous request
      const top = lasts.slice(0, 25).some(missing) ? lasts.slice(0, 25) : lasts;
      if (lasts.some(missing)) previews(top).catch(() => {});
    }
    // preview: null while it's still being fetched, "" when there is none
    const list = out.map(({ last, ...t }) => ({ ...t, preview: missing(last) ? null : previewCache.get(pkey(last)) || "" }));
    return lasts.some(missing) ? { list, pending: true } : { list };
  }
  async function fetchPreviews(msgs: Summary[]) {
    const todo = new Map<string, Summary[]>(); // folder + part + type → messages
    for (const m of [...msgs].sort((a, b) => a.f.localeCompare(b.f))) { // folder by folder: each switch costs a SELECT
      const k = JSON.stringify([m.f, m.tp!.part, m.tp!.type]);
      todo.set(k, [...(todo.get(k) || []), m]);
    }
    for (const [k, list] of todo) {
      const [f, part, type] = JSON.parse(k);
      const byUid = new Map(list.map(m => [m.uid, m])), got: [string, string][] = [];
      await box(f, async c => {
        for await (const r of c.fetch(list.map(m => m.uid).join(","), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: type == "text/html" ? 6000 : 1200 }] }, { uid: true })) {
          const m = byUid.get(r.uid), buf = r.bodyParts?.values().next().value;
          if (!m || !buf) continue;
          const text = previewOf(buf, m.tp!);
          previewCache.set(pkey(m), text);
          const k = skey(m);
          if (k) got.push([k, text]);
        }
      }).catch(e => console.error("previews:", e.message));
      if (keep && got.length) await keep.put(got).catch(e => console.error("previews:", e.message));
    }
    while (previewCache.size > 5000) previewCache.delete(previewCache.keys().next().value!);
  }
  const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);

  function toThread(g: Summary[], here: (m: Item) => boolean) {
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
      people, count: g.length, last: g.at(-1)!,
      msgs: g.map(({ refs, irt, tp, ...m }) => ({ ...m, here: here(m), mine: mine(m.from) })),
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
    const source = await raw(f, uid);
    const mail = await simpleParser(source), bytes = source.length * 2; // source + decoded parts, roughly
    if (bytes <= cacheBytes / 2) {
      parsedCache.set(k, { mail, bytes });
      cachedBytes += bytes;
      while (cachedBytes > cacheBytes) uncache(parsedCache.keys().next().value!);
    }
    return mail;
  }
  async function raw(f: string, uid: number) {
    const m = await box(f, c => c.fetchOne(String(uid), { source: true }, { uid: true }));
    if (!m || !m.source) throw fail(404, "Message not found");
    return m.source;
  }
  const header = (mail: ParsedMail, k: string) => mail.headerLines.find(h => h.key == k)?.line.replace(/^[^:]*:\s*/, "").replace(/\r?\n[ \t]+/g, " ") || "";
  function unsubscribeOf(mail: ParsedMail) {
    const urls = (header(mail, "list-unsubscribe").match(/<[^<>]+>/g) || []).map(s => s.slice(1, -1).trim());
    const url = urls.find(u => /^https?:\/\//i.test(u)), mailto = urls.find(u => /^mailto:/i.test(u));
    if (!url && !mailto) return null;
    return { url, mailto, oneClick: !!url?.startsWith("https:") && /list-unsubscribe=one-click/i.test(header(mail, "list-unsubscribe-post")) };
  }
  const isInvite = (a: { contentType?: string; filename?: string }) => a.contentType == "text/calendar" || /\.ics$/i.test(a.filename || "");
  const addrs = (x: any): Addr[] => (x ? [].concat(x).flatMap((v: any) => v.value) : []);
  // Reading doesn't change anything; the page marks a message read with act("seen").
  async function message(f: string, uid: number) {
    const mail = await parsed(f, uid);
    let html = mail.html || "";
    for (const a of mail.attachments) if (a.cid) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
    const tag = (a: Addr) => ({ ...a, me: mine(a) });
    const from = addrs(mail.from)[0], to = addrs(mail.to), cc = addrs(mail.cc), bcc = addrs(mail.bcc);
    // The address this came to, so a reply goes out from it: a recipient that is one of yours, or the Delivered-To header.
    const delivered = ["delivered-to", "x-original-to"].map(k => header(mail, k)).join(" ").match(/[^\s<>,;]+@[^\s<>,;]+/g) || [];
    const as = identity(mine(from) ? from.address : [...to, ...cc, ...bcc].find(a => identity(a.address))?.address || delivered.find(a => identity(a)))?.address;
    const cal = mail.attachments.findIndex(isInvite);
    const invite = cal >= 0 ? readInvite(mail.attachments[cal].content.toString("utf8")) : undefined;
    return {
      f, uid, subject: mail.subject || "", date: mail.date, html, text: mail.text || "", as,
      from: from && tag(from), replyTo: addrs(mail.replyTo)[0], to: to.map(tag), cc: cc.map(tag), bcc: bcc.map(tag),
      mid: mail.messageId || "", inReplyTo: mail.inReplyTo || "", references: [].concat((mail.references as any) || []),
      unsubscribe: unsubscribeOf(mail),
      invite: invite && { ...invite, i: cal, organizer: invite.organizer && { ...invite.organizer, me: mine(invite.organizer) } },
      attachments: mail.attachments
        .map((a, i) => ({ i, name: a.filename || (isInvite(a) ? "invite.ics" : `attachment-${i + 1}`), size: a.size, type: a.contentType, view: VIEWABLE.includes(a.contentType), inline: !!a.cid && !a.filename }))
        .filter(a => !a.inline),
    };
  }
  async function attachment({ f, uid, i }: Ref) {
    const a = (await parsed(f, uid)).attachments[i];
    if (!a) throw fail(404, "Attachment not found");
    return { name: a.filename || `attachment-${i + 1}`, type: a.contentType || "application/octet-stream", content: a.content };
  }

  // ---- actions on messages ----
  // Moves answer with where the messages went, so they can be moved back (undo).
  async function act(items: Item[], action: string, to?: string) {
    contextCache.clear();
    const byFolder = new Map<string, number[]>();
    for (const { f, uid } of items) byFolder.set(f, [...(byFolder.get(f) || []), Number(uid)]);
    const undo: { f: string; uids: number[]; to: string }[] = [];
    let gone = false;
    for (const [f, uids] of byFolder) {
      const set = uids.join(",");
      if (action == "seen") await box(f, c => c.messageFlagsAdd(set, ["\\Seen"], { uid: true }));
      else if (action == "unseen") await box(f, c => c.messageFlagsRemove(set, ["\\Seen"], { uid: true }));
      else if (action == "star") await box(f, c => c.messageFlagsAdd(set, ["\\Flagged"], { uid: true }));
      else if (action == "unstar") await box(f, c => c.messageFlagsRemove(set, ["\\Flagged"], { uid: true }));
      else {
        const dest = action == "archive" ? await special("\\Archive", "Archive")
          : action == "trash" ? await special("\\Trash")
          : action == "spam" ? await special("\\Junk", "Junk")
          : action == "notspam" ? "INBOX"
          : action == "move" ? (await folders()).find(x => x.path == to)?.path
          : (() => { throw fail(400, `Unknown action: ${action}`); })();
        if (action == "move" && !dest) throw fail(400, "No such folder");
        if (dest == f && action != "trash") continue;
        if (!dest || dest == f) { await box(f, c => c.messageDelete(set, { uid: true })); gone = true; } // already in Trash: delete for good
        else {
          const c0 = await client(), uidplus = c0.capabilities.has("UIDPLUS");
          const mids = uidplus ? [] : await box(f, async c => { const out: string[] = []; for await (const m of c.fetch(set, { envelope: true }, { uid: true })) if (m.envelope?.messageId) out.push(m.envelope.messageId); return out; });
          const res = await box(f, c => c.messageMove(set, dest, { uid: true }));
          let back = res && res.uidMap ? uids.map(u => res.uidMap!.get(u)).filter((u): u is number => !!u) : [];
          if (!back.length && mids.length) back = await box(dest, async c => (await Promise.all(mids.map(mid => c.search({ header: { "message-id": mid } }, { uid: true })))).flatMap(r => r || []));
          if (back.length) undo.push({ f: dest, uids: back, to: f });
        }
      }
      for (const uid of uids) uncache(`${f}:${uid}`);
    }
    return { ok: true, undo, gone };
  }
  async function readAll(f: string) {
    contextCache.clear();
    await box(f, c => c.messageFlagsAdd({ seen: false }, ["\\Seen"]));
    return { ok: true };
  }

  // ---- unsubscribing: one-click (RFC 8058) is done here; other links open in the browser ----
  async function unsubscribe(f: string, uid: number) {
    const u = unsubscribeOf(await parsed(f, uid));
    if (!u?.oneClick || !u.url) throw fail(400, "This sender has no one-click unsubscribe");
    const host = new URL(u.url).hostname;
    if (/^(localhost|[\d.]+|\[.*\])$|\.(local|internal|localhost)$/i.test(host)) throw fail(400, "Refusing to contact that address");
    const r = await fetch(u.url, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click", signal: AbortSignal.timeout(10_000) });
    if (r.status >= 400) throw fail(502, `The sender answered ${r.status}`);
    return { ok: true };
  }

  // ---- addresses you write to and hear from, for suggestions while typing ----
  let contactCache: { at: number; data: Promise<{ name: string; address: string }[]> } | undefined;
  function contacts() {
    if (contactCache && Date.now() - contactCache.at < 10 * 60_000) return contactCache.data;
    const data = (async () => {
      const [inbox, sent] = await Promise.all([special("\\Inbox"), special("\\Sent")]);
      const q = { envelope: true };
      const [s, r] = await Promise.all([sent ? recent(sent, 600, undefined, q) : { list: [] }, inbox ? recent(inbox, 600, undefined, q) : { list: [] }]);
      const seen = new Map<string, { name: string; address: string; n: number }>();
      const add = (a: Addr, w: number) => {
        if (!a?.address || mine(a) || /no-?reply|do-?not-?reply|mailer-daemon|bounce/i.test(a.address)) return;
        const k = a.address.toLowerCase(), hit = seen.get(k) || { name: "", address: a.address, n: 0 };
        hit.n += w; hit.name ||= a.name || "";
        seen.set(k, hit);
      };
      for (const m of s.list) for (const a of [...m.to, ...m.cc]) add(a, 3);
      for (const m of r.list) add(m.from!, 1);
      return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 800).map(({ name, address }) => ({ name, address }));
    })();
    data.catch(() => (contactCache = undefined));
    contactCache = { at: Date.now(), data };
    return data;
  }

  // ---- writing: drafts live in the Drafts folder, attachments travel by reference ----
  async function build(d: Draft, uploads: Upload[] = [], forSending = false) {
    const attachments = [];
    for (const r of d.atts || []) {
      const a = await attachment(r);
      attachments.push({ filename: a.name, contentType: a.type, content: a.content });
    }
    for (const u of uploads) attachments.push({ filename: u.name, contentType: u.type || undefined, content: Buffer.from(u.data) });
    const total = attachments.reduce((s, a) => s + a.content.length, 0);
    if (total > limit) throw fail(413, `Attachments can be up to ${mb(limit)} in total. These come to ${mb(total)}.`);
    const sender = d.from ? identity(d.from) : identities[0];
    if (!sender) throw fail(400, `You can't send from ${d.from}`);
    const mid = d.mid || `<${crypto.randomUUID()}@${domainOf(sender.address)}>`;
    // Drafts keep the formatting marks as typed, so they can be edited again; sent mail gets a clean plain part.
    const text = d.text || "", html = isFormatted(text) ? toHtml(text) : undefined;
    const mail = {
      from: sender.name ? { name: sender.name, address: sender.address } : sender.address,
      to: d.to || undefined, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject || "",
      text: forSending && html ? toPlain(text) : text, html,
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
      from: m.from?.address, to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject, text: m.text, mid: m.mid, draft: uid,
      inReplyTo: m.inReplyTo, references: m.references.join(" "), atts: m.attachments.map(a => ({ f: folder, uid, i: a.i })),
    };
  }
  async function deliver(mail: object, raw?: Buffer) {
    smtpTrace.length = 0;
    await smtp.sendMail(mail as any);
    contextCache.clear(); contactCache = undefined;
    const sent = await special("\\Sent");
    if (sent && raw) await withClient(c => c.append(sent, raw, ["\\Seen"])).catch((e: Error) => console.error("sent copy:", e.message));
  }
  async function send(d: Draft) {
    if (!d.to && !d.cc && !d.bcc) throw fail(400, "Add a recipient");
    let stage = "building the message";
    try {
      const { mail, raw } = await build(d, [], true);
      stage = "sending over SMTP";
      await deliver(mail, raw);
      stage = "removing the draft";
      if (d.draft) await discard(d.draft);
      return { ok: true };
    } catch (e: any) {
      if (cfg.SMTP_DEBUG) e.trace = [`stage: ${stage}`, ...smtpTrace, `code=${e.code} command=${e.command}`, ...String(e.stack).split("\n").slice(0, 8)];
      throw e;
    }
  }
  // ---- answering a calendar invitation ----
  async function rsvp({ f, uid, i }: Ref, accept: boolean) {
    const ics = (await attachment({ f, uid, i })).content.toString("utf8");
    const inv = readInvite(ics);
    if (!inv?.organizer?.address) throw fail(400, "This invitation has no organizer to answer");
    const att = inv.attendees.find(a => mine(a)), sender = identity(att?.address) || identities[0];
    const me = { name: att?.name || sender.name, address: att?.address || sender.address };
    const word = accept ? "Accepted" : "Declined";
    await deliver({
      from: sender.name ? { name: sender.name, address: sender.address } : sender.address, to: inv.organizer.address,
      subject: `${word}: ${inv.summary}`, text: `${me.name || me.address} has ${word.toLowerCase()} the invitation: ${inv.summary}`,
      icalEvent: { method: "REPLY", content: replyIcs(ics, me, accept) },
    });
    return { ok: true };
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
    identities, limit, name: cfg.NAME || cfg.EMAIL, email: cfg.EMAIL,
    folders, threads, message, attachment, raw, act, readAll, unsubscribe, contacts, saveDraft, discard, send, rsvp,
    draftByMid, snooze, unsnooze, unread, watch,
  };
}
export type Mailbox = ReturnType<typeof createMailbox>;
