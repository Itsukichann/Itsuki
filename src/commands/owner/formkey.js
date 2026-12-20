/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    MEMBERSHIP_FORM_AB_PROPS,
    fetchMembershipFormKeyMetadata,
} from '../../lib/membership-form-key-mex.js';

export default {
    name: 'formkey',
    aliases: ['membershipformkey'],
    description: 'Metadata kunci membership form via MEX (tanpa PQ, tanpa kunci mentah): .formkey [queryId] (owner saja).',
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
        const lines = ['AB gating membership form:'];
        for (const name of MEMBERSHIP_FORM_AB_PROPS) {
            const value = runtime?.suki
                ? await getAbProp(runtime.suki, name).catch(() => null)
                : null;
            lines.push(`- ${name} = ${value ?? '(tidak ada)'}`);
        }
        const queryId = runtime?.args?.[0];
        if (!queryId) {
            lines.push('', 'Query id MEX membership form belum terbukti, jadi tidak ditebak. Beri query id terbukti: .formkey <queryId>. Balasan hanya ditampilkan sebagai metadata (panjang + fingerprint), field PQ diabaikan.');
            await m.reply(lines.join('\n'));
            return;
        }
        const meta = await fetchMembershipFormKeyMetadata(runtime.suki, { queryId });
        lines.push('', `MEX query ${queryId}: ${meta.ok ? 'terbaca' : `gagal (${meta.reason})`}`);
        for (const entry of meta.keyEntries ?? []) {
            lines.push(`- ${entry.path}: ${entry.bytes ? `${entry.bytes} byte [${entry.fingerprint}]` : entry.value}`);
        }
        for (const entry of (meta.meta ?? []).slice(0, 10)) {
            lines.push(`- ${entry.path} = ${entry.value}`);
        }
        if (meta.pqFieldsIgnored) {
            lines.push(`Field PQ diabaikan: ${meta.pqFieldsIgnored} (tidak diparse/disimpan).`);
        }
        await m.reply(lines.join('\n'));
    },
};
