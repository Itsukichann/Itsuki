/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { applyDecryptFailHidePatchFile } from './patch-fragments/decrypt-fail-hide.js';
import { applyDeviceCacheDomainPatchFile } from './patch-fragments/device-cache-domain.js';
import { applyPrekey406EvictPatchFile } from './patch-fragments/prekey-406-evict.js';
import { applyRetryPrekeyMarkingPatchFile } from './patch-fragments/retry-prekey-marking.js';

const baileys = join(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib');

const failures = [];

function patch(path, replacements, skipIf) {
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        failures.push(`${path}: cannot read (${error.code ?? error.message})`);
        return;
    }
    if (skipIf && skipIf(source)) {
        return;
    }
    let patched = source;
    replacements.forEach(([from, to, optional], index) => {
        if (to === '') {
            if (!patched.includes('payload.webInfo')) {
                return;
            }
            if (!patched.includes(from)) {
                failures.push(`${path} replacement ${index + 1}: anchor not found`);
                return;
            }
            patched = patched.replace(from, to);
            return;
        }
        if (patched.includes(to)) {
            return;
        }
        if (to.includes('alternateRetryJid') && patched.includes('alternateRetryJid')) {
            return;
        }
        if (!patched.includes(from)) {
            if (!optional) {
                failures.push(`${path} replacement ${index + 1}: anchor not found`);
            }
            return;
        }
        patched = patched.replace(from, to);
    });
    if (patched !== source) {
        writeFileSync(path, patched);
    }
}

patch(join(baileys, 'Utils', 'validate-connection.js'), [
    [
        "platform: config.browser[1].toLocaleLowerCase().includes('android')\n            ? proto.ClientPayload.UserAgent.Platform.ANDROID\n            : proto.ClientPayload.UserAgent.Platform.WEB,",
        'platform: proto.ClientPayload.UserAgent.Platform.ANDROID,',
    ],
    ["osVersion: '0.1'", "osVersion: '13'"],
    ["device: 'Desktop'", "device: 'Android'"],
    ["osBuildNumber: '0.1'", "osBuildNumber: '13'"],
    [
        "    if (!config.browser[1].toLocaleLowerCase().includes('android')) {\n        payload.webInfo = getWebInfo(config);\n    }\n",
        '',
    ],
]);

patch(join(baileys, 'Socket', 'messages-recv.js'), [
    [
        "        'hosted_unavailable_fanout',\n        'view_once_unavailable_fanout',\n        'view_once'\n    ]);",
        "        'hosted_unavailable_fanout'\n    ]);",
    ],
    [
        '    const sendMessagesAgain = async (key, ids, retryNode, receiptNode) => {',
        "    const alternateRetryJid = async (requester) => {\n        try {\n            const user = jidNormalizedUser(requester);\n            return isLidUser(user)\n                ? await signalRepository.lidMapping.getPNForLID(user)\n                : await signalRepository.lidMapping.getLIDForPN(user);\n        }\n        catch {\n            return undefined;\n        }\n    };\n    // Retry gate: only the chat peer, a current group participant,\n    // a status audience device (one already keyed for status), or\n    // my own devices may ask for a resend. WA Web checks the status\n    // audience in WAWebResendStatusMsg and never resends group or DM\n    // messages to outsiders; without this, anyone who learns a\n    // message id could pull a fresh copy encrypted to themselves.\n    const isAllowedRetryRequester = async (key, requester) => {\n        const { id: meId, lid: meLid } = authState.creds.me;\n        if (areJidsSameUser(requester, meId) || (meLid && areJidsSameUser(requester, meLid))) {\n            return true;\n        }\n        const remoteJid = key.remoteJid;\n        const alternate = await alternateRetryJid(requester);\n        const matches = (jid) => !!jid && (areJidsSameUser(jid, requester) || (!!alternate && areJidsSameUser(jid, alternate)));\n        if (remoteJid?.endsWith('@broadcast')) {\n            try {\n                const current = await authState.keys.get('sender-key-memory', [remoteJid]);\n                const memory = current?.[remoteJid];\n                return !!memory && Object.keys(memory).some(matches);\n            }\n            catch {\n                return false;\n            }\n        }\n        if (isJidGroup(remoteJid)) {\n            try {\n                const cached = await config.cachedGroupMetadata?.(remoteJid).catch(() => undefined);\n                const metadata = cached?.participants ? cached : await sock.groupMetadata(remoteJid);\n                return (metadata?.participants ?? []).some((participant) => [participant.id, participant.lid, participant.phoneNumber].some(matches));\n            }\n            catch (err) {\n                logger.warn({ err, remoteJid, requester }, 'retry gate could not read group participants; denying resend');\n                return false;\n            }\n        }\n        return matches(remoteJid);\n    };\n    const sendMessagesAgain = async (key, ids, retryNode, receiptNode) => {", true,
    ],
    [
        "        if (isJidStatusBroadcast(remoteJid)) {",
        "        if (remoteJid?.endsWith('@broadcast')) {",
        true,
    ],
    [
        "                        else if (key.participant) {\n                            try {\n                                const acceptedIds = await acceptRetryIds(ids, key.participant);",
        "                        else if (key.participant && !(await isAllowedRetryRequester(key, key.participant))) {\n                            logger.warn({ key, participant: key.participant }, 'ignoring retry request from outside the chat or audience');\n                        }\n                        else if (key.participant) {\n                            try {\n                                const acceptedIds = await acceptRetryIds(ids, key.participant);",
    ],
]);


patch(join(baileys, 'Socket', 'socket.js'), [
    [
        "        const buff = encodeBinaryNode(frame);\n        return sendRawMessage(buff);",
        "        const buff = encodeBinaryNode(frame);\n        ws.emit('frame-out', frame);\n        return sendRawMessage(buff);",
    ],
]);

patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "                        if (!participant && !isStatus) {\n                            // what if sender memory is less accurate than the cached metadata",
        "                        if (!participant) {\n                            // Status uses the same sender-key delivery memory as groups\n                            // (WAWebUserPrefsStatus senderKey set), so repeat posts to\n                            // the same audience skip the SKDM fanout.\n                            // what if sender memory is less accurate than the cached metadata",
    ],
    [
        "        else if (message.stickerMessage) {\n            return 'sticker';\n        }",
        "        else if (message.audioStickerPackMessage) {\n            return 'sticker_pack';\n        }\n        else if (message.stickerMessage) {\n            return 'sticker';\n        }",
    ],
    [
        "            if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD) {\n                binaryNodeContent.push({ tag: 'meta', attrs: { message_association_type: 'hd_image_dual_upload' } });\n            }",
        "            if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD) {\n                binaryNodeContent.push({ tag: 'meta', attrs: { message_association_type: 'hd_image_dual_upload' } });\n            }\n            if (associationType === AssociationType.MOTION_PHOTO) {\n                binaryNodeContent.push({ tag: 'meta', attrs: { message_association_type: 'motion_photo' } });\n            }",
    ],
    [
        "            if (mediaType) {\n                extraAttrs['mediatype'] = mediaType;\n            }",
        "            if (mediaType) {\n                extraAttrs['mediatype'] = associationType === AssociationType.MOTION_PHOTO ? 'motion_video' : mediaType;\n            }",
    ],
    [
        "    else if (associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD && !isJidNewsletter(jid)) {",
        "    else if ((associationType === AssociationType.HD_IMAGE_DUAL_UPLOAD || associationType === AssociationType.MOTION_PHOTO) && !isJidNewsletter(jid)) {",
    ],
    [
        "                else if (!newsletterMutation && isPollResult) {\n                    meta.polltype = 'result_snapshot';\n                }",
        "                else if (!newsletterMutation && isPollResult) {\n                    meta.polltype = 'result_snapshot';\n                }\n                if (!newsletterMutation && normalizedMessage.questionResponseMessage) {\n                    meta.questiontype = 'response';\n                }",
    ],
]);

