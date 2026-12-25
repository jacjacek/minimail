// Gmail, played by a small server that keeps mail the way Gmail does: a message once, with labels for folders. Deleting
// it from a folder only takes the label off, All Mail holds everything but Spam and Trash, a second message with the same
// Message-ID is taken for the first one, and what goes out over SMTP is put in Sent.
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import net, { type AddressInfo, type Socket } from "node:net";
import { accountsFrom, accountTyped } from "../src/accounts";
import { createApp } from "../src/app";
import { createMailbox, type Config, type Mailbox } from "../src/core";
import { memoryStore } from "../src/store";

type Msg = { id: number; raw: string; mid: string; labels: Set<string>; flags: Set<string>; uid: Record<string, number> };
const ALL = "[Gmail]/Wszystkie", SENT = "[Gmail]/Wys&AUI-ane", DRAFTS = "[Gmail]/Wersje robocze", TRASH = "[Gmail]/Kosz", SPAM = "[Gmail]/Spam";
const START: Record<string, string> = { // as LIST names them, on an account in Polish: name → its special use
  INBOX: "", [ALL]: "\\All", [SENT]: "\\Sent", [DRAFTS]: "\\Drafts", [TRASH]: "\\Trash", [SPAM]: "\\Junk",
  "[Gmail]/Oznaczone gwiazdk&AQU-": "\\Flagged", "[Gmail]/Wa&AXw-ne": "\\Important", Archive: "", Work: "",
};
const PASSWORD = "abcdefghijklmnop";
let folders: Record<string, string>, msgs: Msg[], next: number, smtpAuth: string[];
const inbox = new Set<Socket>(); // connections with the Inbox open, which hear of new mail

const inside = (m: Msg, f: string) => (f == ALL ? !m.labels.has(TRASH) && !m.labels.has(SPAM) : m.labels.has(f));
const inFolder = (f: string) => msgs.filter(m => inside(m, f)).map(m => ((m.uid[f] ||= next++), m)).sort((a, b) => a.uid[f] - b.uid[f]);
const head = (m: Msg, k: string) => m.raw.match(new RegExp(`^${k}: (.*)$`, "mi"))?.[1].trim() || "";
function store(raw: string, label: string, flags: string[] = []) {
  const mid = raw.match(/^Message-ID: (.*)$/mi)?.[1].trim() || "";
  let m = msgs.find(x => x.mid == mid); // the first one stays, with the new label
  if (!m) msgs.push((m = { id: next++, raw, mid, labels: new Set(), flags: new Set(flags), uid: {} }));
  if (label != ALL) m.labels.add(label);
  return m;
}
function move(m: Msg, from: string, to: string) {
  if (to == TRASH || to == SPAM) m.labels.clear(); else m.labels.delete(from);
  if (to != ALL) m.labels.add(to);
  delete m.uid[from];
  return (m.uid[to] = next++);
}
const add = (n: number, subject: string, labels: string[], from = "Anna <anna@example.org>", flags: string[] = []) => {
  const m = store(`Message-ID: <m${n}@x>\r\nFrom: ${from}\r\nTo: me@gmail.com\r\nSubject: ${subject}\r\nDate: Thu, 0${n} Dec 2026 10:00:00 +0000\r\n\r\nBody ${n}\r\n`, labels[0], flags);
  for (const l of labels) if (l != ALL) m.labels.add(l);
  return m;
};

