/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { base64Modulo } from './media-probe.js';

/**
 * MMS vcache/auth refresh observation. Baileys 7.2.4 was
 * checked first: refreshMediaConn caches hosts/auth/ttl/
 * fetchDate and refreshes on ttl alone, discarding auth_ttl
 * and max_buckets; media-probe.js already parses those from
 * a raw media_conn IQ and computes the vcache bucket. This
 * module adds only the observation layer on top: auth is
 * reported as presence/length, never its value, and the
 * refresh decision uses the earlier of ttl and auth_ttl when
 * both are known, which Baileys' ttl-only check can miss.
 * Nothing here forces a refresh or sends an IQ by itself.
 */

/**
 * @param {object} mediaConn - Baileys MediaConnInfo shape.
 * @param {{authTtl?: number, maxBuckets?: number, now?: number}} [extra] - Parsed IQ extras.
 * @returns {object} Metadata-only observation.
 */
export function observeMediaConn(mediaConn, { authTtl, maxBuckets, now = Date.now() } = {}) {
    const fetchMs = mediaConn?.fetchDate instanceof Date
        ? mediaConn.fetchDate.getTime()
        : Number(mediaConn?.fetchDate);
    const ageSeconds = Number.isFinite(fetchMs)
        ? Math.max(0, Math.floor((now - fetchMs) / 1000))
        : undefined;
    const ttl = Number(mediaConn?.ttl);
    const authTtlSeconds = Number(authTtl);
    const limits = [ttl, authTtlSeconds].filter((value) => Number.isFinite(value) && value > 0);
    const effectiveTtl = limits.length ? Math.min(...limits) : undefined;
    return {
        hostCount: Array.isArray(mediaConn?.hosts) ? mediaConn.hosts.length : 0,
        hostnames: (mediaConn?.hosts ?? []).map((host) => host?.hostname).filter(Boolean),
        authPresent: Boolean(mediaConn?.auth),
        authLength: typeof mediaConn?.auth === 'string' ? mediaConn.auth.length : 0,
        ttl: Number.isFinite(ttl) ? ttl : undefined,
        authTtl: Number.isFinite(authTtlSeconds) ? authTtlSeconds : undefined,
        maxBuckets: Number.isFinite(Number(maxBuckets)) ? Number(maxBuckets) : undefined,
        ageSeconds,
        effectiveTtl,
        refreshDue: ageSeconds !== undefined
            && effectiveTtl !== undefined
            && ageSeconds > effectiveTtl,
        baileysWouldRefresh: ageSeconds !== undefined
            && Number.isFinite(ttl)
            && ageSeconds > ttl,
    };
}

/**
 * Vcache bucket for an encrypted-file hash, reusing
 * media-probe's WA Web modulo walk.
 *
 * @param {Buffer | Uint8Array | string} fileEncSha256 - Encrypted file hash.
 * @param {number} maxBuckets - media_conn max_buckets.
 * @returns {number | undefined} Bucket, or undefined without inputs.
 */
export function vcacheBucket(fileEncSha256, maxBuckets) {
    if (!fileEncSha256 || !maxBuckets) {
        return undefined;
    }
    const base64 = typeof fileEncSha256 === 'string'
        ? fileEncSha256
        : Buffer.from(fileEncSha256).toString('base64');
    return base64Modulo(base64, maxBuckets) + 100;
}

/**
 * Observe the socket's cached media conn without forcing a
 * refresh. The auth value never leaves this module.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [extra] - Parsed IQ extras, see observeMediaConn.
 * @returns {Promise<object>} Metadata-only observation.
 */
export async function observeSocketMediaConn(suki, extra) {
    if (typeof suki?.refreshMediaConn !== 'function') {
        return { available: false };
    }
    const mediaConn = await suki.refreshMediaConn(false);
    return { available: true, ...observeMediaConn(mediaConn, extra) };
}

/**
 * @returns {object} Mock observation checks.
 */
export function vcacheAuthSelfTest() {
    const now = 1700000000000;
    const staleAuth = observeMediaConn(
        {
            hosts: [{ hostname: 'mmg.whatsapp.net' }],
            auth: 'mock-auth-value',
            ttl: 3600,
            fetchDate: new Date(now - 1800 * 1000),
        },
        { authTtl: 900, maxBuckets: 16, now },
    );
    const fresh = observeMediaConn(
        {
            hosts: [{ hostname: 'mmg.whatsapp.net' }],
            auth: 'mock-auth-value',
            ttl: 3600,
            fetchDate: new Date(now - 60 * 1000),
        },
        { authTtl: 900, maxBuckets: 16, now },
    );
    return {
        staleAuth,
        freshRefreshDue: fresh.refreshDue,
        authValueLeaked: JSON.stringify(staleAuth).includes('mock-auth-value'),
        mockBucket: vcacheBucket(Buffer.alloc(32, 7), 16),
    };
}
