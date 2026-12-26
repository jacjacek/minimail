// The sample mailbox on the home page: this site's mailbox page at /demo, talking to a pretend server that lives in
// this file. The page itself (app.js, compose.js) runs as it is; what it talks to is replaced before it starts:
// fetch for /api/* and for places on the map, the live WebSocket, localStorage and IndexedDB (so the real mailbox's
// copies on this site are never read or touched), history (so the frame adds no steps to the home page's back button),
// notifications and the service worker. Nothing leaves the browser and nothing is kept: a reload starts the sample afresh.
import { addDays, dayAt, dayKey, KINDS, repeatParts, weekdayOf } from "./lib.js";
import { paint } from "./landing/paint.js";

const wait = ms => new Promise(r => setTimeout(r, ms));
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---- what the page would otherwise keep on this site ----
class Memory {
  getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }
  setItem(k, v) { this[k] = String(v); }
  removeItem(k) { delete this[k]; }
  clear() { for (const k of Object.keys(this)) delete this[k]; }
  key(i) { return Object.keys(this)[i] ?? null; }
  get length() { return Object.keys(this).length; }
}
const memory = new Memory();
memory.setItem("mm:signature", JSON.stringify("Sam"));
const replace = (obj, name, value) => Object.defineProperty(obj, name, { value, configurable: true, writable: true });
replace(window, "localStorage", memory);
replace(window, "sessionStorage", new Memory());
replace(window, "caches", undefined); // what a notification brought (net.js: pushed) is the real mailbox's too
replace(window, "indexedDB", { open() { throw new Error("Not kept in the sample"); } });
replace(navigator, "setAppBadge", () => Promise.resolve());
replace(navigator, "clearAppBadge", () => Promise.resolve());
replace(navigator, "serviceWorker", {
  register: () => Promise.reject(new Error("Not part of the sample")),
  getRegistration: () => Promise.resolve(undefined), ready: new Promise(() => {}),
});
class SampleNotification { static permission = "default"; static requestPermission() { return Promise.resolve((this.permission = "granted")); } }
replace(window, "Notification", SampleNotification);

// In the home page's frame, nothing here may scroll the home page. The page moves the focus as you work (rows, fields,
// menus), and a browser brings what gets the focus into view, frame and all: the home page would jump back up to the
// sample, even from far below it. Focus never scrolls, and if the home page moved anyway, it goes straight back.
if (window.parent != window) {
  const top = window.parent;
  const still = fn => function (...args) {
    const x = top.scrollX, y = top.scrollY, out = fn.apply(this, args);
    if (top.scrollX != x || top.scrollY != y) top.scrollTo({ left: x, top: y, behavior: "instant" });
    return out;
  };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = still(function (o) { return focus.call(this, { ...o, preventScroll: true }); });
  for (const p of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) p.select = still(p.select);
}

// History: the page pushes a step for each view on a phone. Inside the frame those would become steps of the home
// page, so they are kept here instead, and Back (the page's own button) goes through them.
{
  const steps = [null]; let at = 0;
  replace(history, "pushState", s => { steps.splice(at + 1, Infinity, s); at++; });
  replace(history, "replaceState", s => { steps[at] = s; });
  replace(history, "back", () => { if (at > 0) { at--; setTimeout(() => dispatchEvent(new PopStateEvent("popstate", { state: steps[at] }))); } });
  Object.defineProperty(history, "state", { get: () => steps[at], configurable: true });
}

// ---- the mailbox: Sam's, with a few weeks of mail ----
const NOW = Date.now(), MIN = 6e4, HOUR = 36e5, DAY = 864e5;
const at = ms => new Date(NOW - ms).toISOString();
const local = d => new Date(d - new Date(d).getTimezoneOffset() * 6e4).toISOString().slice(0, 19); // as an invitation's local time
const morning = (days, hour = 8) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return +d; };
const ME = { name: "Sam Lee", address: "sam@example.com" };
const IDS = [ME, { name: "Sam Lee", address: "hello@lee-studio.example" }];
const isMe = a => !!a?.address && IDS.some(x => x.address.toLowerCase() == a.address.toLowerCase());
const tag = a => a && { ...a, me: isMe(a) };
const checked = domain => ({ mailedBy: domain, signedBy: [domain], spf: "pass", dkim: "pass", dmarc: "pass" });

// Who writes to Sam. from / to / since: what the card on a name says about earlier mail. reply: what they answer
// when you write to them here, a few seconds later.
const P = {
  nora: { name: "Nora Ellis", address: "nora.ellis@example.com", from: 214, to: 168, since: "2019-05-01", about: { ...checked("example.com"), mailer: "Apple Mail (2.3826)" }, reply: "Lovely, thank you! Talk soon." },
  ben: { name: "Ben Carter", address: "ben@carterprint.example", from: 96, to: 71, since: "2022-02-01", about: checked("carterprint.example"), reply: "Got it, thanks Sam. I'll pass it on to the printer this afternoon." },
  ines: { name: "Inês Duarte", address: "ines@carterprint.example", from: 12, to: 9, since: "2024-09-01", about: checked("carterprint.example") },
  priya: { name: "Priya Shah", address: "priya@lee-studio.example", from: 140, to: 133, since: "2021-06-01", about: { ...checked("lee-studio.example"), mailer: "Microsoft Outlook 16.0" }, reply: "Perfect, see you then." },
  mia: { name: "Mia Novak", address: "mia.novak@example.org", from: 58, to: 44, since: "2023-01-01", about: checked("example.org"), reply: "Thanks! Adding it to the list." },
  june: { name: "June Park", address: "june.park@example.net", from: 33, to: 29, since: "2020-08-01", about: checked("example.net"), reply: "You're the best. Thank you!" },
  leo: { name: "Leo Ferreira", address: "leo@ferreira-illustration.example", from: 18, to: 15, since: "2025-03-01", about: checked("ferreira-illustration.example") },
  hannah: { name: "Hannah Ito", address: "hannah.ito@example.com", from: 41, to: 37, since: "2021-11-01", about: checked("example.com"), reply: "Glad you like them! I'll send the rest on Friday." },
  oskar: { name: "Oskar Lind", address: "oskar.lind@example.org", from: 7, to: 6, since: "2025-07-01", about: checked("example.org") },
  elena: { name: "Elena Rossi", address: "elena@rossi-type.example", from: 22, to: 25, since: "2023-04-01", about: checked("rossi-type.example"), reply: "Grazie, Sam! I'll send the final files next week." },
  theo: { name: "Theo Ellis", address: "theo.ellis@example.com", from: 9, to: 7, since: "2024-12-01", about: checked("example.com"), reply: "Brilliant, see you Saturday!" },
  clara: { name: "Clara Weiss", address: "clara.weiss@example.net", from: 15, to: 12, since: "2022-01-01", about: checked("example.net") },
};
const PEOPLE = Object.values(P);

const folders = [
  { path: "INBOX", name: "INBOX", use: "\\Inbox" }, { path: "Snoozed", name: "Snoozed", use: null }, { path: "Drafts", name: "Drafts", use: "\\Drafts" },
  { path: "Sent Messages", name: "Sent Messages", use: "\\Sent" }, { path: "Archive", name: "Archive", use: "\\Archive" },
  { path: "Junk", name: "Junk", use: "\\Junk" }, { path: "Deleted Messages", name: "Deleted Messages", use: "\\Trash" }, { path: "Receipts", name: "Receipts", use: null },
];
const IN = "INBOX", DRAFTS = "Drafts", SENT = "Sent Messages", ARCHIVE = "Archive", JUNK = "Junk", TRASH = "Deleted Messages", SNOOZED = "Snoozed";
const special = use => folders.find(x => x.use == use)?.path;

// UIDs far above a real mailbox's, so even an address that slipped through to the real server would find nothing.
const next = {};
const uidIn = f => (next[f] = (next[f] || 900000) + 1);
let ids = 0;
const newMid = () => `<${(++ids).toString(36)}.${NOW.toString(36)}@sample.minimail>`;
const all = [];
const find = (f, uid) => all.find(m => m.f == f && m.uid == Number(uid));

