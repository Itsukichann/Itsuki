/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { gunzipSync } from 'node:zlib';
import { proto } from '@whiskeysockets/baileys';

/**
 * Syncd snapshot fatal recovery, WA Web's
 * WAWebRequestSyncdSnapshotRecovery. Baileys 7.2.4 carries the
 * proto fields and the peer-data send path, but never sends
 * this request and discards the response. The request asks the
 * primary phone for a plaintext snapshot of one app-state
 * collection; WA Web applies it after a fatal LT-hash failure.
 * Here the response is only parsed for metadata and never
 * applied, so a manual probe cannot rewrite app state.
 */

export const SYNCD_COLLECTIONS = [
    'regular',
    'regular_low',
    'regular_high',
    'critical_block',
    'critical_unblock_low',
];

const REQUEST_TYPE = proto.Message.PeerDataOperationRequestType
    .COMPANION_SYNCD_SNAPSHOT_FATAL_RECOVERY;
const RESPONSE_TIMEOUT_MS = 60000;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

/**
 * @param {string} collection - Syncd collection name.
 * @returns {object} Peer-data operation request payload.
 */
export function buildSyncdSnapshotRequest(collection) {
    return {
        peerDataOperationRequestType: REQUEST_TYPE,
        syncdCollectionFatalRecoveryRequest: {
            collectionName: collection,
            timestamp: Math.floor(Date.now() / 1000),
        },
    };
}

function readVarint(buffer, offset) {
    let value = 0n;
    let shift = 0n;
    let index = offset;
    while (index < buffer.length && shift < 70n) {
        const byte = buffer[index];
        index += 1;
        value |= BigInt(byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) {
            return { value, next: index };
        }
        shift += 7n;
    }
    return undefined;
}

function walkFields(buffer) {
    const fields = [];
    let offset = 0;
    while (offset < buffer.length) {
        const tag = readVarint(buffer, offset);
        if (!tag) {
            break;
        }
        const field = Number(tag.value >> 3n);
        const wire = Number(tag.value & 7n);
        offset = tag.next;
        if (wire === 0) {
            const value = readVarint(buffer, offset);
            if (!value) {
                break;
            }
            fields.push({ field, wire, value: value.value });
            offset = value.next;
        } else if (wire === 2) {
            const length = readVarint(buffer, offset);
            if (!length) {
                break;
            }
            const start = length.next;
            const end = start + Number(length.value);
            if (end > buffer.length) {
                break;
            }
            fields.push({ field, wire, bytes: buffer.subarray(start, end) });
            offset = end;
        } else if (wire === 1) {
            fields.push({ field, wire, bytes: buffer.subarray(offset, offset + 8) });
            offset += 8;
        } else if (wire === 5) {
            fields.push({ field, wire, bytes: buffer.subarray(offset, offset + 4) });
            offset += 4;
        } else {
            break;
        }
    }
    return fields;
}

/**
 * Metadata of a SyncdSnapshotRecoverySpec payload. Record
 * values, indexes, and MACs are never returned.
 *
 * @param {Buffer} bytes - Decoded snapshot bytes.
 * @returns {object} Snapshot metadata.
 */
export function parseSnapshotMetadata(bytes) {
    const fields = walkFields(Buffer.from(bytes));
    const records = fields.filter((entry) => entry.field === 3 && entry.bytes);
    const keyIds = new Set();
    for (const record of records) {
        const keyId = walkFields(record.bytes).find((entry) => entry.field === 2 && entry.bytes);
        if (keyId) {
            keyIds.add(keyId.bytes.toString('hex'));
        }
    }
    const versionField = fields.find((entry) => entry.field === 1 && entry.bytes);
    const version = versionField
        ? walkFields(versionField.bytes).find((entry) => entry.field === 1)?.value
        : undefined;
    return {
        collectionName: fields.find((entry) => entry.field === 2 && entry.bytes)?.bytes.toString('utf8'),
        version: version === undefined ? undefined : Number(version),
        mutationRecords: records.length,
        distinctKeyIds: keyIds.size,
        collectionLthashBytes: fields.find((entry) => entry.field === 4 && entry.bytes)?.bytes.length ?? 0,
        snapshotBytes: bytes.length,
    };
}

/**
 * Ask the primary phone for one collection snapshot and wait
 * for the response metadata. Nothing is applied.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} collection - Syncd collection name.
 * @returns {Promise<object>} Response metadata, or {timeout: true}.
 */
export async function requestSyncdSnapshot(suki, collection) {
    let settle;
    const waited = new Promise((resolve) => {
        settle = resolve;
    });
    const timer = setTimeout(() => settle({ timeout: true, collection }), RESPONSE_TIMEOUT_MS);
    const onUpsert = ({ messages }) => {
        for (const message of messages ?? []) {
            const response = message?.message?.protocolMessage
                ?.peerDataOperationRequestResponseMessage;
            if (response?.peerDataOperationRequestType !== REQUEST_TYPE) {
                continue;
            }
            const result = response.peerDataOperationResult?.[0]
                ?.syncdSnapshotFatalRecoveryResponse;
            if (!result?.collectionSnapshot) {
                continue;
            }
            try {
                let bytes = Buffer.from(result.collectionSnapshot);
                const compressedBytes = bytes.length;
                if (result.isCompressed) {
                    bytes = gunzipSync(bytes, { maxOutputLength: MAX_SNAPSHOT_BYTES });
                }
                settle({
                    collection,
                    isCompressed: !!result.isCompressed,
                    compressedBytes,
                    stanzaId: response.stanzaId,
                    ...parseSnapshotMetadata(bytes),
                });
            } catch (error) {
                settle({ collection, error: error?.message ?? String(error) });
            }
            return;
        }
    };
    suki.ev.on('messages.upsert', onUpsert);
    try {
        await suki.sendPeerDataOperationMessage(buildSyncdSnapshotRequest(collection));
        return await waited;
    } finally {
        clearTimeout(timer);
        suki.ev.off?.('messages.upsert', onUpsert);
    }
}
