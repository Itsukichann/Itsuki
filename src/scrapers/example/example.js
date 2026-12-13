/**
 * Example scraper. The real scrapers used by the downloader and
 * uploader commands are not part of this repository; this folder
 * only shows the shape one takes. Replace the body with a real
 * implementation: plain Node.js, zero npm dependencies, no bot
 * imports, and no side effects on import.
 *
 * @param {string} text - Anything to echo back.
 * @returns {Promise<{ok: boolean, text: string}>}
 */
export async function exampleEcho(text) {
    return { ok: true, text: String(text ?? '') }
}