const quoteOf = m => `On ${new Date(m.date).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}, ${m.from.name} <${m.from.address}> wrote:\n`
  + m.text.split("\n").map(l => (l.startsWith(">") ? ">" : "> ") + l).join("\n");
function mail(o) {
  const m = {
    to: [ME], cc: [], bcc: [], seen: true, flagged: false, draft: false, html: "", attachments: [], about: o.from && !isMe(o.from) ? PEOPLE.find(p => p.address == o.from.address)?.about : undefined,
    unsubscribe: null, irt: "", ...o, mid: o.mid || newMid(), uid: uidIn(o.f),
  };
  if (o.reply) { m.irt = o.reply.mid; m.thread = o.reply.thread; m.text += "\n\n" + quoteOf(o.reply); delete m.reply; }
  m.thread ||= m.mid;
  all.push(m);
  return m;
}
const who = p => ({ name: p.name, address: p.address });

// Attachments: made when they're first opened (a painting, a short PDF, an invitation).
function pdf(lines) {
  const esc = s => s.replace(/[\\()]/g, "\\$&");
  const body = "BT /F1 26 Tf 72 700 Td " + lines.map((l, i) => (i ? "/F1 13 Tf 0 -34 Td " : "") + `(${esc(l)}) Tj`).join(" ") + " ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${body.length} >>\nstream\n${body}\nendstream`];
  let out = "%PDF-1.4\n"; const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("")}`
    + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: "application/pdf" });
}
const picture = (palette, seed) => () => {
  const c = document.createElement("canvas"); c.width = 1200; c.height = 800;
  paint(c, { palette, seed });
  return new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
};
const doc = (...lines) => () => Promise.resolve(pdf(lines));
const att = (name, size, type, make) => ({ name, size, type, make });

// ---- Inbox ----
const lunch1 = mail({ f: IN, from: who(P.nora), date: at(2 * DAY + 3 * HOUR), subject: "Saturday lunch",
  text: "Hi Sam,\n\nCould you book somewhere for Saturday? There'll be six of us: my sister is coming along, and Theo might bring the kids.\n\nNora" });
const lunch2 = mail({ f: SENT, from: ME, to: [who(P.nora)], date: at(2 * DAY + 1 * HOUR), subject: "Re: Saturday lunch", reply: lunch1,
  text: "Leave it with me. A window table, if they have one?\n\nSam" });
mail({ f: IN, from: who(P.nora), date: at(18 * MIN), subject: "Re: Saturday lunch", seen: false, reply: lunch2,
  text: "Window table is perfect. Mabel's had one free at 12:30, so I booked it before anyone else could. They can fit all six of us, high chair included.\n\nSee you Saturday,\nNora" });

mail({ f: IN, from: who(P.ben), cc: [who(P.ines)], date: at(52 * MIN), subject: "Proofs for the spring issue", seen: false,
  text: "Morning Sam,\n\nThe proofs are attached, with the cover we picked on Tuesday. Could you look at the photo on page eight before I send everything back to the printer? The shadows went a little muddy, and I'd rather fix it now than on press.\n\nInês has the colour notes if you need them.\n\nBen",
  attachments: [att("spring-issue-proofs.pdf", 2_516_582, "application/pdf", doc("Spring issue - proofs", "48 pages, uncoated stock", "Page 8: check the shadows in the harbour photo")),
    att("cover-v3.jpg", 1_153_434, "image/jpeg", picture("pond", 7))] });

const review = morning(((9 - new Date().getDay()) % 7) || 7, 10); // next Tuesday, 10:00
mail({ f: IN, from: who(P.priya), date: at(2 * HOUR + 10 * MIN), subject: "Invitation: Spring issue review", seen: false,
  text: "Let's go through the final layout together before it goes to print. Bring the proofs if you have them.\n\nPriya",
  attachments: [att("invite.ics", 1_240, "text/calendar", () => Promise.resolve(new Blob(["BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nSUMMARY:Spring issue review\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"], { type: "text/calendar" })))],
  invite: { method: "REQUEST", uid: "spring-review@lee-studio.example", summary: "Spring issue review", location: "Studio, second floor",
    start: { at: local(review), tz: "", allDay: false }, end: { at: local(review + HOUR), tz: "", allDay: false }, organizer: { ...who(P.priya), me: false }, attendees: [], i: 0 } });

const NEWSLETTER = `<div style="background:#f4f1ea;padding:32px 12px;font-family:Georgia,'Times New Roman',serif;color:#2b2a27">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fffdf8;border-radius:6px;border-collapse:collapse"><tr><td style="padding:36px 40px 8px">
<p style="margin:0;font:600 11px/1 -apple-system,Helvetica,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#9a6b3f">The Weekly Print · No. 48</p>
<h1 style="margin:18px 0 6px;font-weight:400;font-size:34px;line-height:1.1">Paper that remembers</h1>
<p style="margin:0 0 22px;color:#77736b;font-style:italic">On uncoated stock, ink that sinks in, and why a print feels slower than a screen.</p>
<svg viewBox="0 0 480 140" width="100%" role="img" aria-label="Sheets of paper" style="display:block;margin:0 0 24px;border-radius:4px;background:#efe6d6"><rect x="40" y="34" width="150" height="88" rx="3" fill="#fffdf8" transform="rotate(-6 115 78)"/><rect x="170" y="26" width="150" height="92" rx="3" fill="#f8efe1" transform="rotate(3 245 72)"/><rect x="300" y="38" width="140" height="82" rx="3" fill="#fffdf8" transform="rotate(-2 370 79)"/><path d="M190 62h96M190 76h80M190 90h90" stroke="#c9b597" stroke-width="5" stroke-linecap="round" transform="rotate(3 245 72)"/></svg>
<p style="margin:0 0 16px;font-size:17px;line-height:1.6">Coated paper keeps ink on its surface, crisp and bright. Uncoated paper lets it in: the fibres drink a little, the edges soften, and the colour settles a shade deeper than you planned. Printers call it dot gain. Readers call it warmth.</p>
<p style="margin:0 0 16px;font-size:17px;line-height:1.6">This week we visited a mill that still makes paper on a machine from 1962, and asked why so many small magazines are going back to it.</p>
<blockquote style="margin:24px 0;padding:0 0 0 18px;border-left:3px solid #9a6b3f;font-size:20px;line-height:1.45;color:#5b4632">“A screen shows you a picture. Paper keeps a little of it.”</blockquote>
<p style="margin:0 0 28px;font-size:17px;line-height:1.6">Also in this issue: five type specimens worth framing, a guide to choosing a paper weight that survives the post, and the letters you sent about last week's binding machine.</p>
<p style="margin:0 0 32px"><a href="https://weeklyprint.example/48" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#2b2a27;color:#fffdf8;font:600 14px -apple-system,Helvetica,sans-serif;text-decoration:none">Read the full issue</a></p>
</td></tr><tr><td style="padding:18px 40px 30px;border-top:1px solid #ece5d8;font:12px/1.6 -apple-system,Helvetica,sans-serif;color:#9a958c">You're getting this because you subscribed at weeklyprint.example. One letter on Sundays, nothing else.</td></tr></table></div>`;
mail({ f: IN, from: { name: "The Weekly Print", address: "letters@weeklyprint.example" }, date: at(5 * HOUR + 25 * MIN), subject: "No. 48: Paper that remembers", seen: false,
  html: NEWSLETTER, text: "The Weekly Print · No. 48\n\nPaper that remembers. On uncoated stock, ink that sinks in, and why a print feels slower than a screen.",
  unsubscribe: { url: "https://weeklyprint.example/unsubscribe", oneClick: true },
  about: { list: { name: "The Weekly Print", id: "letters.weeklyprint.example" }, mailedBy: "bounces.weeklyprint.example", signedBy: ["weeklyprint.example"], spf: "pass", dkim: "pass", dmarc: "pass" } });

const off1 = mail({ f: IN, from: who(P.mia), to: [ME, who(P.ben), who(P.priya)], date: at(DAY + 2 * HOUR), subject: "Offsite in March",
  text: "Hi all,\n\nI'm putting together a two-day offsite for the second week of March. Somewhere we can walk to the sea, ideally, with a big table to work at.\n\nCould you each send me the dates you can't make by Friday?\n\nThanks,\nMia" });
