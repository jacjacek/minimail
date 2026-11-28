// bun minimail.ts → http://localhost:8025
// .env next to this file: EMAIL=you@icloud.com, PASSWORD=app-specific password from account.apple.com, FROM="You <you@domain.com>" (optional).
// Bun installs the libraries on first run and reads .env by itself. Defaults to iCloud; for another server set IMAP_HOST, SMTP_HOST.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

const env = Bun.env, dir = import.meta.dir;
const auth = { user: env.EMAIL!, pass: env.PASSWORD! };
const imapPort = Number(env.IMAP_PORT || 993), smtpPort = Number(env.SMTP_PORT || 587);
const smtp = nodemailer.createTransport({ host: env.SMTP_HOST || "smtp.mail.me.com", port: smtpPort, secure: smtpPort == 465, auth });

// One persistent IMAP connection; if it drops, the next request reconnects.
let conn: Promise<ImapFlow> | undefined;
const client = () => (conn ??= (async () => {
  const c = new ImapFlow({ host: env.IMAP_HOST || "imap.mail.me.com", port: imapPort, secure: imapPort == 993, auth, logger: false });
  c.on("error", e => console.error("imap:", e.message));
  c.on("close", () => (conn = undefined));
  await c.connect();
  return c;
})().catch(e => { conn = undefined; throw e; }));

async function box<T>(path: string, fn: (c: ImapFlow) => Promise<T>) {
  const c = await client(), lock = await c.getMailboxLock(path);
  try { return await fn(c); } finally { lock.release(); }
}

let folderCache: any[] = [];
async function folders() {
  const list = await (await client()).list({ statusQuery: { unseen: true } });
  return (folderCache = list.filter(f => !f.flags.has("\\Noselect") && f.path != "Notes").map(f => ({ // Notes = iCloud notes, not mail
    path: f.path, name: f.name, use: f.path == "INBOX" ? "\\Inbox" : f.specialUse || null, unseen: f.status?.unseen || 0,
  })));
}
const special = async (use: string) => (folderCache.length ? folderCache : await folders()).find(f => f.use == use)?.path;

const hasAttachment = (n: any): boolean => n?.disposition == "attachment" || (n?.childNodes || []).some(hasAttachment);

// The last 100 messages in a folder, or the 100 newest search results.
const list = (f: string, q: string) => box(f, async c => {
  const exists = (c.mailbox as any).exists;
  const range = q ? ((await c.search({ or: [{ subject: q }, { from: q }, { to: q }, { body: q }] }, { uid: true })) || []).slice(-100)
    : exists ? `${Math.max(1, exists - 99)}:*` : [];
  if (!range.length) return [];
  const out = [];
  for await (const m of c.fetch(range, { envelope: true, flags: true, bodyStructure: true, internalDate: true }, { uid: !!q })) out.push({
    uid: m.uid, from: m.envelope?.from?.[0], to: m.envelope?.to || [], subject: m.envelope?.subject || "",
    date: m.internalDate || m.envelope?.date, seen: m.flags?.has("\\Seen"), flagged: m.flags?.has("\\Flagged"), att: hasAttachment(m.bodyStructure),
  });
  return out.sort((a, b) => +new Date(b.date!) - +new Date(a.date!)); // newest (by arrival) first
});

const parsed = (f: string, uid: string) => box(f, async c => {
  const m = await c.fetchOne(uid, { source: true, flags: true }, { uid: true });
  if (!m) throw new Error("Message not found");
  await c.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
  return { mail: await simpleParser(m.source!), flagged: m.flags?.has("\\Flagged") };
});

