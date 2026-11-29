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

export type Config = {
  EMAIL: string; PASSWORD: string; FROM?: string; ALIASES?: string; MAX_ATTACHMENTS_MB?: string;
  IMAP_HOST?: string; IMAP_PORT?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_DEBUG?: string;
};
export type Item = { f: string; uid: number };
export type Ref = Item & { i: number }; // an attachment of a stored message
export type Upload = { name: string; type: string; data: Uint8Array };
export type Draft = {
  from?: string; to?: string; cc?: string; bcc?: string; subject?: string; text?: string;
  inReplyTo?: string; references?: string; mid?: string; draft?: number; atts?: Ref[];
};
type Addr = { name?: string; address?: string };
type TextPart = { part: string; type: string; enc: string; charset: string };
type Summary = Item & {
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

export function createMailbox(cfg: Config, { idleMs = 10 * 60_000 } = {}) {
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
      from: e.from?.[0], to: e.to || [], cc: e.cc || [], subject: e.subject || "", tp: textPart(m.bodyStructure),
      date: new Date(m.internalDate || e.date || 0).toISOString(),
      seen: m.flags?.has("\\Seen"), flagged: m.flags?.has("\\Flagged"), draft: m.flags?.has("\\Draft"), att: hasAttachment(m.bodyStructure),
    };
  }
  // The newest n messages in a folder, or the newest n search results; `more` says whether older ones exist.
  const recent = (f: string, n: number, q = "", query: object = QUERY) => box(f, async c => {
    const exists = (c.mailbox as any).exists as number;
    const found = q ? (await c.search({ or: [{ subject: q }, { from: q }, { to: q }, { body: q }] }, { uid: true })) || [] : [];
    const range = q ? found.slice(-n) : exists ? `${Math.max(1, exists - n + 1)}:*` : [];
    const list: Summary[] = [];
    if (range.length) for await (const m of c.fetch(range as any, query as any, { uid: !!q })) list.push(summary(f, m));
    return { list, more: q ? found.length > n : exists > n };
  });

  async function threads(f: string, q = "", n = 100) {
    n = Math.min(Math.max(Number(n) || 100, 20), 2000);
    const [inbox, sent, drafts, trash, junk] = await Promise.all(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk"].map(u => special(u)));
    const { list: own, more } = await recent(f, Math.ceil(n * 1.5), q);
    let out: ReturnType<typeof toThread>[];
    if (f == drafts) out = own.sort(byDateDesc).slice(0, n).map(m => toThread([m], () => true));
    else {
      // Your replies live in Sent (and replies to you in the Inbox), so read the other side too to complete conversations.
      const context = f == sent ? inbox : [trash, junk].includes(f) ? undefined : sent;
      const extra = context && context != f ? await contextOf(context) : [];
      const ownMids = new Set(own.map(m => m.mid).filter(Boolean));
      const all = [...own, ...extra.filter(m => !m.mid || !ownMids.has(m.mid))];
      const groups = group(all).filter(g => g.some(m => m.f == f));
      out = groups.map(g => toThread(g, m => m.f == f)).sort(byDateDesc);
      out = out.slice(0, n);
    }
    await previews(out.map(t => t.last));
    return { list: out.map(({ last, ...t }) => ({ ...t, preview: previewCache.get(`${last.f}:${last.uid}`) || "" })), more: more || out.length >= n };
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
  // Previews never change, so each one is fetched once (the first few KB of the text part) and kept.
  const previewCache = new Map<string, string>();
  async function previews(msgs: Summary[]) {
    const todo = new Map<string, Summary[]>(); // folder + part + type → messages
    for (const m of msgs) {
      if (!m.tp || previewCache.has(`${m.f}:${m.uid}`)) continue;
      const k = JSON.stringify([m.f, m.tp.part, m.tp.type]);
      todo.set(k, [...(todo.get(k) || []), m]);
    }
    for (const [k, list] of todo) {
      const [f, part, type] = JSON.parse(k);
      const byUid = new Map(list.map(m => [m.uid, m]));
      await box(f, async c => {
        for await (const r of c.fetch(list.map(m => m.uid).join(","), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: type == "text/html" ? 6000 : 1200 }] }, { uid: true })) {
          const m = byUid.get(r.uid), buf = r.bodyParts?.values().next().value;
          if (m && buf) previewCache.set(`${f}:${m.uid}`, previewOf(buf, m.tp!));
        }
      }).catch(e => console.error("previews:", e.message));
    }
    while (previewCache.size > 5000) previewCache.delete(previewCache.keys().next().value!);
  }
  const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
  const key = (m: Summary) => m.mid || `${m.f}:${m.uid}`;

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
  const parsedCache = new Map<string, ParsedMail>(); // small: the last few opened messages
  async function parsed(f: string, uid: number, markSeen = false) {
    const k = `${f}:${uid}`;
    let mail = parsedCache.get(k);
    if (!mail) {
      mail = await simpleParser(await raw(f, uid));
      parsedCache.set(k, mail);
      if (parsedCache.size > 8) parsedCache.delete(parsedCache.keys().next().value!);
    }
    if (markSeen) await box(f, c => c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }));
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
  async function message(f: string, uid: number) {
    const mail = await parsed(f, uid, true);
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
      for (const uid of uids) parsedCache.delete(`${f}:${uid}`);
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
      const [s, r] = await Promise.all([sent ? recent(sent, 600, "", q) : { list: [] }, inbox ? recent(inbox, 600, "", q) : { list: [] }]);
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
  async function deliver(mail: object, raw?: Buffer) {
    smtpTrace.length = 0;
    await smtp.sendMail(mail as any);
    contextCache.clear(); contactCache = undefined;
    const sent = await special("\\Sent");
    if (sent && raw) await client().then(c => c.append(sent, raw, ["\\Seen"])).catch((e: Error) => console.error("sent copy:", e.message));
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

  return {
    identities, limit, folders, threads, message, attachment, raw, act, readAll, unsubscribe, contacts, saveDraft, discard, send, rsvp,
  };
}
export type Mailbox = ReturnType<typeof createMailbox>;