mail({ f: IN, from: who(P.ben), to: [who(P.mia)], cc: [ME, who(P.priya)], date: at(DAY - 40 * MIN), subject: "Re: Offsite in March", seen: false, reply: off1,
  text: "Anything but the 12th works for me. Happy to drive, the van fits five.\n\nBen" });

mail({ f: IN, from: { name: "West End Library", address: "holds@westendlibrary.example" }, date: at(DAY + 5 * HOUR), subject: "Your hold is ready",
  about: { mailedBy: "westendlibrary.example", signedBy: ["westendlibrary.example"], spf: "pass", dkim: "pass", dmarc: "pass" },
  text: "Hello Sam,\n\nThe book you reserved is waiting for you at the front desk:\n\n    The Summer Book, by Tove Jansson\n\nWe'll keep it until Friday. Bring your library card, or show the barcode in the app.\n\nWest End Library" });

mail({ f: IN, from: who(P.june), date: at(2 * DAY + 6 * HOUR), subject: "Spare keys",
  text: "Sam,\n\nI left the spare keys in the blue bowl by the door. The plants need water on Wednesday and Saturday; the fern by the window likes a little extra.\n\nThank you!\nJune" });

mail({ f: IN, from: who(P.leo), date: at(3 * DAY + 2 * HOUR), subject: "Invoice 2026-114",
  text: "Hi Sam,\n\nPlease find attached the invoice for the November illustrations. Payment within 30 days is perfect.\n\nAll the best,\nLeo",
  attachments: [att("Invoice-2026-114.pdf", 86_016, "application/pdf", doc("Invoice 2026-114", "Leo Ferreira Illustration", "Six illustrations for the spring issue"))] });

mail({ f: IN, from: who(P.hannah), date: at(6 * DAY + 4 * HOUR), subject: "Photos from the opening",
  text: "A few from Thursday night. The second one is my favourite: everyone looking at the big print at once.\n\nH.",
  attachments: [att("opening-01.jpg", 2_301_952, "image/jpeg", picture("dusk", 3)), att("opening-02.jpg", 1_968_128, "image/jpeg", picture("meadow", 11))] });

mail({ f: IN, from: who(P.oskar), date: at(9 * DAY + 3 * HOUR), subject: "Bike for sale?",
  text: "Hey Sam, Nora mentioned you might be selling the green bike. If it's still around, I'd love to take a look this weekend.\n\nOskar" });

mail({ f: IN, from: { name: "Parcel Post", address: "no-reply@parcelpost.example" }, date: at(12 * DAY + 5 * HOUR), subject: "Your parcel is on its way",
  about: { mailedBy: "parcelpost.example", signedBy: ["parcelpost.example"], spf: "pass", dkim: "pass", dmarc: "pass" },
  text: "Good news: your parcel from Paper & Co. has left the depot and should arrive tomorrow between 9:00 and 13:00.\n\nTrack it at https://parcelpost.example/t/PP4821" });

const type1 = mail({ f: SENT, from: ME, to: [who(P.elena)], date: at(21 * DAY), subject: "Type specimen",
  text: "Hi Elena,\n\nThe specimen arrived this morning and it's beautiful. Could we use the italic for the pull quotes in the spring issue?\n\nSam" });
mail({ f: IN, from: who(P.elena), date: at(20 * DAY + 3 * HOUR), subject: "Re: Type specimen", reply: type1,
  text: "Of course! I'll send you the latest version with the alternate ampersand.\n\nElena" });

// ---- Sent, Drafts, Archive, Snoozed, Spam, Trash, Receipts ----
mail({ f: SENT, from: ME, to: [who(P.ben)], date: at(4 * DAY + 2 * HOUR), subject: "Cover paper",
  text: "Hi Ben,\n\nLet's go with the uncoated stock for the cover. Could you ask the printer for a proof before the full run?\n\nSam" });
mail({ f: DRAFTS, from: ME, to: [who(P.mia)], date: at(DAY - 3 * HOUR), subject: "Notes from Tuesday", draft: true,
  text: "Hi Mia,\n\nA few notes from Tuesday:\n\n- \n\n-- \nSam" });
const birthday = mail({ f: DRAFTS, from: ME, to: [who(P.june)], date: at(3 * HOUR), subject: "Happy birthday!", draft: true,
  text: "Happy birthday, June! Lunch is on me next week.\n\n-- \nSam" });
mail({ f: ARCHIVE, from: { name: "North Street Press", address: "orders@northstreet.example" }, date: at(8 * DAY), subject: "Pickup receipt",
  text: "Hi Sam,\n\nWe've marked the two boxes of posters as collected. Thanks for picking them up.\n\nNorth Street Press" });
mail({ f: ARCHIVE, from: { name: "Aurora Air", address: "bookings@aurora-air.example" }, date: at(15 * DAY), subject: "Your trip to Lisbon",
  text: "Your booking is confirmed. Your boarding pass is attached.\n\nHave a good trip!",
  attachments: [att("boarding-pass.pdf", 142_336, "application/pdf", doc("Boarding pass", "Sam Lee", "Gate closes 30 minutes before departure"))] });
mail({ f: ARCHIVE, from: who(P.clara), date: at(25 * DAY), subject: "Studio lease renewal",
  text: "Dear Sam,\n\nThe new lease for the studio is ready to sign. The rent stays the same for another year.\n\nBest wishes,\nClara Weiss" });
const council = mail({ f: SNOOZED, from: { name: "City of Westmere", address: "news@westmere.example" }, date: at(2 * DAY + 9 * HOUR), subject: "Recycling collection changes",
  text: "From next month, paper and glass will be collected on Thursdays instead of Mondays." });
mail({ f: JUNK, from: { name: "Northwind Bank security@northwindbank.example", address: "alerts@northwind-secure.example" }, date: at(4 * HOUR), subject: "Your account has been limited", seen: false,
  about: { mailedBy: "northwind-secure.example", spf: "softfail", dmarc: "fail", signedBy: [] },
  text: "Dear customer,\n\nWe noticed unusual activity and have limited your account. Confirm your details within 24 hours to restore access:\n\nhttps://northwind-secure.example/verify\n\nNorthwind Bank Security" });
mail({ f: JUNK, from: { name: "Prize Desk", address: "winner@lucky-draw.example" }, date: at(3 * DAY), subject: "Congratulations, you've been selected!",
  text: "You have been selected to receive a free gift. Reply with your address to claim it." });
mail({ f: TRASH, from: { name: "Paper & Co.", address: "hello@paperandco.example" }, date: at(5 * DAY), subject: "Weekend sale: 30% off notebooks",
  text: "This weekend only: 30% off every notebook in the shop." });
mail({ f: "Receipts", from: { name: "Corner Café", address: "receipts@cornercafe.example" }, date: at(3 * DAY + 6 * HOUR), subject: "Your receipt from Corner Café",
  text: "Flat white, almond croissant: 7.40\n\nThanks for coming in!" });
mail({ f: "Receipts", from: { name: "Paper & Co.", address: "orders@paperandco.example" }, date: at(13 * DAY), subject: "Receipt for order #4821",
  text: "Thank you for your order.\n\n2 × A4 sketchbook, uncoated: 36.00\nShipping: 4.50" });

// Jobs: a draft to send later, a conversation to bring back.
const scheduled = new Map([[birthday.mid, morning(1)]]); // mid → when
const until = new Map([[council.mid, morning(((8 - new Date().getDay()) % 7) || 7)]]); // mid → when it comes back

// ---- the calendar: Sam's, and the studio's ----
const CALENDARS = [{ id: "/sam/", name: "Sam", write: true }, { id: "/studio/", name: "Studio", write: true }];
// A small town by the sea, for places found as you type.
const PLACES = [["Mabel's", "3 Harbour Street", 50.8201, -0.1372], ["Quay Dental", "14 Quay Road", 50.8312, -0.1604], ["The mill", "Mill Lane 2", 50.8644, -0.0921], ["Studio, second floor", "27 Harbour Street", 50.8209, -0.1391],
  ["Central station", "Station Square", 50.829, -0.1411], ["Botanic garden", "88 Park Avenue", 50.8433, -0.1702], ["5 Fern Close", "", 50.8267, -0.1523]].map(([name, address, lat, lon]) => ({ location: [name, address].filter(Boolean).join("\n"), place: `${lat},${lon}`, name, address }));
