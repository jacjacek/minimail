// The mailbox: everything minimail does with IMAP and SMTP, shared by the Bun server and the Worker.
import { Buffer } from "node:buffer";
import net from "node:net";
import iconv from "iconv-lite";
import {
  ImapFlow, type FetchMessageObject, type FetchQueryObject, type ImapFlowOptions, type ListResponse, type MailboxObject, type MessageEnvelopeObject,
  type MessageStructureObject, type SearchObject,
} from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type Mail from "nodemailer/lib/mailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { isFormatted, toHtml, toPlain } from "./format";
import { fail, within } from "./http";
import { readInvite, replyIcs } from "./ics";
import { createNotes, NOTES } from "./notes";
import { parseQuery, type Query } from "./search";
import { about } from "./sender";

export type Config = {
  EMAIL: string; PASSWORD?: string; GOOGLE?: string; // GOOGLE: a refresh token in place of the password (google.ts)
  FROM?: string; ALIASES?: string; NAME?: string; MAX_ATTACHMENTS_MB?: string;
  IMAP_HOST?: string; IMAP_PORT?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_DEBUG?: string;
  CALDAV_URL?: string; CALDAV_USER?: string; CALDAV_PASSWORD?: string;
};
export type Item = { f: string; uid: number };
export type Ref = Item & { i: number }; // an attachment of a stored message
export type Upload = { name: string; type: string; data: Uint8Array };
export type Draft = {
  from?: string; to?: string; cc?: string; bcc?: string; subject?: string; text?: string;
  inReplyTo?: string; references?: string; mid?: string; draft?: number; atts?: Ref[];
};
export type Addr = { name?: string; address?: string };
export type Moved = { uid: number; mid: string }; // where a moved message went: its new UID (0 if unknown), and its Message-ID
type Identity = { name: string; address: string };
// total: how many messages are in it, if the server said. view: Gmail's All Mail, Starred and Important, which show mail
// that is in other folders too.
type Folder = { path: string; name: string; use: string | null; unseen: number; total?: number; view?: boolean };
type TextPart = { part: string; type: string; enc: string; charset: string };
export type Summary = Item & {
  mid: string; irt: string; refs: string[]; from?: Addr; to: Addr[]; cc: Addr[]; tp?: TextPart;
  subject: string; date: string; seen: boolean; flagged: boolean; draft: boolean; att: boolean; size: number;
};
// Somewhere to keep previews between restarts (the Durable Object's storage); without it they live in memory only.
export type PreviewStore = { get(keys: string[]): Promise<Map<string, string>>; put(entries: [string, string][]): Promise<void> };

const QUERY: FetchQueryObject = { envelope: true, flags: true, bodyStructure: true, internalDate: true, size: true, headers: ["references"] };
const PREFIX = /^\s*((re|fwd?|aw|wg|sv|vs|odp|tr|r)(\[\d+\])?\s*:\s*)+/i;
// Images and PDFs may open in the browser; anything else is always a download.
export const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"];
export const SNOOZED = "Snoozed";
// Gmail works its own way (see "Gmail" in createMailbox). Known by its address, or by its server for a domain of your own there.
const GMAIL = /(^|[@.])(gmail|googlemail)\.com$/i;
export const isGmail = (cfg: Config) => GMAIL.test(cfg.IMAP_HOST || "") || GMAIL.test(cfg.EMAIL);
export const imapHost = (cfg: Config) => cfg.IMAP_HOST || (isGmail(cfg) ? "imap.gmail.com" : "imap.mail.me.com");
// Folder names you can type in "in:…", by what the folder is for.
const NAMED: Record<string, string> = {
  inbox: "\\Inbox", sent: "\\Sent", drafts: "\\Drafts", archive: "\\Archive", trash: "\\Trash", spam: "\\Junk", junk: "\\Junk",
};
// Actions that set or clear a flag; every other action moves the messages.
const FLAGS: Record<string, [flag: string, on: boolean]> = {
  seen: ["\\Seen", true], unseen: ["\\Seen", false], star: ["\\Flagged", true], unstar: ["\\Flagged", false],
};
// Errors that mean the IMAP connection is gone (not that the server refused the command): worth one retry.
const DROPPED = new Set([
  "NoConnection", "EConnectionClosed", "StateLogout", "ClosedAfterConnectText", "ClosedAfterConnectTLS", "ECONNRESET", "EPIPE", "ENOTCONN",
]);
function dropped(e: unknown) {
  const x = e as { code?: string; message?: string } | undefined;
  return DROPPED.has(x?.code || "") || /connection (closed|not available)|socket (is )?closed/i.test(String(x?.message));
}

// Where rescue() got to in Spam: the highest UID it has seen, and the messages it brought back (by spamKey).
export type Rescue = { top?: number; done?: string[] };
// How rescue() knows a message again after it moves: by its Message-ID, or by its date, sender and subject when it has
// none (spam often hasn't). "" when it has none of them either: then it can't be known again.
export function spamKey(e?: MessageEnvelopeObject) {
  if (e?.messageId) return e.messageId;
  const date = e?.date ? new Date(e.date).getTime() || String(e.date) : "", from = e?.from?.[0]?.address || "", subject = e?.subject || "";
  return date || from || subject ? `${date}|${from.toLowerCase()}|${subject}` : "";
}
const ids = (s?: string) => s?.match(/<[^<>\s]+>/g) || [];
const hasAttachment = (n?: MessageStructureObject): boolean => n?.disposition == "attachment" || (n?.childNodes || []).some(hasAttachment);
const mb = (n: number) => `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB`;
const fromOf = (a: Identity) => (a.name ? { name: a.name, address: a.address } : a.address);
const byDateDesc = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
const logPreviews = (e: Error) => console.error("previews:", e.message);

// Items grouped by folder, as UIDs: one IMAP command per folder.
function byFolder(items: Item[]) {
  const out = new Map<string, number[]>();
  for (const { f, uid } of items) out.set(f, [...(out.get(f) || []), Number(uid)]);
  return out;
}
// In the open folder: the UIDs of the messages with this Message-ID, oldest first.
const uidsOf = async (c: ImapFlow, mid: string) => (await c.search({ header: { "message-id": mid } }, { uid: true })) || [];
// In the open folder: each message's Message-ID (or with spam, its spamKey), by UID.
async function midsOf(c: ImapFlow, set: string, key = (e?: MessageEnvelopeObject) => e?.messageId || "") {
  const out = new Map<number, string>();
  for await (const m of c.fetch(set, { envelope: true }, { uid: true })) out.set(m.uid, key(m.envelope));
  return out;
}

