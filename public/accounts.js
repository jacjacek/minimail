// Accounts: the mailboxes minimail opens, listed in a dialog where you add another with its address and an app password.
// The server signs in with them first, and keeps them only if that works (src/app.ts: add), so nothing has to be set on
// the server and nothing restarts. The accounts that are set there are listed too, but only changed there.
import { accounts, closeMenus, cover, identities, loadAccounts, menu, switchAcct, toast } from "./app.js";
import { $, esc } from "./lib.js";
import { acct, api } from "./net.js";

const dlg = $("#accdlg"), el = dlg.elements;
const GMAIL = /@(gmail|googlemail)\.com$/i, ICLOUD = /@(icloud|me|mac)\.com$/i, WHOLE = /@[^\s@]+\.[a-z]{2,}$/i;
const link = (to, text) => `<a href="${esc(to)}" target="_blank" rel="noreferrer">${text}</a>`;
const status = (t, err) => { const s = dlg.querySelector("footer [role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
const typed = () => el.email.value.trim();
const added = () => accounts.find(x => x.added && x.email.toLowerCase() == typed().toLowerCase()); // there already: it gets a new password
let asking = null; // the account you're being asked about removing
export const typingAccount = () => !dlg.hidden && !!(typed() || el.password.value); // app.js: a click beside the form doesn't lose it

export function showAccounts() {
  closeMenus();
  for (const k of ["email", "password", "imap", "smtp"]) el[k].value = "";
  el.name.value = identities[0]?.name || "";
  asking = null; status(""); busy(false); listAccounts(); fit(true);
  dlg.hidden = false; dlg.scrollTop = 0; cover(true); menu.back = document.activeElement;
  el.email.focus();
  loadAccounts();
}
export function listAccounts() { // again whenever they change, here or on another device
  $("#alist").innerHTML = accounts.map(x => x.a == asking
    ? `<div class="ask"><p>Remove ${esc(x.email)}? minimail forgets its password and its rules. The mail itself stays where it is: what you snoozed goes back to the Inbox, and a draft that was to go out later stays a draft.</p><button type="button" data-do="keep">Keep</button><button type="button" data-do="remove">Remove</button></div>`
    : `<div><span>${esc(x.email)}</span>${x.added ? `<button type="button" data-do="renew" data-a="${x.a}">New password</button><button type="button" data-do="ask" data-a="${x.a}">Remove</button>` : "<i>set on the server</i>"}</div>`).join("");
}
const busy = on => { el.save.disabled = on; for (const b of $("#alist").querySelectorAll("button")) b.disabled = on; };

// What the address asks for: Gmail and iCloud only an app password; another provider its servers too, once you've left
// the field (whole: until then it may still become one of those).
function fit(whole) {
  const at = typed(), has = added(), known = GMAIL.test(at) || ICLOUD.test(at) || !!has;
  if (known || !WHOLE.test(at)) $("#aservers").hidden = true; else if (whole) $("#aservers").hidden = false;
  $("#aname").hidden = !!has; el.save.textContent = has ? "Save password" : "Add account";
  $("#ahint").innerHTML = GMAIL.test(at) ? `Use an ${link(`https://myaccount.google.com/apppasswords?authuser=${encodeURIComponent(at)}`, "app password")}, not your Google password. Google makes one for you there if 2-Step Verification is on.`
    : ICLOUD.test(at) ? `Use an ${link("https://account.apple.com/account/manage", "app-specific password")}, not your Apple Account password.`
    : known ? "" : $("#aservers").hidden ? `Gmail and iCloud need only an app password: ${link("https://myaccount.google.com/apppasswords", "Google")}, ${link("https://account.apple.com/account/manage", "Apple")}.`
    : "Your provider's help pages have the servers. For Google Workspace: imap.gmail.com and smtp.gmail.com.";
}
el.email.oninput = () => { status(""); fit(); };
el.email.onchange = () => fit(true);
el.password.oninput = () => status("");

dlg.onsubmit = async ev => {
  ev.preventDefault();
  if (el.save.disabled) return;
  const email = typed(), servers = !$("#aservers").hidden, named = !$("#aname").hidden;
  if (!email) return el.email.focus(), status("Type the address", true);
  if (!el.password.value.trim()) return el.password.focus(), status("Type the password", true);
  busy(true); status(`Signing in to ${GMAIL.test(email) ? "Google" : ICLOUD.test(email) ? "Apple" : "the mail server"}…`);
  try {
    const d = await api("/api/accounts/add", { email, password: el.password.value, ...(named && { name: el.name.value }), ...(servers && { imap: el.imap.value, smtp: el.smtp.value }) });
    const here = !dlg.hidden; // closed meanwhile, it leaves you where you are
    el.password.value = "";
    if (here) closeMenus();
    toast(d.again ? `${d.email} has its new password` : `${d.email} is added`);
    if (here && (d.a != acct || d.again)) switchAcct(d.a); else loadAccounts();
  } catch (e) { dlg.hidden ? toast(e.message, { err: true }) : status(e.message, true); }
  finally { busy(false); }
};
$("#alist").onclick = async e => {
  const b = e.target.closest("button"), a = Number(b?.dataset.a); if (!b) return;
  if (b.dataset.do == "renew") { el.email.value = accounts.find(x => x.a == a).email; el.password.value = ""; status(""); fit(true); return el.password.focus(); }
  if (b.dataset.do != "remove") { asking = b.dataset.do == "ask" ? a : null; return listAccounts(); }
  const gone = accounts.find(x => x.a == asking);
  busy(true); status("Removing…");
  try {
    const { left } = await api("/api/accounts/remove", { a: asking });
    asking = null; status("");
    toast(left ? `${gone.email} is removed. Its snoozed mail couldn't go back to the Inbox: look for it in its Snoozed folder.` : `${gone.email} is removed`, left ? { ms: 12_000 } : {});
    await loadAccounts();
  } catch (e) { status(e.message, true); }
  finally { busy(false); }
};
