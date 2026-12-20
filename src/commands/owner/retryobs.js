/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { deviceListVerdict, scanRetryStanzas } from '../../lib/retry-observe.js';

export default {
    name: 'retryobs',
    aliases: ['retryobserve', 'unknowndevice'],
    description: 'Observasi retry receipt: reason code dan validasi device pengirim retry terhadap device-list (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const retries = scanRetryStanzas(stanzas);
        const incoming = retries.filter((entry) => entry.direction !== 'out');
        const outgoing = retries.filter((entry) => entry.direction === 'out');
        const lines = [
            'Observasi retry receipt (500 stanza terakhir):',
            `- masuk: ${incoming.length}, keluar: ${outgoing.length}`,
        ];
        const reasons = {};
        for (const entry of retries) {
            const label = entry.errorName ?? 'tanpa error';
            reasons[label] = (reasons[label] ?? 0) + 1;
        }
        lines.push(`- reason: ${Object.entries(reasons).map(([name, count]) => `${name} ${count}`).join(', ') || 'tidak ada'}`);
        const forceSecond = outgoing.filter((entry) => entry.error === 6 && entry.count === 1 && !entry.hasKeys);
        lines.push(`- kandidat force-second-retry (error 6, count 1, tanpa keys): ${forceSecond.length}`);
        const keys = runtime?.suki?.authState?.keys;
        let shown = 0;
        for (const entry of incoming.slice(0, 10)) {
            const alternate = entry.requester?.endsWith('@lid')
                ? runtime?.store?.getPNForLID?.(entry.requester)
                : runtime?.store?.getLIDForPN?.(entry.requester);
            const verdict = await deviceListVerdict(keys, entry.requester, alternate);
            lines.push(`- masuk dari ${entry.requester ?? '-'} device ${entry.device}: ${verdict}, count ${entry.count ?? '-'}, keys ${entry.hasKeys ? 'ada' : 'tidak'}`);
            shown += 1;
        }
        if (shown === 0) {
            lines.push('Belum ada retry masuk di jendela stanza ini.');
        }
        lines.push('WA Web membuang retry dari device yang tidak ada di device-list sebelum memproses key bundle; gate Baileys hanya level user. Ini observasi saja, tidak ada retry yang diblokir dan tidak ada sesi yang disentuh. unknown-device berarti record ada tapi device tidak terdaftar; no-record berarti daftar belum pernah diambil, jadi belum aman untuk enforcement.');
        await m.reply(lines.join('\n'));
    },
};
