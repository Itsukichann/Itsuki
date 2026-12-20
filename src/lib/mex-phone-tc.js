/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * MEX phone-number fetch, WA Web's exact shape. Proven from
 * wa-diff modules WAWebMexPhoneNumberFetchQuery.graphql
 * (persisted query id below, field xwa2_phone_number_fetch,
 * selections lid/pn_jid/status) and WAWebMexPhoneNumberFetch
 * (variables { input: { lid, tc_token, common_group_id } },
 * tc_token base64 via WAWebTrustedContactsUtils
 * .encodeTcTokenForMex, status SHARED/HIDDEN, response lid
 * must match the request, SHARED requires a valid regular
 * PN pn_jid). The TC token is an input hint, never part of
 * the reply. Baileys has no MEX phone-number fetch (checked
 * 7.2.0 tree: no query id, field, or argo codec; the bot
 * runs 7.2.4), but it does export readTcToken for the stored
 * token, which is reused here instead of hand-reading the
 * key store. WAWebPhoneNumberFetchJob sources the hint from
 * WAWebContactSyncPrivacyHints (stored chat tcToken, else a
 * common group); here the stored token is read when present
 * and a common group may be passed explicitly. Whatever the
 * reply carries, the phone number and token bytes are
 * dropped inside this module; only the sharing verdict and
 * whether a token was sent ever leave it. A non-JSON reply
 * (argo-encoded MEX for this companion identity; WA Web's
 * WAWebMexRelayEnvironment only ever JSON.parse-s the result
 * and wa-diff carries no argo codec) is reported with byte
 * length and head hex metadata only, never guessed.
 */

export const MEX_PHONE_QUERY_ID = '29081097114889027';

const PN_JID = /^\d+@s\.whatsapp\.net$/;
const LID_JID = /^\d+@lid$/;

/**
 * Normalize a MEX errors array to a short summary, following
 * WAWebMexRelayEnvironment.parseFatalExtensionError's pick:
 * the is_summary entry, else the first with an error_code,
 * else the first entry. Message text is server wording, not
 * payload data.
 *
 * @param {unknown} errors - Parsed errors field.
 * @returns {string|undefined} Error summary.
 */
export function mexErrorSummary(errors) {
    if (!Array.isArray(errors) || errors.length === 0) {
        return undefined;
    }
    const picked = errors.find((entry) => entry?.extensions?.is_summary === true)
        ?? errors.find((entry) => entry?.extensions?.error_code != null)
        ?? errors[0];
    const code = picked?.extensions?.error_code;
    const message = typeof picked?.message === 'string' ? picked.message : 'error MEX tanpa pesan';
    return code != null ? `${message} (error_code ${code})` : message;
}

/**
 * Reduce a parsed MEX reply to SHARED/HIDDEN/UNKNOWN,
 * mirroring WAWebMexPhoneNumberFetch's response validation.
 * The pn_jid is validated for shape and then dropped.
 *
 * @param {object} parsed - Parsed MEX JSON reply.
 * @param {string} expectedLid - LID JID that was queried.
 * @returns {object} Verdict only; never the number.
 */
export function classifyMexPhoneTc(parsed, expectedLid) {
    const field = parsed?.data?.xwa2_phone_number_fetch
        ?? parsed?.xwa2_phone_number_fetch;
    if (!field || typeof field !== 'object') {
        return {
            status: 'UNKNOWN',
            error: mexErrorSummary(parsed?.errors)
                ?? 'balasan MEX tidak membawa field xwa2_phone_number_fetch',
        };
    }
    if (expectedLid && field.lid !== expectedLid) {
        return { status: 'UNKNOWN', error: 'lid balasan tidak cocok dengan lid yang ditanya' };
    }
    if (field.status === 'HIDDEN') {
        return { status: 'HIDDEN' };
    }
    if (field.status === 'SHARED') {
        if (typeof field.pn_jid !== 'string' || !PN_JID.test(field.pn_jid)) {
            return { status: 'UNKNOWN', error: 'status SHARED tanpa pn_jid PN yang valid' };
        }
        return { status: 'SHARED' };
    }
    return { status: 'UNKNOWN', error: `status tidak dikenal: ${String(field.status ?? 'tidak ada')}` };
}

function encodeTcToken(tcToken) {
    if (tcToken instanceof Uint8Array && tcToken.length > 0) {
        return Buffer.from(tcToken).toString('base64');
    }
    if (typeof tcToken === 'string' && tcToken) {
        return tcToken;
    }
    return undefined;
}

async function storedTcToken(suki, lid) {
    try {
        const { readTcToken } = await import('@whiskeysockets/baileys/lib/Utils/tc-token-utils.js');
        return await readTcToken(suki, lid);
    } catch {
        return undefined;
    }
}

/**
 * Run the MEX phone-number fetch for one LID.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} options - Fetch options.
 * @param {string} options.lid - Target LID JID (digits@lid).
 * @param {Uint8Array|string} [options.tcToken] - Stored TC token bytes; read via Baileys when omitted.
 * @param {string} [options.commonGroupId] - Common group JID hint.
 * @param {Function} [options.readToken] - Token reader override for tests.
 * @returns {Promise<object>} SHARED/HIDDEN/UNKNOWN verdict only.
 */
export async function fetchMexPhoneTcStatus(suki, { lid, tcToken, commonGroupId, readToken } = {}) {
    if (typeof lid !== 'string' || !LID_JID.test(lid)) {
        throw new Error('target harus LID JID (digits@lid)');
    }
    const token = tcToken ?? await (readToken ? readToken(suki, lid) : storedTcToken(suki, lid));
    const encodedToken = encodeTcToken(token);
    const input = { lid };
    if (encodedToken) {
        input.tc_token = encodedToken;
    }
    if (commonGroupId) {
        input.common_group_id = commonGroupId;
    }
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: '@s.whatsapp.net',
            xmlns: 'w:mex',
        },
        content: [{
            tag: 'query',
            attrs: { query_id: MEX_PHONE_QUERY_ID },
            content: Buffer.from(JSON.stringify({ variables: { input } })),
        }],
    });
    const sent = {
        tcTokenSent: Boolean(encodedToken),
        tcTokenLength: token instanceof Uint8Array ? token.length : 0,
        commonGroupSent: Boolean(commonGroupId),
    };
    const node = (Array.isArray(result?.content) ? result.content : [])
        .find((child) => child?.tag === 'result');
    const bytes = node?.content instanceof Uint8Array
        ? Buffer.from(node.content)
        : Buffer.from(typeof node?.content === 'string' ? node.content : '');
    let parsed;
    try {
        parsed = JSON.parse(bytes.toString('utf8'));
    } catch {
        return {
            status: 'UNKNOWN',
            ...sent,
            replyBytes: bytes.length,
            replyHeadHex: bytes.subarray(0, 16).toString('hex'),
            error: 'balasan MEX bukan JSON (kemungkinan argo-encoded untuk identitas companion ini)',
        };
    }
    return { ...classifyMexPhoneTc(parsed, lid), ...sent };
}
