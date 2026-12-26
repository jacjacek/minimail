// The calendar: a place below the folders, shown where the list is (as the rules are). A month with a mark under each
// day that has something on it, then what's on, from the day you picked. Beside it, where a conversation would be, are
// the days themselves: one, three or a week; on a phone they take the month's place. An event opens in a card. The
// events are the ones your phone has: the server reads and writes them where they are (src/calendar.ts).
import { closeMenus, cover, ghosts, goTo, ib, isPhone, lb, menu, offerUndo, reveal, showCard, spot, tip, toast } from "./app.js";
import { suggestIn } from "./compose.js";
import {
  $, $$, addDays, addMonths, alertFor, alertText, amount, hm, minutesOf, placesIn, dayAt, dayBars, dayBlocks, dayKey, dayName, daysFrom, daysName, esc, eventDays, eventHours, eventWhen, fileName, full, KINDS, linkify,
  localInput, monthDays, monthName, NTH, onDay, q$, repeatOn, repeatParts, repeatPlain, repeatRule, repeatText, say, UNITS, WEEK, weekday,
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
  const last = store.get("calendar"); // the month last looked at: there at once, without a connection too
  if (last && "guests" in last) data ??= last; // not one an older version kept, without all that's shown now
  day = ""; placed = false; pick(k);
}
// Another account, or something changed: what was read before is no good now.
export function forgetCalendar() { months.clear(); data = null; }
// The server moved an alert (src/leave.ts).
export function calendarChanged() { months.clear(); if (spot == "calendar") loadCalendar({ quiet: true }); }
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
  const files = e.files.map(f => `<a href="${esc(f.link || `/api/calendar/file?${q$({ id: e.id, rid: e.rid, key: f.key, a: acct })}`)}" target="_blank" rel="noopener">${esc(f.name)}</a>`).join("<br>");
  const leave = e.travel && new Date(+new Date(e.start.at) - e.travel * 6e4), by = { car: " by car", ev: " by car", bike: " by bike", foot: " on foot" }[e.from?.by] || "";
  const facts = [["Where", e.place ? `<a href="https://maps.apple.com/?ll=${e.place}&q=${encodeURIComponent(place(e))}" target="_blank" rel="noreferrer">${esc(e.location)}</a>` : linkify(e.location)],
    ["Leave", leave && `${hm(leave)}, ${amount(e.travel)}${by}`], ["Link", linkify(e.link)], ["From", esc(e.organizer)],
    ["With", esc(e.people.map(p => p.name + (SAID[p.status] || "")).join(", "))], ["Alert", e.alerts.map(m => alertText(m, e.start.allDay)).join("\n")], ["Files", files],
    ["Zone", known(e.zone) && wall(e.start.at, e.zone) != wall(e.start.at, here) && `${wall(e.start.at, e.zone).slice(11)} ${esc(e.zone.replace(/_/g, " "))}`],
    ["Shows as", e.free && "Free"], ["Calendar", data.calendars.length > 1 && esc(cal.name)]].filter(x => x[1]);
  carded = key(e);
  showCard(b, `<div class="event"><b>${esc(title(e))}</b>${esc(eventWhen(e))}${e.repeats ? `<span>${e.repeat ? repeatText(e.repeat) : "Repeats"}${e.until ? `, until ${say(dayAt(e.until), { day: "numeric", month: "long", year: "numeric" })}` : ""}</span>` : ""}</div>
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

// ---- the form for a new event, or an open one ----
// Only what you change goes to the server, so the rest stays as it's written there. What's used less waits behind "More".
const dlg = $("#evdlg"), el = dlg.elements, here = Intl.DateTimeFormat().resolvedOptions().timeZone;
const TEXT = ["summary", "location", "notes", "guests", "link"], PRESETS = ["", "FREQ=DAILY", "FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2", "FREQ=MONTHLY", "FREQ=YEARLY"];
const ALERTS = [0, -5, -10, -15, -30, -60, -120, -1440, -2880, -10080], DAY_ALERTS = [540, -900, -2340, -9540]; // a whole day's are at nine
const LEAVING = ["go0", "go-5", "go-10", "go-15", "go-30", "go-60"]; // counted from when you have to leave, when there's a way to go
let editing = null, was = {}, long = 0, from0 = ""; // long, from0: how long it is and the day it starts, as last seen
let rule = null, alerts = [], files = []; // rule: a custom one's parts; files: those it has (with a key), and new ones
let spots = {}, going = null, counted = false; // location and from as { text, at }, once they're on the map; going: the way being worked out; counted: it was, not chosen, so the server may do it again on the day
const allDay = () => el.start.type == "date", length = () => el.end.valueAsNumber - el.start.valueAsNumber;
const status = (t, err) => { const s = dlg.querySelector("[role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
const typedRule = () => ({ ...rule, every: Number(el.every.value) || 1, freq: el.freq.value, nth: el.nth.value, on: el.on.value });
const repeat = () => (el.repeat.value == "custom" ? repeatRule(typedRule()) : el.repeat.value);
const way = () => (allDay() ? 0 : Number(el.travel.value) || 0);
const values = () => ({ ...Object.fromEntries([...TEXT, "start", "end", "zone", "until"].map(f => [f, el[f].value])), days: allDay(), repeat: repeat(), alerts: way() ? alerts : alerts.map(minutesOf),
  place: spots.location?.at || "", from: counted && mapped() ? { ...spots.from, by: el.by.value } : null, travel: way(), free: !!el.free.value, files: files.map(f => f.key || "") });
const touched = () => { const now = values(); return Object.keys(now).filter(k => JSON.stringify(now[k]) != JSON.stringify(was[k])); };
export const typing = () => !dlg.hidden && touched().length > 0; // app.js: a click beside the form doesn't lose it
// A list to choose from, with what's chosen in it even when it isn't one of the usual ones.
function choose(x, list, label, value) {
  x.innerHTML = [...new Set([...list, value])].map(v => `<option value="${esc(v)}">${esc(label(v))}</option>`).join(""); x.value = value;
}
// A moment on the clocks of a zone, as the form's fields have it.
const wall = (t, zone) => new Date(t).toLocaleString("sv", { timeZone: zone }).slice(0, 16).replace(" ", "T");
const known = zone => { try { return zone && wall(0, zone) && zone; } catch { return ""; } };
function asDays(days) {
  for (const x of [el.start, el.end]) x.type = days ? "date" : "datetime-local"; // and their values are gone
  el.allday.setAttribute("aria-pressed", days); $("#evzone").hidden = $("#evtravel").hidden = days;
}
// at: when a new one starts, if not at the next full hour (today) or at nine (another day).
export async function editEvent(e = {}, at) {
  closeMenus();
  editing = e; rule = null; alerts = e.alerts || []; files = [...(e.files || [])];
  const { start, end } = e, days = !!start?.allDay, zone = known(e.zone) || here, k = spot == "calendar" ? day : today(), soon = new Date(); soon.setHours(soon.getHours() + 1, 0, 0, 0);
  asDays(days);
  el.start.value = days ? start.at : start ? wall(start.at, zone) : at || (k == today() ? localInput(soon) : `${k}T09:00`);
  if (end) el.end.value = days ? eventDays(e)[1] : wall(end.at, zone); else el.end.valueAsNumber = el.start.valueAsNumber + 36e5;
  for (const f of TEXT) el[f].value = f == "guests" ? (e.people || []).map(full).join(", ") : e[f] || "";
  long = length(); from0 = el.start.value.slice(0, 10);
  el.all.value = ""; el.until.value = e.until || ""; el.free.value = e.free ? "1" : "";
  choose(el.zone, Intl.supportedValuesOf("timeZone"), z => z.replace(/_/g, " "), zone);
  const from = e.from || store.get("from") || data?.list.find(x => x.from)?.from; // as the last time
  spots = { location: e.place && { text: e.location, at: e.place }, from }; el.location.value = flat(e.location); el.from.value = flat(from?.text); el.by.value = from?.by || "car"; counted = !!e.from;
  el.here.value = ""; drawTravel(e.travel || 0);
  const now = repeatPlain(e.repeat || "", from0);
  choose(el.repeat, [...PRESETS, now, "custom"], r => (r == "custom" ? "Custom…" : r ? repeatText(r) : "Never"), now);
  drawRepeat(); drawFiles(); was = values();
  dlg.classList.toggle("full", zone != here || !!((e.travel && !e.place) || e.free || e.link || e.files?.length));
  status(e.mine && e.people?.length ? "Everyone invited may hear of the change." : "");
  $("#evall").hidden = !e.rid; $("#evcal").hidden = true; offers();
  dlg.hidden = false; dlg.scrollTop = 0; cover(true); menu.back = document.activeElement;
  el.summary.focus();
  // Which calendar a new one goes to, when there are several: the server's own choice first.
  if (e.id) return;
  if (!data) await loadCalendar({ quiet: true });
  const to = (data?.calendars || []).filter(c => c.write);
  el.cal.innerHTML = to.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  $("#evcal").hidden = to.length < 2; offers();
}
// Guests and files only where the calendar's server takes care of them: it sends the invitations, and keeps the files.
function offers() { $("#evguests").hidden = !data?.guests && !editing.people?.length; el.files.parentNode.hidden = !data?.files; }

// How it repeats: for a new event, one that doesn't yet, or all the days of one that does.
function drawRepeat() {
  const on = !editing.rid || !!el.all.value, custom = el.repeat.value == "custom";
  $("#evrep").hidden = !on; $("#evrule").hidden = !on || !custom; $("#evuntil").hidden = !on || !el.repeat.value || /COUNT/.test(el.repeat.value);
  if (!custom) return;
  const own = repeatOn(from0), f = el.freq.value, nth = el.nth.value, set = { WEEKLY: "days", MONTHLY: "dates", YEARLY: "months" }[f];
  for (const k in own) if (!rule[k].length) rule[k] = own[k]; // the start's own day, until you say otherwise
  choose(el.freq, Object.keys(UNITS), u => UNITS[u] + (el.every.value > 1 ? "s" : ""), f);
  choose(el.nth, ["", ...Object.keys(NTH)], n => (n ? `the ${NTH[n]}` : f == "YEARLY" ? "the same day" : "these days"), nth);
  $("#evnth").hidden = !/^[MY]/.test(f); el.on.hidden = !nth;
  const count = n => Array.from({ length: n }, (_, i) => `${i + 1}`), label = { days: x => weekday(x, "narrow"), dates: String, months: monthName }[set];
  $("#evpicks").innerHTML = !set || (f == "MONTHLY" && nth) ? "" : { days: WEEK, dates: count(31), months: count(12) }[set]
    .map(v => `<button type="button" data-set="${set}" value="${v}" aria-pressed="${rule[set].includes(v)}"${set == "days" ? ` aria-label="${weekday(v, "long")}"` : ""}>${label(v)}</button>`).join("");
}
choose(el.freq, Object.keys(UNITS), u => UNITS[u], "WEEKLY"); choose(el.nth, [""], String, ""); choose(el.on, [...WEEK, ...Object.keys(KINDS)], x => (KINDS[x] ? x : weekday(x, "long")), "MO");
el.repeat.onchange = () => {
  if (el.repeat.value == "custom") {
    rule = repeatParts(was.repeat) || repeatParts("FREQ=WEEKLY");
    el.every.value = rule.every; el.freq.value = rule.freq; el.on.value = rule.on; choose(el.nth, [""], String, rule.nth);
  }
  drawRepeat();
};
el.all.onchange = el.freq.onchange = el.nth.onchange = el.every.oninput = drawRepeat;
$("#evpicks").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  b.setAttribute("aria-pressed", b.ariaPressed != "true");
  const on = $$("#evpicks [aria-pressed=true]").map(x => x.value); if (on.length) rule[b.dataset.set] = on; else b.setAttribute("aria-pressed", true); // one stays
};

// Where it is, and where you set out from: places on the map, found as you type. Then the way works itself out, and an
// alert can say when to leave. What isn't on the map stays as you typed it.
const flat = (text = "") => text.replace(/\n/g, ", "); // name and address, on one line
const mapped = () => spots.location && spots.from && !allDay();
function drawTravel(m, nokey) {
  $("#evfrom").hidden = !spots.location || allDay(); $("#evkey").hidden = !nokey; $("#evtravel").classList.toggle("rare", !spots.location);
  choose(el.travel, [0, ...(mapped() ? ["map"] : []), ...[...new Set([5, 15, 30, 60, 90, 120, m || 5])].sort((a, b) => a - b)], x => (x == "map" ? "By the map" : x ? amount(x) : "None"), m);
  drawAlerts();
}
async function findWay() {
  const { location, from } = spots, by = el.by.value, at = el.start.value, same = () => spots.location == location && spots.from == from && el.by.value == by && el.start.value == at;
  store.set("from", { ...from, by }); status("Working out the way…");
  try {
    const { minutes, traffic, lanes, travel, nokey } = await api(`/api/calendar/way?${q$({ from: from.at, to: location.at, by, at, zone: el.zone.value })}`); if (!same()) return;
    drawTravel(travel, nokey); counted = true;
    status(`${minutes} min${/car|ev/.test(by) ? ` with${traffic ? "" : "out"} traffic` : ""}${lanes ? `, bus lanes save ${lanes}` : ""}`);
  } catch (err) { if (same()) { drawTravel(0); status(`${err.message}. Choose how long it takes.`, true); } }
}
const go = () => { counted = false; going = mapped() ? findWay() : status(""); };
// The traffic takes a key from HERE. Without one that works there's a place to paste it: the server tries it and keeps it.
async function addKey() {
  status("Trying the key…");
  try { await api("/api/calendar/key", { key: el.here.value }); } catch (err) { return status(err.message, true); }
  el.here.value = ""; go(); await going;
}
el.here.onpaste = () => setTimeout(() => el.travel.focus()); // and so it's changed
el.here.onchange = () => { if (el.here.value.trim()) going = addKey(); };
for (const [f, other] of [["location", "from"], ["from", "location"]]) {
  const put = spot => { spots[f] = spot; drawTravel(0); go(); };
  suggestIn(el[f], {
    at: f == "from" ? 0 : -1, foot: "<p>© OpenStreetMap</p>",
    async look(input) {
      const q = input.value.trim(); await new Promise(ok => setTimeout(ok, 300)); // not at each letter
      if (input.value.trim() != q || q.length < 3) return [];
      const [lat, lon] = (spots[other]?.at || "").split(",").map(x => Number(x).toFixed(1)); // those around first, by ten kilometres or so
      try { return placesIn((await (await fetch(`https://photon.komoot.io/api/?${q$({ q, limit: 6, ...(lon && { lat, lon }) })}`, { signal: AbortSignal.timeout(8000) })).json()).features); }
      catch { status("Can't reach the map", true); return []; }
    },
    pick({ name, address, at }) { const text = [name, address].filter(Boolean).join("\n"); el[f].value = flat(text); put({ text, at }); },
  });
  el[f].addEventListener("input", () => { if (spots[f] && el[f].value != flat(spots[f].text)) put(null); }); // another place now
}
el.by.onchange = go;
el.travel.onchange = () => { if (el.travel.value == "map") go(); else { counted = false; drawTravel(Number(el.travel.value)); } };

