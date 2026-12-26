// Accounts: the mailboxes minimail opens, listed where conversations open (on a phone: over the list), and a form to add
// another, with its address and an app password or by signing in with Google. The server signs in to the mailbox first,
// and keeps it only if that works (src/app.ts: admit), so nothing has to be set on the server and nothing restarts. The
// accounts that are set there are listed too, but only changed there. Setting up Google is a step further, with the way
// back to Accounts on top.
import { accounts, back, closeDrawer, closeMenus, go, googleReady, identities, isPhone, loadAccounts, switchAcct, toast } from "./app.js";
import { $, esc } from "./lib.js";
import { acct, api } from "./net.js";

const box = $("#accform"), el = box.elements, FIELDS = ["email", "password", "name", "imap", "smtp", "gid", "gsecret"];
const GMAIL = /@(gmail|googlemail)\.com$/i, ICLOUD = /@(icloud|me|mac)\.com$/i, WHOLE = /@[^\s@]+\.[a-z]{2,}$/i;
const link = (to, text) => `<a href="${esc(to)}" target="_blank" rel="noreferrer">${text}</a>`;
const status = (t, err) => { const s = box.querySelector("footer [role=status]"); s.textContent = t; s.className = "grow" + (err ? " err" : ""); };
const typed = () => el.email.value.trim();
const added = () => accounts.find(x => x.added && x.email.toLowerCase() == typed().toLowerCase()); // there already: it gets a new password
let asking = null; // the account you're being asked about removing
let from = null; // where the keyboard was

export const accountsOpen = () => !box.hidden;
const setting = () => !$("#gsetup").hidden; // at the step that sets up Google
const begun = () => !el.save.disabled && !!(el.password.value || el.gid.value || el.gsecret.value || (typed() && !added()));
const fill = (x = {}) => { for (const k of FIELDS) el[k].value = x[k] ?? ""; };

export function showAccounts() {
  if (accountsOpen()) { closeMenus(); return setting() ? accountsBack() : el.email.focus(); }
  show({ name: identities[0]?.name });
  loadAccounts();
}
function show(x, google = false) {
  closeMenus();
  if (!isPhone()) closeDrawer();
  from = document.activeElement;
  fill(x); asking = null; status(""); busy(false); setup(false); listAccounts();
  box.hidden = false; box.scrollTop = 0;
  if (isPhone()) go("accounts"); else el.email.focus({ preventScroll: true });
  if (google) toSetup();
}
// One step back: from setting up Google to Accounts, from Accounts to what it was opened over.
export function accountsBack() {
  if (isPhone()) return back();
  if (setting()) return accountsAt("accounts");
  leaveAccounts();
  if (from?.isConnected) from.focus({ preventScroll: true });
}
$("#aback").onclick = accountsBack;
// The step to show: on a phone, the one its history has come to.
export function accountsAt(v) {
  if (box.hidden || setting() == (v == "google")) return;
  status(""); setup(v == "google"); box.scrollTop = 0;
  (setting() ? $("#atitle") : googleReady ? $("#gchange") : $("#gsign")).focus({ preventScroll: true });
}
const toSetup = () => { accountsAt("google"); if (isPhone()) go("google"); };
// The window became as narrow as a phone's: it goes on where it's shown there.
export function accountsFit() {
  if (!isPhone() || box.hidden) return;
  go("accounts"); if (setting()) go("google");
}
// app.js: something else is shown in its place. What you'd typed can be gone on with, and isn't kept in the page.
export function leaveAccounts() {
  if (box.hidden) return;
  const google = setting(), x = begun() && Object.fromEntries(FIELDS.map(k => [k, el[k].value]));
  const not = google ? "Google setup not saved" : added() ? "Password not saved" : "Account not added";
  box.hidden = true; fill();
  if (x) toast(not, { action: { label: "Keep editing", run: () => box.hidden && show(x, google) } });
}
export function listAccounts() { // again whenever they change, here or on another device
  $("#alist").innerHTML = accounts.map(x => x.a == asking
    ? `<div class="ask"><p>Remove ${esc(x.email)}? minimail forgets its ${x.google ? "sign-in" : "password"} and its rules. The mail itself stays where it is: what you snoozed goes back to the Inbox, and a draft that was to go out later stays a draft.</p><button type="button" data-do="keep">Keep</button><button type="button" data-do="remove">Remove</button></div>`
    : `<div><span>${esc(x.email)}</span>${x.added ? `<button type="button" data-do="${x.google ? "google" : "renew"}" data-a="${x.a}">${x.google ? "Sign in again" : "New password"}</button><button type="button" data-do="ask" data-a="${x.a}">Remove</button>` : "<i>set on the server</i>"}</div>`).join("");
  $("#gchange").hidden = !googleReady;
}
const busy = on => { el.save.disabled = $("#gsign").disabled = on; for (const b of $("#alist").querySelectorAll("button")) b.disabled = on; };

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