function address(s: string) {
  const [, name, user, host] = s.match(/^(?:"?([^"<]*?)"? <)?([^@<>]+)@([^>]+)>?$/) || [];
  return user ? `((${name ? `"${name}"` : "NIL"} NIL "${user}" "${host}"))` : "NIL";
}
function imap(s: Socket) {
  let open = "", buf = Buffer.alloc(0), idle = "";
  const say = (l: string) => s.write(Buffer.from(l + "\r\n", "utf8"));
  const pick = (set: string) => {
    const list = inFolder(open), top = list.at(-1)?.uid[open] || 0;
    const ranges = set.split(",").map(r => r.split(":").map(x => (x == "*" ? top : Number(x))));
    return list.filter(m => ranges.some(([a, b = a]) => m.uid[open] >= Math.min(a, b) && m.uid[open] <= Math.max(a, b)));
  };
  const bare = (x: string) => x.replace(/^"|"$/g, "");
  function run(line: string, literal?: Buffer) {
    const [, tag, uid, cmd, rest = ""] = line.match(/^(\S+) (UID )?(\S+) ?(.*)$/s)!, ok = (t = "Success") => say(`${tag} OK ${t}`);
    switch (cmd.toUpperCase()) {
      case "CAPABILITY": say("* CAPABILITY IMAP4rev1 UIDPLUS MOVE IDLE NAMESPACE SPECIAL-USE LIST-STATUS LIST-EXTENDED X-GM-EXT-1"); return ok();
      case "LOGIN": return bare(rest.split(" ")[1]) == PASSWORD ? ok() : say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)`);
      case "NAMESPACE": say('* NAMESPACE (("" "/")) NIL NIL'); return ok();
      case "LIST": case "LSUB": {
        if (/^"" ""/.test(rest)) { say('* LIST (\\Noselect) "/" "/"'); return ok(); }
        say(`* ${cmd.toUpperCase()} (\\HasChildren \\Noselect) "/" "[Gmail]"`);
        for (const [f, use] of Object.entries(folders)) {
          if (rest.includes("INBOX") && f != "INBOX") continue;
          say(`* ${cmd.toUpperCase()} (\\HasNoChildren${use && " " + use}) "/" "${f}"`);
          if (/STATUS/.test(rest)) say(`* STATUS "${f}" (UNSEEN ${inFolder(f).filter(m => !m.flags.has("\\Seen")).length})`);
        }
        return ok();
      }
      case "SELECT": case "EXAMINE": {
        open = bare(rest); inbox[open == "INBOX" ? "add" : "delete"](s);
        if (!(open in folders)) return say(`${tag} NO [NONEXISTENT] Unknown Mailbox`);
        say("* FLAGS (\\Seen \\Flagged \\Draft \\Deleted)"); say("* OK [PERMANENTFLAGS (\\Seen \\Flagged \\Draft \\Deleted \\*)]");
        say("* OK [UIDVALIDITY 1]"); say(`* ${inFolder(open).length} EXISTS`); say("* 0 RECENT"); say(`* OK [UIDNEXT ${next}]`);
        return ok("[READ-WRITE] selected");
      }
      case "STATUS": { const f = bare(rest.split(" (")[0]); say(`* STATUS "${f}" (UNSEEN ${inFolder(f).filter(m => !m.flags.has("\\Seen")).length})`); return ok(); }
      case "CREATE": folders[bare(rest)] = ""; return ok();
      case "SEARCH": {
        let list = inFolder(open);
        const text = [...rest.matchAll(/(SUBJECT|FROM|TO|BODY) (?:"([^"]*)"|(\S+))/g)].map(x => (x[2] || x[3]).toLowerCase());
        const id = rest.match(/X-GM-MSGID "?(\d+)/)?.[1], mid = rest.match(/HEADER "?message-id"? "?(<[^>]+>)/i)?.[1], set = rest.match(/UID ([\d:*,]+)/)?.[1];
        if (id) list = list.filter(m => m.id == Number(id));
        if (mid) list = list.filter(m => m.mid == mid);
        if (set) list = list.filter(m => pick(set).includes(m));
        if (text.length) list = list.filter(m => text.some(t => m.raw.toLowerCase().includes(t)));
        if (/UNSEEN/.test(rest)) list = list.filter(m => !m.flags.has("\\Seen"));
        say(`* SEARCH ${list.map(m => m.uid[open]).join(" ")}`); return ok();
      }
      case "FETCH": {
        const [, set, what] = rest.match(/^(\S+) (.*)$/s)!, list = inFolder(open), nums = set.split(":").map(x => (x == "*" ? list.length : Number(x)));
        for (const m of uid ? pick(set) : list.slice(nums[0] - 1, nums.at(-1))) {
          const out = [`UID ${m.uid[open]}`, `X-GM-MSGID ${m.id}`], [top, body] = m.raw.split("\r\n\r\n");
          const lit = (k: string, v: string) => out.push(`${k} {${Buffer.byteLength(v)}}\r\n${v}`);
          if (/FLAGS/.test(what)) out.push(`FLAGS (${[...m.flags].join(" ")})`);
          // The folder it's asked in isn't among them, as in Gmail.
          if (/X-GM-LABELS/.test(what)) out.push(`X-GM-LABELS (${[...m.labels].filter(l => l != open).map(l => (l == "INBOX" ? '"\\\\Inbox"' : `"${l}"`)).join(" ")})`);
          if (/ENVELOPE/.test(what)) {
            const from = address(head(m, "From")), irt = head(m, "In-Reply-To");
            out.push(`ENVELOPE ("${head(m, "Date")}" "${head(m, "Subject")}" ${from} ${from} ${from} ${address(head(m, "To"))} NIL NIL ${irt ? `"${irt}"` : "NIL"} "${m.mid}")`);
          }
          if (/BODYSTRUCTURE/.test(what)) out.push(`BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" ${body.length} 1 NIL NIL NIL)`);
          if (/INTERNALDATE/.test(what)) out.push(`INTERNALDATE "${head(m, "Date").replace(/^\w+, (\d+) (\w+) (\d+)/, "$1-$2-$3")}"`);
          if (/RFC822.SIZE/.test(what)) out.push(`RFC822.SIZE ${m.raw.length}`);
          if (/HEADER.FIELDS/.test(what)) lit("BODY[HEADER.FIELDS (REFERENCES)]", "\r\n");
          if (/BODY.PEEK\[\]/.test(what)) lit("BODY[]", m.raw);
          if (/BODY.PEEK\[1\]/.test(what)) lit("BODY[1]<0>", body);
          say(`* ${list.indexOf(m) + 1} FETCH (${out.join(" ")})`);
        }
        return ok();
      }
      case "STORE": {
        const [, set, sign, flags] = rest.match(/^(\S+) ([+-])FLAGS(?:\.SILENT)? \((.*)\)$/)!;
        for (const m of pick(set)) for (const x of flags.split(" ")) sign == "+" ? m.flags.add(x) : m.flags.delete(x);
        return ok();
      }
      case "EXPUNGE":
        for (const m of pick(rest || "1:*")) if (m.flags.has("\\Deleted")) {
          say(`* ${inFolder(open).indexOf(m) + 1} EXPUNGE`);
          m.flags.delete("\\Deleted"); m.labels.delete(open); delete m.uid[open];
          if (open == TRASH || open == SPAM) msgs = msgs.filter(x => x != m); // only there is it gone
        }
        return ok();
      case "MOVE": {
        const [, set, to] = rest.match(/^(\S+) (.*)$/)!, list = pick(set), from = open;
        const was = list.map(m => m.uid[from]), seq = list.map(m => inFolder(from).indexOf(m) + 1), now = list.map(m => move(m, from, bare(to)));
        say(`* OK [COPYUID 1 ${was.join(",")} ${now.join(",")}] (Success)`);
        for (const n of seq.reverse()) if (from != ALL || [TRASH, SPAM].includes(bare(to))) say(`* ${n} EXPUNGE`);
        return ok();
      }
      case "APPEND": {
        const [, f, flags = ""] = rest.match(/^("[^"]*"|\S+)(?: \(([^)]*)\))?/)!, m = store(literal!.toString(), bare(f), flags.split(" ").filter(Boolean));
        inFolder(bare(f));
        return ok(`[APPENDUID 1 ${m.uid[bare(f)]}] (Success)`);
      }
      case "IDLE": idle = tag; return say("+ idling");
      case "LOGOUT": say("* BYE"); ok(); return s.end();
      default: return ok(); // ID, ENABLE, NOOP, CHECK, CLOSE, …
    }
  }
  s.on("error", () => {}); s.on("close", () => inbox.delete(s));
  s.on("data", d => {
    buf = Buffer.concat([buf, d as Buffer]);
    for (;;) {
      const at = buf.indexOf("\r\n"); if (at < 0) return;
      const line = buf.subarray(0, at).toString(), size = Number(line.match(/\{(\d+)\+?\}$/)?.[1] || 0);
      if (size && !line.endsWith("+}") && !(s as any).asked) { (s as any).asked = true; say("+ go ahead"); }
      if (size && buf.length < at + 2 + size + 2) return;
      (s as any).asked = false;
      const literal = size ? Buffer.from(buf.subarray(at + 2, at + 2 + size)) : undefined;
      buf = buf.subarray(at + 2 + (size ? size + 2 : 0));
      if (idle) { say(`${idle} OK done`); idle = ""; } else run(line, literal);
    }
  });
  say("* OK Gimap ready");
}
function smtp(s: Socket) {
  let data = "", body = false;
  s.on("error", () => {});
  s.on("data", d => {
    data += d;
    for (;;) {
      const end = body ? "\r\n.\r\n" : "\r\n", at = data.indexOf(end); if (at < 0) return;
      const line = data.slice(0, at); data = data.slice(at + end.length);
      if (body) { body = false; store(line, SENT, ["\\Seen"]); s.write("250 OK\r\n"); }
      else if (/^EHLO/i.test(line)) s.write("250-smtp.gmail.com\r\n250 AUTH PLAIN\r\n");
      else if (/^AUTH/i.test(line)) { smtpAuth = Buffer.from(line.split(" ")[2], "base64").toString().split("\0"); s.write("235 OK\r\n"); }
      else if (/^DATA/i.test(line)) { body = true; s.write("354 go\r\n"); }
      else if (/^QUIT/i.test(line)) s.end("221 bye\r\n");
      else s.write("250 OK\r\n");
    }
  });
  s.write("220 smtp.gmail.com\r\n");
}

