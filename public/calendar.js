// The calendar: a place below the folders, shown where the list is (as the rules are). A month with a mark under each
// day that has something on it, then what's on, from the day you picked. Beside it, where a conversation would be, are
// the days themselves: one, three or a week; on a phone they take the month's place. An event opens in the reader from
// the list, and in a card over the days. The events are the ones your phone has: the server reads and writes them where
// they are (src/calendar.ts).
import { clear, closeMenus, cover, ghosts, go, goTo, ib, isPhone, lb, menu, offerUndo, reveal, showCard, spot, tip, toast } from "./app.js";
import {
  $, $$, addDays, addMonths, clock, dayAt, dayBars, dayBlocks, dayKey, dayName, daysFrom, daysName, esc, eventDays, eventHours, eventWhen, linkify, LOCALE, localInput, monthDays, onDay, q$,
} from "./lib.js";
import { acct, api, store } from "./net.js";

const AHEAD = 28; // days listed below the month
let day = "", data = null, failed = ""; // the day picked, what's in its month ({ calendars, list, at }), why that couldn't be read
let last = null; // the same for the month read last: it goes on for weeks, so the days don't go blank as you turn to the next one
let on = null, carded = null; // the event in the reader, and the one on the card
let many = store.get("calendar-days"); // how many days side by side; 0 is the month, on a phone
const months = new Map(); // month → what was in it when last read
const key = e => `${e.id}|${e.rid}`;
const today = () => dayKey(new Date());
const month = () => day.slice(0, 7);
const have = () => data || last;
const find = k => have()?.list.find(e => key(e) == k);
const open = () => { const k = $("#card").hidden ? on : carded; return k && find(k); };
const span = () => (isPhone() ? many || 0 : many || 7), shown = () => daysFrom(day, span() || 1);

export function showCalendar(k = today()) {
  goTo("calendar"); on = null; day = ""; placed = false;
  pick(k);
}
// Another account, or something changed: what was read before is no good now.
export function forgetCalendar() { months.clear(); data = last = null; }
function pick(k) {
  const other = month() != k.slice(0, 7), was = day && shown()[0];
  day = k;
  if (was && was != shown()[0]) slid = { back: k < was, at: Date.now() };
  if (on) { on = null; clear(); }
  if (other) {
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
    months.set(m, got); store.set("calendar", got); last = got;
    if (m != month()) return;
    data = got; failed = "";
  } catch (e) {
    if (a != acct || m != month() || e.message == "Sign in") return;
    if (!data) failed = e.message; else if (!quiet && !e.offline && spot == "calendar") toast(e.message, { err: true });
  }
  draw();
  if (spot != "calendar") return;
  if (!$("#card").hidden && !find(carded)) closeMenus(); // changed or deleted elsewhere meanwhile
  if (on) { const e = find(on); e ? paint(e) : shut(); }
}

function draw() {
  if (spot != "calendar") return;
  const phone = isPhone(), side = !on && !phone ? shown() : [];
  $("#spans").innerHTML = spans(true);
  if (phone && span()) return drawDays($("#list"));
  if (side.length) drawDays($("#reader"));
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
    ${days.map(k => `<button data-day="${k}" class="${[k.slice(0, 7) != month() && "out-of", k == now && "now", k == day && "on", busy.has(k) && "busy", side.length > 1 && side.includes(k) && "in"].filter(Boolean).join(" ")}"
      aria-label="${esc(dayName(k))}${busy.has(k) ? ", something on" : ""}"${k == day ? ' aria-current="date"' : ""}><i>${Number(k.slice(8))}</i></button>`).join("")}</div>
    ${data ? agenda : failed ? `<p class="quiet err">${esc(failed)}</p>` : ghosts}`;
  if (has) $(`#list [data-${has[0]}="${CSS.escape(has[1])}"]`)?.focus({ preventScroll: true });
}
const turn = n => { const k = addMonths(day, n); pick(k.slice(0, 7) == today().slice(0, 7) ? today() : k); };
const next = n => pick(addDays(day, n * span())); // the days after these, or before
export function calendarClick(e) {
  const b = e.target.closest("button"), at = !b && slotAt(e); if (at) return editEvent(at);
  if (!b) return;
  if (b.dataset.days) return show(Number(b.dataset.days), b.dataset.day);
  if (b.dataset.day) pick(b.dataset.day);
  if (b.dataset.turn) turn(Number(b.dataset.turn));
  if (b.dataset.next) next(Number(b.dataset.next));
  if (b.dataset.ev) b.closest(".days") ? peek(b) : openEvent(b.dataset.ev);
}
$("#reader").addEventListener("click", e => { if (spot == "calendar" && e.target.closest(".days")) calendarClick(e); });
$("#spans").onclick = calendarClick;
// A finger across the month turns it, and across the days too.
let from = null;
for (const box of [$("#list"), $("#reader")]) {
  box.addEventListener("touchstart", e => { const t = e.touches[0]; from = spot == "calendar" && e.touches.length == 1 && t.clientX > 32 && e.target.closest(".month, .days") ? t : null; }, { passive: true });
  box.addEventListener("touchend", e => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.clientX, dy = e.changedTouches[0].clientY - from.clientY; from = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) (e.target.closest(".days") ? next : turn)(dx < 0 ? 1 : -1);
  }, { passive: true });
}

