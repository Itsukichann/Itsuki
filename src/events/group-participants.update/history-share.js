/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { areJidsSameUser, isLidUser, isPnUser } from '@whiskeysockets/baileys';

const MAX_MEMBERSHIP_CHECKS = 5;
const MEMBERSHIP_CHECK_DELAY_MS = 1000;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function matchesParticipant(participant, candidate) {
    return areJidsSameUser(participant.id, candidate)
        || (!!participant.lid && areJidsSameUser(participant.lid, candidate))
        || (!!participant.phoneNumber && areJidsSameUser(participant.phoneNumber, candidate));
}

function resolvesAny(candidates, participants) {
    return candidates.some((candidate) => participants.some((participant) => matchesParticipant(participant, candidate)));
}

function expandCandidates(id, store) {
    const forms = new Set([id]);
    try {
        if (isLidUser(id)) {
            const pn = store.getPNForLID?.(id);
            if (pn) {
                forms.add(pn);
            }
        } else if (isPnUser(id)) {
            const lid = store.getLIDForPN?.(id);
            if (lid) {
                forms.add(lid);
            }
        }
    } catch {
        // A failed mapping lookup must not block sharing.
    }
    return [...forms];
}

/**
 * Wait until at least one receiver appears in the live group
 * roster. The join stub that triggers this handler can arrive
 * before the server's group metadata lists the new member, and
 * sending before then fails with "none of the receivers is a
 * participant of the group". Returns false when nobody resolves
 * within the bounded wait.
 */
async function waitForMembership(suki, groupJid, candidates, logger) {
    if (typeof suki.groupMetadata !== 'function') {
        return true;
    }
    for (let attempt = 0; attempt < MAX_MEMBERSHIP_CHECKS; attempt += 1) {
        try {
            const metadata = await suki.groupMetadata(groupJid);
            if (resolvesAny(candidates, metadata?.participants ?? [])) {
                return true;
            }
        } catch (error) {
            logger.debug({ err: error, chat: groupJid }, 'live group metadata lookup failed while waiting for new member');
        }
        if (attempt + 1 < MAX_MEMBERSHIP_CHECKS) {
            await sleep(MEMBERSHIP_CHECK_DELAY_MS);
        }
    }
    return false;
}

/**
 * Share the stored history of a group with members who just
 * joined it. Only `add` actions qualify: WhatsApp refuses history
 * downloads for existing members. Stays silent when the toggle is
 * off, nobody new qualifies, nothing is stored, or the new member
 * never appears in the group roster. Failures other than the
 * unresolved-receiver race propagate to the dispatch stage,
 * which reports them to the owner.
 *
 * @param {object} payload - The `group-participants.update` payload.
 * @param {object} context - Handler context.
 */
export async function shareHistory(payload, { suki, store, logger, autoShareGroupHistory }) {
    if (autoShareGroupHistory !== true) {
        return;
    }
    if (payload?.action !== 'add') {
        return;
    }
    const botJid = suki?.user?.id;
    const receivers = (payload.participants ?? [])
        .map((participant) => (typeof participant === 'string' ? participant : participant?.id))
        .filter((id) => typeof id === 'string' && id !== '' && (botJid === undefined || !areJidsSameUser(id, botJid)));
    if (receivers.length === 0) {
        return;
    }
    const messages = store.listMessages(payload.id);
    if (messages.length === 0) {
        logger.debug({ chat: payload.id }, 'group history share skipped: nothing stored');
        return;
    }
    const candidates = [...new Set(receivers.flatMap((id) => expandCandidates(id, store)))];
    const resolved = await waitForMembership(suki, payload.id, candidates, logger);
    if (!resolved) {
        logger.debug({ chat: payload.id, receivers: receivers.length }, 'group history share skipped: new member never appeared in the group roster');
        return;
    }
    try {
        await suki.sendGroupHistory(payload.id, candidates, messages);
    } catch (error) {
        const unresolvedRace = error?.output?.statusCode === 400
            && typeof error?.message === 'string'
            && error.message.includes('none of the receivers is a participant');
        if (!unresolvedRace) {
            throw error;
        }
        logger.debug({ chat: payload.id }, 'group history share skipped: receivers no longer resolve as participants');
        return;
    }
    logger.info({ chat: payload.id, receivers: receivers.length, messages: messages.length }, 'group history shared with new members');
}