// Every connection comes here instead, whatever its host; which one was asked for is noted.
const hosts = new Set<string>(), real = net.connect, servers = [net.createServer(imap), net.createServer(smtp)];
const spy = spyOn(net, "connect").mockImplementation(((o: any, ...rest: any[]) => { hosts.add(o.host); return (real as any)({ ...o, host: "127.0.0.1", servername: undefined }, ...rest); }) as any);
const port = (s: net.Server) => String((s.address() as AddressInfo).port);
let cfg: Config, mb: Mailbox;
beforeAll(async () => { for (const s of servers) await new Promise<void>(r => s.listen(0, "127.0.0.1", r)); });
afterAll(() => { spy.mockRestore(); for (const s of servers) s.close(); });
beforeEach(() => {
  folders = { ...START }; msgs = []; next = 100; smtpAuth = [];
  cfg = { EMAIL: "me@gmail.com", PASSWORD: "abcd efgh ijkl\u00a0mnop", IMAP_PORT: port(servers[0]), SMTP_PORT: port(servers[1]) }; // as Google shows it
  mb = createMailbox(cfg, { idleMs: 200 });
});
const labels = (n: number) => [...(msgs.find(m => m.mid == `<m${n}@x>`)?.labels || [])];
const all = async (q: string) => (await mb.threads("INBOX", `in:all ${q}`)).list;

