/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runAdd } from './add.js';
import { runAnnounce } from './announce.js';
import { runApproval } from './approval.js';
import { runApprove } from './approve.js';
import { runDemote } from './demote.js';
import { runDescription } from './description.js';
import { runEphemeral } from './ephemeral.js';
import { runInvite } from './invite.js';
import { runKick } from './kick.js';
import { runLock } from './lock.js';
import { runPromote } from './promote.js';
import { runReject } from './reject.js';
import { runRequests } from './requests.js';
import { runSubject } from './subject.js';

const SUBCOMMANDS = {
    add: runAdd,
    announce: runAnnounce,
    approval: runApproval,
    approve: runApprove,
    demote: runDemote,
    description: runDescription,
    ephemeral: runEphemeral,
    invite: runInvite,
    kick: runKick,
    lock: runLock,
    promote: runPromote,
    reject: runReject,
    requests: runRequests,
    subject: runSubject,
};

export default {
    name: 'group',
    aliases: ['grup'],
    description: 'Perintah admin grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,

    async run(m, { suki, prefix, args }) {
        const [subcommand, ...rest] = args;
        const handler = SUBCOMMANDS[subcommand?.toLowerCase()];
        if (handler === undefined) {
            await m.reply(`Cara pakai: ${prefix}group add/promote/demote/kick [@orang | nomor | reply pesan], subject <nama>, description <deskripsi>, lock on/off, announce on/off, invite, requests, approve/reject [@orang | nomor | reply pesan], approval on/off, ephemeral off/24h/7d/90d`);
            return;
        }
        await handler(m, { suki, prefix, args: rest });
    },
};
