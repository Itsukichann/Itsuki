/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Send a WhatsApp event. Baileys attaches a fresh messageSecret,
 * so responses to the event decrypt on receive and surface as
 * `eventResponses` updates keyed by this message.
 *
 * @param {object} opts - Event to send.
 * @param {(content: object) => Promise<import('@whiskeysockets/baileys').WAMessage>} opts.send - Sends the event content and returns the sent message, e.g. `m.reply`.
 * @param {string} opts.name - Event title.
 * @param {string} [opts.description] - Event description.
 * @param {Date} opts.startDate - When the event starts.
 * @param {Date} [opts.endDate] - When the event ends.
 * @param {string} [opts.location] - Where the event happens.
 * @returns {Promise<import('@whiskeysockets/baileys').WAMessage>} The sent event message.
 */
export async function sendEvent({ send, name, description, startDate, endDate, location }) {
    return send({
        event: {
            name,
            description,
            startDate,
            endDate,
            location: location ? { name: location } : undefined,
        },
    });
}
