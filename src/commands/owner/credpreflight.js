/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { ACS_PROJECTS, acsSocketReady } from '../../lib/acs-probe.js';
import {
    CANONICAL_AUTH_AB_PROPS,
    canonicalAuthEligibility,
} from '../../lib/canonical-auth.js';
import {
    credentialIssuancePreflight,
    formatPreflightVerdict,
} from '../../lib/credential-issuance-preflight.js';
import { observeWaffleLink } from '../../lib/waffle-link-observe.js';

export default {
    name: 'credpreflight',
    aliases: ['credentialpreflight', 'issuancepreflight'],
    description: 'Preflight issuance CanonicalAuth/ACS/OHAI/Waffle dari fakta lokal saja: tidak ada iq, challenge, token, atau nonce diminta (owner saja). Argumen opsional: proyek ACS.',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const eligibility = canonicalAuthEligibility(runtime.suki);
        const waffle = observeWaffleLink(m.quoted?.message ?? m.message?.message);
        const result = credentialIssuancePreflight({
            canonical: {
                keyEligible: eligibility.eligible,
                keyReasons: eligibility.reasons,
                abProps: Object.fromEntries(CANONICAL_AUTH_AB_PROPS.map((name) => [name, null])),
                hasWhatsappWebSession: false,
                flowImplemented: false,
            },
            acs: {
                project: runtime?.args?.[0] ?? 'WA_StatusMusic',
                knownProjects: ACS_PROJECTS,
                socketReady: acsSocketReady(runtime.suki),
                explicitMintRequest: false,
            },
            ohai: {},
            waffle: { observedState: waffle.state },
        });
        const lines = [
            'Preflight issuance kredensial (fakta lokal saja, tidak ada yang dikirim):',
            `Sistem siap issuance sekarang: ${result.readySystems.join(', ') || 'tidak ada'}`,
        ];
        for (const entry of result.verdicts) {
            lines.push('', ...formatPreflightVerdict(entry));
        }
        await m.reply(lines.join('\n'));
    },
};
