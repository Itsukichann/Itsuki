/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listGossipObservations, scanTcTokenStanzas } from '../../lib/gossip-observe.js';

function formatTime(at) {
    return new Date(at).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

export default {
    name: 'gossip',
    aliases: ['botgossip', 'tctokenobs'],
    description: 'Observasi gossip bot-group Meta AI dan node tctoken di stanza pesan masuk (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const observations = listGossipObservations(runtime?.store, 10);
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const tc = scanTcTokenStanzas(stanzas);
        const lines = [
            `Observasi gossip bot-group (${observations.length} terakhir):`,
        ];
        if (observations.length === 0) {
            lines.push('Belum ada botGroupMetadata yang sampai ke companion. Pemicu: grup yang ada Meta AI-nya, member memanggil Meta AI, lalu jalankan .gossip lagi.');
        }
        for (const entry of observations) {
            lines.push(`- ${formatTime(entry.at)} WIB chat ${entry.chat} bot: ${entry.botFbids.join(', ') || '(legacy singular)'}`);
        }
        lines.push(
            '',
            `Node tctoken di stanza message: ${tc.sightings.length} dari ${tc.messages} stanza dipindai.`,
            'WA Web memanen TC token dari stanza pesan ke tabel orphan bila chat belum ada; Baileys hanya dari notifikasi privacy dan hasil issuance. Metadata saja, tidak ada byte token atau secret yang disimpan.',
        );
        await m.reply(lines.join('\n'));
    },
};
