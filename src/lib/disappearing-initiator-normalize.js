/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Disappearing-mode initiator normalization. Baileys 7.2.4 passes
 * contextInfo.disappearingMode through untouched; the bot's
 * ephemeral-sync-response.js already maps the proto initiator for
 * its ESR path, but only inside that module and without checking
 * the initiatedByMe flag against it. This pure normalizer is the
 * shared shape: numeric or named proto values become
 * chat/me/other/unknown from the receiver's point of view, the
 * trigger is named, and an initiatedByMe that contradicts the
 * initiator is flagged instead of silently trusted.
 */

const INITIATOR_BY_VALUE = {
    0: 'unknown',
    1: 'chat',
    2: 'initiated-by-me',
    3: 'initiated-by-other',
    4: 'biz-upgrade',
};

const INITIATOR_BY_NAME = {
    UNKNOWN: 'unknown',
    CHANGED_IN_CHAT: 'chat',
    INITIATED_BY_ME: 'initiated-by-me',
    INITIATED_BY_OTHER: 'initiated-by-other',
    BIZ_UPGRADE_FB_HOSTING: 'biz-upgrade',
};

const TRIGGER_BY_VALUE = {
    0: 'unknown',
    1: 'chat_settings',
    2: 'account_settings',
    3: 'bulk_change',
    4: 'unknown_groups',
};

/**
 * Normalize one disappearingMode proto object.
 *
 * @param {object} mode - Proto disappearingMode, may be absent.
 * @param {boolean} [fromMe] - Whether the carrying message is ours.
 * @returns {object} initiator, trigger, initiatedByMe, consistent, issues.
 */
export function normalizeDisappearingInitiator(mode, fromMe = false) {
    if (!mode || typeof mode !== 'object') {
        return {
            initiator: 'unknown',
            trigger: 'unknown',
            initiatedByMe: undefined,
            consistent: true,
            issues: ['absent'],
        };
    }
    const raw = typeof mode.initiator === 'string'
        ? INITIATOR_BY_NAME[mode.initiator]
        : INITIATOR_BY_VALUE[mode.initiator];
    const issues = [];
    let initiator = 'unknown';
    if (raw === 'chat' || raw === 'unknown') {
        initiator = raw;
    } else if (raw === 'initiated-by-me') {
        initiator = fromMe ? 'me' : 'other';
    } else if (raw === 'initiated-by-other' || raw === 'biz-upgrade') {
        initiator = fromMe ? 'other' : 'me';
    } else {
        issues.push(`unknown-initiator:${mode.initiator ?? 'absent'}`);
    }
    const trigger = typeof mode.trigger === 'string'
        ? mode.trigger.toLowerCase()
        : TRIGGER_BY_VALUE[mode.trigger] ?? 'unknown';
    let initiatedByMe;
    if (typeof mode.initiatedByMe === 'boolean') {
        initiatedByMe = fromMe ? mode.initiatedByMe : !mode.initiatedByMe;
        if ((initiator === 'me' && !initiatedByMe)
            || (initiator === 'other' && initiatedByMe)) {
            issues.push('initiatedByMe-contradicts-initiator');
        }
    } else if (initiator === 'me' || initiator === 'other') {
        initiatedByMe = initiator === 'me';
    }
    return {
        initiator,
        trigger,
        initiatedByMe,
        consistent: !issues.some((issue) => issue.startsWith('initiatedByMe')),
        issues,
    };
}

/**
 * Proto initiator value for a normalized initiator, from the
 * sender's point of view. Unknown values fall back to
 * CHANGED_IN_CHAT, matching ephemeral-sync-response.js.
 *
 * @param {string} initiator - chat | me | other | unknown.
 * @returns {number} Proto DisappearingMode.Initiator value.
 */
export function disappearingInitiatorToProto(initiator) {
    return { chat: 1, me: 2, other: 3 }[initiator] ?? 1;
}