patch(join(baileys, 'Utils', 'reporting-utils.js'), [
    [
        "export const shouldIncludeReportingToken = (message) => !message.reactionMessage &&\n    !message.encReactionMessage &&\n    !message.encEventResponseMessage &&\n    !message.pollUpdateMessage;",
        "// Encrypted addons carry a token computed from the inner\n// plaintext (WAWebAddonEncryption), never from the envelope.\nexport const shouldIncludeReportingToken = (message) => !message.reactionMessage &&\n    !message.encReactionMessage &&\n    !message.encEventResponseMessage &&\n    !message.pollUpdateMessage &&\n    !message.encCommentMessage &&\n    !message.secretEncryptedMessage;",
    ],
], (source) => source.includes('encCommentMessage'));

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "    const streamingSidecarChunks = [];\n    let streamingSidecarPending = Buffer.alloc(0);\n    const feedStreamingSidecar = (buff) => {\n        if (mediaType !== 'video' && mediaType !== 'audio') {\n            return;\n        }\n        streamingSidecarPending = Buffer.concat([streamingSidecarPending, buff]);\n        while (streamingSidecarPending.length >= 65552) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending.subarray(0, 65552)).digest().subarray(0, 10));\n            streamingSidecarPending = streamingSidecarPending.subarray(65536);\n        }\n    };",
        "    const streamingSidecarChunks = [];\n    let streamingSidecarPending = Buffer.alloc(0);\n    let streamingSidecarOffset = 0;\n    const feedStreamingSidecar = (buff) => {\n        if (mediaType !== 'video' && mediaType !== 'audio') {\n            return;\n        }\n        const remainder = streamingSidecarPending.subarray(streamingSidecarOffset);\n        streamingSidecarPending = remainder.length ? Buffer.concat([remainder, buff]) : buff;\n        streamingSidecarOffset = 0;\n        while (streamingSidecarPending.length - streamingSidecarOffset >= 65552) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending.subarray(streamingSidecarOffset, streamingSidecarOffset + 65552)).digest().subarray(0, 10));\n            streamingSidecarOffset += 65536;\n        }\n    };",
        true,
    ],
    [
        "        if (streamingSidecarPending.length > 16) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending).digest().subarray(0, 10));\n            streamingSidecarPending = Buffer.alloc(0);\n        }",
        "        if (streamingSidecarPending.length - streamingSidecarOffset > 16) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending.subarray(streamingSidecarOffset)).digest().subarray(0, 10));\n            streamingSidecarPending = Buffer.alloc(0);\n            streamingSidecarOffset = 0;\n        }",
        true,
    ],
    [
        "    const sha256Plain = Crypto.createHash('sha256');\n    const sha256Enc = Crypto.createHash('sha256');",
        "    const sha256Plain = Crypto.createHash('sha256');\n    const sha256Enc = Crypto.createHash('sha256');\n    const streamingSidecarChunks = [];\n    let streamingSidecarPending = Buffer.alloc(0);\n    let streamingSidecarOffset = 0;\n    const feedStreamingSidecar = (buff) => {\n        if (mediaType !== 'video' && mediaType !== 'audio') {\n            return;\n        }\n        const remainder = streamingSidecarPending.subarray(streamingSidecarOffset);\n        streamingSidecarPending = remainder.length ? Buffer.concat([remainder, buff]) : buff;\n        streamingSidecarOffset = 0;\n        while (streamingSidecarPending.length - streamingSidecarOffset >= 65552) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending.subarray(streamingSidecarOffset, streamingSidecarOffset + 65552)).digest().subarray(0, 10));\n            streamingSidecarOffset += 65536;\n        }\n    };\n    feedStreamingSidecar(iv);",
    ],
    [
        "        sha256Enc.update(buff);\n        hmac.update(buff);",
        "        sha256Enc.update(buff);\n        hmac.update(buff);\n        feedStreamingSidecar(buff);",
    ],
    [
        "        const mac = hmac.digest().slice(0, 10);",
        "        const mac = hmac.digest().slice(0, 10);\n        feedStreamingSidecar(mac);\n        if (streamingSidecarPending.length - streamingSidecarOffset > 16) {\n            streamingSidecarChunks.push(Crypto.createHmac('sha256', macKey).update(streamingSidecarPending.subarray(streamingSidecarOffset)).digest().subarray(0, 10));\n            streamingSidecarPending = Buffer.alloc(0);\n            streamingSidecarOffset = 0;\n        }\n        const streamingSidecar = streamingSidecarChunks.length > 0 ? Buffer.concat(streamingSidecarChunks) : undefined;",
    ],
    [
        "            fileEncSha256,\n            fileSha256,\n            fileLength\n        };",
        "            fileEncSha256,\n            fileSha256,\n            fileLength,\n            streamingSidecar\n        };",
    ],
], (source) => (/const streamingSidecar\b/.test(source) && !source.includes('feedStreamingSidecar')) || source.includes('feedFirstFrameCipher'));

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
    ],
    [
        "            fileSha256,\n            fileLength,\n            mediaKeyTimestamp: unixTimestampSeconds(),",
        "            fileSha256,\n            fileLength,\n            ...(streamingSidecar ? { streamingSidecar } : {}),\n            mediaKeyTimestamp: unixTimestampSeconds(),",
    ],
], (source) => source.includes('streamingSidecar'));

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "    const onChunk = async (buff) => {",
        "    let firstFrameLength;\n    let firstFrameTarget = 0;\n    let firstFrameCaptured = 0;\n    const firstFrameChunks = [];\n    let firstFrameHeader = Buffer.alloc(0);\n    const feedFirstFramePlaintext = (buff) => {\n        if (mediaType !== 'sticker' || firstFrameHeader === null) {\n            return;\n        }\n        firstFrameHeader = Buffer.concat([firstFrameHeader, buff.subarray(0, 52 - firstFrameHeader.length)]);\n        if (firstFrameHeader.length < 52) {\n            return;\n        }\n        if (isAnimatedWebp(firstFrameHeader) && firstFrameHeader.toString('latin1', 44, 48) === 'ANMF') {\n            const frameSize = firstFrameHeader.readUInt32LE(48);\n            firstFrameLength = 52 + frameSize + (frameSize % 2);\n            firstFrameTarget = 16 + Math.ceil(firstFrameLength / 16) * 16;\n        }\n        firstFrameHeader = null;\n    };\n    const feedFirstFrameCipher = (buff) => {\n        if (mediaType !== 'sticker' || (firstFrameHeader === null && !firstFrameLength)) {\n            return;\n        }\n        const limit = firstFrameLength ? firstFrameTarget : Infinity;\n        if (firstFrameCaptured >= limit) {\n            return;\n        }\n        const taken = buff.subarray(0, limit - firstFrameCaptured);\n        firstFrameChunks.push(taken);\n        firstFrameCaptured += taken.length;\n    };\n    feedFirstFrameCipher(iv);\n    const onChunk = async (buff) => {",
    ],
    [
        "        sha256Enc.update(buff);\n        hmac.update(buff);",
        "        sha256Enc.update(buff);\n        hmac.update(buff);\n        feedFirstFrameCipher(buff);",
    ],
    [
        "            sha256Plain.update(data);",
        "            sha256Plain.update(data);\n            feedFirstFramePlaintext(data);",
    ],
    [
        "        sha256Enc.update(mac);",
        "        feedFirstFrameCipher(mac);\n        const firstFrameSidecar = firstFrameLength && fileLength >= Math.max(firstFrameLength, 67) && firstFrameCaptured >= firstFrameTarget\n            ? Crypto.createHmac('sha256', macKey).update(Buffer.concat(firstFrameChunks).subarray(0, firstFrameTarget)).digest().subarray(0, 10)\n            : undefined;\n        sha256Enc.update(mac);",
    ],
    [
        "            fileLength,\n            streamingSidecar\n        };",
        "            fileLength,\n            streamingSidecar,\n            firstFrameSidecar,\n            firstFrameLength: firstFrameSidecar ? firstFrameLength : undefined\n        };",
    ],
], (source) => source.includes('firstFrameSidecar'));

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar, firstFrameSidecar, firstFrameLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
    ],
    [
        "            ...(streamingSidecar ? { streamingSidecar } : {}),",
        "            ...(streamingSidecar ? { streamingSidecar } : {}),\n            ...(firstFrameSidecar ? { firstFrameSidecar, firstFrameLength } : {}),",
    ],
], (source) => source.includes('firstFrameSidecar'));


patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "    const onChunk = async (buff) => {",
        "    let scansValid = mediaType === 'image';\n    let scansState = 'start';\n    let scansPos = 0;\n    let scansSkip = 0;\n    let scansSizeHi = 0;\n    let scansProgressive = false;\n    let scansInScan = false;\n    let scansEnded = false;\n    const scanLengths = [];\n    let scansPrevOffset = 0;\n    let scansAlignedEnd = 0;\n    const scansBoundaries = [];\n    const scansChunks = [];\n    let scansHmac = null;\n    let scansPrevBlock = iv;\n    let scansLastBlock = Buffer.alloc(0);\n    let scansCipherPos = 0;\n    const scansFail = () => {\n        scansValid = false;\n        scansHmac = null;\n    };\n    const scansBoundary = (offset, isLast) => {\n        scanLengths.push(offset - scansPrevOffset);\n        scansPrevOffset = offset;\n        if (isLast) {\n            return;\n        }\n        if (offset <= scansAlignedEnd) {\n            scansFail();\n            return;\n        }\n        scansAlignedEnd += Math.ceil((offset - scansAlignedEnd) / 16) * 16;\n        scansBoundaries.push(scansAlignedEnd);\n    };\n    const feedScansPlaintext = (buff) => {\n        if (!scansValid) {\n            return;\n        }\n        let index = 0;\n        while (index < buff.length) {\n            if (scansEnded) {\n                scansFail();\n                return;\n            }\n            if (scansState === 'skip') {\n                const taken = Math.min(scansSkip, buff.length - index);\n                scansSkip -= taken;\n                index += taken;\n                scansPos += taken;\n                if (scansSkip === 0) {\n                    scansState = 'entropy';\n                }\n                continue;\n            }\n            if (scansState === 'entropy') {\n                const found = buff.indexOf(0xff, index);\n                if (found === -1) {\n                    scansPos += buff.length - index;\n                    return;\n                }\n                scansPos += found - index + 1;\n                index = found + 1;\n                scansState = 'marker';\n                continue;\n            }\n            const byte = buff[index];\n            index += 1;\n            scansPos += 1;\n            if (scansState === 'start') {\n                if (scansPos === 1 && byte !== 0xff) {\n                    scansFail();\n                    return;\n                }\n                if (scansPos === 2) {\n                    if (byte !== 0xd8 && byte !== 0xc2) {\n                        scansFail();\n                        return;\n                    }\n                    scansProgressive = byte === 0xc2;\n                    scansState = byte === 0xc2 ? 'sizeHi' : 'entropy';\n                }\n                continue;\n            }\n            if (scansState === 'marker') {\n                if (byte === 0xff) {\n                    continue;\n                }\n                if (byte === 0x00 || byte === 0x01 || (byte >= 0xd0 && byte <= 0xd7)) {\n                    scansState = 'entropy';\n                    continue;\n                }\n                if (byte === 0xd9) {\n                    if (scansInScan) {\n                        scansInScan = false;\n                        scansBoundary(scansPos - 2, true);\n                    }\n                    scansEnded = true;\n                    scansState = 'entropy';\n                    continue;\n                }\n                if (byte === 0xd8) {\n                    scansFail();\n                    return;\n                }\n                const progressiveMarker = byte === 0xc2 || byte === 0xc6 || byte === 0xca || byte === 0xce;\n                const nonProgressiveMarker = byte === 0xc0 || byte === 0xc1 || byte === 0xc3\n                    || byte === 0xc5 || byte === 0xc7 || byte === 0xc8 || byte === 0xc9\n                    || byte === 0xcb || byte === 0xcd || byte === 0xcf;\n                if (!scansProgressive && nonProgressiveMarker) {\n                    scansFail();\n                    return;\n                }\n                if (progressiveMarker) {\n                    scansProgressive = true;\n                }\n                if (scansInScan) {\n                    scansInScan = false;\n                    scansBoundary(scansPos - 2, false);\n                    if (!scansValid) {\n                        return;\n                    }\n                }\n                if (byte === 0xda) {\n                    scansInScan = true;\n                }\n                scansState = 'sizeHi';\n                continue;\n            }\n            if (scansState === 'sizeHi') {\n                scansSizeHi = byte;\n                scansState = 'sizeLo';\n                continue;\n            }\n            const segmentLength = scansSizeHi * 256 + byte;\n            if (segmentLength < 2) {\n                scansFail();\n                return;\n            }\n            scansSkip = segmentLength - 2;\n            scansState = scansSkip > 0 ? 'skip' : 'entropy';\n        }\n    };\n    const feedScansCipher = (buff) => {\n        if (!scansValid || buff.length === 0) {\n            return;\n        }\n        let index = 0;\n        while (index < buff.length) {\n            scansHmac ??= Crypto.createHmac('sha256', macKey).update(scansPrevBlock);\n            const boundary = scansBoundaries[0];\n            const limit = boundary === undefined\n                ? buff.length\n                : Math.min(buff.length, index + boundary - scansCipherPos);\n            if (limit <= index) {\n                scansChunks.push(scansHmac.digest().subarray(0, 10));\n                scansPrevBlock = scansLastBlock;\n                scansHmac = null;\n                scansBoundaries.shift();\n                continue;\n            }\n            const taken = buff.subarray(index, limit);\n            scansHmac.update(taken);\n            scansLastBlock = taken.length >= 16\n                ? Buffer.from(taken.subarray(taken.length - 16))\n                : Buffer.concat([scansLastBlock, taken]).subarray(-16);\n            scansCipherPos += taken.length;\n            index = limit;\n            if (boundary !== undefined && scansCipherPos === boundary) {\n                scansChunks.push(scansHmac.digest().subarray(0, 10));\n                scansPrevBlock = scansLastBlock;\n                scansHmac = null;\n                scansBoundaries.shift();\n            }\n        }\n    };\n    const finishScansSidecar = () => {\n        if (!scansValid || !scansProgressive || !scansEnded || scanLengths.length < 3) {\n            return undefined;\n        }\n        const totalEncrypted = fileLength + (16 - (fileLength % 16)) + 10;\n        if (scansPos !== fileLength || scansCipherPos !== totalEncrypted\n            || scansBoundaries.length > 0 || scansPrevOffset <= scansAlignedEnd\n            || !scansHmac || scanLengths.some((length) => length <= 0)) {\n            return undefined;\n        }\n        scansChunks.push(scansHmac.digest().subarray(0, 10));\n        scansHmac = null;\n        if (scansChunks.length !== scanLengths.length) {\n            return undefined;\n        }\n        return { scansSidecar: Buffer.concat(scansChunks), scanLengths };\n    };\n    const onChunk = async (buff) => {",
    ],
    [
        "            sha256Plain.update(data);\n            feedFirstFramePlaintext(data);",
        "            sha256Plain.update(data);\n            feedFirstFramePlaintext(data);\n            feedScansPlaintext(data);",
    ],
    [
        "        feedFirstFrameCipher(buff);",
        "        feedFirstFrameCipher(buff);\n        feedScansCipher(buff);",
    ],
    [
        "        sha256Enc.update(mac);",
        "        feedScansCipher(mac);\n        const scansDetails = finishScansSidecar();\n        sha256Enc.update(mac);",
    ],
    [
        "            firstFrameSidecar,\n            firstFrameLength: firstFrameSidecar ? firstFrameLength : undefined\n        };",
        "            firstFrameSidecar,\n            firstFrameLength: firstFrameSidecar ? firstFrameLength : undefined,\n            scansSidecar: scansDetails?.scansSidecar,\n            scanLengths: scansDetails?.scanLengths\n        };",
    ],
], (source) => source.includes('scansSidecar'));

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar, firstFrameSidecar, firstFrameLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar, firstFrameSidecar, firstFrameLength, scansSidecar, scanLengths } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
    ],
    [
        "            ...(firstFrameSidecar ? { firstFrameSidecar, firstFrameLength } : {}),",
        "            ...(firstFrameSidecar ? { firstFrameSidecar, firstFrameLength } : {}),\n            ...(scansSidecar ? { scansSidecar, scanLengths } : {}),",
    ],
], (source) => source.includes('scansSidecar'));

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        'export const prepareWAMessageMedia = async (message, options) => {',
        "const DEDUP_UPLOAD_TTL_MS = 7 * 24 * 60 * 60 * 1000;\nconst DEDUP_UPLOAD_MAX_ENTRIES = 256;\nconst dedupUploadCache = new Map();\nconst dedupCacheGet = async (options, key) => {\n    if (options.mediaCache) {\n        return options.mediaCache.get(key);\n    }\n    const entry = dedupUploadCache.get(key);\n    if (!entry) {\n        return undefined;\n    }\n    if (Date.now() - entry.timestamp > DEDUP_UPLOAD_TTL_MS) {\n        dedupUploadCache.delete(key);\n        return undefined;\n    }\n    dedupUploadCache.delete(key);\n    dedupUploadCache.set(key, entry);\n    return entry.buff;\n};\nconst dedupCacheSet = async (options, key, buff) => {\n    if (options.mediaCache) {\n        return options.mediaCache.set(key, buff);\n    }\n    dedupUploadCache.delete(key);\n    dedupUploadCache.set(key, { buff, timestamp: Date.now() });\n    while (dedupUploadCache.size > DEDUP_UPLOAD_MAX_ENTRIES) {\n        dedupUploadCache.delete(dedupUploadCache.keys().next().value);\n    }\n};\nexport const prepareWAMessageMedia = async (message, options) => {",
    ],
    [
        "    const cacheableKey = !isNewsletter &&\n        typeof uploadData.media === 'object' &&\n        'url' in uploadData.media &&\n        !!uploadData.media.url &&\n        !!options.mediaCache &&\n        mediaType + ':' + uploadData.media.url.toString();",
        "    const cacheableKey = !isNewsletter && (Buffer.isBuffer(uploadData.media)\n        ? mediaType + ':' + (options.mediaTypeOverride || '') + ':' + (uploadData.ptv ? 'ptv' : uploadData.gifPlayback ? 'gif' : '') + ':' + sha256(uploadData.media).toString('hex')\n        : typeof uploadData.media === 'object' && 'url' in uploadData.media && !!uploadData.media.url\n            ? mediaType + ':' + uploadData.media.url.toString()\n            : undefined);",
    ],
    [
        '        const mediaBuff = await options.mediaCache.get(cacheableKey);',
        '        const mediaBuff = await dedupCacheGet(options, cacheableKey);',
    ],
    [
        "            const key = `${mediaType}Message`;",
        "            const key = obj.ptvMessage ? 'ptvMessage' : `${mediaType}Message`;",
    ],
    [
        "            Object.assign(obj[key], { ...uploadData, media: undefined });",
        "            Object.assign(obj[key], Object.fromEntries(Object.entries(uploadData).filter(([, value]) => value !== undefined)), { media: undefined });\n            if (obj.stickerMessage) {\n                obj.stickerMessage.stickerSentTs = Date.now();\n            }",
    ],
    [
        '        await options.mediaCache.set(cacheableKey, WAProto.Message.encode(obj).finish());',
        '        await dedupCacheSet(options, cacheableKey, WAProto.Message.encode(obj).finish());',
    ],
], (source) => source.includes('dedupUploadCache'));