const photon = q => ({ features: PLACES.filter(x => x.location.toLowerCase().includes(q.toLowerCase())).map(x => ({ properties: { name: x.name, street: x.address }, geometry: { coordinates: x.place.split(",").map(Number).reverse() } })) });
const HOME = { text: PLACES[6].location, at: PLACES[6].place, by: "car" };
const next7 = weekday => ((weekday + 7 - new Date().getDay()) % 7) || 7; // days until the next one, never today
const event = (cal, summary, start, end, more = {}) => ({ id: `${cal}${newMid()}`, cal, summary, location: "", notes: "", link: "", start, end, zone: "", place: "", from: null, repeat: "", until: "", skip: [], alerts: [], travel: 0, free: false, files: [], people: [], organizer: "", ...more });
const hour = (days, h, minutes, long) => { const t = morning(days, h) + minutes * MIN; return [{ at: new Date(t).toISOString(), tz: "", allDay: false }, { at: new Date(t + long * MIN).toISOString(), tz: "", allDay: false }]; };
const whole = (days, n = 1) => [days, days + n].map(d => ({ at: local(morning(d)).slice(0, 10), tz: "", allDay: true }));
let events = [
  event("/sam/", "Lunch with Nora and Theo", ...hour(next7(6), 12, 30, 120), { location: "Mabel's, the window table", notes: "Six of us, and a high chair." }),
  event("/sam/", "June's birthday", ...whole(1)),
  event("/sam/", "Water June's plants", ...hour(next7(3) - 14, 18, 0, 30), { repeat: "FREQ=WEEKLY", notes: "The spare keys are in the blue bowl by the door. The fern by the window likes a little extra." }),
  event("/studio/", "Studio breakfast", ...hour(next7(1) - 14, 9, 30, 45), { repeat: "FREQ=WEEKLY", location: "Studio, second floor", alerts: [-10], people: [P.priya, P.mia].map(p => ({ name: p.name, address: p.address, status: "accepted" })) }),
  event("/studio/", "Proofs back to the printer", ...hour(0, 16, 0, 30), { notes: "Page eight: check the shadows in the harbour photo." }),
  event("/studio/", "Last pass on the layout", ...hour(0, 10, 30, 90), { location: "Studio, second floor" }),
  event("/studio/", "Call with Leo", ...hour(0, 11, 0, 45), { notes: "The invoice, and what comes after the November pieces." }),
  event("/sam/", "Dentist", ...hour(-1, 8, 30, 45), { ...PLACES[1], from: HOME, travel: 15, alerts: ["go-10"] }),
  event("/studio/", "Paper samples", ...hour(-2, 13, 0, 60), { location: "At the mill" }),
  event("/sam/", "Oskar comes for the bike", ...hour(2, 17, 30, 30)),
  event("/sam/", "Lisbon", ...whole(next7(5) + 7, 4), { notes: "The boarding pass is in the Archive: “Your trip to Lisbon”." }),
];
// Whether an event that starts on one day happens on another too, by its rule (lib.js: repeatParts).
function repeatsOn(rule, first, k) {
  const r = repeatParts(rule), a = dayAt(first), d = dayAt(k), days = Math.round((d - a) / 864e5), months = (d.getFullYear() - a.getFullYear()) * 12 + d.getMonth() - a.getMonth(), date = d.getDate();
  const on = weekdayOf(d), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), each = n => n % r.every == 0;
  if (r.nth) { // the first weekday, the last Friday: those of the month, counted
    const kinds = KINDS[r.on] || [r.on], all = Array.from({ length: last }, (_, i) => i + 1).filter(n => kinds.includes(weekdayOf(new Date(d.getFullYear(), d.getMonth(), n))));
    if (all.at(r.nth > 0 ? r.nth - 1 : -1) != date) return false;
  }
  return { DAILY: () => each(days), WEEKLY: () => (r.days.length ? r.days.includes(on) : days % 7 == 0) && each(Math.floor((days + (a.getDay() + 6) % 7) / 7)),
    MONTHLY: () => each(months) && (r.nth || (r.dates.length ? r.dates.includes(String(date)) : date == a.getDate())),
    YEARLY: () => each(d.getFullYear() - a.getFullYear()) && (r.months.length ? r.months.includes(String(d.getMonth() + 1)) : d.getMonth() == a.getMonth()) && (r.nth || date == a.getDate()) }[r.freq]();
}
const shift = (w, days) => { if (w.allDay) return { ...w, at: addDays(w.at, days) }; const d = new Date(w.at); d.setDate(d.getDate() + days); return { ...w, at: d.toISOString() }; };
const dayOf = w => (w.allDay ? w.at : dayKey(new Date(w.at)));
function between(from, to) {
  const out = [], until = dayKey(new Date(to));
  for (const { skip, ...e } of events) {
    const first = dayOf(e.start), more = { edit: true, mine: true, repeats: !!e.repeat, rid: "" };
    for (let n = 0, k = first; k <= until && (!e.until || k <= e.until); k = addDays(first, ++n)) {
      if (!n || repeatsOn(e.repeat, first, k)) {
        const start = shift(e.start, n), end = shift(e.end, n);
        if (+new Date(end.at) > from && +new Date(start.at) < to && !skip.includes(start.at)) out.push({ ...e, ...more, start, end, ...(e.repeat && { rid: start.at }) });
      }
      if (!e.repeat) break;
    }
  }
  return out;
}
// The time it is on a zone's clocks, as an instant.
const instant = (at, zone) => { const t = Date.parse(`${at}Z`), ahead = x => Date.parse(`${new Date(x).toLocaleString("sv", { timeZone: zone }).replace(" ", "T")}Z`) - x; return new Date(t - ahead(t - ahead(t))).toISOString(); };
function calendarRoute(path, p, b) {
  if (!path) return { calendars: CALENDARS, guests: true, files: true, list: between(+new Date(p.get("from")), +new Date(p.get("to"))) };
  if (path == "/way") {
    const [[a, x], [c, y]] = ["from", "to"].map(k => p.get(k).split(",").map(Number)), km = 1.3 * Math.hypot((a - c) * 111, (x - y) * 70);
    const by = p.get("by"), took = speed => Math.ceil(km / speed * 60), rush = [7, 8, 15, 16, 17].includes(Number(p.get("at").slice(11, 13)));
    const car = took(rush ? 12 : 30), minutes = by == "ev" ? Math.min(car, took(25)) : by == "car" ? car : took(by == "bike" ? 15 : 5);
    return { minutes, traffic: true, lanes: by == "ev" ? car - minutes : 0, travel: Math.max(5, Math.ceil(minutes / 5) * 5) };
  }
  if (path == "/attach") { events.find(e => e.id == p.get("id")).files.push({ key: newMid(), name: b.get("file").name, link: URL.createObjectURL(b.get("file")) }); return { ok: true }; }
  const was = JSON.stringify(events), old = events.find(e => e.id == b.id);
  if (path == "/restore") { events = JSON.parse(b.was); return { ok: true }; }
  if (b.id && !old) throw fail(404, "That event is gone");
  const one = old?.repeat && b.rid && !b.all;
  if (one) old.skip.push(b.rid); else events = events.filter(e => e != old);
  if (path == "/remove") return { id: b.id, was };
  const { id, rid, cal, all, guests, files, start, end, ...typed } = b, had = old ? { ...old, ...(one && { id: `${old.cal}${newMid()}`, repeat: "", until: "", skip: [], ...between(+new Date(rid) - 864e5, +new Date(rid) + 864e5).find(e => e.rid == rid) }) } : {};
  const now = event(old?.cal || CALENDARS.find(c => c.id == cal)?.id || "/sam/", "", null, null, { ...had, ...typed });
  if (!now.summary.trim()) throw fail(400, "Give it a title");
  if (start) [now.start, now.end] = [start, end].map(({ at }) => ({ at: at.length > 10 ? instant(at, b.zone) : at, tz: "", allDay: at.length == 10 }));
  if (start && all && b.repeat !== "") { const n = Math.round((dayAt(dayOf(old.start)) - dayAt(rid.length > 10 ? dayKey(new Date(rid)) : rid)) / 864e5); now.start = shift(now.start, n); now.end = shift(now.end, n); now.skip = []; }
  if (now.repeat) { // it starts on the first day the rule means
    const first = dayOf(now.start), n = Array.from({ length: 800 }, (_, i) => i).find(i => repeatsOn(now.repeat, first, addDays(first, i))) || 0;
    now.start = shift(now.start, n); now.end = shift(now.end, n);
  }
  if (files) now.files = now.files.filter(f => files.includes(f.key));
  if (guests !== undefined) now.people = guests.split(/[,;]\s*/).filter(x => x.includes("@")).map(x => { const [, name, address] = x.match(/^(.*?)\s*<(.+)>$/) || [, "", x.trim()]; return now.people.find(p => p.address == address) || { name: name || address, address, status: "needs-action" }; });
  events.push(now);
  return { id: now.id, was };
}
function rsvp(b) {
  const v = find(b.f, b.uid)?.invite; if (!v) throw fail(404, "Message not found");
  events = events.filter(e => e.id != v.uid);
  if (b.accept) events.push(event("/studio/", v.summary, ...[v.start, v.end].map(w => ({ ...w, at: new Date(w.at).toISOString() })), { id: v.uid, location: v.location }));
  return { ok: true, inCalendar: !!b.accept };
}

