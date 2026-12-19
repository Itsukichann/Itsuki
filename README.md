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
| `.menu`, `.help` | Lists the registered commands as an interactive list message, grouped by category; tapping a row runs that command. Falls back to plain text when sending the list fails. |
| `.tombol <teks> \| <label>:<id> \| ...` | Sends a reply-buttons message (max 3 buttons). A tap runs the command whose bare name matches the button id; other ids are ignored. |
| `.list <teks> \| <tombol> \| <section> ; <baris>:<id> \| ...` | Sends a list message. A tap runs the command whose bare name matches the row id; other ids are ignored. |
| `.riwayat @anggota` | Group admins only. Shares the stored group history (max 100 messages, 30 days) with the mentioned members. New members receive the stored history automatically when they join; disable with `toggles.autoShareGroupHistory`. |
| `.moderiwayat admin\|semua` | Group admins only. Sets who may share group history: admins only or all members. |
| `.add`, `.promote`, `.demote`, `.kick` `[@orang\|nomor\|reply pesan]` | Group admins only. Adds, promotes, demotes, or removes one member, targeted by reply, mention, or number. Also: `.subject`, `.description`, `.lock on/off`, `.announce on/off`, `.invite`, `.requests`, `.approve`/`.reject`, `.approval on/off`, `.ephemeral off/24h/7d/90d`. |
| `.tiktok <url>`, `.tt`, `.ttdl` | Downloads a TikTok video or photo slide: album for slides, photolive clips as motion photos inside the slide album (cover parent plus hidden motion child; a single photolive sends its cover image first, then the motion photo), slideshow video, and an MP3 audio version. URL from the argument or a replied message. |
| `.instagram <url>`, `.ig` | Downloads an Instagram post, carousel, or reel at the best available resolution, with an MP3 for videos. Stories are refused; they need a logged-in session. |
| `.x <url>`, `.twitter` | Downloads an X post: photos as an album, videos with an MP3 version, text and stats in the caption. `.x stalk <username>` shows a profile. |
| `.facebook <url>`, `.fb` | Downloads a Facebook reel or post: video with an MP3 version, photos as an album. |
| `.threads <url>`, `.th` | Downloads a Threads post: photos, carousel, or video with an MP3 version. `.threads stalk <username>` shows a profile. |
| `.youtube <url>`, `.yt`, `.ytdl` | Downloads a YouTube video up to 720p (100 MB cap) plus an MP3 audio version. |
| `.mega <url>` | Downloads a file from a Mega link (max 100 MB) and sends it back by type: image, video, audio, or sticker, otherwise as a document with its original name. Folder links are not supported. |
| `.gdrive <url>`, `.drive` | Downloads a publicly shared Google Drive file (max 100 MB) and sends it back by type: image, video, audio, or sticker, otherwise as a document with its original name. |
| `.mediafire <url>`, `.mf` | Downloads a file from a MediaFire link (max 100 MB) and sends it back by type: image, video, audio, or sticker, otherwise as a document with its original name. Upload is not supported; MediaFire requires an account for it. |
| `.pixeldrain <url>`, `.pd` | Downloads a file from a Pixeldrain link (max 100 MB) and sends it back by type. Upload is not supported; Pixeldrain requires an API key for it. |
| `.pinterest`, `.pin` | Pinterest: `.pin <url>` downloads a pin, `.pin search <query>` searches pins, `.pin video <query>` searches videos, `.pin user <query>` searches users, `.pin stalk <username>` shows a profile and its boards, `.pin pins <username>` shows recent pins. |
| `.pixiv` | Pixiv: `.pixiv <url/id>` downloads an artwork, `.pixiv search <query>` searches artworks, `.pixiv video <query>` searches ugoira animations, `.pixiv stalk <user id>` shows a profile, `.pixiv works <user id>` shows recent artworks. |
| `.danbooru`, `.dbooru` | Danbooru: `.danbooru search <tag>` searches posts (rating:g), `.danbooru <url/id>` downloads a post, `.danbooru video <tag>` searches videos, `.danbooru r18 <tag>` searches 18+ posts, `.danbooru stalk <user>` shows an uploader profile, `.danbooru tag <word>` suggests tags. |
| `.bluesky`, `.bsky` | Bluesky: `.bsky <post url>` downloads a post, `.bsky search <query>` searches posts, `.bsky user <query>` searches users, `.bsky stalk <handle>` shows a profile, `.bsky posts <handle>` shows recent posts. |
| `.soundcloud`, `.sc` | SoundCloud: `.sc <track url>` downloads audio, `.sc search <query>` searches tracks, `.sc user <query>` searches users, `.sc stalk <profile url>` shows a profile. |
| `.bilibili`, `.bili` | Bilibili: `.bili <video url / BV id>` downloads a video, `.bili search <query>` searches videos, `.bili stalk <mid>` shows a profile. |
| `.tumblr` | Tumblr: `.tumblr <post url>` downloads a post, `.tumblr search <query>` searches posts, `.tumblr stalk <blog>` shows a blog profile. |
| `.mastodon`, `.masto` | Mastodon: `.masto <post url>` downloads a post, `.masto search <query>` searches accounts, `.masto tag <hashtag>` shows hashtag posts, `.masto stalk <acct>` shows a profile, `.masto posts <acct>` shows recent posts. |
| `.rule34video`, `.r34v` | Rule34Video (18+): `.r34v <video url>` downloads a video, `.r34v search <query>` searches videos, `.r34v tag <tag>` lists a tag, `.r34v stalk <member id / member or model url>` lists a member's or model's videos. |
| `.github <url>`, `.gh`, `.gitclone`, `.gitdl`, `.gclone` | Downloads a public GitHub repository as a zip of its default or named branch, a single file from a blob or raw link, or a release asset (max 100 MB), through the official GitHub API without a token. |
| `.npm search <query>`, `.npm <name>[@version]`, `.npmdl` | Searches npm (up to 250 results) or downloads a package tarball by name, name@version, or npmjs.com link, through the official npm registry API. |
| `.tourl` | Uploads the message's or quoted message's media and replies with a shareable URL. Images go to a private image host; other files get an unlisted link that expires in 24 hours. |
| `.transferit [hari]` | Uploads the message's or quoted message's media (max 100 MB) to Transfer.it anonymously and replies with the transfer link, valid 90 days by default or the given number of days (1-365). With a transfer.it link instead, downloads its files and sends them back by type. |
| `.sfile [nama]` | Uploads the message's or quoted message's media (max 100 MB) to Sfile as a guest and replies with the share link; the optional name becomes the file name, with the extension added automatically. Sfile rejects video and audio extensions such as mp4, mp3, and ogg. With a Sfile link instead, downloads the file and sends it back by type. |
| `.cekai` | Checks whether an image or a long text looks AI-generated and replies with the assessment. |
| `.removebg`, `.rbg` | Removes the background of the message's or quoted message's image or sticker and sends the result as a PNG photo. |
| `.poll <judul> \| <opsi> \| <opsi>` | Sends a poll. An option can carry a hidden action, for example `Text1=.ping`: tapping it runs that command. Giving every option an image URL, `Nama=https://...`, sends an image poll instead, and replying to an album with `.poll Judul | Nama 1 | Nama 2` turns its photos into image options with those labels in order. |
| `.polladd <option>`, `.addoption` | Reply to a poll to add a new option through the encrypted poll add-option addon. Options added by others are decrypted and logged as `Opsi poll baru: …`. |
| `.event <judul> \| <deskripsi> \| YYYY-MM-DD HH:mm` | Sends an event invitation (WIB). Responses are re-emitted as plain text messages. |
| `.pollvote <opsi>`, `.vote` | Owner-only. Reply to a poll to vote as the bot by option name or number, comma-separated for several; `.pollvote -` clears the vote. |
| `.eventresponse going\|not\|maybe`, `.rsvp` | Owner-only. Reply to an event to respond as the bot through the encrypted event-response addon. |
| `.comment <teks>`, `.komentar` | Owner-only. Type it inside a community reply thread to comment through the encrypted comment addon; the thread parent is detected automatically. |
| `.polledit <nama> \| <opsi> \| <opsi>`, `.editpoll` | Owner-only. Reply to a poll the bot created to edit its name and/or options; empty parts stay unchanged. |
| `.eventedit <nama> \| <deskripsi>`, `.editevent` | Owner-only. Reply to an event the bot created to edit it, or `.eventedit batal` to cancel it. |
| `.labelai` | Owner-only. Reply to a message forwarded from a channel where the bot is admin to label it as AI content through MEX. |
| `.qresponse <jawaban>`, `.questionresponse` | Owner-only, from private chat so the command never shows in the channel. Forward the channel question post to the bot and reply with `.qresponse <jawaban>`. |
| `.adminreports on\|off\|list` | Group admins. Toggles member reports to group admins through a w:g2 iq (the app has no toggle for this in group permissions) and lists reported messages with their reporters. |
| `.report`, `.lapor` | Group only. Reply to a message to report it to the group admins; checks admin reports are enabled first and says so when they are not. |
| `.usernames` | Lists group participants who have a WhatsApp username, read from the raw stanza capture. |
| `.spr @user text` | Group only. Sends a private message only the mentioned member can read; other members receive an unreadable stanza. Replying to a member's message targets that member. Media works too: caption it with the command, or reply to media while mentioning the target. |
| `.tomp3`, `.mp3` | Converts the message's or quoted message's video, audio, or voice note to MP3. |
| `.tovn`, `.vn` | Converts the message's or quoted message's video or audio to a voice note with a waveform. |
| `.motion [caption]`, `.motionphoto` | Sends the message's or quoted message's GIF or video as a motion photo: the middle frame is the visible parent, the full source clip at its original duration (stream-copied untouched when it is already an H.264 MP4, sound kept; only sources over 60 seconds are trimmed to the center) is the hidden motion child. Not for channels, broadcast, or status. |
| `.spoiler [caption]` | Sends the message's or quoted message's image or video as spoiler media, hidden until tapped; the caption is spoiler-wrapped. Not for channels, broadcast, or status. |
| `.thumb`, `.thumbnail` | Reply to an image, video, document, or sticker pack to fetch its server-generated preview thumbnail (`thumbnailDirectPath`) without downloading the full media; falls back to the inline thumbnail. |
| `.nested`, `.bersarang` | Reply to a Lottie sticker, product message, music message, or carousel to download the media nested inside it (the `.was` sticker file, product/catalog images, music artwork, carousel card media), which Baileys' download path does not unwrap. |
| `.instant [caption]`, `.instants` | Sends the message's or quoted message's image or video as an Instant, which receivers expire 24 hours after sending. Private chats and groups only. |
| `.gif <kata kunci>`, `.gifs` | Searches the Klipy GIF panel and sends one result as a GIF with Klipy attribution; without keywords it sends a trending GIF. `.gif list <kata kunci>` lists the top results and `.gif <kata kunci> #<nomor>` sends a specific one. |
| `.hd` | Upscales the message's or quoted message's image 4x with a self-hosted Real-ESRGAN model; assets download on first use. Falls back to ffmpeg scaling when the model cannot run. |
| `.readviewonce`, `.rvo` | Reply to a view-once photo, video, voice note, or text to re-send it as an ordinary message. |
| `.autoread on\|off` | Owner-only. Marks every incoming message as read; persisted across restarts. |
| `.voip call\|link\|join\|play\|playvideo\|hangup\|status\|record` | Owner-only. Voice and video calls: place, join by link, play media into the call, optional recording converted to OGG Opus. |
| `.diag` | Owner-only. Reports live row counts for contacts, labels, messages, and LID mappings. |
| `.abprops [keyword]`, `.abp` | Owner-only. Fetches WhatsApp AB props gating for this account; with a keyword, lists matching config names and their values. |
| `.privacy [kategori nilai]` | Owner-only. With no argument, lists the account privacy settings fetched fresh from the server. With a category (`last`, `online`, `profile`, `status`, `groupadd`, `readreceipts`, `calladd`, `messages`) and a value valid for that category (`all`, `contacts`, `contact_blacklist`, `none`, plus `match_last_seen` for `online` and `known` for `calladd`), updates it through the matching Baileys privacy method and reads it back. The `status` category is the about text. For `last`, `profile`, `status` (alias `about`) and `groupadd`, `.privacy <kategori> list` shows the `contact_blacklist` exception list and `.privacy <kategori> add|remove <nomor>` edits it (mention or quoted sender also works); adding an exception also activates `contact_blacklist` mode. |
| `.appstate archive\|unarchive\|pin\|unpin\|mute <hours>\|unmute\|read\|unread\|star\|unstar` | Owner-only. Applies an app-state (syncd) mutation to the current chat so it syncs to the phone; `star`/`unstar` act on the replied message. |
| `.schedule <minutes> <text>`, `.jadwal` | Owner-only. Schedules a text message, or a replied image/video with optional caption, 10 minutes to 14 days ahead (server rejects sooner). `.schedule list` lists active entries; `.schedule cancel <id>` (or `.schedule batal <id>`) cancels one. |
| `.afk [reason]`, `.afk off` | Sets or clears AFK status. AFK clears automatically when the user writes again, and users who mention an AFK user get a notice. |
| `.eval <code>` | Owner-only. Runs one self-contained async snippet with only the socket variable and the message context in scope. |
| `.sticker [pack \| author] [emoji]` | Converts the message's image or video, or the quoted message's media, into a sticker using the system ffmpeg binary. An emoji-only part (`.sticker 😂❤️`, or after `pack \| author \| 😂`) becomes the sticker's emoji tags, at most three, so it can surface in the receiver's sticker search and suggestions. |
| `.stickeraudio`, `.sa`, `.as` | Makes a sticker with sound in two steps: send an image, video, or sticker captioned `.sa`, then audio (max 30 seconds) captioned `.sa`. Replying to a video with `.sa` uses the video's own audio; `.sa custom` waits for a separate audio. Videos are at most 10 seconds. Emoji tags work like `.sticker` when given on the finishing step. |
| `.stickerpack`, `.spack` | Builds a sticker pack in steps: send images or stickers captioned `.spack` (at least 3), then `.spack Pack Name` to send it with the custom Itsuki pack thumbnail. `.spack batal` clears the list. |
| `.wspack`, `.wapack` | Lists first-party WhatsApp sticker packs; `.wspack <id/number>` sends one with the custom Itsuki pack thumbnail, including sticker sounds when the store serves the sound supplement. |
| `.test` | Replies `Test OK.` |
| `.save <path>`, `.sv`, `.sf` | Owner-only. Saves the replied media or text to the given path inside the bot directory. JavaScript files are syntax-checked before saving; files larger than 10 MB are refused. |
| `.delfile <path>`, `.del` | Owner-only. Deletes one file inside the bot directory. |
| `.reload` | Owner-only. Re-scans the command and event-handler directories and replaces the loaded plugins without a restart. Files that fail to load are reported with their error. |

