// Notes kept as messages in a folder of the mailbox, over a small IMAP server that keeps each folder apart, as iCloud does.
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import net, { type AddressInfo, type Socket } from "node:net";
import { simpleParser } from "mailparser";
import { createApp } from "../src/app";
import { createMailbox, type Config, type Mailbox } from "../src/core";
import { NOTES } from "../src/notes";
import { memoryStore } from "../src/store";

type Msg = { uid: number; raw: Buffer; flags: string[] };
let folders: Record<string, Msg[]>, next: number, ran: string[], trips: Record<string, (s: Socket) => boolean | void>;
const TRASH = "Deleted Messages";
const put = (f: string, raw: string | Buffer, flags: string[] = []) => { const m = { uid: next++, raw: Buffer.from(raw as string), flags }; (folders[f] ||= []).push(m); return m.uid; };

function imap(s: Socket) {
  let open = "", buf = Buffer.alloc(0), asked = false, idle = "";
  const say = (l: string | Buffer) => s.write(Buffer.concat([Buffer.from(l as string), Buffer.from("\r\n")]));
  const bare = (x: string) => x.replace(/^"|"$/g, "");
  const pick = (set: string) => folders[open].filter(m => set.split(",").some(r => { const [a, b = a] = r.split(":").map(x => (x == "*" ? Infinity : Number(x))); return m.uid >= a && m.uid <= b; }));
  function drop(list: Msg[]) {
    for (const m of list) { say(`* ${folders[open].indexOf(m) + 1} EXPUNGE`); folders[open] = folders[open].filter(x => x != m); }
  }
  function run(line: string, literal?: Buffer) {
    const [, tag, , name, rest = ""] = line.match(/^(\S+) (UID )?(\S+) ?(.*)$/s)!, cmd = name.toUpperCase(), ok = (t = "done") => say(`${tag} OK ${t}`);
    ran.push(cmd);
    if (trips[cmd]?.(s)) return;
    switch (cmd) {
      case "CAPABILITY": say("* CAPABILITY IMAP4rev1 UIDPLUS MOVE SPECIAL-USE"); return ok();
      case "LIST":
        if (/^"" ""/.test(rest)) { say('* LIST (\\Noselect) "/" ""'); return ok(); }
        for (const f of Object.keys(folders)) if (/[*%]/.test(rest) || rest.includes(`"${f}"`) || rest.endsWith(` ${f}`)) say(`* LIST (${f == TRASH ? "\\Trash" : ""}) "/" "${f}"`);
        return ok();
      case "STATUS": say(`* STATUS ${rest.replace(/ \(.*/, "")} (UNSEEN 0)`); return ok();
      case "SELECT":
        if (!folders[bare(rest)]) return say(`${tag} NO Mailbox doesn't exist`);
        open = bare(rest); say("* FLAGS (\\Seen \\Deleted)"); say("* OK [UIDVALIDITY 1]"); say(`* ${folders[open].length} EXISTS`); return ok("[READ-WRITE]");
      case "CREATE": folders[bare(rest)] ||= []; return ok();
      case "SEARCH": {
        const mid = rest.match(/<[^>]+>/)?.[0];
        say(`* SEARCH ${folders[open].filter(m => !mid || m.raw.includes(`Message-ID: ${mid}`)).map(m => m.uid).join(" ")}`); return ok();
      }
      case "FETCH": {
        const [, set, what] = rest.match(/^(\S+) (.*)$/s)!;
        for (const m of pick(set)) {
          const at = folders[open].indexOf(m) + 1, most = what.match(/\[\]<0\.(\d+)>/)?.[1];
          if (/ENVELOPE/.test(what)) say(`* ${at} FETCH (UID ${m.uid} ENVELOPE (NIL NIL NIL NIL NIL NIL NIL NIL NIL "${m.raw.toString().match(/^Message-ID: (.*)$/mi)?.[1] || ""}"))`);
          else if (most) { const cut = m.raw.subarray(0, Number(most)); say(Buffer.concat([Buffer.from(`* ${at} FETCH (UID ${m.uid} INTERNALDATE "03-Dec-2026 10:00:00 +0000" BODY[]<0> {${cut.length}}\r\n`), cut, Buffer.from(")")])); }
          else say(`* ${at} FETCH (UID ${m.uid} FLAGS (${m.flags.join(" ")}))`);
        }
        return ok();
      }
      case "STORE": for (const m of pick(rest.split(" ")[0])) m.flags.push("\\Deleted"); return ok();
      case "EXPUNGE": drop(pick(rest || "1:*").filter(m => m.flags.includes("\\Deleted"))); return ok();
      case "MOVE": {
        const [, set, to] = rest.match(/^(\S+) (.*)$/)!, list = pick(set), now = list.map(m => put(bare(to), m.raw, m.flags));
        say(`* OK [COPYUID 1 ${list.map(m => m.uid).join(",")} ${now.join(",")}] moved`); drop(list); return ok();
      }
      case "APPEND": {
        const [, f, flags = ""] = rest.match(/^("[^"]*"|\S+)(?: \(([^)]*)\))?/)!;
        if (!folders[bare(f)]) return say(`${tag} NO [TRYCREATE] No such mailbox`);
        const uid = put(bare(f), literal!, flags.split(" ").filter(Boolean));
        if (trips.APPENDED?.(s)) return;
        return ok(`[APPENDUID 1 ${uid}] done`);
      }
      case "IDLE": idle = tag; return say("+ idling");
      case "LOGOUT": say("* BYE"); ok(); return s.end();
      default: return ok();
    }
  }
  s.on("error", () => {});
  s.on("data", d => {
    buf = Buffer.concat([buf, d as Buffer]);
    for (;;) {
      const at = buf.indexOf("\r\n"); if (at < 0) return;
      const line = buf.subarray(0, at).toString(), size = Number(line.match(/\{(\d+)\+?\}$/)?.[1] || 0);
      if (size && !line.endsWith("+}") && !asked) { asked = true; say("+ go ahead"); }
      if (size && buf.length < at + 2 + size + 2) return;
      asked = false;
      const literal = size ? Buffer.from(buf.subarray(at + 2, at + 2 + size)) : undefined;
      buf = buf.subarray(at + 2 + (size ? size + 2 : 0));
      if (idle) { say(`${idle} OK done`); idle = ""; } else run(line, literal);
    }
  });
  say("* OK ready");
}

const real = net.connect, server = net.createServer(imap);
const spy = spyOn(net, "connect").mockImplementation(((o: any, ...rest: any[]) => (real as any)({ ...o, host: "127.0.0.1", servername: undefined }, ...rest)) as any);
let cfg: Config, mb: Mailbox;
beforeAll(() => new Promise<void>(r => server.listen(0, "127.0.0.1", r)));
afterAll(() => { spy.mockRestore(); server.close(); });
beforeEach(() => {
  folders = { INBOX: [], [TRASH]: [] }; next = 1; ran = []; trips = {};
  cfg = { EMAIL: "me@example.com", NAME: "Me", PASSWORD: "x", IMAP_HOST: "imap.example.com", IMAP_PORT: String((server.address() as AddressInfo).port) } as Config;
  mb = createMailbox(cfg, { idleMs: 200 });
});
const texts = async () => (await mb.notes.list()).map(n => [n.title, n.text]);
const once = (cmd: string, fn: (s: Socket) => boolean | void) => { trips[cmd] = s => { delete trips[cmd]; return fn(s); }; };

test("the folder is made with the first note, and isn't among the mail folders", async () => {
  expect(await mb.notes.list()).toEqual([]);
  expect(folders[NOTES]).toBeUndefined();
  const { uid, id } = await mb.notes.save({ title: "Zakupy", text: "Mleko\nżółty ser  \n\n" });
  expect(await mb.notes.list()).toMatchObject([{ id, uid, title: "Zakupy", text: "Mleko\nżółty ser" }]);
  expect((await mb.folders()).map(f => f.path)).toEqual(["INBOX", TRASH]);
});

test("a note is a message any mail app can read: the title as its subject, read, from you to you", async () => {
  await mb.notes.save({ title: "Plan", text: "**Monday**\n- call Anna" });
  const [m] = folders[NOTES], mail = await simpleParser(m.raw);
  expect(mail.subject).toBe("Plan");
  expect(mail.text).toBe("**Monday**\n- call Anna");
  expect(mail.html).toContain("Monday</");
  expect(mail.from?.value[0].address).toBe("me@example.com");
  expect(m.flags).toEqual(["\\Seen"]);
});

test("a changed note takes the old one's place, and keeps its id", async () => {
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  const b = await mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "two" });
  expect([b.id, b.copy]).toEqual([a.id, false]);
  expect(await texts()).toEqual([["Plan", "two"]]);
  expect(folders[NOTES]).toHaveLength(1);
  expect(folders[TRASH]).toHaveLength(0); // each version of a note would fill the Trash
});

