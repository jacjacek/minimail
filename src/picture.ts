// A picture a mail links to, fetched here for the page to look at its pixels (is its ink lost on the dark page? app.js).
// The page can't read a picture from another site unless that site allows it (CORS); from here it can. The mail itself
// still shows the picture from where it is. Only pictures, only from public addresses on the usual ports, at most 2 MB:
// a mail must not get to use this server to look around the network it sits in.
import { fail } from "./http";

const MAX = 2 * 1024 * 1024, HOPS = 4;
const TYPES = /^image\/(png|gif|webp|avif|svg\+xml)$/;

const v4 = (h: string) => { const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h); return m ? m.slice(1).map(Number) : null; };
function privateV4([a, b]: number[]) {
  return a == 0 || a == 10 || a == 127 || (a == 100 && b >= 64 && b <= 127) || (a == 169 && b == 254)
    || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 198 && (b == 18 || b == 19)) || a >= 224;
}
/** An address or name that isn't on the public internet: loopback, the local network, link-local, a one-word name. */
export function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const four = v4(h); if (four) return privateV4(four);
  if (h.includes(":")) {
    if (h == "::" || h == "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return true;
    const mapped = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(h); // an IPv4 address inside
    if (mapped) return privateV4(mapped[1] ? v4(mapped[1])! : [parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255]);
    return false;
  }
  return !h.includes(".") || /\.(localhost|local|internal|lan|home\.arpa)$/.test(h);
}

type Options = { lookup?: (host: string) => Promise<string[]>; fetch?: typeof fetch };

/** lookup: where a name points (the Bun server: a name can point into the local network). Workers can't reach one. */
export async function picture(raw: string, { lookup, fetch: get = fetch }: Options = {}): Promise<Response> {
  let url: URL;
  try { url = new URL(raw); } catch { throw fail(400, "Not a picture's address"); }
  for (let hop = 0; hop < HOPS; hop++) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && url.port != "80" && url.port != "443")) throw fail(400, "Not a picture's address");
    if (privateHost(url.hostname)) throw fail(403, "Not a public address");
    if (lookup && !v4(url.hostname) && !url.hostname.includes(":")) {
      const at = await lookup(url.hostname).catch(() => [] as string[]);
      if (!at.length || at.some(privateHost)) throw fail(403, "Not a public address");
    }
    const r = await get(url.href, { redirect: "manual", headers: { Accept: "image/*" }, signal: AbortSignal.timeout(8000) });
    const next = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (next) { await r.body?.cancel(); url = new URL(next, url); continue; }
    const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!r.ok || !TYPES.test(type) || !r.body) { await r.body?.cancel(); throw fail(502, "Not a picture"); }
    if (Number(r.headers.get("content-length")) > MAX) { await r.body.cancel(); throw fail(413, "Too large"); }
    const parts: Uint8Array<ArrayBuffer>[] = [], reader = r.body.getReader();
    for (let n = 0; ;) {
      const { done, value } = await reader.read(); if (done) break;
      if ((n += value.length) > MAX) { await reader.cancel(); throw fail(413, "Too large"); }
      parts.push(value as Uint8Array<ArrayBuffer>);
    }
    // Shown only as a picture: never sniffed, never run (an SVG opened on its own would otherwise run on this site).
    return new Response(new Blob(parts), { headers: {
      "Content-Type": type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      "Content-Disposition": "attachment", "Cache-Control": "private, max-age=86400",
    } });
  }
  throw fail(502, "Too many redirects");
}