Core modules: connection lifecycle (QR and pairing code), SQLite auth state,
an own SQLite store (contacts, labels, messages, LID mappings, group-metadata
cache, users), LID/PN identity resolution, a single consolidated event
consumer, a send adapter with per-chat ordering and relay-fragment validation
derived from the installed proto schema, and media download with reupload.
A group send that fails with a session-like error resets the group's
sender-key memory and is retried once inside the send adapter.
The adapter accepts a `groupStatus` option for group status posts and
for reactions and deletes targeting one, and message contexts expose
`isGroupStatus` plus a parsed `statusMention` notice.
An event-handler registry auto-loads handlers from `src/events/<event>/`,
a reload command re-scans both plugin registries without a restart, an
owner notifier sends connect and error notices to configured owners, and
Decrypted message add-ons (edits, poll votes, reactions, event responses)
are re-emitted as ordinary text messages. An add-on that arrives before
its parent message is stored (reactions, poll votes, event responses,
comments) is deferred in the store and replayed once the parent shows
up through history sync or a later upsert; deferred add-ons expire
after a day. View-once media is requested
again and stored in full, so `.readviewonce` can re-send it; this relies
on the postinstall patch in `scripts/patch-baileys-viewonce.js`. Runs on Baileys 7.2.4: reply buttons go out as native-flow quick replies, and sticker packs use the native `stickerPack` send (sound and newsletter packs keep the hand-built path). Photo albums carry ffmpeg-generated thumbnails, since Baileys
only computes them when sharp or jimp is installed. Image sends go
out as paired HD uploads when the media is large enough: an SD parent
(longest edge 1600) carrying the caption, with the HD version
(longest edge 2560) hidden behind it for receivers whose download
quality asks for it. Video sends stay single (the SD parent looked
worse and transcoding was slow) but carry a streamingSidecar, so
receivers can play them before the download finishes. Animated sticker
sends carry a firstFrameSidecar and firstFrameLength, so receivers can
show the first frame before the download finishes. Progressive JPEG
image sends carry a scansSidecar and scanLengths, so receivers can
show a preview from the first scans before the download finishes;
paired JPEGs are encoded progressive when sharp is available. Large document,
image, and video uploads resume from the server's byte count when
the first attempt drops on a network error, instead of restarting
from zero. Re-sending identical media bytes reuses the earlier upload
for seven days instead of encrypting and uploading again. Channels,
broadcast, status, view-once, GIF-playback, PTV, scheduled sends,
stickers, audio, and documents stay single sends.
Guard helpers (`src/lib/guards.js`) let handlers check ownership, staff,
group chats, and group admins with fail-closed semantics.