// ---- the days, side by side: no lines, each a pale strip, with what's on where it is by the clock ----
let placed = false, top = 0; // whether the hours are scrolled to where the day starts, and where they are
let slid = null; // the way the days last went, while they still go
const SPANS = [[0, "Month"], [1, "Day"], [3, "3 days"], [7, "Week"]];
const spans = phone => SPANS.filter(([n]) => phone || n).map(([n, label]) => `<button data-days="${n}" aria-pressed="${n == span()}"${n ? ` title="${esc(tip(label, n))}"` : ""}>${label}</button>`).join("");
function show(n, k = day) {
  many = n; store.set("calendar-days", n); placed = false; slid = null;
  pick(k); if (!n) $("#list").scrollTop = 0;
}
// For the palette (app.js).
export const calendarViews = () => (spot == "calendar" ? SPANS.filter(([n]) => n || isPhone()).map(([n, label]) => ({ label: `Show ${label == "3 days" ? label : `the ${label.toLowerCase()}`}`, k: n && String(n), run: () => show(n) })) : []);
function drawDays(box) {
  const days = shown(), n = days.length, list = have()?.list || [], now = new Date(), t = dayKey(now), mins = now.getHours() * 60 + now.getMinutes();
  const at = m => `calc(var(--hour) * ${m / 60})`, bars = dayBars(list, days), here = days.includes(t);
  const what = SPANS.find(x => x[0] == n)[1].toLowerCase(), name = e => esc(e.summary || "(no title)"), past = e => new Date(e.start.allDay ? dayAt(e.end.at) : e.end.at) <= now ? " past" : "", tag = (e, more = "") => `data-ev="${esc(key(e))}" aria-label="${esc(`${e.summary || "(no title)"}, ${eventWhen(e)}`)}"${more}`;
  const block = ({ e, from, to, lane, of }) => {
    const lines = Math.floor(((to - from) / 60 * 48 - 4) / 16), place = e.location.split("\n")[0]; // of text, that there's room for
    return `<button class="blk${past(e)}${lines < 2 ? " short" : ""}" ${tag(e, ` style="top:${at(from)};height:calc(${at(to - from)} - 2px);left:${100 * lane / of}%;width:calc(${100 / of}% - ${lane + 1 < of ? 2 : 0}px);--l:${Math.max(1, lines - 1)};--all:${lines}"`)}>
      <b>${name(e)}</b><span>${eventHours(e)}${place && lines > 3 ? `<br>${esc(place)}` : ""}</span></button>`;
  };
  const had = box.querySelector(".days"), focus = had?.contains(document.activeElement) && Object.entries(document.activeElement.dataset)[0], since = slid ? Date.now() - slid.at : 1e3;
  box.innerHTML = `<div class="days${since < 220 ? (slid.back ? " back" : " fwd") : ""}" style="--n:${n};--since:-${since}ms"><div class="dhead">
    <div class="cbar"><b>${esc(daysName(days))}</b><span class="grow"></span>${isPhone() ? (here ? "" : `<button data-day="${t}">Today</button>`) : `<span class="spans">${spans()}</span>`}${ib("back", `Previous ${what}`, 'data-next="-1"', "⇧←")}${ib("next", `Next ${what}`, 'data-next="1"', "⇧→")}</div>
    ${n > 1 ? `<div class="dnames"><span></span>${days.map(k => `<button data-day="${k}" data-days="1" class="${[k == t && "now", k == day && "on"].filter(Boolean).join(" ")}" aria-label="${esc(dayName(k))}">${esc(dayAt(k).toLocaleDateString(LOCALE, { weekday: "short" }))}<i>${Number(k.slice(8))}</i></button>`).join("")}</div>` : ""}
    ${bars.length ? `<div class="dbars">${bars.map(({ e, from, to, row, before, after }) => `<button class="blk${past(e)}${before ? " before" : ""}${after ? " after" : ""}" ${tag(e, ` style="grid-area:${row + 1}/${from + 2}/auto/${to + 3}"`)}><b>${name(e)}</b></button>`).join("")}</div>` : ""}</div>
    ${!have() && failed ? `<p class="quiet err">${esc(failed)}</p>` : `<div class="hours"><div class="clock">${Array.from({ length: 23 }, (_, i) => (here && Math.abs(mins - (i + 1) * 60) < 20 ? "" : `<span style="top:${at((i + 1) * 60)}">${clock((i + 1) * 60)}</span>`)).join("")}${here ? `<span class="now" style="top:${at(mins)}">${clock(mins)}</span>` : ""}</div>
      ${days.map(k => `<div class="strip" data-on="${k}">${dayBlocks(list, k).map(block).join("")}${k == t ? `<i class="now" style="top:${at(mins)}"></i>` : ""}</div>`).join("")}</div>`}</div>`;
  if (!placed) { // from eight, or the first thing on; and so that now is in sight
    const hour = (box.querySelector(".strip")?.offsetHeight || 0) / 24, room = (box.clientHeight - box.querySelector(".dhead").offsetHeight) / hour, first = Math.min(8, ...days.flatMap(k => dayBlocks(list, k)).map(x => x.from / 60));
    top = Math.max(0, hour * (here && mins / 60 > first + room - 2 ? mins / 60 - room / 2 : first) - 12); placed = !!have();
  }
  box.scrollTop = top;
  if (focus) box.querySelector(`[data-${focus[0]}="${CSS.escape(focus[1])}"]`)?.focus({ preventScroll: true });
}
for (const box of [$("#list"), $("#reader")]) box.addEventListener("scroll", () => { if (box.firstElementChild?.matches(".days")) top = box.scrollTop; }, { passive: true });
setInterval(() => { if (!document.hidden) draw(); }, 60_000); // now moves on
matchMedia("(max-width: 700px)").addEventListener("change", () => { placed = false; draw(); });
// The half hour a click in a free place is on: an event there. The mouse sees it before it clicks.
function slotAt(e) {
  const s = e.target.closest(".strip"); if (!s) return;
  const r = s.getBoundingClientRect(), from = Math.max(0, Math.min(47, Math.floor((e.clientY - r.top) / r.height * 48))) * 30, t = dayAt(s.dataset.on), at = m => { const d = new Date(t); d.setHours(0, m); return { at: d.toISOString(), tz: "", allDay: false }; };
  return { start: at(from), end: at(from + 60), from, strip: s };
}
const slot = document.createElement("span"); slot.className = "slot";
$("#reader").addEventListener("pointermove", e => {
  const x = e.pointerType == "mouse" && spot == "calendar" && !e.target.closest(".blk") && slotAt(e); if (!x) return slot.remove();
  slot.style.top = `calc(var(--hour) * ${x.from / 60})`; slot.textContent = clock(x.from);
  if (slot.parentNode != x.strip) x.strip.append(slot);
});
$("#reader").addEventListener("pointerleave", () => slot.remove());

