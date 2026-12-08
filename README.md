# Itsuki

Itsuki is a WhatsApp bot built on [Baileys](https://github.com/WhiskeySockets/Baileys).
It was written from scratch against the Baileys API. Its behavior was informed
by the author's prior bot, and no code was carried over from any previous base.

## Features

Commands use the configured prefix (`.` by default). Unknown commands get a
fuzzy suggestion; the router enforces ban, cooldown, anti-spam, and
owner/admin gates, and denies fail-closed when identity cannot be resolved.

| Command | Description |
| --- | --- |
| `.ping` | Replies with pong and the message-age latency. |
| `.menu`, `.help` | Lists the registered commands. Only commands that exist are listed. |
| `.diag` | Owner-only. Reports live row counts for contacts, labels, messages, and LID mappings. |
| `.afk [reason]`, `.afk off` | Sets or clears AFK status. AFK clears automatically when the user writes again, and users who mention an AFK user get a notice. |
| `.eval <code>` | Owner-only. Runs one self-contained async snippet with only the socket variable and the message context in scope. |
| `.sticker` | Converts the message's image or video, or the quoted message's media, into a sticker using the system ffmpeg binary. |

Core modules: connection lifecycle (QR and pairing code), SQLite auth state,
an own SQLite store (contacts, labels, messages, LID mappings, group-metadata
cache, users), LID/PN identity resolution, a single consolidated event
consumer, a send adapter with per-chat ordering and relay-fragment validation
derived from the installed proto schema, and media download with reupload.

## Requirements

- Node.js >= 20.0.0
- `ffmpeg` system binary (sticker conversion and Baileys thumbnails)
- Build tools for `better-sqlite3` (python, make, g++)

## Install

```sh
npm install
```

Dependencies are pinned exactly in `package.json`, including the proto schema
revision. Install-script approval for the pinned packages is recorded in
`package.json` (`allowScripts`), which npm honors on install.

## Configuration

Copy `config.example.js` to `config.js` and fill in the real values. `config.js`
and `.env` are gitignored and exist only on the server. When `config.js` is
absent, built-in defaults apply. The keys the bot reads:

- `botName`, `logLevel`
- `prefixes`, `mainPrefix` — command prefixes; the main prefix is tried first
- `staff.owners`, `staff.admins` — owner and admin JIDs (bare numbers are treated as phone numbers)
- `auth.method` — `'pairing'`, `'qr'`, or empty for auto
- `auth.pairingNumber` — phone number used for pairing-code login
- `auth.customCode`, `auth.useCustomCode` — custom pairing code, exactly 8 characters
- `toggles.desktopBrowser`, `toggles.markOnlineOnConnect`
- `antiSpam.windowMs`, `antiSpam.maxCommands`
- `messages.retentionMaxPerChat`, `messages.retentionMaxAgeDays`, `messages.groupMetadataTtlMs`

Never commit real numbers, pairing codes, or tokens.

## Running

```sh
npm start
```

On first boot the bot waits for pairing (QR code or pairing code) and creates
`session/` automatically. `session/` holds `auth.sqlite` and `store.sqlite`.

On Pterodactyl, set the startup command to `npm start` and keep `session/` on
a persistent volume: deleting it forces re-pairing and loses the local store.
On restart the bot reconnects with the saved credentials and does not re-pair.
SIGINT/SIGTERM shuts down cleanly: the socket is destroyed, the store and auth
handles are closed, and the process exits.

## Development

```sh
node --check <file>
```

Code uses 4-space indentation. Comments stay minimal and meaningful: they
explain non-obvious logic, edge cases, or constraints, never the development
process, and there are no decorative comment blocks. JSDoc documents exported
APIs.

## Security

No secrets are committed to this repository: `session/`, `.env`, `config.js`,
and `*.sqlite` files are gitignored. The `.eval` command is owner-only and its
snippet scope has no access to the config object or the auth handle.

## License

MIT. See [LICENSE](LICENSE).
