/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * HKDF media-type completeness guard.
 *
 * Baileys checked first: hkdfInfoKey over
 * MEDIA_HKDF_KEY_MAPPING is the single derivation entry
 * point, and getMediaKeys/encryptedStream trust it. A type
 * missing from the mapping, mapped to the wrong domain, or
 * mapped despite WA Web deriving no keys for it only fails
 * later as a MAC error on a real message. The bot's
 * hkdf-domains module round-trips the four known extra
 * domains; this guard instead audits the whole expected
 * table at once so a Baileys bump that drops or renames a
 * domain is caught by one owner command, not by a failed
 * download.
 *
 * Expected values are only asserted where evidence exists:
 * the Baileys mapping itself, WAWebCryptoMediaTypeInfo via
 * hkdf-domains (ads-*, maiba-file, preview, biz-cover-photo,
 * native_flow). Types the bot already sends but whose domain
 * is not independently proven (sticker-pack,
 * thumbnail-sticker-pack) are reported, not asserted.
 */

export const EXPECTED_MEDIA_TYPES = [
    { type: 'audio', info: 'WhatsApp Audio Keys' },
    { type: 'ptt', info: 'WhatsApp Audio Keys' },
    { type: 'document', info: 'WhatsApp Document Keys' },
    { type: 'maiba-file', info: 'WhatsApp Document Keys' },
    { type: 'image', info: 'WhatsApp Image Keys' },
    { type: 'sticker', info: 'WhatsApp Image Keys' },
    { type: 'product', info: 'WhatsApp Image Keys' },
    { type: 'video', info: 'WhatsApp Video Keys' },
    { type: 'gif', info: 'WhatsApp Video Keys' },
    { type: 'ptv', info: 'WhatsApp Video Keys' },
    { type: 'thumbnail-image', info: 'WhatsApp Image Thumbnail Keys' },
    { type: 'thumbnail-video', info: 'WhatsApp Video Thumbnail Keys' },
    { type: 'thumbnail-document', info: 'WhatsApp Document Thumbnail Keys' },
    { type: 'thumbnail-link', info: 'WhatsApp Link Thumbnail Keys' },
    { type: 'md-msg-hist', info: 'WhatsApp History Keys' },
    { type: 'md-app-state', info: 'WhatsApp App State Keys' },
    { type: 'payment-bg-image', info: 'WhatsApp Payment Background Keys' },
    { type: 'ads-image', info: 'ads-image' },
    { type: 'ads-video', info: 'ads-video' },
    { type: 'preview', info: undefined },
    { type: 'biz-cover-photo', info: undefined },
    { type: 'native_flow', info: undefined },
    { type: 'ppic', info: undefined },
    { type: 'product-catalog-image', info: undefined },
    { type: 'sticker-pack', info: null },
    { type: 'thumbnail-sticker-pack', info: null },
];

async function loadHkdfInfoKey(injected) {
    if (typeof injected === 'function') {
        return injected;
    }
    const baileys = await import('@whiskeysockets/baileys');
    return baileys.hkdfInfoKey;
}

function actualInfo(hkdfInfoKey, type) {
    try {
        const info = hkdfInfoKey(type);
        if (typeof info !== 'string' || info.includes('undefined') || info === 'WhatsApp  Keys') {
            return undefined;
        }
        return info;
    } catch {
        return undefined;
    }
}

/**
 * Audit every expected media type against hkdfInfoKey.
 *
 * @param {Function} [hkdfInfoKey] - Injectable for mocks.
 * @returns {Promise<object>} Rows plus problem summary.
 */
export async function auditHkdfMediaTypes(hkdfInfoKey) {
    const resolve = await loadHkdfInfoKey(hkdfInfoKey);
    const rows = EXPECTED_MEDIA_TYPES.map((entry) => {
        const actual = actualInfo(resolve, entry.type);
        let verdict;
        if (entry.info === null) {
            verdict = actual === undefined ? 'unproven-missing' : 'unproven-present';
        } else if (entry.info === undefined) {
            verdict = actual === undefined ? 'ok-no-keys' : 'fabricated-info';
        } else if (actual === undefined) {
            verdict = 'missing';
        } else {
            verdict = actual === entry.info ? 'ok' : 'mismatch';
        }
        return { type: entry.type, expected: entry.info, actual, verdict };
    });
    const problems = rows.filter((row) => ['missing', 'mismatch', 'fabricated-info'].includes(row.verdict));
    const unproven = rows.filter((row) => row.verdict.startsWith('unproven'));
    return { rows, problems, unproven, complete: problems.length === 0 };
}

/**
 * Fail-closed form for a future startup/self-test hook.
 *
 * @param {Function} [hkdfInfoKey] - Injectable for mocks.
 * @returns {Promise<object>} The audit, when complete.
 */
export async function assertHkdfMediaTypesComplete(hkdfInfoKey) {
    const audit = await auditHkdfMediaTypes(hkdfInfoKey);
    if (!audit.complete) {
        const summary = audit.problems
            .map((row) => `${row.type}:${row.verdict}`)
            .join(', ');
        throw new Error(`HKDF media type tidak lengkap: ${summary}`);
    }
    return audit;
}

/**
 * Mock self-test: a complete fake table passes, and each
 * problem class is detected in a broken one.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function hkdfMediaTypeGuardMockSelfTest() {
    const completeTable = Object.fromEntries(
        EXPECTED_MEDIA_TYPES
            .filter((entry) => typeof entry.info === 'string')
            .map((entry) => [entry.type, entry.info]),
    );
    const complete = await auditHkdfMediaTypes((type) => completeTable[type]);
    const broken = await auditHkdfMediaTypes((type) => {
        if (type === 'audio') {
            return undefined;
        }
        if (type === 'image') {
            return 'WhatsApp Video Keys';
        }
        if (type === 'preview') {
            return 'WhatsApp Preview Keys';
        }
        return completeTable[type];
    });
    let assertThrew = false;
    try {
        await assertHkdfMediaTypesComplete((type) => completeTable[type] ?? 'WhatsApp Preview Keys');
    } catch {
        assertThrew = true;
    }
    const verdicts = Object.fromEntries(broken.problems.map((row) => [row.type, row.verdict]));
    const checks = [
        `tabel lengkap: complete=${complete.complete}, masalah ${complete.problems.length}`,
        `tabel rusak terdeteksi: ${JSON.stringify(verdicts)}`,
        `assert fail-closed melempar: ${assertThrew}`,
        `tipe belum terbukti dilaporkan terpisah: ${complete.unproven.map((row) => row.type).join(', ')}`,
    ];
    const ok = complete.complete
        && verdicts.audio === 'missing'
        && verdicts.image === 'mismatch'
        && verdicts.preview === 'fabricated-info'
        && assertThrew;
    return { ok, checks };
}