test("long lines, spaces and lines that look like quotes or a mail's own come back as they were", async () => {
  const text = `${"słowo ".repeat(300)}end\n  two in\n> quoted\nFrom here\n.\n\t=C5=82 100% 🙂\nhttps://example.com/${"x".repeat(200)}`;
  await mb.notes.save({ title: "Różne: “cytat” 🙂 " + "długi ".repeat(30).trim(), text });
  mb = createMailbox(cfg, { idleMs: 200 }); // read from the mailbox, not from what this one remembers
  expect(await texts()).toEqual([["Różne: “cytat” 🙂 " + "długi ".repeat(30).trim(), text]]);
});

test("changed on two devices at once, both versions stay", async () => {
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  await mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "from the phone" });
  const c = await mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "from the laptop" });
  expect(c.copy).toBe(true);
  expect(c.id).not.toBe(a.id);
  expect((await texts()).map(t => t[1]).sort()).toEqual(["from the laptop", "from the phone"]);
});

test("deleted on one device while you write in it on another, it's kept with what you wrote", async () => {
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  await mb.notes.remove(a);
  expect(await mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "two" })).toMatchObject({ id: a.id, copy: false });
  expect(await texts()).toEqual([["Plan", "two"]]);
});

test("a save whose answer got lost isn't a second note", async () => {
  const a = await mb.notes.save({ id: "note-aaaa", title: "Plan", text: "one", rev: "rev-00001", tried: ["rev-00001"] }); // saved, but the page never heard
  const b = await mb.notes.save({ id: "note-aaaa", uid: 0, title: "Plan", text: "one, two", rev: "rev-00002", tried: ["rev-00001", "rev-00002"] });
  expect([b.id, b.copy, b.uid == a.uid]).toEqual(["note-aaaa", false, false]);
  expect(await texts()).toEqual([["Plan", "one, two"]]);
});