// ---- conversations ----
const key = (m: Summary) => m.mid || `${m.f}:${m.uid}`;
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
function parseAddr(s: string): Addr {
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/);
  return m ? { name: m[1].trim(), address: m[2] } : { name: "", address: s.trim().replace(/^<|>$/g, "") };
}
// The first readable text part of a message, preferring plain text.
function textPart(n?: MessageStructureObject): TextPart | undefined {
  if (!n) return;
  if (n.childNodes) {
    const kids = n.childNodes.map(textPart).filter(k => !!k);
    return kids.find(k => k.type == "text/plain") || kids[0];
  }
  if (!/^text\/(plain|html)$/i.test(n.type || "") || n.disposition == "attachment") return;
  return { part: n.part || "1", type: n.type.toLowerCase(), enc: (n.encoding || "").toLowerCase(), charset: n.parameters?.charset || "utf-8" };
}
// A text part's bytes, decoded from its transfer encoding (which may be cut off mid-way).
function decode(buf: Buffer, enc: string) {
  if (enc == "base64") {
    const s = buf.toString("latin1").replace(/[^A-Za-z0-9+/]/g, "");
    return Buffer.from(s.slice(0, s.length - (s.length % 4)), "base64");
  }
  if (enc == "quoted-printable") {
    const s = buf.toString("latin1").replace(/=\r?\n/g, "").replace(/=[0-9a-f]?$/i, "");
    return Buffer.from(s.replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1");
  }
  return buf;
}
const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"' };
const htmlText = (html: string) => html
  .replace(/<(head|style|script|title)[^>]*>[\s\S]*?(<\/\1>|$)/gi, " ")
  .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
  .replace(/<[^>]*>?/g, " ")
  .replace(/&(nbsp|amp|lt|gt|quot);/gi, (_, e: string) => ENTITIES[e.toLowerCase()])
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const QUOTE_INTRO = /^(on|w dniu|am|le|el) .{6,}(wrote|napisał\(a\)|napisał|schrieb|a écrit|escribió):\s*$/i;
// The first ~200 characters of a (possibly cut-off) text part, without quoted history.
function previewOf(buf: Buffer, tp: TextPart) {
  let t = iconv.decode(decode(buf, tp.enc), iconv.encodingExists(tp.charset) ? tp.charset : "utf-8");
  if (tp.type == "text/html") t = htmlText(t);
  const keep: string[] = [];
  for (const l of t.split(/\r?\n/)) {
    if (/^\s*>/.test(l) || /^-- ?$/.test(l) || QUOTE_INTRO.test(l.trim())) break; // quoted history or the signature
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
const smtpLog = {
  info: smtpLine("info"), debug: smtpLine("debug"), error: smtpLine("error"), warn: smtpLine("warn"), trace() {}, fatal() {}, level() {},
};

// How far the rules (src/rules.ts) have looked in the Inbox: up to this UID, in this UIDVALIDITY, at this time.
export type Mark = { validity: string; uid: number; at: number };
// backToInbox: these messages (by Message-ID) are about to go back to the Inbox (undo, not spam, a snooze ending),
// so the rules leave them there. Mail brought back from Spam by rescue() comes in as new instead, for the rules to sort.
// toSpam: these messages (by spamKey) are about to go to Spam because you or a rule sent them there, so rescue() leaves
// them there.
type MailboxOptions = {
  idleMs?: number; cache?: MessageCache; keep?: PreviewStore;
  backToInbox?: (mids: string[]) => Promise<unknown>; toSpam?: (keys: string[]) => Promise<unknown>;
  token?: (fresh?: boolean) => Promise<string>; // signs in with this instead of the password. fresh: the last one was refused.
};

// The last few opened messages, attachments included, for every account together. Bounded by size, not count: a Durable
// Object has 128 MB in all.
export function messageCache(max = 64 * 2 ** 20) {
  const kept = new Map<string, { mail: ParsedMail; bytes: number }>();
  let total = 0;
  const drop = (k: string) => { const hit = kept.get(k); if (hit) { total -= hit.bytes; kept.delete(k); } };
  return {
    drop,
    get(k: string) {
      const hit = kept.get(k);
      if (hit) { kept.delete(k); kept.set(k, hit); } // most recently used goes last
      return hit?.mail;
    },
    put(k: string, mail: ParsedMail, bytes: number) {
      if (bytes > max / 2) return;
      drop(k);
      kept.set(k, { mail, bytes });
      total += bytes;
      while (total > max) drop(kept.keys().next().value!);
    },
  };
}
type MessageCache = ReturnType<typeof messageCache>;

export function createMailbox(cfg: Config, { idleMs = 10 * 60_000, cache = messageCache(), keep, backToInbox, toSpam, token }: MailboxOptions = {}) {
  if (!cfg.EMAIL || !(cfg.PASSWORD || token)) throw fail(500, "EMAIL and PASSWORD must be set");
  // Gmail: a folder is a label, and a message is kept once, whatever labels it has. So archiving is a move to All Mail,
  // which holds everything but Spam and Trash (folders); a message in another folder may be in the Inbox too (fromInbox);
  // deleting is done in Trash (erase); one Message-ID is one message, so a draft saved again or sent takes a new one
  // (build); and what goes out through its SMTP server is already in Sent (deliver).
  const gmail = isGmail(cfg);
  const snoozeFolder = gmail ? "Snoozed in minimail" : SNOOZED; // Gmail has a Snoozed of its own, which IMAP doesn't show
  // Google shows an app password in groups of four, with spaces that aren't part of it.
  const auth = { user: cfg.EMAIL, pass: (gmail ? cfg.PASSWORD?.replace(/\s+/g, "") : cfg.PASSWORD) || "" };
  const imapPort = Number(cfg.IMAP_PORT || 993), smtpPort = Number(cfg.SMTP_PORT || 587);
  const limit = Number(cfg.MAX_ATTACHMENTS_MB || 20) * 1048576;
  // The addresses you send from: FROM first, then ALIASES (which take FROM's name unless they bring their own).
  const primary = parseAddr(cfg.FROM || cfg.EMAIL);
  const identities: Identity[] = [];
  for (const a of [primary, ...(cfg.ALIASES || "").split(",").filter(s => s.trim()).map(parseAddr)]) {
    const known = identities.some(x => x.address.toLowerCase() == a.address?.toLowerCase());
    if (a.address && !known) identities.push({ name: a.name || primary.name || "", address: a.address });
  }
  const meSet = new Set([cfg.EMAIL, ...identities.map(a => a.address)].map(s => s.toLowerCase()));
  const isMe = (address: string) => meSet.has(address.toLowerCase());
  const mine = (a?: Addr) => !!a?.address && isMe(a.address);
  const identity = (address?: string) => identities.find(a => a.address.toLowerCase() == (address || "").toLowerCase());
  const domainOf = (address: string) => (address.match(/@([^>\s]+)/)?.[1] || "minimail.local").toLowerCase();
  const smtpHost = cfg.SMTP_HOST || (gmail ? "smtp.gmail.com" : "smtp.mail.me.com");
  const smtp = nodemailer.createTransport({
    host: smtpHost, port: smtpPort, secure: smtpPort == 465,
    // The 1: a token is asked for each time, as the one from before may have run out (google.ts keeps those that haven't).
    auth: token ? { type: "OAuth2", user: cfg.EMAIL, provisionCallback: (_, fresh, done) => void token(fresh).then(t => done(null, t, 1), done) } : auth,
    name: domainOf(identities[0].address), // the EHLO greeting; a real domain looks better to spam filters than a bare word
    logger: cfg.SMTP_DEBUG ? smtpLog : false,
    // Open the connection by hostname ourselves. Left alone, nodemailer resolves the host and connects to the IP,
    // and on Cloudflare Workers the TLS upgrade then checks the certificate against that IP and drops the connection.
    getSocket(_, done) {
      const s = net.connect({ host: smtpHost, port: smtpPort });
      const failed = (e: Error) => done(e, undefined);
      s.once("error", failed);
      s.once("connect", () => { s.off("error", failed); done(null, { connection: s }); });
    },
  } satisfies SMTPTransport.Options);

  // One IMAP connection, reused across requests and closed after a quiet period.
  const imap = (accessToken?: string, more: Partial<ImapFlowOptions> = {}) => new ImapFlow({
    host: imapHost(cfg), port: imapPort, secure: imapPort == 993, auth: accessToken ? { user: cfg.EMAIL, accessToken } : auth, logger: false, disableCompression: true, ...more,
  });
  let conn: Promise<ImapFlow> | undefined, idle: ReturnType<typeof setTimeout> | undefined;
  function client() {
    clearTimeout(idle);
    idle = setTimeout(() => { const p = conn; conn = undefined; p?.then(c => c.logout()).catch(() => {}); }, idleMs);
    if (conn) return conn;
    const p: Promise<ImapFlow> = (async () => {
      for (let fresh = false; ; fresh = true) {
        const c = imap(await token?.(fresh));
        c.on("error", (e: Error) => console.error("imap:", e.message));
        c.on("mailboxOpen", () => openedAt.set(c, Date.now()));
        try { await c.connect(); } catch (e: any) {
          if (token && !fresh && e.authenticationFailed) continue; // a token can end before its time: once more, with a new one
          throw e;
        }
        c.on("close", () => { if (conn === p) conn = undefined; });
        return c;
      }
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
  // Signs in where mail is read and where it's sent, for an account being added in the app: whatever is wrong is said then,
  // not later. An app password is what most people get wrong, so that's what a refusal explains.
  async function check() {
    const apple = imapHost(cfg) == "imap.mail.me.com";
    const sure = (what: Promise<unknown>, host: string) => within(20_000, what).catch(e => {
      const said = String(e.responseText || e.response || ""), refused = e.authenticationFailed || e.code == "EAUTH";
      throw fail(400, !refused ? `Can't connect to ${host}: ${said || e.message}`
        : (token ? "Google let you in, but not to this mailbox. Is there Gmail in this account?"
        : gmail ? "Google didn't accept this. It takes an app password, not your Google password."
        : apple ? "Apple didn't accept this. It takes an app-specific password, not your Apple Account password."
        : `${host} didn't accept this address and password. Some providers want an app password here.`)
          + (said && !/credential|password|auth|login/i.test(said) ? ` It says: ${said}` : "")); // another reason, such as IMAP being off
    });
    await sure(client(), imapHost(cfg));
    await sure(smtp.verify(), smtpHost);
  }
  // latest: with the mail that came until now. A folder that's still open from before may show what it held then: a
  // server tells of new messages when it's asked something, after the answer, so it's asked nothing first (NOOP).
  const openedAt = new WeakMap<ImapFlow, number>();
  function box<T>(path: string, fn: (c: ImapFlow) => Promise<T>, { latest = false } = {}) {
    return withClient(async c => {
      const asked = Date.now(), lock = await c.getMailboxLock(path);
      try {
        if (latest && (openedAt.get(c) || 0) < asked) await c.noop();
        return await fn(c);
      } finally { lock.release(); }
    });
  }

  // ---- folders ----
  let folderCache: Folder[] = [], finding: Promise<Folder[]> | undefined;
  // With unread counts. A server without LIST-STATUS is asked for them folder by folder, a round trip each.
  async function folders(counts = true): Promise<Folder[]> {
    const list = await withClient(c => c.list(counts ? { statusQuery: { unseen: true, messages: true } } : {}));
    return (folderCache = list
      .filter(f => !f.flags.has("\\Noselect") && f.path != "Notes" && f.name != NOTES) // Apple's notes, and minimail's: not mail
      .map(f => ({
        path: f.path, name: f.name, use: f.path == "INBOX" ? "\\Inbox" : f.specialUse || null, unseen: f.status?.unseen || 0, total: f.status?.messages,
        ...(gmail && ofGmail(f, list)),
      })));
  }
  // What a Gmail folder is for, where that isn't what its special use says. All Mail is the archive, and a label that is
  // only called Archive isn't. The unread mail in a view is counted where it is.
  function ofGmail(f: ListResponse, list: ListResponse[]): Partial<Folder> {
    if (f.specialUse == "\\All") return { use: "\\Archive", view: true, unseen: 0 };
    if (f.specialUse == "\\Flagged") return { view: true, unseen: 0 };
    if (f.flags.has("\\Important")) return { use: "\\Important", view: true, unseen: 0 };
    if (f.path == snoozeFolder) return { use: "\\Snoozed" };
    return f.specialUse == "\\Archive" && list.some(x => x.specialUse == "\\All") ? { use: null } : {};
  }
  const allMail = async () => (await knownFolders()).find(f => f.view && f.use == "\\Archive")?.path;
  // Which folders there are: without the counts, and asked once however many want to know at the same time (a list of
  // conversations looks up five), because after a restart everything else waits for it.
  async function knownFolders() {
    if (folderCache.length) return folderCache;
    const run = (finding ??= folders(false));
    try { return await run; } finally { if (finding === run) finding = undefined; }
  }
  const unseen = () => withClient(c => c.status("INBOX", { unseen: true })).then(s => (s && s.unseen) || 0);
  async function createFolder(path: string) {
    await withClient(c => c.mailboxCreate(path)).catch(() => {});
    folderCache = []; finding = undefined;
    return path;
  }
  // The folder for a special use (\Sent, \Archive, …); with `create`, made under that name if there is none.
  async function special(use: string, create?: string) {
    const found = (await knownFolders()).find(f => f.use == use)?.path;
    return found || (create ? createFolder(create) : undefined);
  }
  // A folder by name, as typed in "in:…": special names first (inbox, sent, drafts, archive, trash, spam), then any folder.
  async function folderNamed(name: string) {
    const list = await knownFolders(), n = name.toLowerCase(), use = NAMED[n];
    const hit = (use && list.find(f => f.use == use)) || list.find(f => f.name.toLowerCase() == n || f.path.toLowerCase() == n);
    if (!hit) throw fail(400, `No folder called "${name}"`);
    return hit.path;
  }

  // ---- summaries and threads ----
  function summary(f: string, m: FetchMessageObject): Summary {
    const e = m.envelope || {}, flags = m.flags || new Set();
    return {
      f, uid: m.uid, mid: e.messageId || "", irt: ids(e.inReplyTo)[0] || "", refs: ids(m.headers?.toString()),
      from: e.from?.[0], to: e.to || [], cc: e.cc || [], subject: e.subject || "", tp: textPart(m.bodyStructure),
      date: new Date(m.internalDate || e.date || 0).toISOString(),
      seen: flags.has("\\Seen"), flagged: flags.has("\\Flagged"), draft: flags.has("\\Draft"), att: hasAttachment(m.bodyStructure),
      size: m.size || 0, // so the page can tell which messages are small enough to fetch before they're opened
    };
  }
  // The newest n messages in a folder, or the newest n that match a search (src/search.ts); `more` says whether older ones exist.
  type Filter = Pick<Query, "criteria" | "att">;
  const recent = async (f: string, n: number, q: Filter = { criteria: null, att: false }, query = QUERY) => {
    const others = gmail && f != (await special("\\Drafts")); // Gmail shows drafts in All Mail too: they come from Drafts
    return box(f, async c => {
      const open = c.mailbox as MailboxObject;
      validity.set(f, String(open.uidValidity));
      const wide = q.att ? 4 * n : n; // with attachments only: look further back
      const found = q.criteria ? (await c.search(q.criteria, { uid: true })) || [] : [];
      const range = q.criteria ? found.slice(-wide) : open.exists ? `${Math.max(1, open.exists - n + 1)}:*` : [];
      let list: Summary[] = [];
      if (range.length) for await (const m of c.fetch(range, query, { uid: !!q.criteria })) list.push(summary(f, m));
      if (others) list = list.filter(m => !m.draft);
      if (q.att) list = list.filter(m => m.att).sort((a, b) => b.uid - a.uid).slice(0, n);
      return { list, more: q.criteria ? found.length > wide : open.exists > n };
    }, { latest: true });
  };

  // wait = false: answer at once, with the previews fetched so far, and fetch the rest in the background (pending: true).
  // Previews take most of a cold list's time (a fetch per text part, ~50 ms a message on iCloud).
  async function threads(f: string, q = "", n = 100, { wait = true } = {}) {
    n = Math.min(Math.max(Number(n) || 100, 20), 2000);
    const query = parseQuery(q);
    if (query.folder == "all") return everywhere(query, n, wait);
    if (query.folder) f = await folderNamed(query.folder);
    const [inbox, sent, drafts, trash, junk] = await Promise.all(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk"].map(u => special(u)));
    const { list: own, more } = await recent(f, Math.ceil(n * 1.5), query);
    let out: Thread[];
    if (f == drafts) out = own.sort(byDateDesc).slice(0, n).map(m => toThread([m], () => true));
    else {
      // Your replies live in Sent (and replies to you in the Inbox), so read the other side too to complete conversations;
      // and Drafts, so a reply you started shows with the conversation it answers.
      const context = f == sent ? [inbox, drafts] : [trash, junk].includes(f) ? [] : [sent, drafts];
      const extra = (await Promise.all(context.filter(x => x && x != f).map(x => contextOf(x!)))).flat();
      const ownMids = new Set(own.map(m => m.mid).filter(Boolean));
      const all = [...own, ...extra.filter(m => !m.mid || !ownMids.has(m.mid))];
      const groups = group(all, isMe).filter(g => g.some(m => m.f == f));
      out = groups.map(g => toThread(g, m => m.f == f)).sort(byDateDesc).slice(0, n);
    }
    return { ...(await withPreviews(out, wait)), more: more || out.length >= n };
  }
  // "in:all": the same search in every folder except Drafts, Trash and Spam, newest conversations first.
  async function everywhere(query: Filter, n: number, wait: boolean) {
    if (!query.criteria) throw fail(400, "Add something to search for");
    const skip = ["\\Drafts", "\\Trash", "\\Junk"], all = await allMail(); // Gmail: one folder with all of it
    const found: Summary[] = all ? (await recent(all, n, query)).list : [];
    if (!all) for (const x of await knownFolders()) {
      if (!skip.includes(x.use || "")) found.push(...(await recent(x.path, 60, query).then(r => r.list, () => [])));
    }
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
  const pkey = (m: Summary) => (m.mid && !m.draft ? m.mid : `${m.f}:${m.uid}`);
  const skey = (m: Summary) =>
    m.draft ? undefined : m.mid || (validity.has(m.f) ? `${cfg.EMAIL}\n${m.f}\n${validity.get(m.f)}\n${m.uid}` : undefined);
  const missing = (m: Summary) => !!m.tp && !previewCache.has(pkey(m));
  async function restore(msgs: Summary[]) {
    const want = new Map<string, Summary>();
    for (const m of msgs) { const k = missing(m) && skey(m); if (k) want.set(k, m); }
    if (!keep || !want.size) return;
    try { for (const [k, v] of await keep.get([...want.keys()])) previewCache.set(pkey(want.get(k)!), v); }
    catch (e: any) { logPreviews(e); }
  }
  // One run at a time, so a list asked for while previews download doesn't fetch them twice.
  let previewing: Promise<unknown> = Promise.resolve();
  function previews(msgs: Summary[]) {
    const run = previewing.then(() => fetchPreviews(msgs.filter(missing)));
    previewing = run.catch(logPreviews);
    return run;
  }
  // wait: everything. Otherwise: what's there, while the rest downloads; the top of the list (what's on screen) first, so
  // asking again once that's in (the page does, with ?wait=0 again) shows it while the rest still downloads.
  async function withPreviews(out: Thread[], wait: boolean) {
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
      const [f, part, type] = JSON.parse(k) as string[];
      const byUid = new Map(list.map(m => [m.uid, m])), got: [string, string][] = [];
      const query = { uid: true, bodyParts: [{ key: part, start: 0, maxLength: type == "text/html" ? 6000 : 1200 }] };
      await box(f, async c => {
        for await (const r of c.fetch(list.map(m => m.uid).join(","), query, { uid: true })) {
          const m = byUid.get(r.uid), buf = r.bodyParts?.values().next().value;
          if (!m || !buf) continue;
          const text = previewOf(buf, m.tp!);
          previewCache.set(pkey(m), text);
          const k = skey(m);
          if (k) got.push([k, text]);
        }
      }).catch(logPreviews);
      if (keep && got.length) await keep.put(got).catch(logPreviews);
    }
    while (previewCache.size > 5000) previewCache.delete(previewCache.keys().next().value!);
  }

  type Thread = ReturnType<typeof toThread>;
  // Drafts from elsewhere (a reply you started) aren't messages of the conversation yet: they come apart, as `drafts`,
  // and leave its date, people and preview as they were.
  function toThread(all: Summary[], here: (m: Item) => boolean) {
    all.sort((a, b) => a.date.localeCompare(b.date));
    const aside = (m: Summary) => m.draft && !here(m), g = all.filter(m => !aside(m));
    const people: string[] = [];
    for (const m of g) {
      const name = mine(m.from) ? "me" : m.from?.name || m.from?.address || "";
      if (name && !people.includes(name)) people.push(name);
    }
    if (people.length > 1 && people[0] == "me") people.push(people.shift()!);
    const last = g.at(-1)!;
    return {
      id: key(g[0]), subject: g[0].subject.replace(PREFIX, "") || last.subject, date: last.date,
      unread: g.filter(m => !m.seen).length, flagged: g.some(m => m.flagged), att: g.some(m => m.att), draft: all.some(m => m.draft),
      people, count: g.length, last,
      msgs: g.map(({ refs, irt, tp, ...m }) => ({ ...m, here: here(m), mine: mine(m.from) })),
      drafts: all.filter(aside).map(({ refs, irt, tp, ...m }) => m),
    };
  }

  // ---- full messages ----
  // Opened ones are kept (messageCache) by account, folder and UID.
  const ckey = (k: string) => `${cfg.EMAIL}\n${k}`;
  const uncache = (k: string) => cache.drop(ckey(k)), cached = (k: string) => cache.get(ckey(k));
  async function parse(k: string, source: Buffer) {
    const mail = await simpleParser(source);
    cache.put(ckey(k), mail, source.length * 2); // source + decoded parts, roughly
    return mail;
  }
  async function parsed(f: string, uid: number) {
    const k = `${f}:${uid}`;
    return cached(k) || parse(k, await raw(f, uid));
  }
  async function raw(f: string, uid: number) {
    const m = await box(f, c => c.fetchOne(String(uid), { source: true }, { uid: true }));
    if (!m || !m.source) throw fail(404, "Message not found");
    return m.source;
  }
  const header = (mail: ParsedMail, k: string) =>
    mail.headerLines.find(h => h.key == k)?.line.replace(/^[^:]*:\s*/, "").replace(/\r?\n[ \t]+/g, " ") || "";
  function unsubscribeOf(mail: ParsedMail) {
    const urls = (header(mail, "list-unsubscribe").match(/<[^<>]+>/g) || []).map(s => s.slice(1, -1).trim());
    const url = urls.find(u => /^https?:\/\//i.test(u)), mailto = urls.find(u => /^mailto:/i.test(u));
    if (!url && !mailto) return null;
    const oneClick = !!url?.startsWith("https:") && /list-unsubscribe=one-click/i.test(header(mail, "list-unsubscribe-post"));
    return { url, mailto, oneClick };
  }
  const isInvite = (a: { contentType?: string; filename?: string }) => a.contentType == "text/calendar" || /\.ics$/i.test(a.filename || "");
  const addrs = (x?: AddressObject | AddressObject[]): Addr[] => (x ? [x].flat().flatMap(v => v.value) : []);
  // Reading doesn't change anything; the page marks a message read with act("seen").
  async function message(f: string, uid: number) {
    return shape(f, uid, await parsed(f, uid));
  }
  // Several messages at once, for the page to have them before they're opened. Every IMAP command to iCloud costs a
  // round trip (~250 ms) whatever its size, so a folder's messages come in one FETCH. Ones that are gone are left out.
  async function messages(items: Item[]) {
    const out: ReturnType<typeof shape>[] = [];
    for (const [f, uids] of byFolder(items.slice(0, 50))) {
      const todo: number[] = [];
      for (const uid of uids) {
        const mail = cached(`${f}:${uid}`);
        if (mail) out.push(shape(f, uid, mail)); else todo.push(uid);
      }
      if (!todo.length) continue;
      const sources = await box(f, async c => {
        const got: [number, Buffer][] = [];
        for await (const m of c.fetch(todo.join(","), { source: true }, { uid: true })) if (m.source) got.push([m.uid, m.source]);
        return got;
      });
      for (const [uid, source] of sources) out.push(shape(f, uid, await parse(`${f}:${uid}`, source)));
    }
    return out;
  }
  function shape(f: string, uid: number, mail: ParsedMail) {
    let html = mail.html || "";
    for (const a of mail.attachments) if (a.cid) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
    const tag = (a: Addr) => ({ ...a, me: mine(a) });
    const from = addrs(mail.from)[0], to = addrs(mail.to), cc = addrs(mail.cc), bcc = addrs(mail.bcc);
    // The address this came to, so a reply goes out from it: a recipient that is one of yours, or the Delivered-To header.
    const delivered = ["delivered-to", "x-original-to"].map(k => header(mail, k)).join(" ").match(/[^\s<>,;]+@[^\s<>,;]+/g) || [];
    const toMe = [...to, ...cc, ...bcc].find(a => identity(a.address))?.address || delivered.find(a => identity(a));
    const as = identity(mine(from) ? from.address : toMe)?.address;
    const cal = mail.attachments.findIndex(isInvite);
    const invite = cal >= 0 ? readInvite(mail.attachments[cal].content.toString("utf8")) : undefined;
    return {
      f, uid, subject: mail.subject || "", date: mail.date, html, text: mail.text || "", as,
      from: from && tag(from), replyTo: addrs(mail.replyTo)[0], to: to.map(tag), cc: cc.map(tag), bcc: bcc.map(tag),
      mid: mail.messageId || "", inReplyTo: mail.inReplyTo || "", references: [mail.references || []].flat(),
      unsubscribe: unsubscribeOf(mail), about: about(mail.headerLines, from),
      invite: invite && { ...invite, i: cal, organizer: invite.organizer && { ...invite.organizer, me: mine(invite.organizer) } },
      attachments: mail.attachments
        .map((a, i) => ({
          i, name: a.filename || (isInvite(a) ? "invite.ics" : `attachment-${i + 1}`), size: a.size, type: a.contentType,
          view: VIEWABLE.includes(a.contentType), inline: !!a.cid && !a.filename,
        }))
        .filter(a => !a.inline),
    };
  }
  async function attachment({ f, uid, i }: Ref) {
    const a = (await parsed(f, uid)).attachments[i];
    if (!a) throw fail(404, "Attachment not found");
    return { name: a.filename || `attachment-${i + 1}`, type: a.contentType || "application/octet-stream", content: a.content };
  }

  // ---- actions on messages ----
  // Where a move goes: archive, trash, spam, back to the Inbox, or a folder by path (undefined: there is no Trash).
  async function destination(action: string, to?: string) {
    if (action == "archive") return special("\\Archive", "Archive");
    if (action == "trash") return special("\\Trash");
    if (action == "spam") return special("\\Junk", "Junk");
    if (action == "notspam") return "INBOX";
    if (action != "move") throw fail(400, `Unknown action: ${action}`);
    const hit = (await folders()).find(x => x.path == to)?.path;
    if (!hit) throw fail(400, "No such folder");
    return hit;
  }
  // Moves messages and says where each one went. Without UIDPLUS the server doesn't say, so remember their Message-IDs.
  // asNew: to the Inbox as new mail, not put back (see backToInbox). spam: to Spam on purpose (see toSpam).
  function move(f: string, uids: number[], dest: string, { mids = false, asNew = false, spam = false } = {}) {
    return box(f, async (c): Promise<Moved[]> => {
      const set = uids.join(","), back = dest == "INBOX" && !asNew && backToInbox;
      const known = mids || back || !c.capabilities.has("UIDPLUS") ? await midsOf(c, set) : new Map<number, string>();
      if (back) await back([...known.values()].filter(Boolean));
      if (spam && toSpam) await toSpam([...(await midsOf(c, set, spamKey)).values()].filter(Boolean));
      const res = await c.messageMove(set, dest, { uid: true });
      return uids.map(uid => ({ uid: (res && res.uidMap?.get(uid)) || 0, mid: known.get(uid) || "" }));
    });
  }
  // Gmail: a message seen in All Mail, Starred or a label of yours may be in the Inbox too, and a move from there only takes
  // off that label. So what takes mail out of the Inbox (archive, snooze, a move out of a view) starts from the Inbox for
  // the messages that are in it. One in a view that isn't in the Inbox is archived already.
  async function fromInbox(items: Item[], action: string) {
    if (!gmail || !["archive", "snooze", "move"].includes(action)) return items;
    const views = (await knownFolders()).filter(f => f.view).map(f => f.path), out: Item[] = [];
    for (const [f, uids] of byFolder(items)) {
      const ids = new Map<number, string>(), inbox = new Map<number, number>(); // by UID in f: Gmail's id for it, and its UID in the Inbox
      if (f != "INBOX" && (action != "move" || views.includes(f))) await box(f, async c => {
        for await (const m of c.fetch(uids.join(","), { labels: true }, { uid: true })) if (m.emailId && m.labels?.has("\\Inbox")) ids.set(m.uid, m.emailId);
      });
      if (ids.size) await box("INBOX", c => Promise.all([...ids].map(async ([uid, emailId]) => {
        const [there] = (await c.search({ emailId }, { uid: true })) || [];
        if (there) inbox.set(uid, there);
      })));
      for (const uid of uids) {
        if (inbox.has(uid)) out.push({ f: "INBOX", uid: inbox.get(uid)! });
        else if (action != "archive" || !views.includes(f)) out.push({ f, uid });
      }
    }
    return out;
  }
  // Deletes for good. In Gmail that takes a move to Trash first: deleted anywhere else, a message stays in All Mail.
  async function erase(f: string, uid: number) {
    const trash = gmail ? await special("\\Trash") : undefined;
    if (trash && f != trash) {
      [{ uid }] = await move(f, [uid], trash);
      if (!uid) return; // in Trash, which Gmail empties
      f = trash;
    }
    await box(f, c => c.messageDelete(String(uid), { uid: true }));
  }
  // Moves answer with where the messages went, so they can be moved back (undo).
  async function act(items: Item[], action: string, to?: string, { asNew = false } = {}) {
    contextCache.clear();
    const flag = FLAGS[action], dest = flag ? undefined : await destination(action, to);
    const spam = !!(toSpam && dest) && dest == (await special("\\Junk"));
    const undo: { f: string; uids: number[]; to: string }[] = [];
    let gone = false;
    for (const [f, uids] of byFolder(await fromInbox(items, action))) {
      const set = uids.join(",");
      if (flag) {
        const [name, on] = flag;
        await box(f, c => (on ? c.messageFlagsAdd(set, [name], { uid: true }) : c.messageFlagsRemove(set, [name], { uid: true })));
      } else if (dest == f && action != "trash") continue;
      else if (!dest || dest == f) { // already in Trash (or there is none): delete for good
        await box(f, c => c.messageDelete(set, { uid: true }));
        gone = true;
      } else {
        const moved = await move(f, uids, dest, { mids: gmail, asNew, spam }); // Gmail: in case it doesn't say where to
        let back = moved.map(m => m.uid).filter(u => u > 0);
        const mids = moved.map(m => m.mid).filter(Boolean);
        if (!back.length && mids.length) back = await box(dest, async c => (await Promise.all(mids.map(mid => uidsOf(c, mid)))).flat());
        if (back.length) undo.push({ f: dest, uids: back, to: f });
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
    const r = await fetch(u.url, {
      method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click", signal: AbortSignal.timeout(10_000),
    });
    if (r.status >= 400) throw fail(502, `The sender answered ${r.status}`);
    return { ok: true };
  }

  // ---- addresses you write to and hear from, for suggestions while typing ----
  let contactCache: { at: number; data: Promise<Identity[]> } | undefined;
  function contacts() {
    if (contactCache && Date.now() - contactCache.at < 10 * 60_000) return contactCache.data;
    const data = (async () => {
      const q = { envelope: true }, none = { list: [] as Summary[] };
      const [inbox, sent] = await Promise.all([special("\\Inbox"), special("\\Sent")]);
      const [s, r] = await Promise.all([sent ? recent(sent, 600, undefined, q) : none, inbox ? recent(inbox, 600, undefined, q) : none]);
      const seen = new Map<string, Identity & { n: number }>();
      const add = (a: Addr | undefined, w: number) => {
        if (!a?.address || mine(a) || /no-?reply|do-?not-?reply|mailer-daemon|bounce/i.test(a.address)) return;
        const k = a.address.toLowerCase(), hit = seen.get(k) || { name: "", address: a.address, n: 0 };
        hit.n += w; hit.name ||= a.name || "";
        seen.set(k, hit);
      };
      for (const m of s.list) for (const a of [...m.to, ...m.cc]) add(a, 3);
      for (const m of r.list) add(m.from, 1);
      return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 800).map(({ name, address }) => ({ name, address }));
    })();
    data.catch(() => (contactCache = undefined));
    contactCache = { at: Date.now(), data };
    return data;
  }

  // ---- one person: how much mail you've had from them and written to them (the sender card) ----
  const people = new Map<string, { at: number; data: Promise<Person> }>();
  type Person = { from: number; to: number; since?: string };
  function person(address: string) {
    const a = String(address || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(a)) throw fail(400, "That isn't an address");
    const hit = people.get(a);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.data;
    // The UIDs that match in one folder, and the date of the oldest of them.
    const look = (f: string | undefined, criteria: SearchObject) => !f ? Promise.resolve({ n: 0, since: undefined as Date | undefined }) : box(f, async c => {
      const uids = (await c.search(criteria, { uid: true })) || [];
      const m = uids.length ? await c.fetchOne(String(uids[0]), { internalDate: true }, { uid: true }) : undefined;
      return { n: uids.length, since: m ? new Date(m.internalDate || 0) : undefined };
    });
    const data = (async () => {
      const [inbox, archive, sent] = await Promise.all(["\\Inbox", "\\Archive", "\\Sent"].map(u => special(u)));
      const all = await allMail(); // Gmail: the Inbox is in it
      const got = [await look(all ? undefined : inbox, { from: a }), await look(archive, { from: a })], wrote = await look(sent, { to: a });
      const dates = [...got, wrote].map(x => x.since).filter((d): d is Date => !!d && +d > 0);
      const since = dates.length ? new Date(Math.min(...dates.map(Number))).toISOString() : undefined;
      return { from: got[0].n + got[1].n, to: wrote.n, since };
    })();
    data.catch(() => people.delete(a));
    people.set(a, { at: Date.now(), data });
    return data;
  }

  // ---- writing: drafts live in the Drafts folder, attachments travel by reference ----
  async function build(d: Draft, uploads: Upload[] = [], forSending = false) {
    const attachments: { filename: string; contentType?: string; content: Buffer }[] = [];
    for (const r of d.atts || []) {
      const a = await attachment(r);
      attachments.push({ filename: a.name, contentType: a.type, content: a.content });
    }
    for (const u of uploads) attachments.push({ filename: u.name, contentType: u.type || undefined, content: Buffer.from(u.data) });
    const total = attachments.reduce((s, a) => s + a.content.length, 0);
    if (total > limit) throw fail(413, `Attachments can be up to ${mb(limit)} in total. These come to ${mb(total)}.`);
    const sender = d.from ? identity(d.from) : identities[0];
    if (!sender) throw fail(400, `You can't send from ${d.from}`);
    const mid = (!gmail && d.mid) || `<${crypto.randomUUID()}@${domainOf(sender.address)}>`;
    // Drafts keep the formatting marks as typed, so they can be edited again; sent mail gets a clean plain part.
    const text = d.text || "", html = isFormatted(text) ? toHtml(text) : undefined;
    const mail: Mail.Options = {
      from: fromOf(sender), to: d.to || undefined, cc: d.cc || undefined, bcc: d.bcc || undefined, subject: d.subject || "",
      text: forSending && html ? toPlain(text) : text, html,
      inReplyTo: d.inReplyTo || undefined, references: d.references || undefined, messageId: mid, date: new Date(), attachments,
    };
    const node = new MailComposer(mail).compile();
    node.keepBcc = true; // the stored copy (draft or Sent) keeps Bcc; SMTP never sends it
    return { mail, mid, attachments, raw: await node.build() };
  }
  async function saveDraft(d: Draft, uploads: Upload[] = []) {
    const folder = (await special("\\Drafts", "Drafts"))!;
    const { mid, attachments, raw } = await build(d, uploads);
    const res = await withClient(c => c.append(folder, raw, ["\\Draft", "\\Seen"]));
    const uid = (res && res.uid) || (await box(folder, c => uidsOf(c, mid))).at(-1);
    if (d.draft && d.draft != uid) await discard(d.draft);
    contextCache.delete(folder);
    if (!uid) throw fail(500, "Draft saved, but the server didn't say where");
    return { f: folder, uid, mid, atts: attachments.map((a, i) => ({ f: folder, uid, i, name: a.filename, size: a.content.length })) };
  }
  async function discard(uid: number) {
    const folder = await special("\\Drafts");
    if (folder) { await erase(folder, uid).catch(() => {}); uncache(`${folder}:${uid}`); contextCache.delete(folder); }
    return { ok: true };
  }
  // A draft by its Message-ID (it keeps the same one across saves, but in Gmail: see noted in src/app.ts), as something send() takes.
  async function draftByMid(mid: string): Promise<Draft | undefined> {
    const folder = await special("\\Drafts");
    if (!folder || !mid) return;
    const uid = (await box(folder, c => uidsOf(c, mid))).at(-1);
    if (!uid) return;
    const m = await message(folder, uid);
    const list = (x: Addr[]) => x.map(a => (a.name ? `${JSON.stringify(a.name)} <${a.address}>` : a.address)).join(", ");
    return {
      from: m.from?.address, to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject, text: m.text, mid: m.mid, draft: uid,
      inReplyTo: m.inReplyTo, references: m.references.join(" "), atts: m.attachments.map(a => ({ f: folder, uid, i: a.i })),
    };
  }
  async function deliver(mail: Mail.Options, raw?: Buffer) {
    smtpTrace.length = 0;
    await smtp.sendMail(mail);
    contextCache.clear(); contactCache = undefined;
    if (gmail && GMAIL.test(smtpHost)) return; // already there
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
      if (cfg.SMTP_DEBUG) {
        e.trace = [`stage: ${stage}`, ...smtpTrace, `code=${e.code} command=${e.command}`, ...String(e.stack).split("\n").slice(0, 8)];
      }
      throw e;
    }
  }
  // ---- answering a calendar invitation ----
  async function rsvp(ref: Ref, accept: boolean) {
    const ics = (await attachment(ref)).content.toString("utf8");
    const inv = readInvite(ics);
    if (!inv?.organizer?.address) throw fail(400, "This invitation has no organizer to answer");
    const att = inv.attendees.find(a => mine(a)), sender = identity(att?.address) || identities[0];
    const me = { name: att?.name || sender.name, address: att?.address || sender.address };
    const word = accept ? "Accepted" : "Declined";
    await deliver({
      from: fromOf(sender), to: inv.organizer.address, subject: `${word}: ${inv.summary}`,
      text: `${me.name || me.address} has ${word.toLowerCase()} the invitation: ${inv.summary}`,
      icalEvent: { method: "REPLY", content: replyIcs(ics, me, accept) },
    });
    return { ok: true, ics }; // ics: the invitation, for the calendar (api.ts)
  }

  // ---- snoozing: messages wait in the Snoozed folder and come back to the Inbox as unread ----
  async function snooze(items: Item[]) {
    contextCache.clear();
    if (!(await folders()).some(x => x.path == snoozeFolder)) await createFolder(snoozeFolder);
    const moved: Moved[] = [];
    for (const [f, uids] of byFolder(await fromInbox(items, "snooze"))) {
      if (f == snoozeFolder) continue;
      moved.push(...(await move(f, uids, snoozeFolder, { mids: true })));
      for (const uid of uids) uncache(`${f}:${uid}`);
    }
    return { folder: snoozeFolder, moved };
  }
  async function unsnooze(folder: string, list: Moved[]) {
    contextCache.clear();
    await box(folder, async c => {
      const uids = new Set<number>();
      for (const m of list) {
        let hit = m.uid ? ((await c.search({ uid: String(m.uid) }, { uid: true })) || [])[0] : undefined;
        if (!hit && m.mid) hit = (await uidsOf(c, m.mid)).at(-1);
        if (hit) uids.add(hit);
      }
      if (!uids.size) return;
      const set = [...uids].join(",");
      if (backToInbox) await backToInbox([...(await midsOf(c, set)).values()].filter(Boolean));
      await c.messageFlagsRemove(set, ["\\Seen"], { uid: true });
      await c.messageMove(set, "INBOX", { uid: true });
    });
  }

  // ---- notes (src/notes.ts), in a folder of their own ----
  const notes = createNotes({
    from: { name: identities[0].name, address: identities[0].address }, box, erase,
    append: async (f, raw) => { const res = await withClient(c => c.append(f, raw, ["\\Seen"])); return (res && res.uid) || 0; },
    create: createFolder, move: async (f, uid, to) => (await move(f, [uid], to, { mids: true }))[0],
    uidOf: async (f, mid) => (await box(f, c => uidsOf(c, mid), { latest: true })).at(-1), trash: () => special("\\Trash"),
  });

  // ---- new mail: for the rules, a summary for notifications, and a second connection that waits in IMAP IDLE ----
  // What came into the Inbox after `since`: UID, Message-ID and arrival time of each, and the mark to look from next.
  // Without `since` (or in a new UIDVALIDITY) nothing came yet: the mark is where the Inbox ends now.
  function arrivals(since?: Mark) {
    return box("INBOX", async c => {
      const open = c.mailbox as MailboxObject, validity = String(open.uidValidity), at = Date.now();
      const list: { uid: number; mid: string; date: number }[] = [];
      if (since?.validity != validity) {
        const last = open.exists ? await c.fetchOne("*", { uid: true }) : undefined;
        return { mark: { validity, uid: (last && last.uid) || 0, at }, list };
      }
      if (open.exists) for await (const m of c.fetch(`${since.uid + 1}:*`, { envelope: true, internalDate: true }, { uid: true }))
        if (m.uid > since.uid) list.push({ uid: m.uid, mid: m.envelope?.messageId || "", date: +new Date(m.internalDate || at) });
      return { mark: { validity, uid: Math.max(since.uid, ...list.map(m => m.uid)), at }, list };
    }, { latest: true });
  }
  // The UIDs a search (src/search.ts) finds in a folder, among `uids` if given. One with no criteria, or with in:, finds none.
  async function find(f: string, q: string, uids?: number[]) {
    const { criteria, att, folder } = parseQuery(q);
    if (!criteria || folder || uids?.length === 0) return [];
    return box(f, async c => {
      const found = (await c.search(uids ? { ...criteria, uid: uids.join(",") } : criteria, { uid: true })) || [];
      if (!att || !found.length) return found;
      const withAtt = new Set<number>();
      for await (const m of c.fetch(found.join(","), { bodyStructure: true }, { uid: true })) if (hasAttachment(m.bodyStructure)) withAtt.add(m.uid);
      return found.filter(u => withAtt.has(u));
    }, { latest: !uids });
  }
  // Who these messages are from, what about and when they came, newest first.
  function peek(f: string, uids: number[]) {
    return box(f, async c => {
      const out: { uid: number; from?: Addr; subject: string; date: string }[] = [];
      for await (const m of c.fetch(uids.join(","), { envelope: true, internalDate: true }, { uid: true }))
        out.push({ uid: m.uid, from: m.envelope?.from?.[0], subject: m.envelope?.subject || "", date: new Date(m.internalDate || 0).toISOString() });
      return out.sort((a, b) => b.uid - a.uid);
    });
  }

  async function unread(after = 0, n = 3) {
    return box("INBOX", async c => {
      const uids = ((await c.search({ seen: false }, { uid: true })) || []).sort((a, b) => a - b);
      const latest: { uid: number; from?: Addr; subject: string }[] = [];
      const last = uids.slice(-n);
      if (last.length) for await (const m of c.fetch(last.join(","), { envelope: true }, { uid: true }))
        latest.push({ uid: m.uid, from: m.envelope?.from?.[0], subject: m.envelope?.subject || "" });
      return { count: uids.length, fresh: uids.filter(u => u > after).length, top: uids.at(-1) || 0, latest: latest.reverse() };
    }, { latest: true });
  }

  // ---- keeping mail out of Spam: what came into Spam since the last look goes back to the Inbox ----
  // Whoever put it there: iCloud's filter, another app's filter, or you in another app. Only mail you or a rule sent there
  // from minimail stays (ours, by spamKey), and a message brought back once stays if it's put back in Spam.
  // The first look only notes where Spam is up to.
  async function rescue({ top, done = [] }: Rescue, ours: string[] = []): Promise<Rescue> {
    const junk = await special("\\Junk");
    if (!junk) return { top, done };
    const first = top === undefined, from = top || 0, back: Item[] = [];
    await box(junk, async c => {
      // A search, not the folder's UIDNEXT, which is stale while the folder stays open. "n:*" always holds the newest message.
      const uids = ((await c.search({ uid: `${from + 1}:*` }, { uid: true })) || []).filter(u => u > from);
      top = Math.max(from, ...uids);
      if (!first && uids.length) for (const [uid, key] of await midsOf(c, uids.join(","), spamKey)) {
        if (key && (done.includes(key) || ours.includes(key))) continue;
        back.push({ f: junk, uid });
        if (key) done = [...done, key];
      }
    }, { latest: true });
    if (back.length) await act(back, "notspam", undefined, { asNew: true }); // as if it had come to the Inbox: the rules sort it
    return { top, done: done.slice(-500) };
  }

  const listeners = new Set<(kind: string) => void>();
  let watcher: ImapFlow | undefined, starting = false, retry = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined, pending: ReturnType<typeof setTimeout> | undefined;
  const changed = (kind: string) => { clearTimeout(pending); pending = setTimeout(() => listeners.forEach(l => l(kind)), 300); };
  async function startWatcher() {
    if (watcher || starting || !listeners.size) return;
    const later = () => { if (listeners.size) retryTimer = setTimeout(startWatcher, Math.min(60_000, 2000 * 2 ** retry++)); };
    let accessToken: string | undefined;
    starting = true;
    try { accessToken = await token?.(); }
    catch (e: any) { console.error("imap watch:", e.message); return later(); }
    finally { starting = false; }
    if (!listeners.size) return; // no one's left to tell
    const c = (watcher = imap(accessToken, { maxIdleTime: 5 * 60_000 }));
    c.on("error", (e: Error) => console.error("imap watch:", e.message));
    for (const kind of ["exists", "expunge", "flags"] as const) c.on(kind, () => changed(kind));
    c.on("close", () => {
      if (watcher !== c) return;
      watcher = undefined;
      later();
    });
    try {
      await c.connect();
      await c.mailboxOpen("INBOX"); // imapflow goes into IDLE on its own while nothing else is asked
      retry = 0;
    } catch (e: any) {
      console.error("imap watch:", e.message);
      if (e.authenticationFailed) token?.(true).catch(() => {}); // for the next try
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
    folders: () => folders(), unseen, threads, message, messages, attachment, raw, act, readAll, unsubscribe, contacts, person, saveDraft, discard, send, rsvp,
    draftByMid, snooze, unsnooze, arrivals, find, peek, unread, rescue, watch, check, notes,
  };
}
export type Mailbox = ReturnType<typeof createMailbox>;
