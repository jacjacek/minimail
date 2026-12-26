// Notes: a place below the folders, shown where the list is: every note, newest first, and the one you pick where a
// conversation would be (on a phone: over the list). A note saves itself as you write. Each is a message in a folder of
// your mailbox (the server keeps them there: src/notes.ts), so they're wherever your mail is. Words that aren't saved
// yet, for want of a connection say, are kept in this browser until they are.
import { back, ghosts, go, goTo, isPhone, offerUndo, reveal, spot, toast } from "./app.js";
import { leaveAccounts } from "./accounts.js";
import { $, $$, day, esc, stamp } from "./lib.js";
import { acct, api, store } from "./net.js";

const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
export const PAGE = newId(); // this page, to the server and to other pages in this browser
const UNSAVED = "notes:unsaved:", PAUSE = 2000, RETRY = 15_000;
const pane = $("#note"), title = $("#ntitle"), text = $("#ntext");
let open = "", shelf = null, shown = 0; // the note in the pane, the book it's in, and the uid of the message shown

// ---- what's known of each account's notes ----
// list: as the server had them. typed: by id, what you wrote that isn't saved: { id, uid: the message it changes, title,
// text, date, tried: saves whose answer hasn't come, busy: the one on its way, failed: why the last one didn't work }.
// gone: ids being deleted. turn and busy: whether a list the server sent may be from before a change made here.
const books = new Map();
function book(a = acct) {
  let b = books.get(a);
  if (!b) {
    books.set(a, (b = { a, list: store.get("notes", a), typed: new Map(), gone: new Set(), turn: 0, busy: 0, again: false, failed: "" }));
    takeUp(b);
  }
  return b;
}
const words = n => !!(n.title.trim() || n.text.trim());
const notesOf = b => {
  const all = new Map((b.list || []).map(n => [n.id, n]));
  for (const e of b.typed.values()) all.set(e.id, { ...all.get(e.id), ...e });
  return [...all.values()].filter(n => !b.gone.has(n.id)).sort((x, y) => y.date.localeCompare(x.date));
};
// Each page keeps its unsaved words apart, and holds a lock for as long as it lives: what a closed page left behind is
// taken up by the next one, and what another open page is still saving is left to it.
navigator.locks?.request(`minimail:${PAGE}`, () => new Promise(() => {})).catch(() => {});
function keep(b) {
  const left = [...b.typed.values()].filter(words).map(({ id, uid, title, text, date, tried }) => ({ id, uid, title, text, date, tried }));
  left.length ? store.set(UNSAVED + PAGE, left, b.a) : store.del(UNSAVED + PAGE, b.a);
}
async function takeUp(b) {
  const alive = new Set((await navigator.locks?.query().catch(() => null))?.held.map(l => l.name)), at = store.key(UNSAVED, b.a);
  for (const k of Object.keys(localStorage)) {
    const page = k.startsWith(at) && k.slice(at.length); if (!page || page == PAGE || alive.has(`minimail:${page}`)) continue;
    for (const e of store.get(UNSAVED + page, b.a) || []) {
      if (b.typed.has(e.id)) Object.assign(e, { id: newId(), uid: 0, tried: [] }); // begun here as well: both stay
      b.typed.set(e.id, e);
    }
    keep(b); store.del(UNSAVED + page, b.a);
  }
  if (b.typed.size) { draw(); if (shelf == b && b.typed.has(open)) fill(); saveAll(); }
}

