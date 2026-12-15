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
    replacements.forEach(([from, to], index) => {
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
            failures.push(`${path} replacement ${index + 1}: anchor not found`);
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
        "                            unavailableType === 'hosted_unavailable_fanout' ||\n                            unavailableType === 'view_once_unavailable_fanout') {",
        "                            unavailableType === 'hosted_unavailable_fanout') {",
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

patch(join(baileys, 'Utils', 'messages-media.js'), [
    [
        'export const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts } = {}) => {',
        'export const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts, mediaKey: providedMediaKey } = {}) => {',
    ],
    [
        '    const mediaKey = Crypto.randomBytes(32);',
        '    const mediaKey = providedMediaKey ?? Crypto.randomBytes(32);',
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
]);

if (failures.length > 0) {
    console.error('Baileys patch failed; anchors may have changed upstream:');
    for (const failure of failures) {
        console.error(`- ${failure}`);
    }
    process.exit(1);
}