test("an address at Gmail is enough: its servers, and an app password pasted with its spaces", async () => {
  add(1, "Hello", ["INBOX"]);
  expect((await mb.threads("INBOX")).list.map(t => t.subject)).toEqual(["Hello"]);
  await mb.send({ to: "anna@example.org", subject: "Hi", text: "Hi" });
  expect([...hosts].sort()).toEqual(["imap.gmail.com", "smtp.gmail.com"]);
  expect(smtpAuth.slice(1)).toEqual(["me@gmail.com", PASSWORD]);
});

test("All Mail is the archive, not a label called Archive, and views don't count unread mail again", async () => {
  add(1, "Hello", ["INBOX", "[Gmail]/Wa&AXw-ne"]);
  const list = await mb.folders(), by = (use: string) => list.filter(f => f.use == use);
  expect(by("\\Archive")).toEqual([{ path: "[Gmail]/Wszystkie", name: "Wszystkie", use: "\\Archive", unseen: 0, view: true }]);
  expect(by("\\Important")[0]).toMatchObject({ unseen: 0, view: true });
  expect(by("\\Flagged")[0].view).toBe(true);
  expect(by("\\Inbox")[0].unseen).toBe(1);
  expect(list.find(f => f.path == "Archive")!.use).toBeNull();
});