// ---- the place ----
export function showNotes() { goTo("notes"); draw(); loadNotes(); }
// quiet: a look of its own accord, which doesn't say so when it fails.
export async function loadNotes({ quiet = false } = {}) {
  const b = book(), turn = b.turn;
  let d;
  try { d = await api("/api/notes", null, { acct: b.a }); b.failed = ""; }
  catch (e) {
    if (e.message == "Sign in") return;
    b.failed = e.message;
    if (b.list && !quiet && !e.offline && b.a == acct) toast(e.message, { err: true });
    return draw();
  }
  if (b.busy) return void (b.again = true); // something is being changed: asked again after
  if (b.turn != turn) return loadNotes({ quiet });
  b.list = d.list; store.set("notes", b.list, b.a);
  draw(); follow(b);
}
// The open note, as it was changed elsewhere, unless you're changing it here.
function follow(b) {
  if (shelf != b || !open || b.typed.has(open)) return;
  const n = b.list.find(n => n.id == open);
  if (!n) { shut(); draw(); return toast("This note was deleted on another device"); }
  if (n.uid != shown) fill();
}
function changing(b, on) { b.turn++; b.busy += on ? 1 : -1; if (!b.busy && b.again) { b.again = false; if (b.a == acct) loadNotes({ quiet: true }); } }

export function draw() {
  if (spot != "notes") return;
  const b = book(), s = $("#q").value.toLowerCase().split(/\s+/).filter(Boolean), all = notesOf(b);
  const list = all.filter(n => s.every(w => `${n.title}\n${n.text}`.toLowerCase().includes(w)));
  const has = document.activeElement?.closest?.("#list") && document.activeElement.dataset.n; // where the keyboard is
  $("#list").innerHTML = list.map(n => {
    const lines = n.text.split("\n").map(l => l.trim()).filter(Boolean), name = n.title.trim() || lines.shift() || "New note", on = n.id == open;
    return `<button class="ev nt${on ? " on" : ""}" data-n="${esc(n.id)}"${on ? ' aria-current="true"' : ""}><span class="top"><b>${esc(name)}</b><span class="date">${day(n.date)}</span></span><span class="subj">${n.failed ? '<span class="drm">Not saved</span>' : ""}${esc(lines[0]) || "&nbsp;"}</span></button>`;
  }).join("") || (!b.list ? (b.failed ? `<p class="quiet err">${esc(b.failed)}</p>` : ghosts)
    : `<p class="quiet">${all.length ? "Nothing found" : "No notes yet.<br>They save themselves as you write, in your own mailbox."}</p>`);
  if (has) $(`#list [data-n="${CSS.escape(has)}"]`)?.focus({ preventScroll: true });
}
export function noteClick(e) { const b = e.target.closest("[data-n]"); if (b) openNote(b.dataset.n); }

// ---- the note ----
export const noteOpen = () => !!open;
function openNote(id) {
  if (id == open && shelf == book()) return isPhone() || text.focus();
  leaveNote(); open = id; shelf = book();
  fill(); pane.hidden = false; pane.scrollTop = text.scrollTop = 0; if (isPhone()) go("note");
  draw(); reveal($("#list .nt.on"), $("#list"));
}
export async function newNote() {
  leaveAccounts();
  if (spot != "notes") {
    const going = isPhone() && ["thread", "rule", "accounts", "google", "drawer"].includes(history.state?.v); // on its way back to the list first
    showNotes(); if (going) await new Promise(r => addEventListener("popstate", r, { once: true }));
  }
  const b = book(), e = open && b.typed.get(open);
  if (!e || words(e) || e.uid) {
    const id = newId();
    leaveNote(); b.typed.set(id, { id, uid: 0, title: "", text: "", date: new Date().toISOString(), tried: [] });
    $("#q").value = ""; openNote(id); $("#list").scrollTop = 0;
  }
  title.focus({ preventScroll: true });
}
function fill() {
  const n = notesOf(shelf).find(n => n.id == open); if (!n) return;
  shown = n.uid;
  for (const [el, v] of [[title, n.title], [text, n.text]]) if (el.value != v) { const { selectionStart: s } = el; el.value = v; if (document.activeElement == el) el.setSelectionRange(s, s); }
  links(); status();
}
// A text field has no links to click, so they're below it.
function links() {
  const all = [...new Set(text.value.match(/https?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g))].slice(0, 9);
  $("#nlinks").innerHTML = all.map(u => `<a href="${esc(u)}" target="_blank" rel="noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?|\/$/g, ""))}</a>`).join("");
}
function status() {
  if (!open) return;
  const e = shelf.typed.get(open), el = $("#nstatus"), n = shelf.list?.find(n => n.id == open);
  el.textContent = e?.failed || (e?.busy ? "Saving…" : e ? "" : Date.now() - (n?.saved || 0) < 60_000 ? "Saved" : n ? stamp(n.date) : "");
  el.classList.toggle("err", !!e?.failed && !e.offline);
}
pane.oninput = () => {
  const b = shelf, e = b.typed.get(open) || { id: open, uid: b.list?.find(n => n.id == open)?.uid || 0, tried: [] };
  Object.assign(e, { title: title.value, text: text.value, date: new Date().toISOString(), failed: "", offline: false, refused: false });
  b.typed.set(open, e); status(); later(b, e, PAUSE);
  clearTimeout(pane.t); pane.t = setTimeout(() => { keep(b); draw(); if (open) links(); }, 250);
};
title.onkeydown = e => { if (["Enter", "ArrowDown"].includes(e.key) && !e.isComposing) { e.preventDefault(); text.focus(); if (e.key == "Enter") text.setSelectionRange(0, 0); } };

