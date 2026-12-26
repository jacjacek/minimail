# <img src="public/icon-192.png" width="44" height="44" align="center" alt=""> minimail

A quiet, keyboard-first mail client that runs in your browser. Your inbox updates as mail arrives, replies stay together, and drafts live in your mailbox so you can finish them in another app.

It opens the mailbox you already have over IMAP and SMTP, with iCloud Mail as the default. There's no new address and nothing to move: your mail, drafts and folders stay where they are, and if you stop using minimail, nothing changes. Run it locally with Bun or host it on Cloudflare Workers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="minimail with folders on the left, the conversation list in the middle and an open conversation on the right">
</picture>

**[Try it on a sample mailbox](https://mail.walasek.xyz)**. It's the real interface, and it runs entirely in your browser.

## Run it locally

Install [Bun](https://bun.sh) 1.1 or newer, then clone the repository and copy the settings file.

```bash
git clone https://github.com/jacjacek/minimail.git
cd minimail
bun install
cp .env.example .env
```

Set `EMAIL` and `PASSWORD` in `.env`. For iCloud, use an app-specific password. Replace the example `FROM` address with your own, or remove it to send from `EMAIL`.

Run `bun start` and open [localhost:8025/app](http://localhost:8025/app) for your mailbox. The root URL serves a public introduction. It shows the real interface on a sample mailbox ([/demo](public/demo.js)), which runs entirely in the browser and never touches your mail. By default, only your computer can reach the local server.

<details>
<summary><a name="icloud-setup"></a>iCloud, aliases and other mailbox settings</summary>

For iCloud, open **Sign-In and Security → App-Specific Passwords** in your [Apple Account](https://account.apple.com). Create a password for minimail and use it as `PASSWORD`.

<a name="configuration"></a>

| Setting | What to use |
| --- | --- |
| `EMAIL`, `PASSWORD` | Your IMAP and SMTP login |
| `FROM` | Sender address, optionally with a display name. Defaults to `EMAIL`. |
| `ALIASES` | Comma-separated addresses your provider lets you send from, including iCloud+ custom-domain addresses. Replies use the address the message came to. |
| `IMAP_HOST`, `IMAP_PORT` | Default to `imap.mail.me.com` (`imap.gmail.com` for a Gmail address) and `993` (TLS) |
| `SMTP_HOST`, `SMTP_PORT` | Default to `smtp.mail.me.com` (`smtp.gmail.com` for a Gmail address) and `587` (STARTTLS). Port `465` uses TLS. |
| `CALDAV_URL` | Where your calendars are (CalDAV). Defaults to iCloud's when your mail is there; mail anywhere else, Gmail included, has no calendar until you set one. Set another provider's address, or `off` for no calendar. |
| `CALDAV_USER`, `CALDAV_PASSWORD` | Login for the calendar, if it differs from `EMAIL` and `PASSWORD` |
| `HERE_KEY` | An API key from [HERE](https://platform.here.com), for the time it takes to drive to an event with the traffic of that hour. Without it, the time is for empty roads. You can also paste the key in the app: the form of an event you drive to asks for it under **Travel**. |
| `NAME` | Account name in the sidebar. Defaults to `EMAIL`. |
| `HOST`, `PORT` | Local listening address and port. Default to `127.0.0.1` and `8025`. |
| `APP_PASSWORD` | Password for signing in to minimail. Required on Cloudflare and when listening beyond loopback. |
| `DATA_DIR` | Local storage directory for sessions, passkeys, notification devices, rules, scheduled jobs and accounts added in the app. Defaults to `.minimail`. |
| `SMTP_DEBUG` | Set to `1` for SMTP logs when diagnosing send errors. |

<a name="accounts"></a>

For another mailbox, open **Accounts** in the sidebar and type its address and an app password. minimail signs in to it first, and the account opens at once, with nothing to set on the server and no restart. Gmail and iCloud need nothing else; for another provider, the form also asks for its IMAP and SMTP servers. The same dialog changes the password later or removes the account.

A Google account can also be opened with **Sign in with Google** in the same dialog, without an app password. Google does this only for apps it knows, so the first time the dialog walks you through making an OAuth client of your own in Google Cloud: a project, its audience (**External**, published) and a **Web application** client with minimail's address and `/app` as the redirect URI. It works for every Google account after that. Google warns that it hasn't verified the app, as it's only yours. Leave the app unpublished and Google ends each sign-in after 7 days. Change your Google password and it asks you to sign in again.

You can set more accounts on the server instead, as `EMAIL_2` and `PASSWORD_2`. They have settings the form doesn't, such as aliases and a calendar. You can suffix the sender, alias, name, mail server and calendar settings the same way, up to account 9. An account without its password is left out. See [.env.example](.env.example).

<a name="gmail"></a>

For Gmail, turn on 2-Step Verification in your [Google Account](https://myaccount.google.com/security), create a password for minimail under [App passwords](https://myaccount.google.com/apppasswords) and type it in **Accounts** with your address, or set it as `PASSWORD` next to `EMAIL`. For Google Workspace on your own domain, the servers are `imap.gmail.com` and `smtp.gmail.com`. Gmail's labels show as folders. Archiving takes a message out of the Inbox and leaves it in **All Mail**, and snoozed mail waits under a label called **Snoozed in minimail**.

<a name="deliverability"></a>

For a custom sender domain, iCloud signs outgoing mail with DKIM. To publish a monitoring-only DMARC policy, add a TXT record at `_dmarc.yourdomain.com` with the value `v=DMARC1; p=none`.

</details>

<details>
<summary><a name="deploy-to-cloudflare-workers"></a>Deploy to Cloudflare Workers</summary>

1. Use a domain whose DNS is on Cloudflare. Set the custom domain under `routes` in [wrangler.jsonc](wrangler.jsonc).
2. Deploy the Worker and set the mailbox credentials and minimail sign-in password.

   ```bash
   bunx wrangler deploy
   bunx wrangler secret put EMAIL
   bunx wrangler secret put PASSWORD
   bunx wrangler secret put APP_PASSWORD
   ```

3. Set any optional mailbox settings the same way, or in the Cloudflare dashboard under the Worker's **Settings → Variables and Secrets**. Then open your domain and sign in. Add more mailboxes there, under [**Accounts**](#accounts). For local Worker development, put the same values in `.dev.vars` and run `bunx wrangler dev`.

GitHub Actions checks every push and pull request. Pushes to `master` also deploy when the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured.

</details>

## Using minimail

Press `/` to search, `c` to compose or `?` to see all shortcuts. On a phone, choose **Add to Home Screen** to open minimail as an app.

<details>
<summary><a name="features"></a>Reading, composing and organizing mail</summary>

- Read a conversation with your sent replies in place. Older messages collapse to one line and quoted history folds behind `···`. Search across folders or use **Show original** to inspect a message.
- Drop or paste attachments into a draft. Forwarding keeps them. Images and PDFs open in the browser, and other files download. The total attachment limit is 20 MB per message.
- A reply you started and closed waits under the conversation it answers, and the list marks that conversation **Draft**. Tap it, or **Reply**, to pick up where you left off.
- Compose with address suggestions, aliases, bold text, links, lists and a signature. **Send later** schedules a draft even if you close every tab. For an immediate send, you have five seconds to undo.
- Archive, move, delete or mark conversations as spam individually or in batches. Press `z` to undo. Snooze a conversation to bring it back to the inbox unread at a time you choose. **Snoozed**, **Drafts** and **Spam** show among the folders only when there's something in them.
- Sort new mail with rules. A rule says which mail it's for (who it's from or to, its subject, words in it, or any search filter such as `has:attachment`) and what happens to it: it goes to the Archive, a folder, Spam or Trash, or stays in the Inbox, and it can be marked read or starred too. **Rules**, below the folders, lists them, and the one you pick opens beside the list (on a phone, over it) to change or delete. **New rule** opens an empty form, and **Rule for mail like this…** in a conversation's menu and **Rule for this search…** in the list's menu while you search open it filled in where the conversation is, and you're back there once you're done. The form lists the mail in the Inbox the rule finds, to sort along with new mail or leave where it is. Nothing happens until you save, and Undo puts everything back. Leave a rule half done, and **Keep editing** brings it back. There's one rule for the same mail: adding it again changes the one you have. Rules sort mail as it arrives, even with minimail closed. Mail they move away doesn't notify you.
- Choose **Keep mail out of Spam** in the list's menu to switch off the spam filter and decide with your rules instead. Within a couple of minutes, minimail moves whatever new mail lands in Spam back to the Inbox, whatever put it there, and your rules sort it like any new mail. Mail you or a rule send to Spam in minimail stays there. Mail you move to Spam in another app comes back once and stays if you move it there again. Mail already in Spam when you turn it on stays there.
- Click a sender's name to see who really sent the message: the server it came through and the SPF, DKIM and DMARC results. The card warns when the name shows a different address or the checks fail.
- See your calendar in **Calendar**, below the folders: the month, what's on from the day you pick, and beside them a day, three days or the week by the clock. Click an event for a card about it, or a free place there for a new one at that time. On a phone, choose between the month and the days at the top, and swipe to go on to the next ones. It's the calendar you already have, iCloud's by default, so what you add here is on your phone too. Add, change and delete events, each with Undo. **New event…** in a conversation's menu starts one named after it. An event can repeat (every other Tuesday, the last weekday of the month) until a day you pick, alert you twice, invite people and have a place and notes; **More options** adds its time zone, a link, files, and whether you're free all the same. Type a name or an address into **Where** and pick what's found: the event gets the exact address and a spot on the map. Say once where you set out from, and by car, bike or on foot, and minimail works out how long the way takes and offers alerts for when it's time to leave, or up to an hour before that. With a [`HERE_KEY`](#configuration), a car's way has the traffic expected at that day and hour in it, and an **Electric** one also uses the bus lanes. On the day, from two hours before the first of those alerts, the server works the way out again as the traffic changes and moves the alerts in your calendar. It leaves alone a travel time you chose yourself, and events with guests, who would hear of each change. Guests and files need a calendar server that sends invitations and keeps files; the form shows them when yours does. Changing or deleting a repeating event is for the day you opened or for all of them. Alerts come from your phone's calendar, not from minimail.
- Write things down in **Notes**, below the folders. A note saves itself as you write. Each one is a message in a folder of your mailbox, **Notes in minimail**, so with iCloud Mail your notes are kept in iCloud, and you can read them in the Mail app or on iCloud.com too. Move a mail into that folder from another app, and it's a note as well; change it here, and the mail itself, with any files it had, goes to Trash. Without a connection your words wait in the browser and are saved once there is one, and a note changed on two devices at once is kept both ways. A deleted note goes to Trash, with Undo. These are minimail's own notes: Apple has no way for an app like this to reach the ones in its Notes app, so those don't show here.
- Accept or decline calendar invitations from the reader. What you accept is added to your calendar, and **See the day** shows what else is on. Unsubscribe there too when the sender provides an unsubscribe option.

</details>

<details>
<summary><a name="keyboard-shortcuts"></a>Keyboard shortcuts and search filters</summary>

| Keys | Action |
| --- | --- |
| `j` / `k` or `↓` / `↑` | Next / previous conversation |
| `n` / `p`, then `o` | Step between messages, then expand or fold one |
| `e` / `#` or `⌫` | Archive / delete |
| `v` / `!` / `b` | Move / mark as spam or not spam / snooze |
| `s` / `u` / `x` | Toggle star / read status / selection. Shift-click selects a range. |
| `r` / `a` / `f` | Reply / reply all / forward |
| `g` then `i` / `s` / `d` / `a` / `c` / `n` | Go to Inbox / Sent / Drafts / Archive / Calendar / Notes |
| In the calendar: `1` / `3` / `7` | Show a day, three days or the week |
| In the calendar: `←` / `→`, `n` / `p`, `t` | The days before / after, next / previous month, today |
| In the calendar: `c` / `e` / `#` | New event / edit / delete |
| In the notes: `j` / `k`, `↵`, `c` / `#`, `/` | The next / previous one, write in it, new / delete, search |
| `⌘K` | Open the command palette |
| `⌘B` / `⌘K` / `⌘↵` | Bold / insert link / send while composing |
| `Esc` | Close the conversation or composer. Drafts are kept. |

<a name="search"></a>

Search looks in the subject, sender, recipients and body. Try `in:all from:anna has:attachment newer:7d` to find recent mail from Anna with files.

| Filter | Examples |
| --- | --- |
| Sender, recipient or subject | `from:anna`, `to:bob`, `subject:"umowa najmu"` |
| State and attachments | `is:unread`, `is:read`, `is:starred`, `is:answered`, `has:attachment` |
| Date and size | `after:2026-01-01`, `before:2026-06`, `newer:7d`, `older:1y`, `larger:5M`, `smaller:100K` |
| Folder | `in:sent`, `in:Work`, or `in:all` for every folder except Drafts, Trash and Spam |

</details>

<details>
<summary><a name="on-a-phone-or-tablet"></a>Phone gestures and notifications</summary>

In the inbox, swipe left to archive or right to toggle read status, or choose what each way does under **Swipe actions…** in the list's menu. Hold a conversation to select it, then tap others to act on them together. Pull down to refresh. Drag from the left edge of the list, or tap the folder name above it, and the list slides aside for your folders; drag it back or tap its edge to close them. On the Home Screen, minimail doesn't zoom. The back gesture or Android back button takes you from the reader to the list, and closes the folders.

Turn on notifications in **Settings** to see new mail and the unread badge even when minimail is closed. On iPhone and iPad, add minimail to the Home Screen first (iOS or iPadOS 16.4 or newer).

</details>

## Development

<a name="checks"></a>

The interface has no framework and no build step. The browser loads the files in [public/](public/) as they are.

Run `bun run check` for TypeScript checks, tests and a dry-run Worker build.

<details>
<summary><a name="how-it-fits-together"></a>Code and storage</summary>

- <a name="design"></a>[public/](public/) holds the single-page interface, composer and service worker. The desktop layout has three columns for folders, conversations and the reader. On a phone you see one view at a time, with the folders in a drawer under the list. Light and dark themes follow the system.
- [src/core.ts](src/core.ts) talks to IMAP and SMTP. Saving a draft replaces the previous version in Drafts and keeps its message ID. The server copies existing attachments when you save.
- [src/calendar.ts](src/calendar.ts) reads and writes events over CalDAV ([src/events.ts](src/events.ts) is what's in their files, [src/way.ts](src/way.ts) finds how long the way there takes, and [src/leave.ts](src/leave.ts) looks at it again on the day). They stay on the calendar's own server, and the browser keeps the month you last looked at for offline reading.
- [src/notes.ts](src/notes.ts) keeps each note as a message in a folder of the mailbox. A changed note is a new message that takes the place of the old one. The browser keeps the list for offline reading, and words not saved yet until they are.
- [src/accounts.ts](src/accounts.ts) reads the accounts from the settings and from the form, and [src/google.ts](src/google.ts) signs in with Google. [src/app.ts](src/app.ts) handles accounts, sign-in, live updates, snooze and scheduled sends. [src/rules.ts](src/rules.ts) keeps the rules and runs them when IMAP IDLE reports new mail, when a page opens, and every two minutes. They act only on mail that arrived since their last run. Mail you move back to the Inbox stays there. [minimail.ts](minimail.ts) runs it locally with Bun. On Cloudflare, [src/worker.ts](src/worker.ts) serves the page and routes the API to a Durable Object that manages the mail connection and scheduled jobs.
- The server keeps each account's Inbox list as it last read it. A page shows that list at once and then asks the mailbox for a fresh one. A notification brings the list along, so the new mail is there when you open minimail.
- The browser opens minimail from its own copy of the page, then looks for a newer version and offers to reload when there is one. It also remembers folder lists and up to 600 fetched messages for offline reading. If the server is unavailable while you write, the browser keeps a copy of the draft.

</details>

<details>
<summary><a name="security-notes"></a>Security and privacy</summary>

- Mailbox passwords stay on the server and are never sent back to the page. Those you set are in `.env` or Cloudflare secrets; both `.env` and `.dev.vars` are git-ignored. Those of accounts added in the app are kept with minimail's other data: in the Durable Object's storage on Cloudflare, or in `.minimail/data.json`, which only your user can read. Removing the account deletes its password. For an account opened with Google, a token is kept instead of a password, next to your OAuth client's secret, and removing the account also ends minimail's access at Google. A HERE key pasted in the app is kept there too.
- Sign in with a password or register a passkey. Sessions last a year and can be revoked individually in **Settings**. For sign-in, the server stores only token hashes, and it limits repeated password attempts. HTTPS session cookies use `HttpOnly`, `Secure` and `SameSite=Strict`.
- Besides your settings, the server stores the senders, subjects and previews of your Inbox list, so it can show the list at once. The messages themselves stay in your mailbox.
- HTML mail renders in a sandbox. Scripts and forms are blocked. Remote images load as they would in most mail apps.
- Each sender's picture comes from Gravatar, which is asked by a hash of their address. Without one, their initials show.
- An event's address is looked up as you type by [Photon](https://photon.komoot.io), and the way there by [OSRM](https://routing.openstreetmap.de), both on [OpenStreetMap](https://www.openstreetmap.org/copyright) data, or by [HERE](https://www.here.com) if you gave it a key. Your browser asks Photon, which gets what you typed in **Where** or **From**, about where the other place is, and your IP address, as any site does. The server asks OSRM or HERE, which gets the two places, HERE also when you have to be there, and nothing about you. Neither gets anything else about the event.
- Push notifications carry no message content. Your device fetches the sender and subject directly from minimail.

</details>