## Event handlers

Handlers live in `src/events/<event>/`, where the directory name is the
Baileys event key (`messages.upsert`, `group-participants.update`, and so
on). `connection.update` and `creds.update` are reserved for the lifecycle
and cannot carry handlers. Each file exports one function; every handler
for an event runs in file order, and a throwing handler never stops the
others. Handlers for `messages.upsert` receive the same message context
as commands (`m`, with `m.body`, `m.reply`, and the rest); handlers for
other events receive the raw event payload. Both styles receive
`{ suki, store, features, logger, staff }`. New, edited, or deleted
handler files take effect after `.reload` or a restart.

Guard helpers in `src/lib/guards.js` work with either style:

| Helper | Use |
| --- | --- |
| `identityFrom(source)` | Normalizes a message context, an event payload, or a JID string into a sender key. Unresolvable input yields an empty key, which denies every fail-closed gate. |
| `isOwnerOf(source, staff)` | True only when the actor's phone-number JID matches an owner. LID-only identities never match. |
| `isStaffOf(source, staff)` | True when the actor matches an owner or an admin. |
| `isGroupJid(jid)` | True for group chat JIDs. |
| `isGroupAdmin(store, chatJid, source)` | True when the actor is a group admin according to the cached metadata; denies when metadata is missing or unreadable. |