test("archiving takes the Inbox label off, and undo puts it back", async () => {
  add(1, "Hello", ["INBOX", "Work"]);
  const [{ msgs: [m] }] = (await mb.threads("INBOX")).list;
  const { undo } = await mb.act([m], "archive");
  expect(labels(1)).toEqual(["Work"]);
  for (const u of undo) await mb.act(u.uids.map(uid => ({ f: u.f, uid })), "move", u.to);
  expect(labels(1).sort()).toEqual(["INBOX", "Work"]);
});

test("in:all finds a message once, leaves drafts out, and archives, moves or snoozes what it finds out of the Inbox", async () => {
  add(1, "Plan A", ["INBOX", "Work", "[Gmail]/Wa&AXw-ne"]); add(2, "Plan B", ["INBOX"]); add(3, "Plan C", ["INBOX"]); add(4, "Plan D", [ALL]);
  add(5, "Plan E", [DRAFTS], "me@gmail.com", ["\\Draft"]);
  const found = await all("plan");
  expect(found.map(t => [t.subject, t.count])).toEqual([["Plan D", 1], ["Plan C", 1], ["Plan B", 1], ["Plan A", 1]]);
  const [d, c, b, a] = found.map(t => t.msgs);
  const { undo } = await mb.act([...a, ...d], "archive");
  expect(labels(1).sort()).toEqual(["Work", "[Gmail]/Wa&AXw-ne"]);
  expect(undo.map(u => [u.uids.length, u.to])).toEqual([[1, "INBOX"]]); // only the one that was there goes back
  await mb.act(b, "move", "Work");
  expect(labels(2)).toEqual(["Work"]);
  const { folder, moved } = await mb.snooze(c);
  expect(labels(3)).toEqual(["Snoozed in minimail"]);
  expect((await mb.folders()).find(f => f.path == folder)!.use).toBe("\\Snoozed");
  await mb.unsnooze(folder, moved);
  expect(labels(3)).toEqual(["INBOX"]);
});

test("a draft saved again replaces the one before it for good, and one that goes out later is still found", async () => {
  const wakes: number[] = [], jobs = memoryStore();
  const app = createApp({}, { store: jobs, wakeAt: async t => { wakes.push(t); } }, { trustLoopback: true, mailboxes: [mb] });
  const save = async (d: object) => {
    const body = new FormData();
    body.append("json", JSON.stringify({ to: "anna@example.org", subject: "Hi", ...d }));
    return (await app.fetch(new Request("http://localhost/api/draft", { method: "POST", body }))).json() as Promise<{ uid: number; mid: string }>;
  };
  const one = await save({ text: "First" });
  const later = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mid: one.mid, at: Date.now() + 60_000 }) };
  expect((await app.fetch(new Request("http://localhost/api/schedule", later))).status).toBe(200);
  const two = await save({ text: "Second", draft: one.uid, mid: one.mid });
  expect(msgs.length).toBe(1);
  expect(msgs[0].raw).toContain("Second");
  expect((await mb.threads("[Gmail]/Wersje robocze")).list.length).toBe(1);

  for (const [k, j] of await jobs.list<any>("job:")) { expect(j.mid).toBe(two.mid); await jobs.put(k, { ...j, at: 1 }); }
  await app.wake();
  expect(msgs.map(m => [...m.labels])).toEqual([[SENT]]); // sent once, one copy in Sent, no draft left
  expect(msgs[0].raw).toContain("Second");
});

