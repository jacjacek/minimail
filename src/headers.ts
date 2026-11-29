// The page's headers live in public/_headers. Cloudflare applies that file to the static files it serves; the local
// server (minimail.ts) and the Worker, which serves the page itself (src/worker.ts), apply it with these.
export type Rules = [path: string, headers: [string, string][]][];

export function parseHeaders(text: string): Rules {
  const rules: Rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const at = line.indexOf(":");
    if (!/^\s/.test(line)) rules.push([line.trim(), []]);
    else if (rules.length && at > 0) rules.at(-1)![1].push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return rules;
}
/** The headers for a path: the rules for "/*" and for that exact path (the only patterns the file uses). */
export const headersFor = (rules: Rules, path: string) => rules.filter(([p]) => p == "/*" || p == path).flatMap(([, list]) => list);
/** The policy, also letting scripts that carry this nonce run. */
export const withNonce = (csp: string, nonce: string) => csp.replace(/script-src([^;]*)/, (_, v) => `script-src${v} 'nonce-${nonce}'`);
