// Writing: every change is saved as a draft on the server, attachments upload as soon as you add them,
// and sending waits a few seconds so it can be undone. Drafts the server couldn't take wait in this browser.
import { fitNames, inDrafts, identities, isPhone, limit, load, loadFolders, offerUndo, pickTime, setUndo, toast } from "./app.js";
import { $, $$, attRefs, cycle, esc, fileName, full, q$, size, token, when } from "./lib.js";
import { acct, api, store } from "./net.js";

export const form = $("#compose");
let D = null, outbox = null;
const SEND_DELAY = 5000; // sending waits this long, so it can be undone
const FIELDS = ["from", "to", "cc", "bcc", "subject", "text"];
const status = (t, err) => { $("#status").textContent = t; $("#status").className = "grow" + (err ? " err" : ""); };
const fields = () => Object.fromEntries(FIELDS.map(k => [k, form[k].value]));
const refs = d => d.atts.map(({ f, uid, i }) => ({ f, uid, i }));
const payload = (d, snap) => ({ ...snap, draft: d.uid, mid: d.mid, inReplyTo: d.inReplyTo, references: d.references, atts: refs(d) });
export const signature = () => store.get("signature") || "";
export function write(p = {}) {
  if (D) closeCompose(true);
  D = p.resume || { key: p.key || crypto.randomUUID?.() || String(Math.random()), uid: p.draft || null, mid: p.mid || null, inReplyTo: p.inReplyTo || "", references: p.references || "",
    atts: p.atts || [], chain: Promise.resolve(), dirty: !!p.atts?.length, timer: 0, busy: 0, acct, scheduled: p.scheduled || 0 };
  $("#ctitle").textContent = p.title || (p.draft ? "Draft" : "New message");
  const sig = signature(), fresh = !p.draft && !p.resume && !p.nosig;
  $("[name=from]").innerHTML = identities.map(a => `<option value="${esc(a.address)}">${esc(full(a))}</option>`).join("");
  $("#fromrow").hidden = identities.length < 2;
  for (const k of FIELDS) form[k].value = p[k] || "";
  form.from.value = identities.some(a => a.address == p.from) ? p.from : identities[0]?.address || "";
  if (fresh && sig) form.text.value = `\n\n-- \n${sig}` + (p.text ? "\n" + p.text.replace(/^\n+/, "\n") : "");
  $("#ccrow").hidden = !p.cc; $("#bccrow").hidden = !p.bcc;
  form.hidden = false; status(p.status || (D.scheduled ? `Sends ${when(D.scheduled)}` : p.draft ? "Draft" : "")); $("#unschedule").hidden = !D.scheduled; renderAtts();
  if (isPhone() && history.state?.v != "compose") history.pushState({ v: "compose" }, "");
  const el = p.to ? form.text : form.to; el.focus(); el.setSelectionRange?.(0, 0); el.scrollTop = 0;
}
function save(d = D, files = [], snap = fields()) {
  clearTimeout(d.timer); d.dirty = false; d.busy++;
  if (d === D) status(files.length ? `Uploading ${files.length > 1 ? files.length + " files" : files[0].name}…` : "Saving…");
  return (d.chain = d.chain.then(async () => {
    const fd = new FormData();
    fd.append("json", JSON.stringify(payload(d, snap)));
    for (const file of files) fd.append("file", file, file.name);
    const r = await api("/api/draft", fd, { acct: d.acct });
    Object.assign(d, { uid: r.uid, mid: r.mid, atts: r.atts });
    forgetBackup(d);
    if (d === D) { status("Saved"); renderAtts(); }
    if (inDrafts()) load();
  }).catch(e => {
    if (!files.length) { d.dirty = true; backup(d, snap); } // keep a copy in this browser until the server takes it
    const msg = e.offline ? "Not saved: no connection. A copy is kept in this browser" : e.message;
    if (d === D) status(msg, true); else toast(msg, { err: true });
  }).finally(() => d.busy--));
}
function renderAtts() {
  const total = attSize(D);
  $("#catts").innerHTML = D.atts.map((a, i) => `<span class="chip" title="${esc(a.name)}">${fileName(a.name)}<span class="sz">${size(a.size || 0)}</span><button type="button" data-rm="${i}" aria-label="Remove ${esc(a.name)}" title="Remove">×</button></span>`).join("")
    + (total > limit ? `<span class="chip err">Over ${size(limit)}, too large to send</span>` : "");
  fitNames($("#catts"));
}
function addFiles(list) {
  const files = [...list]; if (!files.length || !D) return;
  const total = attSize(D) + files.reduce((s, x) => s + x.size, 0);
  if (total > limit) return status(`Attachments can be up to ${size(limit)} in total. These would come to ${size(total)}.`, true);
  save(D, files);
}
const isEmpty = (snap, d) => !["to", "cc", "bcc", "subject"].some(k => snap[k].trim()) && !snap.text.replace(`-- \n${signature()}`, "").trim() && !d.atts.length;
function hideCompose(stay) {
  if (!stay) sinkAway();
  form.hidden = true; D = null; closeSugg(); if (!stay && history.state?.v == "compose") history.back();
}
// When the composer closes (sent, kept as a draft, discarded), a copy of it slides down and fades, while the real one
// is already hidden: keys and the next message don't wait for it. (stay: another message opens in its place.)
function sinkAway() {
  if (form.hidden || !matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
  const g = form.cloneNode(true);
  g.classList.add("gone"); g.inert = true; g.setAttribute("aria-hidden", "true");
  form.after(g); g.querySelector("textarea").scrollTop = form.text.scrollTop;
  g.addEventListener("animationend", () => g.remove());
  setTimeout(() => g.remove(), 400); // in case the animation never runs
}
export function closeCompose(stay) { // the draft is kept
  if (!D) return;
  const d = D, snap = fields(); hideCompose(stay);
  if (isEmpty(snap, d)) return dropDraft(d);
  if (d.dirty || !d.uid) save(d, [], snap).then(() => !d.dirty && toast("Draft saved"));
  d.chain.then(() => {
    if (!d.uid) return;
    if (!inDrafts()) load(); // the conversation it answers shows it (in Drafts, save() does)
    loadFolders().catch(() => {}); // Drafts shows, if this is the first one
  });
}
function dropDraft(d, say) {
  clearTimeout(d.timer); forgetBackup(d);
  d.chain.then(() => d.uid && api("/api/discard", { uid: d.uid }, { acct: d.acct })).then(() => { if (say) toast("Discarded"); if (d.uid) { load(); loadFolders().catch(() => {}); } }).catch(e => toast(e.message, { err: true }));
}
form.addEventListener("input", e => {
  if (!D || e.target.type == "file") return;
  D.dirty = true; status(""); clearTimeout(D.timer); D.timer = setTimeout(() => D && save(), 2500);
});
// Why this can't go out yet, if it can't.
function unsendable(d, snap) {
  if (!snap.to.trim() && !snap.cc.trim() && !snap.bcc.trim()) return "Add a recipient";
  if (attSize(d) > limit) return `Attachments can be up to ${size(limit)} in total`;
}
const attSize = d => d.atts.reduce((s, a) => s + (a.size || 0), 0);
// Sending waits a few seconds, so it can be undone; the draft is on the server meanwhile.
form.onsubmit = e => {
  e.preventDefault();
  const d = D, snap = fields(), problem = unsendable(d, snap);
  if (problem) return status(problem, true);
  clearTimeout(d.timer);
  if (d.dirty || !d.uid) save(d, [], snap);
  hideCompose();
  const send = async () => {
    outbox = null; setUndo(null);
    try {
      await d.chain;
      if (d.scheduled) await api("/api/schedule/cancel", { mid: d.mid }, { acct: d.acct }).catch(() => {});
      await api("/api/send", payload(d, snap), { acct: d.acct }); forgetBackup(d); toast("Sent"); load(); loadFolders().catch(() => {}); }
    catch (err) { write({ resume: d, ...snap, title: "Not sent", status: err.message }); status(err.message, true); }
  };
  outbox = { d, snap, timer: setTimeout(send, SEND_DELAY) };
  offerUndo("Sending…", () => { clearTimeout(outbox?.timer); outbox = null; write({ resume: d, ...snap, title: "Draft" }); }, SEND_DELAY);
};
// Leaving the page: send what was waiting to go, keep unsaved changes in this browser.
addEventListener("pagehide", () => {
  if (outbox && !outbox.d.busy) { clearTimeout(outbox.timer); fetch("/api/send", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", "X-Account": String(outbox.d.acct || 0) }, body: JSON.stringify(payload(outbox.d, outbox.snap)) }); }
  if (D?.dirty) backup(D, fields());
});
$("#close").onclick = () => closeCompose();
$("#discard").onclick = () => { const d = D; hideCompose(); dropDraft(d, true); };
$("#showcc").onclick = () => { $("#ccrow").hidden = false; form.cc.focus(); };
$("#showbcc").onclick = () => { $("#bccrow").hidden = false; form.bcc.focus(); };
$("#files").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
$("#catts").onclick = e => {
  const b = e.target.closest("[data-rm]"); if (!b || !D) return;
  const d = D, i = Number(b.dataset.rm);
  d.chain = d.chain.then(() => { d.atts.splice(i, 1); renderAtts(); });
  save(d);
};
form.ondragover = e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); form.classList.add("drop"); } };
form.ondragleave = e => { if (!form.contains(e.relatedTarget)) form.classList.remove("drop"); };
form.ondrop = e => { e.preventDefault(); form.classList.remove("drop"); addFiles(e.dataTransfer.files); };
form.text.onpaste = e => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } };
export async function editDraft(m, scheduled) {
  if (D && D.mid && D.mid == m.mid) return form.text.focus(); // it's open already
  let b; try { b = await api(`/api/msg?${q$({ f: m.f, uid: m.uid })}`); } catch (e) { return toast(e.message, { err: true }); }
  const list = x => x.map(full).join(", ");
  write({
    draft: b.uid, mid: b.mid, from: b.from?.address, to: list(b.to), cc: list(b.cc), bcc: list(b.bcc), subject: b.subject, text: b.text,
    inReplyTo: b.inReplyTo, references: b.references.join(" "), atts: attRefs(b), scheduled,
  });
  D.dirty = false; // nothing changed yet
}

