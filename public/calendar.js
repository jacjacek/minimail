// The calendar: a place below the folders, shown where the list is (as the rules are). A month with a mark under each
// day that has something on it, then what's on, from the day you picked. Beside it, where a conversation would be, are
// the days themselves: one, three or a week; on a phone they take the month's place. An event opens in a card. The
// events are the ones your phone has: the server reads and writes them where they are (src/calendar.ts).
import { closeMenus, cover, ghosts, goTo, ib, isPhone, lb, menu, offerUndo, reveal, showCard, spot, tip, toast } from "./app.js";
import {
  $, $$, addDays, addMonths, dayAt, dayBars, dayBlocks, dayKey, dayName, daysFrom, daysName, esc, eventDays, eventHours, eventWhen, linkify, localInput, monthDays, onDay, q$, say,
} from "./lib.js";
import { acct, api, store } from "./net.js";

const AHEAD = 28; // days listed below the month
const months = new Map(); // what was read, by month: { month, at, calendars, list }
let day = "", carded = ""; // the day picked, and the event last on the card
let data = null, failed = ""; // the month's, or until that's read the one before it (its last days are in both); and why it couldn't be
let placed = false; // whether the hours are scrolled to where the day starts
const today = () => dayKey(new Date()), month = () => day.slice(0, 7), own = () => data?.month == month();
const key = e => `${e.id}|${e.rid}`, title = e => e.summary || "(no title)", place = e => e.location.split("\n")[0];
const find = k => data?.list.find(e => key(e) == k), calOf = e => data.calendars.find(c => c.id == e.cal);

export function showCalendar(k = today()) {
  goTo("calendar");
  data ??= store.get("calendar"); // the month last looked at: there at once, without a connection too
  day = ""; placed = false; pick(k);
}
// Another account, or something changed: what was read before is no good now.
export function forgetCalendar() { months.clear(); data = null; }
function pick(k) {
  const was = month(); day = k; closeMenus();
  if (month() != was) { data = months.get(month()) || data; loadCalendar({ quiet: months.has(month()) }); }
  draw();
}
// quiet: a look of its own accord, which doesn't say so when it fails, nor ask again for what was just read.
export async function loadCalendar({ quiet = false } = {}) {
  day ||= today(); failed = "";
  const m = month(), a = acct, days = monthDays(day);
  if (quiet && Date.now() - (months.get(m)?.at || 0) < 60_000) return;
  try {
    // A day more at each end: a day's own midnight isn't the same everywhere.
    const d = await api(`/api/calendar?${q$({ from: dayAt(addDays(days[0], -1)).toISOString(), to: dayAt(addDays(days.at(-1), AHEAD + 1)).toISOString() })}`);
    if (a != acct) return;
    const got = { month: m, at: Date.now(), ...d };
    months.set(m, got); store.set("calendar", got);
    if (m != month()) return;
    data = got;
  } catch (e) {
    if (a != acct || m != month() || e.message == "Sign in") return;
    if (!own()) failed = e.message; else if (!quiet && !e.offline && spot == "calendar") toast(e.message, { err: true });
  }
  draw();
  if (spot == "calendar" && !$("#card").hidden && !find(carded)) closeMenus(); // changed or deleted elsewhere meanwhile
}

function draw() {
  if (spot != "calendar") return;
  $("#spans").innerHTML = switcher();
  if (isPhone() && span()) return drawDays($("#list"));
  if (!isPhone()) drawDays($("#reader"));
  drawMonth($("#list"));
}
// Drawn anew, with the keyboard where it was.
function put(box, html) {
  const [k, v] = (box.contains(document.activeElement) && Object.entries(document.activeElement.dataset)[0]) || [];
  box.innerHTML = html;
  if (k) box.querySelector(`[data-${k}="${CSS.escape(v)}"]`)?.focus({ preventScroll: true });
}
const bar = (name, buttons) => `<div class="cbar"><b>${esc(name)}</b><span class="grow"></span>${buttons}</div>`;
const nowButton = () => (day == today() ? "" : `<button data-day="${today()}" title="${esc(tip("Today", "t"))}">Today</button>`);
const dayButton = (k, marks = "", rest = ">") => `<button data-day="${k}" class="${k == today() ? "now " : ""}${k == day ? "on " : ""}${marks}" aria-label="${esc(dayName(k))}"${rest}<i>${Number(k.slice(8))}</i></button>`;

