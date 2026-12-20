/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * LID-change observation, passive only. Baileys 7.2.4
 * emits lid-mapping.update {pn, lid} and the bot store
 * upserts it, and the proto carries a CHANGE_LID (213)
 * stub type, but neither Baileys nor the mined WA Web
 * set names a MEX query for LID changes, so no MEX
 * request is guessed or sent here. What can be proven
 * passively: mapping updates classified against the
 * previously stored LID, CHANGE_LID stub messages, and
 * raw iq/notification stanzas whose attrs mention lid
 * or mex. Mappings themselves are never rewritten by
 * this module; the store's own upsert stays in charge.
 */

const SETTING = 'lid-change-observations';
const MAX_ENTRIES = 100;
export const CHANGE_LID_STUB_TYPE = 213;

/**
 * Classify one lid-mapping.update payload against the
 * LID previously stored for that PN.
 *
 * @param {object} payload - {pn, lid} mapping update.
 * @param {string | null} [previousLid] - Stored LID before the update.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyLidMappingUpdate(payload, previousLid) {
    const pn = payload?.pn;
    const lid = payload?.lid;
    if (typeof pn !== 'string' || typeof lid !== 'string' || !pn || !lid) {
        return undefined;
    }
    return {
        kind: 'lid-mapping.update',
        pn,
        lid,
        previousLid: previousLid ?? undefined,
        verdict: !previousLid ? 'new' : previousLid === lid ? 'same' : 'changed',
        at: Date.now(),
    };
}

/**
 * Classify one message carrying a CHANGE_LID stub.
 *
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyChangeLidStub(message) {
    const stubType = Number(message?.messageStubType ?? message?.stubType);
    if (stubType !== CHANGE_LID_STUB_TYPE) {
        return undefined;
    }
    return {
        kind: 'change-lid-stub',
        chat: message?.key?.remoteJid,
        participant: message?.key?.participant,
        messageId: message?.key?.id,
        stubParameters: Array.isArray(message?.messageStubParameters)
            ? message.messageStubParameters.length
            : 0,
        at: Number(message?.messageTimestamp) * 1000 || Date.now(),
    };
}

function nodeMentions(node, depth = 0) {
    const mentions = [];
    if (!node || typeof node !== 'object' || depth > 4) {
        return mentions;
    }
    for (const [key, value] of Object.entries(node.attrs ?? {})) {
        if (/lid|mex/i.test(key) || (typeof value === 'string' && /lid|mex/i.test(value))) {
            mentions.push(`${node.tag ?? '?'}@${key}`);
        }
    }
    for (const child of Array.isArray(node.content) ? node.content : []) {
        mentions.push(...nodeMentions(child, depth + 1));
    }
    return mentions;
}

/**
 * Scan raw stanzas for iq/notification nodes mentioning
 * lid or mex in their attrs. Attr names only; values
 * stay in the stanza store.
 *
 * @param {object[]} stanzas - Raw stanza rows, newest first.
 * @returns {object[]} Matching stanza summaries.
 */
export function scanLidMexStanzas(stanzas) {
    const matches = [];
    for (const row of stanzas ?? []) {
        const node = row?.node ?? row;
        if (node?.tag !== 'iq' && node?.tag !== 'notification') {
            continue;
        }
        const mentions = nodeMentions(node);
        if (!mentions.length) {
            continue;
        }
        matches.push({
            tag: node.tag,
            type: node.attrs?.type,
            xmlns: node.attrs?.xmlns,
            from: node.attrs?.from,
            at: row.timestamp,
            mentions: [...new Set(mentions)].slice(0, 8),
        });
    }
    return matches;
}

/**
 * Record one observation entry.
 *
 * @param {object} store - Bot store.
 * @param {object} entry - Classification entry.
 * @returns {boolean} True when recorded.
 */
export function recordLidChangeObservation(store, entry) {
    if (!store?.getSetting || !store?.setSetting || !entry) {
        return false;
    }
    try {
        const parsed = JSON.parse(store.getSetting(SETTING) ?? '[]');
        const entries = Array.isArray(parsed) ? parsed : [];
        entries.push(entry);
        store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {object} store - Bot store.
 * @returns {object[]} Recorded observations, newest last.
 */
export function listLidChangeObservations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
