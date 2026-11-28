# minimail

A quiet, keyboard-first mail client that runs in your browser.

minimail is one small [Bun](https://bun.sh) server (`minimail.ts`) and one HTML page (`index.html`). The server talks to your mailbox over IMAP and SMTP; the page gives you three calm columns (folders, messages, reader) with no lines, no badges and no colors except for errors. It defaults to iCloud Mail, including custom domains on iCloud+, and works with any IMAP/SMTP provider.

## Features

- **Folders, list, reader.** The latest 100 messages per folder, newest first. Unread is bold, nothing else shouts.
- **Search** across subject, sender, recipients and body (server-side IMAP search).
- **Quick actions on hover.** Archive, delete, mark read/unread and star, right on the list row.
- **Reply, reply all, forward** with proper `In-Reply-To` / `References` headers, so threads stay threaded in other clients.
- **Private by default.** HTML mail renders in a sandboxed iframe with a strict CSP: no scripts, and remote (tracking) images stay blocked until you click *Show*.
- **Attachments** download straight from the server; inline `cid:` images are embedded.
- **Sent copies.** Outgoing mail is appended to your Sent folder.
- **Light and dark** themes that follow your system.
- **Auto-refresh** every 60 seconds while the tab is visible.

## Quick start

You need [Bun](https://bun.sh) 1.1 or newer. Dependencies (`imapflow`, `mailparser`, `nodemailer`) are installed automatically on first run.

```bash
git clone https://github.com/jacjacek/minimail.git
cd minimail
cp .env.example .env   # then fill it in
bun minimail.ts        # → http://localhost:8025
```

### iCloud setup

1. Go to [account.apple.com](https://account.apple.com) → **Sign-In and Security** → **App-Specific Passwords** and create one (e.g. "minimail").
2. In `.env`, set:
   - `EMAIL`: your Apple ID / iCloud address
   - `PASSWORD`: the app-specific password (not your Apple ID password)
   - `FROM` (optional): the sender shown to recipients, e.g. `"Your Name <you@yourdomain.com>"` for a custom domain

## Configuration

All settings come from environment variables (Bun reads `.env` automatically).

| Variable | Default | Description |
|---|---|---|
| `EMAIL` | (required) | Login for IMAP and SMTP |
| `PASSWORD` | (required) | Password for IMAP and SMTP (app-specific password on iCloud) |
| `FROM` | `EMAIL` | Sender address for outgoing mail |
| `IMAP_HOST` / `IMAP_PORT` | `imap.mail.me.com` / `993` | IMAP server (TLS on 993) |
| `SMTP_HOST` / `SMTP_PORT` | `smtp.mail.me.com` / `587` | SMTP server (STARTTLS on 587, TLS on 465) |
| `HOST` / `PORT` | `127.0.0.1` / `8025` | Address the web server listens on |
| `APP_PASSWORD` | (unset) | Protects the web UI with HTTP Basic auth (any username) |

Without `APP_PASSWORD`, minimail only answers requests addressed to `localhost` / `127.0.0.1`. To run it on a server, set `APP_PASSWORD`, set `HOST=0.0.0.0`, and put it behind HTTPS.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Next / previous message |
| `e` | Archive |
| `#` / `⌫` | Delete |
| `s` | Star / unstar |
| `u` | Mark read / unread |
| `r` / `a` / `f` | Reply / reply all / forward |
| `c` | New message |
| `/` | Search |
| `⌘↵` | Send |
| `Esc` | Close the message or the composer |

## Design

minimail follows a few strict rules: one background everywhere, no lines or borders, one color (reserved for errors), actions are words, icons only on controls without a label, and a pale surface only for the selection and the places you act on. Only things that float above the content (the composer, toasts) get their own background and shadow.

## Security notes

- Your mailbox password stays on the server in `.env` and never reaches the browser.
- `.env` is git-ignored. Never commit it.
- Mail HTML can't run scripts, submit forms or load remote content unless you allow images for that message.

## Roadmap

- Deploy to Cloudflare Workers
- Conversation threading
- Sending attachments
- Server-side drafts
- Message previews in the list
