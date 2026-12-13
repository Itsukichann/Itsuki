const SCRAPERS = {
    example: {
        description: 'Example scraper showing the housed-scraper shape; the real scrapers are not part of this repository.',
        entry: './example/index.js'
    }
}

const loaded = new Map()

/**
 * Names and descriptions of every housed scraper, in registration order.
 *
 * @returns {Array<{name: string, description: string}>}
 */
export function listScrapers () {
    return Object.entries(SCRAPERS).map(([name, scraper]) => ({
        name,
        description: scraper.description
    }))
}

/**
 * Load a scraper by name. The module is imported on first use only
 * and cached afterwards, so a scraper that is never used costs
 * nothing at boot.
 *
 * @param {string} name
 * @returns {Promise<object>} The scraper's module namespace.
 */
export async function loadScraper (name) {
    const scraper = SCRAPERS[name]
    if (!scraper) {
        throw new Error(`unknown scraper: ${name}`)
    }
    if (!loaded.has(name)) {
        const pending = import(scraper.entry)
        loaded.set(name, pending)
        pending.catch(() => loaded.delete(name))
    }
    return loaded.get(name)
}