function drawAlerts(focus) {
  const days = allDay(), box = $("#evalerts"), list = days ? DAY_ALERTS : [...(el.travel.value == "0" ? [] : LEAVING), ...ALERTS];
  box.innerHTML = Array.from({ length: Math.max(alerts.length, Math.min(2, alerts.length + 1)) }, (_, i) => `<label><span>${["Alert", "Second"][i] || ""}</span><select aria-label="Alert ${i + 1}"></select></label>`).join("");
  box.querySelectorAll("select").forEach((x, i) => { choose(x, ["", ...list], m => (m === "" ? "None" : alertText(m, days)), alerts[i] ?? ""); if (i == focus) x.focus(); });
}
$("#evalerts").onchange = e => {
  const all = $$("#evalerts select"); alerts = [...new Set(all.map(x => x.value).filter(Boolean).map(v => (isNaN(v) ? v : Number(v))))]; drawAlerts(all.indexOf(e.target));
};
function drawFiles() {
  $("#evkept").innerHTML = files.map(({ name }, i) => `<span class="chip" title="${esc(name)}">${fileName(name)}<button type="button" value="${i}" aria-label="Remove ${esc(name)}" title="Remove">×</button></span>`).join("");
}
el.files.onchange = () => { files.push(...el.files.files); el.files.value = ""; drawFiles(); };
$("#evkept").onclick = e => { const b = e.target.closest("button"); if (b) { files.splice(b.value, 1); drawFiles(); } };
el.more.onclick = () => { dlg.classList.add("full"); dlg.querySelector(".rare:not([hidden]) select").focus(); };
suggestIn(el.guests);
el.guests.addEventListener("input", () => status(el.guests.value.includes("@") ? "Save sends an invitation." : ""));

