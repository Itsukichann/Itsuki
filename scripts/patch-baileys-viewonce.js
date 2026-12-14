import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const baileys = join(process.cwd(), 'node_modules', '@whiskeysockets', 'baileys', 'lib');

function patch(path, replacements) {
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch {
        return;
    }
    let patched = source;
    for (const [from, to] of replacements) {
        patched = patched.replace(from, to);
    }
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

patch(join(baileys, 'Socket', 'messages-send.js'), [
    [
        "    'audio',\n    'document',",
        "    'audio',\n    'collection',\n    'document',",
    ],
    [
        "    const getMediaType = (message) => {\n        if (message.imageMessage) {",
        "    const getMediaType = (message) => {\n        if (message.albumMessage) {\n            return 'collection';\n        }\n        else if (message.imageMessage) {",
    ],
]);
