/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { getAbProp } from '../../lib/abprops.js';
import {
    NEWSLETTER_MEDIA_AB_GATES,
    buildNewsletterUploadUrl,
    deriveMediaUploadTarget,
    newsletterMediaMappingTable,
} from '../../lib/newsletter-media-types.js';

export default {
    name: 'nlmedia',
    aliases: ['newslettermedia'],
    description: 'Probe mapping tipe media newsletter (document/sticker-pack/thumbnail-link/music-artwork, server_transcode, final_hash) dan gate AB-nya, tanpa upload (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const kind = (runtime?.args?.[0] ?? '').toLowerCase();
        const rows = newsletterMediaMappingTable()
            .filter((row) => !kind || row.kind === kind);
        if (!rows.length) {
            await m.reply(`Tipe tidak dikenal: ${kind}. Pilihan: ${newsletterMediaMappingTable().map((row) => row.kind).join(', ')}.`);
            return;
        }
        const lines = ['Mapping media newsletter (plaintext, tanpa mediaKey):'];
        for (const row of rows) {
            lines.push(`- ${row.kind}: ${row.newsletterPath} (serverType ${row.serverType ?? 'tidak ada di WAServerMediaType'}, chat: ${row.chatPath ?? 'tidak ada padanan'}, mime ${row.mimetype}${row.serverTranscode ? ', server_transcode bisa' : ''})`);
        }
        const probeHash = createHash('sha256').update('itsuki-nlmedia-probe').digest();
        const sampleKind = kind || 'music-artwork';
        const target = deriveMediaUploadTarget({ kind: sampleKind, isNewsletter: true });
        const sample = buildNewsletterUploadUrl({
            host: 'mmg.whatsapp.net',
            kind: sampleKind,
            fileSha256: probeHash,
            auth: 'AUTH',
            mediaId: '0',
            serverTranscode: target.kind === 'video' || target.kind === 'ptv' || target.kind === 'gif',
            finalHash: probeHash,
        });
        lines.push(`Contoh derivasi ${sampleKind} (mock, tidak di-upload): ${sample}`);
        lines.push('Gate AB terkait:');
        for (const gate of NEWSLETTER_MEDIA_AB_GATES) {
            const value = await getAbProp(runtime.suki, gate).catch(() => null);
            lines.push(`- ${gate}: ${value ?? 'tidak ada di respons'}`);
        }
        lines.push('Probe saja: tidak ada upload ke channel, auth contoh hanya placeholder.');
        await m.reply(lines.join('\n'));
    },
};