function drawMonth(box) {
  const days = monthDays(day), side = isPhone() ? [] : shown(), list = own() ? data.list.map(e => [e, ...eventDays(e)]) : [];
  const marks = k => `${k.slice(0, 7) == month() ? "" : "out-of "}${side.includes(k) ? "in " : ""}${list.some(([, a, b]) => a <= k && k <= b) ? "busy" : ""}`;
  const row = e => {
    const sub = [place(e), data.calendars.length > 1 && calOf(e)?.name].filter(Boolean).join(" · ");
    return `<button class="ev" data-ev="${esc(key(e))}"><span class="top"><b>${esc(title(e))}</b><span class="date">${eventHours(e)}</span></span>${sub ? `<span class="subj">${esc(sub)}</span>` : ""}</button>`;
  };
  // Something that lasts days is listed once: on the day it starts, or on the one picked.
  const agenda = () => Array.from({ length: AHEAD }, (_, i) => {
    const k = addDays(day, i), evs = onDay(list.filter(([, a]) => !i || a == k).map(([e]) => e), k);
    return evs.length || !i ? `<h2${k == today() ? ' class="now"' : ""}>${esc(dayName(k))}</h2>${evs.map(row).join("") || '<p class="none">Nothing</p>'}` : "";
  }).join("");
  put(box, `${bar(say(dayAt(day), { month: "long", year: "numeric" }), nowButton() + ib("back", "Previous month", 'data-turn="-1"', "p") + ib("next", "Next month", 'data-turn="1"', "n"))}
    <div class="month">${days.slice(0, 7).map(k => `<span>${say(dayAt(k), { weekday: "narrow" })}</span>`).join("")}${days.map(k => dayButton(k, marks(k))).join("")}</div>
    ${own() ? agenda() : failed ? `<p class="quiet err">${esc(failed)}</p>` : ghosts}`);
}

// ---- the days, side by side: no lines, each a pale strip, with what's on where it is by the clock ----
const SPANS = [[0, "Month"], [1, "Day"], [3, "3 days"], [7, "Week"]]; // the month is a view of its own only on a phone
const span = () => store.get("calendar-days") || (isPhone() ? 0 : 7), shown = () => daysFrom(day, span() || 1);
const switcher = () => SPANS.filter(([n]) => n || isPhone()).map(([n, label]) => `<button data-days="${n}" aria-pressed="${n == span()}">${label}</button>`).join("");
function show(n, k = day) { store.set("calendar-days", n); placed = false; $("#list").scrollTop = 0; pick(k); }

const pc = minutes => `${minutes / 14.4}%`; // of a day
function chip(e, style, more = "") {
  const past = new Date(e.start.allDay ? dayAt(e.end.at) : e.end.at) <= new Date();
  return `<button class="blk${past ? " past" : ""}" data-ev="${esc(key(e))}" aria-label="${esc(`${title(e)}, ${eventWhen(e)}`)}" style="${style}"><span><b>${esc(title(e))}</b>${more}</span></button>`;
}
const block = ({ e, from, to, lane, of }) => chip(e, `top:${pc(from)};height:calc(${pc(to - from)} - 2px);left:${100 * lane / of}%;width:calc(${100 / of}% - ${lane + 1 < of ? 2 : 0}px)`, ` <i>${eventHours(e)}</i><br>${esc(place(e))}`);
function drawDays(box) {
  const days = shown(), list = data?.list || [], blocks = days.map(k => dayBlocks(list, k)), now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  const names = days.length > 1 ? days.map(k => dayButton(k, "", ` data-days="1">${say(dayAt(k), { weekday: "short" })}`)).join("") : "";
  const bars = dayBars(list, days).map(({ e, from, to, row }) => chip(e, `grid-area:${row + 1}/${from + 2}/auto/${to + 3}`)).join("");
  const hours = Array.from({ length: 23 }, (_, h) => `<span>${String(h + 1).padStart(2, "0")}:00</span>`).join("");
  const strips = days.map((k, i) => `<div class="strip" data-on="${k}">${blocks[i].map(block).join("")}${k == today() ? `<i class="now" style="top:${pc(mins)}"></i>` : ""}</div>`).join("");
  put(box, `<div class="days" style="--n:${days.length}"><div class="dhead">
    ${bar(daysName(days), (isPhone() ? nowButton() : `<span class="spans">${switcher()}</span>`) + ib("back", "Previous", 'data-next="-1"', "←") + ib("next", "Next", 'data-next="1"', "→"))}
    ${names && `<div class="dnames"><span></span>${names}</div>`}${bars && `<div class="dbars">${bars}</div>`}</div>
    ${failed ? `<p class="quiet err">${esc(failed)}</p>` : `<div class="hours"><div class="clock">${hours}</div>${strips}</div>`}</div>`);
  const strip = box.querySelector(".strip"); if (placed || !strip) return;
  // From eight, or the first thing on, unless now would be out of sight.
  const first = Math.min(480, ...blocks.flat().map(x => x.from)), room = box.clientHeight / strip.offsetHeight * 1440;
  box.scrollTop = strip.offsetHeight * (days.includes(today()) && mins > first + room - 180 ? mins - room / 2 : first) / 1440 - 12;
  placed = !!data;
}
setInterval(() => { if (!document.hidden) draw(); }, 60_000); // now moves on
matchMedia("(max-width: 700px)").addEventListener("change", () => { placed = false; draw(); });

