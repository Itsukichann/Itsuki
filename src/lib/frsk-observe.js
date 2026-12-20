/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Passive fast-ratchet (frskmsg) observation. WA Web has no
 * frsk module at all; the only trace is the proto field
 * fastRatchetKeySenderKeyDistributionMessage allowlisted in
 * root-key appdata validation. Baileys 7.2.4 knows the token
 * but its decode switch throws Unknown e2e type for frskmsg,
 * and field 15 inside an ordinary pkmsg/msg is ignored.
 *
 * This only scans stored raw stanzas and decoded messages for
 * either carrier and reports metadata. Nothing is fed to the
 * sender-key processor and no frskmsg is ever sent; a sighting
 * is the evidence that would justify deeper work.
 */

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

function walk(node, visit) {
    if (!node || typeof node !== 'object') {
        return;
    }
    visit(node);
    for (const child of children(node)) {
        walk(child, visit);
    }
}

/**
 * Scan raw stanzas for frskmsg enc nodes.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @returns {object} Counts plus sighting metadata.
 */
export function scanFrskStanzas(stanzas) {
    const encTypes = {};
    const sightings = [];
    let messages = 0;
    for (const row of stanzas ?? []) {
        const node = row?.node ?? row;
        if (node?.tag !== 'message') {
            continue;
        }
        messages += 1;
        walk(node, (entry) => {
            if (entry.tag !== 'enc') {
                return;
            }
            const type = entry.attrs?.type ?? 'unknown';
            encTypes[type] = (encTypes[type] ?? 0) + 1;
            if (type === 'frskmsg') {
                sightings.push({
                    at: row.timestamp,
                    chat: node.attrs?.from,
                    participant: node.attrs?.participant,
                    version: entry.attrs?.v,
                    mediatype: entry.attrs?.mediatype,
                    direction: row.attrs?._direction ?? node.attrs?._direction ?? 'in',
                });
            }
        });
    }
    return { messages, encTypes, sightings };
}

/**
 * Check decoded messages for the fast-ratchet SKDM field.
 *
 * @param {object[]} messages - Stored message entries.
 * @returns {object[]} Sightings with metadata only.
 */
export function scanFrskMessages(messages) {
    const sightings = [];
    for (const entry of messages ?? []) {
        const field = entry?.message?.fastRatchetKeySenderKeyDistributionMessage;
        if (!field) {
            continue;
        }
        sightings.push({
            chat: entry.key?.remoteJid,
            id: entry.key?.id,
            groupId: field.groupId,
            skdmBytes: field.axolotlSenderKeyDistributionMessage?.length
                ?? field.senderKeyDistributionMessage?.length,
        });
    }
    return sightings;
}
