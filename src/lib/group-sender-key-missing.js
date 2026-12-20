/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Group sender-key-missing classification, observe only.
 * WA Web counts a group skmsg decrypt failure only when
 * the retry reason is SignalErrorNoSession, bucketed as
 * install_pending (a sender-key install for that author
 * is in flight), offline (the stanza arrived offline),
 * offline_backlog_pending (offline queue still draining),
 * or online (WAWebGroupSenderKeyMissingCounter). Baileys
 * 7.2.4 exposes no install-pending or queue-depth API and
 * surfaces the failure only as an outgoing retry receipt
 * (reason 8 MissingSenderKey / 3 SenderKeyError in the
 * bot's retry table) plus the raw group stanza.
 *
 * This classifies what the raw stanza window proves:
 * outgoing group retry receipts with sender-key reasons,
 * bucketed offline vs online from stanza attrs, with
 * install_pending and offline_backlog_pending reported
 * as unobservable rather than guessed. No retry is sent,
 * suppressed, or answered differently.
 */

export const SENDER_KEY_RETRY_REASONS = {
    3: 'SenderKeyError',
    8: 'MissingSenderKey',
};

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

function isGroupJid(jid) {
    return typeof jid === 'string' && jid.endsWith('@g.us');
}

/**
 * Classify one raw stanza as a group sender-key-missing
 * signal, if it is one. Two shapes count: an outgoing
 * retry receipt for a group with a sender-key reason, and
 * an incoming group message stanza carrying an skmsg enc
 * node (the ciphertext type WA Web gates on).
 *
 * @param {object} row - Raw stanza row from the store.
 * @returns {object | undefined} Classification metadata.
 */
export function classifySenderKeyMissingStanza(row) {
    const node = row?.node ?? row;
    const attrs = node?.attrs ?? {};
    if (node?.tag === 'receipt' && attrs.type === 'retry' && isGroupJid(attrs.from)) {
        const retry = children(node).find((entry) => entry?.tag === 'retry');
        const error = retry?.attrs?.error !== undefined ? Number(retry.attrs.error) : undefined;
        if (!(error in SENDER_KEY_RETRY_REASONS)) {
            return undefined;
        }
        return {
            kind: 'retry-receipt',
            at: row.timestamp,
            chat: attrs.from,
            participant: attrs.participant,
            messageId: attrs.id,
            error,
            errorName: SENDER_KEY_RETRY_REASONS[error],
            count: retry?.attrs?.count !== undefined ? Number(retry.attrs.count) : undefined,
            bucket: attrs.offline !== undefined ? 'offline' : 'online',
            installPending: 'unobservable',
        };
    }
    if (node?.tag === 'message' && isGroupJid(attrs.from)) {
        const enc = children(node).find((entry) => entry?.tag === 'enc');
        if (enc?.attrs?.type !== 'skmsg') {
            return undefined;
        }
        return {
            kind: 'group-skmsg',
            at: row.timestamp,
            chat: attrs.from,
            participant: attrs.participant,
            messageId: attrs.id,
            bucket: attrs.offline !== undefined ? 'offline' : 'online',
            installPending: 'unobservable',
        };
    }
    return undefined;
}

/**
 * Summarize a raw stanza window. Retry receipts are the
 * missing-key signal; group skmsg stanzas are the
 * denominator WA Web's counter implicitly compares to.
 *
 * @param {object[]} stanzas - Raw stanza rows, newest first.
 * @returns {object} Counts by bucket and reason, plus samples.
 */
export function summarizeSenderKeyMissing(stanzas) {
    const classified = (stanzas ?? []).map(classifySenderKeyMissingStanza).filter(Boolean);
    const retries = classified.filter((entry) => entry.kind === 'retry-receipt');
    const skmsg = classified.filter((entry) => entry.kind === 'group-skmsg');
    const byBucket = { offline: 0, online: 0 };
    const byReason = {};
    const byChat = {};
    for (const entry of retries) {
        byBucket[entry.bucket] += 1;
        byReason[entry.errorName] = (byReason[entry.errorName] ?? 0) + 1;
        byChat[entry.chat] = (byChat[entry.chat] ?? 0) + 1;
    }
    return {
        retries: retries.length,
        groupSkmsg: skmsg.length,
        byBucket,
        byReason,
        topChats: Object.entries(byChat).sort((a, b) => b[1] - a[1]).slice(0, 5),
        samples: retries.slice(0, 10),
        unobservableBuckets: ['install_pending', 'offline_backlog_pending'],
    };
}
