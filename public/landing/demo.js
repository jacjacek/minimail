// Older installations used the homepage as their launch URL.
if (location.pathname === "/" && (matchMedia("(display-mode: standalone)").matches || navigator.standalone)) {
  location.replace("/app");
}

// All demo messages and edits live in this page. Opening the tour needs no mailbox connection.
const mail = [
  { id: "papier", folder: "inbox", from: "Ola ze Studia Forma", time: "10:42", subject: "Papier na nowe wydanie",
    body: ["Cześć!", "Przyszły próbki z drukarni. Ten lekko kremowy papier świetnie pasuje do naszych ilustracji. Zostawiam Ci komplet na stole przy oknie.", "Do zobaczenia!\nOla"],
    earlier: "Masz już próbki do nowego wydania? Chętnie zobaczę, jak wychodzi na nich kobalt." },
  { id: "kawa", folder: "inbox", from: "Michał Nowak", time: "09:18", subject: "Kawa po drodze?",
    body: ["Hej,", "Będę jutro rano na Powiślu. Masz chwilę na kawę w tej małej księgarni przy stacji?", "Michał"] },
  { id: "list", folder: "inbox", from: "Listy z pracowni", time: "Wczoraj", subject: "Zapiski z końca tygodnia",
    body: ["Dzień dobry z pracowni,", "W piątek wyjęliśmy z prasy pierwsze odbitki. Jeszcze schną, ale w sobotę będzie można je obejrzeć przy otwartych drzwiach.", "Zespół pracowni"] },
  { id: "spacer", folder: "inbox", from: "Lena Wolska", time: "Wczoraj", subject: "Spacer nad Wisłą",
    body: ["Cześć,", "Spotkajmy się pod mostem o dziesiątej. Zabieram aparat i notes, a trasę wybierzemy na miejscu.", "Lena"] },
  { id: "proba", folder: "sent", from: "Ty", to: "Ola ze Studia Forma", time: "Wczoraj", subject: "Próbny druk okładki",
    body: ["Olu,", "Okładka jest już gotowa do próbnego druku. Sprawdźmy jeszcze, jak wygląda na kremowym papierze.", "Dzięki!"] },
  { id: "odbior", folder: "archive", from: "Drukarnia Nad Rzeką", time: "Śr.", subject: "Odbiór poprzedniego nakładu",
    body: ["Dzień dobry,", "Poprzedni nakład został odebrany w komplecie. Dziękujemy za wspólną pracę nad tym wydaniem.", "Zespół drukarni"] },
];
const folders = { inbox: "Odebrane", sent: "Wysłane", archive: "Archiwum" };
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
  const term = search.value.trim().toLocaleLowerCase("pl");
  return mail.filter(item => item.folder === folder && [item.from, item.to, item.subject, ...item.body, item.earlier]
    .join(" ").toLocaleLowerCase("pl").includes(term));
}

function renderReader() {
  message.replaceChildren();
  $("#archive-button").hidden = !selected || folder !== "inbox";
  if (!selected) return;
  const heading = element("h3", selected.subject);
  heading.tabIndex = -1;
  const byline = element("div", "", "byline");
  const initials = selected.from.split(" ").slice(0, 2).map(word => word[0]).join("");
  const avatar = element("span", initials, "avatar");
  avatar.setAttribute("aria-hidden", "true");
  const author = element("div", "");
  author.append(element("b", selected.from), element("small", "Do: " + (selected.to || "mnie") + " · " + selected.time));
  byline.append(avatar, author);
  const letter = element("div", "", "letter");
  selected.body.forEach(paragraph => letter.append(element("p", paragraph)));
  message.append(heading);
  if (selected.earlier) {
    const earlier = element("details", "", "previous");
    earlier.append(element("summary", "Ty · wcześniejsza wiadomość"), element("p", selected.earlier));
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
  if (!items.length) rows.append(element("p", search.value ? "Brak pasujących rozmów." : "Ten folder jest pusty.", "empty"));
  renderReader();
}

function openMessage(item, focusReader) {
  selected = item;
  render();
  panel.dataset.view = "reader";
  if (focusReader && matchMedia("(max-width: 650px)").matches) $("#message h3").focus({ preventScroll: true });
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
  status.textContent = "Przeniesiono do archiwum: " + archived.subject + ".";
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
  status.textContent = "Przywrócono rozmowę do odebranych.";
  undo.hidden = true;
  rows.querySelector('[aria-current="true"]').focus({ preventScroll: true });
}

for (const button of panel.querySelectorAll("[data-folder]")) {
  button.onclick = () => changeFolder(button.dataset.folder);
}
rows.onclick = event => {
  const row = event.target.closest("[data-id]");
  if (row) openMessage(mail.find(item => item.id === row.dataset.id), true);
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
  if (items.length) openMessage(items[(items.indexOf(selected) + (event.key === "j" ? 1 : -1) + items.length) % items.length], true);
};
render();
panel.hidden = false;
