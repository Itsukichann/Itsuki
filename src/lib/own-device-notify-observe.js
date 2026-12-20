/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Own-account device-change notification observation.
 *
 * Baileys checked first: its devices-notification handler
 * (Socket/messages-recv, handleDevicesNotification) already
 * applies add/remove/update deltas to the in-memory device
 * cache and deletes sessions of removed devices, and it logs
 * "got my own devices" when the notification is about the
 * bot's own account. It exposes no event or record of that
 * own-account change, so a newly linked companion or the
 * removal of the bot's own device passes silently. WA Web's
 * WAWebHandleAdvDeviceNotificationUtils additionally verifies
 * the signed key-index list (validIndexes/currentIndex) that
 * can ride these notifications.
 *
 * This scans stored raw stanzas for notification type=devices
 * about the bot's own PN/LID and classifies the delta,
 * including whether the bot's own device was removed or a new
 * companion appeared versus the previous own notification in
 * the window. Observe only: no session, cache, or device list
 * is touched, and device_hash is reported by length only.
 */

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

function userPart(jid) {
    return typeof jid === 'string' ? jid.split('@')[0].split(':')[0] : undefined;
}

function devicePart(jid) {
    const match = /:(\d+)@/.exec(String(jid ?? ''));
    return match ? Number(match[1]) : 0;
}

/**
 * Classify one raw stanza as an own device-change
 * notification, if it is one.
 *
 * @param {object} row - Raw stanza row from the store.
 * @param {string[]} ownJids - Bot own PN/LID JIDs.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyOwnDeviceNotification(row, ownJids) {
    const node = row?.node ?? row;
    if (node?.tag !== 'notification' || node.attrs?.type !== 'devices') {
        return undefined;
    }
    const ownUsers = new Set((ownJids ?? []).map(userPart).filter(Boolean));
    const from = node.attrs?.from;
    if (!ownUsers.has(userPart(from))) {
        return undefined;
    }
    const child = children(node)[0];
    const action = ['add', 'remove', 'update'].includes(child?.tag) ? child.tag : 'unknown';
    const devices = children(child)
        .filter((entry) => entry?.tag === 'device' && entry.attrs?.jid)
        .map((entry) => ({
            jid: entry.attrs.jid,
            device: devicePart(entry.attrs.jid),
            keyIndex: entry.attrs?.['key-index'] !== undefined
                ? Number(entry.attrs['key-index'])
                : undefined,
        }));
    const ownDevice = (ownJids ?? []).map(devicePart).find((device) => device > 0) ?? 0;
    return {
        at: row.timestamp,
        from,
        action,
        devices,
        deviceHashLength: child?.attrs?.device_hash?.length ?? 0,
        hasKeyIndexList: children(node).some((entry) => entry?.tag === 'key-index-list')
            || children(child).some((entry) => entry?.tag === 'key-index-list'),
        ownDeviceRemoved: action === 'remove'
            && ownDevice > 0
            && devices.some((entry) => entry.device === ownDevice),
    };
}

/**
 * Scan raw stanzas (newest first) for own device-change
 * notifications and diff each against the next older one.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @param {string[]} ownJids - Bot own PN/LID JIDs.
 * @returns {object[]} Classifications, newest first.
 */
export function scanOwnDeviceNotifications(stanzas, ownJids) {
    const found = (stanzas ?? [])
        .map((row) => classifyOwnDeviceNotification(row, ownJids))
        .filter(Boolean);
    for (let index = 0; index < found.length; index += 1) {
        const older = found[index + 1];
        const current = new Set(found[index].devices.map((entry) => entry.device));
        const previous = new Set((older?.devices ?? []).map((entry) => entry.device));
        found[index].appearedDevices = older
            ? [...current].filter((device) => !previous.has(device))
            : [];
        found[index].vanishedDevices = older
            ? [...previous].filter((device) => !current.has(device))
            : [];
    }
    return found;
}

/**
 * In-memory mock self-test over synthetic stanzas.
 *
 * @returns {{ok: boolean, checks: string[]}} Result.
 */
export function ownDeviceNotifyMockSelfTest() {
    const own = ['6281200000000:7@s.whatsapp.net', '123456789012345:7@lid'];
    const stanza = (action, devices, from = own[0]) => ({
        timestamp: 1,
        node: {
            tag: 'notification',
            attrs: { type: 'devices', from },
            content: [{
                tag: action,
                attrs: { device_hash: 'abc123' },
                content: devices.map((device) => ({
                    tag: 'device',
                    attrs: { jid: `6281200000000:${device}@s.whatsapp.net` },
                })),
            }],
        },
    });
    const rows = [
        stanza('remove', [7]),
        stanza('add', [0, 7, 9]),
        stanza('add', [0, 7]),
        stanza('add', [3], '6289999999999@s.whatsapp.net'),
        { timestamp: 1, node: { tag: 'notification', attrs: { type: 'encrypt', from: own[0] }, content: [] } },
    ];
    const found = scanOwnDeviceNotifications(rows, own);
    const checks = [
        `own terdeteksi: ${found.length} dari 3 stanza own`,
        `device bot sendiri terhapus terdeteksi: ${found[0]?.ownDeviceRemoved === true}`,
        `companion baru vs notifikasi sebelumnya: ${JSON.stringify(found[1]?.appearedDevices)}`,
        `device_hash hanya panjang: ${found[0]?.deviceHashLength === 6}`,
    ];
    const ok = found.length === 3
        && found[0].ownDeviceRemoved === true
        && JSON.stringify(found[1].appearedDevices) === '[9]'
        && found[0].deviceHashLength === 6;
    return { ok, checks };
}
