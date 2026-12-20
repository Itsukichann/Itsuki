/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { validatePinAddon } from '../../lib/pin-addon-validate.js';

export default {
    name: 'pincheck',
    aliases: ['pinvalidate'],
    description: 'Validasi pin add-on masuk (mock lokal): .pincheck (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        const now = Date.now();
        const samples = [
            ['pin sah 7 hari', { message: { pinInChatMessage: { type: 1, key: { id: 'P1' }, senderTimestampMs: now, pinExpiryDuration: 604800 } } }],
            ['pin durasi liar', { message: { pinInChatMessage: { type: 1, key: { id: 'P2' }, senderTimestampMs: now, pinExpiryDuration: 3600 } } }],
            ['unpin membawa durasi', { message: { pinInChatMessage: { type: 2, key: { id: 'P3' }, senderTimestampMs: now, pinExpiryDuration: 86400 } } }],
            ['pin kedaluwarsa', { message: { pinInChatMessage: { type: 1, key: { id: 'P4' }, senderTimestampMs: now - 90000000, pinExpiryDuration: 86400 } } }],
        ];
        const lines = ['Validasi pin add-on (mock lokal, tidak ada pin diubah):'];
        for (const [label, message] of samples) {
            const verdict = validatePinAddon(message, { now });
            lines.push(`- ${label}: ${verdict.valid ? 'sah' : `tidak sah (${verdict.issues.join(', ')})`}`);
        }
        lines.push('Hook masuk: validatePinAddon di pin-observe sebelum observasi dicatat.');
        await m.reply(lines.join('\n'));
    },
};
