// Accounts, the signature and your devices: each opens where conversations do, over what's there, which waits under it as
// it was (on a phone: over the list), with the way back on top. One at a time, and one can have a step further in it, as
// Accounts has for setting up Google (accounts.js). The signature and the devices themselves are here too.
import { back, closeDrawer, closeMenus, go, isPhone, local, toast } from "./app.js";
import { signature } from "./compose.js";
import { $, day, esc } from "./lib.js";
import { addPasskey, api, store } from "./net.js";

// The one that's open: { box, left: it was put away, deep: is it at its step?, step(on): go to it, or back from it }
let pane = null;
let from = null; // where the keyboard was
export const paneOpen = () => !!pane;
export function openPane(p) {
  closeMenus(); leavePane();
  if (!isPhone()) closeDrawer();
  from = document.activeElement; pane = p;
  p.box.hidden = false; p.box.scrollTop = 0;
  if (isPhone()) go("pane");
}
// app.js: something else is shown in its place, or the phone's history has gone back past it.
export function leavePane() {
  const p = pane; if (!p) return;
  pane = null; p.box.hidden = true; p.left?.();
}
export function stepIn() { stepTo(true); if (isPhone()) go("step"); }
export function stepTo(on) { // on a phone, where its history has come to
  if (pane?.step && pane.deep() != on) { pane.step(on); pane.box.scrollTop = 0; }
}
// One step back: from its step to the pane, from the pane to what it was opened over.
export function paneBack() {
  if (isPhone()) return back();
  if (pane?.deep?.()) return stepTo(false);
  leavePane();
  if (from?.isConnected) from.focus({ preventScroll: true });
}
// The window became as narrow as a phone's: it goes on where it's shown there.
export function paneFits() {
  if (!isPhone() || !pane) return;
  go("pane"); if (pane.deep?.()) go("step");
}

// ---- the signature: this browser's, for every account ----
const sig = $("#sigform"), text = sig.elements.text, clean = () => text.value.replace(/\s+$/, "");
const SIGNATURE = { box: sig, left() {
  const typed = text.value;
  if (clean() != signature()) toast("Signature not saved", { action: { label: "Keep editing", run: () => editSignature(typed) } });
} };
export function editSignature(typed = signature()) {
  if (sig.hidden) { openPane(SIGNATURE); text.value = typed; } else closeMenus();
  if (!isPhone()) text.focus({ preventScroll: true });
}
sig.onsubmit = e => { e.preventDefault(); store.set("signature", clean()); paneBack(); toast("Signature saved"); };
text.onkeydown = e => { if (e.key == "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sig.requestSubmit(); } };

// ---- devices and passkeys ----
const devices = $("#devices"), rows = $("#drows");
export function openDevices() {
  if (!devices.hidden) return closeMenus();
  rows.innerHTML = '<p class="hint">Loading…</p>';
  openPane({ box: devices });
  drawDevices().catch(e => toast(e.message, { err: true }));
}
async function drawDevices() {
  if (local) return void (rows.innerHTML = '<p class="hint">This server only listens on this computer, so it needs no password.</p>');
  const [keys, devs] = await Promise.all([api("/api/passkeys").catch(() => null), api("/api/sessions").catch(() => null)]);
  const row = (name, date, btn = "") => `<div><span>${name}</span><i>${date}</i>${btn}</div>`, some = devs?.list || [];
  rows.innerHTML = "<h2>Signed in</h2>" + (devs ? some.map(s => row(esc(s.agent) + (s.current ? " · this device" : ""), day(s.seen),
    s.current ? "" : `<button type="button" data-end="${esc(s.id)}">Sign out</button>`)).join("") : `<p class="hint">Can't tell now</p>`)
    + (some.length > 1 ? '<button type="button" class="pill" data-end="others">Sign out other devices</button>' : "")
    + "<h2>Passkeys</h2>" + (keys?.list.length ? keys.list.map(k => row(esc(k.name), `added ${day(k.created)}`, `<button type="button" data-pk-rm="${esc(k.id)}">Remove</button>`)).join("")
      : '<p class="hint">Sign in with Face ID, Touch ID or your phone instead of the password.</p>')
    + (window.PublicKeyCredential ? '<button type="button" class="pill" data-pk="add">Add a passkey</button>' : "");
}
rows.onclick = async e => {
  const b = e.target.closest("button"); if (!b) return;
  try {
    if (b.dataset.pk == "add") { await addPasskey(); toast("Passkey added"); }
    if (b.dataset.pkRm) await api("/api/passkey/remove", { id: b.dataset.pkRm });
    if (b.dataset.end) await api("/api/sessions/end", b.dataset.end == "others" ? { others: true } : { id: b.dataset.end });
    await drawDevices();
  } catch (err) { if (err.name != "NotAllowedError" && err.name != "AbortError") toast(err.message, { err: true }); }
};