## Owner notices

When owners are configured, the bot sends a short message to every owner
on each connection: online status, time, connect count, and any plugins
that failed to load, with the load error included. Runtime errors are
sent the same way, throttled to one notice per module and error code
every five minutes, with repeats counted. Notices raised before the
first connection are queued and flushed after it.

## Requirements

- Node.js >= 20.0.0
- Git (to clone the repository)
- `ffmpeg` and `ffprobe` system binaries, available on `PATH` (sticker and media conversion, thumbnails, and media probing; both ship in the same ffmpeg package on most systems)
- Build tools for `better-sqlite3` (on Linux: `build-essential` and `python3`; on macOS: Xcode Command Line Tools; on Windows: Visual Studio Build Tools)

## Install

Clone the repository and enter its directory:

```sh
git clone https://github.com/Itsukichann/Itsuki.git
cd Itsuki
```

Install the dependencies:

```sh
npm install
```

Most dependencies are pinned exactly in `package.json`, including the proto
schema revision; `syntax-error` and the optional `sharp` use caret ranges.
A postinstall script patches the installed Baileys for view-once
reading; it is idempotent and runs on every install.

The downloader and uploader commands load small scraper modules from
`src/scrapers/` on demand. Real scrapers are not part of this repository;
only an example scraper ships, so a fresh clone boots and those commands
reply that their scraper is unavailable until one is added. See
`src/scrapers/README.md`. Install-script approval for the pinned packages is recorded in
`package.json` (`allowScripts`), which npm honors on install.

