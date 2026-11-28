# minimail

A quiet, keyboard-first mail client that runs in your browser.

minimail is one HTML page and a small TypeScript core that talks to your mailbox over IMAP and SMTP. Run it on your Mac with [Bun](https://bun.sh), or deploy it to [Cloudflare Workers](https://workers.cloudflare.com) and open it anywhere. It defaults to iCloud Mail, including custom domains on iCloud+, and works with any IMAP/SMTP provider.

The page has three calm columns (folders, conversations, reader) with no lines, no badges and no colors except for errors.

## Features

- **Conversations.** Messages are grouped by `Message-ID`, `In-Reply-To` and `References` (with a subject fallback for replies whose original is missing). Your own replies from Sent appear in place, older messages fold to a single line, and quoted history hides behind `···`.
- **Attachments, both ways.** Attach with the button, drag and drop, or paste. Images in received mail show as thumbnails; images and PDFs open in the browser; everything else downloads. Forwarding keeps the original attachments.
- **Drafts on the server.** Everything you write is saved to your Drafts folder a moment after you stop typing, and attachments upload as soon as you add them. Close the composer and pick it up later, on any device or in any mail app.
- **Search** across subject, sender, recipients and body (server-side IMAP search).
- **Quick actions on hover.** Archive, delete, mark read/unread and star a whole conversation, right on the list row.
- **Replies that thread elsewhere too.** Reply, reply all and forward set proper `In-Reply-To` / `References` headers.
- **Private by default.** HTML mail renders in a sandboxed iframe with a strict CSP: no scripts, and remote (tracking) images stay blocked until you click *Show*.
- **Light and dark** themes that follow your system, and auto-refresh every 60 seconds.

## Run it locally

You need [Bun](https://bun.sh) 1.1 or newer.

```bash
git clone https://github.com/jacjacek/minimail.git
cd minimail
bun install
cp .env.example .env   # then fill it in
bun minimail.ts        # → http://localhost:8025
```

Bound to `127.0.0.1` (the default), the local server needs no password: only your own machine can reach it.

### iCloud setup

1. Go to [account.apple.com](https://account.apple.com) → **Sign-In and Security** → **App-Specific Passwords** and create one (e.g. "minimail").
2. In `.env`, set:
   - `EMAIL`: your Apple ID / iCloud address
   - `PASSWORD`: the app-specific password (not your Apple ID password)
   - `FROM` (optional): the sender shown to recipients, e.g. `"Your Name <you@yourdomain.com>"` for a custom domain
   - `ALIASES` (optional): your other addresses, so your own messages show as "me"

## Deploy to Cloudflare Workers

The page is served as a static asset. `/api/*` passes the sign-in check in the Worker and is then handled by a single Durable Object, which keeps the IMAP connection open between requests and closes it after a quiet minute.

1. Put your domain in `wrangler.jsonc` (`routes` → `pattern`). Its DNS must be on Cloudflare; the record and certificate are created for you.
2. Deploy and add the secrets:

   ```bash
   bunx wrangler deploy
   bunx wrangler secret put EMAIL
   bunx wrangler secret put PASSWORD
   bunx wrangler secret put FROM
   bunx wrangler secret put ALIASES
   bunx wrangler secret put APP_PASSWORD   # the password you'll sign in with
   ```

3. Open your domain and sign in. The session cookie lasts a year; changing `APP_PASSWORD` signs every browser out.

`bunx wrangler dev` runs the Worker locally in workerd. Put the same variables in `.dev.vars` for that.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `EMAIL` | (required) | Login for IMAP and SMTP |
| `PASSWORD` | (required) | Password for IMAP and SMTP (app-specific password on iCloud) |
| `FROM` | `EMAIL` | Sender address for outgoing mail |
| `ALIASES` | (unset) | Other addresses that are you, comma-separated |
| `APP_PASSWORD` | (unset) | Sign-in password. Required on Cloudflare and whenever the local server listens beyond `127.0.0.1` |
| `IMAP_HOST` / `IMAP_PORT` | `imap.mail.me.com` / `993` | IMAP server (TLS on 993) |
| `SMTP_HOST` / `SMTP_PORT` | `smtp.mail.me.com` / `587` | SMTP server (STARTTLS on 587, TLS on 465) |
| `HOST` / `PORT` | `127.0.0.1` / `8025` | Where the local server listens |
| `SMTP_DEBUG` | (unset) | Set to `1` to log the SMTP conversation (login hidden) and return it with send errors |

### Deliverability

If you send from your own domain, give it a DMARC record. iCloud signs your mail with DKIM, so with DMARC in place it passes even where SPF can't (for example mail you send to yourself, which iCloud routes through internal servers). A safe start:

```
_dmarc.yourdomain.com  TXT  "v=DMARC1; p=none"
```

## Keyboard shortcuts

| Key | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Next / previous conversation |
| `e` | Archive |
| `#` / `⌫` | Delete |
| `s` | Star / unstar |
| `u` | Mark read / unread |
| `r` / `a` / `f` | Reply / reply all / forward |
| `c` | New message |
| `/` | Search |
| `⌘↵` | Send |
| `Esc` | Close the conversation, or close the composer (the draft is kept) |

## How it fits together

```
public/index.html   the whole interface (HTML, CSS, JS)
src/core.ts         IMAP/SMTP: folders, conversations, messages, attachments, drafts, sending
src/api.ts          sign-in gate and JSON API (web-standard Request/Response)
src/worker.ts       Cloudflare entry: static page + Durable Object holding the IMAP connection
minimail.ts         local entry: Bun.serve on 127.0.0.1:8025
```

Drafts are real messages in your Drafts folder. Each save appends a new version and removes the previous one, keeping the same `Message-ID`. Attachments are passed around by reference (folder, UID, index), so a draft's files are copied on the server instead of being uploaded again.

## Design

minimail follows a few strict rules: one background everywhere, no lines or borders, one color (reserved for errors), actions are words, icons only on controls without a label, and a pale surface only for the selection and the places you act on. Only things that float above the content (the composer, toasts) get their own background and shadow.

## Security notes

- Your mailbox password stays on the server (`.env` locally, Worker secrets on Cloudflare) and never reaches the browser.
- `.env` and `.dev.vars` are git-ignored. Never commit them.
- The session cookie is `HttpOnly`, `Secure` and `SameSite=Strict`, and state-changing requests from other origins are refused.
- Mail HTML can't run scripts, submit forms or load remote content unless you allow images for that message. Attachments open in the browser only for images and PDFs; everything else is served as a download with `nosniff`.
