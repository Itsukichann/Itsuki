/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Offline device-notification deferral, observe only.
 * Baileys 7.2.4 tracks the offline catch-up internally
 * (offline_preview/offline ib markers, receivedPending-
 * Notifications on connection.update) and processes device
 * notifications as they arrive, including mid-catch-up when
 * the device-list they refer to may still be stale. This
 * observer classifies device notifications against the
 * catch-up state and reports which ones a deferral gate
 * would hold until the offline end marker; it never holds,
 * drops, or replays anything itself. Feeding it live frames
 * is a separate integration step.
 */

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

/**
 * Classify one stanza as a device notification.
 *
 * @param {object} node - Raw stanza node.
 * @returns {object | undefined} Device notification metadata.
 */
export function classifyDeviceNotification(node) {
    if (node?.tag !== 'notification' || node.attrs?.type !== 'devices') {
        return undefined;
    }
    const update = children(node).find((child) => child?.tag === 'update');
    const deviceChildren = children(update).filter((child) => child?.tag === 'device');
    return {
        from: node.attrs?.from,
        offline: node.attrs?.offline !== undefined,
        deviceCount: deviceChildren.length,
        hashOnly: !!update && deviceChildren.length === 0,
        contactHash: update?.attrs?.contact_hash ?? update?.attrs?.hash,
    };
}

/**
 * Create an offline catch-up observer.
 *
 * @returns {object} Observer with feed/snapshot.
 */
export function createOfflineDeviceObserver() {
    let catchingUp = false;
    const seen = [];
    return {
        /**
         * Feed one connection or stanza event.
         *
         * @param {object} event - ib node, connection update, or stanza.
         * @returns {object} Verdict for this event.
         */
        feed(event) {
            const ibChild = event?.tag === 'ib' ? children(event)[0] : undefined;
            if (ibChild?.tag === 'offline_preview') {
                catchingUp = true;
                return { kind: 'offline-start', catchingUp };
            }
            if (ibChild?.tag === 'offline') {
                catchingUp = false;
                return {
                    kind: 'offline-end',
                    catchingUp,
                    offlineCount: Number(ibChild.attrs?.count ?? 0) || 0,
                    wouldRelease: seen.filter((entry) => entry.wouldDefer).length,
                };
            }
            if (event?.receivedPendingNotifications === true) {
                catchingUp = false;
                return { kind: 'pending-notifications-done', catchingUp };
            }
            if (event?.receivedPendingNotifications === false && event?.connection === 'connecting') {
                catchingUp = true;
                return { kind: 'connecting', catchingUp };
            }
            const device = classifyDeviceNotification(event);
            if (device) {
                const entry = {
                    ...device,
                    duringCatchUp: catchingUp,
                    wouldDefer: catchingUp || device.offline,
                };
                seen.push(entry);
                return { kind: 'device-notification', ...entry };
            }
            return { kind: 'other', catchingUp };
        },
        /**
         * @returns {object} Counts so far.
         */
        snapshot() {
            return {
                catchingUp,
                deviceNotifications: seen.length,
                wouldDefer: seen.filter((entry) => entry.wouldDefer).length,
                hashOnly: seen.filter((entry) => entry.hashOnly).length,
                entries: seen.map((entry) => ({ ...entry })),
            };
        },
    };
}

/**
 * Scan stored raw stanzas for device notifications.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @returns {object} Observer snapshot over the window.
 */
export function scanOfflineDeviceNotifications(stanzas) {
    const observer = createOfflineDeviceObserver();
    for (const row of [...(stanzas ?? [])].reverse()) {
        observer.feed(row?.node ?? row);
    }
    return observer.snapshot();
}
