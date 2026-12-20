/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { hkdfFallbackSelfTest } from '../../lib/media-hkdf-fallback.js';

export default {
    name: 'hkdffallback',
    aliases: ['mediahkdf'],
    description: 'Self-test fallback HKDF media: enkripsi di domain alternatif lalu pulihkan lewat verifikasi MAC penuh (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m) {
        try {
            const result = await hkdfFallbackSelfTest();
            await m.reply([
                'Fallback HKDF media (self-test):',
                `- hasil: ${result.ok ? 'ok' : 'GAGAL'}`,
                `- domain yang terverifikasi: ${result.infoUsed} (fallback: ${result.fallback ? 'ya' : 'tidak'}, kandidat dicoba: ${result.tried})`,
                'Kandidat hanya diterima bila MAC 10 byte cocok penuh dan SHA-256 plaintext cocok bila diberikan. Jalur download live belum memakai fallback ini.',
            ].join('\n'));
        } catch (error) {
            await m.reply(`Self-test fallback HKDF gagal: ${error?.message ?? error}`);
        }
    },
};
