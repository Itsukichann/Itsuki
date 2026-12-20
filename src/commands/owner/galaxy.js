/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    analyzeVoipEncStanzas,
    countVoipEncNodes,
    galaxyFlowSelfTest,
    srtpMockSelfTest,
} from '../../lib/galaxy-flow-crypto.js';

export default {
    name: 'galaxy',
    aliases: ['galaxyflow', 'voipenc'],
    description: 'Self-test lokal Galaxy Flows + MOCK SRTP AES-CM/HMAC-SHA1, dan observasi VoIP enc/enc_rekey (arah, konteks, nama attr, distribusi panjang) dari raw stanza, pasif tanpa decrypt (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     */
    async run(m, runtime) {
        const test = galaxyFlowSelfTest();
        const srtp = srtpMockSelfTest();
        const stanzas = runtime?.store?.getRawStanzas
            ? runtime.store.getRawStanzas({ limit: 500 })
            : [];
        const counts = countVoipEncNodes(stanzas);
        const voip = analyzeVoipEncStanzas(stanzas);
        const fmtTime = (at) => new Date(at).toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        });
        const attrText = Object.entries(voip.attrNames)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, distinct]) => `${name} (${distinct} nilai beda)`)
            .join(', ') || '-';
        const lengthText = Object.entries(voip.ciphertextLengths)
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([length, count]) => `${length}B x${count}`)
            .join(', ') || '-';
        const contextText = Object.entries(voip.byContext)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([context, count]) => `${context} ${count}`)
            .join(', ') || '-';
        const tallyText = (tally) => Object.entries(tally)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, count]) => `${name} ${count}`)
            .join(', ') || '-';
        await m.reply([
            'Galaxy Flows crypto (self-test lokal, tidak ada flow dibuka):',
            `- RSA-OAEP SHA-256 wrap kunci AES-128: ${test.wrappedKeyBytes} byte`,
            `- AES-128-GCM iv ${test.ivBytes} byte, ciphertext ${test.ciphertextBytes} byte, tag ${test.tagBytes} byte`,
            `- roundtrip ${test.roundtripOk ? 'ok' : 'GAGAL'}, tamper ${test.tamperRejected ? 'ditolak' : 'LOLOS'}`,
            '',
            'MOCK SRTP lokal saja (paket sintetis sendiri, kunci sekali pakai, tanpa UDP/panggilan/ratchet):',
            `- header RTP ${srtp.headerBytes} byte, AES-CM ciphertext ${srtp.cipherBytes} byte, tag HMAC-SHA1 ${srtp.authTagBytes} byte, paket ${srtp.packetBytes} byte`,
            `- roundtrip ${srtp.roundtripOk ? 'ok' : 'GAGAL'}, rollover ROC ${srtp.rocRolloverOk ? 'ok' : 'GAGAL'}, auth ${srtp.authOk ? 'ok' : 'GAGAL'}, IV unik per paket ${srtp.ivUniquePerPacket ? 'ok' : 'GAGAL'}`,
            `- tamper payload ${srtp.tamperRejected ? 'ditolak' : 'LOLOS'}, tamper header ${srtp.headerTamperRejected ? 'ditolak' : 'LOLOS'}, terpotong ${srtp.truncatedRejected ? 'ditolak' : 'LOLOS'}, kunci salah ${srtp.wrongKeyRejected ? 'ditolak' : 'LOLOS'}, SSRC salah ${srtp.wrongSsrcRejected ? 'ditolak' : 'LOLOS'}`,
            `- replay ${srtp.replayRejected ? 'ditolak' : 'LOLOS'}, tamper tidak meracuni replay window ${srtp.tamperDoesNotPoisonReplay ? 'ok' : 'GAGAL'}, out-of-order ${srtp.outOfOrderOk ? 'ok' : 'GAGAL'}, paket terlalu lama ${srtp.tooOldRejected ? 'ditolak' : 'LOLOS'}`,
            '',
            `Observasi VoIP enc pasif (${stanzas.length} raw stanza terakhir, metadata saja):`,
            `- call ${counts.call}, offer ${counts.offer}, accept ${counts.accept}, reject ${counts.reject}, terminate ${counts.terminate}`,
            `- enc ${counts.enc}, enc_rekey ${counts.encRekey}; arah masuk ${voip.byDirection.in}, keluar ${voip.byDirection.out}`,
            `- konteks induk: ${contextText}`,
            `- nama attr enc/enc_rekey: ${attrText}`,
            `- tipe enc: ${tallyText(voip.encTypes)}; session_type: ${tallyText(voip.sessionTypes)}`,
            `- device-identity sibling: ${voip.deviceIdentityPresent}, count retry maks: ${voip.retryCountMax}`,
            `- panjang ciphertext: ${lengthText}`,
            `- call-id beda: ${voip.distinctCallIds} (nilai tidak ditampilkan)`,
            voip.windowStart
                ? `- jendela waktu stanza: ${fmtTime(voip.windowStart)} - ${fmtTime(voip.windowEnd)} WIB`
                : '- jendela waktu stanza: -',
            'WARP: tidak ada bentuknya di wa-diff lokal, jadi statusnya tidak diketahui dan hanya pasif; protokolnya tidak dikarang.',
            'Tidak ada decrypt dan ratchet panggilan tidak disentuh; enc_rekey hanya dihitung bila pernah lewat.',
        ].join('\n'));
    },
};
