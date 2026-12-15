/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isHostedPnUser, isJidGroup, isLidUser, isPnUser } from '@whiskeysockets/baileys';
import { isOwner, isSameUser, isStaff } from './identity.js';

function isNonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}

function classifyJid(value) {
    if (!isNonEmptyString(value)) {
        return {};
    }
    if (isPnUser(value) || isHostedPnUser(value)) {
        return { pn: value };
    }
    if (isLidUser(value)) {
        return { lid: value };
    }
    return {};
}

/**
 * Normalize an actor into a sender key, from either a message
 * context or a raw event payload. Accepts a bare JID string, an
 * object carrying `sender`/`senderLid`, an object carrying
 * `author`/`authorPn`, or an object carrying
 * `participant`/`participantPn`. Anything unrecognized yields
 * an empty key, which denies every fail-closed gate.
 *
 * @param {unknown} source - Message context, event payload, or JID.
 * @returns {import('./identity.js').SenderKey} The actor PN and LID, each undefined when unknown.
 */
export function identityFrom(source) {
    if (typeof source === 'string') {
        return classifyJid(source);
    }
    if (source === null || typeof source !== 'object') {
        return {};
    }
    if (isNonEmptyString(source.sender) || isNonEmptyString(source.senderLid)) {
        return {
            pn: isNonEmptyString(source.sender) ? source.sender : undefined,
            lid: isNonEmptyString(source.senderLid) ? source.senderLid : undefined,
        };
    }
    if (isNonEmptyString(source.pn) || isNonEmptyString(source.lid)) {
        return {
            pn: isNonEmptyString(source.pn) ? source.pn : undefined,
            lid: isNonEmptyString(source.lid) ? source.lid : undefined,
        };
    }
    const pn = source.authorPn ?? source.participantPn;
    const actor = source.author ?? source.participant;
    return { ...classifyJid(actor), ...(isNonEmptyString(pn) ? { pn } : {}) };
}

/**
 * Owner check for any handler style. Denies on an unresolvable
 * identity, never grants.
 *
 * @param {unknown} source - Message context, event payload, or JID.
 * @param {object} [staff] - Staff lists from config.
 * @param {string[]} [staff.owners] - Owner entries.
 * @returns {boolean} True only when the actor PN matches an owner.
 */
export function isOwnerOf(source, staff) {
    return isOwner(identityFrom(source), staff?.owners);
}

/**
 * Staff check (owner or admin) for any handler style. Denies on
 * an unresolvable identity, never grants.
 *
 * @param {unknown} source - Message context, event payload, or JID.
 * @param {object} [staff] - Staff lists from config.
 * @param {string[]} [staff.owners] - Owner entries.
 * @param {string[]} [staff.admins] - Admin entries.
 * @returns {boolean} True only when the actor PN matches staff.
 */
export function isStaffOf(source, staff) {
    return isStaff(identityFrom(source), staff);
}

/**
 * Whether a JID addresses a group chat. Safe for non-string input.
 *
 * @param {unknown} jid - Chat JID, such as `m.chat` or a payload id.
 * @returns {boolean} True only for group JIDs.
 */
export function isGroupJid(jid) {
    return typeof jid === 'string' && isJidGroup(jid);
}

/**
 * Group-admin check from the cached metadata. Fail-closed: a
 * missing metadata entry, a missing participant, or a failed
 * store read denies. Owners are not granted here; the caller
 * checks ownership separately.
 *
 * @param {import('../store/index.js').StoreHandle} store - Own store facade.
 * @param {string} chatJid - Group chat JID.
 * @param {unknown} source - Message context, event payload, or JID.
 * @returns {boolean} True only when the actor is a group admin.
 */
export function isGroupAdmin(store, chatJid, source) {
    const identity = identityFrom(source);
    if (!isNonEmptyString(identity.pn) && !isNonEmptyString(identity.lid)) {
        return false;
    }
    let metadata;
    try {
        metadata = store?.getGroupMetadata(chatJid);
    } catch {
        return false;
    }
    const participant = (metadata?.participants ?? []).find((candidate) => {
        if (typeof candidate?.id !== 'string') {
            return false;
        }
        return (identity.pn !== undefined && isSameUser(candidate.id, identity.pn))
            || (identity.lid !== undefined && isSameUser(candidate.id, identity.lid));
    });
    return participant?.admin === 'admin'
        || participant?.admin === 'superadmin'
        || participant?.isAdmin === true
        || participant?.isSuperAdmin === true;
}