// ---- one event, in the reader ----
export const showsEvent = k => spot == "calendar" && !!k && k == on; // app.js: whether the browser's Forward can go back to it
function openEvent(k) {
  const e = find(k); if (!e) return;
  closeMenus(); on = k; draw(); reveal($("#list .ev.on"), $("#list"));
  if (isPhone()) go("thread", { ev: k });
  paint(e); $("#reader").scrollTop = 0;
}
function shut() { on = null; clear(); draw(); }
export { shut as closeEvent };
// Notes from other calendars can come as HTML; here they're text.
const words = s => (/<(br|p|a|b|div|span|ul|li)\b/i.test(s) ? new DOMParser().parseFromString(s.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n"), "text/html").body.textContent : s).trim();
const SAID = { declined: "declined", tentative: "maybe" };
function about(e) {
  const { calendars } = have(), cal = calendars.find(c => c.id == e.cal);
  const acts = [e.edit && ["eventedit", "pen", "Edit", "e"], cal?.write && ["eventdelete", "trash", "Delete", "#"]].filter(Boolean)
    .map(([cmd, icon, label, k]) => `<button data-cmd="${cmd}" title="${esc(tip(label, k))}">${lb(icon, label)}</button>`).join("");
  const facts = [["Where", linkify(e.location)], ["Link", linkify(e.link)], ["From", esc(e.organizer)],
    ["With", esc(e.people.map(p => p.name + (SAID[p.status] ? ` (${SAID[p.status]})` : "")).join(", "))], ["Calendar", calendars.length > 1 && esc(cal?.name)]].filter(x => x[1]);
  return {
    acts, title: esc(e.summary || "(no title)"), when: `<p class="ewhen">${esc(eventWhen(e))}${e.repeats ? "<span>Repeats</span>" : ""}</p>`,
    rest: `${facts.length ? `<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}${e.notes ? `<div class="text">${linkify(words(e.notes))}</div>` : ""}`,
  };
}
function paint(e) {
  const { acts, title, when, rest } = about(e);
  $("#reader").innerHTML = `<article class="conv event"><div class="bar"><button class="back" data-cmd="back">${lb("back", isPhone() ? "Calendar" : SPANS.find(([n]) => n == span())[1])}</button>${acts}</div>
    <h1>${title}</h1>${when}${rest}</article>${acts ? `<nav class="tbar" aria-label="Actions">${acts}</nav>` : ""}`;
}
// Over the days, in a card beside it, so they stay in sight.
function peek(b) {
  const e = find(b.dataset.ev); if (!e) return;
  const { acts, title, when, rest } = about(e);
  carded = key(e); showCard(b, `<div class="event"><b>${title}</b>${when}${rest}</div>${acts ? `<div class="cacts">${acts}</div>` : ""}`, "Event");
}

// ---- changes: each one can be undone, as everything here can ----
const undoing = was => async () => {
  try { await api("/api/calendar/restore", await was); toast("As it was"); } catch (e) { toast(e.message, { err: true }); }
  changed();
};
function changed() { months.clear(); return loadCalendar(); }
export function deleteEvent(at) {
  const e = open(); if (!e || !have().calendars.find(c => c.id == e.cal)?.write) return;
  if (!e.repeats) return drop(e);
  at ||= $("#card:not([hidden]) [data-cmd=eventdelete]");
  if (isPhone()) closeMenus(); // one sheet at a time
  menu([{ head: "It repeats" }, { label: "Delete only this one", run: () => drop(e, e.rid) }, { label: "Delete all of them", run: () => drop(e) }], at || $("#reader [data-cmd=eventdelete]"));
}
async function drop(e, rid = "") {
  if (e.mine && e.people.length && !confirm("Everyone invited may be told it's cancelled. Delete it?")) return;
  const all = have(); all.list = all.list.filter(x => (rid ? key(x) != key(e) : x.id != e.id));
  closeMenus(); shut();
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
  if (!have()) await loadCalendar({ quiet: true });
  const list = (have()?.calendars || []).filter(c => c.write), last = store.get("calendar-new");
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
    if (spot == "calendar" && !e.id && k != day && !(span() && shown().includes(k))) pick(k); else loadCalendar();
  } catch (err) { editing == e && !dlg.hidden ? status(err.message, true) : toast(err.message, { err: true }); }
  finally { save.disabled = false; }
};
export const editOpen = () => { const e = open(); if (e?.edit) editEvent(e); };

// ---- keys: what they do here; false for one that does nothing of its own ----
export function calendarKey({ key: k, shiftKey }) {
  const evs = $$("#list .ev"), i = evs.findIndex(x => x.classList.contains("on"));
  const step = d => { const x = evs[i < 0 ? 0 : Math.max(0, Math.min(evs.length - 1, i + d))]; if (x) openEvent(x.dataset.ev); };
  const keys = {
    j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1), ArrowLeft: () => (shiftKey ? next(-1) : pick(addDays(day, -1))), ArrowRight: () => (shiftKey ? next(1) : pick(addDays(day, 1))),
    1: () => show(1), 3: () => show(3), 7: () => show(7),
    n: () => turn(1), p: () => turn(-1), t: () => pick(today()), c: () => editEvent(), e: editOpen, "#": () => deleteEvent(), Backspace: () => deleteEvent(), Delete: () => deleteEvent(),
    ...(on && { Escape: shut }),
  };
  if (!keys[k]) return false;
  if (!["e", "#", "Backspace", "Delete"].includes(k)) closeMenus(); // those are about the event on the card
  keys[k](); return true;
}
