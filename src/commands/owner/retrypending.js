/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyRetryStanza } from '../../lib/retry-observe.js';
import { createRetryPendingHolder, retryPendingMock } from '../../lib/retry-pending-holder.js';

export default {
    name: 'retrypending',
    aliases: ['pendingretry'],
    description: 'Holder retry pending-prekey/identity: mock siklus park/release plus observasi stanza retry terakhir, tanpa mengirim apa pun (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const mock = retryPendingMock();
        const holder = createRetryPendingHolder();
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        let incoming = 0;
        let withoutKeys = 0;
        for (const row of stanzas) {
            const classified = classifyRetryStanza(row);
            if (!classified || classified.direction === 'out') {
                continue;
            }
            incoming += 1;
            if (!classified.hasKeys) {
                withoutKeys += 1;
                holder.park({
                    chat: classified.chat,
                    messageId: row.node?.attrs?.id ?? row.attrs?.id,
                    requester: classified.requester,
                    kind: 'pending-prekey',
                    count: classified.count,
                });
            }
        }
        await m.reply([
            'Holder retry pending (mock + observasi, tidak ada yang dikirim):',
            `- mock park/release: ${mock.ok ? 'ok' : 'GAGAL'} (release ${mock.released}, menunggu ${mock.waitedMs} ms)`,
            `- retry masuk di 500 stanza terakhir: ${incoming}, tanpa keys: ${withoutKeys}`,
            `- kandidat terparkir pending-prekey: ${holder.snapshot().length}`,
            'Holder live belum terpasang ke jalur receipt; ini observasi saja.',
        ].join('\n'));
    },
};