## Configuration

Copy the example config and fill in your own values:

```sh
cp config.example.js config.js
```

`config.js` and `.env` are gitignored and exist only on the server. When
`config.js` is absent, built-in defaults apply. The keys the bot reads:

- `botName`, `logLevel`
- `prefixes`, `mainPrefix` — command prefixes; the main prefix is tried first
- `staff.owners`, `staff.admins` — owner and admin JIDs (bare numbers are treated as phone numbers)
- `auth.method` — `'pairing'`, `'qr'`, or empty for auto
- `auth.pairingNumber` — phone number used for pairing-code login
- `auth.customCode`, `auth.useCustomCode` — custom pairing code, exactly 8 characters
- `toggles.markOnlineOnConnect`, `toggles.autoImportGroupHistory`, `toggles.autoShareGroupHistory`
- `toggles.statusSessionMode` — status session split mode (0 disabled, 1 receiver, 2 sender, 3 forced); unset means the Baileys default (1)
- `toggles.calls` — voice/video calls via `baileys-voip`; the call manager is created only when true (restart required)
- `calls.record`, `calls.maxMediaMB`, `calls.defaultAudio`, `calls.defaultVideo` — call recording and default media; recording defaults off and is toggled with `.voip record`, recordings are converted to OGG Opus and attached to the end-of-call owner notice, URL downloads cap at 100 MB
- `antiSpam.windowMs`, `antiSpam.maxCommands`
- `messages.retentionMaxPerChat`, `messages.retentionMaxAgeDays`, `messages.groupMetadataTtlMs`
- `messages.recentMessageCacheMax`, `messages.recentMessageCacheTtlMs` — sent-message retry cache; defaults 256 entries, no expiry