{
    const messagesPath = join(baileys, 'Utils', 'messages.js');
    try {
        const source = readFileSync(messagesPath, 'utf8');
        const stripped = source
            .replace(/const attachMediaDomainInfo = \(node, seen = new Set\(\)\) => \{[\s\S]*?\n\};\n/, '')
            .replaceAll('attachMediaDomainInfo(obj)', 'obj')
            .replaceAll('attachMediaDomainInfo(m)', 'm');
        if (stripped !== source) {
            writeFileSync(messagesPath, stripped);
        }
    } catch (error) {
        failures.push(`${messagesPath}: cannot read (${error.code ?? error.message})`);
    }
}

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    if (score > 0) {\n        key_.contextInfo = { forwardingScore: score, isForwarded: true };\n    }\n    else {\n        key_.contextInfo = {};\n    }",
        "    const mediaDomainInfo = key_?.contextInfo?.mediaDomainInfo;\n    if (score > 0) {\n        key_.contextInfo = { forwardingScore: score, isForwarded: true };\n    }\n    else {\n        key_.contextInfo = {};\n    }\n    if (mediaDomainInfo && key_) {\n        key_.contextInfo.mediaDomainInfo = mediaDomainInfo;\n    }",
    ],
], (source) => source.includes('const mediaDomainInfo = key_?.contextInfo?.mediaDomainInfo'));

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "export const uploadWithNodeHttp = async ({ url, filePath, headers, timeoutMs = DEFAULT_UPLOAD_IDLE_TIMEOUT_MS, agent }, redirectCount = 0) => {",
        "export const uploadWithNodeHttp = async ({ url, filePath, headers, timeoutMs = DEFAULT_UPLOAD_IDLE_TIMEOUT_MS, agent, byteRange }, redirectCount = 0) => {",
    ],
    [
        "    const fileStats = await fs.stat(filePath);\n    const fileSize = fileStats.size;",
        "    const fileStats = await fs.stat(filePath);\n    const uploadStart = byteRange?.start ?? 0;\n    const uploadEnd = byteRange?.end ?? fileStats.size;\n    const uploadLength = Math.max(uploadEnd - uploadStart, 0);",
    ],
    [
        "                'Content-Length': fileSize",
        "                'Content-Length': uploadLength",
    ],
    [
        "                    timeoutMs,\n                    agent\n                }, redirectCount + 1));",
        "                    timeoutMs,\n                    agent,\n                    byteRange\n                }, redirectCount + 1));",
    ],
    [
        "                    resolve(JSON.parse(body));\n                }\n                catch {\n                    resolve(undefined);\n                }",
        "                    const result = JSON.parse(body);\n                    resolve(result && typeof result === 'object' ? { ...result, __httpStatus: res.statusCode } : { __httpStatus: res.statusCode });\n                }\n                catch {\n                    resolve({ __httpStatus: res.statusCode });\n                }",
    ],
    [
        "        const stream = createReadStream(filePath);",
        "        const stream = uploadLength ? createReadStream(filePath, { start: uploadStart, end: uploadEnd - 1 }) : Readable.from([]);",
    ],
    [
        "const uploadWithFetch = async ({ url, filePath, headers, timeoutMs, agent }) => {\n    // Convert Node.js Readable to Web ReadableStream\n    const nodeStream = createReadStream(filePath);",
        "const uploadWithFetch = async ({ url, filePath, headers, timeoutMs, agent, byteRange }) => {\n    const fileStats = await fs.stat(filePath);\n    const uploadStart = byteRange?.start ?? 0;\n    const uploadEnd = byteRange?.end ?? fileStats.size;\n    const uploadLength = Math.max(uploadEnd - uploadStart, 0);\n    const nodeStream = uploadLength ? createReadStream(filePath, { start: uploadStart, end: uploadEnd - 1 }) : Readable.from([]);",
    ],
    [
        "        body: webStream,\n        headers,",
        "        body: webStream,\n        headers: { ...headers, 'Content-Length': String(uploadLength) },",
    ],
    [
        "    try {\n        return (await response.json());\n    }\n    catch {\n        return undefined;\n    }",
        "    try {\n        const result = await response.json();\n        return result && typeof result === 'object' ? { ...result, __httpStatus: response.status } : { __httpStatus: response.status };\n    }\n    catch {\n        return { __httpStatus: response.status };\n    }",
    ],
    [
        "export const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {",
        "const RESUME_UPLOAD_MIN_BYTES = 1024 * 1024;\nconst RESUME_UPLOAD_MEDIA_TYPES = new Set(['document', 'image', 'video']);\nconst isUploadNetworkError = (error) => error?.message === 'Upload timeout' || error?.name === 'AbortError' || ['ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN'].includes(error?.code ?? error?.cause?.code);\nexport const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {",
    ],
    [
        "            Origin: DEFAULT_ORIGIN\n        };\n        for (const { hostname } of hosts) {",
        "            Origin: DEFAULT_ORIGIN\n        };\n        const { size: uploadFileSize } = await fs.stat(filePath);\n        let uploadAttempt = 0;\n        let resumeAttempted = false;\n        const toUploadUrls = (result) => result?.url || result?.direct_path ? {\n            mediaUrl: result.url,\n            directPath: result.direct_path,\n            meta_hmac: result.meta_hmac,\n            fbid: result.fbid,\n            ts: result.ts,\n            ...(typeof result.handle === 'string' && result.handle ? { handle: result.handle } : {}),\n            ...(result.thumbnail_info?.thumbnail_direct_path ? { thumbnailDirectPath: result.thumbnail_info.thumbnail_direct_path, thumbnailSha256: result.thumbnail_info.thumbnail_sha256 } : {})\n        } : undefined;\n        for (const { hostname } of hosts) {",
    ],
    [
        "            let result;\n            try {\n                result = await uploadMedia({",
        "            let result;\n            try {\n                uploadAttempt += 1;\n                result = await uploadMedia({",
    ],
    [
        "                if (result?.url || result?.direct_path) {\n                    urls = {\n                        mediaUrl: result.url,\n                        directPath: result.direct_path,\n                        meta_hmac: result.meta_hmac,\n                        fbid: result.fbid,\n                        ts: result.ts,\n                        ...(typeof result.handle === 'string' && result.handle ? { handle: result.handle } : {}),\n                        ...(result.thumbnail_info?.thumbnail_direct_path\n                            ? {\n                                thumbnailDirectPath: result.thumbnail_info.thumbnail_direct_path,\n                                thumbnailSha256: result.thumbnail_info.thumbnail_sha256\n                            }\n                            : {})\n                    };\n                    break;\n                }",
        "                urls = toUploadUrls(result);\n                if (urls) {\n                    break;\n                }",
    ],
    [
        "            catch (error) {\n                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname;\n                logger.warn({ trace: error?.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);\n            }",
        "            catch (error) {\n                if (!resumeAttempted && uploadAttempt === 1 && !newsletter && RESUME_UPLOAD_MEDIA_TYPES.has(mediaType) && uploadFileSize >= RESUME_UPLOAD_MIN_BYTES && isUploadNetworkError(error)) {\n                    resumeAttempted = true;\n                    let resumeOffset = 0;\n                    try {\n                        const progress = await uploadMedia({ url: url + '&resume=1', filePath, headers, timeoutMs: Math.min(timeoutMs ?? 10000, 10000), agent: fetchAgent, byteRange: { start: uploadFileSize, end: uploadFileSize } }, logger);\n                        const parsedOffset = Number.parseInt(progress?.resume, 10);\n                        if (Number.isFinite(parsedOffset) && parsedOffset > 0 && parsedOffset < uploadFileSize) {\n                            resumeOffset = parsedOffset;\n                        }\n                    }\n                    catch {\n                        resumeOffset = 0;\n                    }\n                    try {\n                        result = resumeOffset ? await uploadMedia({ url: url + '&bytestart=' + resumeOffset + '&byteend=' + uploadFileSize, filePath, headers, timeoutMs, agent: fetchAgent, byteRange: { start: resumeOffset, end: uploadFileSize } }, logger) : await uploadMedia({ url, filePath, headers, timeoutMs, agent: fetchAgent }, logger);\n                        if (resumeOffset && result?.__httpStatus === 415) {\n                            result = await uploadMedia({ url, filePath, headers, timeoutMs, agent: fetchAgent }, logger);\n                        }\n                    }\n                    catch (retryError) {\n                        error = retryError;\n                        result = undefined;\n                    }\n                    urls = toUploadUrls(result);\n                    if (urls) {\n                        break;\n                    }\n                    if (result) {\n                        error = new Error('upload failed, reason: ' + JSON.stringify(result));\n                    }\n                }\n                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname;\n                logger.warn({ trace: error?.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);\n            }",
    ],
], (source) => source.includes('RESUME_UPLOAD_MIN_BYTES'));

