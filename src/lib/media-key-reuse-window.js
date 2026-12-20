/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Media-key reuse window audit, mock/correction only.
 * Baileys 7.2.4 was checked first: getMediaKeys/encryptedStream
 * derive and encrypt per upload and carry mediaKeyTimestamp,
 * but nothing audits whether one media key was reused across
 * uploads or how old that reuse is. The correction this
 * module encodes: reuse age is anchored to the earliest
 * mediaKeyTimestamp seen for the key, not to each message's
 * own timestamp, so a late re-send cannot reset the window.
 * Inputs are SHA-256 fingerprints only; raw media keys are
 * rejected by shape and never accepted, stored, or reported.
 * The window length is caller-supplied: no WA constant is
 * claimed here.
 */

const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/i;

/**
 * @param {object[]} observations - {fingerprint, mediaKeyTimestamp, messageTimestamp} rows, seconds.
 * @param {number} windowSeconds - Caller-supplied reuse window.
 * @returns {object[]} Per-fingerprint audit verdicts.
 */
export function auditMediaKeyReuse(observations, windowSeconds) {
    if (!Number.isFinite(windowSeconds) || windowSeconds <= 0) {
        throw new Error('windowSeconds must be positive');
    }
    const groups = new Map();
    for (const row of observations ?? []) {
        if (!FINGERPRINT_PATTERN.test(row?.fingerprint ?? '')) {
            throw new Error('fingerprint must be a SHA-256 hex digest, never a raw media key');
        }
        const key = row.fingerprint.toLowerCase();
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(row);
    }
    return [...groups.entries()].map(([fingerprint, rows]) => {
        const keyTimes = rows
            .map((row) => Number(row.mediaKeyTimestamp))
            .filter(Number.isFinite);
        const messageTimes = rows
            .map((row) => Number(row.messageTimestamp))
            .filter(Number.isFinite);
        const anchor = keyTimes.length ? Math.min(...keyTimes) : undefined;
        const latest = messageTimes.length ? Math.max(...messageTimes) : undefined;
        const ageSeconds = anchor !== undefined && latest !== undefined
            ? latest - anchor
            : undefined;
        const naiveAgeSeconds = messageTimes.length > 1
            ? Math.max(...messageTimes) - Math.min(...messageTimes)
            : 0;
        return {
            fingerprintPrefix: fingerprint.slice(0, 12),
            uses: rows.length,
            reused: rows.length > 1,
            anchor,
            ageSeconds,
            naiveAgeSeconds,
            withinWindow: ageSeconds !== undefined && ageSeconds <= windowSeconds,
            verdict: rows.length === 1
                ? 'single-use'
                : ageSeconds === undefined
                    ? 'unanchored'
                    : ageSeconds <= windowSeconds
                        ? 'reuse-within-window'
                        : 'reuse-stale',
            correctionMatters: naiveAgeSeconds <= windowSeconds
                && ageSeconds !== undefined
                && ageSeconds > windowSeconds,
        };
    });
}

/**
 * @returns {object} Mock audit showing the anchor correction.
 */
export function mediaKeyReuseSelfTest() {
    const day = 86400;
    const base = 1700000000;
    const fp = (char) => char.repeat(64);
    const results = auditMediaKeyReuse([
        { fingerprint: fp('a'), mediaKeyTimestamp: base, messageTimestamp: base },
        { fingerprint: fp('a'), mediaKeyTimestamp: base, messageTimestamp: base + 2 * day },
        { fingerprint: fp('b'), mediaKeyTimestamp: base - 30 * day, messageTimestamp: base },
        { fingerprint: fp('b'), mediaKeyTimestamp: base - 30 * day, messageTimestamp: base + day },
        { fingerprint: fp('c'), mediaKeyTimestamp: base, messageTimestamp: base },
    ], 7 * day);
    let rawKeyRejected = false;
    try {
        auditMediaKeyReuse([{ fingerprint: 'not-a-fingerprint' }], day);
    } catch {
        rawKeyRejected = true;
    }
    return { windowDays: 7, results, rawKeyRejected };
}