// ---- the server ----
const PREFIX = /^\s*((re|fwd?|aw|wg|sv|vs|odp|tr|r)(\[\d+\])?\s*:\s*)+/i;
const key = m => `${m.f}:${m.uid}`;
const size = m => m.text.length + m.html.length + m.attachments.reduce((s, a) => s + a.size, 0) + 1800;
const VIEWABLE = ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"];
function preview(m) {
  const lines = m.text.split("\n"), cut = lines.findIndex(l => /^On .+wrote:$/.test(l) || l == "-- ");
  return (cut < 0 ? lines : lines.slice(0, cut)).join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
}
function toThread(every, here) {
  every.sort((a, b) => a.date.localeCompare(b.date));
  const aside = m => m.draft && !here(m), g = every.filter(m => !aside(m)), people = [];
  for (const m of g) { const name = isMe(m.from) ? "me" : m.from?.name || m.from?.address || ""; if (name && !people.includes(name)) people.push(name); }
  if (people.length > 1 && people[0] == "me") people.push(people.shift());
  const strip = m => ({ f: m.f, uid: m.uid, mid: m.mid, from: m.from, to: m.to, cc: m.cc, subject: m.subject, date: m.date, seen: m.seen, flagged: m.flagged,
    draft: m.draft, att: m.attachments.length > 0, size: size(m) });
  const last = g.at(-1), t = {
    id: key(g[0]), subject: g[0].subject.replace(PREFIX, "") || last.subject, date: last.date,
    unread: g.filter(m => !m.seen).length, flagged: g.some(m => m.flagged), att: g.some(m => m.attachments.length), draft: every.some(m => m.draft),
    people, count: g.length, preview: preview(last),
    msgs: g.map(m => ({ ...strip(m), here: here(m), mine: isMe(m.from) })),
    drafts: every.filter(aside).map(strip),
  };
  for (const m of g) { if (scheduled.has(m.mid)) t.scheduled = scheduled.get(m.mid); if (m.f == SNOOZED && until.has(m.mid)) t.until = until.get(m.mid); }
  return t;
}
const group = list => { const g = new Map(); for (const m of list) g.set(m.thread, [...(g.get(m.thread) || []), m]); return [...g.values()]; };
const byDate = (a, b) => b.date.localeCompare(a.date);

// Search: the filters the real server reads (src/search.ts), checked on the messages here.
const IS = { unread: m => !m.seen, read: m => m.seen, starred: m => m.flagged, flagged: m => m.flagged, unstarred: m => !m.flagged,
  answered: m => all.some(x => x.irt == m.mid && isMe(x.from)), replied: m => all.some(x => x.irt == m.mid && isMe(x.from)) };
