/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * ChatLockSettings syncd surface, metadata only. Baileys
 * 7.2.4 was checked first: it decrypts app-state sync but
 * has no chatLockSettings branch; chat-lock.js already
 * fetches the regular_low record and validates a typed code.
 * This module is the audit surface beside it: given either
 * the raw decoded settings or chat-lock.js's parsed result,
 * it reports only shape metadata (presence, transformer,
 * iteration magnitude, byte lengths, encoding) and malformed
 * reasons. Salt, hash, and code material are never copied
 * into the result, so the output is safe to log or reply.
 */

const MAX_ITERATIONS = 10000000;

function iterationBucket(iterations) {
    if (!Number.isFinite(iterations)) {
        return 'unknown';
    }
    if (iterations > MAX_ITERATIONS) {
        return 'over-limit';
    }
    if (iterations >= 1000000) {
        return '>=1M';
    }
    if (iterations >= 100000) {
        return '>=100K';
    }
    if (iterations >= 10000) {
        return '>=10K';
    }
    return '<10K';
}

function byteLength(value) {
    if (!value) {
        return 0;
    }
    if (value instanceof Uint8Array) {
        return value.length;
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64').length;
    }
    return 0;
}

/**
 * @param {object} input - Raw chatLockSettings or parsed chat-lock result.
 * @returns {object} Metadata-only surface; no secret material.
 */
export function chatLockSettingsMeta(input) {
    if (!input || typeof input !== 'object') {
        return { present: false, malformed: 'settings missing' };
    }
    if (input.absent) {
        return { present: false, absent: true };
    }
    if (input.malformed) {
        return { present: true, malformed: String(input.malformed) };
    }
    const parsedSecret = input.secret;
    const rawSecret = input.secretCode;
    const meta = {
        present: true,
        hideLockedChats: input.hideLockedChats == null
            ? undefined
            : Boolean(input.hideLockedChats),
        secretPresent: Boolean(parsedSecret || rawSecret),
    };
    if (meta.hideLockedChats === undefined) {
        meta.malformed = 'hideLockedChats missing';
    }
    if (parsedSecret) {
        meta.transformer = 'PBKDF2-HMAC-SHA512';
        meta.encoding = parsedSecret.encoding ?? 0;
        meta.iterations = parsedSecret.iterations;
        meta.iterationBucket = iterationBucket(parsedSecret.iterations);
        meta.saltBytes = byteLength(parsedSecret.salt);
        meta.hashBytes = byteLength(parsedSecret.data);
    } else if (rawSecret) {
        const args = new Map((rawSecret.transformerArg ?? [])
            .map((arg) => [arg.key, arg.value]));
        const iterations = args.get('iterations')?.asUnsignedInteger;
        meta.transformer = rawSecret.transformer === 1
            ? 'PBKDF2-HMAC-SHA512'
            : `unknown-${rawSecret.transformer ?? 'missing'}`;
        meta.encoding = rawSecret.encoding ?? 0;
        meta.iterations = iterations;
        meta.iterationBucket = iterationBucket(iterations);
        meta.saltBytes = byteLength(args.get('salt')?.asBlob);
        meta.hashBytes = byteLength(rawSecret.transformedData);
        if (rawSecret.transformer !== 1 || !iterations || !meta.saltBytes || !meta.hashBytes) {
            meta.malformed = 'secret parameters incomplete or unsupported';
        }
    }
    return meta;
}

/**
 * @returns {object} Mock metadata checks, including leak check.
 */
export function chatLockMetaSelfTest() {
    const raw = {
        hideLockedChats: true,
        secretCode: {
            transformer: 1,
            encoding: 1,
            transformerArg: [
                { key: 'iterations', value: { asUnsignedInteger: 600000 } },
                { key: 'salt', value: { asBlob: Buffer.alloc(16, 3) } },
            ],
            transformedData: Buffer.alloc(32, 9),
        },
    };
    const meta = chatLockSettingsMeta(raw);
    const malformed = chatLockSettingsMeta({ secretCode: { transformer: 2 } });
    const absent = chatLockSettingsMeta({ absent: true });
    return {
        meta,
        malformedFlagged: Boolean(malformed.malformed),
        absentFlagged: absent.absent === true,
        secretMaterialLeaked: /"salt"|"data"|transformedData/.test(JSON.stringify(meta)),
    };
}