The two settings to fill in first: add your own number to `staff.owners` so
the owner-only commands (`.diag`, `.eval`, `.save`, `.reload`, `.voip`) work for you, and set
`auth.pairingNumber` if you want to log in with a pairing code instead of
scanning a QR code.

Never commit real numbers, pairing codes, or tokens.

## Running

```sh
npm start
```

On first boot the bot waits for pairing and creates `session/`
automatically. `session/` holds `auth.sqlite` and `store.sqlite`:
deleting it forces re-pairing and loses the local store. On restart
the bot reconnects with the saved credentials and does not re-pair.
SIGINT/SIGTERM shuts down cleanly: the socket is destroyed, the store
and auth handles are closed, and the process exits.

### Locally

Run `npm start` from the project directory. Pairing uses the QR code
printed in the terminal, or a pairing code when `auth.method` is set
to `'pairing'` in `config.js`. Stop with Ctrl+C; starting again
reconnects without re-pairing as long as `session/` is kept.

### Pterodactyl

Set the startup command to `npm start` and keep `session/` on a
persistent volume.

### Other hosts

Any host works as long as it keeps the process running and keeps
`session/` on persistent storage: a VPS under a process manager
(PM2, systemd), or a container with a persistent volume mounted
at `session/`. The requirements above (Node.js, ffmpeg, build
tools) apply wherever it runs.

## Updating

Pull the latest changes and reinstall, keeping `session/` in place:

```sh
git pull
npm install
```

Then start the bot again with `npm start`. Your pairing and local
store survive the update because they live in `session/`, which is
never tracked by git.

Plugin-only changes (new or edited commands and event handlers) do not
need a restart: save the files, then run `.reload` from the owner
account. Core changes (`app.js`, the router, the store, and other
non-plugin modules) still need a restart.

## Troubleshooting

- **Pairing code refused:** the bot clears the refused pairing state and
  stops without retrying. Start it again to request a fresh code.
- **Sticker command fails:** check that `ffmpeg` is installed and on
  `PATH`; the command converts media through the system ffmpeg binary.
- **Install fails building `better-sqlite3`:** install the build tools
  listed under Requirements and use Node.js >= 20.0.0.
- **Plugin fails to load:** the `.reload` reply and the owner connect
  message name the file and include the first line of the error. Fix
  the file and run `.reload` again; a failed file is skipped and the
  rest keep running.
- **Bot asks to pair again after a move:** `session/` was not carried
  over. Copy the whole `session/` directory to the new location and
  restart.

## Development

```sh
node --check <file>
```

Code uses 4-space indentation. Comments stay minimal and meaningful: they
explain non-obvious logic, edge cases, or constraints, never the development
process, and there are no decorative comment blocks. JSDoc documents exported
APIs. Commands live in `src/commands/<category>/`; event handlers live in
`src/events/<event>/`.

## Security

No secrets are committed to this repository: `session/`, `.env`, `config.js`,
and `*.sqlite` files are gitignored. The `.eval` command is owner-only and its
snippet scope has no access to the config object or the auth handle.
`.save`, `.delfile`, and `.reload` are owner-only. `.save` writes directly
into the bot directory, so a syntactically valid but wrong file (for
example `config.js`) can break the bot; there is no undo.

## License

MIT. See [LICENSE](LICENSE).
