/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Newsletter MyAddOns reconciliation probe, local and
 * read-only. Baileys 7.2.4 checked first: it has newsletter
 * fetch APIs but no MyAddOns query, and no MEX query id for it
 * is proven in this tree, so none is invented here. The probe
 * reconciles add-on-bearing messages already in the bot store
 * for one newsletter chat: parent present or missing,
 * duplicates, and entries without a server id. Counts and ids
 * of parents only; no message bodies leave this module.
 */

const ADDON_KEYS = [
    'reactionMessage',
    'pollUpdateMessage',
    'eventResponseMessage',
    'commentMessage',
];

function addonOf(message) {
    const content = message?.message ?? message;
    for (const key of ADDON_KEYS) {
        if (content?.[key]) {
            return { kind: key, body: content[key] };
        }
    }
    return null;
}

function parentIdOf(body) {
    return body?.key?.id ?? body?.pollCreationMessageKey?.id
        ?? body?.targetMessageKey?.id ?? null;
}

/**
 * @param {object[]} messages - Stored WAMessage-like entries.
 * @returns {object} Reconciliation counts and orphan parent ids.
 */
export function reconcileNewsletterAddons(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const knownIds = new Set(list.map((entry) => entry?.key?.id).filter(Boolean));
    const seenAddon = new Set();
    const report = {
        scanned: list.length,
        addons: 0,
        matched: 0,
        orphanParentMissing: 0,
        duplicates: 0,
        withoutServerId: 0,
        byKind: {},
        orphanParentIds: [],
    };
    for (const entry of list) {
        const addon = addonOf(entry);
        if (!addon) {
            continue;
        }
        report.addons += 1;
        report.byKind[addon.kind] = (report.byKind[addon.kind] ?? 0) + 1;
        if (!entry?.key?.id) {
            report.withoutServerId += 1;
        }
        const dedupe = `${addon.kind}:${entry?.key?.id ?? ''}:${parentIdOf(addon.body) ?? ''}`;
        if (seenAddon.has(dedupe)) {
            report.duplicates += 1;
        }
        seenAddon.add(dedupe);
        const parentId = parentIdOf(addon.body);
        if (parentId && knownIds.has(parentId)) {
            report.matched += 1;
        } else {
            report.orphanParentMissing += 1;
            if (parentId && report.orphanParentIds.length < 10) {
                report.orphanParentIds.push(parentId);
            }
        }
    }
    return report;
}

/**
 * @param {object} store - Bot store with listMessages.
 * @param {string} newsletterJid - Chat JID ending in @newsletter.
 * @param {number} [limit] - Messages to scan.
 * @returns {object} Reconciliation report for the chat.
 */
export function probeNewsletterMyAddons(store, newsletterJid, limit = 200) {
    const messages = store?.listMessages
        ? store.listMessages(newsletterJid, limit)
        : [];
    return {
        newsletterJid,
        ...reconcileNewsletterAddons(messages),
        note: 'Probe lokal dari store; query MyAddOns server belum terbukti, tidak ditebak.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function newsletterMyAddonsMockSelfTest() {
    const messages = [
        { key: { id: 'P1' }, message: { conversation: 'post' } },
        {
            key: { id: 'A1' },
            message: { reactionMessage: { key: { id: 'P1' }, text: 'x' } },
        },
        {
            key: { id: 'A2' },
            message: { reactionMessage: { key: { id: 'HILANG' }, text: 'y' } },
        },
        {
            key: { id: 'A1' },
            message: { reactionMessage: { key: { id: 'P1' }, text: 'x' } },
        },
    ];
    const report = reconcileNewsletterAddons(messages);
    const checks = [
        `addons=${report.addons}`,
        `matched=${report.matched}`,
        `orphan=${report.orphanParentMissing}`,
        `duplicates=${report.duplicates}`,
    ];
    const ok = report.addons === 3 && report.matched === 2
        && report.orphanParentMissing === 1 && report.duplicates === 1;
    return { ok, checks };
}