const addr = list => list.map(a => `${a.name || ""} ${a.address || ""}`).join(" ").toLowerCase();
function parse(q) {
  const tests = [], words = []; let folder = "";
  const ago = v => { const m = v.match(/^(\d+)([dwmy])$/i); return m && NOW - m[1] * { d: 1, w: 7, m: 30, y: 365 }[m[2].toLowerCase()] * DAY; };
  const date = v => { const d = new Date(/^\d{4}-\d{2}(-\d{2})?$/.test(v) ? v + (v.length == 7 ? "-01" : "") + "T00:00:00" : v); return isNaN(+d) ? null : +d; };
  const bytes = v => { const m = v.match(/^(\d+(?:\.\d+)?)([kmg])?b?$/i); return m && m[1] * (m[2] ? 1024 ** " kmg".indexOf(m[2].toLowerCase()) : 1); };
  const apply = (op, v) => {
    const lv = v.toLowerCase(), t = x => (x != null && tests.push(x), x != null);
    switch (op) {
      case "from": return t(m => addr([m.from]).includes(lv));
      case "to": return t(m => addr(m.to).includes(lv));
      case "cc": return t(m => addr(m.cc).includes(lv));
      case "bcc": return t(m => addr(m.bcc).includes(lv));
      case "subject": return t(m => m.subject.toLowerCase().includes(lv));
      case "body": return t(m => m.text.toLowerCase().includes(lv));
      case "is": return t(IS[lv]);
      case "has": return /^attachments?$|^files?$/.test(lv) && t(m => m.attachments.length > 0);
      case "after": case "since": case "newer": { const d = op == "newer" ? ago(v) : date(v); return t(d && (m => +new Date(m.date) >= d)); }
      case "before": case "older": { const d = op == "older" ? ago(v) : date(v); return t(d && (m => +new Date(m.date) < d)); }
      case "larger": { const b = bytes(v); return t(b && (m => size(m) > b)); }
      case "smaller": { const b = bytes(v); return t(b && (m => size(m) < b)); }
      case "in": return !!v && ((folder = ["all", "anywhere", "everywhere", "*"].includes(lv) ? "all" : v), true);
    }
    return false;
  };
  for (const [, op, raw, quoted, word] of q.matchAll(/(\w+):("[^"]*"|\S+)|"([^"]*)"|(\S+)/g)) {
    if (!op) words.push(quoted ?? word);
    else if (!apply(op.toLowerCase(), raw.replace(/^"|"$/g, ""))) words.push(`${op}:${raw}`);
  }
  const text = words.join(" ").trim().toLowerCase();
  if (text) tests.push(m => [m.subject, addr([m.from]), addr(m.to), m.text].join(" ").toLowerCase().includes(text));
  return { folder, any: tests.length > 0, match: m => tests.every(t => t(m)) };
}
function folderNamed(name) {
  const n = name.toLowerCase(), uses = { inbox: "\\Inbox", sent: "\\Sent", drafts: "\\Drafts", archive: "\\Archive", spam: "\\Junk", junk: "\\Junk", trash: "\\Trash" };
  const x = folders.find(f => f.path.toLowerCase() == n || f.name.toLowerCase() == n) || folders.find(f => f.use == uses[n]);
  if (!x) throw fail(404, `No folder called ${name}`);
  return x.path;
}
function threads(f, q, n) {
  const query = parse(q);
  if (query.folder == "all") {
    if (!query.any) throw fail(400, "Add something to search for");
    const found = all.filter(m => ![DRAFTS, TRASH, JUNK].includes(m.f) && query.match(m));
    return { list: group(found).map(g => toThread(g, () => true)).sort(byDate).slice(0, n), more: false };
  }
  if (query.folder) f = folderNamed(query.folder);
  const own = all.filter(m => m.f == f && query.match(m));
  if (f == DRAFTS) return { list: own.sort(byDate).map(m => toThread([m], () => true)), more: false };
  // Your replies live in Sent (and replies to you in the Inbox): the other side completes each conversation.
  const context = f == SENT ? [IN, DRAFTS] : [TRASH, JUNK].includes(f) ? [] : [SENT, DRAFTS];
  const extra = all.filter(m => m.f != f && context.includes(m.f));
  const groups = group([...own, ...extra]).filter(g => g.some(m => m.f == f && own.includes(m)));
  return { list: groups.map(g => toThread(g, m => m.f == f)).sort(byDate).slice(0, n), more: false };
}
function shape(m) {
  const toMe = [...m.to, ...m.cc, ...m.bcc].find(isMe);
  return {
    f: m.f, uid: m.uid, subject: m.subject, date: m.date, html: m.html, text: m.text, as: isMe(m.from) ? m.from.address : toMe?.address,
    from: tag(m.from), replyTo: undefined, to: m.to.map(tag), cc: m.cc.map(tag), bcc: m.bcc.map(tag),
    mid: m.mid, inReplyTo: m.irt, references: m.irt ? [m.irt] : [], unsubscribe: m.unsubscribe, about: m.about || {},
    invite: m.invite, attachments: m.attachments.map((a, i) => ({ i, name: a.name, size: a.size, type: a.type, view: VIEWABLE.includes(a.type), inline: false })),
  };
}
const message = (f, uid) => { const m = find(f, uid); if (!m) throw fail(404, "Message not found"); return shape(m); };
function move(m, to) { m.f = to; m.uid = uidIn(to); }
function act(items, action, to) {
  const ms = items.map(i => find(i.f, i.uid)).filter(Boolean);
  const flags = { seen: m => (m.seen = true), unseen: m => (m.seen = false), star: m => (m.flagged = true), unstar: m => (m.flagged = false) };
  if (flags[action]) { ms.forEach(flags[action]); return { ok: true, undo: [], gone: [] }; }
  const dest = { archive: ARCHIVE, trash: TRASH, spam: JUNK, notspam: IN, move: to }[action];
  if (!dest || !folders.some(x => x.path == dest)) throw fail(400, `Unknown action: ${action}`);
  const undo = [];
  for (const m of ms) {
    if (m.f == dest) { if (dest == TRASH) all.splice(all.indexOf(m), 1); continue; } // deleted from Trash: gone for good
    const from = m.f; move(m, dest);
    let u = undo.find(x => x.f == dest && x.to == from);
    if (!u) undo.push((u = { f: dest, uids: [], to: from }));
    u.uids.push(m.uid);
  }
  return { ok: true, undo, gone: [] };
}
// Addresses as typed in the composer: "Nora Ellis <nora@…>, ben@…".
const addresses = s => (s || "").split(",").map(x => x.trim()).filter(Boolean).map(x => {
  const m = x.match(/^(.*?)\s*<([^<>]+)>$/), address = (m ? m[2] : x).trim(), name = (m ? m[1] : "").replace(/^"|"$/g, "").trim();
  return { name: name || PEOPLE.find(p => p.address.toLowerCase() == address.toLowerCase())?.name || "", address };
});
const identity = a => IDS.find(x => x.address == a) || ME;
const threadOf = irt => all.find(m => m.mid == irt)?.thread;
function written(d, f, extra = {}) {
  return { f, from: identity(d.from), to: addresses(d.to), cc: addresses(d.cc), bcc: addresses(d.bcc), subject: d.subject || "", text: d.text || "",
    date: new Date().toISOString(), mid: d.mid || undefined, irt: d.inReplyTo || "", thread: threadOf(d.inReplyTo), ...extra };
}
const copies = refs => (refs || []).map(r => find(r.f, r.uid)?.attachments[r.i]).filter(Boolean).map(a => ({ ...a }));
function saveDraft(d, files) {
  const atts = [...copies(d.atts), ...files.map(file => ({ name: file.name, size: file.size, type: file.type || "application/octet-stream", make: () => Promise.resolve(file) }))];
  const old = d.draft && find(DRAFTS, d.draft); if (old) all.splice(all.indexOf(old), 1);
  const m = mail(written(d, DRAFTS, { draft: true, attachments: atts }));
  return { f: DRAFTS, uid: m.uid, mid: m.mid, atts: m.attachments.map((a, i) => ({ f: DRAFTS, uid: m.uid, i, name: a.name, size: a.size })) };
}
function send(d) {
  if (!addresses(d.to).length && !addresses(d.cc).length && !addresses(d.bcc).length) throw fail(400, "Add a recipient");
  const atts = copies(d.atts), draft = d.draft && find(DRAFTS, d.draft);
  if (draft) all.splice(all.indexOf(draft), 1);
  scheduled.delete(d.mid);
  const m = mail(written(d, SENT, { attachments: atts }));
  answerLater(m);
  return { ok: true };
}
// Someone you wrote to answers, a few seconds later, so you can watch it arrive.
const answered = new Set();
function answerLater(m) {
  const p = [...m.to, ...m.cc].map(a => PEOPLE.find(x => x.address.toLowerCase() == a.address.toLowerCase())).find(x => x?.reply && !answered.has(x));
  if (!p) return;
  answered.add(p);
  setTimeout(() => {
    arrived(mail({ f: IN, from: who(p), date: new Date().toISOString(), subject: "Re: " + m.subject.replace(PREFIX, ""), seen: false, reply: m, text: p.reply }));
  }, 9000);
}
function person(address) {
  const a = address.toLowerCase(), p = PEOPLE.find(x => x.address == a);
  if (p) return { from: p.from, to: p.to, since: new Date(p.since).toISOString() };
  const got = all.filter(m => m.from?.address?.toLowerCase() == a && !isMe(m.from)), wrote = all.filter(m => isMe(m.from) && addr(m.to).includes(a));
  const dates = [...got, ...wrote].map(m => +new Date(m.date));
  return { from: got.length, to: wrote.length, since: dates.length ? new Date(Math.min(...dates)).toISOString() : undefined };
}
let keepOutOfSpam = false; // the sample has no spam filter
const unseen = f => all.filter(m => m.f == f && !m.seen).length;

// Rules: run on mail as it arrives, as the server does when IMAP IDLE says something came (src/rules.ts).
const rules = [{ id: "receipts", q: "subject:receipt", act: "move", to: "Receipts", read: true }];
const inboxMatching = q => { const p = parse(q); return p.any && !p.folder ? all.filter(m => m.f == IN && p.match(m)) : []; };
function checkRule(x) {
  const q = String(x?.q || "").trim().replace(/\s+/g, " ");
  if (!q) throw fail(400, "Type what the mail should match");
  if (parse(q).folder) throw fail(400, "A rule looks at mail coming into the Inbox, so it takes no in:");
  if (!x.act && !x.read && !x.star) throw fail(400, "Pick what happens to this mail");
  return { id: x.id || newMid(), q, act: x.act || undefined, to: x.act == "move" ? x.to : undefined, read: x.read || undefined, star: x.star || undefined };
}
const saidOnce = q => (q.toLowerCase().match(/(\w+:)?("[^"]*"|\S+)/g) || []).map(x => x.replace(/"/g, "")).sort().join(" "); // the same mail, however it's typed
// The rules on these messages in the Inbox (or all of it): marks add up, the first rule that moves one decides where.
function sortMail(list, only) {
  const todo = new Map();
  for (const r of list) {
    const to = { archive: ARCHIVE, trash: TRASH, spam: JUNK, move: r.to }[r.act];
    for (const m of inboxMatching(r.q).filter(m => !only || only.includes(m))) {
      const t = todo.get(m) || {}; t.read ||= r.read; t.star ||= r.star; t.to ??= to; todo.set(m, t);
    }
  }
  const undo = [];
  for (const [m, t] of todo) {
    if (t.read) m.seen = true;
    if (t.star) m.flagged = true;
    if (!t.to) continue;
    move(m, t.to);
    let u = undo.find(x => x.f == t.to);
    if (!u) undo.push((u = { f: t.to, uids: [], to: IN }));
    u.uids.push(m.uid);
  }
  return { n: todo.size, undo };
}
const arrived = m => { sortMail(rules, [m]); changed(); };

// Notes: Sam's, each with the message it would be in (src/notes.ts).
let noteUid = 40;
const jot = (ago, title, text) => ({ id: `sample-note-${++noteUid}`, uid: noteUid, rev: "", title, text, date: at(ago) });
const binned = [];
let jotted = [
  jot(2 * HOUR, "Harvest Table, for the printer", "Ben needs by Thursday:\n- cover at 300 dpi, with 3 mm bleed\n- the spine at 14 mm, not 12\n- a final yes on the uncoated paper\n\nAsk about a second proof if the green still looks grey."),
  jot(1 * DAY + 3 * HOUR, "Things to say to Elena", "The new weights are lovely. The ampersand most of all.\nCould the italic lean a touch less in small sizes?\n\nhttps://rossi-type.example/specimen"),
  jot(3 * DAY, "", "Milk, lemons, the good bread\nStamps\nSomething for Theo's birthday"),
  jot(6 * DAY, "Books people keep mentioning", "The Shape of Content\nIn Praise of Shadows\nThinking with Type, again"),
  jot(16 * DAY, "Studio", "Wifi: ask Priya\nRecycling goes out on Tuesday\nThe left window sticks, lift it first"),
];
function notesRoute(path, b) {
  if (!path) return { list: jotted };
  const i = jotted.findIndex(n => n.uid == b.uid && n.id == b.id);
  if (path == "save") {
    const n = { id: b.id, uid: ++noteUid, rev: b.rev, title: b.title, text: b.text, date: new Date().toISOString() };
    if (i >= 0) jotted.splice(i, 1);
    jotted = [n, ...jotted];
    return { ...n, copy: false };
  }
  if (path == "remove") { const [n] = i >= 0 ? jotted.splice(i, 1) : []; if (n) binned.push(n); return { ok: true, back: n && { uid: n.uid, mid: n.id } }; }
  const n = binned.find(n => n.uid == b.uid); if (!n) throw fail(404, "It isn't in Trash any more");
  binned.splice(binned.indexOf(n), 1); jotted = [n, ...jotted];
  return { ok: true, uid: n.uid };
}

async function route(url, init) {
  const p = url.searchParams, path = url.pathname, post = (init.method || "GET").toUpperCase() == "POST";
  const body = !post ? {} : init.body instanceof FormData ? init.body : JSON.parse(init.body || "{}");
  if (path == "/api/auth") return { signedIn: true, passkeys: false };
  if (path == "/api/accounts") return { list: [{ a: 0, name: ME.name, email: ME.address, unseen: unseen(IN) }], google: true, keepOutOfSpam };
  if (path == "/api/accounts/add" || path == "/api/google/start" || path == "/api/google/setup") throw fail(400, "This is a sample mailbox. In your own minimail, the account opens right away.");
  if (path == "/api/spam") return { ok: true, keep: (keepOutOfSpam = !!body.keep) };
  if (path == "/api/folders") return { identities: IDS, limit: 20 * 1048576, local: true, calendar: true, list: folders.map(x => ({ ...x, unseen: unseen(x.path), total: all.filter(m => m.f == x.path).length })) };
  if (path == "/api/threads") return threads(p.get("f") || IN, p.get("q") || "", Number(p.get("n")) || 100);
  if (path == "/api/inbox") return {};
  if (path == "/api/msg") return message(p.get("f"), p.get("uid"));
  if (path == "/api/msgs") return { list: (body.items || []).map(i => find(i.f, i.uid)).filter(Boolean).map(shape) };
  if (path == "/api/person") return person(p.get("address") || "");
  if (path == "/api/contacts") return PEOPLE.map(who);
  if (path == "/api/act") return act(body.items || [], body.act, body.to);
  if (path == "/api/readall") { for (const m of all) if (m.f == body.f) m.seen = true; return { ok: true }; }
  if (path == "/api/draft") return saveDraft(JSON.parse(String(body.get("json") || "{}")), body.getAll("file").filter(x => typeof x != "string"));
  if (path == "/api/send") return send(body);
  if (path == "/api/discard") { const m = find(DRAFTS, body.uid); if (m) { all.splice(all.indexOf(m), 1); scheduled.delete(m.mid); } return { ok: true }; }
  if (path == "/api/schedule") { scheduled.set(body.mid, Number(body.at)); return { ok: true, at: Number(body.at) }; }
  if (path == "/api/schedule/cancel") { scheduled.delete(body.mid); return { ok: true }; }
  if (path == "/api/snooze") {
    for (const i of body.items || []) { const m = find(i.f, i.uid); if (m) { until.set(m.mid, Number(body.until)); move(m, SNOOZED); } }
    return { ok: true, until: Number(body.until) };
  }
  if (path == "/api/unsnooze") {
    for (const i of body.items || []) { const m = find(i.f, i.uid); if (m) { until.delete(m.mid); move(m, IN); m.seen = false; } }
    return { ok: true };
  }
  if (path == "/api/rules" && !post) return { list: rules };
  if (path == "/api/rules") {
    const rule = checkRule(body.rule), own = rules.findIndex(r => r.id == rule.id), same = rules.findIndex(r => saidOnce(r.q) == saidOnce(rule.q));
    if (own >= 0 && same >= 0 && same != own) throw fail(400, "Another rule already looks for this mail");
    const i = own >= 0 ? own : same, was = rules[i];
    if (was) { rule.id = was.id; rules[i] = rule; } else rules.splice(body.at ?? rules.length, 0, rule);
    return { rule, was, list: rules, ...(body.existing && sortMail([rule])) };
  }
  if (path == "/api/rules/test") {
    const found = inboxMatching(p.get("q") || "").sort((a, b) => b.date.localeCompare(a.date));
    return { n: found.length, some: found.slice(0, 20).map(({ uid, from, subject, date }) => ({ uid, from, subject, date })) };
  }
  if (path == "/api/rules/remove") {
    const at = rules.findIndex(r => r.id == body.id), [rule] = at >= 0 ? rules.splice(at, 1) : [];
    return { list: rules, rule, at };
  }
  if (path.startsWith("/api/calendar")) return calendarRoute(path.slice(13), p, body);
  if (path.startsWith("/api/notes")) return notesRoute(path.slice(11), body);
  if (path == "/api/rsvp") return rsvp(body);
  if (path == "/api/unsubscribe") return { ok: true };
  if (path == "/api/logout") return { ok: true, local: true };
  if (path.startsWith("/api/push")) throw fail(400, "Notifications aren't part of the sample");
  throw fail(404, "Not found");
}
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input == "string" ? input : input.url, location.href);
  const places = url.hostname == "photon.komoot.io";
  if (!places && (url.origin != location.origin || !url.pathname.startsWith("/api/"))) return realFetch(input, init);
  await wait(30 + Math.random() * 60); // about as quick as minimail on a good day
  let status = 200, out;
  try { out = places ? photon(url.searchParams.get("q")) : await route(url, init); } catch (e) { status = e.status || 500; out = { error: e.message }; }
  return new Response(JSON.stringify(out ?? {}), { status, headers: { "Content-Type": "application/json" } });
};