patch(join(baileys, 'Utils', 'sticker-pack.js'), [
    [
        "const PREVIEW_SIZE = 600;\nconst PREVIEW_CELL = 250;\nconst PREVIEW_PADDING = 25;\nconst PREVIEW_GAP = 50;",
        "const PREVIEW_SIZE = 252;\nconst PREVIEW_CELL = 105;\nconst PREVIEW_PADDING = 10;\nconst PREVIEW_GAP = 22;",
    ],
    [
        "            const spread = channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0);\n            if (alpha > 2 && spread > 1) {",
        "            const spread = channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0);\n            const white = channels.slice(0, 3).every((channel) => channel.mean >= 250);\n            if (alpha > 2 && !(spread <= 1 && white)) {",
        true,
    ],
    [
        "    const sharp = getSharp(lib);\n    const [first] = stickers;\n    if (!sharp || !first) {\n        return undefined;\n    }",
        "    const sharp = getSharp(lib);\n    if (!sharp || !stickers.length) {\n        return undefined;\n    }\n    const chosen = [];\n    for (const sticker of stickers) {\n        if (chosen.length >= PREVIEW_GRID_COUNT) {\n            break;\n        }\n        try {\n            const { channels } = await sharp(sticker).stats();\n            const alpha = channels[3]?.mean ?? 255;\n            const spread = channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0);\n            const white = channels.slice(0, 3).every((channel) => channel.mean >= 250);\n            if (alpha > 2 && !(spread <= 1 && white)) {\n                chosen.push(sticker);\n            }\n        } catch {\n            // Unreadable stickers are left out of the preview.\n        }\n    }\n    if (!chosen.length) {\n        return undefined;\n    }\n    stickers = chosen;\n    const [first] = stickers;",
    ],
    [
        "        return sharp(first).resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: 'contain', background: TRANSPARENT }).png().toBuffer();",
        "        return sharp(first).resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: 'contain', background: TRANSPARENT }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();",
    ],
    [
        "    return sharp({ create: { width: PREVIEW_SIZE, height: PREVIEW_SIZE, channels: 4, background: TRANSPARENT } })\n        .composite(cells)\n        .png()\n        .toBuffer();",
        "    return sharp({ create: { width: PREVIEW_SIZE, height: PREVIEW_SIZE, channels: 4, background: TRANSPARENT } })\n        .composite(cells)\n        .flatten({ background: '#ffffff' })\n        .jpeg({ quality: 85 })\n        .toBuffer();",
    ],
    [
        "                    thumbnailDirectPath,\n                    thumbnailSha256: previewUpload.fileSha256,\n                    thumbnailEncSha256: previewUpload.fileEncSha256",
        "                    thumbnailDirectPath,\n                    thumbnailSha256: previewUpload.fileSha256,\n                    thumbnailEncSha256: previewUpload.fileEncSha256,\n                    thumbnailWidth: PREVIEW_SIZE,\n                    thumbnailHeight: PREVIEW_SIZE,\n                    imageDataHash: sha256(preview).toString('base64')",
    ],
]);

patch(join(baileys, 'Defaults', 'index.js'), [
    [
        "    'biz-cover-photo': 'Image',",
        "    'biz-cover-photo': 'Image',\n    'music-artwork': 'Music Artwork',",
    ],
    [
        "    'music-artwork': 'Music Artwork',",
        "    'music-artwork': 'Music Artwork',\n    'ads-image': 'ads-image',\n    'ads-video': 'ads-video',\n    'maiba-file': 'Document',",
    ],
    [
        "export const MEDIA_HKDF_INFO_OVERRIDES = {\n    'group-history': 'Group History'\n};",
        "// WA Web WAWebCryptoMediaTypeInfo returns the bare ads-image /\n// ads-video strings as HKDF info, not WhatsApp <name> Keys.\nexport const MEDIA_HKDF_INFO_OVERRIDES = {\n    'group-history': 'Group History',\n    'ads-image': 'ads-image',\n    'ads-video': 'ads-video'\n};",
    ],
]);

patch(join(baileys, 'Utils', 'interactive-messages.js'), [
    [
        "        const type = content.listMessage.listType === proto.Message.ListMessage.ListType.PRODUCT_LIST\n            ? 'product_list'\n            : 'single_select';",
        "        const type = 'product_list';",
    ],
]);


patch(join(baileys, 'Utils', 'signal.js'), [
    [
        "                extracted.push({\n                    user,\n                    device,\n                    domainType,\n                    server: getServerFromDomainType(server, domainType)\n                });",
        "                extracted.push({\n                    user,\n                    device,\n                    domainType,\n                    server: getServerFromDomainType(server, domainType),\n                    deviceListTimestamp: devices?.keyIndex?.timestamp\n                });",
    ],
]);

patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "import { randomBytes } from 'crypto';",
        "import { createHash, createHmac, hkdfSync, randomBytes } from 'crypto';",
    ],
    [
        "    // ICDC device-list metadata (WAWebIdentityIcdcApi): SHA-256 over\n    // every device identity key of an account, sorted bytewise,\n    // truncated to 12 bytes. Cached per account for five minutes;\n    // any failure leaves the message untouched.",
        "    // ICDC device-list metadata (WAWebIdentityIcdcApi): SHA-256 over\n    // every device identity key of an account, sorted bytewise,\n    // truncated to 12 bytes, plus the ADV device-list record\n    // timestamp (key-index-list ts). WA Web populates it per\n    // fanout copy, so DM only; group sender-key messages carry\n    // none. Cached per account for five minutes; any failure\n    // leaves the message untouched.",
        true,
    ],
    [
        "        const cached = icdcHashCache.get(userJid);\n        if (cached && Date.now() - cached.at < 5 * 60 * 1000) {\n            return cached.hash;\n        }",
        "        const cached = icdcHashCache.get(userJid);\n        if (cached && Date.now() - cached.at < 5 * 60 * 1000) {\n            return cached.meta;\n        }",
        true,
    ],
    [
        "        const devices = new Map();\n        for (const entry of expanded ?? []) {\n            const decoded = typeof entry?.jid === 'string' ? jidDecode(entry.jid) : undefined;\n            if (decoded?.user === jidDecode(userJid)?.user) {\n                devices.set(decoded.device ?? 0, entry.jid);\n            }\n        }",
        "        const devices = new Map();\n        let deviceListTimestamp;\n        for (const entry of expanded ?? []) {\n            const decoded = typeof entry?.jid === 'string' ? jidDecode(entry.jid) : undefined;\n            if (decoded?.user === jidDecode(userJid)?.user) {\n                devices.set(decoded.device ?? 0, entry.jid);\n                if (Number.isSafeInteger(entry.deviceListTimestamp) && entry.deviceListTimestamp > 0) {\n                    deviceListTimestamp = entry.deviceListTimestamp;\n                }\n            }\n        }",
        true,
    ],
    [
        "        normalized.sort(Buffer.compare);\n        const hash = normalized.length\n            ? createHash('sha256').update(Buffer.concat(normalized)).digest().subarray(0, 12)\n            : undefined;\n        icdcHashCache.set(userJid, { at: Date.now(), hash });\n        return hash;",
        "        normalized.sort(Buffer.compare);\n        const multiDevice = devices.size > 1;\n        const hash = multiDevice && normalized.length\n            ? createHash('sha256').update(Buffer.concat(normalized)).digest().subarray(0, 12)\n            : undefined;\n        const validTimestamp = Number.isSafeInteger(deviceListTimestamp) && deviceListTimestamp > 0;\n        const freshTimestamp = validTimestamp\n            && Math.floor(Date.now() / 1000) - deviceListTimestamp < 720 * 60 * 60;\n        const meta = {\n            hash,\n            timestamp: validTimestamp && (multiDevice || freshTimestamp) ? deviceListTimestamp : undefined\n        };\n        icdcHashCache.set(userJid, { at: Date.now(), meta });\n        return meta;",
        true,
    ],
    [
        "            if (!normalized || normalized.protocolMessage || normalized.reactionMessage",
        "            if (isGroupOrStatus || !normalized || normalized.protocolMessage || normalized.reactionMessage",
        true,
    ],
    [
        "            const senderHash = await icdcAccountHash(\n                jidNormalizedUser(meLid ?? authState.creds.me.id),\n                authState.creds.signedIdentityKey?.public\n            );\n            const recipientHash = isGroupOrStatus\n                ? undefined\n                : await icdcAccountHash(jidNormalizedUser(destinationJid));\n            if (!senderHash && !recipientHash) {\n                return;\n            }\n            message.messageContextInfo = {\n                ...(message.messageContextInfo ?? {}),\n                deviceListMetadata: {\n                    ...(senderHash ? { senderKeyHash: senderHash } : {}),\n                    ...(recipientHash ? { recipientKeyHash: recipientHash } : {})\n                },\n                deviceListMetadataVersion: 2\n            };",
        "            const senderMeta = await icdcAccountHash(\n                jidNormalizedUser(meLid ?? authState.creds.me.id),\n                authState.creds.signedIdentityKey?.public\n            );\n            const recipientMeta = await icdcAccountHash(jidNormalizedUser(destinationJid));\n            if (!senderMeta?.hash && !senderMeta?.timestamp\n                && !recipientMeta?.hash && !recipientMeta?.timestamp) {\n                return;\n            }\n            message.messageContextInfo = {\n                ...(message.messageContextInfo ?? {}),\n                deviceListMetadata: {\n                    ...(senderMeta?.hash ? { senderKeyHash: senderMeta.hash } : {}),\n                    ...(senderMeta?.timestamp ? { senderTimestamp: senderMeta.timestamp } : {}),\n                    ...(recipientMeta?.hash ? { recipientKeyHash: recipientMeta.hash } : {}),\n                    ...(recipientMeta?.timestamp ? { recipientTimestamp: recipientMeta.timestamp } : {})\n                },\n                deviceListMetadataVersion: 2\n            };",
        true,
    ],
    [
        "    const relayMessageInternal = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, statusJidList, groupStatus, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, newsletterReactionServerId, newsletterReactionTargetId, groupDirectReceivers, awaitServerAck, encMediaType }) => {",
        "    // ICDC device-list metadata (WAWebIdentityIcdcApi): SHA-256 over\n    // every device identity key of an account, sorted bytewise,\n    // truncated to 12 bytes, plus the ADV device-list record\n    // timestamp (key-index-list ts). WA Web populates it per\n    // fanout copy, so DM only; group sender-key messages carry\n    // none. Cached per account for five minutes; any failure\n    // leaves the message untouched.\n    const icdcHashCache = new Map();\n    const icdcIdentityStoreId = (deviceJid) => {\n        const decoded = jidDecode(deviceJid);\n        if (!decoded?.user) {\n            return undefined;\n        }\n        const name = decoded.domainType ? `${decoded.user}_${decoded.domainType}` : decoded.user;\n        return `${name}.${decoded.device ?? 0}`;\n    };\n    const icdcAccountHash = async (userJid, extraKey) => {\n        const cached = icdcHashCache.get(userJid);\n        if (cached && Date.now() - cached.at < 5 * 60 * 1000) {\n            return cached.meta;\n        }\n        const expanded = await getUSyncDevices([userJid], true, false).catch(() => []);\n        const devices = new Map();\n        let deviceListTimestamp;\n        for (const entry of expanded ?? []) {\n            const decoded = typeof entry?.jid === 'string' ? jidDecode(entry.jid) : undefined;\n            if (decoded?.user === jidDecode(userJid)?.user) {\n                devices.set(decoded.device ?? 0, entry.jid);\n                if (Number.isSafeInteger(entry.deviceListTimestamp) && entry.deviceListTimestamp > 0) {\n                    deviceListTimestamp = entry.deviceListTimestamp;\n                }\n            }\n        }\n        if (!devices.has(0)) {\n            const decoded = jidDecode(userJid);\n            devices.set(0, jidEncode(decoded.user, decoded.server, 0));\n        }\n        const ids = [...devices.values()].map(icdcIdentityStoreId).filter(Boolean);\n        const stored = await authState.keys.get('identity-key', ids).catch(() => ({}));\n        const keys = ids.map((id) => stored?.[id]).filter(Boolean);\n        if (extraKey) {\n            keys.push(extraKey);\n        }\n        const normalized = keys.map((key) => {\n            const buff = Buffer.from(key);\n            return buff.length === 33 && buff[0] === 5 ? buff.subarray(1) : buff;\n        });\n        normalized.sort(Buffer.compare);\n        const multiDevice = devices.size > 1;\n        const hash = multiDevice && normalized.length\n            ? createHash('sha256').update(Buffer.concat(normalized)).digest().subarray(0, 12)\n            : undefined;\n        const validTimestamp = Number.isSafeInteger(deviceListTimestamp) && deviceListTimestamp > 0;\n        const freshTimestamp = validTimestamp\n            && Math.floor(Date.now() / 1000) - deviceListTimestamp < 720 * 60 * 60;\n        const meta = {\n            hash,\n            timestamp: validTimestamp && (multiDevice || freshTimestamp) ? deviceListTimestamp : undefined\n        };\n        icdcHashCache.set(userJid, { at: Date.now(), meta });\n        return meta;\n    };\n    const attachIcdcMetadata = async (message, destinationJid, isGroupOrStatus) => {\n        try {\n            const normalized = normalizeMessageContent(message);\n            if (isGroupOrStatus || !normalized || normalized.protocolMessage || normalized.reactionMessage\n                || normalized.secretEncryptedMessage\n                || message.messageContextInfo?.deviceListMetadata) {\n                return;\n            }\n            const meLid = authState.creds.me?.lid;\n            const senderMeta = await icdcAccountHash(\n                jidNormalizedUser(meLid ?? authState.creds.me.id),\n                authState.creds.signedIdentityKey?.public\n            );\n            const recipientMeta = await icdcAccountHash(jidNormalizedUser(destinationJid));\n            if (!senderMeta?.hash && !senderMeta?.timestamp\n                && !recipientMeta?.hash && !recipientMeta?.timestamp) {\n                return;\n            }\n            message.messageContextInfo = {\n                ...(message.messageContextInfo ?? {}),\n                deviceListMetadata: {\n                    ...(senderMeta?.hash ? { senderKeyHash: senderMeta.hash } : {}),\n                    ...(senderMeta?.timestamp ? { senderTimestamp: senderMeta.timestamp } : {}),\n                    ...(recipientMeta?.hash ? { recipientKeyHash: recipientMeta.hash } : {}),\n                    ...(recipientMeta?.timestamp ? { recipientTimestamp: recipientMeta.timestamp } : {})\n                },\n                deviceListMetadataVersion: 2\n            };\n        }\n        catch (err) {\n            logger.debug({ err }, 'failed to attach ICDC metadata');\n        }\n    };\n    const relayMessageInternal = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, statusJidList, groupStatus, newsletterSubscriberOnly, newsletterMutation, newsletterMessage, newsletterReactionServerId, newsletterReactionTargetId, groupDirectReceivers, awaitServerAck, encMediaType }) => {",
        true,
    ],
    [
        "        await (async () => {\n            const associationType = message.messageContextInfo?.messageAssociation?.associationType;",
        "        if (!isRetryResend && !isNewsletter && additionalAttributes?.['category'] !== 'peer') {\n            await attachIcdcMetadata(message, destinationJid, isGroupOrStatus);\n        }\n        await (async () => {\n            const associationType = message.messageContextInfo?.messageAssociation?.associationType;",
    ],
    [
        "            const isPeerMessage = additionalAttributes?.['category'] === 'peer';",
        "            // Content binding (RCAT, WAWebMsgRcatUtils): URL chat\n            // messages carry an 8-byte HMAC per recipient user,\n            // keyed by an HKDF nonce from the message secret.\n            if (!isNewsletter && !isRetryResend && participants.length > 0\n                && additionalAttributes?.['category'] !== 'peer') {\n                try {\n                    const bindingMessage = normalizeMessageContent(message);\n                    const matchedText = bindingMessage?.extendedTextMessage?.matchedText;\n                    const messageSecret = message.messageContextInfo?.messageSecret;\n                    if (matchedText && messageSecret) {\n                        const youtube = /(?:youtube\\.com\\/(?:watch\\?[^#]*v=|shorts\\/|live\\/|embed\\/)|youtu\\.be\\/)([A-Za-z0-9_-]{6,})/.exec(matchedText);\n                        const contentId = Buffer.from(youtube ? youtube[1] : matchedText);\n                        const fromJid = jidNormalizedUser(meLid ?? meId);\n                        const bindingFor = async (userJid) => {\n                            let toJid = jidNormalizedUser(userJid);\n                            if (!isLidUser(toJid)) {\n                                const lid = await signalRepository.lidMapping?.getLIDForPN?.(toJid).catch(() => null);\n                                if (lid) {\n                                    toJid = jidNormalizedUser(lid);\n                                }\n                            }\n                            const nonce = Buffer.from(hkdfSync(\n                                'sha256',\n                                Buffer.from(messageSecret),\n                                Buffer.alloc(32),\n                                Buffer.from(`${msgId}${fromJid}${toJid}Rcat`),\n                                32\n                            ));\n                            return createHmac('sha256', nonce).update(contentId).digest().subarray(0, 8);\n                        };\n                        const recipients = [...new Set(participants.map((node) => jidNormalizedUser(node.attrs.jid)))];\n                        if (recipients.length <= 1024) {\n                            const bindings = new Map();\n                            for (const recipient of recipients) {\n                                bindings.set(recipient, await bindingFor(recipient));\n                            }\n                            for (const node of participants) {\n                                const binding = bindings.get(jidNormalizedUser(node.attrs.jid));\n                                if (binding && Array.isArray(node.content)) {\n                                    node.content.push({ tag: 'content_binding', attrs: {}, content: binding });\n                                }\n                            }\n                            const senderBinding = bindings.get(fromJid) ?? await bindingFor(fromJid);\n                            stanza.content.push({ tag: 'sender_content_binding', attrs: {}, content: senderBinding });\n                        }\n                    }\n                }\n                catch (err) {\n                    logger.warn({ err, jid }, 'failed to attach content binding');\n                }\n            }\n            const isPeerMessage = additionalAttributes?.['category'] === 'peer';",
    ],
]);

patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "statusJidList, groupStatus,",
        "statusJidList, broadcastJidList, groupStatus,",
    ],
    [
        "        const isGroupOrStatus = isGroup || isStatus;",
        "        const isBroadcastList = server === 'broadcast' && !isStatus;\n        const isGroupOrStatus = isGroup || isStatus || isBroadcastList;",
    ],
    [
        "                        else if (!isStatus) {\n                            groupData = await groupMetadata(jid);",
        "                        else if (!isStatus && !isBroadcastList) {\n                            groupData = await groupMetadata(jid);",
    ],
    [
        "                if (isStatus && statusJidList) {\n                    participantsList.push(...statusJidList);\n                }",
        "                if (isStatus && statusJidList) {\n                    participantsList.push(...statusJidList);\n                }\n                if (isBroadcastList && broadcastJidList) {\n                    // Broadcast list sender key (WAWebEncryptAndSendBroadcastMsg):\n                    // recipients plus own account, SKDM only to devices missing\n                    // from the delivery memory, like status.\n                    participantsList.push(...broadcastJidList, jidNormalizedUser(meLid ?? meId));\n                }",
    ],
    [
        "            if (participants.length) {\n                if (additionalAttributes?.['category'] === 'peer') {",
        "            if (isBroadcastList && !participant) {\n                // Bare <to> nodes name already-keyed users so the server\n                // knows the fanout set; phash covers every fanout device.\n                const keyedUsers = new Set(participants.map((node) => jidNormalizedUser(node.attrs.jid)));\n                for (const userJid of broadcastJidList ?? []) {\n                    const normalized = jidNormalizedUser(userJid);\n                    if (!keyedUsers.has(normalized)) {\n                        participants.push({ tag: 'to', attrs: { jid: normalized } });\n                    }\n                }\n                additionalAttributes = {\n                    ...additionalAttributes,\n                    phash: generateParticipantHashV2([...devices.map((device) => device.jid), meLid ?? meId])\n                };\n            }\n            if (participants.length) {\n                if (additionalAttributes?.['category'] === 'peer') {",
    ],
    [
        "                if (isJidGroup(destinationJid) || isStatusReaction) {",
        "                if (isJidGroup(destinationJid) || isStatusReaction || destinationJid.endsWith('@broadcast')) {",
    ],
    [
        "            const is1on1Send = !isGroup && !isRetryResend && !isStatus && !isNewsletter && !isPeerMessage;",
        "            const is1on1Send = !isGroup && !isRetryResend && !isStatus && !isBroadcastList && !isNewsletter && !isPeerMessage;",
    ],
    [
        "                        participant: participant?.jid\n                    };",
        "                        participant: participant?.jid,\n                        senderJid: jidNormalizedUser(meLid ?? meId)\n                    };",
    ],
    [
        "        if (isJidGroup(jid) || isJidStatusBroadcast(jid)) {",
        "        if (isJidGroup(jid) || isJidStatusBroadcast(jid) || jid.endsWith('@broadcast')) {",
    ],
    [
        "                        statusJidList: options.statusJidList,",
        "                        statusJidList: options.statusJidList,\n                        broadcastJidList: options.broadcastJidList,",
    ],
], (source) => source.includes('broadcastJidList'));

patch(join(baileys, 'Utils', 'reporting-utils.js'), [
    [
        "    { f: 94, s: [{ f: 1, m: true }] }",
        "    { f: 103, s: [{ f: 1, m: true }] },\n    { f: 134, s: [{ f: 1, m: true }] }",
    ],
    [
        "export const getMessageReportingToken = async (msgProtobuf, message, key) => {",
        "// Reporting token v3 exclusion content (WAWebReportingTokenContent):\n// the whole encoded Message minus senderKeyDistributionMessage (2),\n// fastRatchet SKDM (15), and messageContextInfo (35) subfields\n// 1-9 and 11-22, original field order preserved.\nconst extractReportingTokenContentByExclusion = (data) => {\n    const out = [];\n    let i = 0;\n    while (i < data.length) {\n        const tag = decodeVarint(data, i);\n        if (!tag.ok) {\n            return null;\n        }\n        const fieldNum = tag.value >> 3;\n        const wireType = tag.value & 0x7;\n        const fieldStart = i;\n        i += tag.bytes;\n        let end;\n        if (wireType === WIRE.VARINT) {\n            const v = decodeVarint(data, i);\n            if (!v.ok) {\n                return null;\n            }\n            end = i + v.bytes;\n        }\n        else if (wireType === WIRE.FIXED64) {\n            end = i + 8;\n        }\n        else if (wireType === WIRE.FIXED32) {\n            end = i + 4;\n        }\n        else if (wireType === WIRE.BYTES) {\n            const len = decodeVarint(data, i);\n            if (!len.ok) {\n                return null;\n            }\n            end = i + len.bytes + len.value;\n        }\n        else {\n            return null;\n        }\n        if (end > data.length) {\n            return null;\n        }\n        if (fieldNum === 2 || fieldNum === 15) {\n            i = end;\n            continue;\n        }\n        if (fieldNum === 35 && wireType === WIRE.BYTES) {\n            const len = decodeVarint(data, i);\n            const valStart = i + len.bytes;\n            const inner = data.subarray(valStart, end);\n            const kept = [];\n            let dropped = false;\n            let j = 0;\n            let malformed = false;\n            while (j < inner.length) {\n                const subTag = decodeVarint(inner, j);\n                if (!subTag.ok) {\n                    malformed = true;\n                    break;\n                }\n                const subNum = subTag.value >> 3;\n                const subWire = subTag.value & 0x7;\n                const subStart = j;\n                j += subTag.bytes;\n                let subEnd;\n                if (subWire === WIRE.VARINT) {\n                    const v = decodeVarint(inner, j);\n                    if (!v.ok) {\n                        malformed = true;\n                        break;\n                    }\n                    subEnd = j + v.bytes;\n                }\n                else if (subWire === WIRE.FIXED64) {\n                    subEnd = j + 8;\n                }\n                else if (subWire === WIRE.FIXED32) {\n                    subEnd = j + 4;\n                }\n                else if (subWire === WIRE.BYTES) {\n                    const subLen = decodeVarint(inner, j);\n                    if (!subLen.ok) {\n                        malformed = true;\n                        break;\n                    }\n                    subEnd = j + subLen.bytes + subLen.value;\n                }\n                else {\n                    malformed = true;\n                    break;\n                }\n                if (subEnd > inner.length) {\n                    malformed = true;\n                    break;\n                }\n                if ((subNum >= 1 && subNum <= 9) || (subNum >= 11 && subNum <= 22)) {\n                    dropped = true;\n                }\n                else {\n                    kept.push(inner.subarray(subStart, subEnd));\n                }\n                j = subEnd;\n            }\n            if (malformed) {\n                return null;\n            }\n            if (!dropped) {\n                out.push(data.subarray(fieldStart, end));\n            }\n            else {\n                const keptBytes = Buffer.concat(kept);\n                out.push(Buffer.concat([encodeVarint(tag.value), encodeVarint(keptBytes.length), keptBytes]));\n            }\n            i = end;\n            continue;\n        }\n        out.push(data.subarray(fieldStart, end));\n        i = end;\n    }\n    return Buffer.concat(out);\n};\nexport const getReportingTokenContentByVersion = (messageBytes, version) => {\n    const bytes = Buffer.from(messageBytes);\n    const content = version >= 3\n        ? extractReportingTokenContentByExclusion(bytes)\n        : extractReportingTokenContent(bytes, compiledReportingFields);\n    return content?.length ? content : null;\n};\nexport const getMessageReportingToken = async (msgProtobuf, message, key) => {",
    ],
    [
        "    const from = key.fromMe ? key.remoteJid : key.participant || key.remoteJid;\n    const to = key.fromMe ? key.participant || key.remoteJid : key.remoteJid;",
        "    // WA Web derives the key from sender = my LID, remote = chat JID.\n    const from = key.senderJid || (key.fromMe ? key.remoteJid : key.participant || key.remoteJid);\n    const to = key.remoteJid;",
    ],
    [
        "    const content = extractReportingTokenContent(msgProtobuf, compiledReportingFields);\n    if (!content || content.length === 0) {\n        return null;\n    }",
        "    // Version and hybrid promotion follow AB props like WA Web\n    // (rt_sender_reporting_token_version / rt_sender_v3_hybrid_mode),\n    // injected by the bot; defaults are version 2, hybrid off.\n    const abState = globalThis.__itsukiReportingToken ?? {};\n    let version = Number.isInteger(abState.version) ? abState.version : 2;\n    if (version <= 0) {\n        return null;\n    }\n    let content = getReportingTokenContentByVersion(msgProtobuf, version);\n    if ((!content || content.length === 0) && version < 3 && abState.hybrid) {\n        content = getReportingTokenContentByVersion(msgProtobuf, 3);\n        version = 3;\n    }\n    if (!content || content.length === 0) {\n        return null;\n    }",
    ],
    [
        "                attrs: { v: '2' },",
        "                attrs: { v: String(version) },",
    ],
], (source) => source.includes('extractReportingTokenContentByExclusion'));

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "export const downloadContentFromMessage = async ({ mediaKey, directPath, url }, type, opts = {}) => {",
        "// Scheduled-media cross-reference (WAWebMmsScheduledCrossReference):\n// a bare UUID v4 directPath resolves to /scheduled/<uuid> on the\n// default media host with the encrypted-file hash as capability.\nconst SCHEDULED_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;\nexport const downloadContentFromMessage = async ({ mediaKey, directPath, url, fileEncSha256, thumbnailEncSha256, gifPlayback }, type, opts = {}) => {",
    ],
    [
        "    if (directPath) {\n        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host);\n    }",
        "    if (directPath && SCHEDULED_UUID.test(directPath)) {\n        const hash = fileEncSha256 ?? thumbnailEncSha256;\n        const params = new URLSearchParams();\n        if (hash) {\n            params.set('hash', Buffer.from(hash).toString('base64').replaceAll('+', '-').replaceAll('/', '_'));\n        }\n        params.set('mms-type', type === 'video' && gifPlayback ? 'gif' : type);\n        params.set('__wa-mms', '');\n        downloadUrl = `https://${DEF_MEDIA_HOST}/scheduled/${directPath}?${params}`;\n    }\n    else if (directPath) {\n        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host);\n    }",
    ],
], (source) => source.includes('SCHEDULED_UUID'));



patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "statusJidList, broadcastJidList, groupStatus,",
        "statusJidList, broadcastJidList, broadcastEphSettingMap, groupStatus,",
    ],
    [
        "                        broadcastJidList: options.broadcastJidList,",
        "                        broadcastJidList: options.broadcastJidList,\n                        broadcastEphSettingMap: options.broadcastEphSettingMap,",
    ],
    [
        "                    phash: generateParticipantHashV2([...devices.map((device) => device.jid), meLid ?? meId])\n                };\n            }",
        "                    phash: generateParticipantHashV2([...devices.map((device) => device.jid), meLid ?? meId])\n                };\n                // Broadcast ephemeral setting (WAWebEncryptAndSendBroadcastMsg):\n                // every <to> node carries its user's eph_setting blob.\n                if (broadcastEphSettingMap) {\n                    for (const node of participants) {\n                        const setting = broadcastEphSettingMap[jidNormalizedUser(node.attrs.jid)];\n                        if (setting) {\n                            node.attrs.eph_setting = setting;\n                        }\n                    }\n                }\n            }",
    ],
], (source) => source.includes('broadcastEphSettingMap'));

patch(join(baileys, 'Utils', 'decode-wa-message.js'), [
    [
        "        broadcast: isJidBroadcast(from)\n    };",
        "        broadcast: isJidBroadcast(from),\n        // Broadcast ephemeral setting blob for this recipient.\n        ...(stanza.attrs.eph_setting ? { ephSetting: stanza.attrs.eph_setting } : {})\n    };",
    ],
], (source) => source.includes('ephSetting'));

failures.push(...applyDecryptFailHidePatchFile(baileys));
failures.push(...applyDeviceCacheDomainPatchFile(baileys));
failures.push(...applyPrekey406EvictPatchFile(baileys));
failures.push(...applyRetryPrekeyMarkingPatchFile(baileys));

patch(join(baileys, 'Signal', 'libsignal.js'), [
    [
        'return id === keyId ? { keyPair, signature } : undefined;',
        'return id === keyId ? { keyPair, signature } : globalThis.__itsukiSignedPreKeyArchive?.loadSignedPreKey(id);',
    ],
]);

patch(join(baileys, 'Defaults', 'index.js'), [
    [
        "    'thumbnail-link': '/mms/image',",
        "    'thumbnail-link': '/mms/image',\n    'thumbnail-document': '/mms/thumbnail-document',\n    'thumbnail-image': '/mms/thumbnail-image',\n    'thumbnail-video': '/mms/thumbnail-video',",
    ],
]);

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        "    const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type];\n    return `WhatsApp ${hkdfInfo} Keys`;",
        "    const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type];\n    if (typeof hkdfInfo !== 'string' || hkdfInfo === '') {\n        // Unmapped types (preview) and unencrypted types\n        // (ppic, product-catalog-image) have no media keys;\n        // deriving \"WhatsApp undefined Keys\" would silently\n        // encrypt or decrypt under a fabricated domain.\n        // Plain and newsletter paths never derive keys, so\n        // they are unaffected.\n        throw new Boom(`Unsupported encrypted media type: ${String(type)}`, { statusCode: 400 });\n    }\n    return `WhatsApp ${hkdfInfo} Keys`;",
    ],
]);

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    const cacheableKey = !isNewsletter && (Buffer.isBuffer(uploadData.media)\n        ? mediaType + ':' + (options.mediaTypeOverride || '') + ':' + (uploadData.ptv ? 'ptv' : uploadData.gifPlayback ? 'gif' : '') + ':' + sha256(uploadData.media).toString('hex')\n        : typeof uploadData.media === 'object' && 'url' in uploadData.media && !!uploadData.media.url\n            ? mediaType + ':' + uploadData.media.url.toString()\n            : undefined);",
        "    const mmsThumbnailScope = mediaType === 'document'\n        && (uploadData.jpegThumbnail || String(uploadData.mimetype ?? '').startsWith('image/'))\n        ? 'thumbnail-document'\n        : mediaType === 'image' && isJidStatusBroadcast(options.jid)\n            ? 'thumbnail-image'\n            : '';\n    const cacheableKeyBase = !isNewsletter && (Buffer.isBuffer(uploadData.media)\n        ? mediaType + ':' + (options.mediaTypeOverride || '') + ':' + (uploadData.ptv ? 'ptv' : uploadData.gifPlayback ? 'gif' : '') + ':' + sha256(uploadData.media).toString('hex')\n        : typeof uploadData.media === 'object' && 'url' in uploadData.media && !!uploadData.media.url\n            ? mediaType + ':' + uploadData.media.url.toString()\n            : undefined);\n    const cacheableKey = cacheableKeyBase ? cacheableKeyBase + ':' + mmsThumbnailScope : cacheableKeyBase;",
    ],
    [
        "        m.pinInChatMessage.senderTimestampMs = Date.now();\n        m.messageContextInfo.messageAddOnDurationInSecs = message.type === 1 ? message.time || 86400 : 0;",
        "        m.pinInChatMessage.senderTimestampMs = Date.now();\n        const pinExpiryDuration = message.type === 1 ? message.time || message.pinExpiryDuration || 86400 : 0;\n        m.pinInChatMessage.pinExpiryDuration = pinExpiryDuration;\n        m.messageContextInfo.messageAddOnDurationInSecs = pinExpiryDuration;",
    ],
    [
        "import { downloadContentFromMessage, encryptedStream, generateThumbnail, getAudioDuration, getAudioWaveform, getRawMediaUploadData, getVideoMetadata, isAnimatedWebp, isAnimatedWebpFile } from './messages-media.js';",
        "import { downloadContentFromMessage, encryptedStream, extractImageThumb, generateThumbnail, getAudioDuration, getAudioWaveform, getRawMediaUploadData, getVideoMetadata, isAnimatedWebp, isAnimatedWebpFile } from './messages-media.js';",
    ],
    [
        "    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') && typeof uploadData['jpegThumbnail'] === 'undefined';",
        "    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') && typeof uploadData['jpegThumbnail'] === 'undefined';\n    const mmsThumbnailType = isNewsletter || uploadData.thumbnailDirectPath\n        ? undefined\n        : mediaType === 'document'\n            ? 'thumbnail-document'\n            : mediaType === 'image' && isJidStatusBroadcast(options.jid)\n                ? 'thumbnail-image'\n                : undefined;\n    const mmsThumbnailEligible = !!mmsThumbnailType\n        && (mediaType === 'image' || !!uploadData.jpegThumbnail\n            || String(uploadData.mimetype ?? '').startsWith('image/'));",
    ],
    [
        "    const requiresOriginalForSomeProcessing = requiresDurationComputation ||\n        requiresThumbnailComputation ||\n        requiresWaveformProcessing ||\n        requiresVideoMetadata ||\n        requiresAnimationDetection;",
        "    const requiresOriginalForSomeProcessing = requiresDurationComputation ||\n        requiresThumbnailComputation ||\n        requiresWaveformProcessing ||\n        requiresVideoMetadata ||\n        requiresAnimationDetection ||\n        (mmsThumbnailEligible && !uploadData.jpegThumbnail);",
    ],
    [
        "    const metadata = addMediaMetadata(originalFilePath);",
        "    const metadata = addMediaMetadata(originalFilePath);\n    // Encrypted MMS thumbnail for documents and status images:\n    // the preview is encrypted with the message media key under\n    // the thumbnail HKDF domain, like the sticker-pack preview,\n    // and uploaded to /mms/thumbnail-{document,image}. Fail-soft:\n    // any failure sends the message without thumbnail fields.\n    let mmsThumbnail;\n    const mmsThumbnailPromise = (async () => {\n        if (!mmsThumbnailEligible) {\n            return;\n        }\n        let thumbEncFilePath;\n        try {\n            const inline = uploadData.jpegThumbnail;\n            let thumbBytes = inline\n                ? Buffer.from(inline, typeof inline === 'string' ? 'base64' : undefined)\n                : undefined;\n            if (!thumbBytes?.length && originalFilePath) {\n                thumbBytes = (await extractImageThumb(originalFilePath, 240)).buffer;\n            }\n            if (!thumbBytes?.length) {\n                return;\n            }\n            const enc = await encryptedStream(thumbBytes, mmsThumbnailType, { logger, mediaKey });\n            thumbEncFilePath = enc.encFilePath;\n            const result = await options.upload(thumbEncFilePath, {\n                fileEncSha256B64: enc.fileEncSha256.toString('base64'),\n                mediaType: mmsThumbnailType,\n                timeoutMs: options.mediaUploadTimeoutMs\n            });\n            if (result?.directPath) {\n                mmsThumbnail = {\n                    thumbnailDirectPath: result.directPath,\n                    thumbnailSha256: enc.fileSha256,\n                    thumbnailEncSha256: enc.fileEncSha256\n                };\n            }\n        }\n        catch (error) {\n            logger?.warn({ err: error, mediaType: mmsThumbnailType }, 'failed to produce MMS thumbnail; sending without it');\n        }\n        finally {\n            if (thumbEncFilePath) {\n                await fs.unlink(thumbEncFilePath).catch(() => {});\n            }\n        }\n    })();",
    ],
    [
        "        await metadata;\n        try {\n            await fs.unlink(encFilePath);",
        "        await metadata;\n        await mmsThumbnailPromise;\n        try {\n            await fs.unlink(encFilePath);",
    ],
    [
        "            mediaKeyTimestamp: unixTimestampSeconds(),\n            ...uploadData,\n            media: undefined",
        "            mediaKeyTimestamp: unixTimestampSeconds(),\n            ...uploadData,\n            ...(mmsThumbnail ?? {}),\n            media: undefined",
    ],
]);

if (failures.length > 0) {
    console.error('Baileys patch failed; anchors may have changed upstream:');
    for (const failure of failures) {
        console.error(`- ${failure}`);
    }
    process.exit(1);
}
