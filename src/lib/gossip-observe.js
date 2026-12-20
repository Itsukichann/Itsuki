/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Bot-group gossip and TC-token stanza observation. WA Web
 * caches which bot participants a group message secret belongs
 * to (WAWebMsmsgMsgSecretCache, fed from
 * botMetadata.botGroupMetadata.participantsMetadata) so a
 * Meta AI response in a multi-bot group is attributed to the
 * right bot; Baileys 7.2.4 decrypts the addon but never reads
 * the gossip fields. WA Web also harvests a TC token carried
 * on an incoming message stanza into an orphan table when no
 * chat row exists yet; Baileys only harvests tokens from
 * privacy notifications and issuance results.
 *
 * Observe only, metadata only: bot fbid lists, counts, and
 * token presence/length. No secret or token bytes are stored,
 * and no cache or enforcement is built until a sighting
 * proves the fields reach this companion.
 */

const OBSERVATIONS_SETTING = 'gossip-observations';
const OBSERVATIONS_MAX = 100;

function readObservations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(OBSERVATIONS_SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch {
        return [];
    }
}

/**
 * Classify bot-group gossip metadata on one message.
 *
 * @param {object} message - Full WAMessage.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyGossip(message) {
    const metadata = message?.message?.messageContextInfo?.botMetadata;
    const participants = metadata?.botGroupMetadata?.participantsMetadata;
    const singular = metadata?.botGroupParticipant;
    if (!Array.isArray(participants) && !singular) {
        return undefined;
    }
    const fbids = (participants ?? [])
        .map((entry) => entry?.botFbid ?? entry?.fbid)
        .filter((value) => value !== undefined && value !== null)
        .map(String);
    return {
        botFbids: fbids,
        botCount: fbids.length,
        legacySingular: fbids.length === 0 && !!singular,
        hasBotMetadata: !!metadata,
    };
}

/**
 * Record one gossip observation in the store ring.
 *
 * @param {object} store - Bot store facade.
 * @param {object} message - Full WAMessage.
 * @param {object} classification - classifyGossip result.
 * @returns {boolean} True when recorded.
 */
export function recordGossipObservation(store, message, classification) {
    if (!classification || !message?.key?.remoteJid || !message?.key?.id) {
        return false;
    }
    const dedupe = `${message.key.remoteJid}\n${message.key.id}`;
    const entries = readObservations(store).filter((entry) => entry.dedupe !== dedupe);
    entries.push({
        dedupe,
        at: Date.now(),
        chat: message.key.remoteJid,
        sender: message.key.participant ?? message.key.remoteJid,
        fromMe: message.key.fromMe === true,
        ...classification,
    });
    try {
        store?.setSetting?.(OBSERVATIONS_SETTING, JSON.stringify(entries.slice(-OBSERVATIONS_MAX)));
        return true;
    } catch {
        return false;
    }
}

/**
 * Newest-first recorded gossip observations.
 *
 * @param {object} store - Bot store facade.
 * @param {number} [limit] - Maximum entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listGossipObservations(store, limit = 20) {
    return readObservations(store).slice(-Math.max(1, limit)).reverse();
}

function walk(node, visit) {
    if (!node || typeof node !== 'object') {
        return;
    }
    visit(node);
    for (const child of Array.isArray(node.content) ? node.content : []) {
        walk(child, visit);
    }
}

/**
 * Scan raw stanzas for a tctoken child on message nodes.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @returns {object} Counts plus sighting metadata.
 */
export function scanTcTokenStanzas(stanzas) {
    let messages = 0;
    const sightings = [];
    for (const row of stanzas ?? []) {
        const node = row?.node ?? row;
        if (node?.tag !== 'message') {
            continue;
        }
        messages += 1;
        walk(node, (entry) => {
            if (entry.tag === 'tctoken') {
                sightings.push({
                    at: row.timestamp,
                    chat: node.attrs?.from,
                    direction: row.attrs?._direction ?? node.attrs?._direction ?? 'in',
                    timestampAttr: entry.attrs?.t,
                });
            }
        });
    }
    return { messages, sightings };
}
