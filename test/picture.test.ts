import { expect, test } from "bun:test";
import { picture, privateHost } from "../src/picture";

test("only public addresses", () => {
  for (const h of ["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "100.100.1.1", "0.0.0.0",
    "[::1]", "[fd00::1]", "[fe80::1]", "[::ffff:7f00:1]", "[::ffff:192.168.0.1]", "router", "nas.local", "printer.lan", "x.home.arpa"])
    expect([h, privateHost(h)]).toEqual([h, true]);
  for (const h of ["cdn.boski.example", "8.8.8.8", "172.32.0.1", "[2606:4700::1]", "[::ffff:808:808]"])
    expect([h, privateHost(h)]).toEqual([h, false]);
  expect(new URL("http://2130706433/").hostname).toBe("127.0.0.1"); // the other ways to write an address come out dotted
});

const png = new Uint8Array([137, 80, 78, 71]);
const site = (routes: Record<string, () => Response>) => (async (u: string, init: RequestInit) => {
  expect(init.redirect).toBe("manual");
  return (routes[u] || (() => new Response("", { status: 404 })))();
}) as unknown as typeof fetch;

test("a picture comes back as a picture that never runs, following redirects that stay public", async () => {
  const get = site({
    "https://mail.example/logo": () => new Response(null, { status: 302, headers: { location: "https://cdn.example/l.png" } }),
    "https://cdn.example/l.png": () => new Response(png, { headers: { "content-type": "image/png" } }),
  });
  const r = await picture("https://mail.example/logo", { fetch: get, lookup: async () => ["93.184.216.34"] });
  expect(r.headers.get("content-type")).toBe("image/png");
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("content-security-policy")).toStartWith("sandbox");
  expect(new Uint8Array(await r.arrayBuffer())).toEqual(png);
});

test("refused: the local network, a name that points into it, odd ports, what isn't a picture, too much", async () => {
  const status = (p: Promise<unknown>) => p.then(() => 200, (e: any) => e.status);
  const get = site({
    "https://a.example/to-inside": () => new Response(null, { status: 301, headers: { location: "http://192.168.0.1/x.png" } }),
    "https://a.example/page": () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    "https://a.example/huge.png": () => new Response(new Uint8Array(3 * 1024 * 1024), { headers: { "content-type": "image/png" } }),
  });
  const pub = { fetch: get, lookup: async () => ["93.184.216.34"] };
  expect(await status(picture("http://localhost/x.png", pub))).toBe(403);
  expect(await status(picture("https://a.example/to-inside", pub))).toBe(403);
  expect(await status(picture("https://inside.example/x.png", { fetch: get, lookup: async () => ["10.0.0.5"] }))).toBe(403);
  expect(await status(picture("https://a.example:8080/x.png", pub))).toBe(400);
  expect(await status(picture("file:///etc/passwd", pub))).toBe(400);
  expect(await status(picture("https://a.example/page", pub))).toBe(502);
  expect(await status(picture("https://a.example/huge.png", pub))).toBe(413);
});
