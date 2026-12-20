/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { probeMediaConn } from '../../lib/media-probe.js';
import {
    observeSocketMediaConn,
    vcacheAuthSelfTest,
} from '../../lib/mms-vcache-auth-observe.js';

export default {
    name: 'vcacheobs',
    aliases: ['vcache'],
    description: 'Observasi media_conn: umur auth/ttl, auth_ttl, max_buckets vcache; nilai auth tidak pernah ditampilkan (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} runtime.args - Command arguments; "probe" reads auth_ttl/max_buckets via IQ.
     */
    async run(m, runtime) {
        try {
            const self = vcacheAuthSelfTest();
            const extra = {};
            if ((runtime.args ?? [])[0] === 'probe') {
                const probed = await probeMediaConn(runtime.suki);
                extra.authTtl = probed.authTtl;
                extra.maxBuckets = probed.maxBuckets;
            }
            const r = await observeSocketMediaConn(runtime.suki, extra);
            if (!r.available) {
                await m.reply('refreshMediaConn tidak tersedia di socket ini.');
                return;
            }
            await m.reply([
                'Observasi media_conn (read-only, tanpa force refresh):',
                `- host ${r.hostCount}: ${r.hostnames.join(', ') || '-'}`,
                `- auth ada: ${r.authPresent} (${r.authLength} char, nilai tidak ditampilkan)`,
                `- ttl ${r.ttl ?? '?'}s, auth_ttl ${r.authTtl ?? 'belum diprobe (pakai .vcacheobs probe)'}, max_buckets ${r.maxBuckets ?? '?'}`,
                `- umur cache ${r.ageSeconds ?? '?'}s, refresh jatuh tempo (ttl efektif): ${r.refreshDue}, Baileys ttl-saja akan refresh: ${r.baileysWouldRefresh}`,
                `- self-test mock: auth basi terdeteksi ${self.staleAuth.refreshDue}, nilai auth bocor: ${self.authValueLeaked}, bucket mock ${self.mockBucket}`,
            ].join('\n'));
        } catch (error) {
            await m.reply(`Observasi vcache/auth gagal: ${error?.message ?? error}`);
        }
    },
};
