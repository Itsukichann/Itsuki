/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Retry-receipt prekey marking observation.
 *
 * WA Web's WAWebSendRetryReceiptJob includes a key bundle in
 * an outgoing retry receipt when the session is stateless or
 * retryCount reaches 2 (and keys are not omitted), and right
 * after building it marks that one-time prekey with
 * markKeyAsUploaded plus markPreKeyAsDirectDistribution, so
 * the same prekey is not handed out again through another
 * channel. Baileys checked first: sendRetryRequest builds the
 * same bundle from getNextPreKeys, but no uploaded/direct-
 * distribution marking exists in its auth store, and the
 * prekey row simply stays in the pre-key category.
 *
 * This scans stored raw outgoing retry receipts, extracts the
 * bundle prekey/signed-prekey ids (never key bytes), flags
 * the same prekey id appearing in more than one receipt, and
 * can check read-only whether the id still sits in the stored
 * pre-key rows. Observe only: nothing is marked, uploaded, or
 * deleted, because real marking needs a Baileys-side change
 * in sendRetryRequest.
 */

export const RETRY_KEYS_MIN_COUNT = 2;

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

function findChild(node, tag) {
    return children(node).find((entry) => entry?.tag === tag);
}

function bytesOf(content) {
    if (content instanceof Uint8Array) {
        return Buffer.from(content);
    }
    if (content && typeof content === 'object' && typeof content.$bytes === 'string') {
        return Buffer.from(content.$bytes, 'base64');
    }
    if (typeof content === 'string') {
        return Buffer.from(content, 'binary');
    }
    return undefined;
}

function keyIdOf(parent, tag) {
    const holder = findChild(parent, tag);
    const idBytes = bytesOf(findChild(holder, 'id')?.content);
    if (!idBytes?.length || idBytes.length > 4) {
        return undefined;
    }
    return idBytes.readUIntBE(0, idBytes.length);
}

/**
 * Classify one raw stanza as an outgoing retry receipt with
 * prekey-marking metadata, if it is one.
 *
 * @param {object} row - Raw stanza row from the store.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyRetryPrekeyReceipt(row) {
    const node = row?.node ?? row;
    if (node?.tag !== 'receipt' || node.attrs?.type !== 'retry') {
        return undefined;
    }
    const direction = row.attrs?._direction ?? node.attrs?._direction ?? 'in';
    if (direction !== 'out') {
        return undefined;
    }
    const retry = findChild(node, 'retry');
    const keys = findChild(node, 'keys');
    const count = retry?.attrs?.count !== undefined ? Number(retry.attrs.count) : undefined;
    const preKeyId = keys ? keyIdOf(keys, 'prekey') : undefined;
    return {
        at: row.timestamp,
        to: node.attrs?.to,
        count,
        hasKeys: Boolean(keys),
        preKeyId,
        signedPreKeyId: keys ? keyIdOf(keys, 'skey') : undefined,
        identityLength: bytesOf(findChild(keys, 'identity')?.content)?.length ?? 0,
        deviceIdentityLength: bytesOf(findChild(keys, 'device-identity')?.content)?.length ?? 0,
        hasPqPreKey: Boolean(findChild(keys, 'pq-prekey') ?? findChild(keys, 'kyber-prekey')),
        keysBelowThreshold: Boolean(keys) && count !== undefined && count < RETRY_KEYS_MIN_COUNT,
        keysMissingAtThreshold: !keys && count !== undefined && count >= RETRY_KEYS_MIN_COUNT,
    };
}

/**
 * Scan raw stanzas for outgoing retry receipts and flag
 * prekey ids reused across receipts.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @returns {object[]} Classifications, newest first.
 */
export function scanRetryPrekeyReceipts(stanzas) {
    const found = (stanzas ?? []).map(classifyRetryPrekeyReceipt).filter(Boolean);
    const seen = new Map();
    for (const entry of found) {
        if (entry.preKeyId !== undefined) {
            seen.set(entry.preKeyId, (seen.get(entry.preKeyId) ?? 0) + 1);
        }
    }
    for (const entry of found) {
        entry.preKeyReuseCount = entry.preKeyId !== undefined ? seen.get(entry.preKeyId) : 0;
    }
    return found;
}

/**
 * Read-only check whether bundle prekey ids still exist as
 * stored pre-key rows. Presence alone is expected in Baileys;
 * it only becomes a hygiene signal combined with reuse.
 *
 * @param {object} keys - Signal key store with get.
 * @param {number[]} preKeyIds - Ids from scanned receipts.
 * @returns {Promise<Map<number, boolean>>} Presence per id.
 */
export async function storedPreKeyPresence(keys, preKeyIds) {
    const ids = [...new Set(preKeyIds.filter((id) => id !== undefined))];
    const presence = new Map();
    if (!ids.length || typeof keys?.get !== 'function') {
        return presence;
    }
    const stored = await keys.get('pre-key', ids.map(String)).catch(() => ({}));
    for (const id of ids) {
        presence.set(id, stored?.[String(id)] !== undefined && stored?.[String(id)] !== null);
    }
    return presence;
}

function mockReceipt(count, preKeyId) {
    const idNode = (id) => {
        const bytes = Buffer.alloc(3);
        bytes.writeUIntBE(id, 0, 3);
        return { tag: 'id', attrs: {}, content: { $bytes: bytes.toString('base64') } };
    };
    return {
        timestamp: 1,
        node: {
            tag: 'receipt',
            attrs: { type: 'retry', to: '6281200000000:3@s.whatsapp.net', _direction: 'out' },
            content: [
                { tag: 'retry', attrs: { count: String(count), error: '1' } },
                ...(preKeyId === undefined ? [] : [{
                    tag: 'keys',
                    attrs: {},
                    content: [
                        { tag: 'identity', attrs: {}, content: { $bytes: Buffer.alloc(32).toString('base64') } },
                        { tag: 'prekey', attrs: {}, content: [idNode(preKeyId)] },
                        { tag: 'skey', attrs: {}, content: [idNode(42)] },
                        { tag: 'device-identity', attrs: {}, content: { $bytes: Buffer.alloc(10).toString('base64') } },
                    ],
                }]),
            ],
        },
    };
}

/**
 * In-memory mock self-test over synthetic receipts.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function retryPrekeyMarkingMockSelfTest() {
    const rows = [mockReceipt(2, 100), mockReceipt(3, 100), mockReceipt(1, 101), mockReceipt(2, undefined)];
    const found = scanRetryPrekeyReceipts(rows);
    const presence = await storedPreKeyPresence(
        { get: async () => ({ 100: { public: 1 } }) },
        found.map((entry) => entry.preKeyId),
    );
    const checks = [
        `prekey id terbaca: ${found[0]?.preKeyId}, signed ${found[0]?.signedPreKeyId}`,
        `reuse prekey 100 terdeteksi: ${found[0]?.preKeyReuseCount} kali`,
        `keys di bawah ambang count ${RETRY_KEYS_MIN_COUNT}: ${found[2]?.keysBelowThreshold === true}`,
        `keys hilang saat count mencapai ambang: ${found[3]?.keysMissingAtThreshold === true}`,
        `presence read-only: 100=${presence.get(100)}, 101=${presence.get(101)}`,
    ];
    const ok = found.length === 4
        && found[0].preKeyId === 100
        && found[0].signedPreKeyId === 42
        && found[0].preKeyReuseCount === 2
        && found[2].keysBelowThreshold === true
        && found[3].keysMissingAtThreshold === true
        && presence.get(100) === true
        && presence.get(101) === false;
    return { ok, checks };
}