test("a rule: its form shows the mail it finds, and saved it sorts that mail and what comes after", async () => {
  const app = createApp({}, { store: memoryStore(), wakeAt: async () => {} }, { trustLoopback: true, mailboxes: [mb] });
  const ask = async (path: string, body?: object) => (await app.fetch(new Request("http://localhost/api/rules" + path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))).json();
  for (let i = 1; i <= 5; i++) add(i, `No. ${i}`, ["INBOX"], i == 3 ? "Ola <ola@example.org>" : "Shop <news@shop.com>");
  expect(await ask("/test?q=from:news@shop.com")).toMatchObject({ n: 4, some: [5, 4, 2, 1].map(i => ({ from: { name: "Shop", address: "news@shop.com" }, subject: `No. ${i}`, date: `2026-12-0${i}T10:00:00.000Z` })) });
  const rule = { q: "from:news@shop.com", act: "move", to: "Work", read: true };
  const saved = await Promise.all([ask("", { rule, existing: true }), ask("", { rule, existing: true })]); // tapped twice
  expect(saved.map(d => [d.n, d.list.length])).toEqual([[4, 1], [0, 1]]);
  expect([1, 2, 3, 4, 5].map(labels)).toEqual([["Work"], ["Work"], ["INBOX"], ["Work"], ["Work"]]);
  expect(saved[0].undo).toEqual([{ f: "Work", uids: expect.any(Array), to: "INBOX" }]);
});

test("an account whose password isn't set yet is left out, and the others work on", () => {
  const env = { EMAIL: "me@icloud.com", PASSWORD: "x", EMAIL_2: "a@gmail.com", EMAIL_3: "b@gmail.com", PASSWORD_3: "y" };
  expect(accountsFrom(env).map(a => a.EMAIL)).toEqual(["me@icloud.com", "b@gmail.com"]);
});

// ---- accounts added in the app ----
const typed = (email: string, password = cfg.PASSWORD) => ({ email, password, name: 'Sam "S" <x>', imap: `imap.gmail.com:${cfg.IMAP_PORT}`, smtp: `smtp.gmail.com:${cfg.SMTP_PORT}` });
function running(kept = memoryStore()) {
  const app = createApp({ EMAIL: "me@gmail.com", PASSWORD: "x" }, { store: kept, wakeAt: async () => {} }, { trustLoopback: true, mailboxes: [mb], idleMs: 200 });
  const ask = async (path: string, body?: object, a = 0) => {
    const r = await app.fetch(new Request("http://localhost/api" + path, { headers: { "x-account": String(a), "content-type": "application/json" }, ...(body && { method: "POST", body: JSON.stringify(body) }) }));
    return { status: r.status, d: await r.json() as any };
  };
  return { app, kept, ask };
}
const kept9 = async (s: ReturnType<typeof memoryStore>) => [...(await s.list("")).keys()].filter(k => /9|b@gmail/.test(k) || k.startsWith("job:"));

test("an account is added in the app once Google lets it in, opens at once, and is there after a restart", async () => {
  const { app, kept, ask } = running(), heard: any[] = [], stop = app.live(m => heard.push(JSON.parse(m)));
  add(1, "Hello", ["INBOX"]);
  const no = await ask("/accounts/add", typed("b@gmail.com", "my google password"));
  expect(no).toEqual({ status: 400, d: { error: "Google didn't accept this. It takes an app password, not your Google password." } });
  expect((await kept.list("account:")).size).toBe(0);

  const [one, two] = await Promise.all([ask("/accounts/add", typed("b@gmail.com")), ask("/accounts/add", typed("B@gmail.com"))]); // tapped twice
  expect([one.d, two.d]).toEqual([{ ok: true, a: 9, email: "b@gmail.com", again: false }, { ok: true, a: 9, email: "B@gmail.com", again: true }]);
  expect(smtpAuth[1]).toBe("B@gmail.com"); // sending was tried too
  expect(heard).toContainEqual({ type: "accounts" });
  expect((await ask("/folders", undefined, 9)).d.identities).toEqual([{ name: "Sam S x", address: "B@gmail.com" }]);
  stop();

  const again = running(kept);
  expect((await again.ask("/threads?f=INBOX", undefined, 9)).d.list.map((t: any) => t.subject)).toEqual(["Hello"]);
  const list = await again.ask("/accounts");
  expect(list.d.list.map((x: any) => [x.a, x.email, x.added, x.unseen])).toEqual([[0, "me@gmail.com", false, 1], [9, "B@gmail.com", true, 1]]);
  expect(JSON.stringify(list.d)).not.toContain("abcd");
});

