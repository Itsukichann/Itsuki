# Signed pre-key archive fragment

Baileys 7.2.4 `packages/baileys/src/Signal/libsignal.ts`
`signalStore().loadSignedPreKey` (verified against tag v7.2.4):

```ts
loadSignedPreKey: id => {
    const { keyId, keyPair, signature } = creds.signedPreKey
    return id === keyId ? { keyPair, signature } : undefined
},
```

Only the current id resolves; an in-flight pkmsg to the previous
signed pre-key fails after rotation. WA Web loads by id from its
signed-prekey-store instead (`WALoadSignedPreKeyApi`,
`WAWebSchemaSignedPrekey`: keyId/keyPair/signature).

The bot side is `src/lib/signed-prekey-archive.js`: it archives
every signed pre-key it sees into the bot store table
`signed_prekey_archive` and registers a loader on
`globalThis.__itsukiSignedPreKeyArchive`. Two integration points
remain for the parent, neither done here:

## 1. Postinstall patch (`scripts/patch-baileys-viewonce.js`)

Add one `patch()` call. The compiled anchor in
`lib/Signal/libsignal.js` is the same body with semicolons; if
the exact indentation differs on the live install, adjust the
anchor whitespace only, never the replacement logic.

```js
patch(join(baileys, 'Signal', 'libsignal.js'), [
    [
        'return id === keyId ? { keyPair, signature } : undefined;',
        'return id === keyId ? { keyPair, signature } : globalThis.__itsukiSignedPreKeyArchive?.loadSignedPreKey(id);',
    ],
]);
```

`loadSignedPreKey` is synchronous in Baileys and the archive
loader is synchronous (better-sqlite3), so no async change is
needed. When the registry is absent the expression is
`undefined`, exactly the stock behaviour.

## 2. Wiring (connection/auth setup, wherever creds and store meet)

```js
import { createSignedPreKeyArchive } from '../lib/signed-prekey-archive.js';

const spkArchive = createSignedPreKeyArchive({ store, creds: auth.state.creds, logger });
suki.ev.on('creds.update', () => spkArchive.seen());
```

`createSignedPreKeyArchive` archives the current key at once;
`seen()` on every `creds.update` archives the post-rotation key
when the update lands. The pre-rotation key is already archived
from when it was current, so `.prekey rotate` and any internal
Baileys rotation are covered without touching the rotate path.

## Limits

- A rotation that happened before this archive first ran is not
  recoverable: the old private key was never persisted.
- The archive keeps the newest 16 ids; older pkmsgs than that
  still fail, as they would on a pruned WA Web store.
- Archived private keys live in the bot store SQLite file next
  to the other bot tables, not in the auth file. Treat that file
  as key material: never log rows, never send it anywhere.
