/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import { reportingValidateMockSelfTest } from '../../lib/reporting-validate.js';

export default {
    name: 'reporting',
    aliases: ['rtoken'],
    description: 'Lihat versi reporting token akun ini dari AB props (v2/v3 hybrid) (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        if ((runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const test = reportingValidateMockSelfTest();
            await m.reply([
                'Mock validasi reporting token sisi terima:',
                `- token valid dipertahankan: ${test.validKept ? 'ya' : 'GAGAL'}`,
                `- mismatch policy off hanya observasi: ${test.mismatchPolicyOffObserved ? 'ya' : 'GAGAL'}`,
                `- mismatch policy on di-drop: ${test.mismatchPolicyOnDropped ? 'ya' : 'GAGAL'}`,
                `- ketidakpastian tidak pernah di-drop: ${test.uncertaintyNeverDropped ? 'ya' : 'GAGAL'}`,
                'Group-history validator observe-only; status drop hanya mismatch terbukti di bawah reject policy + AB drop.',
            ].join('\n'));
            return;
        }
        const [version, hybrid] = await Promise.all([
            getAbProp(runtime.suki, 'rt_sender_reporting_token_version').catch(() => undefined),
            getAbProp(runtime.suki, 'rt_sender_v3_hybrid_mode').catch(() => undefined),
        ]);
        const current = globalThis.__itsukiReportingToken ?? {};
        await m.reply([
            'Reporting token akun ini:',
            `- rt_sender_reporting_token_version: ${version ?? 'tidak ada (default 2)'}`,
            `- rt_sender_v3_hybrid_mode: ${hybrid ?? 'tidak ada (default false)'}`,
            `- yang dipakai bot sekarang: versi ${current.version ?? 2}, hybrid ${current.hybrid ? 'on' : 'off'}`,
            '',
            'Token mengikuti AB seperti WA Web: v3 penuh hanya bila versi AB 3; hybrid mempromosikan pesan yang konten v2-nya kosong ke token v3. Sender JID di HKDF sudah diperbaiki ke LID bot.',
        ].join('\n'));
    },
};
