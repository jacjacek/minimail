// Notes: each one is a message in a folder of its own in the mailbox, so they're wherever your mail is. With iCloud
// that's iCloud: it keeps them, and any mail app opens the folder. The subject is the title, the text is the note.
// A message can't be changed, so a changed note is a new message that takes the old one's place, as a draft is.
import type { ImapFlow, MailboxObject } from "imapflow";
import { simpleParser } from "mailparser";
import MailComposer from "nodemailer/lib/mail-composer";
import { isFormatted, toHtml } from "./format";
import { fail, json, jsonBody } from "./http";
import { queue } from "./rules";

export const NOTES = "Notes in minimail"; // not "Notes": iCloud and Gmail keep Apple's own notes in one called that
const MARK = "x-minimail-note"; // which note a message is, whatever its text
const MOST = 2 ** 20; // bytes of a message read, and so written, at most
/** id: the same for as long as the note lives; uid: the message it's in now; rev: that message's own, "" for mail. */
export type Note = { id: string; uid: number; rev: string; title: string; text: string; date: string };
/** uid: the message these words were changed from. tried: revs of saves whose answer never came. */
export type Typed = { id?: string; uid?: number; rev?: string; tried?: string[]; title?: string; text?: string };

// What it takes from the mailbox (src/core.ts).
type Deps = {
  from: { name: string; address: string };
  box<T>(path: string, fn: (c: ImapFlow) => Promise<T>, how?: { latest?: boolean }): Promise<T>;
  append(path: string, raw: Buffer): Promise<number>; // its UID, 0 when the server doesn't say
  create(path: string): Promise<unknown>;
  erase(path: string, uid: number): Promise<unknown>;
  move(path: string, uid: number, to: string): Promise<{ uid: number; mid: string }>;
  uidOf(path: string, mid: string): Promise<number | undefined>;
  trash(): Promise<string | undefined>;
};
const plain = (s?: string) => /^[\w-]{8,64}$/.test(s || "");
const byUid = (uid: number) => `mail-${uid}`; // the id of a message that has none of its own