const turn = n => { const k = addMonths(day, n); pick(k.slice(0, 7) == today().slice(0, 7) ? today() : k); };
const next = n => pick(addDays(day, n * (span() || 1))); // the days after these, or before
const main = $(".main");
main.addEventListener("click", e => {
  if (spot != "calendar") return;
  if (e.target.matches(".strip")) { // a free place: something new at that half hour
    const half = Math.floor(e.offsetY / e.target.offsetHeight * 48);
    return editEvent({}, `${e.target.dataset.on}T${String(half >> 1).padStart(2, "0")}:${half % 2 ? "30" : "00"}`);
  }
  const b = e.target.closest("button"), d = b?.dataset || {};
  if (d.days) show(Number(d.days), d.day); else if (d.day) pick(d.day);
  if (d.turn) turn(Number(d.turn));
  if (d.next) next(Number(d.next));
  if (d.ev) openEvent(b);
});
// A finger across the month turns it, and across the days too.
let from = null;
main.addEventListener("touchstart", e => { const t = e.touches[0]; from = spot == "calendar" && e.touches.length == 1 && t.clientX > 32 && e.target.closest(".month, .days") ? t : null; }, { passive: true });
main.addEventListener("touchend", e => {
  if (!from) return;
  const dx = e.changedTouches[0].clientX - from.clientX, dy = e.changedTouches[0].clientY - from.clientY; from = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) (e.target.closest(".days") ? next : turn)(dx < 0 ? 1 : -1);
}, { passive: true });

