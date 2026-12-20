/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { CRL_NAMES, fetchBotCrls } from './bot-signature.js';

/**
 * Standalone bot CRL MEX query status. The fetch itself
 * already exists (fetchBotCrl/fetchBotCrls in
 * bot-signature.js, WAWebMexFetchBotCertificateRevocationList
 * shape, query id proven there) and is reused unchanged;
 * Baileys 7.2.4 has no bot CRL API. The gap built here is a
 * freshness verdict per CRL without needing a signed message
 * to verify: readable or not, revoked-serial count, and
 * whether nextUpdate has passed. Serials themselves are
 * never listed.
 */

/**
 * Freshness verdict for one CRL state.
 *
 * @param {object} state - fetchBotCrl result.
 * @param {number} [nowMs] - Clock override for tests.
 * @returns {object} Status metadata only.
 */
export function crlFreshness(state, nowMs = Date.now()) {
    if (!state?.serials) {
        return {
            crlName: state?.crlName,
            readable: false,
            verdict: 'unreadable',
            error: state?.error ?? 'tidak ada data CRL',
        };
    }
    const expired = state.nextUpdateMs !== undefined && state.nextUpdateMs <= nowMs;
    return {
        crlName: state.crlName,
        readable: true,
        verdict: expired ? 'expired' : 'fresh',
        revokedCount: state.serials.size,
        thisUpdateMs: state.thisUpdateMs,
        nextUpdateMs: state.nextUpdateMs,
    };
}

/**
 * Query the bot CRL over MEX and grade freshness.
 *
 * @param {object} suki - Baileys socket.
 * @param {Function} [fetchCrls] - Injected fetcher for tests.
 * @returns {Promise<object[]>} One verdict per CRL name.
 */
export async function queryBotCrlStatus(suki, fetchCrls = fetchBotCrls) {
    const byName = await fetchCrls(suki);
    return CRL_NAMES.map((crlName) => crlFreshness({ ...byName?.[crlName], crlName }));
}
