// Rules: new mail in the Inbox goes where you say, as it lands (the server runs them: src/rules.ts). Rules is a place
// below the folders, shown where the list is: each rule in words, opening in a form to change or delete it. A new one is
// made in the same form, over whatever you were looking at: from "New rule", or filled in, from a conversation's menu
// ("Rule for mail like this…") or a search ("Rule for this search…"). Nothing happens until you save it, and it can be
// undone. To the server a rule is a search; the form shows it as fields (lib.js: ruleFields).
import { closeMenus, cover, fname, folders, ghosts, goTo, I, menu, offerUndo, putBack, sorted, spot, starsOn, toast } from "./app.js";
import { $, esc, q$, ruleFields, ruleName, ruleQuery, who } from "./lib.js";
import { acct, api } from "./net.js";

let rules = null, failed = ""; // the open account's, once asked for; why they couldn't be read
const TO = { archive: "Archive", spam: "Spam", trash: "Trash" }; // where a rule can put mail, besides your own folders
const DID = { archive: "archived", spam: "marked as spam", trash: "deleted" };
const own = () => folders.filter(x => !x.use);
const messages = n => (n == 1 ? "1 message" : `${n} messages`);
const same = q => rules?.find(r => ruleName(r.q).toLowerCase() == ruleName(q).toLowerCase());
const did = r => (r.act == "move" ? `moved to ${fname(r.to)}` : DID[r.act] || (r.read ? "marked as read" : "starred"));
function says(r) {
  const to = r.act == "move" ? `Move to ${fname(r.to)}${folders.some(x => x.path == r.to) ? "" : " (there's no such folder)"}` : TO[r.act];
  const s = [to, r.read && "mark as read", r.star && "star"].filter(Boolean).join(", ");
  return s[0].toUpperCase() + s.slice(1);
}

// ---- the place: every rule there is ----
export function forgetRules() { rules = null; }
export async function showRules() {
  goTo("rules"); failed = ""; draw();
  await loadRules(); draw();
}
async function loadRules() {
  const a = acct;
  try { const { list } = await api("/api/rules"); if (a == acct) { rules = list; failed = ""; } } catch (e) { if (a == acct) failed = e.message; }
}
function draw() {
  if (spot != "rules") return;
  const row = r => `<button class="rule" data-r="${esc(r.id)}">${I[r.act == "move" ? "folder" : r.act || (r.read ? "mail" : "star")]}<span><b>${esc(ruleName(r.q))}</b><span>${esc(says(r))}</span></span></button>`;
  $("#list").innerHTML = '<div class="cbar rbar"><b>Rules</b></div>' + (!rules ? (failed ? `<p class="quiet err">${esc(failed)}</p>` : ghosts)
    : rules.map(row).join("") || '<p class="quiet">No rules yet.<br>A rule puts new mail where you want it, the moment it lands.</p>');
}
export function ruleClick(e) {
  const b = e.target.closest("[data-r]"), r = b && rules?.find(x => x.id == b.dataset.r);
  if (r) edit({ rule: r, q: r.q });
}

