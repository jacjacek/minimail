// The page's headers, read from the real public/_headers the way the local server and the Worker read it.
import { expect, test } from "bun:test";
import { headersFor, parseHeaders, withNonce } from "../src/headers";

const rules = parseHeaders(await Bun.file(new URL("../public/_headers", import.meta.url)).text());
const page = new Map(headersFor(rules, "/"));

test("the page gets a strict policy: its own scripts and Cloudflare's analytics, nothing inline", () => {
  const csp = page.get("Content-Security-Policy")!;
  expect(csp).toContain("script-src 'self' https://static.cloudflareinsights.com;");
  expect(csp).toContain("connect-src 'self';"); // automatic Web Analytics reports to /cdn-cgi/rum on this domain
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(page.get("X-Frame-Options")).toBe("DENY");
  expect(page.get("Cache-Control")).toBe("no-cache");
});

test("a nonce goes into script-src only", () => {
  const csp = withNonce("default-src 'self'; script-src 'self' https://x.test; style-src 'self' 'unsafe-inline'", "abc");
  expect(csp).toBe("default-src 'self'; script-src 'self' https://x.test 'nonce-abc'; style-src 'self' 'unsafe-inline'");
});

test("comments and blank lines are skipped, and each rule keeps its own headers", () => {
  const r = parseHeaders("# note\n/*\n  A: 1\n\n/x\n  B: two: parts\n");
  expect(r).toEqual([["/*", [["A", "1"]]], ["/x", [["B", "two: parts"]]]]);
  expect(headersFor(r, "/x")).toEqual([["A", "1"], ["B", "two: parts"]]);
  expect(headersFor(r, "/y")).toEqual([["A", "1"]]);
});