// Live updates: the page keeps a socket open, and hears "changed" when new mail comes in.
const sockets = new Set();
const changed = () => { for (const s of sockets) s.onmessage?.({ data: JSON.stringify({ type: "changed", a: 0, kind: "exists" }) }); };
replace(window, "WebSocket", class {
  constructor() { this.readyState = 0; sockets.add(this); setTimeout(() => { if (this.readyState) return; this.readyState = 1; this.onopen?.({}); }, 40); }
  send() {}
  close() { if (this.readyState == 3) return; this.readyState = 3; sockets.delete(this); this.onclose?.({}); }
});

// ---- attachments and the original message: made here, never asked of the server ----
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
function attachment(href) {
  const u = new URL(href, location.href), m = find(u.searchParams.get("f"), u.searchParams.get("uid")), a = m?.attachments[Number(u.searchParams.get("i"))];
  return a && (a.url ??= a.make().then(b => URL.createObjectURL(b)));
}
function swap(el) {
  const name = el.tagName == "IMG" ? "src" : "href", v = el.getAttribute(name);
  if (!v?.startsWith("/api/att?")) return;
  const url = attachment(v);
  el.setAttribute(name, el.tagName == "IMG" ? BLANK : "#");
  if (el.hasAttribute("download")) el.download = el.title;
  url?.then(x => el.setAttribute(name, x));
}
new MutationObserver(() => document.querySelectorAll('img[src^="/api/att?"], a[href^="/api/att?"]').forEach(swap))
  .observe(document.documentElement, { childList: true, subtree: true });