// ---- the form ----
const dlg = $("#ruledlg"), el = dlg.elements, FIELDS = ["from", "to", "subject", "rest"];
let editing = null; // what the form is open on: { rule: the one being changed (none: a new one), q, id: a new one's, was: the form as it opened }
const asked = () => ruleQuery(Object.fromEntries(FIELDS.map(k => [k, el[k].value])));
const state = () => JSON.stringify([asked(), el.act.value, el.read.checked, el.star.checked]);
const status = (t, err) => { const s = dlg.querySelector("footer [role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
export const typingRule = () => !dlg.hidden && state() != editing.was; // app.js: a click beside the form doesn't lose it

export async function newRule(q = "") {
  const e = edit({ q });
  await loadRules(); draw();
  const r = q && same(q); // there's one for this mail already: that one, unless you've begun
  if (r && editing == e && !dlg.hidden && !typingRule()) edit({ rule: r, q: r.q });
}
function edit(e) {
  closeMenus();
  // A new one's id is its own from the start: saved again (the answer got lost on the way), it's still the same rule.
  editing = { ...e, id: e.rule?.id || crypto.randomUUID?.() };
  const r = e.rule || { act: "archive", read: true }, x = ruleFields(e.q), gone = r.act == "move" && !own().some(o => o.path == r.to);
  for (const k of FIELDS) el[k].value = x[k];
  const option = (v, label) => `<option value="${esc(v)}">${esc(label)}</option>`, mine = own().map(o => option("move:" + o.path, fname(o.path))).join("");
  el.act.innerHTML = option("", "Inbox (stays there)") + Object.entries(TO).map(([v, label]) => option(v, label)).join("")
    + (gone ? option("move:" + r.to, `${fname(r.to)} (there's no such folder)`) : "") + (mine && `<optgroup label="Folders">${mine}</optgroup>`);
  el.act.value = r.act == "move" ? "move:" + r.to : r.act || "";
  el.read.checked = !!r.read; el.star.checked = !!r.star; el.existing.checked = true;
  $("#rstar").hidden = !starsOn() && !r.star;
  $("#rtitle").textContent = e.rule ? "Edit rule" : "New rule"; $("#rdrop").hidden = !e.rule;
  el.save.textContent = e.rule ? "Save" : "Add rule"; busy(false); status("");
  editing.was = state();
  dlg.hidden = false; dlg.scrollTop = 0; cover(true); menu.back = document.activeElement;
  (e.q ? el.act : el.from).focus();
  look();
  return editing;
}
const busy = on => { el.save.disabled = $("#rdrop").disabled = on; };

// What it would find in the Inbox now, a moment after you stop typing: how many, to sort along with new mail or not,
// and the newest few, to see that it's the mail you mean.
let looked = "", found = null;
async function look() {
  const q = looked = asked(), e = editing, hint = $("#rhint"), now = $("#rnow");
  found = null; $("#rsome").innerHTML = ""; now.hidden = true; hint.hidden = false;
  hint.textContent = q ? "Looking in the Inbox…" : "Fill in one or more. Mail has to match them all.";
  if (!q) return;
  let d; try { d = await api(`/api/rules/test?${q$({ q })}`); } catch (err) { d = { failed: err.message }; }
  if (looked != q || editing != e) return;
  found = d; hint.hidden = d.n > 0; now.hidden = !d.n;
  hint.textContent = d.failed || "Nothing like it in the Inbox now. It waits for new mail.";
  now.querySelector("span").textContent = d.n == 1 ? "Also the one in the Inbox now" : `Also the ${d.n} in the Inbox now`;
  $("#rsome").innerHTML = (d.some || []).map(m => `<div><b>${esc(who(m.from))}</b> ${esc(m.subject || "(no subject)")}</div>`).join("") + (d.n > 3 ? `<div>and ${d.n - 3} more</div>` : "");
}
for (const k of FIELDS) el[k].oninput = () => {
  if (asked() == looked) return;
  looked = found = null; status(""); clearTimeout(look.t);
  look.t = setTimeout(() => {
    if (dlg.hidden) return;
    look();
    const r = same(asked()); if (r && r.id != editing.id) status(editing.rule ? "Another rule looks for this mail already" : "There's a rule for this mail. Adding this changes it.");
  }, 400);
};
// Archived mail is mail you chose not to see, so it's marked read too, unless you say otherwise.
el.act.onchange = () => { if (!editing.marked) el.read.checked = el.act.value == "archive"; status(""); };
el.read.onchange = () => { editing.marked = true; status(""); };
dlg.onkeydown = e => {
  if (e.key != "Enter" || !e.target.matches("input, select")) return;
  e.preventDefault(); // ↵ in a field goes on to what happens: a rule is saved with its button, or ⌘↵
  if (e.metaKey || e.ctrlKey) dlg.requestSubmit(); else if (FIELDS.includes(e.target.name)) el.act.focus();
};

// ---- saving: the rule, and with it the mail in the Inbox now if you left that on; Undo puts both back as they were ----
dlg.onsubmit = async ev => {
  ev.preventDefault();
  if (el.save.disabled) return;
  const e = editing, a = acct, [, act, to] = el.act.value.match(/^(\w*):?(.*)$/s), q = asked(), existing = el.existing.checked && found?.n !== 0;
  const rule = { id: e.id, q, act, to, read: el.read.checked, star: el.star.checked };
  if (!q) return el.from.focus(), status("Say which mail it's for", true);
  if (!act && !rule.read && !rule.star) return status("Pick what happens to this mail", true);
  busy(true); status(existing && found?.n ? `Sorting ${messages(found.n)}…` : "Saving…");
  try {
    const d = await api("/api/rules", { rule, existing });
    if (editing == e) closeMenus();
    if (a != acct) return;
    rules = d.list; draw();
    // What was there before: the rule you changed, or another one for the same mail (not this one, saved a moment ago).
    const was = e.rule || (d.was?.id != e.id && d.was);
    const undo = async () => {
      try {
        const { list } = await (was ? api("/api/rules", { rule: was }, { acct: a }) : api("/api/rules/remove", { id: d.rule.id }, { acct: a }));
        if (a == acct) { rules = list; draw(); }
        await putBack(d.undo || [], a);
        toast(was ? "The rule is as it was" : "The rule is gone");
      } catch (err) { toast(err.message, { err: true }); }
      if (a == acct && d.n) sorted();
    };
    const saved = e.rule ? "Rule saved" : "Rule added";
    offerUndo(d.failed ? `${saved}, but not done to the mail in the Inbox now: ${d.failed}` : d.n ? `${saved} · ${messages(d.n)} ${did(d.rule)}` : saved, undo);
    if (d.n) sorted();
  } catch (err) { editing == e && !dlg.hidden ? status(err.message, true) : toast(err.message, { err: true }); }
  finally { if (editing == e) busy(false); }
};
$("#rdrop").onclick = async () => {
  const e = editing, a = acct; busy(true); status("");
  try {
    const d = await api("/api/rules/remove", { id: e.rule.id });
    if (editing == e) closeMenus();
    if (a != acct) return;
    rules = d.list; draw();
    if (d.rule) offerUndo("Rule deleted", async () => {
      try { const { list } = await api("/api/rules", { rule: d.rule, at: d.at }, { acct: a }); if (a == acct) { rules = list; draw(); } toast("The rule is back"); }
      catch (err) { toast(err.message, { err: true }); }
    });
  } catch (err) { editing == e && !dlg.hidden ? status(err.message, true) : toast(err.message, { err: true }); }
  finally { if (editing == e) busy(false); }
};
