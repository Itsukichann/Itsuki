/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { normalizeMessageContent } from '@whiskeysockets/baileys';
import {
    dashManifestVerdict,
    downloadBucket,
    fetchDashManifest,
    parseOeExpiry,
    probeMediaConn,
    urlShape,
} from '../../lib/media-probe.js';

const MEDIA_FIELDS = [
    'videoMessage',
    'imageMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'ptvMessage',
];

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
    name: 'mediaprobe',
    aliases: ['dashprobe', 'cdnprobe'],
    description: 'Probe DASH channel, expiry oe CDN, bucket routing, dan media-conn dari media yang dibalas (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        if (!m.quoted?.key?.id) {
            await m.reply('Reply media (paling bagus video channel yang diteruskan), lalu .mediaprobe.');
            return;
        }
        const stored = runtime?.store?.listMessages?.(m.chat, 200)
            ?.find((entry) => entry.key?.id === m.quoted.key.id);
        const raw = stored?.message
            ?? runtime?.store?.getMessage(m.quoted.key)
            ?? m.quoted.message;
        const content = normalizeMessageContent(raw) ?? raw;
        const field = MEDIA_FIELDS.find((name) => content?.[name]);
        if (!field) {
            await m.reply('Pesan yang dibalas tidak membawa media yang dikenal.');
            return;
        }
        const body = content[field];
        const chat = stored?.key?.remoteJid ?? m.quoted.key.remoteJid ?? m.chat;
        const isNewsletter = String(chat).endsWith('@newsletter')
            || !!body.contextInfo?.forwardedNewsletterMessageInfo;
        const lines = [`Probe media (${field}, channel: ${isNewsletter ? 'ya' : 'tidak'}):`];
        if (field === 'videoMessage' || field === 'ptvMessage') {
            const verdict = dashManifestVerdict(body.dashManifestUrl, isNewsletter);
            lines.push(`- dashManifestUrl: ${verdict}`);
            const metadata = urlShape(body.metadataUrl);
            lines.push(`- metadataUrl: ${metadata ? `${metadata.protocol}//${metadata.host}${metadata.path} query [${metadata.queryKeys.join(', ')}]` : 'tidak ada'}`);
            const processed = Array.isArray(body.processedVideos) ? body.processedVideos : [];
            lines.push(`- processedVideos: ${processed.length}`);
            for (const item of processed.slice(0, 6)) {
                lines.push(`  - quality ${item.quality ?? '-'} ${item.width ?? '-'}x${item.height ?? '-'} bitrate ${item.bitrate ?? '-'} fileLength ${item.fileLength ?? '-'}`);
            }
            if (body.videoSourceType !== undefined) {
                lines.push(`- videoSourceType: ${body.videoSourceType}`);
            }
            if (verdict === 'SERVER_MINTED') {
                try {
                    const manifest = await fetchDashManifest(body.dashManifestUrl);
                    lines.push(`- manifest: ${manifest.kind} (${manifest.bytes} byte)`);
                    for (const rep of manifest.representations.slice(0, 8)) {
                        lines.push(`  - rep ${rep.id ?? '-'} ${rep.width ?? '-'}x${rep.height ?? '-'} bandwidth ${rep.bandwidth ?? '-'} ${rep.mimeType ?? ''} ${rep.codecs ?? ''} host ${rep.baseUrlHost ?? '-'}`);
                    }
                } catch (error) {
                    lines.push(`- manifest gagal diambil: ${error?.message ?? error}`);
                }
            }
        }
        const oe = parseOeExpiry(body.url) ?? parseOeExpiry(body.directPath);
        lines.push(oe
            ? `- oe expiry: ${oe.invalid ? 'tidak valid' : `${formatTime(oe.expiresAt)} WIB (${oe.expired ? 'sudah lewat' : 'masih berlaku'})`}`
            : '- oe expiry: tidak ada di url/directPath');
        try {
            const conn = await probeMediaConn(runtime.suki);
            if (!conn.found) {
                lines.push('- media_conn: tidak ada di balasan server');
            } else {
                lines.push(`- media_conn: auth_ttl ${conn.authTtl ?? '-'}s, ttl ${conn.ttl ?? '-'}s, max_buckets ${conn.maxBuckets ?? '-'}`);
                for (const host of conn.hosts.slice(0, 8)) {
                    lines.push(`  - host ${host.hostname}${host.fallback ? ' (fallback)' : ''} buckets [${host.buckets.slice(0, 12).join(', ')}${host.buckets.length > 12 ? ', ...' : ''}]`);
                }
                const bucket = await downloadBucket(runtime.suki, body.fileEncSha256, conn.maxBuckets);
                lines.push(`- bucket download media ini: ${bucket ?? 'tidak ter-route (gate mati atau max_buckets absen)'}`);
            }
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            lines.push(`- media_conn gagal${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
        lines.push('Bentuk saja yang dilaporkan: tidak ada mediaKey, directPath, URL penuh, atau auth yang ditampilkan, dan tidak ada segmen media yang diunduh.');
        await m.reply(lines.join('\n'));
    },
};
