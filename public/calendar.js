// The calendar: a place below the folders, shown where the list is (as the rules are). A month with a mark under each
// day that has something on it, then what's on, from the day you picked. An event opens in the reader. The events are
// the ones your phone has: the server reads and writes them where they are (src/calendar.ts).
import { clear, closeMenus, cover, ghosts, go, goTo, ib, isPhone, lb, menu, offerUndo, reveal, spot, tip, toast } from "./app.js";
import { $, $$, addDays, addMonths, dayAt, dayKey, dayName, esc, eventDays, eventHours, eventWhen, linkify, LOCALE, localInput, monthDays, onDay, q$ } from "./lib.js";
import { acct, api, store } from "./net.js";

const AHEAD = 28; // days listed below the month
let day = "", data = null, failed = ""; // the day picked, what's in its month ({ calendars, list, at }), why that couldn't be read
let on = null; // the event in the reader
const months = new Map(); // month → what was in it when last read
const key = e => `${e.id}|${e.rid}`;
const today = () => dayKey(new Date());
const month = () => day.slice(0, 7);
const find = k => data?.list.find(e => key(e) == k);

export function showCalendar(k = today()) {
  goTo("calendar"); on = null; day = "";
  pick(k);
}
// Another account, or something changed: what was read before is no good now.
export function forgetCalendar() { months.clear(); data = null; }
function pick(k) {
  const other = month() != k.slice(0, 7);
  day = k;
  if (other) {
    if (on) { on = null; clear(); }
    const kept = store.get("calendar"); // the month last looked at, as it was: there at once next time, without a connection too
    data = months.get(month()) || (kept?.month == month() ? kept : null); failed = "";
    loadCalendar();
  }
  draw();
}
// quiet: a look of its own accord, which doesn't say so when it fails, nor ask again for what was just read.
export async function loadCalendar({ quiet = false } = {}) {
  if (quiet && Date.now() - (months.get(month())?.at || 0) < 60_000) return;
  day ||= today();
  const m = month(), a = acct, days = monthDays(day);
  try {
    // A day more at each end: a day's own midnight isn't the same everywhere.
    const d = await api(`/api/calendar?${q$({ from: dayAt(addDays(days[0], -1)).toISOString(), to: dayAt(addDays(days.at(-1), AHEAD + 1)).toISOString() })}`);
    if (a != acct) return;
    const got = { month: m, at: Date.now(), ...d };
    months.set(m, got); store.set("calendar", got);
    if (m != month()) return;
    data = got; failed = "";
  } catch (e) {
    if (a != acct || m != month() || e.message == "Sign in") return;
    if (!data) failed = e.message; else if (!quiet && !e.offline && spot == "calendar") toast(e.message, { err: true });
  }
  draw();
  if (!on || spot != "calendar") return;
  const e = find(on); e ? paint(e) : shut(); // changed or deleted elsewhere meanwhile
}

function draw() {
  if (spot != "calendar") return;
  const list = data?.list || [], several = data?.calendars.length > 1, now = today(), days = monthDays(day), busy = new Set();
  for (const e of list) { const [a, b] = eventDays(e); for (let k = a > days[0] ? a : days[0]; k <= b && k <= days.at(-1); k = addDays(k, 1)) busy.add(k); }
  const row = e => {
    const k = key(e), sub = [e.location.split("\n")[0], several && data.calendars.find(c => c.id == e.cal)?.name].filter(Boolean).join(" · ");
    return `<button class="ev${k == on ? " on" : ""}" data-ev="${esc(k)}"><span class="top"><b>${esc(e.summary || "(no title)")}</b><span class="date">${eventHours(e)}</span></span>${sub ? `<span class="subj">${esc(sub)}</span>` : ""}</button>`;
  };
  // Something that lasts days is listed once: on the day it starts, or on the one picked.
  let agenda = "";
  for (let i = 0, k = day; i < AHEAD; i++, k = addDays(k, 1)) {
    const evs = onDay(list, k).filter(e => !i || eventDays(e)[0] == k);
    if (evs.length || !i) agenda += `<h2${k == now ? ' class="now"' : ""}>${esc(dayName(k))}</h2>${evs.map(row).join("") || '<p class="none">Nothing</p>'}`;
  }
  const has = document.activeElement?.closest?.("#list") && Object.entries(document.activeElement.dataset)[0]; // where the keyboard is
  $("#list").innerHTML = `<div class="cbar"><b>${esc(dayAt(day).toLocaleDateString(LOCALE, { month: "long", year: "numeric" }))}</b><span class="grow"></span>
    ${day == now ? "" : `<button data-day="${now}" title="${esc(tip("Today", "t"))}">Today</button>`}${ib("back", "Previous month", 'data-turn="-1"', "p")}${ib("next", "Next month", 'data-turn="1"', "n")}</div>
    <div class="month">${days.slice(0, 7).map(k => `<span>${esc(dayAt(k).toLocaleDateString(LOCALE, { weekday: "narrow" }))}</span>`).join("")}
    ${days.map(k => `<button data-day="${k}" class="${[k.slice(0, 7) != month() && "out-of", k == now && "now", k == day && "on", busy.has(k) && "busy"].filter(Boolean).join(" ")}"
      aria-label="${esc(dayName(k))}${busy.has(k) ? ", something on" : ""}"${k == day ? ' aria-current="date"' : ""}><i>${Number(k.slice(8))}</i></button>`).join("")}</div>
    ${data ? agenda : failed ? `<p class="quiet err">${esc(failed)}</p>` : ghosts}`;
  if (has) $(`#list [data-${has[0]}="${CSS.escape(has[1])}"]`)?.focus({ preventScroll: true });
}
const turn = n => { const k = addMonths(day, n); pick(k.slice(0, 7) == today().slice(0, 7) ? today() : k); };
export function calendarClick(e) {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.day) pick(b.dataset.day);
  if (b.dataset.turn) turn(Number(b.dataset.turn));
  if (b.dataset.ev) openEvent(b.dataset.ev);
}
// A finger across the month turns it.
let from = null;
$("#list").addEventListener("touchstart", e => { const t = e.touches[0]; from = e.touches.length == 1 && t.clientX > 32 && e.target.closest(".month") ? t : null; }, { passive: true });
$("#list").addEventListener("touchend", e => {
  if (!from) return;
  const dx = e.changedTouches[0].clientX - from.clientX, dy = e.changedTouches[0].clientY - from.clientY; from = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
}, { passive: true });