function source(m) {
  const list = a => a.map(x => (x.name ? `${x.name} <${x.address}>` : x.address)).join(", "), ab = m.about || {};
  const auth = ab.spf ? [`Authentication-Results: mx.sample.minimail; spf=${ab.spf} smtp.mailfrom=${ab.mailedBy || ""}`, ab.signedBy?.length ? `; dkim=pass header.d=${ab.signedBy[0]}` : "", ab.dmarc ? `; dmarc=${ab.dmarc}` : ""].join("") + "\n" : "";
  return `${auth}From: ${list([m.from])}\nTo: ${list(m.to)}\n${m.cc.length ? `Cc: ${list(m.cc)}\n` : ""}Subject: ${m.subject}\nDate: ${new Date(m.date).toUTCString()}\nMessage-ID: ${m.mid}\n`
    + `${m.irt ? `In-Reply-To: ${m.irt}\n` : ""}MIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\nX-Note: This message is part of minimail's sample mailbox.\n\n${m.text}\n`;
}
const realOpen = window.open.bind(window);
window.open = (url, ...rest) => {
  if (!String(url).startsWith("/api/raw?")) return realOpen(url, ...rest);
  const u = new URL(url, location.href), m = find(u.searchParams.get("f"), u.searchParams.get("uid"));
  return m && realOpen(URL.createObjectURL(new Blob([source(m)], { type: "text/plain;charset=utf-8" })), ...rest);
};

// ---- the home page around the frame: it says when the sample is on screen, and can ask for a short tour ----
const home = window.parent != window ? window.parent : null;
const say = msg => home?.postMessage({ minimail: msg }, location.origin);
// The page never scrolls itself (only its lists and the reader do), so a wheel over the frame would stop the home page
// from scrolling. What nothing here can scroll any further goes on to the home page.
if (home) addEventListener("wheel", e => {
  if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  const dy = e.deltaY * (e.deltaMode == 1 ? 16 : e.deltaMode == 2 ? innerHeight : 1);
  for (let el = e.target instanceof Element ? e.target : null; el && el != document.body; el = el.parentElement) {
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
    if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return;
  }
  home.scrollBy({ top: dy, behavior: "instant" });
}, { passive: true });
let arrival = 0;
addEventListener("message", e => {
  if (e.origin != location.origin || e.source != home || typeof e.data?.minimail != "string") return;
  if (e.data.minimail == "visible" && !arrival) arrival = setTimeout(arrive, 20000);
  if (e.data.minimail == "tour") tour(e.data.step);
});
// While you're looking, a new message comes in, as it would with IMAP IDLE.
function arrive() {
  arrived(mail({ f: IN, from: who(P.theo), date: new Date().toISOString(), subject: "Cake for Saturday?", seen: false,
    text: "Hi Sam,\n\nNora says you found us a table, thank you! Could I bring a cake? It's Mum's birthday on Sunday and I'd love to surprise her.\n\nTheo" }));
  say("arrived");
}

// The tour: the same keys and clicks you would use, one step at a time.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let run = 0;
const press = (k, o = {}, el = document.activeElement?.matches?.("input, textarea, select") ? document.body : document.activeElement || document.body) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
async function typeInto(el, text, me) {
  el.focus({ preventScroll: true });
  for (const ch of text) { if (me != run) return; el.value += ch; el.dispatchEvent(new Event("input", { bubbles: true })); await wait(38 + Math.random() * 40); }
}
const floating = () => !!$(":is(#menu, #card, #when, #viewer, #settings, #ruleform, .dialog):not([hidden])");
let ownDraft = false;
async function calm() {
  if (!$("#compose").hidden) { ownDraft ? $("#discard").click() : press("Escape", {}, document.body); ownDraft = false; await wait(80); }
  for (let i = 0; i < 4 && floating(); i++) { press("Escape", {}, document.body); await wait(60); }
  if ($(".listpane").classList.contains("searching") || $("#q").value) { press("Escape", {}, $("#q")); await wait(120); }
  if (document.body.classList.contains("drawer")) { $("#scrim").click(); await wait(220); }
}
async function folder(path) {
  if ($("#folders .folder.on")?.dataset.f == path) return;
  $(`#folders [data-f="${CSS.escape(path)}"]`)?.click();
  for (let i = 0; i < 30 && !$("#list .item"); i++) await wait(50);
  await wait(150);
}
async function openThread(subject) {
  const row = $$("#list .item").find(r => r.querySelector(".subj")?.textContent.includes(subject));
  if (!row) return false;
  row.click(); await wait(450);
  return true;
}
const TOUR = {
  async read() { await folder(IN); await openThread("Saturday lunch"); },
  async archive(me) {
    await folder(IN);
    if (!(await openThread("Spare keys")) && !(await openThread("Your hold is ready"))) await openThread("Bike for sale?");
    await wait(700); if (me == run) press("e", {}, document.body);
  },
  async search(me) {
    await folder(IN); press("/", {}, document.body); await wait(150);
    const q = $("#q"); q.value = ""; await typeInto(q, "from:ben has:attachment", me);
    if (me == run) { await wait(250); q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }
  },
  async write(me) {
    press("c", {}, document.body); ownDraft = true; await wait(250);
    const f = $("#compose");
    await typeInto(f.to, "Nora Ellis <nora.ellis@example.com>", me); await wait(120);
    await typeInto(f.subject, "Saturday", me); await wait(120);
    f.text.setSelectionRange(0, 0); f.text.value = f.text.value.replace(/^\n+/, "");
    const sig = f.text.value; f.text.value = "";
    await typeInto(f.text, "Can't wait! I'll bring the cake.\n\n", me);
    if (me != run) return;
    f.text.value += sig; f.text.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(500); if (me == run) $("#later").click();
  },
  async rule(me) { // from the conversation's menu, where you'd make one
    await folder(IN);
    if (!(await openThread("No. 48")) && !(await openThread("Your parcel"))) return;
    $$("#reader [data-cmd=threadmenu]").find(b => b.offsetParent)?.click(); await wait(700);
    if (me == run) $$("#menu button").find(b => b.textContent.startsWith("Rule for mail like this"))?.click();
  },
  async snooze(me) { await folder(IN); if (await openThread("Your hold is ready") || await openThread("Invoice")) { await wait(400); if (me == run) press("b", {}, document.body); } },
  async calendar(me) { // an invitation, accepted, and the day it's on
    await folder(IN);
    if (!(await openThread("Spring issue review")) && !(await openThread("Invitation"))) return press("g", {}, document.body), press("c", {}, document.body);
    await wait(500); if (me == run) $("#reader [data-rsvp=accept]")?.click();
    await wait(900); if (me == run) $("#reader [data-day]")?.click();
  },
  async sender(me) {
    await folder(JUNK);
    if (!(await openThread("Your account has been limited"))) { await folder(IN); await openThread("No. 48"); }
    await wait(500); if (me == run) $$("#reader .m:not(.folded) [data-who=from]").at(-1)?.click();
  },
  async palette(me) { press("k", { metaKey: true }, document.body); await wait(200); if (me == run) await typeInto($("#pq"), "snooze", me); },
  async keys() { press("?", {}, document.body); },
};
async function tour(step) {
  const me = ++run;
  if (!TOUR[step]) return;
  await calm();
  if (me == run) await TOUR[step](me);
}

// Ready once the list is on screen.
(async () => {
  for (let i = 0; i < 200 && !document.querySelector("#list .item"); i++) await wait(50);
  // On the home page, with room for the reader, the newest conversation is open to begin with.
  if (home && !matchMedia("(max-width: 700px)").matches) document.querySelector("#list .item")?.click();
  say("ready");
})();
