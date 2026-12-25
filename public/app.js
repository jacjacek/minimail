// The page: folders, the list of conversations, the reader, menus, keys and touch. Writing is in compose.js,
// the server and this browser's storage in net.js, and everything that only computes in lib.js.
import { calendarClick, calendarKey, deleteEvent, editEvent, editOpen, forgetCalendar, loadCalendar, showCalendar, showsEvent, typing } from "./calendar.js";
import { closeCompose, editDraft, form, format, offerBackups, signature, write } from "./compose.js";
import {
  $, $$, answer, attRefs, css, cycle, darkBg, day, dayKey, esc, eventSpan, fileName, full, fuzzy, linkify, LOCALE, localInput, lum, morning, others, over, q$, quickTimes, readableOn, rgba, sinks, size, splitQuote, stamp, when, who,
} from "./lib.js";
import { acct, addPasskey, api, hooks, kept, lastRead, passkeyLogin, pushable, pushed, pushOff, pushOn, setAcct, store } from "./net.js";

const svg = (d, w) => `<svg viewBox="0 0 20 20"${w ? ` style="stroke-width:${w}"` : ""}><path d="${d}"/></svg>`;
const I = {
  archive: svg("M3 4h14v4H3zM4.5 8v7.5h11V8M8 11h4"), trash: svg("M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10"),
  mail: svg("M3 5h14v10H3zM3.5 6l6.5 5 6.5-5"), star: svg("m10 3 2.1 4.4 4.8.6-3.5 3.3.9 4.7L10 13.7 5.7 16l.9-4.7L3.1 8l4.8-.6z"),
  clip: svg("m15.5 9.5-5.8 5.8a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3l-5.9 5.9a1.2 1.2 0 0 1-1.7-1.7l5.4-5.4"),
  pen: svg("M13.5 3.5l3 3L7 16H4v-3z"), x: svg("M5 5l10 10M15 5 5 15"), back: svg("M12.5 4.5 7 10l5.5 5.5"), next: svg("M7.5 4.5 13 10l-5.5 5.5"), side: svg("M3 4h14v12H3zM8 4v12"),
  search: svg("M8.5 14a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM12.5 12.5 17 17"), more: svg("M4.5 10h.01M10 10h.01M15.5 10h.01", 2.4),
  bold: svg("M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z"), list: svg("M8 5.5h9M8 10h9M8 14.5h9M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01"),
  reply: svg("M8 5 3.5 9.5 8 14M3.5 9.5H12a4.5 4.5 0 0 1 4.5 4.5v1"), fwd: svg("M12 5l4.5 4.5L12 14M16.5 9.5H8a4.5 4.5 0 0 0-4.5 4.5v1"),
  all: svg("M10 5 5.5 9.5 10 14M6 5 1.5 9.5 6 14M5.5 9.5H13a4.5 4.5 0 0 1 4.5 4.5v1"),
  sun: svg("M10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M4.7 15.3l1.1-1.1M14.2 5.8l1.1-1.1"),
  moon: svg("M16 12.2A6.5 6.5 0 0 1 7.8 4 6.5 6.5 0 1 0 16 12.2z"),
  link: svg("M8.5 11.5a3 3 0 0 0 4.2 0l2.8-2.8a3 3 0 0 0-4.2-4.2l-1 1M11.5 8.5a3 3 0 0 0-4.2 0l-2.8 2.8a3 3 0 0 0 4.2 4.2l1-1"),
  // the sidebar: a folder for each kind of folder, the calendar, the rules, the accounts, and the settings below them
  inbox: svg("M3 11h4l1 2h4l1-2h4M5 4.5h10L17 11v4.5H3V11z"), clock: svg("M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 6v4l2.5 1.5"),
  draft: svg("M15.5 9.5V17h-11V3H10M13.5 2.5l2.5 2.5-5 5H8.5V7.5z"), sent: svg("M17 3 3 8.5l5.5 2.5L11 16.5zM17 3l-8.5 8"),
  spam: svg("M7.1 3h5.8L17 7.1v5.8L12.9 17H7.1L3 12.9V7.1zM10 6.5V11M10 13.5h.01"), folder: svg("M3 5.5A1.5 1.5 0 0 1 4.5 4H8l2 2h5.5A1.5 1.5 0 0 1 17 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z"),
  calendar: svg("M3.5 5h13v11.5h-13zM3.5 8.5h13M7 3v3.5M13 3v3.5"), rules: svg("M3 4h14l-5.5 6.5V16l-3-1.5v-4z"), at: svg("M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM13 10v1.2a2.3 2.3 0 0 0 4.5 0V10a7.5 7.5 0 1 0-3 6"),
  signature: svg("M3 14.5c2-4 4-8 5.5-8s-1 7.5 1 7.5 2.5-3.5 4-3.5-.5 3.5 1 3.5 1.5-1 2.5-1.5M3 17.5h14"),
  bell: svg("M5 13.5V9a5 5 0 0 1 10 0v4.5l1.5 2h-13zM8.5 17.5h3"), devices: svg("M3 12V5h11v2.5M1.5 15h10M14 9h4.5v8H14zM16.25 14.75h.01"),
  out: svg("M8 3.5H4.5v13H8M12.5 6.5 16 10l-3.5 3.5M16 10H8"),
};
const NAMES = { "\\Inbox": "Inbox", "\\Snoozed": "Snoozed", "\\Drafts": "Drafts", "\\Sent": "Sent", "\\Archive": "Archive", "\\Junk": "Spam", "\\Trash": "Trash", "\\Flagged": "Starred", "\\Important": "Important" };
const ORDER = Object.keys(NAMES);
const FICON = { "\\Inbox": "inbox", "\\Snoozed": "clock", "\\Drafts": "draft", "\\Sent": "sent", "\\Archive": "archive", "\\Junk": "spam", "\\Trash": "trash", "\\Flagged": "star" };
const phoneMQ = matchMedia("(max-width: 700px)"), narrowMQ = matchMedia("(max-width: 1100px)"), mouseMQ = matchMedia("(hover: hover) and (pointer: fine)");
export const isPhone = () => phoneMQ.matches;
// On the Home Screen, minimail is an app, and an app doesn't zoom: a stray pinch left it all enlarged. Safari ignores the
// viewport's user-scalable=no (since iOS 10, on the Home Screen too), so there its pinch is refused (gesture events are
// Safari's); other browsers take the viewport's word. In a browser tab, zoom stays.
const standalone = matchMedia("(display-mode: standalone)").matches;
const noZoom = doc => standalone && doc.addEventListener("gesturestart", e => e.preventDefault());
if (standalone) $("meta[name=viewport]").content += ", maximum-scale=1, user-scalable=no";
noZoom(document);
// Shortcut hints only where there's a mouse (and so probably a keyboard); the shortcuts themselves always work.
export const tip = (label, k) => label + (mouseMQ.matches && k ? ` (${k})` : "");
// A button's insides with a word beside the icon (the reader's bars).
export const lb = (icon, label) => `${I[icon]}<span>${esc(label)}</span>`;
export const ib = (icon, label, attrs = "", k = "", cls = "") => `<button class="icon${cls}" ${attrs} aria-label="${esc(label)}" title="${esc(tip(label, k))}">${I[icon]}</button>`;
export let identities = [], limit = 20 * 1048576; // the addresses you send from, and the attachment limit
let folders = [], local = false;
let f = "INBOX", threads = [], more = false, want = 100, ready = false, sel = null, q = "", curKey = null;
const checked = new Set(), bodies = {}, got = {}, unfolded = new Set(), quotes = new Set(), details = new Set(); // details: messages showing who they're from and to
let lastUndo = null, anchor = null;
let accounts = []; // every account (net.js says which one is open)
let keepOutOfSpam = false;
export let spot = ""; // what's where the list is instead of a folder's mail: "rules" (below) or "calendar" (calendar.js)
let hasCalendar = false; // the mailbox has one beside it

hooks.offline = on => { $("#offline").hidden = !on; };
hooks.signIn = () => showLogin();
export function toast(t, { err = false, action = null, ms } = {}) {
  const el = $("#toast"), b = $("#tact");
  $("#tmsg").textContent = t; el.className = err ? "err" : ""; el.hidden = false;
  b.hidden = !action; if (action) { b.textContent = action.label; b.onclick = () => { fadeOut(el); action.run(); }; }
  placeToast(el);
  clearTimeout(toast.t); toast.t = setTimeout(() => fadeOut(el), ms || (err ? 5000 : action ? 6000 : 2000));
}
export function offerUndo(label, fn, ms) { lastUndo = fn; toast(label, { action: fn && { label: "Undo", run: undo }, ms }); }
export const setUndo = fn => (lastUndo = fn);
function undo() { const fn = lastUndo; lastUndo = null; fadeOut($("#toast")); fn ? fn() : toast("Nothing to undo"); }
// Where the toast shows. With a mouse, near the button just clicked, so Undo is a short move away, but never on the
// spot you'd click next: under the reader's bar or the selection bar (their buttons stay free for what comes next),
// just above the row in the list with Undo over the button (the next row moves up under the pointer), or where Send
// was (the composer has gone). Otherwise at the bottom.
let lastClick = null;
addEventListener("pointerdown", e => {
  const b = e.pointerType == "mouse" && !isPhone() && e.target.closest?.("button, .btn");
  const zone = b && b.closest(".bar, #selbar, #compose, .item, .listpane");
  lastClick = zone ? { r: b.getBoundingClientRect(), z: zone.getBoundingClientRect(), kind: zone.matches(".bar, #selbar") ? "bar" : zone.id == "compose" ? "compose" : zone.matches(".item") ? "row" : "list", at: Date.now() } : null;
}, true);
addEventListener("keydown", () => (lastClick = null), true);
function placeToast(el) {
  const c = lastClick && Date.now() - lastClick.at < 4000 ? lastClick : null;
  el.style.left = el.style.top = el.style.bottom = "";
  if (!c) return;
  const w = el.offsetWidth, h = el.offsetHeight, mid = r => r.left + r.width / 2;
  const [x, y] = c.kind == "bar" ? [mid(c.r), c.z.bottom + 8] : c.kind == "compose" ? [mid(c.r), c.r.top + (c.r.height - h) / 2]
    : c.kind == "row" ? [c.z.right - w / 2, c.z.top - h - 6] : [mid(c.z), c.z.bottom - h - 22];
  el.style.left = Math.max(w / 2 + 12, Math.min(x, innerWidth - w / 2 - 12)) + "px";
  el.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px"; el.style.bottom = "auto";
}
// Hide something after its short fade (at once when motion is reduced); show() brings it back, even mid-fade.
function fadeOut(el) {
  if (el.hidden || el.classList.contains("out")) return;
  el.classList.add("out");
  const done = () => { if (el.classList.contains("out")) { el.classList.remove("out"); el.hidden = true; } };
  const ms = parseFloat(getComputedStyle(el).animationDuration) * 1000;
  ms ? setTimeout(done, ms) : done();
}
function show(el) { el.classList.remove("out"); el.hidden = false; }
const path = use => folders.find(x => x.use == use)?.path;
// view: a Gmail folder that shows mail from the others too; the one that takes archived mail is All Mail.
const fname = p => { const x = folders.find(y => y.path == p); return x ? (x.view && x.use == "\\Archive" ? "All Mail" : NAMES[x.use] || x.name) : p == "INBOX" ? "Inbox" : p; };
export const inDrafts = () => f == path("\\Drafts");
const key = m => `${m.f}:${m.uid}`;
const byId = id => threads.find(t => t.id == id);
const current = () => byId(sel);
// Scroll a container just enough to show el (scrollIntoView would also move the page around it).
export function reveal(el, box, top = 0) {
  if (!el) return;
  const y = el.offsetTop - top, h = el.offsetHeight;
  if (y < box.scrollTop) box.scrollTop = y; else if (y + h > box.scrollTop + box.clientHeight) box.scrollTop = y + h - box.clientHeight;
}

// ---- views: on a phone the list or a conversation, each step a page in the browser history (and so is the folders' drawer) ----
let view = "list";
const DEPTH = { list: 1, thread: 2 };
// still: the browser has already animated this step (Safari's swipe back), so the view doesn't slide in again.
function setView(v, still = false) {
  if (v != view) document.body.dataset.dir = still ? "" : DEPTH[v] > DEPTH[view] ? "fwd" : "back"; // which side the view comes in from
  view = v; document.body.dataset.view = v; if (v != "thread") curKey = null;
}
export function go(v, extra = {}) {
  if (isPhone()) (history.state?.v == v ? history.replaceState : history.pushState).call(history, { v, ...extra }, "");
  setView(v);
}
function back() { if (history.state?.v == "thread") history.back(); else setView("list"); }
// The folders, on a narrow screen: a drawer. Closed at once, not when the browser has gone back a step, so a drawer let
// go by the finger goes on from where it was.
const drawn = () => document.body.classList.contains("drawer");
function openDrawer() {
  if (drawn()) return;
  history.pushState({ v: "drawer" }, ""); document.body.classList.add("drawer"); show($("#scrim"));
  const el = document.activeElement; // on a phone the page goes aside, and the keyboard of a field on it with it
  if (isPhone() && el != document.body && $(".main").contains(el)) el.blur();
}
function closeDrawer() {
  document.body.classList.remove("drawer"); fadeOut($("#scrim"));
  if (history.state?.v == "drawer") history.back();
}
// On a phone the page lies on the folders and goes aside for them; its edge is left in sight, and a tap there closes them.
$(".main").addEventListener("click", e => { if (e.target == e.currentTarget && drawn() && isPhone()) closeDrawer(); });
// A finger moves it: a drag from the list's left edge brings the folders out, and a drag to the left, on them or on the
// page's edge, puts them away. Let go halfway, they go on the way the finger was going, or, if it had stopped, to the
// nearer side. Only a deliberate drag with one finger, sideways, counts; the list's own swipes start past the edge.
const EDGE = 32;
(() => {
  const body = document.body, side = $(".side");
  let g = null;
  const reset = () => { if (g?.active) { body.classList.remove("drawer-drag"); body.style.removeProperty("--p"); } g = null; };
  const settle = open => (open ? openDrawer() : closeDrawer());
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  addEventListener("touchstart", e => {
    reset();
    if (!isPhone() || e.touches.length != 1 || zoomed() || !$("#app").contains(e.target)) return;
    const open = drawn(), t = e.touches[0];
    if (!open && (view != "list" || t.clientX > EDGE || e.target.closest("input, textarea, select, [contenteditable]"))) return;
    g = { id: t.identifier, x: t.clientX, y: t.clientY, open, active: false, w: side.offsetWidth || 300, lx: t.clientX, lt: e.timeStamp, v: 0, p: +open };
  }, { capture: true, passive: true });
  addEventListener("touchmove", e => {
    if (!g) return;
    const t = e.touches[0];
    if (!isPhone() || e.touches.length != 1 || t.identifier != g.id || zoomed()) return reset();
    let dx = t.clientX - g.x;
    const dy = Math.abs(t.clientY - g.y);
    if (!g.active) {
      if ((g.open ? dx > 10 : dx < -10) || (dy > 10 && dy >= Math.abs(dx))) return reset();
      if (Math.abs(dx) <= 10 || Math.abs(dx) <= dy * 1.5) return;
      if (!e.cancelable) return reset(); // the page is already scrolling
      g.active = true; g.x = t.clientX; dx = 0;
      body.classList.add("drawer-drag");
    } else e.stopPropagation(); // the list's pull to refresh doesn't go on under it
    e.preventDefault();
    const dt = e.timeStamp - g.lt;
    if (dt > 0) g.v = 0.6 * ((t.clientX - g.lx) / dt) + 0.4 * g.v; // px/ms, smoothed
    g.lx = t.clientX; g.lt = e.timeStamp;
    g.p = Math.max(0, Math.min(1, +g.open + dx / g.w));
    body.style.setProperty("--p", g.p.toFixed(4));
  }, { capture: true, passive: false });
  addEventListener("touchend", e => {
    if (!g?.active) return void (g = null);
    const v = e.timeStamp - g.lt > 120 ? 0 : g.v, open = Math.abs(v) > 0.3 ? v > 0 : g.p > 0.5;
    reset(); settle(open);
  }, { capture: true, passive: true });
  addEventListener("touchcancel", () => { const was = g?.active ? g.open : null; reset(); if (was != null) settle(was); }, { capture: true, passive: true });
  phoneMQ.addEventListener("change", reset);
})();
// A touch that began at the screen's edge and never ended here was most likely taken by the system's swipe back
// or forward; browsers that know say so themselves (hasUAVisualTransition).
let edge = 0;
addEventListener("touchstart", e => { const x = e.touches[0].clientX; edge = x < 16 || x > innerWidth - 16 ? Date.now() : 0; }, { capture: true, passive: true });
addEventListener("touchend", () => (edge = 0), { capture: true, passive: true });
addEventListener("popstate", e => {
  const s = e.state || { v: "list" }, still = !!e.hasUAVisualTransition || (edge && Date.now() - edge < 2000);
  edge = 0;
  if (!form.hidden && s.v != "compose") closeCompose();
  if (!$("#viewer").hidden && s.v != "viewer") $("#viewer").hidden = true;
  closeMenus();
  document.body.classList.toggle("drawer", s.v == "drawer"); s.v == "drawer" ? show($("#scrim")) : fadeOut($("#scrim"));
  if (s.v == "list") setView("list", still);
  if (s.v == "thread") { if (showsEvent(s.ev)) setView("thread", still); else if (s.id && byId(s.id)) { if (s.id != sel) open(s.id, { push: false }); setView("thread", still); } else setView("list", still); }
});
phoneMQ.addEventListener("change", () => { if (isPhone() && view == "thread" && !sel) setView("list"); });