async function msg(f: string, uid: string) {
  const { mail, flagged } = await parsed(f, uid);
  let html = mail.html || "";
  for (const a of mail.attachments) if (a.cid) html = html.replaceAll(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content.toString("base64")}`);
  const addr = (x: any) => (x ? [].concat(x).flatMap((v: any) => v.value) : []);
  return {
    uid: Number(uid), flagged, subject: mail.subject || "", date: mail.date, html, text: mail.text || "",
    from: addr(mail.from)[0], replyTo: addr(mail.replyTo)[0], to: addr(mail.to), cc: addr(mail.cc),
    messageId: mail.messageId, references: [].concat((mail.references as any) || []),
    attachments: mail.attachments.map((a, i) => ({ i, name: a.filename || `attachment-${i}`, size: a.size, inline: !!a.cid && !a.filename })).filter(a => !a.inline),
  };
}

async function act({ f, uid, act }: any) {
  const flag = { seen: "\\Seen", unseen: "\\Seen", star: "\\Flagged", unstar: "\\Flagged" }[act as string];
  if (flag) return box(f, c => ["seen", "star"].includes(act) ? c.messageFlagsAdd(uid, [flag], { uid: true }) : c.messageFlagsRemove(uid, [flag], { uid: true }));
  let to = act == "archive" ? (await special("\\Archive")) || "Archive" : await special("\\Trash");
  if (act == "archive" && to == "Archive") await (await client()).mailboxCreate("Archive").catch(() => {});
  if (!to || to == f) return box(f, c => c.messageDelete(uid, { uid: true })); // already in Trash: delete for good
  return box(f, c => c.messageMove(uid, to!, { uid: true }));
}

async function send(b: any) {
  const mail = { from: env.FROM || env.EMAIL, to: b.to, cc: b.cc || undefined, subject: b.subject, text: b.text,
    inReplyTo: b.inReplyTo, references: b.references, date: new Date(),
    messageId: `<${crypto.randomUUID()}@${String(env.EMAIL).split("@")[1]}>` };
  await smtp.sendMail(mail);
  const sent = await special("\\Sent"); // keep a copy in Sent
  if (sent) await (await client()).append(sent, await new MailComposer(mail).compile().build(), ["\\Seen"]);
  return { ok: true };
}

const api: Record<string, (p: URLSearchParams, b: any) => Promise<any>> = {
  "/api/folders": async () => ({ me: [env.EMAIL, env.FROM].join(" ").toLowerCase(), list: await folders() }),
  "/api/list": p => list(p.get("f") || "INBOX", p.get("q") || ""),
  "/api/msg": p => msg(p.get("f")!, p.get("uid")!),
  "/api/act": (_, b) => act(b),
  "/api/send": (_, b) => send(b),
};

// Without APP_PASSWORD it only serves localhost; with it (in the cloud) the browser asks for a password.
const host = env.HOST || "127.0.0.1", pw = env.APP_PASSWORD;
const allowed = (req: Request, url: URL) => pw
  ? atob(req.headers.get("authorization")?.slice(6) || "").split(":").slice(1).join(":") === pw
  : ["localhost", "127.0.0.1"].includes(url.hostname);

const server = Bun.serve({
  hostname: host, port: Number(env.PORT || 8025),
  async fetch(req) {
    const url = new URL(req.url), p = url.searchParams;
    if (!allowed(req, url)) return new Response("", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="minimail"' } });
    if (url.pathname == "/") return new Response(Bun.file(`${dir}/index.html`));
    if (req.method == "POST" && req.headers.get("content-type") != "application/json") return new Response("", { status: 415 });
    try {
      if (url.pathname == "/api/att") {
        const a = (await parsed(p.get("f")!, p.get("uid")!)).mail.attachments[Number(p.get("i"))];
        return new Response(a.content, { headers: { "Content-Type": a.contentType,
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.filename || "attachment")}` } });
      }
      const fn = api[url.pathname];
      if (!fn) return new Response("", { status: 404 });
      return Response.json(await fn(p, req.method == "POST" ? await req.json() : null));
    } catch (e: any) {
      console.error(url.pathname, e.message);
      return Response.json({ error: e.responseText || e.message }, { status: 500 });
    }
  },
});
console.log(`${server.url} · ${env.EMAIL || "no EMAIL in .env"}`);
