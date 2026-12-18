/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const baileys = join(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib');

const failures = [];

function patch(path, replacements) {
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        failures.push(`${path}: cannot read (${error.code ?? error.message})`);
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

patch(join(baileys, 'Defaults', 'index.js'), [
    [
        "    'group-history': '/mms/group-history'",
        "    'group-history': '/mms/group-history',\n    'sticker-pack': '/mms/sticker-pack',\n    'thumbnail-sticker-pack': '/mms/thumbnail-sticker-pack'",
    ],
    [
        "    'group-history': 'Group History'",
        "    'group-history': 'Group History',\n    'sticker-pack': 'Sticker Pack',\n    'thumbnail-sticker-pack': 'Sticker Pack Thumbnail'",
    ],
]);

patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "        else if (message.stickerMessage) {\n            return 'sticker';\n        }",
        "        else if (message.stickerPackMessage || message.audioStickerPackMessage) {\n            return 'sticker_pack';\n        }\n        else if (message.stickerMessage) {\n            return 'sticker';\n        }",
    ],
    [
        "    'collection',",
        "    'collection',\n    'sticker_pack',",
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
]);

patch(join(baileys, 'Utils', 'messages.js'), [
    [
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
        "    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength, streamingSidecar } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {",
    ],
    [
        "            fileSha256,\n            fileLength,\n            mediaKeyTimestamp: unixTimestampSeconds(),",
        "            fileSha256,\n            fileLength,\n            ...(streamingSidecar ? { streamingSidecar } : {}),\n            mediaKeyTimestamp: unixTimestampSeconds(),",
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
