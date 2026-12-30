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
| `.playstore <link/package>`, `.play`, `.apkdl` | Downloads an app from Google Play by Play Store link or package name (max 1 GB total), verified against the digests Play declares, and sends one document: the plain .apk when the app has no splits; split APKs are merged into one installable .apk re-signed with the bot keystore (APKEditor + uber-apk-signer, tools in `~/apk-tools` on the server), so it cannot update over a Play Store install; when merging fails or the app carries OBB/asset files, a single .apks bundle for a split installer such as SAI is sent instead. Paid or region-locked apps the bot account cannot obtain are refused with an explanation. |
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
| `.encreact <emoji>`, `.reaksienc` | Owner-only, group only. Reply to a message in a community announcement group to react through the encrypted reaction addon (`encReactionMessage`), as WhatsApp does there; `.encreact -` removes it. Refused in groups proven not to be announcement groups. |
| `.secedit <teks>`, `.editrahasia` | Owner-only. Reply to a message the bot created to edit it through the modern secret-encrypted message edit (`secretEncryptedMessage`, `MESSAGE_EDIT`); text messages and image/video/document captions are supported, within WhatsApp's edit window. |
| `.labelai` | Owner-only. Reply to a message forwarded from a channel where the bot is admin to label it as AI content through MEX. |
| `.qresponse <jawaban>`, `.questionresponse` | Owner-only, from private chat so the command never shows in the channel. Forward the channel question post to the bot and reply with `.qresponse <jawaban>`. |
| `.adminreports on\|off\|list` | Group admins. Toggles member reports to group admins through a w:g2 iq and lists reported messages with their reporters, joined against the bot store for the original sender, time, and content when still retained. |
| `.report`, `.lapor` | Group only. Reply to a message to report it to the group admins; checks admin reports are enabled first and says so when they are not. |
| `.usernames` | Lists group participants who have a WhatsApp username, read from the raw stanza capture. |
| `.spr @user text` | Group only. Sends a private message only the mentioned member can read; other members receive an unreadable stanza. Replying to a member's message targets that member. Media works too: caption it with the command, or reply to media while mentioning the target. |
| `.tomp3`, `.mp3` | Converts the message's or quoted message's video, audio, or voice note to MP3. |
| `.tovn`, `.vn` | Converts the message's or quoted message's video or audio to a voice note with a waveform. |
| `.motion [caption]`, `.motionphoto` | Sends the message's or quoted message's GIF or video as a motion photo: the middle frame is the visible parent, the full source clip at its original duration (stream-copied untouched when it is already an H.264 MP4, sound kept; only sources over 60 seconds are trimmed to the center) is the hidden motion child. Not for channels, broadcast, or status. |
| `.spoiler [caption]` | Sends the message's or quoted message's image or video as spoiler media, hidden until tapped; the caption is spoiler-wrapped. Not for channels, broadcast, or status. |
| `.rmr`, `.reupload` | Reply to old media that no longer downloads to ask the sender device to re-upload it (media retry), then resend the recovered file; the sender device must be online and still hold the media. |
| `.keep`, `.unkeep` | Reply to a disappearing message with `.keep` to keep it in chat for everyone past the ephemeral timer, or `.unkeep` to undo. View-once, instant, album, sticker, and GIF messages are refused, as in WhatsApp. |
| `.thumb`, `.thumbnail` | Reply to an image, video, document, or sticker pack to fetch its server-generated preview thumbnail (`thumbnailDirectPath`) without downloading the full media; falls back to the inline thumbnail. |
| `.nested`, `.bersarang`, `.imagine` | Reply to a Meta AI Imagine result, Lottie sticker, product message, music message/annotation, or carousel to download the media nested inside it (Imagine high-res media when present, otherwise its preview; the `.was` sticker file, product/catalog images, music artwork, carousel card media), which Baileys' download path does not unwrap. |
| `.instant [caption]`, `.instants` | Sends the message's or quoted message's image or video as an Instant, which receivers expire 24 hours after sending. Private chats and groups only. |
| `.gif <kata kunci>`, `.gifs` | Searches the Klipy GIF panel and sends one result as a GIF with Klipy attribution; without keywords it sends a trending GIF. `.gif list <kata kunci>` lists the top results and `.gif <kata kunci> #<nomor>` sends a specific one. |
| `.hd` | Upscales the message's or quoted message's image 4x with a self-hosted Real-ESRGAN model; assets download on first use. Falls back to ffmpeg scaling when the model cannot run. |
| `.readviewonce`, `.rvo` | Reply to a view-once photo, video, voice note, or text to re-send it as an ordinary message. |
| `.autoread on\|off` | Owner-only. Marks every incoming message as read; persisted across restarts. |
| `.voip call\|link\|join\|play\|playvideo\|hangup\|status\|record` | Owner-only. Voice and video calls: place, join by link, play media into the call, optional recording converted to OGG Opus. |
| `.diag` | Owner-only. Reports live row counts for contacts, labels, messages, and LID mappings. |
| `.prekey`, `.prekeys` | Owner-only. Reports Signal pre-key health: one-time pre-keys left on the server, the key-bundle digest check, and local key ids. `.prekey upload` uploads a fresh batch, `.prekey rotate` rotates the signed pre-key. |
| `.abprops [keyword]`, `.abp` | Owner-only. Fetches WhatsApp AB props gating for this account; with a keyword, lists matching config names and their values. |
| `.privacy [kategori nilai]` | Owner-only. With no argument, lists the account privacy settings fetched fresh from the server. With a category (`last`, `online`, `profile`, `status`, `groupadd`, `readreceipts`, `calladd`, `messages`) and a value valid for that category (`all`, `contacts`, `contact_blacklist`, `none`, plus `match_last_seen` for `online` and `known` for `calladd`), updates it through the matching Baileys privacy method and reads it back. The `status` category is the about text. For `last`, `profile`, `status` (alias `about`) and `groupadd`, `.privacy <kategori> list` shows the `contact_blacklist` exception list and `.privacy <kategori> add|remove <nomor>` edits it (mention or quoted sender also works); adding an exception also activates `contact_blacklist` mode. |
| `.appstate archive\|unarchive\|pin\|unpin\|mute <hours>\|unmute\|read\|unread\|star\|unstar` | Owner-only. Applies an app-state (syncd) mutation to the current chat so it syncs to the phone; `star`/`unstar` act on the replied message. |
| `.syncdkey` | Owner-only. Reports whether the active app-state (syncd) key is stored. Missing sync keys are requested from the phone automatically (peer `appStateSyncKeyRequest`), so app-state recovers without re-pairing; disable with `toggles.syncdMissingKeyRequest: false`. |
| `.syncdshare` | Owner-only. Lists validation verdicts for incoming app-state key shares (`APP_STATE_SYNC_KEY_SHARE`): self-origin, non-empty keys, 32-byte keyData, no duplicate keyIds, short keyId/keyData fingerprints, plus rejected mismatch writes. A share whose keyId is already stored with different keyData is rejected at the `keys.set` layer and the stored key is kept (WA Web's no-overwrite rule; disable with `toggles.syncdKeyShareGuard: false`); new and identical keys still store and re-sync through Baileys. Metadata only. |
| `.syncdhealth [collection\|all]`, `.lthash` | Owner-only. Read-only syncd mutation validation and LT-hash health per collection from a fresh snapshot fetch, capture-only: structural record checks, duplicate index/patch-version detection, decoded/skipped accounting, recomputed LT-hash fingerprint, and snapshot MAC verdict. Nothing is applied and no version or hash state is saved. |
| `.wasa [collection\|all\|history\|mock]`, `.rootsecret` | Owner-only. Passive WASA root-secret observation: capture-only fresh snapshot fetch per syncd collection (nothing applied, no version or LT-hash state saved), scanning decoded mutations for the `wasa_root_secret` index Baileys 7.2.4 has no handler for. Sightings record metadata only (collection, operation, index arity, timestamp, value field names/types/lengths) in a store ring shown by `.wasa history`; the secret value is never stored, logged, fingerprinted, or shown. msmsg recovery stays observe-only until a parent-secret shape is proven. |
| `.tctoken`, `.trustedcontact` | Owner-only. Trusted-contact token AB bucket parameters (receiver/sender duration and bucket counts, expiry cutoff); in a group, also the permission-token map coverage for its participants (usable/expired/missing, sender re-issue due). Token bytes are never shown and no token is issued. |
| `.rotatekey`, `.rotatekey status` | Owner-only. Rotates the bot's sender key for the current group, or for status with the `status` argument; the next send uses a fresh chain distributed to current participants/audience only. |
| `.fetchkeys`, `.missingkeys` | Owner-only. Runs fetchResendMissingKeys: in a group for every member, on a replied message for its sender, or `.fetchkeys <number>`. Devices that already have a session are checked by registration id and stale bundles are refreshed. |
| `.seccode <number>`, `.securitycode` | Owner-only. Computes the 60-digit security code with a contact (number, mention, replied sender, or the DM partner) from every device identity key on both sides, WA Web's algorithm; compare it with the encryption screen on that contact's phone. |
| `.pqprobe`, `.kyber`, `.pqxdh` | Owner-only. Read-only PQXDH probe: fetches key bundles with `pqsupport`/`reason="pq"` (WA Web's fetchPrekeys shape) for the bot account's own devices, or a contact's with `.pqprobe <number>`, a mention, or a replied message, and reports per device whether a Kyber (ML-KEM-1024) pre-key is present, plus the account's PQ AB props. No keys are uploaded and no PQ session is created; fetching a bundle consumes one one-time pre-key per device. |
| `.kt <number>`, `.keytransparency` | Owner-only. Key Transparency lookup for a contact (number, mention, replied sender, or the DM partner): multi_serialized_lookup iq with auditor selection and known device identity keys; reports history-proof and root-hash metadata. Full proof verification runs in WhatsApp's KT WASM, so no verified claim is made. |
| `.icdc <number>` | Owner-only. Shows the ICDC device-list identity hash and device-list timestamp for this account and a contact. Outgoing DM messages now carry `deviceListMetadata` (sender and recipient hash plus device-list timestamps) like WA Web; group sender-key messages carry none, and URL chat messages carry per-recipient `content_binding` plus `sender_content_binding` (RCAT) nodes. |
| `.rootkey`, `.grouprootkey`, `.rootkey mock`, `.rootkey ingest [mock]` | Owner-only. Group root key AB gating (enabled/history-share plus numeric request throttle, initial delay, and history retention with WA Web clamping, and membership-form setting/fingerprint-send) plus passive observations of group root key protocol messages (share 44, request 42, membership-form fingerprint 43, legacy `groupRootKeyShare`): kind, group, keyIds, entry counts, short fingerprints when a payload survives decoding. `.rootkey mock` runs a local mock only: HKDF info `group_root_key_public_v1` derives an X25519 seed from throwaway bytes and validates matching/mismatched/truncated candidates plus membership-form domain separation (no ML-KEM derivation). `.rootkey ingest` lists validated share metadata ingested per group (keyId, short fingerprint, seen/conflict counts; WA Web parse rules, duplicates/invalid dropped), and `.rootkey ingest mock` self-tests it locally. Metadata only; real key bytes are never stored or answered and no MEX is sent. |
| `.broadcast list\|set\|del\|send` | Owner-only. Broadcast-list sender-key send: register a phone-created list JID with recipients, then send one sender-key ciphertext with SKDM only to unkeyed devices, bare fanout nodes, and phash; a changed audience rotates the chain first. When a recipient's DM disappearing timer is on (observed from their messages), the send carries ephemeralSharedSecret plus per-recipient eph_setting blobs like WA Web; incoming broadcast eph_setting is decoded and logged. |
| `.aea` | Owner-only. Lists passive AEA gossip observations (hybrid/non-E2EE attestation claims from messageContextInfo), metadata only, no enforcement. |
| `.syncdsnapshot [collection]` | Owner-only. Requests a syncd snapshot of one app-state collection from the phone (fatal recovery) and reports metadata only; the snapshot is never applied. |
| `.adv`, `.adv <number>` | Owner-only. Verifies the ADV signed key-index-list of this account or a contact: account signature over [6, 2] \|\| details under the primary identity key, validIndexes filtering, hosted embedded-key path, and list expiry. A persistent per-account expectedTs anti-rollback record is kept from signature-valid lists (WA Web's rule: a list older than the remembered expectedTs is flagged and never lowers it); no device record is stored or cleared. |
| `.devmaint`, `.devmaint expiry\|sync\|clean [apply]` | Owner-only. Device maintenance: a daily ADV device-list expiry check for this account (alerts the owner near expiry; disable with `toggles.deviceMaintenance: false`), a pending device-list resync after time offline (stored lists refresh through USync on the next open), and a dry-run scan for structurally corrupt Signal session rows. `clean apply` deletes only provably unusable rows, re-checked right before deletion; open, closed, and native-byte sessions are always kept. |
| `.sessionsweep`, `.sessionsweep apply`, `.sessionsweep mock` | Owner-only. Sweep of provably empty Signal session rows (stored null, 0-byte, or empty string only): dry-run report by default, `apply` re-verifies each candidate with a fresh list pass (the cacheable `get` hides null rows) and deletes at most 100, skipping the bot's own users. Native, legacy, and every other row shape are always kept; structurally corrupt rows remain `.devmaint clean` territory. |
| `.chatlock`, `.chatlock validate <code>` | Owner-only. Reads the chat-lock settings record from syncd regular_low capture-only (nothing applied): hide-locked-chats flag and whether a secret code is set, with PBKDF2 parameters. Validate matches a typed code in DM only; the hash is never shown or stored. |
| `.stickerhash` | Reply to a sticker to show its canonical hash without EXIF/XMP metadata (WA Web truncation algorithm) beside the raw fileSha256; the same image stamped with a different pack or author keeps the canonical hash. |
| `.mediahash` | Reply to media (image, video, audio, document, sticker) to verify its declared hashes: `fileSha256` over the downloaded plaintext and `fileEncSha256` over the encrypted file, recomputed by re-encrypting with the message mediaKey. |
| `.sharedprekey` | Owner-only. Read-only probe of the `1@bot` shared prekey bundle (stateless bot sessions): bundle metadata, key sizes, canonical verdicts, fingerprints. No session is created or stored. |
| `.curvecheck [number]` | Owner-only. Curve25519 canonical/torsion-free check (WA Web arithmetic) for this account's identity and signed prekey, plus a contact's stored device identity keys. |
| `.nctsalt` | Owner-only. Capture-only syncd regular_high read reporting whether the NCT salt record is present (size and fingerprint only; the salt is never shown or stored). |
| `.passkeyprobe`, `.passkeyprobe status`, `.passkeyprobe mock`, `.passkeyprobe enroll` | Owner-only. Read-only `passkey_request_options` iq probe; reports response metadata only, never credential material. A passive observer records metadata of server-pushed `notification type=passkey_prologue_request` from `s.whatsapp.net` (`.passkeyprobe status`: passkey AB gating, options size, JSON key names, allowCredentials count, allowlisted WebAuthn enums/timeout, DBSC size; credential values discarded; `.passkeyprobe mock` self-tests parser/redactor locally with synthetic options, no iq), and raw stanza capture redacts `passkey_request_options`/`dbsc_registration` and every `passkey_prologue` child (`credential_id`, `webauthn_assertion`, `prologue_payload`, `pairing_handoff_proof`) to tag, attr names, and lengths only, including iq results and already-stored rows, so a challenge or assertion never persists; oversized options are not parsed and reported key names are allowlisted by shape. `.passkeyprobe enroll` is a guarded refusal sending no iq: wa-diff WA Web has no `credentials.create` enrollment flow, only a Shortcake assertion (`credentials.get`) that pairs a new companion via GetRef + linking initialization (and the prologue-request handler rotates the ADV secret), so enrollment from this already-paired bot is not proven safe or legitimate; unknown subcommands also send no iq. No assertion, enrollment, GetRef, DBSC registration, or ADV rotation is made. |
| `.credpreflight [acsProject]`, `.credentialpreflight`, `.issuancepreflight` | Owner-only. Aggregate CanonicalAuth/ACS/OHAI/Waffle issuance preflight from local facts only (canonical key eligibility, ACS project/socket readiness, OHAI config not fetched, Waffle observed state). Sends no iq and requests no challenge, token, or nonce; reports per-system eligibility, blockers, and safeguards. |
| `.acsprobe [project]`, `.acs`, `.acsprobe preflight [project]` | Owner-only. ACS blinded credential probe: `preflight` sends nothing and reports project/socket eligibility; otherwise exactly one `sign_credential` iq (xmlns `privatestats`, WA Web blind math) per invocation for a known project (default `WA_StatusMusic`), gated by the same preflight, reporting signed credential/public key/DLEQ sizes, fingerprints, project-echo match, and the local unblind verdict. The DLEQ proof shape is checked but the proof itself is not verified. No retry, no farming, nothing redeemed, stored, or shown. |
| `.waffle`, `.waffle preflight\|mock`, `.wafflelink`, `.waffleobs` | Owner-only. Observes Waffle link state (`WA_WAFFLE` proof use case / metadata markers) on a replied message; `preflight` reports why issuance/link stays blocked (no proven stanza shape or gating in the local wa-diff data), `mock` self-tests the observer. Nothing is issued, linked, or unlinked. |
| `.statusscope`, `.statussession`, `.statusscope mock\|design\|send` | Owner-only. Read-only status session-scope probe: `status_infra_1_1_session_split` AB gating, Baileys scoped-decrypt support, keyed status audience size, and stored incoming stanzas carrying `meta session_scope="status"`. Status sends stay unscoped because Baileys 7.2.4 encrypts distributions only in the default session store; attaching the meta alone would break audience decryption; `mock` validates placeholder stanza meta/distribution consistency plus a two-store scoped encrypt/decrypt routing mock, `design` prints the scoped-encrypt patch design (fragment in `scripts/patch-fragments/status-session-scope-send.js`, not wired into postinstall), and `send` is a guarded refusal explaining why. |
| `.ohaiprobe`, `.ohai`, `.hpke`, `.ohaiprobe preflight` | Owner-only. Local HPKE self-test (RFC 9180 base mode, DHKEM X25519 + HKDF-SHA256, AES-128-GCM and ChaCha20Poly1305 roundtrip, tamper rejection, exporter match); `preflight` sends nothing, otherwise an OHAI gateway key-config fetch through MEX with WA Web's persisted `WAWebFetchOHAIKeyConfigJobQuery`, reporting config metadata, the public-key fingerprint, and an expiry/ids issuance preflight only. No OHAI gateway request is sent. |
| `.extpatch`, `.externalpatch` | Owner-only. Mock local roundtrip of the syncd external-patch shape: md-app-state blob encryption (AES-256-CBC + 10-byte HMAC trailer), `externalMutations` blob reference, and `SyncdPatch` encode/decode. Nothing is uploaded and no app-state mutation is sent. |
| `.galaxy`, `.galaxyflow`, `.voipenc` | Owner-only. Local Galaxy Flows response-encryption self-test (RSA-OAEP SHA-256 key wrap + AES-128-GCM roundtrip and tamper rejection; no flow is opened), a local SRTP-shaped mock over its own synthetic packets (domain-separated session keys, AES-CM IV from session salt/SSRC/ROC||sequence, HMAC-SHA1 tag over header/ciphertext/ROC, ROC rollover, header/payload tamper, truncation, wrong-key/SSRC, replay-window, out-of-order, and too-old rejection, throwaway keys; no UDP, call, ratchet, or foreign packet touched), plus passive VoIP `enc`/`enc_rekey` observation over stored raw stanzas: direction in/out, parent context (call offer/accept, receipt, call), attr names with distinct-value counts, enc type/session_type tallies, device-identity sibling and retry-count maxima, ciphertext length distribution, distinct call-id count, and time window. WARP has no shape in the local wa-diff data, so it stays unknown/passive only. Nothing is decrypted. |
| `.canonicalauth`, `.canonicalent`, `.canonicalauth preflight\|signlocal\|payload\|mock` | Owner-only. Canonical entitlement AB gating, companion-LID/noise-key eligibility with failure reasons, issuance preflight (key eligibility alone is never issuance-ready without a whatsapp_web session and an implemented flow), exact redacted payload shapes, and `signlocal`: the real noise key signs a locally random base64url challenge (`"WA:CLIENT:ASSERT:v1" \|\| challenge`), verifies locally, and discards the signature. `mock` self-tests the same input shape and eligibility cases with a throwaway key. Minting/issuance is not done; no server challenge or nonce is requested and nothing is posted. |
| `.frsk`, `.fastratchet` | Owner-only. Passive fast-ratchet observation: scans stored raw stanzas for `frskmsg` enc nodes and this chat's messages for the fastRatchetKeySenderKeyDistributionMessage field. Nothing is decrypted or sent. |
| `.retryobs`, `.unknowndevice` | Owner-only. Retry receipt observation over stored raw stanzas: reason codes (including 11 UnknownCompanionNoPrekey and 12 AdvFailure), force-second-retry candidates, and incoming requester devices checked against the stored device-list (known, unknown-device, or no-record). Observe-only; no retry is blocked and no session is touched. |
| `.gossip`, `.botgossip` | Owner-only. Lists passive bot-group gossip observations (botMetadata participantsMetadata from group messages, e.g. Meta AI in a group) and counts `tctoken` nodes on stored message stanzas. Metadata only; no secret or token bytes are stored. |
| `.mediaprobe`, `.dashprobe` | Owner-only. Reply to media (best: a forwarded channel video) to probe WA Web's channel DASH shape (dashManifestUrl verdict, metadataUrl shape, processedVideos renditions, one manifest fetch when server-minted), the CDN `oe` expiry, and media-conn routing (auth_ttl vs ttl, max_buckets, host buckets, this media's download bucket). Shapes only; no mediaKey, directPath, full URL, or auth is shown. |
| `.skrecord [stale] [forget [jid]]` | Owner-only. Sender-key distribution record synced passively from delivery memory: holders, senderKeyId, stale/unacked holders. |
| `.idpin list\|pin\|unpin\|accept [target]` | Owner-only. Identity pin/cutoff: first-seen identity fingerprints are pinned; a changed identity is cut off from selective relay until accepted. |
| `.phash [groupJid] [phash]` | Owner-only. Computes WA Web phashV2/phashV3 for a group or broadcast audience and validates a supplied phash. |
| `.afterread`, `.afterread gate`, `.afterread send <detik> <teks>`, `.afterread mock` | Owner-only. Lists observed after-read ephemeral carriers from incoming messages. `gate` fetches the after-read AB props first (sending enabled, allowed timer lists, fallback); `send` sends one DM text carrying `contextInfo.afterReadDuration` only when the gate passes, the duration is in every published timer list, and the loaded proto round-trips the field, otherwise nothing is sent and the chat disappearing setting is never changed. `mock` is a local stubbed self-test. |
| `.esr [off\|24h\|7d\|90d]`, `.ephemeralsync` | Owner-only, DM only. Without an argument, shows the local ephemeral setting record and the `ephemeral_sync_response` AB state. With a duration, sends an ephemeral sync response (`EPHEMERAL_SYNC_RESPONSE`) syncing this DM's disappearing timer to it; automatic ESR also answers incoming DMs that lose the WA Web resolution against the local record, only while that AB prop is on, with WA Web's 3-minute/15-minute per-chat backoff. |
| `.hkdf` | Owner-only. HKDF media domain table (ads-image, ads-video, maiba-file; preview has no domain) with local roundtrip self-test. |
| `.reporting` | Owner-only. Shows the account reporting-token AB state; outgoing tokens follow it (v2, v3, or hybrid promotion) with the sender LID in the HKDF info. |
| `.botsig`, `.botsignature`, `.metasig` | Owner-only. Reply to a forwarded Meta AI answer to verify its bot signature like WA Web: the WA_BOT_MSG/WA_TEE_BOT_MSG proof's certificate chain up to the pinned Meta WA Feature Root CA, the EdDSA signature over `"1" \|\| botFbid \|\| unifiedResponse.data`, and revocation against the feature-PKI CRL fetched over MEX. Observe-only; an unreadable CRL is reported as unknown. |
| `.idkeys <number>`, `.identitykeys` | Owner-only. Fetches every device's identity key for a contact (number, mention, replied sender, or DM partner) through the encrypt/identity iq without asserting sessions or storing anything; LID form first like WA Web, compared against identity keys already in the store. |
| `.reportspam`, `.spamreport` | Owner-only. Reports spam to WhatsApp through the spam iq: reply to the target message (private chat or group, the reported message protobuf rides along), or `.reportspam <number>` for an account report; in a group without a reply it reports the group. Channel/status reports are not covered. |
| `.schedule <minutes> <text>`, `.jadwal` | Owner-only. Schedules a text message, or a replied image/video with optional caption, 10 minutes to 14 days ahead (server rejects sooner). `.schedule list` lists active entries; `.schedule cancel <id>` (or `.schedule batal <id>`) cancels one. |
| `.afk [reason]`, `.afk off` | Sets or clears AFK status. AFK clears automatically when the user writes again, and users who mention an AFK user get a notice. |
| `.eval <code>` | Owner-only. Runs one self-contained async snippet with only the socket variable and the message context in scope. |
| `.sticker [pack \| author] [emoji]` | Converts the message's image or video, or the quoted message's media, into a sticker using the system ffmpeg binary. An emoji-only part (`.sticker 😂❤️`, or after `pack \| author \| 😂`) becomes the sticker's emoji tags, at most three, so it can surface in the receiver's sticker search and suggestions. |
| `.stickeraudio`, `.sa`, `.as` | Makes a sticker with sound in two steps: send an image, video, or sticker captioned `.sa`, then audio (max 30 seconds) captioned `.sa`. Replying to a video with `.sa` uses the video's own audio; `.sa custom` waits for a separate audio. Videos are at most 10 seconds. Emoji tags work like `.sticker` when given on the finishing step. Ending the finishing step with `> <newsletterJid>` sends the sound sticker to that channel instead (the sound uploads as newsletter audio with a random token and the combined sticker/sound media handle, as WA Web does; Baileys itself refuses sound stickers to channels). |
| `.stickerpack`, `.spack` | Builds a sticker pack in steps: send images or stickers captioned `.spack` (at least 3), then `.spack Pack Name` to send it with the custom Itsuki pack thumbnail. `.spack batal` clears the list. |
| `.wspack`, `.wapack` | Lists first-party WhatsApp sticker packs; `.wspack <id/number>` sends one with the custom Itsuki pack thumbnail, including sticker sounds when the store serves the sound supplement. Downloaded sticker and sound bytes are sha256-verified against the store hashes and dropped on mismatch; pack sounds carry `sound-sha256` in the sticker WebP metadata like WA Web requires. When this account leaves or is removed from a group, its own sender-key chain, delivery memory, distribution record, and root-key observations for that group are deleted locally (epoch-fenced against a rapid re-add). |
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
on the postinstall patch in `scripts/patch-baileys-viewonce.js`.
Placeholder fanout stubs (masked linked-device content, absent-content
ciphertext stubs, view-once stubs) are classified by kind, never
overwrite a stored real message, are skipped by autoread and the
message log, and eligible ones are tracked until the placeholder
resend response lands the real message in their place; sender-drop,
bot, and hosted fanout stay unrequested, as in WA Web. Runs on Baileys 7.2.4: reply buttons go out as native-flow quick replies, and sticker packs use the native `stickerPack` send (sound and newsletter packs keep the hand-built path). Photo albums carry ffmpeg-generated thumbnails, since Baileys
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
for seven days instead of encrypting and uploading again. Forwarding
a message keeps the `contextInfo.mediaDomainInfo` it arrived with.
Channels,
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
first connection are queued and flushed after it. A peer Signal
identity-key replacement (security code change) is also reported to
owners, with a short fingerprint of the new key.

Signal sessions are warmed eagerly: when a message arrives, when a
member joins a group, and for owners on connect, the bot asserts
sessions for those users in the background (batched, deduplicated
for an hour), so the first reply does not pay the key-bundle fetch.
Set `toggles.eagerSessions` to `false` to disable it.

Sender keys rotate after departures: when a participant is removed
from a group, the bot deletes its own sender-key chain for that
group before its next send there, so the fresh chain is distributed
to current members only and a departed member's retained chain no
longer derives later message keys. Status posts rotate the same way
whenever the audience changes or is not named, and repeat posts to the
same audience reuse the sender-key delivery memory (patched into
Baileys, which otherwise excluded status), so no SKDM fanout is sent
again; only new or identity-changed devices are keyed. Set
`toggles.senderKeyRotation` to `false` to disable rotation.

Stale pairwise sessions are refreshed before a group resend:
when a group send fails with a session-like error, the bot runs
fetchResendMissingKeys for the group's participants (the
`key_fetch` iq WA Web sends on its resend path, carrying each
session-bearing device's registration id), injects any fresh
bundles the server returns, resets the sender-key memory, and
retries once. Set `toggles.fetchResendMissingKeys` to `false`
to disable it.

Retry receipts are gated (patched into Baileys): only the chat
peer, a current group participant, a status audience device
(one already keyed for status), or the bot's own devices may
ask for a resend, so learning a message id is not enough to
pull a fresh copy encrypted to an outsider.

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