// ---- folders ----
const PLACES = { calendar: "Calendar", rules: "Rules" }; // below the folders
// Shows one of them where the list is.
export function goTo(p) {
  if (drawn()) closeDrawer();
  spot = p; checked.clear(); clear(); // on a phone, from a conversation: back to the list
  const el = $(".listpane"); el.classList.remove("searching", ...Object.keys(PLACES)); el.classList.add(p);
  renderFolders(); $("#list").scrollTop = 0;
}
function renderFolders() {
  const rank = x => (ORDER.indexOf(x.use) + 1 || 99);
  folders.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  let last;
  $("#folders").innerHTML = folders.map(x => {
    const gap = last && rank(last) < 99 && rank(x) == 99 ? '<div class="gap"></div>' : ""; last = x;
    const loud = x.unseen && !["\\Sent", "\\Drafts", "\\Trash", "\\Junk", "\\Snoozed"].includes(x.use);
    const on = x.path == f && !spot;
    return `${gap}<button class="folder ${on ? "on" : ""} ${loud ? "new" : ""}" data-f="${esc(x.path)}"${on ? ' aria-current="true"' : ""}>${I[FICON[x.use] || "folder"]}<span>${esc(fname(x.path))}${loud ? `<span class="n">${x.unseen}</span>` : ""}</span></button>`;
  }).join("") + '<div class="gap"></div>' + Object.entries(PLACES).filter(([p]) => p != "calendar" || hasCalendar)
    .map(([p, name]) => `<button class="folder${p == spot ? " on" : ""}" data-cmd="${p}"${p == spot ? ' aria-current="true"' : ""}>${I[p]}<span>${name}</span></button>`).join("");
  const here = folders.find(x => x.path == f);
  $(".fname .nm").textContent = PLACES[spot] || fname(f);
  $("#fab").innerHTML = I.pen + (spot == "calendar" ? "New event" : "New message");
  $("#fcount").textContent = here?.unseen && !spot && !["\\Sent", "\\Drafts", "\\Trash"].includes(here.use) ? here.unseen : "";
  const n = folders.find(x => x.path == "INBOX")?.unseen || 0;
  document.title = n ? `(${n}) minimail` : "minimail";
  if ("setAppBadge" in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  $("#logoutbtn").hidden = local; $("#devbtn").hidden = local;
  $("#notifybtn .nl").textContent = notifyOn() ? "Notifications on" : "Notifications"; $("#notifybtn").classList.toggle("on", notifyOn());
}
// Unread counts change here at once (reading, marking, deleting, moving), not when the server is done. Each change is
// kept as a shift: folders asked for before the server had done it still show the old count, so the shift is laid over
// them, as moves are over the list (overlay); once folders asked for after it come back, the server's count is right.
const shifts = new Set(); // { d: folder → change in its count, done: the ticket when the server had it }
const shiftBy = (list, d, sign = 1) => { for (const x of list) if (d[x.path] && !x.view) x.unseen = Math.max(0, x.unseen + sign * d[x.path]); };
function shift(d) {
  const s = { d, done: 0 };
  if (Object.values(d).some(Boolean)) { shifts.add(s); shiftBy(folders, d); renderFolders(); }
  return s;
}
// ok: the server has done it; otherwise it didn't happen, and the count goes back.
function shifted(s, ok) {
  if (!shifts.has(s)) return;
  if (ok) return void (s.done = ++ticket);
  shifts.delete(s); shiftBy(folders, s.d, -1); renderFolders();
}
// What marking these messages read ("seen"), unread ("unseen") or moving them to a folder ("move", to: nothing when
// they're deleted for good) does to unread counts: d[folder] = the change. Other actions change none.
function unreadChange(msgs, a, to) {
  const d = {}, add = (p, n) => { if (p) d[p] = (d[p] || 0) + n; };
  for (const m of msgs) {
    if (a == "seen" && !m.seen) add(m.f, -1);
    else if (a == "unseen" && m.seen) add(m.f, 1);
    else if (a == "move" && !m.seen && to != m.f) { add(m.f, -1); add(to, 1); }
  }
  return d;
}
export async function loadFolders() {
  const asked = ++ticket, d = await api("/api/folders");
  for (const s of shifts) if (s.done && asked > s.done) shifts.delete(s); else shiftBy(d.list, s.d);
  identities = d.identities || []; limit = d.limit || limit; local = !!d.local; hasCalendar = !!d.calendar; folders = d.list;
  for (const x of folders) if (x.path == "Snoozed" && !x.use) x.use = "\\Snoozed";
  store.set("folders", { identities, limit, local, calendar: hasCalendar, list: folders });
  renderFolders();
}
// The folders as they were last time, until the server answers; false if there are none kept.
function keptFolders() {
  const d = store.get("folders"); folders = d?.list || [];
  if (d) ({ identities, limit, local } = d);
  hasCalendar = !!d?.calendar;
  return !!d;
}
function pickFolder(p) {
  f = p; q = $("#q").value = ""; want = 100; checked.clear(); spot = "";
  $(".listpane").classList.remove("searching", ...Object.keys(PLACES));
  const cached = store.get("threads:" + f);
  threads = cached?.list || []; more = !!cached?.more; ready = !!cached; filling = false;
  clear(); renderFolders();
  const loading = load();
  if (p == "INBOX") sooner();
  if (drawn()) closeDrawer();
  $("#list").scrollTop = 0;
  return loading;
}

// ---- the list of conversations ----
// quiet: a look of its own accord (poll), which doesn't say so when it fails.
export async function load({ round = 0, quiet = false } = {}) {
  const at = f + "\n" + q, asked = ++ticket, now = Date.now();
  try {
    // The list comes at once; previews the server hasn't fetched yet follow, the top of the list first, as it's asked again.
    const d = await api(`/api/threads?${q$({ f, q, n: want, wait: 0 })}`);
    if (at != f + "\n" + q) return;
    const sent = new Map(d.list.map(t => [t.id, t])); // as the server has them, before moves on their way change the list
    filling = !!d.pending && round < 3;
    if (filling) setTimeout(() => at == f + "\n" + q && load({ round: round + 1, quiet }));
    showList({ ...d, at: now }, at, asked);
    return sent;
  } catch (e) {
    if (at != f + "\n" + q) return;
    if (filling) { filling = false; render(); } // no placeholders for previews that won't come now
    if (e.offline || e.message == "Sign in") return; // "No connection" is shown above the list
    if (!threads.length && !spot) $("#list").innerHTML = `<p class="quiet err">${esc(e.message)}</p>`; else if (!quiet) toast(e.message, { err: true });
  }
}
// A list from the server on screen. asked: the ticket when it was asked for (0: earlier than anything done here).
function showList(d, at, asked) {
  overlay(d.list, at, asked);
  const was = current(), shown = new Map(threads.map(t => [t.id, t]));
  // A preview already on screen stays while the server fetches it again (after a restart, before it has them back).
  for (const t of d.list) {
    const o = t.preview == null && shown.get(t.id);
    if (o && o.preview != null && key(o.msgs.at(-1)) == key(t.msgs.at(-1))) t.preview = o.preview;
  }
  // New mail: conversations above the first one that was already here open up at the top of the list.
  const top = shown.size ? d.list.findIndex(t => shown.has(t.id)) : -1, fresh = top > 0 ? d.list.slice(0, top).map(t => t.id) : [];
  threads = d.list; more = d.more; ready = true;
  keep(d.at);
  for (const id of checked) if (!byId(id)) checked.delete(id);
  render(); moveRows(fresh, true); warmList();
  const now = current();
  const parts = t => [...t.msgs, ...(t.drafts || [])].map(key).join();
  if (was && now && parts(now) != parts(was) && !inDrafts()) showThread(now); // a new message arrived in the open conversation, or a draft for it
  toNotice();
}
// The Inbox without waiting for the mailbox, which can take seconds to answer: the one a notification brought, and the
// one the server read last (net.js), each shown if it's newer than the list here. A fresh one (load) follows.
function sooner() { early(pushed()); early(lastRead()); }
async function early(asked) {
  const a = acct, d = await asked;
  if (!d || a != acct || f != "INBOX" || q || want != 100 || spot || d.at <= (store.get("threads:INBOX")?.at || 0)) return;
  const inbox = d.unseen != null && folders.find(x => x.path == "INBOX");
  if (inbox) { inbox.unseen = d.unseen; for (const s of shifts) shiftBy([inbox], s.d); renderFolders(); }
  showList(d, f + "\n", 0);
}
const keep = (at = Date.now()) => { if (!q && want == 100) store.set("threads:" + f, { list: threads, more, at }); };
// Moves this page made that a list from the server may not show yet: one asked for before the server had done the move
// (a reload from live updates, previews coming in) would put an archived conversation back, or take an undone one away.
// id → { at: the list it was in, gone, or back at i as t; done: the ticket when the server had it }. A list asked for
// after that knows; until then, lists coming back are corrected.
let ticket = 0;
const pending = new Map();
function overlay(list, at, asked) {
  for (const [id, p] of pending) {
    if (p.done && asked > p.done) { pending.delete(id); continue; }
    if (p.at != at) continue;
    const j = list.findIndex(t => t.id == id);
    if (p.gone) { if (j >= 0) list.splice(j, 1); }
    else if (j < 0) list.splice(Math.min(p.i, list.length), 0, p.t);
  }
}
const expect = (ts, p) => ts.map(([i, t]) => { const e = { at: f + "\n" + q, i, t, ...p }; pending.set(t.id, e); return e; });
const settle = (es, ok) => { for (const e of es) if (pending.get(e.t.id) == e) ok ? (e.done = ++ticket) : pending.delete(e.t.id); };
// filling: previews are on their way (preview null: not fetched yet); waiting: rows that showed a placeholder for one.
let filling = false, waiting = new Set();
function render() {
  if (spot) return;
  const sent = f == path("\\Sent"), drafts = inDrafts(), archive = f == path("\\Archive"), was = waiting;
  waiting = new Set();
  const focused = document.activeElement?.closest?.("#list");
  $("#list").innerHTML = threads.map((t, i) => {
    const last = t.msgs.at(-1), mineLast = [...t.msgs].reverse().find(m => m.here);
    const label = (t.scheduled ? `Sends ${when(t.scheduled)} · ` : "") + (drafts ? "To: " + (last.to.map(who).join(", ") || "—")
      : sent ? "To: " + (mineLast?.to.map(who).join(", ") || "—") : t.people.join(", ") || "—");
    const on = t.id == sel || (!sel && i == 0);
    return `<div class="item${t.unread ? " new" : ""}${t.id == sel ? " on" : ""}${checked.has(t.id) ? " checked" : ""}" data-id="${esc(t.id)}" role="option" aria-selected="${t.id == sel}" tabindex="${on ? 0 : -1}"
      aria-label="${esc(`${t.unread ? "Unread. " : ""}${label}. ${t.drafts?.length ? "Draft. " : ""}${t.subject || "(no subject)"}. ${day(t.date)}`)}"><div class="ib">
    <div class="top"><b>${esc(label)}${t.count > 1 ? `<span class="n">${t.count}</span>` : ""}${t.drafts?.length ? '<span class="drm">Draft</span>' : ""}</b><span class="date">${t.until ? "until " + when(t.until) : day(t.date)}</span></div>
    <div class="subj">${t.flagged && starsOn() ? I.star.replace("<svg", '<svg class="star"') : ""}${t.att ? I.clip : ""}${esc(t.subject || "(no subject)")}</div>
    ${t.preview == null && filling ? (waiting.add(t.id), `<div class="prev"><i style="width:${45 + (i * 37) % 40}%"></i></div>`)
      : `<div class="prev${t.preview && was.has(t.id) ? " in" : ""}">${esc(t.preview || "")}</div>`}
    <div class="acts" aria-hidden="true">
      ${drafts || archive ? "" : ib("archive", "Archive", 'data-act="archive" tabindex="-1"', "e")}
      ${ib("trash", "Delete", 'data-act="trash" tabindex="-1"', "#")}
      ${drafts ? "" : ib("mail", t.unread ? "Mark read" : "Mark unread", `data-act="${t.unread ? "seen" : "unseen"}" tabindex="-1"`, "u")
        + (starsOn() ? ib("star", t.flagged ? "Unstar" : "Star", `data-act="${t.flagged ? "unstar" : "star"}" tabindex="-1"`, "s", t.flagged ? " on" : "") : "")}
    </div></div></div>`;
  }).join("") + (more && threads.length ? '<button class="more" data-cmd="more">Show more</button>' : "")
    || (ready ? `<p class="quiet">${q ? "Nothing found" + (/\bin:(all|anywhere|everywhere)\b/.test(q) ? "" : '<br><br><button data-cmd="searchall">Search all folders</button>') : "Empty"}</p>` : ghosts);
  const on = $(".item.on");
  if (view == "list" || !isPhone()) reveal(on, $("#list"));
  if (focused) ($(".item.on") || $(".item"))?.focus({ preventScroll: true });
  renderSel(); replay();
}
// Rows coming into the list open up, rows leaving it close; render() replays what's still moving on the rows it
// makes anew, so a list that loads again meanwhile doesn't cut a row short.
const MOVE = 200, moving = new Map(); // id → { into, at }
const motion = matchMedia("(prefers-reduced-motion: no-preference)");
const row = id => $(`.item[data-id="${CSS.escape(id)}"]`);
function moveRows(ids, into) {
  if (!motion.matches || !ids.length || ids.length > 30) return false;
  const at = performance.now();
  for (const id of ids) moving.set(id, { into, at });
  replay();
  setTimeout(() => { for (const id of ids) if (moving.get(id)?.at == at) moving.delete(id); }, MOVE);
  return true;
}
function replay() {
  const now = performance.now();
  for (const [id, m] of moving) {
    const r = row(id); if (!r || r.getAnimations().length) continue;
    const frames = [{ height: 0, opacity: 0 }, { height: r.offsetHeight + "px", opacity: 1 }];
    const a = r.animate(m.into ? frames : frames.reverse(), { duration: MOVE, easing: "cubic-bezier(.2, .8, .3, 1)", fill: m.into ? "none" : "forwards" });
    a.currentTime = Math.min(now - m.at, MOVE - 1);
  }
}
export const ghosts = '<div class="ghosts" aria-hidden="true">' + [62, 48, 70, 55, 66, 44, 58].map(w => `<div class="ghost"><i></i><i style="width:${w}%"></i><i style="width:${w + 20}%"></i></div>`).join("") + "</div>";
function showMore() { want += 100; $("[data-cmd=more]") && ($("[data-cmd=more]").textContent = "Loading…"); load(); }
// The list first, then the counts: a server can take a round trip for each folder's, and the list would wait for them.
function refresh() { const list = load(); list.then(loadFolders).catch(() => {}); return spot == "calendar" ? loadCalendar() : list; }

// ---- selecting several conversations (x, shift-click, ⌘-click; on touch: hold one, then tap more) ----
function renderSel() {
  $(".listpane").classList.toggle("selecting", checked.size > 0);
  if (!checked.size) return;
  $("#selcount").textContent = `${checked.size} selected`;
  const ts = [...checked].map(byId).filter(Boolean);
  $("#selread").textContent = ts.some(t => t.unread) ? "Read" : "Unread";
  $("#selbar [data-sel=archive]").hidden = inDrafts() || f == path("\\Archive");
}
function toggleCheck(id) { checked.has(id) ? checked.delete(id) : checked.add(id); anchor = id; render(); }
function selectRange(id) {
  const a = threads.findIndex(t => t.id == (anchor || sel)), b = threads.findIndex(t => t.id == id);
  if (a < 0) return toggleCheck(id);
  for (const t of threads.slice(Math.min(a, b), Math.max(a, b) + 1)) checked.add(t.id);
  render();
}
const targets = () => checked.size ? [...checked] : sel ? [sel] : [];

// ---- reading a conversation ----
// A message's content: from this page's memory, else from what this browser kept, else from the server. Every request
// to iCloud costs a round trip of ~250 ms however small it is, so most messages are here before they're opened (warm).
// still: asked for by the reader, which waits a moment before going to the server (fast j/k shouldn't fetch every
// message on the way) and then only if the conversation is still open.
const same = (m, b) => !m.mid || !b.mid || m.mid == b.mid; // a UID can come back for another message (a folder made anew)
function body(m, still) {
  const k = key(m);
  return (bodies[k] ??= (async () => {
    const b = (await kept.get([k])).get(k);
    if (b && same(m, b)) return (got[k] = b);
    if (still && !isPhone()) { await new Promise(r => setTimeout(r, 80)); if (!still()) throw Object.assign(new Error(""), { gone: true }); }
    const nb = await api(`/api/msg?${q$({ f: m.f, uid: m.uid })}`);
    kept.put([[k, nb]]);
    return (got[k] = nb);
  })().catch(e => { delete bodies[k]; throw e; }));
}
// Fetching ahead: the messages a conversation shows unfolded when it's opened (its unread ones and the last), for the
// top of the list, or every message of one conversation (soon: it's open, or the pointer is on it). The server sends a
// folder's messages in one IMAP command, so a batch costs about what one message does. Large ones wait to be opened.
const AHEAD = 40, BATCH = 10, SMALL = 400_000;
let warmQ = [], warming = false;
const wanted = new Set(); // keys asked for and not here yet
async function warm(ms, { soon = false } = {}) {
  if (inDrafts() || navigator.connection?.saveData) return;
  const todo = ms.filter(m => !got[key(m)] && !bodies[key(m)] && !wanted.has(key(m)) && !m.draft);
  if (!todo.length) return;
  const a = acct;
  for (const m of todo) wanted.add(key(m));
  const hits = await kept.get(todo.map(key));
  if (a != acct) return; // another account was opened meanwhile
  const left = [];
  for (const m of todo) {
    const k = key(m), b = hits.get(k);
    if (b && same(m, b)) { got[k] = b; bodies[k] ??= Promise.resolve(b); wanted.delete(k); }
    else if (started && !(m.size > SMALL)) left.push(m); else wanted.delete(k); // before the start has checked the sign-in: only what's kept
  }
  warmQ = soon ? [...left, ...warmQ] : [...warmQ, ...left];
  if (warming) return;
  warming = true;
  try {
    while (warmQ.length) {
      const batch = warmQ.splice(0, BATCH).filter(m => !got[key(m)] && !bodies[key(m)]);
      if (!batch.length) continue;
      // The reader may ask for one of these while they come: it waits for the batch instead of asking again.
      const req = api("/api/msgs", { items: batch.map(({ f, uid }) => ({ f, uid })) }, { acct: a })
        .then(d => { if (a != acct) throw Object.assign(new Error(""), { gone: true }); return new Map(d.list.map(b => [key(b), b])); });
      for (const m of batch) {
        const k = key(m);
        bodies[k] = req.then(byKey => { const b = byKey.get(k); if (!b) throw new Error("Message not found"); return (got[k] = b); })
          .catch(e => { if (a == acct) delete bodies[k]; throw e; });
        bodies[k].catch(() => {}).finally(() => wanted.delete(k));
      }
      let byKey;
      try { byKey = await req; } catch { for (const m of warmQ) wanted.delete(key(m)); warmQ = []; break; } // offline or another account: messages still come when they're opened
      kept.put(batch.map(m => [key(m), byKey.get(key(m))]).filter(([, b]) => b));
    }
  } finally {
    warming = false;
    for (const m of warmQ) wanted.delete(key(m));
    if (a != acct) { warmQ = []; wanted.clear(); }
  }
}
const opensWith = t => t.msgs.filter((m, i) => !m.seen || i == t.msgs.length - 1);
const warmList = () => { if (!q) warm(threads.slice(0, AHEAD).flatMap(opensWith)); };
function open(id, { push = true } = {}) {
  const t = byId(id); if (!t) return;
  sel = id; anchor = id; render();
  if (inDrafts()) return editDraft(t.msgs.at(-1), t.scheduled);
  for (const m of t.msgs) if (!m.seen) unfolded.add(key(m));
  unfolded.add(key(t.msgs.at(-1)));
  curKey = null;
  if (isPhone() && push) go("thread", { id });
  showThread(t); // at once: what's here shows now, the rest under a placeholder while it comes
  warm(t.msgs, { soon: true }); // the folded ones too, so unfolding is instant
}
// Where a message's text will be, while it comes: shown only if that takes a moment (index.html).
const skel = '<div class="skel" aria-hidden="true">' + [92, 86, 95, 60, 0, 88, 74].map(w => `<i style="width:${w}%"></i>`).join("") + "</div>";
function showThread(t) {
  const archive = f == path("\\Archive"), star = t.flagged ? "Unstar" : "Star";
  const other = showThread.id != t.id && !isPhone(); showThread.id = t.id; // on a phone the whole view comes in instead
  $("#reader").innerHTML = `<article class="conv${other ? " in" : ""}">
    <div class="bar"><button class="back" data-cmd="back">${I.back}<span>${esc(fname(f))}</span></button>
      <button data-r="reply" title="${tip("Reply", "r")}">${lb("reply", "Reply")}</button>${toMany(t) ? `<button data-r="all" title="${tip("Reply all", "a")}">${lb("all", "Reply all")}</button>` : ""}<button data-r="fwd" title="${tip("Forward", "f")}">${lb("fwd", "Forward")}</button><span class="grow"></span>
      ${archive ? "" : `<button data-act="archive" title="${tip("Archive", "e")}">${lb("archive", "Archive")}</button>`}<button data-act="trash" title="${tip("Delete", "#")}">${lb("trash", "Delete")}</button>${starsOn() ? `<button data-act="${t.flagged ? "unstar" : "star"}" class="${t.flagged ? "on" : ""}" title="${tip(star, "s")}">${lb("star", star)}</button>` : ""}${ib("more", "More", 'data-cmd="threadmenu"')}</div>
    <h1>${esc(t.subject || "(no subject)")}</h1>
    ${t.msgs.map(m => `<section class="m" data-k="${esc(key(m))}"></section>`).join("")}
    ${(t.drafts || []).map(d => `<section class="m dm" data-dk="${esc(key(d))}"></section>`).join("")}
  </article>
  <nav class="tbar" aria-label="Actions">${archive ? "" : `<button data-act="archive">${lb("archive", "Archive")}</button>`}<button data-act="trash">${lb("trash", "Delete")}</button><button data-r="reply">${lb("reply", "Reply")}</button><button data-cmd="threadmenu">${lb("more", "More")}</button></nav>`;
  t.msgs.forEach(m => paint(t, m));
  (t.drafts || []).forEach(d => paintDraft(t, d));
  const r = $("#reader"); r.scrollTop = 0; closeCard();
  const lastOpen = $$(".m[data-k]:not(.folded)").at(-1);
  if (t.msgs.length > 3 && lastOpen) r.scrollTop = lastOpen.offsetTop - 56;
}
// Someone's picture: their Gravatar, and their initials (from the name, else the address) until it comes or if there's none.
const faces = new Map(); // address → its picture's URL, null for none, a Promise while it's asked for
function face(addr) {
  if (faces.has(addr)) return faces.get(addr);
  if (!addr || /\.(example|test|invalid|localhost)$/.test(addr) || !crypto.subtle) return faces.set(addr, null), null; // the sample's made-up people ask nobody
  const ask = (async () => {
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(addr)))].map(x => x.toString(16).padStart(2, "0")).join("");
    const url = `https://gravatar.com/avatar/${h}?s=96&d=404`; // 404: nobody there, so the initials stay
    await new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = url; });
    return url;
  })().catch(() => null).then(url => {
    faces.set(addr, url);
    if (url) for (const s of document.querySelectorAll(`.av[data-av="${CSS.escape(addr)}"]`)) s.innerHTML = `<img src="${url}" alt="">`;
    return url;
  });
  faces.set(addr, ask);
  return ask;
}
const avatar = a => {
  const addr = (a?.address || "").trim().toLowerCase(), url = face(addr);
  const initials = (a?.name || addr).split(/[\s@._-]+/).filter(w => /^\p{L}/u.test(w)).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "@";
  return `<span class="av" data-av="${esc(addr)}" aria-hidden="true">${typeof url == "string" ? `<img src="${url}" alt="">` : esc(initials)}</span>`;
};
// A reply you started (it lives in Drafts): what you've written so far, to go on with.
async function paintDraft(t, d) {
  const el = document.querySelector(`.dm[data-dk="${CSS.escape(key(d))}"]`); if (!el) return;
  const row = text => `<button class="mrow" data-draft="${esc(key(d))}" title="Continue writing">${avatar(d.from)}<b><span class="drm">${d.scheduled ? `Sends ${esc(when(d.scheduled))}` : "Draft"}</span>${d.to?.length ? ` to ${esc(d.to.map(who).join(", "))}` : ""}</b><span class="date">${day(d.date)}</span></button>`
    + `<div class="dtext" data-draft="${esc(key(d))}">${text == null ? "" : esc(text) || '<i>Nothing written yet</i>'}</div>`;
  el.innerHTML = row(null);
  try {
    const b = await body(d), own = splitQuote(b.text || "")[0].split(/\n-- \n/)[0].trim();
    if (showThread.id == t.id && el.isConnected) el.innerHTML = row(own);
  } catch {}
}
async function paint(t, m) {
  const el = document.querySelector(`.m[data-k="${CSS.escape(key(m))}"]`); if (!el) return;
  const k = key(m), name = m.mine ? "me" : who(m.from), cur = k == curKey ? " cur" : "";
  if (!unfolded.has(k)) {
    const open = el.childElementCount && !el.classList.contains("folded"), h = el.offsetHeight, mb = getComputedStyle(el).marginBottom;
    el.className = "m folded" + cur;
    el.innerHTML = `<button class="mrow" data-unfold aria-expanded="false">${avatar(m.from)}<b>${esc(name)}</b><span class="date">${day(m.date)}</span></button>`;
    // folding: the message shrinks to its line, so what's below moves up instead of jumping (clipped only top and bottom)
    if (open && motion.matches) el.animate([{ height: h + "px", marginBottom: mb }, { height: el.offsetHeight + "px", marginBottom: getComputedStyle(el).marginBottom }]
      .map(x => ({ ...x, clipPath: "inset(0 -20px)" })), { duration: MOVE, easing: "cubic-bezier(.2, .8, .3, 1)" });
    return;
  }
  el.className = "m" + cur + (el.classList.contains("folded") || !got[k] ? " in" : ""); // what's new under the header fades in
  // The sender's name and the date; the name opens the addresses below it (each opens its card).
  const head = `<div class="mh" data-fold>${avatar(m.from)}<button class="who" data-det aria-expanded="${details.has(k)}"><b>${esc(name)}</b></button>`
    + `<span class="date">${stamp(m.date)}</span></div>`;
  if (!got[k]) el.innerHTML = head + skel;
  let b;
  const here = () => showThread.id == t.id && el.isConnected;
  try { b = got[k] || await body(m, here); } catch (e) { if (!e.gone && here()) el.innerHTML = head + `<p class="err">${esc(e.message)}</p>`; return; }
  if (!here()) return;
  if (!m.seen) setTimeout(() => { // reading changes nothing on the server by itself; mark it read here, once it's been on screen a moment (not on the way past with j/k)
    if (m.seen || !here()) return;
    const counts = shift(unreadChange([m], "seen"));
    m.seen = true; t.unread = t.msgs.filter(x => !x.seen).length; render();
    api("/api/act", { items: [{ f: m.f, uid: m.uid }], act: "seen" }).then(() => { shifted(counts, true); loadFolders(); }, () => shifted(counts, false));
  }, 300);
  const to = [...b.to, ...b.cc].map((a, i) => `<button class="who" data-who="${i}">${esc(a.me ? "me" : who(a))}</button>`).join(", ");
  const imgs = b.attachments.filter(a => a.view && a.type.startsWith("image/"));
  const files = b.attachments.filter(a => !imgs.includes(a));
  const url = (a, view) => `/api/att?${q$({ f: b.f, uid: b.uid, i: a.i, a: acct })}${view ? "&view" : ""}`;
  el.innerHTML = `${head}<div class="mto"${details.has(k) ? "" : " hidden"}><span>from <button class="who" data-who="from">${esc(b.from?.address || m.from?.address || "")}</button></span>`
    + `<span>to ${to || "—"}</span>${b.unsubscribe ? '<button data-unsub>Unsubscribe</button>' : ""}</div>${inviteCard(b)}
    <div class="atts">${imgs.map(a => `<a class="chip" href="${url(a, 1)}" data-image title="${esc(a.name)}"><img src="${url(a, 1)}" alt="" loading="lazy">`
      + `${fileName(a.name)}<span class="sz">${size(a.size)}</span></a>`).join("")}${files.map(a => `<a class="chip" href="${url(a, a.view)}" title="${esc(a.name)}" ${a.view ? 'target="_blank"' : "download"}>`
      + `${I.clip}${fileName(a.name)}<span class="sz">${size(a.size)}</span></a>`).join("")}</div><div class="bd"></div>
    <div class="mfoot"><button data-mr="reply">${lb("reply", "Reply")}</button>${others(b).length ? `<button data-mr="all">${lb("all", "Reply all")}</button>` : ""}<button data-mr="fwd">${lb("fwd", "Forward")}</button></div>`;
  fitNames(el);
  renderBody(el.querySelector(".bd"), b, t.msgs.length > 1);
}
// A cut name's start ends in "…" right against the end of the name (CSS's own ellipsis leaves a gap of up to a letter before it).
export function fitNames(root) {
  for (const s of root.querySelectorAll(".chip .nm > :first-child")) {
    if (s.scrollWidth <= s.clientWidth) continue;
    const full = s.textContent; let lo = 0, hi = full.length;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; s.textContent = full.slice(0, m) + "…"; if (s.scrollWidth <= s.clientWidth) lo = m; else hi = m - 1; }
    s.textContent = full.slice(0, lo).trimEnd() + "…";
  }
}
// ---- a mail on the dark page or on white paper ----
// In dark mode every mail goes on the dark page. One with dark styles of its own gets to use them, and is turned
// (darkenMail) all the same: many say they know dark (a color-scheme meta, a rule or two) and still leave black text
// set inline, which no dark rule reaches; what their own styles already made dark and readable is left as it is.
// White paper is a switch away, on the mail itself, and kept for whoever sent it; there the mail's dark styles must not
// apply (pale text on white): an unknown value never matches.
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
const sender = b => (b.from?.address || "").toLowerCase();
const onDark = b => !!b.html && darkMQ.matches && (store.get("paper") || {})[sender(b)] != "light";
function swapPaper(t, b) {
  const papers = store.get("paper") || {};
  if (onDark(b)) papers[sender(b)] = "light"; else delete papers[sender(b)]; // dark is the usual: nothing to keep
  store.set("paper", papers);
  for (const m of t.msgs) if (got[key(m)] && sender(got[key(m)]) == sender(b)) paint(t, m);
}
darkMQ.addEventListener("change", () => { const t = current(); if (t) t.msgs.forEach(m => paint(t, m)); });
// The mail turned for the dark page before it shows, element by element: light backgrounds go dark, text that wouldn't
// read goes light (lib.js), and so do borders drawn on a light background (on a dark one, the mail's own dark styles
// drew them). Pictures stay as they are, but for a logo whose ink would vanish on the dark (a black wordmark on
// see-through): that one is turned light (darkLogo). Whatever sits on a background picture stays as it is.
// Everything is read first, then written: reading after each write would have the styles worked out again each time.
function darkenMail(d) {
  const win = d.defaultView, page = [17, 17, 17, 1], paper = [255, 255, 255, 1], under = new Map(), writes = [], logos = [];
  const swap = (el, prop, c, n) => { if (n != c) writes.push([el, prop, css(n)]); };
  for (const el of [d.documentElement, d.body, ...d.body.querySelectorAll("*")]) {
    if (el instanceof win.SVGElement) continue;
    const cs = win.getComputedStyle(el), p = el.parentElement, [below, was] = under.get(p) || [page, paper]; // with no background of its own, a mail was made for white
    let bg = below, orig = was; // what's behind its text, once turned and as the mail had it; null where that's a picture
    const c = rgba(cs.backgroundColor);
    if (cs.backgroundImage != "none") bg = orig = null;
    else if (c && c[3] > 0 && (below || c[3] >= 1)) { const n = darkBg(c); swap(el, "background-color", c, n); bg = over(n, below || page); orig = el == d.documentElement && css(c) == css(page) ? paper : over(c, was || paper); } // the page's own black isn't the mail's
    if (bg) {
      const t = rgba(cs.color); if (t) swap(el, "color", t, readableOn(t, bg));
      if (orig && lum(orig) > 0.3) for (const side of ["top", "right", "bottom", "left"]) {
        if (cs[`border-${side}-style`] == "none" || cs[`border-${side}-width`] == "0px") continue;
        const bc = rgba(cs[`border-${side}-color`]); if (bc) swap(el, `border-${side}-color`, bc, darkBg(bc));
      }
      if (el.localName == "img") logos.push([el, bg]);
    }
    under.set(el, [bg, orig]);
  }
  for (const [el, prop, v] of writes) el.style.setProperty(prop, v, "important");
  for (const [el, bg] of logos) darkLogo(el, bg);
}
// Its pixels are read from a copy this server fetches (/api/img: the picture's own site seldom lets a page read them),
// and what was found is kept for that picture, so each one is fetched once. The mail still shows it from where it is.
const inks = new Map(Object.entries(store.get("ink") || {}));
function keepInk(k, v) {
  inks.set(k, v); while (inks.size > 300) inks.delete(inks.keys().next().value);
  store.set("ink", Object.fromEntries(inks));
}
function darkLogo(img, bg) {
  const turn = () => img.style.setProperty("filter", "invert(1) hue-rotate(180deg)", "important");
  const look = () => {
    const src = img.currentSrc || img.src; if (!src || /\.jpe?g(\?|#|$)/i.test(src)) return;
    const from = /^data:image\//i.test(src) ? src : /^https?:/i.test(src) ? "/api/img?u=" + encodeURIComponent(src) : null; if (!from) return;
    const k = `${css(bg)} ${src}`; if (inks.has(k)) return void (inks.get(k) && turn());
    const probe = new Image();
    probe.onload = () => {
      const s = Math.min(1, 64 / Math.max(probe.naturalWidth, probe.naturalHeight, 1));
      const w = Math.max(1, Math.round(probe.naturalWidth * s)), h = Math.max(1, Math.round(probe.naturalHeight * s));
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const g = cv.getContext("2d", { willReadFrequently: true }); g.drawImage(probe, 0, 0, w, h);
      let lost; try { lost = sinks(g.getImageData(0, 0, w, h).data, bg); } catch { return; }
      if (!from.startsWith("data:")) keepInk(k, lost);
      if (lost) turn();
    };
    probe.onerror = () => inks.set(k, false); // not kept: next time the page opens, it's asked again
    probe.src = from;
  };
  if (img.complete) look(); else img.addEventListener("load", look, { once: true });
}
const lightOnly = html => html.replace(/prefers-color-scheme\s*:\s*dark/gi, "prefers-color-scheme: never");
// Plain text: links, and the quoted history at the end folded behind "···".
function renderBody(el, b, inThread) {
  const k = key(b);
  if (!b.html) {
    const [main, quoted] = splitQuote(b.text || "");
    el.innerHTML = `<div class="text">${linkify(main)}</div>` + (quoted
      ? `<button class="dots" data-q aria-label="Show quoted text" title="Show quoted text">···</button><div class="text qt" ${quotes.has(k) ? "" : "hidden"}>${linkify(quoted)}</div>` : "");
    return;
  }
  // Mail HTML runs in a sandbox: no scripts, no referrer. Its images, styles and fonts come from wherever it says.
  const allow = " https: http:";
  const hideQuotes = inThread && !quotes.has(k) && /gmail_quote|type="?cite/i.test(b.html), dark = onDark(b);
  el.innerHTML = "";
  const frame = document.createElement("div"), sizer = document.createElement("div"), fr = document.createElement("iframe");
  frame.className = "frame" + (dark ? " dark" : ""); frame.append(sizer); sizer.append(fr);
  fr.sandbox = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
  fr.referrerPolicy = "no-referrer";
  fr.style.visibility = "hidden"; // until the mail is in: Safari paints the empty frame white first, a flash on the dark page
  fr.srcdoc = `<meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${allow}; style-src 'unsafe-inline'${allow}; font-src data:${allow}">
    <base target="_blank"><style>${dark ? ":root{color-scheme:dark;background:#111}body{padding:4px 0;color:#e0e0e0}a{color:#e0e0e0}"
      : ":root{color-scheme:light only!important}body{padding:20px;color:#262626}@media(max-width:520px){body{padding:12px}}"}
    body{margin:0;font:14px/1.5 -apple-system,sans-serif;overflow-wrap:break-word}img{max-width:100%;height:auto}
    ${hideQuotes ? ".gmail_quote,blockquote[type=cite]{display:none}" : ""}</style>${dark ? b.html : lightOnly(b.html)}`;
  // Newsletters are often laid out 600 px or more wide: on a narrow screen the mail is scaled down to fit
  // (to half size at most; past that it scrolls sideways inside its own box, never the page).
  // Fitted as soon as the mail's text is in, not at "load", which waits for every picture and font it asks for
  // (seconds, for some): until then it showed as one cut line. Pictures that come later only make it taller.
  let d, width = 0, natural = 0, lastH = 0, grew = 0, asked = performance.now();
  const fit = () => {
    const w = frame.clientWidth; if (!w) return;
    if (w != width) { width = w; fr.style.width = w + "px"; fr.style.transform = ""; natural = d.documentElement.scrollWidth; }
    const s = natural <= w + 1 ? 1 : natural * 0.5 <= w + 60 ? w / natural : 0.5; // a little under half is fine; much less, and it scrolls
    fr.style.width = (s < 1 ? natural : w) + "px";
    fr.style.transform = s < 1 ? `scale(${s})` : "";
    const h = d.documentElement.scrollHeight;
    if (h > lastH && h - lastH == grew) return; // it grows by the same step each time: it's following us
    grew = h > lastH ? h - lastH : 0; lastH = h;
    fr.style.height = h + "px";
    sizer.style.height = Math.ceil(h * s) + "px"; sizer.style.width = (s < 1 ? Math.ceil(natural * s) : w) + "px";
  };
  const start = () => {
    if (d || !frame.isConnected) return;
    const doc = fr.contentDocument; // the empty page the frame starts with doesn't count
    if (!doc || doc.URL != "about:srcdoc" || doc.readyState == "loading" || !doc.body) return void requestAnimationFrame(start);
    // colours are turned once its own style sheets are in, if it links any (a moment at most: it shows anyway after that)
    if (dark && performance.now() - asked < 1500 && [...doc.querySelectorAll('link[rel~="stylesheet" i]')].some(l => !l.sheet)) return void requestAnimationFrame(start);
    d = doc; if (dark) darkenMail(d); fit(); fr.style.visibility = ""; noZoom(d); // fitted before the next paint
    new ResizeObserver(fit).observe(d.body); new ResizeObserver(fit).observe(frame);
  };
  fr.onload = () => { start(); if (d) { width = 0; fit(); } }; // pictures in: the mail may be wider now
  requestAnimationFrame(start);
  el.append(frame);
  // In the mail's corner, the sun puts it on white paper (the moon, back on the dark page).
  if (darkMQ.matches) el.insertAdjacentHTML("beforeend", ib(dark ? "sun" : "moon", dark ? "Show on white" : "Show on dark", "data-paper", "", " paper" + (dark ? "" : " light")));
  if (hideQuotes) el.insertAdjacentHTML("beforeend", '<button class="dots" data-q aria-label="Show quoted text" title="Show quoted text">···</button>');
}
export function clear() {
  sel = null; curKey = null; showThread.id = null;
  $("#reader").innerHTML = '<p class="quiet">Quiet.</p>';
  render();
  if (isPhone() && view == "thread") back();
}

// ---- calendar invitations ----
function inviteCard(b) {
  const v = b.invite; if (!v?.start) return "";
  const span = eventSpan(v);
  const done = store.get("rsvp:" + v.uid);
  const answer = v.method == "REQUEST" && v.organizer && !v.organizer.me;
  return `<div class="invite"><b>${esc(v.summary || "Invitation")}</b><div class="when">${esc(span)}${v.location ? " · " + esc(v.location) : ""}</div>
    ${v.organizer ? `<div class="when">from ${esc(who(v.organizer))}</div>` : ""}
    ${v.method == "CANCEL" ? '<div class="when">This event was cancelled</div>' : answer
      ? `<div class="iacts">${done ? `<span>${done == "accept" ? "You accepted" : "You declined"}</span>` : ""}<button data-rsvp="accept">Accept</button><button data-rsvp="decline">Decline</button>${hasCalendar ? `<button data-day="${v.start.allDay ? v.start.at : dayKey(new Date(v.start.at))}">See the day</button>` : ""}</div>` : ""}</div>`;
}
async function rsvp(b, accept) {
  try {
    const { inCalendar } = await api("/api/rsvp", { f: b.f, uid: b.uid, i: b.invite.i, accept });
    forgetCalendar();
    store.set("rsvp:" + b.invite.uid, accept ? "accept" : "decline");
    toast((accept ? "Accepted" : "Declined") + (inCalendar === null ? ", but the calendar couldn't be changed" : accept && inCalendar ? ", and in your calendar" : ""));
    const t = current(), m = t?.msgs.find(x => key(x) == key(b)); if (m) paint(t, m);
  } catch (e) { toast(e.message, { err: true }); }
}

// ---- the card on a name: who it is, what the headers say about how the message got here, what you can do ----
// A click opens it (a tap: a sheet from the bottom on a phone); with a mouse, resting on the name for a moment does too,
// and it goes again when the pointer leaves both. A click on a card that opened that way keeps it open.
const FAILED = ["fail", "softfail", "permerror"];
const and = l => (l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l.at(-1) : l[0]);
// "DMARC failed · SPF and DKIM passed": bad when DMARC failed, or something failed and DMARC didn't pass to make up for it.
function checksOf(ab) {
  const all = [["SPF", ab.spf], ["DKIM", ab.dkim], ["DMARC", ab.dmarc]].filter(x => x[1]); if (!all.length) return null;
  const failed = all.filter(x => FAILED.includes(x[1])).map(x => x[0]), passed = all.filter(x => x[1] == "pass").map(x => x[0]);
  const other = all.filter(x => x[1] != "pass" && !FAILED.includes(x[1])).map(x => `${x[0]} ${x[1]}`);
  return { text: [failed.length && `${and(failed)} failed`, passed.length && `${and(passed)} passed`, ...other].filter(Boolean).join(" · "),
    bad: ab.dmarc == "fail" || (failed.length > 0 && ab.dmarc != "pass") };
}
const cardState = { el: null, pinned: false, open: 0, close: 0 };
function closeCard() {
  clearTimeout(cardState.open); clearTimeout(cardState.close);
  $("#card").hidden = true; cardState.el = null; cardState.pinned = false;
}
function openCard(el, m, { hover = false } = {}) {
  const c = $("#card"), sheet = isPhone() || (matchMedia("(pointer: coarse)").matches && narrowMQ.matches);
  if (cardState.el == el && !c.hidden) { if (!hover && !cardState.pinned) pinCard(sheet); return; }
  const b = got[key(m)], sender = el.dataset.who == "from";
  const a = sender ? b?.from || m.from : (b ? [...b.to, ...b.cc] : [])[Number(el.dataset.who)];
  if (!a?.address) return;
  closeMenus();
  const name = a.me ? "me" : a.name || "", addr = a.address, ab = sender && b?.about;
  const rows = [];
  const fake = a.name?.match(/[^\s<>()"']+@[^\s<>()"']+\.\w+/)?.[0]; // "PayPal service@paypal.com" <x@elsewhere>
  if (fake && fake.toLowerCase() != addr.toLowerCase()) rows.push(["Careful", "The name shows a different address than the one this came from", true]);
  if (sender && b?.replyTo?.address && b.replyTo.address.toLowerCase() != addr.toLowerCase()) rows.push(["Reply to", full(b.replyTo)]);
  if (ab?.sender) rows.push(["Sent by", ab.sender]);
  if (ab?.list) rows.push(["List", ab.list.name ? `${ab.list.name} (${ab.list.id})` : ab.list.id]);
  if (ab?.mailedBy) rows.push(["Mailed by", ab.mailedBy]);
  if (ab?.signedBy?.length) rows.push(["Signed by", ab.signedBy.join(", ")]);
  const ch = ab && checksOf(ab); if (ch) rows.push(["Checks", ch.text, ch.bad]);
  if (ab?.mailer) rows.push(["Sent with", ab.mailer]);
  if (ab?.org) rows.push(["Organization", ab.org]);
  if (!a.me) rows.push(["History", "…"]);
  c.innerHTML = `<div class="ch">${avatar(a)}<div class="cn">${name ? `<b>${esc(name)}</b>` : ""}<span>${esc(addr)}</span></div></div>
    ${rows.length ? `<dl>${rows.map(([k, v, bad]) => `<dt>${k}</dt><dd${k == "History" ? ' class="hist"' : ""}${bad ? ' class="err"' : ""}>${esc(v)}</dd>`).join("")}</dl>` : ""}
    <div class="cacts">${a.me ? "" : '<button data-c="write">Write</button>'}<button data-c="copy">Copy address</button>${a.me ? "" : '<button data-c="find">Find mail</button>'}${sender && b?.unsubscribe ? '<button data-c="unsub">Unsubscribe</button>' : ""}</div>`;
  c.className = sheet ? "sheet" : ""; c.hidden = false;
  cardState.el = el; cardState.pinned = false;
  if (!sheet) place(c, el);
  if (!hover) pinCard(sheet);
  c.onclick = e => {
    const x = e.target.closest("[data-c]"); if (!x) return void (cardState.pinned || pinCard(sheet));
    closeMenus();
    if (x.dataset.c == "write") write({ to: full(a) });
    if (x.dataset.c == "copy") navigator.clipboard.writeText(addr).then(() => toast("Address copied"), () => toast("Couldn't copy", { err: true }));
    if (x.dataset.c == "find") { $("#q").value = `${addr} in:all`; $(".listpane").classList.add("searching"); runSearch(); }
    if (x.dataset.c == "unsub") unsubscribe(b);
  };
  if (a.me) return;
  api(`/api/person?${q$({ address: addr })}`).then(p => {
    const h = c.querySelector(".hist"); if (cardState.el != el || !h) return;
    const since = p.since && new Date(p.since).toLocaleDateString(LOCALE, { month: "long", year: "numeric" });
    const parts = [p.from && `${p.from} from them`, p.to && `${p.to} from you`].filter(Boolean);
    h.textContent = sender && p.from <= 1 && !p.to ? "The first message from this address" : parts.length ? parts.join(" · ") + (since ? `, since ${since}` : "") : "No other mail";
  }, () => { const h = c.querySelector(".hist"); if (h) h.closest("dd").previousElementSibling.remove(), h.remove(); });
}
// Opened for good: a click outside closes it, as with menus, and the keyboard goes into it.
function pinCard(sheet) {
  cardState.pinned = true; clearTimeout(cardState.close);
  cover(sheet); menu.back = cardState.el;
  $("#card").querySelector("button")?.focus({ preventScroll: true });
}
(() => {
  const r = $("#reader"), c = $("#card"), mouse = e => e.pointerType == "mouse" && mouseMQ.matches;
  const leaveSoon = () => { clearTimeout(cardState.close); cardState.close = setTimeout(() => cardState.pinned || closeCard(), 250); };
  r.addEventListener("pointerover", e => {
    const w = mouse(e) && e.target.closest("[data-who]"); if (!w) return;
    clearTimeout(cardState.open); clearTimeout(cardState.close);
    if (w == cardState.el) return;
    const sec = w.closest(".m"), t = current(), m = sec && t?.msgs.find(x => key(x) == sec.dataset.k); if (!m) return;
    cardState.open = setTimeout(() => openCard(w, m, { hover: true }), cardState.el ? 120 : 450); // quicker from one name to the next
  });
  r.addEventListener("pointerout", e => {
    const w = e.target.closest("[data-who]"); if (!w || w.contains(e.relatedTarget)) return;
    clearTimeout(cardState.open);
    if (w == cardState.el) leaveSoon();
  });
  r.addEventListener("scroll", () => cardState.pinned || closeCard(), { passive: true });
  c.addEventListener("pointerenter", () => clearTimeout(cardState.close));
  c.addEventListener("pointerleave", e => mouse(e) && leaveSoon());
})();

// ---- unsubscribe, original source ----
async function unsubscribe(b) {
  const u = b.unsubscribe; if (!u) return;
  if (u.oneClick) {
    if (!confirm(`Unsubscribe from ${who(b.from)}?`)) return;
    try { await api("/api/unsubscribe", { f: b.f, uid: b.uid }); return toast("Unsubscribed"); }
    catch (e) { if (!u.url) return toast(e.message, { err: true }); }
  }
  if (u.url) return window.open(u.url, "_blank", "noopener,noreferrer");
  const m = new URL(u.mailto);
  write({ title: "Unsubscribe", to: decodeURIComponent(m.pathname), subject: m.searchParams.get("subject") || "unsubscribe", text: m.searchParams.get("body") || "", nosig: true });
}
const original = m => window.open(`/api/raw?${q$({ f: m.f, uid: m.uid, a: acct })}`, "_blank", "noopener");
function viewImage(href) {
  $("#viewer img").src = href; $("#vopen").href = href; $("#viewer").hidden = false;
  if (isPhone()) history.pushState({ v: "viewer" }, "");
}
function closeViewer() { if (history.state?.v == "viewer") history.back(); else $("#viewer").hidden = true; }

// ---- actions on conversations (one or several); moves can be undone ----
const DONE = { archive: "Archived", trash: "Deleted", spam: "Marked as spam", notspam: "Moved to Inbox" };
// Rows that leave the list (archived, deleted, moved) close up first, so you see where they went.
// While they do, they take no other action: a second "e" pressed meanwhile doesn't archive them twice.
const leaving = new Set();
async function leave(ids) {
  if (isPhone() && view != "list") return;
  if (!moveRows(ids.filter(id => row(id)), false)) return;
  for (const id of ids) leaving.add(id);
  await new Promise(r => setTimeout(r, MOVE));
  for (const id of ids) leaving.delete(id);
}
// Takes conversations off the list; when the open one goes, the next one opens (on a phone: back to the list).
// Answers where each one was, so undo can put them back.
function remove(ts) {
  const shown = ts.find(t => t.id == sel), i = threads.indexOf(shown), stays = t => !ts.includes(t);
  const removed = ts.map(t => [threads.indexOf(t), t]).filter(([j]) => j >= 0);
  for (const t of ts) checked.delete(t.id);
  // The next one is the one below it that stays (several may go at once), or else the one above.
  const n = shown && (threads.slice(i + 1).find(stays) || threads.slice(0, i).findLast(stays));
  threads = threads.filter(stays);
  if (shown) {
    if (isPhone()) { sel = null; back(); }
    else n ? open(n.id) : clear();
  }
  removed.open = shown && !isPhone() ? { id: shown.id, then: sel } : null;
  return removed;
}
// Conversations put back by undo get new UIDs where they land; until the list from the server says which, an action
// on one of them shows at once but its request waits for that list, and goes with the UIDs it has.
const settling = new Map(); // id → promise of the server's threads by id (or nothing, if it didn't get them)
// The messages an action is about, in each conversation.
const itemsOf = (ts, a) => ts.flatMap(t => {
  const here = t.msgs.filter(m => m.here), latest = here.at(-1) || t.msgs.at(-1);
  return { star: [latest], unstar: t.msgs.filter(m => m.flagged), unseen: [latest], seen: t.msgs.filter(m => !m.seen) }[a] || here;
});
async function act(ids, a, to, { say = false } = {}) {
  let ts = ids.filter(id => !leaving.has(id)).map(byId).filter(Boolean); if (!ts.length) return;
  if (a == "archive" && f == path("\\Archive")) return;
  const move = ["archive", "trash", "spam", "notspam", "move"].includes(a), n = ts.length > 1 ? ` (${ts.length})` : "";
  const forGood = a == "trash" && (f == path("\\Trash") || !path("\\Trash"));
  const dest = { archive: path("\\Archive"), trash: forGood ? null : path("\\Trash"), spam: path("\\Junk"), notspam: "INBOX", move: to }[a];
  const counts = shift(unreadChange(itemsOf(ts, a), move ? "move" : a, dest)); // the unread counts change now, as the rows do
  // A move says so (with Undo) at once, not once the server has done it: undo puts them back here straight away
  // and moves them back on the server when it can.
  const job = move && { cancelled: false, removed: null, res: null, counts };
  if (move) {
    offerUndo((a == "move" ? `Moved to ${fname(to)}` : forGood ? "Deleted for good" : DONE[a]) + n, forGood ? null : () => undoMove(job));
    const ids = ts.map(t => t.id);
    await leave(ids);
    if (job.cancelled) { shifted(counts, false); for (const id of ids) moving.delete(id); render(); moveRows(ids, true); return; } // undone while closing up
    ts = ts.map(t => byId(t.id)).filter(Boolean); if (!ts.length) return shifted(counts, false); // the list may have been loaded again meanwhile
  }
  const items = itemsOf(ts, a), wait = ts.map(t => settling.get(t.id)).filter(Boolean);
  const removed = move ? remove(ts) : [], gone = expect(removed, { gone: true });
  if (move) { job.removed = removed; keep(); }
  if (!move) {
    for (const t of ts) {
      for (const m of t.msgs) if (items.includes(m)) { if (a == "seen" || a == "unseen") m.seen = a == "seen"; else m.flagged = a == "star"; }
      t.unread = t.msgs.filter(m => !m.seen).length; t.flagged = t.msgs.some(m => m.flagged);
      if (t.id == sel && (a == "star" || a == "unstar"))
        for (const b of $$('#reader [data-act="star"], #reader [data-act="unstar"]')) { const l = t.flagged ? "Unstar" : "Star"; b.dataset.act = l.toLowerCase(); b.classList.toggle("on", t.flagged); b.innerHTML = lb("star", l); b.title = tip(l, "s"); }
    }
  }
  render();
  const req = (async () => {
    let these = items;
    if (wait.length) { // just undone: the same messages, where undo put them
      const fresh = new Map((await Promise.all(wait)).flatMap(m => [...(m || [])]));
      these = itemsOf(ts.map(t => fresh.get(t.id) || t), a);
    }
    return api("/api/act", { items: these.map(({ f, uid }) => ({ f, uid })), act: a, to });
  })();
  if (move) job.res = req;
  try {
    await req;
    settle(gone, true); shifted(counts, true);
    if (!move && say) {
      const opposite = { seen: "unseen", unseen: "seen", star: "unstar", unstar: "star" }[a];
      offerUndo({ seen: "Marked as read", unseen: "Marked as unread", star: "Starred", unstar: "Unstarred" }[a] + n, () => act(ids, opposite));
    }
    loadFolders().catch(() => {});
  } catch (e) { settle(gone, false); shifted(counts, false); toast(e.message, { err: true }); load(); }
}
// Undo of a move: the conversations open up again where they were (if they're still off the list: one that came back
// meanwhile stays put), and go back on the server once it has said where the move put them.
function undoMove(job) {
  if (!job.removed) return void (job.cancelled = true); // still closing up: it opens again instead of going
  const back = job.removed.filter(([, t]) => !byId(t.id)).sort((x, y) => x[0] - y[0]); if (!back.length) return;
  for (const [i, t] of back) threads.splice(Math.min(i, threads.length), 0, t);
  const es = expect(back, {}), o = job.removed.open;
  const counts = shift(Object.fromEntries(Object.entries(job.counts.d).map(([p, n]) => [p, -n]))); // back as they were
  if (o && sel == o.then && back.some(([, t]) => t.id == o.id)) open(o.id); else render(); // the one you had open, open again
  moveRows(back.map(([, t]) => t.id), true); keep();
  const done = (async () => {
    let r;
    try { r = await job.res; } catch { settle(es, false); shifted(counts, false); return; } // the move didn't happen (act says so and loads the list)
    let ok = !!r.undo?.length;
    try { await putBack(r.undo || []); } catch (e) { ok = false; toast(e.message, { err: true }); }
    if (!r.undo?.length) toast("Couldn't undo that", { err: true });
    settle(es, ok); shifted(counts, ok); const sent = await load(); loadFolders().catch(() => {});
    return sent;
  })();
  for (const [, t] of back) settling.set(t.id, done);
  done.finally(() => { for (const [, t] of back) if (settling.get(t.id) == done) settling.delete(t.id); });
}
// Moved messages back where they were: the undo the server answered a move with.
async function putBack(undo) {
  for (const u of undo) await api("/api/act", { items: u.uids.map(uid => ({ f: u.f, uid })), act: "move", to: u.to });
}
// Toggles act on the whole group: if any is unread, all become read (and likewise for stars). say: with Undo.
function toggle(kind, ids = targets(), say = false) {
  const ts = ids.map(byId).filter(Boolean); if (!ts.length) return;
  if (kind == "seen") act(ids, ts.some(t => t.unread) ? "seen" : "unseen", null, { say });
  else act(ids, ts.some(t => !t.flagged) ? "star" : "unstar", null, { say });
}
async function readAll() {
  const counts = shift({ [f]: -(folders.find(x => x.path == f)?.unseen || 0) });
  for (const t of threads) { t.msgs.forEach(m => (m.seen = true)); t.unread = 0; }
  render();
  try { await api("/api/readall", { f }); shifted(counts, true); toast(`Everything in ${fname(f)} is read`); loadFolders().catch(() => {}); }
  catch (e) { shifted(counts, false); toast(e.message, { err: true }); load(); }
}
const plain = b => b.text || new DOMParser().parseFromString(b.html || "", "text/html").body.textContent || "";
// The message a reply from the bar (or r / a) answers: the last one someone else sent; forward takes the last one.
const answers = t => [...t.msgs].reverse().find(x => !x.mine) || t.msgs.at(-1);
// Whether reply all would reach anyone a plain reply doesn't (from the message itself once it's here, else from the list).
const isMe = a => !!a?.address && identities.some(x => x.address.toLowerCase() == a.address.toLowerCase());
const toMany = t => { const m = answers(t), b = got[key(m)]; return others(b || m, b ? undefined : isMe).length > 0; };
async function reply(kind, m) {
  const t = current(); if (!t) return;
  const started = kind != "fwd" && t.drafts?.findLast(d => !/^\s*fwd?:/i.test(d.subject)); // a reply already begun: go on with it
  if (started) return editDraft(started, started.scheduled);
  m ||= kind == "fwd" ? t.msgs.at(-1) : answers(t);
  let b; try { b = await body(m); } catch (e) { return toast(e.message, { err: true }); }
  write({ ...answer(kind, b, plain(b)), atts: kind == "fwd" ? attRefs(b) : [] });
}

// ---- menus: a popup next to the pointer, or a sheet from the bottom on touch screens ----
export function menu(items, at) {
  items = items.filter(Boolean);
  const m = $("#menu"), sheet = isPhone() || (matchMedia("(pointer: coarse)").matches && narrowMQ.matches);
  m.innerHTML = items.map((x, i) => x.head ? `<div class="h">${esc(x.head)}</div>` : `<button role="menuitem${x.on != null ? "radio" : ""}" data-i="${i}"${x.on ? ' aria-checked="true"' : ""}>${esc(x.label)}</button>`).join("");
  m.className = sheet ? "sheet" : ""; m.hidden = false;
  cover(sheet);
  if (!sheet) place(m, at, { right: true });
  m.onclick = e => { const b = e.target.closest("[data-i]"); if (!b) return; const it = items[b.dataset.i]; closeMenus(); it.run(); };
  menu.back = document.activeElement;
  m.querySelector("button")?.focus({ preventScroll: true });
}
// The layer that catches a click outside a menu or dialog, and dims the page behind dialogs.
export function cover(dim) { $("#catch").hidden = false; $("#catch").className = dim ? "dim" : ""; }
// Puts a floating box under an element (above it when there's no room), or at a point { x, y }.
function place(el, at, { right = false } = {}) {
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(right ? r.right - w : r.left, innerWidth - w - 8)) + "px";
  el.style.top = (r.bottom + 4 + h < innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + "px";
}
export function closeMenus() {
  const was = ["#menu", "#palette", "#help", "#sigdlg", "#evdlg", "#card"].some(s => !$(s).hidden);
  for (const s of ["#menu", "#palette", "#help", "#sigdlg", "#evdlg", "#catch"]) $(s).hidden = true;
  closeCard();
  if (was && menu.back?.isConnected) menu.back.focus({ preventScroll: true });
  return was;
}
$("#catch").onclick = () => typing() || closeMenus(); // not an event you're typing: that stays, and so does the caret
$("#catch").onmousedown = e => { if (typing()) e.preventDefault(); };
$("#scrim").onclick = closeDrawer;
// ---- what you can do with conversations: one list for the menus, the command palette and the keys ----
// run(ids, at, say): the conversations to act on, where a menu or the time picker opens (none: the palette), and
// whether a toggle offers Undo (a swipe does: nothing else shows it happened).
const junk = () => f == path("\\Junk"), snoozed = () => f == path("\\Snoozed");
const ACTIONS = {
  star: { k: "s", label: ids => (ids.map(byId).every(t => t?.flagged) ? "Unstar" : "Star"), run: (ids, at, say) => toggle("star", ids, say), off: () => !starsOn() },
  read: { k: "u", label: ids => (ids.map(byId).some(t => t?.unread) ? "Mark as read" : "Mark as unread"), run: (ids, at, say) => toggle("seen", ids, say) },
  move: { k: "v", label: () => "Move to…", run: (ids, at) => moveTo(ids, at) },
  spam: { k: "!", label: () => (junk() ? "Not spam" : "Spam"), run: ids => act(ids, junk() ? "notspam" : "spam") },
  archive: { k: "e", label: () => "Archive", run: ids => act(ids, "archive"), off: () => inDrafts() || f == path("\\Archive") },
  snooze: { k: "b", label: () => (snoozed() ? "Unsnooze" : "Snooze…"), run: (ids, at) => snooze(ids[0], at) },
  trash: { k: "#", label: () => "Delete", run: ids => act(ids, "trash") },
};
// A menu or palette entry for one of them (false where it doesn't apply).
const entry = (name, ids, at) => { const x = ACTIONS[name]; return !x.off?.() && { label: x.label(ids), k: x.k, run: () => x.run(ids, at) }; };
const lastHere = t => t.msgs.filter(x => x.here).at(-1) || t.msgs.at(-1);
// Move to…: a menu next to `at`, or the palette when there's no place for one (keys, the palette itself).
function moveTo(ids, at) {
  const list = folders.filter(x => x.path != f && x.use != "\\Drafts").map(x => ({ label: fname(x.path), run: () => act(ids, "move", x.path) }));
  at ? menu([{ head: "Move to" }, ...list], at) : palette(list, "Move to");
}
// Right-click on a conversation (a long press on touch selects it instead).
function itemMenu(id, at) {
  const ids = checked.has(id) ? [...checked] : [id];
  if (!ids.some(byId)) return;
  const names = inDrafts() ? ["trash"] : ["star", "read", "move", "spam", "archive", ...(ids.length == 1 ? ["snooze"] : []), "trash"];
  menu([...names.map(n => entry(n, ids, at)), { label: checked.has(id) ? "Deselect" : "Select", run: () => toggleCheck(id) }], at);
}
function threadMenu(at) {
  const t = current(); if (!t) return;
  const ids = [t.id], ub = [...t.msgs].reverse().map(x => got[key(x)]).find(x => x?.unsubscribe);
  menu([
    isPhone() && toMany(t) && { label: "Reply all", run: () => reply("all") },
    isPhone() && { label: "Forward", run: () => reply("fwd") },
    isPhone() && entry("star", ids),
    { label: "Mark as unread", run: () => { act(ids, "unseen"); if (isPhone()) back(); } },
    entry("move", ids, at), entry("snooze", ids, at), entry("spam", ids), likeThis(t),
    hasCalendar && { label: "New event…", run: () => editEvent({ summary: t.subject }) },
    ub && { label: "Unsubscribe", run: () => unsubscribe(ub) },
    { label: "Show original", run: () => original(lastHere(t)) },
  ], at);
}
// What the list's menu and the palette both offer.
const general = at => [
  q && searchRule() && { label: "Rule for this search…", run: () => showRules(searchRule()) },
  { label: "Mark all as read", run: readAll },
  { label: "Refresh", run: refresh },
  { label: "Signature…", run: editSignature },
  { label: "Rules", run: () => showRules() },
  { label: notifyOn() ? "Turn off notifications" : "Turn on notifications", run: toggleNotify },
  { label: starsOn() ? "Turn off stars" : "Turn on stars", run: toggleStars },
  { label: keepOutOfSpam ? "Let mail go to Spam" : "Keep mail out of Spam", run: toggleSpam },
  !mouseMQ.matches && { label: "Swipe actions…", run: () => swipeMenu(at) },
  { label: "Keyboard shortcuts", k: "?", run: showHelp },
  !local && { label: "Devices and passkeys", run: openDevices },
  !local && { label: "Sign out", run: logout },
];
function listMenu(at) {
  menu(general(at).filter(x => x.run != showHelp || mouseMQ.matches), at); // shortcuts only where there's a keyboard
}
function selMenu(at) {
  const ids = [...checked];
  menu([...["star", "move", "spam", ...(ids.length == 1 ? ["snooze"] : [])].map(n => entry(n, ids, at)), { label: "Select all", run: () => { threads.forEach(t => checked.add(t.id)); render(); } }], at);
}

// ---- command palette (⌘K) and the list of shortcuts (?) ----
const KEYS = [["j / k", "Next / previous conversation"], ["n / p", "Next / previous message in the conversation"], ["o", "Open or fold the message"],
  ["e", "Archive"], ["# or ⌫", "Delete"], ["!", "Spam"], ["v", "Move to…"], ["s", "Star"], ["b", "Snooze"], ["u", "Read / unread"], ["x", "Select (shift-click selects a range)"],
  ["z", "Undo"], ["r / a / f", "Reply / reply all / forward"], ["c", "New message"], ["/", "Search"],
  ["g then i / s / d / a", "Go to Inbox / Sent / Drafts / Archive"], ["g then c", "Calendar: ← / → day, n / p month, t today, j / k events, c new, e edit"], ["⌘K", "Commands"], ["⌘↵", "Send"], ["⌘B / ⌘K", "Bold / link, while writing"], ["Esc", "Close"], ["?", "This list"]];
function showHelp() {
  closeMenus();
  $("#help").innerHTML = "<h2>Keyboard shortcuts</h2>" + KEYS.filter(([k]) => (k != "s" || starsOn()) && (k != "g then c" || hasCalendar)).map(([k, d]) => `<div><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join("");
  $("#help").hidden = false; cover(true);
}
const GO = { i: "\\Inbox", s: "\\Sent", d: "\\Drafts", a: "\\Archive" }; // g then a letter
function commands() {
  const t = current(), ids = targets();
  const replies = [["reply", "Reply", "r"], ...(t && toMany(t) ? [["all", "Reply all", "a"]] : []), ["fwd", "Forward", "f"]].map(([kind, label, k]) => ({ label, k, run: () => reply(kind) }));
  const go = use => Object.keys(GO).filter(c => GO[c] == use).map(c => "g " + c)[0];
  return [
    { label: "New message", k: "c", run: () => write() },
    ...(t ? replies : []),
    ...(ids.length ? ["archive", "trash", "star", "read", "spam", "move"].map(n => entry(n, ids)) : []),
    t && entry("snooze", [t.id]),
    ...folders.map(x => ({ label: `Go to ${fname(x.path)}`, k: go(x.use), run: () => pickFolder(x.path) })),
    hasCalendar && { label: "Go to Calendar", k: "g c", run: () => showCalendar() },
    hasCalendar && { label: "New event", k: spot == "calendar" && "c", run: () => editEvent() },
    { label: "Search", k: "/", run: openSearch },
    t && { label: "Show original", run: () => original(lastHere(t)) },
    t && likeThis(t),
    lastUndo && { label: "Undo", k: "z", run: undo },
    ...general(),
  ].filter(Boolean);
}
function palette(items = commands(), placeholder = "Type a command") {
  closeMenus();
  const p = $("#palette"), input = $("#pq"); let shown = [], at = 0;
  const draw = () => {
    const s = input.value.trim().toLowerCase();
    shown = s ? items.map(x => [fuzzy(x.label, s), x]).filter(([n]) => n >= 0).sort((a, b) => b[0] - a[0]).map(([, x]) => x) : items;
    at = Math.min(at, Math.max(0, shown.length - 1));
    $("#plist").innerHTML = shown.map((x, i) => `<button role="option" data-i="${i}" class="${i == at ? "on" : ""}"><span>${esc(x.label)}</span>${x.k && mouseMQ.matches ? `<kbd>${esc(x.k)}</kbd>` : ""}</button>`).join("") || '<p class="quiet" style="margin:12px">Nothing</p>';
    reveal($("#plist .on"), $("#plist"));
  };
  const run = i => { const x = shown[i]; if (!x) return; closeMenus(); x.run(); };
  input.value = ""; input.placeholder = placeholder;
  input.oninput = () => { at = 0; draw(); };
  input.onkeydown = e => {
    if (e.key == "ArrowDown" || e.key == "ArrowUp") { e.preventDefault(); at = cycle(at, e.key == "ArrowDown" ? 1 : -1, shown.length); draw(); }
    if (e.key == "Enter") { e.preventDefault(); run(at); }
  };
  $("#plist").onclick = e => { const b = e.target.closest("[data-i]"); if (b) run(Number(b.dataset.i)); };
  menu.back = document.activeElement;
  p.hidden = false; cover(true);
  draw(); input.focus();
}

// ---- search: always there on a wide screen; on narrower ones behind the magnifier, with Cancel ----
function openSearch() { if (spot) pickFolder(f); $(".listpane").classList.add("searching"); $("#q").focus(); $("#q").select(); }
function runSearch() { q = $("#q").value.trim(); want = 100; checked.clear(); $("#q").blur(); clear(); threads = []; ready = false; render(); load(); }
function cancelSearch() {
  $(".listpane").classList.remove("searching");
  const had = q; $("#q").value = ""; q = ""; $("#q").blur();
  if (had) { clear(); const c = store.get("threads:" + f); threads = c?.list || []; ready = !!c; render(); load(); }
}
$("#q").onkeydown = e => {
  if (e.key == "Enter") runSearch();
  if (e.key == "Escape") { e.stopPropagation(); cancelSearch(); }
};

// ---- signature, notifications, signing out ----
function editSignature() {
  closeMenus();
  const dlg = $("#sigdlg"), ta = dlg.querySelector("textarea");
  ta.value = signature(); dlg.hidden = false; cover(true); ta.focus();
}
// Stars are off unless you turn them on: no star buttons, menu entries, key or marks in the list.
const starsOn = () => !!store.get("stars");
function toggleStars() {
  const on = !starsOn(); store.set("stars", on); render();
  const t = current(); if (t) showThread(t);
  toast(on ? "Stars are on" : "Stars are off");
}
async function toggleSpam() { // for every device and account
  try { keepOutOfSpam = (await api("/api/spam", { keep: !keepOutOfSpam })).keep; } catch (e) { return toast(e.message, { err: true }); }
  toast(keepOutOfSpam ? "Mail that lands in Spam comes back to the Inbox" : "The spam filter decides again");
}
const notifyOn = () => !!store.get("notify") && "Notification" in window && Notification.permission == "granted";
async function toggleNotify() {
  if (!("Notification" in window)) {
    const ios = /iPhone|iPad/.test(navigator.userAgent) && !standalone;
    return toast(ios ? "On iPhone and iPad, add minimail to the Home Screen first, then turn notifications on there" : "This browser can't show notifications", { err: true, ms: 7000 });
  }
  if (notifyOn()) {
    store.set("notify", false); renderFolders();
    if (store.get("push")) { store.set("push", false); await pushOff().catch(() => {}); }
    return toast("Notifications off");
  }
  if ((await Notification.requestPermission()) != "granted") return toast("Notifications are blocked in the browser's settings", { err: true });
  let pushed = false;
  if (pushable()) try { await pushOn(); pushed = true; } catch (e) { console.warn("push:", e.message); }
  store.set("notify", true); store.set("push", pushed); renderFolders();
  toast(pushed ? "Notifications on, even with minimail closed" : "Notifications on, while minimail is open");
}
// data: which mail opening it shows ({ a, uid }, as from sw.js), or none for the Inbox.
async function notify(title, body, data = {}) {
  const opts = { body, data, icon: "/icon-192.png", badge: "/icon-192.png", tag: "minimail-new", renotify: true };
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  if (reg) return reg.showNotification(title, opts); // opened: sw.js
  const n = new Notification(title, opts);
  n.onclick = () => { n.close(); focus(); openNotice(data); };
}
// You're looking at the mailbox: the notifications it showed (sw.js, notify above) have done their job, so they go, as
// they would had you opened them. Not while signed out, and not while the page is only on screen behind another window.
async function seenNotices() {
  if (document.hidden || !document.hasFocus() || !$("#login").hidden) return;
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  for (const n of (await reg?.getNotifications?.().catch(() => [])) || []) n.close();
}
async function logout() {
  try {
    const r = await api("/api/logout", {});
    if (r.local) return toast("This server runs on your computer and needs no password");
    store.clear(); await kept.clear(); location.reload();
  } catch (e) { toast(e.message, { err: true }); }
}

// ---- rules: new mail in the Inbox goes where you say, as it lands (the server runs them: src/rules.ts) ----
// A rule is a search, as typed in the search field, and one thing to do with what it finds. Rules is a place below the
// folders, shown where the list is: a field for a new rule, then the rules, each opening in its row to what it can do.
// "Rule for mail like this…" (a conversation's menu) and "Rule for this search…" bring it with the field filled in.
let rules = null; // the open account's, once asked for
let opened = null, picking = null; // the rule open in its row (id); the rule choosing a folder to move to (its search)
const RULE = { archive: "Archive", move: "Move to…", read: "Mark as read", star: "Star", spam: "Spam", trash: "Delete" };
const ruleKind = r => r.act || (r.read ? "read" : "star");
const ruleSays = r => [r.act == "move" ? fname(r.to) + (folders.some(x => x.path == r.to) ? "" : " (there's no such folder)") : RULE[ruleKind(r)],
  r.act && r.act != "archive" && r.read && "read", r.act && r.star && "starred"].filter(Boolean).join(", ");
const ruleDid = r => ({ archive: "archived", trash: "deleted", spam: "marked as spam", move: `moved to ${fname(r.to)}`, read: "marked as read", star: "starred" }[ruleKind(r)]);
const ruleFor = text => rules?.find(x => x.q.toLowerCase() == text.toLowerCase());
const typed = () => $("#rq")?.value.trim() || "";
// Mail from whoever wrote last (not you).
function likeThis(t) {
  const m = t && answers(t), a = m && !m.mine && m.from?.address;
  return !!a && { label: "Rule for mail like this…", run: () => showRules(`from:${a}`) };
}
const searchRule = () => q.replace(/(^|\s)in:("[^"]*"|\S+)/gi, " ").replace(/\s+/g, " ").trim(); // a rule looks only at the Inbox
async function showRules(text = "") {
  goTo("rules"); opened = picking = null;
  $("#list").innerHTML = `<div class="rnew"><input id="rq" type="search" placeholder="New rule: mail like…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-label="New rule: the mail it finds"></div><div id="rdraft"></div><div id="rlist"></div>`;
  const input = $("#rq");
  input.value = text;
  input.oninput = () => { picking = null; clearTimeout(input.t); input.t = setTimeout(drawRules, 250); };
  input.onkeydown = e => { if (e.key == "Enter") input.blur(); if (e.key == "Escape") { e.stopPropagation(); input.value ? (input.value = "", drawRules()) : input.blur(); } };
  if (rules) drawRules();
  try { rules = (await api("/api/rules")).list; } catch (e) { if (!rules) return ($("#rlist").innerHTML = `<p class="quiet err">${esc(e.message)}</p>`); }
  if (spot != "rules") return;
  drawRules();
  if (!text && mouseMQ.matches) input.focus();
}
// What you're typing, with what a rule can do (an existing rule's choice marked), and the rules there are.
function drawRules() {
  if (spot != "rules" || !rules) return;
  const text = typed();
  $("#rdraft").innerHTML = text ? choices(text, ruleFor(text)) : "";
  $("#rlist").innerHTML = rules.map(r => `<div class="rule${r.id == opened ? " on" : ""}" data-r="${esc(r.id)}"><button class="rhead" aria-expanded="${r.id == opened}"><b>${esc(r.q)}</b><span>${esc(ruleSays(r))}</span></button>${r.id == opened ? choices(r.q, r) : ""}</div>`).join("")
    || (text ? "" : '<p class="quiet">A rule is a search, like <b>from:news@shop.com</b>, and what happens to the mail it finds: now in the Inbox, and from then on as it lands.</p>');
  for (const el of $$("#list .rn")) count(el.dataset.q).then(n => { if (el.isConnected && n != null) el.textContent = `${n || "None"} in the Inbox now`; });
}
function choices(text, r) {
  const now = r && ruleKind(r), own = folders.filter(x => !x.use);
  const ks = Object.keys(RULE).filter(k => (k != "star" || starsOn() || now == k) && (k != "move" || own.length || now == k));
  return `<div class="rn" data-q="${esc(text)}"></div><div class="rk">${ks.map(k => `<button data-k="${k}" aria-pressed="${now == k}">${k == "move" && now == k ? `Move to ${esc(fname(r.to))}` : RULE[k]}</button>`).join("")}${r ? "<button data-stop>Stop</button>" : ""}</div>`
    + (picking == text ? `<div class="rk"><span>to</span>${own.map(x => `<button data-to="${esc(x.path)}" aria-pressed="${r?.to == x.path}">${esc(fname(x.path))}</button>`).join("")}</div>` : "");
}
// How much mail in the Inbox a search finds now: asked once (until a rule moves some).
const counts = new Map();
function count(text) {
  const k = text.toLowerCase();
  if (!counts.has(k)) counts.set(k, api(`/api/rules/test?${q$({ q: text })}`).then(d => d.n, () => (counts.delete(k), null)));
  return counts.get(k);
}
function ruleClick(e) {
  const b = e.target.closest("button"); if (!b) return;
  const box = b.closest(".rule"), text = box ? rules.find(x => x.id == box.dataset.r)?.q : typed(), r = text && ruleFor(text);
  if (!text) return;
  if (b.matches(".rhead")) { opened = opened == r.id ? null : r.id; picking = null; return drawRules(); }
  if (b.matches("[data-stop]")) return stopRule(r);
  if (b.dataset.to) return saveRule(text, r, "move", b.dataset.to);
  if (b.dataset.k == "move") { picking = picking == text ? null : text; return drawRules(); }
  if (b.dataset.k) saveRule(text, r, b.dataset.k);
}
// Saved, and done to what's in the Inbox now; Undo puts that mail back and the rule as it was. Archive marks it read too:
// it's mail you chose not to see, so the Archive doesn't count it as new.
async function saveRule(text, prev, kind, to) {
  const rule = { id: prev?.id, q: text, ...(kind == "read" || kind == "star" ? { [kind]: true } : { act: kind, to, read: kind == "archive" }) };
  try {
    const d = await api("/api/rules", { rule, existing: true });
    rules = d.list; opened = d.rule.id; picking = null; counts.clear();
    if ($("#rq") && typed().toLowerCase() == text.toLowerCase()) $("#rq").value = "";
    drawRules();
    offerUndo(d.n ? `Rule saved · ${d.n == 1 ? "1 message" : `${d.n} messages`} ${ruleDid(d.rule)}` : "Rule saved", async () => {
      try {
        await putBack(d.undo || []);
        rules = (await (prev ? api("/api/rules", { rule: prev }) : api("/api/rules/remove", { id: d.rule.id }))).list;
        counts.clear(); drawRules();
        toast(prev ? "Rule is as it was" : "Rule undone");
      } catch (e) { toast(e.message, { err: true }); }
      sorted();
    });
    if (d.n) sorted();
  } catch (e) { toast(e.message, { err: true }); }
}
async function stopRule(r) {
  try {
    const d = await api("/api/rules/remove", { id: r.id });
    rules = d.list; opened = picking = null; drawRules();
    offerUndo("Rule stopped", async () => {
      try { rules = (await api("/api/rules", { rule: d.rule, at: d.at })).list; drawRules(); toast("Rule is back"); } catch (e) { toast(e.message, { err: true }); }
    });
  } catch (e) { toast(e.message, { err: true }); }
}
// The Inbox after a rule sorted it. The open conversation, if it went, goes as it would when archived: the next one
// opens (on a phone: back to the list).
async function sorted() {
  const i = threads.findIndex(t => t.id == sel);
  await load(); loadFolders().catch(() => {});
  if (!sel || byId(sel)) return;
  if (isPhone()) { sel = null; render(); return back(); }
  const n = threads[Math.min(i, threads.length - 1)];
  n ? open(n.id) : clear();
}

// ---- touch: swipe a conversation (each way does what you chose), hold it to select, pull the list to refresh ----
// What a swipe can do, and what each way does unless you choose otherwise ("left": the finger moves left).
const SWIPES = { archive: "Archive", trash: "Delete", read: "Read / unread", star: "Star", spam: "Spam", none: "Nothing" };
const swipes = () => ({ left: "archive", right: "read", ...store.get("swipe") });
// Here, in this folder: where there's no archiving (Archive, Drafts) archiving deletes; nothing is deleted for good
// by a swipe (in Trash); a draft can only be deleted.
function swipeAct(side) {
  let n = swipes()[side];
  if (n == "archive" && ACTIONS.archive.off()) n = "trash";
  if ((n == "trash" && f == path("\\Trash")) || (inDrafts() && n != "trash")) return null;
  return ACTIONS[n] && !ACTIONS[n].off?.() ? n : null;
}
function swipeMenu(at) {
  const now = swipes();
  menu(["left", "right"].flatMap(side => [{ head: `Swipe ${side}` }, ...Object.entries(SWIPES).filter(([n]) => n != "star" || starsOn())
    .map(([n, label]) => ({ label, on: now[side] == n, run: () => { store.set("swipe", { ...now, [side]: n }); toast(`Swipe ${side}: ${label}`); } }))]),
  at || $("[data-cmd=listmenu]"));
}
let swallowClick = false;
(() => {
  const list = $("#list"), ptr = $("#ptr");
  let sx = 0, sy = 0, mode = null, it = null, dx = 0, pull = 0, timer = 0, a = {}, held = false, scrolled = 0;
  const reset = (el, animate) => { const b = el?.querySelector(".ib"); if (!b) return; b.style.transition = animate ? "transform 180ms" : ""; b.style.transform = ""; el.classList.remove("armed"); setTimeout(() => el.querySelector(".swipe")?.remove(), animate ? 180 : 0); };
  const press = id => { clearTimeout(timer); mode = "press"; swallowClick = true; navigator.vibrate?.(10); toggleCheck(id); };
  // Holding a conversation still for half a second selects it; a touch that lands while the list is still moving
  // doesn't (the finger that stops a flick often rests there a while, and selected what was under it).
  const HOLD = 500;
  list.addEventListener("scroll", () => (scrolled = performance.now()), { passive: true });
  // The finger lifting goes to what it touched, even after that left the page, and then the list never hears it:
  // selecting redraws the list under the finger, and the next tap was taken for the end of the hold. So the end is
  // heard where the touch began.
  let ends = null;
  list.addEventListener("touchstart", e => {
    clearTimeout(timer); mode = null; dx = 0; pull = 0;
    ends?.abort(); ends = new AbortController();
    e.target.addEventListener("touchend", ev => { if (mode == "press") ev.preventDefault(); end(false); }, { signal: ends.signal, passive: false });
    e.target.addEventListener("touchcancel", () => end(true), { signal: ends.signal });
    if (e.touches.length != 1) return (mode = "none");
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    it = e.target.closest(".item");
    held = !!it && performance.now() - scrolled > 150;
    if (held) timer = setTimeout(() => mode || press(it.dataset.id), HOLD);
  }, { passive: true });
  list.addEventListener("touchmove", e => {
    if (mode == "none" || mode == "press" || mode == "scroll") return;
    const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode) {
      if (Math.hypot(x, y) < 8) return;
      clearTimeout(timer);
      a = { left: swipeAct("left"), right: swipeAct("right") };
      mode = it && !checked.size && sx > EDGE && Math.abs(x) > Math.abs(y) * 1.3 && (x < 0 ? a.left : a.right) ? "swipe"
        : y > 0 && list.scrollTop <= 0 ? "pull" : "scroll";
      if (mode == "swipe") {
        const label = n => n ? esc(ACTIONS[n].label([it.dataset.id])) : "";
        it.insertAdjacentHTML("afterbegin", `<div class="swipe"><span class="l">${label(a.right)}</span><span class="r">${label(a.left)}</span></div>`);
      }
    }
    if (mode == "swipe") {
      e.preventDefault();
      dx = x < 0 ? (a.left ? x : 0) : (a.right ? x : 0);
      it.querySelector(".ib").style.transform = `translateX(${dx}px)`;
      const sw = it.querySelector(".swipe"); sw.className = "swipe " + (dx < 0 ? "r" : "l");
      it.classList.toggle("armed", Math.abs(dx) > Math.min(120, it.offsetWidth * 0.3));
    } else if (mode == "pull") {
      if (list.scrollTop > 0) return;
      e.preventDefault();
      pull = Math.min(y * 0.5, 90); ptr.classList.remove("back"); ptr.style.height = pull + "px";
      ptr.textContent = pull > 56 ? "Release to refresh" : "Pull to refresh";
    }
  }, { passive: false });
  const end = cancelled => {
    clearTimeout(timer);
    if (mode == "swipe" && it) {
      const id = it.dataset.id, armed = it.classList.contains("armed") && !cancelled, el = it, n = dx < 0 ? a.left : a.right;
      if (armed && ["archive", "trash", "spam"].includes(n)) { // it leaves the list: it goes on out the way it was swiped
        const b = el.querySelector(".ib"); b.style.transition = "transform 180ms"; b.style.transform = `translateX(${dx < 0 ? -110 : 110}%)`;
        setTimeout(() => ACTIONS[n].run([id]), 170);
      } else {
        reset(el, true);
        if (armed) ACTIONS[n].run([id], null, true);
      }
    }
    if (mode == "pull") {
      ptr.classList.add("back");
      if (pull > 56 && !cancelled) { ptr.style.height = "40px"; ptr.textContent = "Refreshing…"; refresh().finally(() => (ptr.style.height = "0px")); }
      else ptr.style.height = "0px";
    }
    if (mode == "press") setTimeout(() => (swallowClick = false), 400);
    mode = null; ends?.abort(); ends = null;
  };
  list.addEventListener("contextmenu", e => {
    const el = e.target.closest(".item"); if (!el) return;
    e.preventDefault();
    if (mode == "press") return; // the long press already selected it
    if (e.pointerType == "touch" || mode !== null) return void (held && press(el.dataset.id)); // Android says a long press this way
    itemMenu(el.dataset.id, { x: e.clientX, y: e.clientY });
  });
})();

// ---- clicks ----
const CMD = {
  new: () => (spot == "calendar" ? editEvent() : write()), calendar: () => showCalendar(), eventedit: editOpen, eventdelete: el => deleteEvent(el), folders: openDrawer, search: openSearch, cancelsearch: cancelSearch,
  listmenu: el => listMenu(el), threadmenu: el => threadMenu(el), selmenu: el => selMenu(el), more: showMore, back,
  selclear: () => { checked.clear(); render(); }, signature: editSignature, rules: () => showRules(), notify: toggleNotify, logout,
  sigcancel: closeMenus, sigsave: () => { store.set("signature", $("#sigdlg textarea").value.replace(/\s+$/, "")); closeMenus(); toast("Signature saved"); },
  viewclose: closeViewer, devices: openDevices,
  searchall: () => { q = $("#q").value = `${q} in:all`.trim(); $(".listpane").classList.add("searching"); load(); },
};
document.addEventListener("click", e => { const b = e.target.closest("[data-cmd]"); if (b && CMD[b.dataset.cmd]) { e.preventDefault(); CMD[b.dataset.cmd](b, e); } });
$("#folders").onclick = e => { const b = e.target.closest("[data-f]"); if (b) pickFolder(b.dataset.f); };
$("#selbar").onclick = e => { const b = e.target.closest("[data-sel]"); if (!b) return; const ids = [...checked]; b.dataset.sel == "seen" ? toggle("seen", ids) : act(ids, b.dataset.sel); };
// The pointer resting on a conversation: fetch the rest of it, so it opens at once.
$("#list").addEventListener("pointerover", e => {
  const row = e.pointerType == "mouse" && e.target.closest(".item"); if (!row || row == warm.row) return;
  warm.row = row; clearTimeout(warm.t);
  warm.t = setTimeout(() => { const t = byId(row.dataset.id); if (t && warm.row == row) warm(t.msgs, { soon: true }); }, 60);
});
$("#list").onclick = e => {
  if (spot) return spot == "rules" ? ruleClick(e) : calendarClick(e);
  if (swallowClick) { swallowClick = false; return; }
  const it = e.target.closest(".item"), a = e.target.closest("[data-act]"); if (!it) return;
  const id = it.dataset.id;
  if (a) { const ids = checked.has(id) ? [...checked] : [id]; return a.dataset.act == "seen" || a.dataset.act == "unseen" ? toggle("seen", ids) : a.dataset.act.includes("star") ? toggle("star", ids) : act(ids, a.dataset.act); }
  if (e.shiftKey) return selectRange(id);
  if (e.metaKey || e.ctrlKey || (checked.size && !mouseMQ.matches)) return toggleCheck(id);
  open(id);
};
$("#reader").onclick = e => {
  const t = current(); if (!t) return;
  const sec = e.target.closest(".m"), m = sec && t.msgs.find(x => key(x) == sec.dataset.k), b = m && got[key(m)];
  const img = e.target.closest("[data-image]"); if (img) { e.preventDefault(); return viewImage(img.getAttribute("href")); }
  const w = e.target.closest("[data-who]"); if (w) return openCard(w, m);
  const det = e.target.closest("[data-det]");
  if (det) { const k = key(m), on = !details.has(k); on ? details.add(k) : details.delete(k); det.setAttribute("aria-expanded", on); const d = sec.querySelector(".mto"); if (d) d.hidden = !on; return; }
  const dr = e.target.closest("[data-draft]"), d = dr && t.drafts?.find(x => key(x) == dr.dataset.draft); if (d) return editDraft(d, d.scheduled);
  if (e.target.closest("[data-unfold]")) { unfolded.add(key(m)); return paint(t, m); }
  if (e.target.closest("[data-fold]") && t.msgs.length > 1) { unfolded.delete(key(m)); return paint(t, m); }
  if (e.target.closest("[data-q]")) {
    quotes.has(key(m)) ? quotes.delete(key(m)) : quotes.add(key(m));
    const qt = sec.querySelector(".text.qt"); if (qt) return void (qt.hidden = !quotes.has(key(m))); // plain text: just show it (it fades in)
    return paint(t, m);
  }
  if (e.target.closest("[data-unsub]") && b) return unsubscribe(b);
  if (e.target.closest("[data-paper]") && b) return swapPaper(t, b);
  const rs = e.target.closest("[data-rsvp]"); if (rs && b) return rsvp(b, rs.dataset.rsvp == "accept");
  const on = e.target.closest("[data-day]"); if (on) return showCalendar(on.dataset.day);
  const mr = e.target.closest("[data-mr]"); if (mr) return reply(mr.dataset.mr, m);
  const r = e.target.closest("[data-r]"), a = e.target.closest("[data-act]");
  if (r) reply(r.dataset.r);
  if (a) a.dataset.act.includes("star") ? toggle("star", [t.id]) : act([t.id], a.dataset.act);
};
$("#viewer").onclick = e => { if (e.target.closest(".vimg")) closeViewer(); };

// ---- keys ----
let gWait = false;
function step(d) { // n / p: the next or previous message in the open conversation
  const t = current(); if (!t) return;
  const secs = $$(".conv .m[data-k]"); if (!secs.length) return;
  let i = secs.findIndex(s => s.dataset.k == curKey);
  if (i < 0) i = secs.findLastIndex(s => !s.classList.contains("folded")); // start from the newest open message
  i = Math.max(0, Math.min(secs.length - 1, i + d));
  for (const s of secs) s.classList.toggle("cur", s === secs[i]);
  curKey = secs[i].dataset.k; reveal(secs[i], $("#reader"), 56);
}
function fold() { // o: open or fold the current message
  const t = current(); if (!t) return;
  const k = curKey || key(t.msgs.at(-1)), m = t.msgs.find(x => key(x) == k); if (!m) return;
  unfolded.has(k) && t.msgs.length > 1 ? unfolded.delete(k) : unfolded.add(k); curKey = k; paint(t, m);
}
document.onkeydown = e => {
  const cmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() == "k";
  if (!form.hidden) {
    if (e.key == "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() == "b" && e.target == form.text) { e.preventDefault(); format("bold"); }
    else if (cmdK && e.target == form.text) { e.preventDefault(); format("link"); }
    else if (e.key == "Escape") { if (!closeMenus()) closeCompose(); }
    return;
  }
  if (!$("#viewer").hidden && e.key == "Escape") return closeViewer();
  if (!$("#settings").hidden && e.key == "Escape") return ($("#settings").hidden = true);
  if (!$("#card").hidden && e.key == "Escape") return closeMenus();
  if (!$("#menu").hidden) {
    const items = $$("#menu button"), i = items.indexOf(document.activeElement);
    if (e.key == "ArrowDown" || e.key == "ArrowUp") { e.preventDefault(); items[cycle(i, e.key == "ArrowDown" ? 1 : -1, items.length)]?.focus(); }
    if (e.key == "Escape") closeMenus();
    return;
  }
  if (!$("#palette").hidden || !$("#help").hidden || !$("#sigdlg").hidden || !$("#evdlg").hidden) { if (e.key == "Escape") closeMenus(); return; }
  if (cmdK) { e.preventDefault(); return palette(); }
  if (e.target.matches("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (gWait) {
    gWait = false;
    if (e.key == "c" && hasCalendar) { e.preventDefault(); return showCalendar(); }
    const use = GO[e.key];
    if (use && path(use)) { e.preventDefault(); pickFolder(path(use)); }
    return;
  }
  if (spot == "calendar" && calendarKey(e.key)) return e.preventDefault();
  if (spot && !["c", "z", "/", "?", "g", "Escape"].includes(e.key)) return;
  if (e.key == "Enter" && e.target.closest?.(".item")) { e.preventDefault(); return open(e.target.closest(".item").dataset.id); }
  const i = threads.findIndex(t => t.id == sel), move = d => { const t = threads[i < 0 ? 0 : Math.max(0, Math.min(threads.length - 1, i + d))]; if (t) open(t.id); };
  const ids = targets(), on = name => () => ids.length && ACTIONS[name].run(ids);
  const keys = {
    j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
    n: () => step(1), p: () => step(-1), o: fold,
    e: on("archive"), "#": on("trash"), Backspace: on("trash"), Delete: on("trash"), "!": on("spam"), v: on("move"), s: () => starsOn() && on("star")(), u: on("read"),
    b: () => sel && snooze(sel), x: () => sel && toggleCheck(sel), z: undo,
    r: () => reply("reply"), a: () => reply("all"), f: () => reply("fwd"), c: () => write(),
    "/": openSearch, "?": showHelp, g: () => { gWait = true; setTimeout(() => (gWait = false), 1500); },
    Escape: () => drawn() ? closeDrawer() : spot ? pickFolder(f) : checked.size ? (checked.clear(), render()) : $(".listpane").classList.contains("searching") || q ? cancelSearch() : isPhone() && view == "thread" ? back() : clear(),
  };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
};

// ---- picking a time (snooze, send later) ----
// A small menu of times next to a button (or a point): resolves to a timestamp, or null if closed.
export function pickTime(at, title) {
  closeMenus();
  return new Promise(done => {
    const el = $("#when");
    el.innerHTML = `<div class="wt">${esc(title)}</div>${quickTimes().map(([l, t]) => `<button type="button" data-t="${t}"><span>${l}</span><span class="date">${when(t)}</span></button>`).join("")}
      <label><input type="datetime-local" id="wdt" value="${localInput(morning(1))}" aria-label="Date and time"><button type="button" data-pick>Set</button></label>`;
    el.hidden = false;
    place(el, at instanceof Element || (at && "x" in at) ? at : { x: innerWidth - 300, y: 60 });
    const finish = v => { el.hidden = true; document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key, true); done(v); };
    const out = e => { if (!el.contains(e.target)) finish(null); };
    const key = e => { if (e.key == "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); } };
    el.onclick = e => {
      const b = e.target.closest("[data-t]");
      if (b) return finish(Number(b.dataset.t));
      if (e.target.closest("[data-pick]") && $("#wdt").value) finish(+new Date($("#wdt").value));
    };
    setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key, true); });
    el.querySelector("button")?.focus();
  });
}

// ---- snooze: the conversation leaves the list and comes back to the Inbox, unread, at the chosen time ----
async function snooze(id, at) {
  const t = byId(id); if (!t) return;
  if (f == path("\\Snoozed")) return unsnooze(id);
  const until = await pickTime(at || $("#reader [data-cmd=threadmenu]"), "Snooze until");
  if (!until) return;
  const here = t.msgs.filter(m => m.here), items = here.map(({ f, uid }) => ({ f, uid }));
  const counts = shift(unreadChange(here, "move", path("\\Snoozed")));
  remove([t]); render();
  try { await api("/api/snooze", { items, until }); shifted(counts, true); toast(`Snoozed until ${when(until)}`); loadFolders().catch(() => {}); }
  catch (e) { shifted(counts, false); toast(e.message, { err: true }); load(); }
}
// Back in the Inbox, every message unread.
async function unsnooze(id) {
  const t = byId(id); if (!t) return;
  const here = t.msgs.filter(m => m.here), items = here.map(({ f, uid }) => ({ f, uid }));
  const counts = shift({ ...unreadChange(here, "move", "INBOX"), INBOX: here.length });
  remove([t]); render();
  try { await api("/api/unsnooze", { items }); shifted(counts, true); toast("Back in Inbox"); loadFolders().catch(() => {}); }
  catch (e) { shifted(counts, false); toast(e.message, { err: true }); load(); }
}

// ---- accounts: shown above the folders when there's more than one ----
async function loadAccounts() {
  try { const r = await api("/api/accounts"); accounts = r.list; keepOutOfSpam = !!r.keepOutOfSpam; } catch { return; }
  const el = $("#accounts");
  el.hidden = accounts.length < 2;
  el.innerHTML = accounts.length < 2 ? "" : accounts.map(x => `<button class="folder ${x.a == acct ? "on" : ""} ${x.unseen && x.a != acct ? "new" : ""}" data-acct="${x.a}" title="${esc(x.email)}">${I.at}<span>${esc(x.name)}${x.unseen && x.a != acct ? `<span class="n">${x.unseen}</span>` : ""}</span></button>`).join("");
}
$("#accounts").onclick = e => {
  const b = e.target.closest("[data-acct]"); if (!b || Number(b.dataset.acct) == acct) return;
  switchAcct(Number(b.dataset.acct));
};
function switchAcct(a) {
  setAcct(a); rules = null; forgetCalendar();
  for (const k in bodies) delete bodies[k];
  for (const k in got) delete got[k];
  unfolded.clear(); shifts.clear(); keptFolders();
  loadAccounts();
  const list = pickFolder("INBOX"); list.then(loadFolders).catch(() => {});
  return list;
}

// ---- opening a notification: the conversation it's about, open ----
// Which mail (sw.js, notify): its account and its uid in the Inbox. Kept until the Inbox here shows it (showList), and
// given up on once a fresh Inbox doesn't (archived or deleted meanwhile): then the Inbox is what you see.
let notice = null;
function toNotice() {
  if (!notice || notice.a != acct || f != "INBOX" || q) return false;
  const { uid } = notice, t = threads.find(t => t.msgs.some(m => m.f == "INBOX" && m.uid == uid));
  if (!t) return false;
  notice = null;
  if (sel != t.id || view != "thread") open(t.id);
  return true;
}
async function openNotice({ a = acct, uid } = {}) {
  if (!started) return;
  closeMenus();
  if (!$("#viewer").hidden) closeViewer();
  notice = uid ? { a, uid } : null;
  const loading = a != acct ? switchAcct(a) : f != "INBOX" || q || spot ? pickFolder("INBOX") : null;
  if (toNotice()) return;
  if (!notice && isPhone() && view == "thread") back(); // a notification about several: the Inbox
  if (!loading) sooner(); // it came with the notification
  await (loading || load());
  notice = null;
}
// From the service worker: a notification was opened, one brought a newer Inbox, or a new version of minimail is here.
navigator.serviceWorker?.addEventListener?.("message", e => {
  const type = e.data?.type;
  if (type == "open") openNotice(e.data);
  if (type == "inbox" && started && !document.hidden) early(pushed());
  if (type == "version") toast("New version", { action: { label: "Reload", run: () => location.reload() }, ms: 10_000 });
});
navigator.serviceWorker?.startMessages?.();

// ---- live: the server watches the Inbox (IMAP IDLE) and tells this page when something changes ----
let sock = null, sockTries = 0;
let started = false; // the start (at the end of this file) found you signed in; until then nothing asks the server
function live() {
  if (sock || !started || document.hidden || !$("#login").hidden || !window.WebSocket) return;
  const ws = sock = new WebSocket(`${location.protocol == "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  ws.onopen = () => { if (sockTries) poll(); sockTries = 0; }; // back after losing it: what changed meanwhile came to no one
  ws.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type != "changed") return;
    if (m.a == acct) poll();
    if (accounts.length > 1) loadAccounts();
  };
  ws.onclose = () => {
    if (sock !== ws) return; // closed here on purpose
    sock = null;
    if (!document.hidden && $("#login").hidden) setTimeout(live, Math.min(60_000, 1000 * 2 ** sockTries++));
  };
}
// Away: let the server rest (a phone stops the page anyway, and the connection can die without it knowing). Back: what
// changed meanwhile came to no one, so look again at once, first at what a notification brought.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { sock?.close(); sock = null; }
  else if (started && $("#login").hidden) { sooner(); live(); poll(); seenNotices(); lookForVersion(); }
});
addEventListener("focus", () => seenNotices());

// ---- devices and passkeys ----
function openDevices() {
  closeMenus();
  const el = $("#settings");
  if (!el.hidden) return (el.hidden = true);
  el.hidden = false;
  el.innerHTML = `<header>Devices and passkeys${ib("x", "Close", 'data-sclose type="button"')}</header><p class="note">Loading…</p>`;
  renderDevices().catch(e => toast(e.message, { err: true }));
}
async function renderDevices() {
  const [keys, devs] = await Promise.all([api("/api/passkeys").catch(() => null), api("/api/sessions").catch(() => null)]);
  const row = (name, date, btn = "") => `<div class="row"><span>${name}</span><span class="date">${date}</span>${btn}</div>`;
  let h = `<header>Devices and passkeys${ib("x", "Close", 'data-sclose type="button"')}</header>`;
  if (local) h += `<p class="note">This server only listens on this computer, so it needs no password.</p>`;
  else {
    h += `<h2>Passkeys</h2>` + (keys?.list.length ? keys.list.map(k => row(esc(k.name), `added ${day(k.created)}`, `<button type="button" data-pk-rm="${esc(k.id)}">Remove</button>`)).join("")
      : `<p class="note">Sign in with Face ID, Touch ID or your phone instead of the password.</p>`);
    if (window.PublicKeyCredential) h += `<div class="acts2"><button type="button" data-pk="add">Add a passkey</button></div>`;
    h += `<h2>Signed in</h2>` + (devs?.list || []).map(s => row(esc(s.agent) + (s.current ? " · this device" : ""), day(s.seen),
      s.current ? "" : `<button type="button" data-end="${esc(s.id)}">Sign out</button>`)).join("");
    if ((devs?.list.length || 0) > 1) h += `<div class="acts2"><button type="button" data-end="others">Sign out other devices</button></div>`;
  }
  $("#settings").innerHTML = h;
}
$("#settings").onclick = async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.matches("[data-sclose]")) return ($("#settings").hidden = true);
  try {
    if (b.dataset.pk == "add") { await addPasskey(); toast("Passkey added"); }
    if (b.dataset.pkRm) await api("/api/passkey/remove", { id: b.dataset.pkRm });
    if (b.dataset.end) await api("/api/sessions/end", b.dataset.end == "others" ? { others: true } : { id: b.dataset.end });
    await renderDevices();
  } catch (err) { if (err.name != "NotAllowedError" && err.name != "AbortError") toast(err.message, { err: true }); }
};
$("#pk").onclick = async () => {
  try { await passkeyLogin(); location.reload(); }
  catch (err) { if (err.name != "NotAllowedError" && err.name != "AbortError") $("#lerr").textContent = err.message; }
};

// ---- sign in ----
// auth: what /api/auth said, if it was just asked.
function showLogin(auth) {
  store.clear("threads:"); store.del("folders"); store.del("calendar"); kept.clear(); $("#app").hidden = true; form.hidden = true; $("#settings").hidden = true; $("#login").hidden = false; $("#pw").focus();
  sock?.close();
  (auth ? Promise.resolve(auth) : signedIn()).then(a => { $("#pk").hidden = !(a.passkeys && window.PublicKeyCredential); }).catch(() => {});
}
const signedIn = () => fetch("/api/auth").then(r => r.json());
$("#login form").onsubmit = async e => {
  e.preventDefault(); $("#lerr").textContent = "";
  try { await api("/api/login", { password: $("#pw").value }); location.reload(); }
  catch (err) {
    $("#lerr").textContent = err.message; $("#pw").select();
    const fm = e.target; fm.classList.remove("shake"); void fm.offsetWidth; fm.classList.add("shake"); // again on every wrong try
  }
};

// ---- start: icons and labels, the last list from this browser at once, then fresh data ----
for (const el of $$("[data-icon]")) {
  el.innerHTML = I[el.dataset.icon];
  if (el.dataset.label) { el.setAttribute("aria-label", el.dataset.label); el.title = tip(el.dataset.label, el.dataset.key); }
}
// Opened from a notification with no mailbox open (sw.js): /app?a=…&uid=… names the mail to show.
const asked = new URLSearchParams(location.search);
if (asked.has("uid")) {
  notice = { a: Number(asked.get("a")) || 0, uid: Number(asked.get("uid")) };
  if (notice.a != acct) setAcct(notice.a);
  history.replaceState(null, "", location.pathname);
}
history.replaceState({ v: "list" }, "");
setView("list");
const cachedF = keptFolders(), cachedT = store.get("threads:" + f);
if (cachedF) renderFolders();
clear();
if (cachedT) { threads = cachedT.list; more = cachedT.more; ready = true; render(); warmList(); toNotice(); }
early(pushed());
// Nothing kept from last time (signing out clears it): ask first, so a signed-out start shows the sign-in screen
// without requests that fail. Signed in, the cached folders are there and nothing waits for this.
(cachedF ? Promise.resolve({}) : signedIn().catch(() => ({}))).then(auth => {
  if (auth.signedIn === false) return showLogin(auth);
  started = true;
  loadAccounts().then(() => { if (acct >= Math.max(1, accounts.length)) setAcct(0); });
  seenNotices();
  early(lastRead());
  load().then(sent => { if (sent) { notice = null; live(); } return loadFolders(); }).then(() => { live(); offerBackups(); renewPush(); }).catch(e => {
    if (e.message == "Sign in") return;
    if (!threads.length && !spot) $("#list").innerHTML = `<p class="quiet err">${e.offline ? "No connection" : `Can't reach the mailbox<br>${esc(e.message)}`}</p>`;
    if (e.offline) lookAgain();
    offerBackups();
  });
});
// A fresh look at folders and the list: when the server says something changed (live), and every minute without it
// (also in the background when notifications are on and this browser has no Web Push).
const pageNotify = () => notifyOn() && !store.get("push");
// The push address a browser gives can change; told it at each start, the server keeps only this device's current one.
const renewPush = () => { if (notifyOn() && store.get("push") && pushable()) pushOn().catch(e => console.warn("push:", e.message)); };
// A look that found no connection looks again soon, while the page shows: a phone's first requests after it wakes the
// app can fail, and nothing else would ask before the next minute, so the list stayed as it was until you pulled it.
let again = 0, againT = 0;
function lookAgain() { clearTimeout(againT); if (!document.hidden) againT = setTimeout(poll, Math.min(30_000, 1000 * 2 ** again++)); }
async function poll() {
  if (!started || (document.hidden && !pageNotify()) || q || !$("#login").hidden) return;
  const before = folders.find(x => x.path == "INBOX")?.unseen ?? 0;
  if (spot == "calendar") loadCalendar({ quiet: true });
  await load({ quiet: true });
  try { await loadFolders(); } catch (e) { if (e.offline) lookAgain(); return; }
  again = 0; clearTimeout(againT); live(); // connected again: live updates too, if they aren't on (a start that found no connection)
  seenNotices();
  const after = folders.find(x => x.path == "INBOX")?.unseen ?? 0;
  if (pageNotify() && after > before && (document.hidden || !document.hasFocus())) {
    const t = f == "INBOX" && !q && threads.find(x => x.unread), m = t && t.msgs.findLast(m => !m.seen && m.f == "INBOX");
    after - before == 1 && t ? notify(t.people[0] || "New message", t.subject || "", m ? { a: acct, uid: m.uid } : {})
      : notify(`${after - before} new messages`, "minimail");
  }
}
let ticks = 0;
setInterval(() => { if (sock?.readyState == 1 && ++ticks % 5) return; poll(); }, 60_000); // live updates cover the Inbox; look around every 5 minutes anyway
addEventListener("online", refresh);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
// This page came from the copy kept in this browser (sw.js). Now that all of it has loaded, and when you come back to it
// later, the service worker looks whether there's a newer one, and says so ("version", above).
let lookedAt = 0;
function lookForVersion() {
  if (Date.now() - lookedAt < 10 * 60_000) return;
  lookedAt = Date.now(); navigator.serviceWorker?.controller?.postMessage({ type: "loaded" });
}
lookForVersion();
// A Home Screen app on iPhone or iPad (navigator.standalone is Apple's): its launches at / come straight here (sw.js).
if (navigator.standalone && location.pathname == "/app") caches.open("minimail-page").then(c => c.put("/home-screen", new Response(""))).catch(() => {});