// app.js: something else is shown in its place. What's written is saved now; a note left without a word in it goes.
export function leaveNote() {
  const b = shelf, id = open, e = b?.typed.get(id);
  open = ""; shelf = null; pane.hidden = true;
  if (e) words(e) ? save(b, e) : e.uid || e.tried.length || e.busy ? remove(b, id) : b.typed.delete(id);
  draw();
}
// Puts it away without all that: it's deleted. On a phone the pane goes once the view has changed.
function shut() { open = ""; shelf = null; if (isPhone()) back(); else pane.hidden = true; }
// Esc: out of the field, then out of the note, or answers that there's nothing to leave.
export function noteEsc() {
  if (!open) return false;
  if (isPhone()) back(); else if (pane.contains(document.activeElement)) document.activeElement.blur(); else leaveNote();
  return true;
}
// The window became as narrow as a phone's: the note goes on where it's shown there.
export function noteFits() { if (isPhone() && open) go("note"); }
export function notesKey(k) {
  const rows = $$("#list .nt"), i = rows.findIndex(r => r.dataset.n == open), d = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[k];
  if (d) { const r = rows[i < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, i + d))]; if (r) openNote(r.dataset.n); return true; }
  if (["#", "Backspace", "Delete"].includes(k)) { deleteNote(); return true; }
  const on = document.activeElement;
  if (k == "Enter" && open && (!on?.matches("button, a") || on.dataset.n == open)) { text.focus(); return true; }
  return false;
}
export function findNote() { const n = $("#list .nt"); if (n && $("#q").value.trim()) openNote(n.dataset.n); $("#q").blur(); } // ↵ in the search field

