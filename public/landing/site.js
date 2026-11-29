// The home page: paintings, the sample mailbox in its window (the real page at /demo), and the tour beside it.
import { paint } from "./paint.js";

// Older Home Screen installations used the home page as their launch URL.
if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) location.replace("/app");

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
document.documentElement.classList.add("js");
const motion = matchMedia("(prefers-reduced-motion: no-preference)");

// ---- links to sections glide there (only these: smooth scrolling for the whole page would also animate any scroll
// the sample's frame caused) ----
document.addEventListener("click", e => {
  const a = e.target.closest?.('a[href^="#"]:not(.skip)'), to = a && document.getElementById(a.hash.slice(1));
  if (!to) return;
  e.preventDefault();
  to.scrollIntoView({ behavior: motion.matches ? "smooth" : "auto" });
  history.replaceState(null, "", a.hash);
});

// ---- paintings: each painted once, when it's about to come into view, at the size it's shown ----
const painter = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    const c = e.target; painter.unobserve(c);
    const r = c.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2), k = Math.min(1, 2400 / (r.width * dpr));
    c.width = Math.round(r.width * dpr * k); c.height = Math.round(r.height * dpr * k);
    requestAnimationFrame(() => { paint(c, { palette: c.dataset.palette, seed: Number(c.dataset.seed) }); c.classList.add("on"); });
  }
}, { rootMargin: "300px" });
$$("canvas.paint").forEach(c => painter.observe(c));

// ---- things come in as they scroll into view ----
const reveal = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); reveal.unobserve(e.target); }
}, { rootMargin: "0px 0px -12% 0px" });
$$(".reveal").forEach(el => reveal.observe(el));

// ---- the section you're in, marked in the bar on top ----
const links = new Map($$(".sections a").map(a => [a.hash.slice(1), a]));
const spy = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) for (const [id, a] of links) a.classList.toggle("on", id == e.target.id);
}, { rootMargin: "-45% 0px -50% 0px" });
for (const id of links.keys()) { const el = document.getElementById(id); if (el) spy.observe(el); }

// ---- the sample mailbox: shown at a desktop's width and scaled to fit; at a tablet's or a phone's on smaller screens ----
const frame = $("#demo"), viewport = $("#viewport");
const DESK = { w: 1280, h: 800 };
function fit() {
  const w = viewport.clientWidth;
  if (w >= 940) {
    const s = Math.min(1, w / DESK.w);
    Object.assign(frame.style, { width: DESK.w + "px", height: DESK.h + "px", transform: s < 1 ? `scale(${s})` : "" });
    viewport.style.height = Math.round(DESK.h * s) + "px";
  } else {
    // Shorter than the screen, so there's always page around it to scroll with.
    const h = Math.round(Math.min(w < 600 ? 640 : 720, innerHeight * 0.74));
    Object.assign(frame.style, { width: "100%", height: h + "px", transform: "" });
    viewport.style.height = h + "px";
  }
}
fit();
new ResizeObserver(fit).observe(viewport);

// The frame talks back: ready, and new mail that came in while you looked.
const tell = (win, msg, extra = {}) => win?.postMessage({ minimail: msg, ...extra }, location.origin);
let ready = false, queued = null;
const caption = $("#caption"), texts = new Map([...$("#captions").content.children].map(p => [p.dataset.step, p.innerHTML]));
function say(step, news = false) {
  caption.innerHTML = texts.get(step) || "";
  caption.classList.toggle("news", news);
  caption.classList.remove("in"); void caption.offsetWidth; caption.classList.add("in");
}
addEventListener("message", e => {
  if (e.origin != location.origin || e.source != frame.contentWindow) return;
  const m = e.data?.minimail;
  if (m == "ready") { ready = true; if (seen) tell(frame.contentWindow, "visible"); if (queued) { tell(frame.contentWindow, "tour", { step: queued }); queued = null; } }
  if (m == "arrived") { say("arrived", true); for (const b of $$(".chips button")) b.setAttribute("aria-pressed", "false"); }
});
// Once you've seen it, a message arrives after a while (demo.js), to show live updates.
let seen = false;
new IntersectionObserver(([e]) => {
  if (!e.isIntersecting || seen) return;
  seen = true; if (ready) tell(frame.contentWindow, "visible");
}, { threshold: 0.5 }).observe(viewport);

for (const b of $$(".chips button")) {
  b.setAttribute("aria-pressed", "false");
  b.onclick = () => {
    for (const x of $$(".chips button")) x.setAttribute("aria-pressed", String(x == b));
    say(b.dataset.step);
    const r = viewport.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight * 0.5) viewport.scrollIntoView({ behavior: motion.matches ? "smooth" : "auto", block: "center" });
    if (ready) tell(frame.contentWindow, "tour", { step: b.dataset.step }); else queued = b.dataset.step;
  };
}

// ---- the phone: the same sample at phone size, loaded once it's near ----
const phone = $(".device iframe");
if (phone) new IntersectionObserver(([e], o) => {
  if (!e.isIntersecting || getComputedStyle(phone.closest(".device-panel")).display == "none") return;
  phone.src = phone.dataset.src; o.disconnect();
}, { rootMargin: "400px" }).observe(phone);