test("the connection dropping right after a note is stored leaves one note, also once it's deleted", async () => {
  await mb.notes.list();
  once("APPENDED", s => { s.destroy(); return true; }); // asked again on a new connection, so it's stored twice
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  expect(folders[NOTES]).toHaveLength(2);
  expect(await texts()).toEqual([["Plan", "one"]]);
  await mb.notes.remove(a);
  expect(folders[NOTES]).toHaveLength(0);
});

test("an old version that can't be deleted shows beside the new one, and the save still counts", async () => {
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  trips.EXPUNGE = s => { s.destroy(); return true; };
  const b = await mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "two" });
  trips = {}; quiet.mockRestore();
  const list = await mb.notes.list();
  expect(list.map(n => n.text).sort()).toEqual(["one", "two"]);
  expect(new Set(list.map(n => n.id)).size).toBe(2);
  expect(list.find(n => n.text == "two")!.id).toBe(b.id);
});

test("mail you move into the folder is a note too; changed, the mail itself goes to Trash", async () => {
  folders[NOTES] = [];
  put(NOTES, "From: Anna <anna@example.org>\r\nSubject: =?utf-8?Q?Przepis_na_=C5=BCurek?=\r\nDate: Thu, 3 Dec 2026 10:00:00 +0000\r\nMessage-ID: <m1@x>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Zakwas</p><p>Kiełbasa</p>\r\n");
  const [n] = await mb.notes.list();
  expect(n).toMatchObject({ id: `mail-${n.uid}`, title: "Przepis na żurek", date: "2026-12-03T10:00:00.000Z" });
  expect(n.text).toMatch(/^Zakwas\s+Kiełbasa$/);
  const b = await mb.notes.save({ id: n.id, uid: n.uid, title: n.title, text: "Zakwas, więcej" });
  expect(b.id).not.toStartWith("mail-");
  expect(await texts()).toEqual([["Przepis na żurek", "Zakwas, więcej"]]);
  expect(folders[TRASH].map(m => m.raw.includes("<m1@x>"))).toEqual([true]);
});