export function createNotes({ from, box, append, create, erase, move, uidOf, trash }: Deps) {
  const domain = from.address.split("@")[1] || "minimail.local", inTurn = queue();
  const seen = new Map<number, Note>(); // by UID: a message never changes, so each is read once
  let validity: bigint | undefined, there = false; // whether the folder exists: it's made with the first note

  // Every message in the folder. One that came from elsewhere (mail you moved there) is a note too, known by its UID.
  function read() {
    return box(NOTES, async c => {
      const now = (c.mailbox as MailboxObject).uidValidity;
      if (validity != now) { seen.clear(); validity = now; }
      there = true;
      const uids = (await c.search({ all: true }, { uid: true })) || [], todo = uids.filter(u => !seen.has(u));
      for (const uid of seen.keys()) if (!uids.includes(uid)) seen.delete(uid);
      if (todo.length) for await (const m of c.fetch(todo.join(","), { source: { start: 0, maxLength: MOST }, internalDate: true }, { uid: true })) {
        if (!m.source) continue;
        const mail = await simpleParser(m.source), id = String(mail.headers.get(MARK) || "").trim();
        seen.set(m.uid, {
          id: plain(id) ? id : "", uid: m.uid, rev: plain(id) ? mail.messageId?.match(/^<note\.([\w-]+)@/)?.[1] || "" : "",
          title: mail.subject || "", text: (mail.text || "").replace(/\s+$/, ""), date: new Date(mail.date || m.internalDate || 0).toISOString(),
        });
      }
      return [...seen.values()].sort((a, b) => a.uid - b.uid);
    }, { latest: true }).catch(e => {
      if (!e.mailboxMissing) throw e;
      there = false; seen.clear();
      return [] as Note[];
    });
  }
  // Newest first, each with an id of its own. The same save stored twice (the connection dropped before the answer) is
  // one note. Two different messages with one id, as when the old one couldn't be deleted, both show: nothing is hidden.
  async function list(): Promise<Note[]> {
    const ids = new Set<string>(), revs = new Set<string>(), out: Note[] = [];
    for (const n of (await read()).reverse()) {
      if (n.rev && revs.has(n.rev)) continue;
      out.push({ ...n, id: n.id && !ids.has(n.id) ? n.id : byUid(n.uid) });
      revs.add(n.rev); ids.add(n.id);
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }

  // The messages a note you have here is in: the one it was read from (if that UID is still this note's: a folder made
  // anew counts from 1), and any that a save of it left, though its answer never came.
  function found(all: Note[], { id, uid, tried = [] }: Typed) {
    const was = uid ? all.find(n => n.uid == uid && (n.id == id || id == byUid(uid))) : undefined;
    return all.filter(n => n == was || (n.rev && (n.rev == was?.rev || tried.includes(n.rev))));
  }

  const save = (x: Typed) => inTurn(0, async () => {
    const title = String(x.title || "").replace(/\s+/g, " ").trim(), text = String(x.text || "").replace(/\r\n?/g, "\n").replace(/\s+$/, "");
    if (!title && !text.trim()) throw fail(400, "There's nothing in this note");
    const all = await read(), old = found(all, x);
    // The one it was changed from is gone, and the note is still here: it was changed elsewhere too. Both stay.
    const copy = !!x.uid && !old.length && all.some(n => n.id == x.id);
    const id = plain(x.id) && !/^mail-\d+$/.test(x.id!) && !copy ? x.id! : crypto.randomUUID(), rev = plain(x.rev) ? x.rev! : crypto.randomUUID(), date = new Date();
    const raw = await new MailComposer({
      from, to: from, subject: title, text, html: isFormatted(text) ? toHtml(text) : undefined,
      date, messageId: `<note.${rev}@${domain}>`, headers: { [MARK]: id },
    }).compile().build();
    if (raw.length > MOST) throw fail(413, "That's too long for one note");
    if (!there) await create(NOTES);
    const uid = (await append(NOTES, raw)) || (await read()).findLast(n => n.rev == rev)?.uid;
    if (!uid) throw fail(500, "Saved, but the server didn't say where");
    // It's saved by now, so a failure here isn't one of saving. Mail you moved there may have files: that goes to Trash.
    for (const n of old) await (n.id ? erase(NOTES, n.uid) : toTrash(n.uid)).catch((e: Error) => console.error("notes:", e.message));
    return { id, uid, rev, date: date.toISOString(), copy };
  });
  async function toTrash(uid: number) {
    const to = await trash();
    return to ? move(NOTES, uid, to) : (await erase(NOTES, uid), undefined);
  }
  // back: what restore() takes to undo it (none: there was nothing to delete, or no Trash to put it in).
  const remove = (x: Typed) => inTurn(0, async () => {
    const all = await read(), here = found(all, x), n = here.at(-1) || all.findLast(n => n.id && n.id == x.id); // or as it was changed elsewhere since
    for (const twin of here.slice(0, -1)) await erase(NOTES, twin.uid);
    return { ok: true, back: n && (await toTrash(n.uid)) };
  });
  const restore = (x: { uid?: number; mid?: string }) => inTurn(0, async () => {
    const at = await trash(), uid = at && (Number(x.uid) || (x.mid && (await uidOf(at, x.mid))));
    if (!uid) throw fail(404, "It isn't in Trash any more");
    const to = await move(at, uid, NOTES);
    return { ok: true, uid: to.uid || (to.mid && (await uidOf(NOTES, to.mid))) || 0 };
  });
  return { list, save, remove, restore };
}
export type Notes = ReturnType<typeof createNotes>;

export async function notesRoute(req: Request, notes: Notes) {
  const path = new URL(req.url).pathname.slice("/api/notes".length);
  if (req.method == "GET" && !path) return json({ list: await notes.list() });
  if (req.method == "POST") {
    const b = await jsonBody(req);
    if (path == "/save") return json(await notes.save(b));
    if (path == "/remove") return json(await notes.remove(b));
    if (path == "/restore") return json(await notes.restore(b));
  }
  return json({ error: "Not found" }, 404);
}
