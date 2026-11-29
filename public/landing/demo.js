// Older installations used the homepage as their launch URL.
if (location.pathname === "/" && (matchMedia("(display-mode: standalone)").matches || navigator.standalone)) {
  location.replace("/app");
}

// All demo messages and edits live in this page. Opening the tour needs no mailbox connection.
const mail = [
  { id: "lunch", folder: "inbox", from: "Nora Ellis", time: "10:42", subject: "Saturday lunch",
    body: ["Hi Sam,", "I booked the table by the window at Mabel’s for 12:30. They can fit all six of us.", "See you Saturday,\nNora"],
    earlier: "Could you book a table for six? My sister is coming along." },
  { id: "proofs", folder: "inbox", from: "Ben Carter", time: "09:18", subject: "Print proofs",
    body: ["Morning Sam,", "The proofs are on your desk. Have a look at the photo on page eight before I send them back to the printer.", "Ben"] },
  { id: "book", folder: "inbox", from: "West End Library", time: "Yesterday", subject: "Your hold is ready",
    body: ["Hi Sam,", "The Summer Book is ready to collect. We’ll keep it at the front desk until Friday.", "West End Library"] },
  { id: "keys", folder: "inbox", from: "June Park", time: "Yesterday", subject: "Spare keys",
    body: ["Sam,", "I left the spare keys in the blue bowl by the door. Thanks for watering the plants while I’m away.", "June"] },
  { id: "cover", folder: "sent", from: "You", to: "Ben Carter", time: "Yesterday", subject: "Cover paper",
    body: ["Hi Ben,", "Let’s go with the uncoated stock for the cover. Could you ask for a proof before the full run?", "Sam"] },
  { id: "pickup", folder: "archive", from: "North Street Press", time: "Wed", subject: "Pickup receipt",
    body: ["Hi Sam,", "We’ve marked the two boxes of posters as collected. Thanks for picking them up.", "North Street Press"] },
];
const folders = { inbox: "Inbox", sent: "Sent", archive: "Archive" };
const $ = selector => document.querySelector(selector);
const panel = $("#mail-window");
const search = $("#demo-search");
const rows = $("#rows");
const message = $("#message");
const status = $("#demo-status");
const undo = $("#undo");
let folder = "inbox";
let selected = mail[0];
let archived = null;

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function visibleMail() {
  const term = search.value.trim().toLowerCase();
  return mail.filter(item => item.folder === folder && [item.from, item.to, item.subject, ...item.body, item.earlier]
    .join(" ").toLowerCase().includes(term));
}

function renderReader() {
  message.replaceChildren();
  $("#archive-button").hidden = !selected || folder !== "inbox";
  if (!selected) return;
  const heading = element("h3", selected.subject);
  heading.tabIndex = -1;
  const byline = element("div", "", "byline");
  byline.append(element("b", selected.from), element("small", "To " + (selected.to || "me") + " · " + selected.time));
  const letter = element("div", "", "letter");
  selected.body.forEach(paragraph => letter.append(element("p", paragraph)));
  message.append(heading);
  if (selected.earlier) {
    const earlier = element("details", "", "previous");
    earlier.append(element("summary", "You · earlier in this thread"), element("p", selected.earlier));
    message.append(earlier);
  }
  message.append(byline, letter);
}

function render() {
  const items = visibleMail();
  if (!items.includes(selected)) selected = items[0];
  $("#folder-title").textContent = folders[folder];
  $(".folder-count").textContent = mail.filter(item => item.folder === "inbox").length;
  for (const button of panel.querySelectorAll("[data-folder]")) {
    button.setAttribute("aria-pressed", String(button.dataset.folder === folder));
  }
  rows.replaceChildren();
  for (const item of items) {
    const row = element("button", "", "row");
    row.type = "button";
    row.dataset.id = item.id;
    row.setAttribute("aria-current", String(item === selected));
    row.append(element("b", item.from), element("small", item.time), element("span", item.subject));
    rows.append(row);
  }
  if (!items.length) rows.append(element("p", search.value ? "No matching threads." : "This folder is empty.", "empty"));
  renderReader();
}

function openMessage(item) {
  selected = item;
  render();
  panel.dataset.view = "reader";
  if (matchMedia("(max-width: 650px)").matches) $("#message h3").focus({ preventScroll: true });
  else rows.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
}

function changeFolder(name) {
  folder = name;
  search.value = "";
  search.hidden = true;
  $("#search-toggle").setAttribute("aria-expanded", "false");
  panel.dataset.view = "list";
  render();
}

function archive() {
  if (!selected || folder !== "inbox") return;
  archived = selected;
  archived.folder = "archive";
  status.textContent = "Archived “" + archived.subject + "”.";
  undo.hidden = false;
  panel.dataset.view = "list";
  render();
  (rows.querySelector('[aria-current="true"]') || $("#search-toggle")).focus({ preventScroll: true });
}

function restore() {
  if (!archived) return;
  archived.folder = "inbox";
  selected = archived;
  archived = null;
  changeFolder("inbox");
  status.textContent = "Thread moved back to Inbox.";
  undo.hidden = true;
  rows.querySelector('[aria-current="true"]').focus({ preventScroll: true });
}

for (const button of panel.querySelectorAll("[data-folder]")) {
  button.onclick = () => changeFolder(button.dataset.folder);
}
rows.onclick = event => {
  const row = event.target.closest("[data-id]");
  if (row) openMessage(mail.find(item => item.id === row.dataset.id));
};
$("#back-list").onclick = () => {
  panel.dataset.view = "list";
  rows.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
};
$("#search-toggle").onclick = () => {
  search.hidden = !search.hidden;
  $("#search-toggle").setAttribute("aria-expanded", String(!search.hidden));
  if (search.hidden) { search.value = ""; render(); }
  else search.focus();
};
search.oninput = render;
$("#archive-button").onclick = archive;
undo.onclick = restore;

$("#demo").onkeydown = event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.target === search) {
    if (event.key === "Escape") { $("#search-toggle").click(); $("#search-toggle").focus(); }
    return;
  }
  if (!["j", "k", "e", "z", "/"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "e") return archive();
  if (event.key === "z") return restore();
  if (event.key === "/") {
    panel.dataset.view = "list";
    if (search.hidden) $("#search-toggle").click();
    else search.focus();
    return;
  }
  const items = visibleMail();
  if (items.length) openMessage(items[(items.indexOf(selected) + (event.key === "j" ? 1 : -1) + items.length) % items.length]);
};
render();
panel.hidden = false;