// Formatting typed as text (**bold**, [label](link), "- " lists); the server sends it as HTML too.
export function format(kind) {
  const ta = form.text, { selectionStart: s, selectionEnd: e, value: v } = ta, picked = v.slice(s, e);
  ta.focus();
  if (kind == "bold") { ta.setRangeText(`**${picked || "bold"}**`, s, e, "select"); ta.setSelectionRange(s + 2, s + 2 + (picked || "bold").length); }
  if (kind == "link") {
    const url = prompt("Link address", "https://"); if (!url || url == "https://") return;
    ta.setRangeText(`[${picked || url}](${url})`, s, e, "end");
  }
  if (kind == "list") {
    const a = v.lastIndexOf("\n", s - 1) + 1, z = v.indexOf("\n", e) < 0 ? v.length : v.indexOf("\n", e);
    const lines = v.slice(a, z).split("\n"), on = lines.every(l => /^- /.test(l));
    ta.setRangeText(lines.map(l => (on ? l.replace(/^- /, "") : "- " + l)).join("\n"), a, z, "end");
  }
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}
form.onclick = e => { const b = e.target.closest("[data-fmt]"); if (b) format(b.dataset.fmt); };

// Suggestions while you type (↓ ↑ to choose, ↵ or Tab to take it): people you write to and hear from, or what look finds.
// at: -1 when none is chosen yet, as the field is fine without.
let contacts = null, sugg = { list: [], at: 0, input: null };
const loadContacts = () => (contacts ??= api("/api/contacts").catch(() => ((contacts = null), [])));
const typed = input => token(input.value, input.selectionStart ?? input.value.length);
async function people(input) {
  const { text } = typed(input), s = text.toLowerCase(), have = input.value.toLowerCase(), all = await loadContacts();
  return s ? all.filter(c => (c.name + " " + c.address).toLowerCase().includes(s) && !have.includes(c.address.toLowerCase())).slice(0, 6) : [];
}
function addPerson(c, input) {
  const { start } = typed(input), end = input.selectionStart ?? input.value.length;
  const rest = input.value.slice(end).replace(/^[^,]*/, "");
  input.value = input.value.slice(0, start).replace(/\s*$/, start ? " " : "") + full(c) + ", " + rest.replace(/^,\s*/, "");
}
async function suggest(input, { look, at = 0, foot = "", ...how }) {
  const v = input.value, list = await look(input);
  if (input.value != v) return; // typed on: what's asked now answers
  if (!list.length || input !== document.activeElement) return closeSugg();
  sugg = { list, at, input, ...how };
  const box = $("#sugg"), r = input.getBoundingClientRect(), seen = visualViewport; // what a phone's keyboard leaves
  box.innerHTML = list.map((c, i) => `<button type="button" role="option" data-i="${i}" class="${i == at ? "on" : ""}">${esc(c.name || c.address)}${c.name ? `<small>${esc(c.address)}</small>` : ""}</button>`).join("") + foot;
  box.style.left = r.left + "px"; box.style.top = r.bottom + 4 + "px"; box.style.width = Math.max(260, r.width) + "px";
  box.style.maxHeight = Math.max(110, Math.min(240, seen.offsetTop + seen.height - r.bottom - 12)) + "px"; box.hidden = false;
}
function take(i) {
  const c = sugg.list[i], { input, pick } = sugg; if (!c || !input) return;
  pick(c, input);
  closeSugg(); input.focus();
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function closeSugg() { $("#sugg").hidden = true; sugg.input = null; }
export function suggestIn(input, how = { look: people, pick: addPerson }) {
  if (how.look == people) input.addEventListener("focus", loadContacts);
  input.addEventListener("input", e => { if (e.isTrusted) suggest(input, how); });
  input.addEventListener("blur", () => setTimeout(() => sugg.input === input && document.activeElement !== input && closeSugg(), 150));
  input.addEventListener("keydown", e => {
    if ($("#sugg").hidden || sugg.input !== input) return;
    if (e.key == "ArrowDown" || e.key == "ArrowUp") {
      e.preventDefault(); sugg.at = cycle(Math.max(sugg.at, e.key == "ArrowDown" ? -1 : 0), e.key == "ArrowDown" ? 1 : -1, sugg.list.length);
      $$("#sugg button").forEach((b, i) => b.classList.toggle("on", i == sugg.at));
    }
    if ((e.key == "Enter" || e.key == "Tab") && sugg.at >= 0) { e.preventDefault(); take(sugg.at); }
    if (e.key == "Escape") { e.stopPropagation(); closeSugg(); }
  });
}
for (const name of ["to", "cc", "bcc"]) suggestIn(form[name]);
$("#sugg").onpointerdown = e => e.preventDefault(); // keep the focus in the field
$("#sugg").onclick = e => { const b = e.target.closest("[data-i]"); if (b) take(Number(b.dataset.i)); };

// ---- drafts kept in this browser when the server couldn't take them ----
const backups = () => store.get("backups") || {};
function backup(d, snap) { const all = backups(); all[d.key] = { ...snap, key: d.key, draft: d.uid, mid: d.mid, inReplyTo: d.inReplyTo, references: d.references, atts: d.atts, at: Date.now() }; store.set("backups", all); }
function forgetBackup(d) { const all = backups(); if (all[d.key]) { delete all[d.key]; store.set("backups", all); } }
export function offerBackups() {
  const list = Object.values(backups()).sort((a, b) => b.at - a.at); if (!list.length) return;
  toast(list.length > 1 ? `${list.length} drafts weren't saved to the server` : "A draft wasn't saved to the server", {
    ms: 12000, action: { label: "Open", run: () => { write({ ...list[0], title: "Draft (kept in this browser)" }); D.dirty = true; save(); } },
  });
}

// ---- the on-screen keyboard: the composer follows the visible part of the screen ----
if (window.visualViewport) {
  const vv = visualViewport, root = document.documentElement.style;
  const fit = () => { root.setProperty("--vvh", vv.height + "px"); root.setProperty("--vvt", vv.offsetTop + "px"); };
  vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); fit();
}

// ---- send later: the draft stays in Drafts and minimail sends it at the chosen time, even with this page closed ----
$("#later").onclick = async () => {
  const d = D; if (!d) return;
  const problem = unsendable(d, fields());
  if (problem) return status(problem, true);
  const at = await pickTime($("#later"), "Send");
  if (!at || d !== D) return;
  status("Scheduling…");
  try {
    if (d.dirty || !d.uid) await save(d); else await d.chain;
    if (d.dirty || !d.mid) throw new Error($("#status").textContent || "Couldn't save the draft");
    await api("/api/schedule", { mid: d.mid, at }, { acct: d.acct });
    hideCompose(); toast(`Sends ${when(at)}`);
    if (inDrafts()) load();
  } catch (e) { status(e.message, true); }
};
$("#unschedule").onclick = async () => {
  const d = D; if (!d) return;
  try {
    await api("/api/schedule/cancel", { mid: d.mid }, { acct: d.acct });
    d.scheduled = 0; $("#unschedule").hidden = true; status("Won't be sent");
    if (inDrafts()) load();
  } catch (e) { status(e.message, true); }
};

