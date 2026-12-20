/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    groupRootKeyIngestMockSelfTest,
    listGroupRootKeyIngest,
} from '../../lib/group-root-key-ingest.js';
import {
    ROOT_KEY_AB_PROPS,
    interpretRootKeyGating,
    listGroupRootKeyObservations,
    rootKeyMockSelfTest,
} from '../../lib/group-root-key-observe.js';

const KIND_LABELS = {
    share: 'share (44)',
    request: 'request (42)',
    fingerprint: 'fingerprint form (43)',
};

/**
 * @param {number} at - Epoch milliseconds.
 * @returns {string} WIB timestamp text.
 */
function formatTime(at) {
    return new Date(at).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
}

/**
 * @param {object} store - Bot store facade.
 * @param {string} chat - Chat JID.
 * @returns {string} Group subject when cached, else the JID.
 */
function chatLabel(store, chat) {
    const subject = store?.getStaleGroupMetadata?.(chat)?.subject;
    return subject ? `${subject}` : chat;
}

export default {
    name: 'rootkey',
    aliases: ['grouprootkey', 'grk'],
    description: 'Observasi + ingest metadata group root key (share/request/fingerprint) + AB gating; .rootkey ingest/mock untuk ledger metadata dan self-test lokal (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const abLines = ['AB gating group root key / membership form:'];
        const abValues = {};
        for (const name of ROOT_KEY_AB_PROPS) {
            const value = runtime?.suki
                ? await getAbProp(runtime.suki, name).catch(() => null)
                : null;
            abValues[name] = value;
            abLines.push(`- ${name} = ${value ?? '(tidak ada)'}`);
        }
        const gating = interpretRootKeyGating(abValues);
        abLines.push(
            `- efektif WA Web: throttle request ${gating.requestThrottleSeconds} detik, delay awal ${gating.requestInitialDelaySeconds} detik, retensi riwayat ${gating.keyHistoryRetentionSeconds === null ? 'null (0)' : `${gating.keyHistoryRetentionSeconds} detik`}`,
        );
        if (runtime?.args?.[0]?.toLowerCase() === 'mock') {
            const test = rootKeyMockSelfTest();
            await m.reply([
                ...abLines,
                '',
                'MOCK lokal saja (kunci acak sekali pakai, bukan root key grup mana pun):',
                `- HKDF-SHA256 info "${test.info}" -> seed X25519 -> kunci publik mock ${test.derivedBytes} byte`,
                `- kandidat share cocok: ${test.matchAccepted ? 'diterima' : 'DITOLAK'}`,
                `- kandidat share beda kunci: ${test.mismatchRejected ? 'ditolak' : 'LOLOS'}`,
                `- kandidat terpotong: ${test.truncatedRejected ? 'ditolak' : 'LOLOS'}`,
                `- info membership-form X25519 beda domain: ${test.domainSeparated ? 'ya, ditolak sebagai kunci publik grup' : 'TIDAK'} (ML-KEM tidak diturunkan)`,
                'Tidak ada root key asli dibaca/disimpan/dijawab dan tidak ada MEX dikirim.',
            ].join('\n'));
            return;
        }
        if (runtime?.args?.[0]?.toLowerCase() === 'ingest') {
            if (runtime.args[1]?.toLowerCase() === 'mock') {
                const test = groupRootKeyIngestMockSelfTest();
                await m.reply([
                    ...abLines,
                    '',
                    'MOCK ingest lokal (share sintetis, store in-memory, tidak ada yang dijawab/dikirim):',
                    ...Object.entries(test).map(
                        ([name, ok]) => `- ${name}: ${ok ? 'lolos' : 'GAGAL'}`,
                    ),
                ].join('\n'));
                return;
            }
            const groups = listGroupRootKeyIngest(
                runtime?.store,
                m.isGroup ? m.chat : undefined,
            );
            if (groups.length === 0) {
                await m.reply([
                    ...abLines,
                    '',
                    'Belum ada share group root key yang ter-ingest sebagai metadata. Share (44) yang payload-nya terbawa decode akan divalidasi (keyId numerik, kunci 32 byte, duplikat dibuang) lalu dicatat keyId + fingerprint pendek saja; byte kunci tidak disimpan dan request tidak dijawab. Mock lokal: .rootkey ingest mock.',
                ].join('\n'));
                return;
            }
            const lines = [...abLines, '', 'Ingest metadata group root key:'];
            for (const group of groups.slice(0, 10)) {
                lines.push(
                    `- ${chatLabel(runtime?.store, group.chat)}: ${group.keys.length} keyId dari ${group.shares} share, invalid ${group.invalidEntries}, duplikat ${group.duplicateEntries}, konflik fingerprint ${group.conflicts}`,
                );
                for (const key of group.keys.slice(0, 10)) {
                    lines.push(`  keyId ${key.keyId} fp ${key.fingerprint} terlihat ${key.seenCount}x terakhir ${formatTime(key.lastSeenAt)} WIB`);
                }
            }
            lines.push('', 'Hanya metadata; byte kunci tidak pernah disimpan. AB di atas hanya dilaporkan, ingest tidak bergantung padanya.');
            await m.reply(lines.join('\n'));
            return;
        }
        const observations = listGroupRootKeyObservations(runtime?.store, 20);
        if (observations.length === 0) {
            await m.reply([
                ...abLines,
                '',
                'Belum ada protocol message group root key yang teramati sejak observasi dipasang.',
                '',
                'Bot mencatat pasif share (44), request (42), dan fingerprint form (43) yang masuk; tidak ada yang dijawab atau disimpan kuncinya. Pemicu alaminya: grup baru dibuat, bot ditambah ke grup yang memakai membership form, atau member baru bergabung ke grup seperti itu. Self-test mock lokal: .rootkey mock.',
            ].join('\n'));
            return;
        }
        const lines = [...abLines, '', `Observasi group root key (${observations.length} terakhir):`];
        for (const entry of observations) {
            const parts = [
                `- ${formatTime(entry.at)} WIB ${KIND_LABELS[entry.kind] ?? entry.kind}`,
                `grup: ${chatLabel(runtime?.store, entry.chat)}`,
            ];
            if (entry.keyIds?.length) {
                parts.push(`keyId: ${entry.keyIds.join(', ')}`);
            }
            if (entry.kind === 'share') {
                parts.push(entry.payloadPresent
                    ? `entries: ${entry.entries} (valid ${entry.validEntries})`
                    : 'payload tidak terbawa decode Baileys');
                if (entry.legacyField) {
                    parts.push('field legacy');
                }
            } else if (!entry.payloadPresent) {
                parts.push('payload tidak terbawa decode Baileys');
            }
            if (entry.fromMe) {
                parts.push('dari akun sendiri');
            }
            lines.push(parts.join(' | '));
        }
        lines.push('', 'Hanya metadata yang dicatat; byte kunci tidak pernah disimpan. Self-test mock lokal: .rootkey mock.');
        await m.reply(lines.join('\n'));
    },
};