el.allday.onclick = () => {
  const days = !allDay(), [a, b] = [el.start, el.end].map(x => x.value.slice(0, 10)); if (!a || !b) return;
  asDays(days);
  el.start.value = days ? a : `${a}T09:00`; el.end.value = days ? b : `${b}T10:00`;
  long = length(); alerts = [...new Set(alerts.map(m => alertFor(m, days)))]; drawTravel(way()); if (spots.location) go();
};
// It keeps its length as you move the start, and repeats on the new day if it was on the old one's.
el.start.onchange = () => {
  if (!el.start.value) return;
  el.end.valueAsNumber = el.start.valueAsNumber + long;
  if (rule) rule = repeatParts(repeatPlain(repeatRule(typedRule()), from0));
  from0 = el.start.value.slice(0, 10); drawRepeat();
  if (counted) go(); // the traffic is another at another hour
};
el.end.onchange = () => { if (length() >= 0) long = length(); };
dlg.onkeydown = e => { if (e.key == "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); dlg.requestSubmit(); } };
dlg.onsubmit = async ev => {
  ev.preventDefault();
  const e = editing, save = dlg.querySelector(".send"), a = acct; if (save.disabled) return;
  if (length() < 0) return status("It ends before it starts", true);
  await going;
  const now = values(), keys = touched(), is = (...k) => !e.id || k.some(x => keys.includes(x)), all = !!el.all.value, repeats = !e.rid || all;
  const timed = is("start", "end", "days", "zone") || (repeats && is("repeat")), body = { id: e.id, rid: e.rid, all, cal: el.cal.value };
  for (const k of [...TEXT, "alerts", "free", "files"]) if (is(k)) body[k] = now[k];
  if (timed) Object.assign(body, { zone: now.zone, start: { at: now.start }, end: { at: now.days ? addDays(now.end, 1) : now.end } }); // a day's end is the day after
  if (repeats && (is("repeat", "until") || (timed && repeatParts(now.repeat)))) Object.assign(body, { repeat: now.repeat, until: now.until });
  const news = files.filter(f => !f.key); body.files &&= body.files.filter(Boolean);
  if (is("location", "place")) Object.assign(body, { location: spots.location?.text || now.location, place: now.place });
  if (is("travel", "from")) Object.assign(body, { travel: now.travel, from: now.from });
  save.disabled = true; status("Saving…");
  try {
    const r = await api("/api/calendar/save", body); let failed = "";
    for (const file of news) {
      if (editing == e) status(`Adding ${file.name}…`);
      const fd = new FormData(); fd.append("file", file, file.name);
      await api(`/api/calendar/attach?${q$({ id: r.id, rid: (!all && e.rid) || "" })}`, fd).catch(err => { failed = err.message; });
    }
    if (editing == e) closeMenus();
    offerUndo(e.id ? "Saved" : "In your calendar", undoing(r)); if (failed) toast(`Saved, but: ${failed}`, { err: true });
    if (a != acct) return;
    const k = now.start.slice(0, 10); if (spot == "calendar" && !e.id && !shown().includes(k)) day = k;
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
