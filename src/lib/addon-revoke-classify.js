/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Add-on revoke classification. Baileys 7.2.4 surfaces a revoke
 * only as protocolMessage type REVOKE (0) and leaves add-on
 * semantics to the host; retry-guards.js already refuses resends
 * of revoked content and orphan-addons.js defers add-ons whose
 * parent is missing, but nothing says what kind of revoke an
 * incoming message is. This pure classifier distinguishes a
 * revoke of an add-on itself, a revoke of a parent that has
 * add-ons, and the soft removals add-ons use instead of REVOKE
 * (empty reaction text, unpin). It changes no state: callers
 * decide whether to drop queued orphans or mark a parent gone.
 */

const ADDON_FIELDS = {
    reactionMessage: 'reaction',
    encReactionMessage: 'enc-reaction',
    encCommentMessage: 'enc-comment',
    pollUpdateMessage: 'poll-vote',
    eventResponseMessage: 'event-response',
    pinInChatMessage: 'pin',
    keepInChatMessage: 'keep',
    secretEncryptedMessage: 'secret-edit',
};

function contentOf(message) {
    let content = message?.message ?? message ?? {};
    for (let depth = 0; depth < 4; depth += 1) {
        const inner = content?.ephemeralMessage?.message
            ?? content?.viewOnceMessage?.message
            ?? content?.viewOnceMessageV2?.message;
        if (!inner) {
            break;
        }
        content = inner;
    }
    return content ?? {};
}

/**
 * Add-on kinds present in one message content. Pure.
 *
 * @param {object} message - WAMessage or its content.
 * @returns {string[]} Add-on kind labels.
 */
export function addonKindsOf(message) {
    const content = contentOf(message);
    return Object.entries(ADDON_FIELDS)
        .filter(([field]) => content[field])
        .map(([, kind]) => kind);
}

/**
 * Classify one incoming message as a revoke/removal, if it is.
 *
 * @param {object} message - WAMessage or its content.
 * @param {object} [opts]
 * @param {object} [opts.parent] - Stored parent content the revoke targets, when known.
 * @param {string[]} [opts.queuedAddonKinds] - Orphan add-on kinds queued for the target.
 * @returns {object} Verdict: kind, targetId, targetAddonKinds, action.
 */
export function classifyAddonRevoke(message, opts = {}) {
    const content = contentOf(message);
    const protocol = content.protocolMessage;
    if (protocol && (protocol.type === 0 || protocol.type === 'REVOKE')) {
        const targetAddonKinds = opts.parent ? addonKindsOf(opts.parent) : [];
        const queued = opts.queuedAddonKinds ?? [];
        const isAddonTarget = targetAddonKinds.length > 0;
        return {
            kind: isAddonTarget ? 'revoke-addon' : 'revoke-parent',
            targetId: protocol.key?.id,
            targetAddonKinds,
            queuedAddonKinds: queued,
            action: queued.length ? 'drop-queued-orphans' : 'mark-revoked',
        };
    }
    const reaction = content.reactionMessage ?? content.encReactionMessage;
    if (reaction && (reaction.text === '' || reaction.text == null)) {
        return {
            kind: 'reaction-removal',
            targetId: reaction.key?.id,
            targetAddonKinds: ['reaction'],
            queuedAddonKinds: [],
            action: 'clear-reaction',
        };
    }
    const pin = content.pinInChatMessage;
    if (pin && (pin.type === 2 || pin.type === 'UNPIN_FOR_ALL')) {
        return {
            kind: 'unpin',
            targetId: pin.key?.id,
            targetAddonKinds: ['pin'],
            queuedAddonKinds: [],
            action: 'clear-pin',
        };
    }
    const keep = content.keepInChatMessage;
    if (keep && (keep.type === 2 || keep.type === 'UNDO_KEEP_FOR_ALL')) {
        return {
            kind: 'unkeep',
            targetId: keep.key?.id,
            targetAddonKinds: ['keep'],
            queuedAddonKinds: [],
            action: 'clear-keep',
        };
    }
    return {
        kind: 'none',
        targetId: undefined,
        targetAddonKinds: addonKindsOf(message),
        queuedAddonKinds: [],
        action: 'ignore',
    };
}
