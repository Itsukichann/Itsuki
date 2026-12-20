/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { SHADOW_COLLECTIONS, shadowObserveAppStateMac } from '../../lib/app-state-mac-shadow.js';

export default {
    name: 'appstatemac',
    aliases: ['syncdmac'],
    description: 'Shadow-observe MAC app-state satu collection: decode salinan snapshot dengan dan tanpa validasi MAC, tanpa menerapkan apa pun (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 15000,
    async run(m, runtime) {
        const collection = String(runtime?.args?.[0] ?? 'regular_low').toLowerCase();
        if (!SHADOW_COLLECTIONS.includes(collection)) {
            await m.reply(`Collection harus salah satu: ${SHADOW_COLLECTIONS.join(', ')}`);
            return;
        }
        try {
            const report = await shadowObserveAppStateMac(runtime.suki, collection);
            const lines = [`MAC app-state ${collection} (shadow, tidak diterapkan):`];
            if (report.absent || !report.hasSnapshot) {
                lines.push('- snapshot tidak ada di balasan server');
            } else {
                lines.push(`- snapshot versi ${report.snapshotVersion ?? '?'}, record ${report.shape.records} (bentuk MAC ok ${report.shape.wellFormed}, rusak ${report.shape.malformed}), patch ${report.patches}`);
                lines.push(`- snapshot MAC: ${report.snapshotMac}`);
                if (report.decodedWithMac !== undefined) {
                    lines.push(`- record ter-decode dengan validasi MAC: ${report.decodedWithMac}`);
                }
                if (report.decodedWithoutMac !== undefined) {
                    lines.push(`- tanpa validasi MAC: ${report.decodedWithoutMac}, ditolak MAC: ${report.macRejected}`);
                }
            }
            if (report.error) {
                lines.push(`- catatan: ${report.error}`);
            }
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Shadow MAC app-state gagal: ${error?.message ?? error}`);
        }
    },
};