// ---- one event, in the reader ----
export const showsEvent = k => spot == "calendar" && !!k && k == on; // app.js: whether the browser's Forward can go back to it
function openEvent(k) {
  const e = find(k); if (!e) return;
  on = k; draw(); reveal($("#list .ev.on"), $("#list"));
  if (isPhone()) go("thread", { ev: k });
  paint(e); $("#reader").scrollTop = 0;
}
function shut() { on = null; clear(); draw(); }
// Notes from other calendars can come as HTML; here they're text.
const words = s => (/<(br|p|a|b|div|span|ul|li)\b/i.test(s) ? new DOMParser().parseFromString(s.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n"), "text/html").body.textContent : s).trim();
const SAID = { declined: "declined", tentative: "maybe" };
function paint(e) {
  const cal = data.calendars.find(c => c.id == e.cal);
  const acts = [e.edit && ["eventedit", "pen", "Edit", "e"], cal?.write && ["eventdelete", "trash", "Delete", "#"]].filter(Boolean)
    .map(([cmd, icon, label, k]) => `<button data-cmd="${cmd}" title="${esc(tip(label, k))}">${lb(icon, label)}</button>`).join("");
  const facts = [["Where", linkify(e.location)], ["Link", linkify(e.link)], ["From", esc(e.organizer)],
    ["With", esc(e.people.map(p => p.name + (SAID[p.status] ? ` (${SAID[p.status]})` : "")).join(", "))], ["Calendar", data.calendars.length > 1 && esc(cal?.name)]].filter(x => x[1]);
  $("#reader").innerHTML = `<article class="conv event"><div class="bar"><button class="back" data-cmd="back">${lb("back", "Calendar")}</button>${acts}</div>
    <h1>${esc(e.summary || "(no title)")}</h1><p class="ewhen">${esc(eventWhen(e))}${e.repeats ? "<span>Repeats</span>" : ""}</p>
    ${facts.length ? `<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}${e.notes ? `<div class="text">${linkify(words(e.notes))}</div>` : ""}</article>
    ${acts ? `<nav class="tbar" aria-label="Actions">${acts}</nav>` : ""}`;
}

// ---- changes: each one can be undone, as everything here can ----
const undoing = was => async () => {
  try { await api("/api/calendar/restore", await was); toast("As it was"); } catch (e) { toast(e.message, { err: true }); }
  changed();
};
function changed() { months.clear(); return loadCalendar(); }
export function deleteEvent(at) {
  const e = on && find(on); if (!e || !data.calendars.find(c => c.id == e.cal)?.write) return;
  if (!e.repeats) return drop(e);
  menu([{ head: "It repeats" }, { label: "Delete only this one", run: () => drop(e, e.rid) }, { label: "Delete all of them", run: () => drop(e) }], at || $("#reader [data-cmd=eventdelete]"));
}
async function drop(e, rid = "") {
  if (e.mine && e.people.length && !confirm("Everyone invited may be told it's cancelled. Delete it?")) return;
  data.list = data.list.filter(x => (rid ? key(x) != key(e) : x.id != e.id));
  shut();
  const done = api("/api/calendar/remove", { id: e.id, rid });
  offerUndo("Deleted", undoing(done));
  try { await done; } catch (err) { toast(err.message, { err: true }); }
  changed();
}

// The form for a new event, or an open one. It keeps the length as you move the start.
const dlg = $("#evdlg"), el = dlg.elements;
let editing = null, long = 0;
const allDay = () => el.start.type == "date";
const read = x => +(allDay() ? dayAt(x.value) : new Date(x.value));
const status = (t, err) => { const s = dlg.querySelector("[role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
function fill(x, t) { x.value = allDay() ? dayKey(new Date(t)) : localInput(t); }
function asDays(days) {
  for (const x of [el.start, el.end]) x.type = days ? "date" : "datetime-local"; // and their values are gone
  el.allday.setAttribute("aria-pressed", days);
}
export function editEvent(e = {}) {
  closeMenus();
  editing = e;
  const now = new Date(), k = spot == "calendar" && day ? day : today(), next = new Date(now); next.setHours(now.getHours() + 1, 0, 0, 0);
  const start = e.start ? +(e.start.allDay ? dayAt(e.start.at) : new Date(e.start.at)) : k == today() ? +next : +dayAt(k) + 9 * 36e5;
  const end = e.end ? +(e.end.allDay ? dayAt(addDays(e.end.at, -1)) : new Date(e.end.at)) : start + 36e5;
  asDays(!!e.start?.allDay); fill(el.start, start); fill(el.end, end);
  for (const x of [el.start, el.end]) x.was = x.value;
  long = read(el.end) - read(el.start);
  el.summary.value = e.summary || ""; el.place.value = e.location || ""; el.notes.value = e.notes || "";
  $("#evcal").hidden = true; calendarsIn();
  status(e.repeats ? "It repeats. This changes only this one." : e.mine && e.people?.length ? "Everyone invited may hear of the change." : "");
  dlg.hidden = false; cover(true); menu.back = document.activeElement;
  el.summary.focus();
}
// Which calendar a new event goes to, when there are several: the last one chosen.
async function calendarsIn() {
  if (editing.id) return;
  if (!data) await loadCalendar({ quiet: true });
  const list = (data?.calendars || []).filter(c => c.write), last = store.get("calendar-new");
  el.cal.innerHTML = list.map(c => `<option value="${esc(c.id)}"${c.id == last ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  $("#evcal").hidden = list.length < 2;
}
export const typing = () => !dlg.hidden && [el.summary, el.place, el.notes].some((x, i) => x.value != (editing[["summary", "location", "notes"][i]] || "")); // app.js: a click beside the form doesn't lose it
el.allday.onclick = () => {
  const days = !allDay(), [a, b] = [el.start, el.end].map(x => x.value.slice(0, 10)); if (!a || !b) return;
  asDays(days);
  el.start.value = days ? a : `${a}T09:00`; el.end.value = days ? b : `${b}T10:00`;
  long = read(el.end) - read(el.start);
};
el.start.onchange = () => { const t = read(el.start); if (!isNaN(t)) allDay() ? (el.end.value = addDays(el.start.value, Math.round(long / 864e5))) : fill(el.end, t + long); };
el.end.onchange = () => { const t = read(el.end) - read(el.start); if (t >= 0) long = t; };
dlg.onkeydown = e => { if (e.key == "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); dlg.requestSubmit(); } };
dlg.onsubmit = async ev => {
  ev.preventDefault();
  const e = editing, days = allDay(), save = dlg.querySelector(".send"); if (save.disabled) return;
  // Times you didn't touch go back exactly as they came.
  const at = (x, was, end) => ({ allDay: days, at: was && was.allDay == days && x.value == x.was ? was.at : !days ? new Date(x.value).toISOString() : end ? addDays(x.value, 1) : x.value });
  if (!el.start.value || !el.end.value) return status("Pick a date and time", true);
  const start = at(el.start, e.start), end = at(el.end, e.end, true), a = acct;
  if (read(el.end) < read(el.start)) return status("It ends before it starts", true);
  save.disabled = true; status("Saving…");
  try {
    const r = await api("/api/calendar/save", { id: e.id, rid: e.rid, cal: el.cal.value, summary: el.summary.value, location: el.place.value, notes: el.notes.value, start, end });
    if (!e.id && el.cal.value) store.set("calendar-new", el.cal.value);
    if (editing == e) closeMenus();
    offerUndo(e.id ? "Saved" : "In your calendar", undoing(r));
    if (a != acct) return;
    months.clear();
    const k = eventDays({ start, end })[0];
    if (spot == "calendar" && k != day && !e.id) pick(k); else loadCalendar();
  } catch (err) { editing == e && !dlg.hidden ? status(err.message, true) : toast(err.message, { err: true }); }
  finally { save.disabled = false; }
};
export const editOpen = () => { const e = on && find(on); if (e?.edit) editEvent(e); };

// ---- keys: what they do here; false for one that does nothing of its own ----
export function calendarKey(k) {
  const evs = $$("#list .ev"), i = evs.findIndex(x => x.classList.contains("on"));
  const step = d => { const x = evs[i < 0 ? 0 : Math.max(0, Math.min(evs.length - 1, i + d))]; if (x) openEvent(x.dataset.ev); };
  const keys = {
    j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1), ArrowLeft: () => pick(addDays(day, -1)), ArrowRight: () => pick(addDays(day, 1)),
    n: () => turn(1), p: () => turn(-1), t: () => pick(today()), c: () => editEvent(), e: editOpen, "#": () => deleteEvent(), Backspace: () => deleteEvent(), Delete: () => deleteEvent(),
    ...(on && { Escape: shut }),
  };
  if (!keys[k]) return false;
  keys[k](); return true;
}
