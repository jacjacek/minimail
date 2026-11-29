// Paintings for the home page, and the photos in the sample mailbox: short brush strokes laid over each other, like a
// small impressionist study. Each palette is a landscape: bands of color from top to bottom (sky, water, field), bent
// by smooth noise, with a few accents (lilies, sun, poppies) where another noise says so. Seeded, so each painting
// comes out the same every time.
const PALETTES = {
  // Water lilies: pale reflections above, deep green water below, pink and lilac flowers.
  pond: { bands: ["#d9e6dc", "#b7d3c3", "#93bba6", "#6f9f8c", "#4f8174", "#355f5a", "#22443f"], accents: ["#f1c4cf", "#e39fb4", "#f8eedf", "#a9a9d8"], tilt: [0, 0], spread: 0.3, accent: 0.66, where: [0.15, 1] },
  // Evening: warm light falling to violet.
  dusk: { bands: ["#f7e6c8", "#f3cfa2", "#eaa98a", "#cf8790", "#9d6a8f", "#674f7b", "#3a3559"], accents: ["#fff3dc", "#f6b77e", "#fbd9a8"], tilt: [-0.15, -0.35], spread: 0.45, accent: 0.7, where: [0, 0.45] },
  // A field in summer: sky, a line of trees, grass with poppies.
  meadow: { bands: ["#dfeaf0", "#c4dbe6", "#e8e6c6", "#c9d08a", "#9fb862", "#739447", "#4b6d34"], accents: ["#d8553a", "#e86b45", "#f0c95b", "#fbf4e2"], tilt: [0.05, -1.25], spread: 0.35, accent: 0.6, where: [0.6, 1] },
  // The sea on a bright day.
  sea: { bands: ["#eef2f1", "#d6e3e8", "#b0cad8", "#85aac2", "#5b88a6", "#3a6585", "#234763"], accents: ["#ffffff", "#f3e5c8", "#e4eef2"], tilt: [0, 0.06], spread: 0.22, accent: 0.72, where: [0.35, 0.85] },
};

// mulberry32
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Value noise in [0, 1], three octaves.
function noise(rand) {
  const perm = new Uint8Array(512), val = new Float32Array(256);
  for (let i = 0; i < 256; i++) { val[i] = rand(); perm[i] = i; }
  for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const at = (i, j) => val[perm[(perm[i & 255] + j) & 255]], s = t => t * t * (3 - 2 * t);
  const one = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = s(x - xi), v = s(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, y) => one(x, y) * 0.55 + one(x * 2.07 + 17, y * 2.07 + 9) * 0.3 + one(x * 4.3 + 41, y * 4.3 + 3) * 0.15;
}
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function paint(canvas, { palette = "pond", seed = 1 } = {}) {
  const ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
  if (!ctx || !W || !H) return;
  const p = PALETTES[palette] || PALETTES.pond, bands = p.bands.map(rgb), accents = p.accents.map(rgb), rand = random(seed * 7919 + 1);
  const warp = noise(rand), dir = noise(rand), light = noise(rand), bloom = noise(rand);
  const unit = Math.max(W, H) / 1400, aspect = W / H;
  const ground = ctx.createLinearGradient(0, 0, 0, H);
  p.bands.forEach((c, i) => ground.addColorStop(i / (p.bands.length - 1), c));
  ctx.fillStyle = ground; ctx.fillRect(0, 0, W, H);
  ctx.lineCap = "round";
  // Broad strokes first, then finer ones over them; the last pass carries the accents.
  const passes = [[64, 22, 1.2, 0.55], [36, 11, 1.2, 0.7], [17, 5, 0.9, 0.85]];
  passes.forEach(([len, width, cover, alpha], pass) => {
    const L = len * unit, w = width * unit, n = Math.round((W * H) / (L * w) * cover);
    for (let k = 0; k < n; k++) {
      const x = rand() * W, y = rand() * H, nx = (x / W) * 2.2 * aspect, ny = (y / H) * 2.2, t = y / H;
      let c;
      const fade = Math.min(t - p.where[0], p.where[1] - t) * 8; // accents thin out at the edges of where they grow
      if (pass > 0 && fade > 0 && bloom(nx * 1.6 + 7, ny * 1.6) > p.accent && rand() < Math.min(0.4, fade * 0.4)) c = accents[Math.floor(rand() * accents.length)];
      else c = bands[Math.floor(clamp(t + (warp(nx, ny) - 0.5) * 0.55 + (rand() - 0.5) * 0.12, 0, 0.999) * bands.length)];
      const shade = (light(nx * 3, ny * 3) - 0.5) * 34 + (rand() - 0.5) * 16;
      const a = p.tilt[0] + (p.tilt[1] - p.tilt[0]) * t + (dir(nx * 1.2, ny * 1.2) - 0.5) * Math.PI * p.spread + (rand() - 0.5) * 0.25;
      const l = L * (0.6 + rand() * 0.8), dx = (Math.cos(a) * l) / 2, dy = (Math.sin(a) * l) / 2;
      ctx.strokeStyle = `rgba(${c.map(ch => Math.round(clamp(ch + shade, 0, 255))).join(",")},${alpha})`;
      ctx.lineWidth = w * (0.55 + rand() * 0.8);
      ctx.beginPath(); ctx.moveTo(x - dx, y - dy); ctx.quadraticCurveTo(x + dy * 0.2, y - dx * 0.2, x + dx, y + dy); ctx.stroke();
    }
  });
}
