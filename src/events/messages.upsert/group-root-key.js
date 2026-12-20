/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { ingestGroupRootKeyShare } from '../../lib/group-root-key-ingest.js';
import {
    classifyGroupRootKey,
    recordGroupRootKeyObservation,
} from '../../lib/group-root-key-observe.js';

/**
 * Passive group root key observation: record protocol messages
 * of type 42 (request), 43 (membership-form fingerprint), and
 * 44 (share), plus the legacy groupRootKeyShare field, as
 * metadata only. The shipped protococktail proto carries the
 * share payload fields, so a surviving share is also ingested
 * as validated metadata (keyIds and fingerprints, never key
 * bytes). Nothing is answered: requests and fingerprint
 * verifications stay observation-only.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store holding observations.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiGroupRootKey(m, { store, logger }) {
    const classification = classifyGroupRootKey(m.message);
    if (!classification) {
        return;
    }
    const recorded = recordGroupRootKeyObservation(store, m.message, classification);
    const ingested = classification.kind === 'share'
        ? ingestGroupRootKeyShare(store, m.message)
        : undefined;
    logger?.info(
        {
            module: 'group-root-key',
            kind: classification.kind,
            type: classification.type,
            legacyField: classification.legacyField,
            payloadPresent: classification.payloadPresent,
            keyIds: classification.keyIds,
            entries: classification.entries,
            validEntries: classification.validEntries,
            group: m.isGroup,
            fromMe: m.fromMe,
            recorded,
            ingestedKeys: ingested?.storedKeys,
            ingestConflicts: ingested?.conflicts,
        },
        'group root key protocol message observed',
    );
}