// ---- signing in with Google: its page, and back ----
// The first time, there's a step before it, for the client Google wants minimail to have (setup). It's changed there too.
function setup(on) {
  $("#gsetup").hidden = !on; $("#amail").hidden = on;
  $("#atitle").textContent = on ? "Google setup" : "Accounts"; $("#aback span:last-child").textContent = on ? "Accounts" : "Back";
  $("#gback").textContent = `${location.origin}/app`;
  if (on) el.save.textContent = "Save and sign in"; else fit(true);
}
async function toGoogle(email = "") {
  if (!googleReady) return toSetup();
  busy(true); status("Opening Google…");
  try { const { url } = await api("/api/google/start", { email }); if (accountsOpen()) location.href = url; }
  catch (e) { busy(false); status(e.message, true); }
}
$("#gsign").onclick = () => toGoogle();
$("#gchange").onclick = toSetup;
$("#gcopy").onclick = () => navigator.clipboard.writeText($("#gback").textContent).then(() => status("Copied"), () => status("Select the address to copy it", true));
addEventListener("pageshow", e => { if (e.persisted && !box.hidden) { busy(false); status(""); } }); // Back, from Google's page

// Google sends you back to /app with a code in the address, or with why not. It's kept for this tab until it's used:
// if minimail wants you to sign in first, that loads the page again.
const BACK = "mm:google";
export function backFromGoogle(q) {
  if (!q.has("state") || !(q.has("code") || q.has("error"))) return;
  sessionStorage.setItem(BACK, JSON.stringify({ state: q.get("state"), code: q.get("code"), error: q.get("error") }));
  history.replaceState(null, "", location.pathname);
}
export async function finishGoogle() {
  const d = JSON.parse(sessionStorage.getItem(BACK) || "null"); if (!d) return;
  const done = () => sessionStorage.removeItem(BACK);
  showAccounts();
  if (d.error) return done(), status(d.error == "access_denied" ? "You didn't let minimail in on Google's page, so nothing was added." : `Google says: ${d.error}`, true);
  busy(true); status("Opening your mailbox…");
  try { const r = await api("/api/google/finish", { state: d.state, code: d.code }); done(); opened(r); }
  catch (e) { if (e.message != "Sign in") { done(); status(e.message, true); } }
  finally { busy(false); }
}
// The server let the account in: go there, unless you left Accounts meanwhile.
function opened(d) {
  const here = !box.hidden;
  if (here) fill();
  toast(d.again ? `${d.email} is signed in again` : `${d.email} is added`);
  if (here && (d.a != acct || d.again)) return void switchAcct(d.a);
  if (here) accountsBack();
  loadAccounts();
}

box.onsubmit = async ev => {
  ev.preventDefault();
  if (el.save.disabled) return;
  if (setting()) {
    busy(true); status("Saving…");
    try {
      await api("/api/google/setup", { id: el.gid.value, secret: el.gsecret.value });
      const { url } = await api("/api/google/start", {});
      if (!accountsOpen() || !setting()) return busy(false), void loadAccounts(); // you went back meanwhile: it's saved
      status("Opening Google…"); location.href = url;
    }
    catch (e) { busy(false); status(e.message, true); }
    return;
  }
  const email = typed(), servers = !$("#aservers").hidden, named = !$("#aname").hidden;
  if (!email) return el.email.focus(), status("Type the address", true);
  if (!el.password.value.trim()) return el.password.focus(), status("Type the password", true);
  busy(true); status(`Signing in to ${GMAIL.test(email) ? "Google" : ICLOUD.test(email) ? "Apple" : "the mail server"}…`);
  try {
    const d = await api("/api/accounts/add", { email, password: el.password.value, ...(named && { name: el.name.value }), ...(servers && { imap: el.imap.value, smtp: el.smtp.value }) });
    el.password.value = "";
    opened(d);
  } catch (e) { box.hidden ? toast(e.message, { err: true }) : status(e.message, true); }
  finally { busy(false); }
};
$("#alist").onclick = async e => {
  const b = e.target.closest("button"), a = Number(b?.dataset.a); if (!b) return;
  if (b.dataset.do == "google") return toGoogle(accounts.find(x => x.a == a).email);
  if (b.dataset.do == "renew") { setup(false); el.email.value = accounts.find(x => x.a == a).email; el.password.value = ""; status(""); fit(true); return el.password.focus(); }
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
