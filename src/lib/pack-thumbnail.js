/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFile } from 'node:fs/promises';

let thumbnailPromise = null;

/**
 * Load the custom sticker pack thumbnail shown while a pack renders.
 *
 * @returns {Promise<Buffer>} The 252x252 JPEG thumbnail bytes.
 */
export function loadPackThumbnail() {
    thumbnailPromise ??= readFile(new URL('../assets/sticker-pack-thumbnail.jpg', import.meta.url));
    return thumbnailPromise;
}