test("an open page hears of new mail in an account added after it opened", async () => {
  const { app, ask } = running(), heard: any[] = [], stop = app.live(m => heard.push(JSON.parse(m)));
  await ask("/accounts/add", typed("b@gmail.com"));
  await Bun.sleep(100);
  for (const s of inbox) s.write("* 1 EXISTS\r\n");
  await Bun.sleep(500);
  stop();
  expect(heard.filter(m => m.a == 9).map(m => m.kind)).toContain("exists");
});

test("removing an account brings its snoozed mail back and leaves nothing of it, and its number is never used again", async () => {
  const { kept, ask, app } = running();
  await ask("/accounts/add", typed("b@gmail.com"));
  add(1, "Hello", ["INBOX"]); add(2, "Other", ["INBOX"]);
  const [t] = (await ask("/threads?f=INBOX&q=Other", undefined, 9)).d.list;
  await ask("/snooze", { items: t.msgs.map(({ f, uid }: any) => ({ f, uid })), until: Date.now() + 864e5 }, 9);
  await ask("/rules", { rule: { q: "from:x@example.org", act: "archive" } }, 9);
  await ask("/threads?f=INBOX", undefined, 9);
  expect(labels(2)).toEqual(["Snoozed in minimail"]);
  expect((await kept9(kept)).length).toBeGreaterThan(3);

  expect((await ask("/accounts/remove", { a: 9 })).d).toEqual({ ok: true, left: 0 });
  expect(labels(2)).toEqual(["INBOX"]);
  expect(await kept9(kept)).toEqual([]);
  expect(await ask("/act", { items: [{ f: "INBOX", uid: 1 }], act: "trash" }, 9)).toEqual({ status: 404, d: { error: "This account isn't in minimail any more" } });
  expect((await ask("/accounts/remove", { a: 9 })).status).toBe(200);
  expect((await ask("/accounts/add", typed("c@gmail.com"))).d.a).toBe(10);
  expect([...app.accounts.keys()]).toEqual([0, 10]);
});

test("the accounts set on the server are changed there, not in the app", async () => {
  const { ask, kept } = running();
  expect((await ask("/accounts/add", typed("Me@gmail.com"))).d.error).toBe("This account is in minimail already, set on the server");
  expect((await ask("/accounts/remove", { a: 0 })).status).toBe(400);
  expect((await kept.list("account:")).size).toBe(0);
});

test("what's typed for an account: a password goes only to a server that's known or named", () => {
  const no = (b: object) => { try { accountTyped(b); return ""; } catch (e: any) { return e.message; } };
  expect(accountTyped({ email: " a@icloud.com ", password: " abcd-efgh\n" })).toEqual({ EMAIL: "a@icloud.com", PASSWORD: "abcd-efgh" });
  expect(no({ email: "a@example.com", password: "x" })).toStartWith("Fill in the IMAP and SMTP servers");
  expect(no({ email: "a@example.com", password: "x", imap: "imap.example.com" })).toStartWith("Fill in the IMAP and SMTP servers");
  expect(no({ email: "a@example.com", password: "x", imap: "https://x/", smtp: "x" })).toBe("The IMAP server should look like imap.example.com");
  expect(no({ email: "you", password: "x" })).toStartWith("Type the whole address");
  expect(no({ email: "a@gmail.com", password: " " })).toBe("Type the password");
  const mine = accountTyped({ email: "a@example.com", password: "x", name: "A", imap: "imap.gmail.com", smtp: "smtp.example.com:465" });
  expect(mine).toMatchObject({ FROM: '"A" <a@example.com>', IMAP_HOST: "imap.gmail.com", SMTP_HOST: "smtp.example.com", SMTP_PORT: "465" });
  expect(accountTyped({ email: "a@example.com", password: "y" }, mine)).toEqual({ ...mine, PASSWORD: "y" }); // a new password: the rest stays
});
