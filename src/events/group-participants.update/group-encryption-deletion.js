/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    bumpGroupRemovalEpoch,
    deleteGroupEncryptionData,
    isSelfAdd,
    isSelfRemoval,
    recordPendingGroupDeletion,
} from '../../lib/group-encryption-deletion.js';

/**
 * Delete this account's group encryption data when it leaves
 * or is removed, and fence the cleanup with a removal epoch
 * so a rapid re-add cannot lose the new membership's data.
 *
 * @param {object} payload - The group-participants.update payload.
 * @param {object} ctx - Handler context.
 * @param {object} ctx.suki - Baileys socket.
 * @param {import('../../store/index.js').StoreHandle} ctx.store - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function hapusDataEnkripsiGrup(payload, { suki, store, logger }) {
    const ownJids = [suki?.user?.id, suki?.user?.lid];
    if (isSelfAdd(payload, ownJids)) {
        bumpGroupRemovalEpoch(store, payload.id);
        return;
    }
    if (!isSelfRemoval(payload, ownJids)) {
        return;
    }
    const epoch = bumpGroupRemovalEpoch(store, payload.id);
    try {
        await deleteGroupEncryptionData({ suki, store, groupJid: payload.id, epoch, logger });
    } catch (error) {
        recordPendingGroupDeletion(store, payload.id, epoch);
        logger?.warn(
            { module: 'group-encryption-deletion', chat: payload.id, err: error },
            'group encryption data deletion deferred',
        );
    }
}
