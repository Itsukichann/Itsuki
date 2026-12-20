/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * ADV expectedTs anti-rollback, WA Web's
 * WAWebAdvExpectedTsApi plus the persistence in
 * WAWebHandleAdvKeyIndexResultApi. When the server stanza
 * carries expected_ts ahead of the signed list timestamp,
 * the device record remembers it (with the last device-job
 * timestamp and when it was learned); a later list older
 * than the remembered expectedTs does not clear it, so a
 * rolled-back device list stays visible instead of being
 * silently accepted. It clears only when a list reaches
 * expectedTs, or when the stanza expected_ts matches and a
 * newer device job has run since. Baileys 7.2.4 parses
 * expected_ts out of the usync result but keeps no record,
 * so the record lives here in bot settings, one per
 * account user part. Only signature-valid lists (or a
 * stanza expected_ts with no list at all) update it;
 * unverified lists never move the record.
 */

const SETTING_PREFIX = 'adv-expected-ts:';

function numberOf(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
}

/**
 * WA Web computeNewExpectedTs, verbatim logic.
 *
 * @param {object} input
 * @param {number} [input.currentExpectedTs] - Stored expectedTs.
 * @param {number} [input.currentExpectedTsLastDeviceJobTs]
 * @param {number} [input.currentExpectedTsUpdateTs]
 * @param {number} [input.currentLastDeviceJobTs] - Newest device job.
 * @param {number} input.currentTs - Signed list timestamp.
 * @param {number} input.incomingExpectedTs - Stanza expected_ts.
 * @param {number} [input.nowSeconds] - Clock for expectedTsUpdateTs.
 * @returns {object} Next expectedTs fields.
 */
export function computeNewExpectedTs(input) {
    const next = {
        expectedTs: input.currentExpectedTs,
        expectedTsLastDeviceJobTs: input.currentExpectedTsLastDeviceJobTs,
        expectedTsUpdateTs: input.currentExpectedTsUpdateTs,
    };
    const incoming = numberOf(input.incomingExpectedTs);
    const currentTs = numberOf(input.currentTs) ?? 0;
    if (incoming === undefined || currentTs >= incoming
        || (next.expectedTs !== undefined && next.expectedTs >= incoming)) {
        return next;
    }
    next.expectedTs = incoming;
    next.expectedTsLastDeviceJobTs = input.currentLastDeviceJobTs;
    if (input.currentExpectedTs === undefined || currentTs >= input.currentExpectedTs) {
        next.expectedTsUpdateTs = input.nowSeconds ?? Math.floor(Date.now() / 1000);
    }
    return next;
}

/**
 * WA Web shouldClearExpectedTs, verbatim logic.
 *
 * @param {number} listTs - Signed list timestamp.
 * @param {number} [stanzaExpectedTs] - Stanza expected_ts.
 * @param {object} [record] - Stored record.
 * @param {number} [lastDeviceJobTs] - Newest device job.
 * @returns {boolean} True when the record may clear.
 */
export function shouldClearExpectedTs(listTs, stanzaExpectedTs, record, lastDeviceJobTs) {
    if (!record || record.deleted || record.expectedTs === undefined) {
        return false;
    }
    if (listTs >= record.expectedTs) {
        return true;
    }
    return listTs < record.expectedTs
        && stanzaExpectedTs === record.expectedTs
        && lastDeviceJobTs !== undefined
        && (record.expectedTsLastDeviceJobTs === undefined
            || lastDeviceJobTs > record.expectedTsLastDeviceJobTs);
}

function settingKey(jid) {
    const user = String(jid ?? '').split('@')[0].split(':')[0];
    return `${SETTING_PREFIX}${user}`;
}

/**
 * @param {object} store - Bot store.
 * @param {string} jid - Account JID, any form.
 * @returns {object | undefined} Stored expectedTs record.
 */
export function readAdvExpectedTs(store, jid) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(settingKey(jid)) || 'null');
        return parsed && typeof parsed === 'object' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Fold one ADV check into the persistent record and judge
 * rollback. A signature-valid list older than the stored
 * expectedTs (and not clearable) is a rollback signal; the
 * stored expectedTs is never lowered. A missing signed
 * list with a stanza expected_ts ahead of the record is
 * remembered the same way WA Web seeds it from the stanza.
 *
 * @param {object} store - Bot store; absent store judges without persisting.
 * @param {string} jid - Account JID, any form.
 * @param {object} verdict - From verifyAdvDeviceList.
 * @param {object} [options]
 * @param {number} [options.lastDeviceJobTs] - Newest device job, when known.
 * @param {number} [options.nowSeconds] - Clock override.
 * @returns {object} {record, rollback, cleared, persisted, reason}.
 */
export function observeAdvExpectedTs(store, jid, verdict, options = {}) {
    const previous = readAdvExpectedTs(store, jid);
    const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
    const signed = verdict?.kind === 'signed' && verdict.signatureValid === true;
    const listTs = signed ? numberOf(verdict.timestamp) : undefined;
    const stanzaExpectedTs = numberOf(verdict?.expectedTimestamp);
    if ((verdict?.kind === 'signed' && !signed) || (!signed && stanzaExpectedTs === undefined)) {
        return {
            record: previous,
            rollback: false,
            cleared: false,
            persisted: false,
            reason: verdict?.kind === 'signed'
                ? 'signature tidak valid; record tidak diubah'
                : 'tidak ada signed list dan tidak ada expected_ts',
        };
    }
    const cleared = signed
        && shouldClearExpectedTs(listTs, stanzaExpectedTs, previous, options.lastDeviceJobTs);
    const rollback = signed && !cleared
        && previous?.expectedTs !== undefined
        && listTs < previous.expectedTs;
    let record;
    if (cleared) {
        record = {
            expectedTs: undefined,
            expectedTsLastDeviceJobTs: undefined,
            expectedTsUpdateTs: undefined,
            lastListTs: listTs,
            rawId: verdict.rawId,
            updatedAt: nowSeconds,
        };
    } else {
        const next = computeNewExpectedTs({
            currentExpectedTs: previous?.expectedTs,
            currentExpectedTsLastDeviceJobTs: previous?.expectedTsLastDeviceJobTs,
            currentExpectedTsUpdateTs: previous?.expectedTsUpdateTs,
            currentLastDeviceJobTs: options.lastDeviceJobTs,
            currentTs: listTs ?? previous?.lastListTs ?? 0,
            incomingExpectedTs: stanzaExpectedTs,
            nowSeconds,
        });
        record = {
            ...next,
            lastListTs: listTs ?? previous?.lastListTs,
            rawId: signed ? verdict.rawId : previous?.rawId,
            rollbackCount: (previous?.rollbackCount ?? 0) + (rollback ? 1 : 0),
            lastRollbackAt: rollback ? nowSeconds : previous?.lastRollbackAt,
            updatedAt: nowSeconds,
        };
    }
    let persisted = false;
    try {
        if (store?.setSetting) {
            store.setSetting(settingKey(jid), JSON.stringify(record));
            persisted = true;
        }
    } catch {
        persisted = false;
    }
    return {
        record,
        previous,
        rollback,
        cleared,
        persisted,
        reason: rollback
            ? `list ts ${listTs} lebih lama dari expectedTs tersimpan ${previous.expectedTs}`
            : cleared
                ? 'list mencapai expectedTs; record dibersihkan'
                : record.expectedTs !== undefined
                    ? `expectedTs ${record.expectedTs} diingat; list belum mencapainya`
                    : 'tidak ada expectedTs yang perlu diingat',
    };
}
