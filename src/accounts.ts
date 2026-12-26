// The accounts minimail opens: those in its settings (.env, or the Worker's secrets), and those added in the app.
import { isGmail, type Config } from "./core";
import { fail } from "./http";

export type Env = Record<string, string | undefined>;
const FIELDS = ["EMAIL", "PASSWORD", "FROM", "ALIASES", "NAME", "IMAP_HOST", "IMAP_PORT", "SMTP_HOST", "SMTP_PORT",
  "CALDAV_URL", "CALDAV_USER", "CALDAV_PASSWORD"] as const;

// Account 1 is EMAIL, PASSWORD, …; account 2 is EMAIL_2, PASSWORD_2, … and so on up to 9. One of these without its password
// yet is left out: on Cloudflare each secret you add restarts minimail, and the other accounts go on working meanwhile.
export function accountsFrom(env: Env): Config[] {
  const list: Config[] = [];
  for (let i = 1; i <= 9; i++) {
    const s = i == 1 ? "" : `_${i}`;
    if (!env[`EMAIL${s}`] || (i > 1 && !env[`PASSWORD${s}`])) continue;
    const c: Record<string, string | undefined> = { SMTP_DEBUG: env.SMTP_DEBUG };
    for (const k of FIELDS) c[k] = env[`${k}${s}`];
    list.push(c as Config);
  }
  return list.length ? list : [env as unknown as Config]; // createMailbox explains what's missing
}

/** Accounts added in the app are numbered from here up, after those the settings can have (0 to 8). */
export const ADDED = 9;
const ICLOUD = /@(icloud|me|mac)\.com$/i;

// "imap.example.com", or with a port: "imap.example.com:143"
function server(v: unknown, what: string) {
  const s = String(v ?? "").trim(); if (!s) return;
  const m = s.match(/^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i);
  if (!m) throw fail(400, `The ${what} server should look like ${what.toLowerCase()}.example.com`);
  return { host: m[1], port: m[2] };
}

const text = (v: unknown) => String(v ?? "").trim();
const from = (name: string, email: string) => { const n = name.replace(/["<>\s]+/g, " ").trim(); return n ? `"${n}" <${email}>` : email; };

/**
 * An account opened with Google (google.ts), as settings. was: the one there is with this address already. The servers
 * are Google's whatever the address, which with Google Workspace is on a domain of your own.
 */
export const accountGoogle = (x: { email: string; name: string; refresh: string }, was?: Config): Config => ({
  FROM: from(x.name, x.email), ...was, EMAIL: x.email, PASSWORD: undefined, GOOGLE: x.refresh,
  IMAP_HOST: "imap.gmail.com", IMAP_PORT: undefined, SMTP_HOST: "smtp.gmail.com", SMTP_PORT: undefined,
});

/**
 * What was typed in the app (public/accounts.js), as settings: { email, password, name, imap, smtp }.
 * was: the account there is with this address, whose password is changed: what's left empty stays as it was.
 */
export function accountTyped(b: any, was?: Config): Config {
  const EMAIL = text(b?.email), PASSWORD = text(b?.password);
  if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(EMAIL)) throw fail(400, "Type the whole address, like you@gmail.com");
  if (!PASSWORD) throw fail(400, "Type the password");
  const { GOOGLE, ...rest } = was || {}; // a password typed for an account opened with Google takes over from it
  const cfg: Config = { ...rest, EMAIL, PASSWORD }, imap = server(b.imap, "IMAP"), smtp = server(b.smtp, "SMTP");
  if (text(b.name)) cfg.FROM = from(text(b.name), EMAIL);
  if (imap) Object.assign(cfg, { IMAP_HOST: imap.host, IMAP_PORT: imap.port });
  if (smtp) Object.assign(cfg, { SMTP_HOST: smtp.host, SMTP_PORT: smtp.port });
  // Gmail's and iCloud's servers are known (core.ts). For any other address they have to be said, or its password would go to iCloud.
  if (!isGmail(cfg) && !ICLOUD.test(EMAIL) && !(cfg.IMAP_HOST && cfg.SMTP_HOST)) throw fail(400, "Fill in the IMAP and SMTP servers. Your provider's help pages have them.");
  return cfg;
}