// ---- saving: one at a time for each note; what's typed meanwhile goes with the next ----
// A save whose answer got lost may well have worked, so the next says which ones came before it (tried), and the server
// puts it in the place of those too.
const later = (b, e, ms) => { clearTimeout(e.t); e.t = setTimeout(() => save(b, e), ms); };
function save(b, e) {
  clearTimeout(e.t);
  if (!words(e) || b.typed.get(e.id) != e) return; // emptied: it's deleted once you leave it
  return (e.busy ??= (async () => {
    const was = { ...e }, rev = newId();
    e.tried.push(rev); keep(b); changing(b, true); if (shelf == b) status();
    try {
      const d = await api(`/api/notes/save?by=${PAGE}`, { id: e.id, uid: e.uid, rev, tried: e.tried, title: e.title, text: e.text }, { acct: b.a });
      const here = shelf == b && open == e.id;
      b.list = [{ id: d.id, uid: d.uid, rev, title: was.title, text: was.text, date: d.date, saved: Date.now() }, ...(b.list || []).filter(n => n.id != d.id && (d.copy || n.id != e.id))];
      b.typed.delete(e.id);
      if (b.gone.has(e.id)) b.gone.add(d.id);
      Object.assign(e, { id: d.id, uid: d.uid, tried: [], failed: "", offline: false });
      if (here) { open = d.id; shown = d.uid; }
      if (e.title != was.title || e.text != was.text) b.typed.set(e.id, e);
      store.set("notes", b.list, b.a);
      if (d.copy) { b.again = true; toast("It was changed on another device too, so both are kept", { ms: 6000 }); }
    } catch (err) {
      Object.assign(e, { offline: !!err.offline, refused: err.status < 500, failed: err.offline ? "Kept on this device for now" : err.message });
      if (e.refused) e.tried.pop(); // as it is, it can't be saved: it waits until you change it
      else if (err.message != "Sign in") later(b, e, Math.min(300_000, RETRY * 2 ** (e.tried.length - 1)));
      if (!err.offline && !was.failed && !(shelf == b && open == e.id)) toast(`A note isn't saved: ${err.message}`, { err: true });
    }
    e.busy = null; keep(b); changing(b, false); draw(); status();
    if (!e.failed && b.typed.has(e.id) && !b.gone.has(e.id)) later(b, e, shelf == b && open == e.id ? PAUSE : 0);
  })());
}
// Everything not saved yet: as the page goes, when there's a connection again, and now and then (app.js: poll).
export const saveAll = () => Promise.all([...books.values()].flatMap(b => { keep(b); return [...b.typed.values()].filter(e => !e.refused).map(e => save(b, e)); }));
addEventListener("online", saveAll);
addEventListener("pagehide", saveAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) saveAll(); });
/** At the start: what an earlier page couldn't save is looked for, and saved. */
export const startNotes = () => void book();

// ---- deleting: into Trash, where Undo takes it back from ----
export function deleteNote() {
  const b = shelf, id = open; if (!id) return;
  const e = b.typed.get(id);
  shut();
  if (e && !words(e) && !e.uid && !e.tried.length && !e.busy) { b.typed.delete(id); return draw(); } // nothing in it yet
  remove(b, id);
}
function remove(b, id) {
  const e = b.typed.get(id), n = notesOf(b).find(n => n.id == id); if (!n) return;
  clearTimeout(e?.t); b.gone.add(id); draw();
  const done = (async () => {
    await e?.busy;
    const now = e ? { id: e.id, uid: e.uid, tried: e.tried } : { id, uid: n.uid };
    clearTimeout(e?.t); changing(b, true);
    try {
      const d = now.uid || now.tried?.length ? await api(`/api/notes/remove?by=${PAGE}`, now, { acct: b.a }) : {};
      b.typed.delete(now.id); b.list = (b.list || []).filter(x => x.id != now.id); store.set("notes", b.list, b.a);
      return { back: d.back, was: now.id };
    } catch (err) { toast(err.message, { err: true }); return { failed: true }; }
    finally { b.gone.delete(id); b.gone.delete(now.id); keep(b); changing(b, false); draw(); }
  })();
  offerUndo("Note deleted", async () => {
    const { back, was, failed } = await done; if (failed) return;
    try {
      const uid = back ? (await api(`/api/notes/restore?by=${PAGE}`, back, { acct: b.a })).uid : 0;
      // Words that weren't saved, or a note that isn't in Trash: written again, as they were.
      if (words(n) && (e || !back)) { const x = { id: !back ? newId() : /^mail-/.test(was) ? `mail-${uid}` : was, uid, title: n.title, text: n.text, date: n.date, tried: [] }; b.typed.set(x.id, x); save(b, x); }
      if (b.a == acct) loadNotes({ quiet: true });
      toast("The note is back");
    } catch (err) { toast(err.message, { err: true }); }
  });
}
