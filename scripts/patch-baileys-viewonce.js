/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
]);


patch(join(baileys, 'Socket', 'socket.js'), [
    [
        "        const buff = encodeBinaryNode(frame);\n        return sendRawMessage(buff);",
        "        const buff = encodeBinaryNode(frame);\n        ws.emit('frame-out', frame);\n        return sendRawMessage(buff);",
    ],
]);

patch(join(baileys, 'Socket', 'messages-send.js'), [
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
]);

patch(join(baileys, 'Utils', 'interactive-messages.js'), [
    [
        "        const type = content.listMessage.listType === proto.Message.ListMessage.ListType.PRODUCT_LIST\n            ? 'product_list'\n            : 'single_select';",
        "        const type = 'product_list';",
    ],
]);

if (failures.length > 0) {
    console.error('Baileys patch failed; anchors may have changed upstream:');
    for (const failure of failures) {
        console.error(`- ${failure}`);
    }
    process.exit(1);
}