// ---- one event, in a card ----
// Notes from other calendars can come as HTML; here they're text.
const words = s => (/<(br|p|a|b|div|span|ul|li)\b/i.test(s) ? new DOMParser().parseFromString(s.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n"), "text/html").body.textContent : s).trim();
const SAID = { declined: " (declined)", tentative: " (maybe)" };
function openEvent(b) {
  const e = find(b.dataset.ev), cal = e && calOf(e); if (!cal) return;
  const act = (cmd, icon, label, k) => `<button data-cmd="${cmd}" title="${esc(tip(label, k))}">${lb(icon, label)}</button>`;
  const facts = [["Where", linkify(e.location)], ["Link", linkify(e.link)], ["From", esc(e.organizer)],
    ["With", esc(e.people.map(p => p.name + (SAID[p.status] || "")).join(", "))], ["Calendar", data.calendars.length > 1 && esc(cal.name)]].filter(x => x[1]);
  carded = key(e);
  showCard(b, `<div class="event"><b>${esc(title(e))}</b>${esc(eventWhen(e))}${e.repeats ? "<span>Repeats</span>" : ""}</div>
    ${facts.length ? `<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}${e.notes ? `<div class="text">${linkify(words(e.notes))}</div>` : ""}
    <div class="cacts">${e.edit ? act("eventedit", "pen", "Edit", "e") : ""}${cal.write ? act("eventdelete", "trash", "Delete", "#") : ""}</div>`, "Event", { beside: true });
}

// ---- changes: each one can be undone, as everything here can ----
function changed() { months.clear(); loadCalendar(); }
const undoing = was => async () => {
  try { await api("/api/calendar/restore", await was); toast("As it was"); } catch (e) { toast(e.message, { err: true }); }
  changed();
};
export const editOpen = () => editEvent(find(carded));
export function deleteEvent() {
  const e = find(carded), at = $("#card [data-cmd=eventdelete]");
  if (!e.repeats) return drop(e);
  if (at.closest(".sheet")) closeMenus(); // one sheet at a time
  menu([{ head: "It repeats" }, { label: "Delete only this one", run: () => drop(e, e.rid) }, { label: "Delete all of them", run: () => drop(e) }], at);
}
async function drop(e, rid = "") {
  if (e.mine && e.people.length && !confirm("Everyone invited may be told it's cancelled. Delete it?")) return;
  data.list = data.list.filter(x => (rid ? key(x) != key(e) : x.id != e.id));
  closeMenus(); draw();
  const done = api("/api/calendar/remove", { id: e.id, rid });
  offerUndo("Deleted", undoing(done));
  try { await done; } catch (err) { toast(err.message, { err: true }); }
  changed();
}

// The form for a new event, or an open one. It keeps the length as you move the start, and what you didn't touch goes
// back exactly as it came.
const dlg = $("#evdlg"), el = dlg.elements, TEXT = ["summary", "location", "notes"], FIELDS = [...TEXT, "start", "end"].map(f => el[f]);
let editing = null, long = 0;
const allDay = () => el.start.type == "date", length = () => el.end.valueAsNumber - el.start.valueAsNumber;
const status = (t, err) => { const s = dlg.querySelector("[role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
function asDays(days) {
  for (const x of [el.start, el.end]) x.type = days ? "date" : "datetime-local"; // and their values are gone
  el.allday.setAttribute("aria-pressed", days);
}
// at: when a new one starts, if not at the next full hour (today) or at nine (another day).
export async function editEvent(e = {}, at) {
  closeMenus();
  editing = e;
  const { start, end } = e, days = !!start?.allDay, k = spot == "calendar" ? day : today(), soon = new Date(); soon.setHours(soon.getHours() + 1, 0, 0, 0);
  asDays(days);
  el.start.value = days ? start.at : start ? localInput(new Date(start.at)) : at || (k == today() ? localInput(soon) : `${k}T09:00`);
  if (end) el.end.value = days ? eventDays(e)[1] : localInput(new Date(end.at)); else el.end.valueAsNumber = el.start.valueAsNumber + 36e5;
  for (const f of TEXT) el[f].value = e[f] || "";
  for (const x of FIELDS) x.was = x.value;
  long = length();
  status(e.repeats ? "It repeats. This changes only this one." : e.mine && e.people?.length ? "Everyone invited may hear of the change." : "");
  $("#evcal").hidden = true;
  dlg.hidden = false; cover(true); menu.back = document.activeElement;
  el.summary.focus();
  // Which calendar a new one goes to, when there are several: the server's own choice first.
  if (e.id) return;
  if (!data) await loadCalendar({ quiet: true });
  const to = (data?.calendars || []).filter(c => c.write);
  el.cal.innerHTML = to.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  $("#evcal").hidden = to.length < 2;
}
export const typing = () => !dlg.hidden && FIELDS.some(x => x.value != x.was); // app.js: a click beside the form doesn't lose it
el.allday.onclick = () => {
  const days = !allDay(), [a, b] = [el.start, el.end].map(x => x.value.slice(0, 10)); if (!a || !b) return;
  asDays(days);
  el.start.value = days ? a : `${a}T09:00`; el.end.value = days ? b : `${b}T10:00`;
  long = length();
};
el.start.onchange = () => { if (el.start.value) el.end.valueAsNumber = el.start.valueAsNumber + long; };
el.end.onchange = () => { if (length() >= 0) long = length(); };
dlg.onkeydown = e => { if (e.key == "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); dlg.requestSubmit(); } };
dlg.onsubmit = async ev => {
  ev.preventDefault();
  const e = editing, days = allDay(), save = dlg.querySelector(".send"), a = acct; if (save.disabled) return;
  if (length() < 0) return status("It ends before it starts", true);
  const text = f => (el[f].value == el[f].was ? e[f] : el[f].value);
  const time = f => { const { value: v, was } = el[f]; return { allDay: days, at: e[f] && v == was ? e[f].at : !days ? new Date(v).toISOString() : f == "end" ? addDays(v, 1) : v }; }; // a day's end is the day after
  const now = { start: time("start"), end: time("end") };
  save.disabled = true; status("Saving…");
  try {
    const r = await api("/api/calendar/save", { id: e.id, rid: e.rid, cal: el.cal.value, ...Object.fromEntries(TEXT.map(f => [f, text(f)])), ...now });
    if (editing == e) closeMenus();
    offerUndo(e.id ? "Saved" : "In your calendar", undoing(r));
    if (a != acct) return;
    const [k] = eventDays(now); if (spot == "calendar" && !e.id && !shown().includes(k)) day = k;
    changed();
  } catch (err) { editing == e && !dlg.hidden ? status(err.message, true) : toast(err.message, { err: true }); }
  finally { save.disabled = false; }
};

// ---- keys: what they do here; false for one that does nothing of its own ----
export function calendarKey(k) {
  const press = cmd => $(`#card:not([hidden]) [data-cmd=${cmd}]`)?.click(), del = () => press("eventdelete");
  const step = d => { // through what's listed below the month
    const evs = $$("#list .ev"), b = evs[Math.max(0, Math.min(evs.length - 1, evs.findIndex(x => x.dataset.ev == carded) + d))];
    if (b) { reveal(b, $("#list")); openEvent(b); }
  };
  const run = {
    j: () => step(1), ArrowDown: () => step(1), k: () => step(-1), ArrowUp: () => step(-1), ArrowLeft: () => next(-1), ArrowRight: () => next(1),
    1: () => show(1), 3: () => show(3), 7: () => show(7), n: () => turn(1), p: () => turn(-1), t: () => pick(today()), c: () => editEvent(), e: () => press("eventedit"), "#": del, Backspace: del, Delete: del,
  }[k];
  run?.(); return !!run;
}