test("a deleted note is in Trash, and undo brings it back", async () => {
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  const { back } = await mb.notes.remove(a);
  expect(await texts()).toEqual([]);
  expect(folders[TRASH]).toHaveLength(1);
  const { uid } = await mb.notes.restore(back!);
  expect(await mb.notes.list()).toMatchObject([{ id: a.id, uid, text: "one" }]);
  await expect(mb.notes.restore({ uid: 0, mid: "<gone@x>" })).rejects.toThrow("It isn't in Trash any more");
});

test("a UID that stands for another note now (the folder was made anew) isn't written over", async () => {
  await mb.notes.save({ id: "note-aaaa", title: "Mine", text: "keep me" });
  const [{ uid }] = await mb.notes.list();
  await mb.notes.save({ id: "note-bbbb", uid, title: "Other", text: "from before" });
  expect((await mb.notes.remove({ id: "note-cccc", uid })).back).toBeUndefined();
  expect((await texts()).map(t => t[0]).sort()).toEqual(["Mine", "Other"]);
});

test("a note without a word, or far too long, is refused, and nothing is touched", async () => {
  const a = await mb.notes.save({ title: "Plan", text: "one" });
  await expect(mb.notes.save({ id: a.id, uid: a.uid, title: " ", text: "\n" })).rejects.toThrow("There's nothing in this note");
  await expect(mb.notes.save({ id: a.id, uid: a.uid, title: "Plan", text: "x".repeat(2 ** 21) })).rejects.toThrow("too long");
  expect(await texts()).toEqual([["Plan", "one"]]);
});

test("each note is read once, however often they're listed", async () => {
  await mb.notes.save({ title: "One", text: "1" }); await mb.notes.save({ title: "Two", text: "2" });
  await mb.notes.list(); ran = [];
  await mb.notes.list();
  expect(ran).toContain("SEARCH");
  expect(ran).not.toContain("FETCH");
});

test("over the API: the other pages hear of a change, with who made it", async () => {
  const app = createApp({ LOCAL: "1", ...cfg } as any, { store: memoryStore(), wakeAt: async () => {} }, { trustLoopback: true }), said: any[] = [];
  await app.ready();
  const stop = app.live(m => said.push(JSON.parse(m)));
  const call = async (path: string, body?: unknown) => (await app.fetch(new Request(`http://localhost${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost" }, body: JSON.stringify(body) } : {}), { ip: "127.0.0.1" })).json() as any;
  const saved = await call("/api/notes/save?by=page-1", { id: "note-aaaa", rev: "rev-00001", title: "Plan", text: "one" });
  expect(saved).toMatchObject({ id: "note-aaaa", rev: "rev-00001", copy: false });
  expect((await call("/api/notes")).list).toMatchObject([{ id: "note-aaaa", uid: saved.uid, title: "Plan", text: "one" }]);
  expect(await call("/api/notes/save?by=page-1", { title: "", text: "" })).toEqual({ error: "There's nothing in this note" });
  expect(said.filter(m => m.kind == "notes")).toEqual([{ type: "changed", a: 0, kind: "notes", by: "page-1" }]);
  stop();
});
