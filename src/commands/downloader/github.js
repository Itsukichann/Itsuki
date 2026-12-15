/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';

const GITHUB_URL_PATTERN = /https?:\/\/(?:github\.com|raw\.githubusercontent\.com)\/[^\s]+/i;
const MAX_BYTES = 100 * 1024 * 1024;

const API = 'https://api.github.com'
const HEADERS = {
    'User-Agent': 'itsuki-whatsapp-bot',
    Accept: 'application/vnd.github+json',
}

async function readCapped (res, maxBytes) {
    const chunks = []
    let total = 0
    for await (const chunk of res.body) {
        total += chunk.length
        if (total > maxBytes) {
            throw new Error('file GitHub terlalu besar untuk dikirim')
        }
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
}

async function fetchBytes (url, maxBytes, timeoutMs) {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok || !res.body) {
        throw new Error(`GitHub menolak permintaan (status ${res.status})`)
    }
    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) {
        throw new Error('file GitHub terlalu besar untuk dikirim')
    }
    return readCapped(res, maxBytes)
}

/**
 * Download from a public GitHub link, without a token: a repository
 * as a zip of its default (or named) branch, a single file from a
 * blob link, or a release asset.
 *
 * @param {string} url - GitHub link.
 * @param {{maxBytes?: number, timeoutMs?: number}} [options]
 * @returns {Promise<{name: string, size: number, bytes: Buffer}>}
 */
async function downloadGithub (url, { maxBytes = 100 * 1024 * 1024, timeoutMs = 180000 } = {}) {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (parsed.hostname === 'raw.githubusercontent.com' && parts.length >= 4) {
        const name = parts[parts.length - 1]
        const bytes = await fetchBytes(url, maxBytes, timeoutMs)
        return { name, size: bytes.length, bytes }
    }
    if (parts.length < 2) {
        throw new Error('link GitHub tidak dikenali')
    }
    const [owner, repo] = parts
    if (parts[2] === 'blob' && parts.length >= 5) {
        const ref = parts[3]
        const path = parts.slice(4).join('/')
        const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path.split('/').map(encodeURIComponent).join('/')}`
        const bytes = await fetchBytes(raw, maxBytes, timeoutMs)
        return { name: parts[parts.length - 1], size: bytes.length, bytes }
    }
    if (parts[2] === 'releases' && parts[3] === 'download' && parts.length >= 6) {
        const bytes = await fetchBytes(url, maxBytes, timeoutMs)
        return { name: parts[parts.length - 1], size: bytes.length, bytes }
    }
    let branch = parts[2] === 'tree' && parts[3] ? parts.slice(3).join('/') : null
    if (!branch) {
        const res = await fetch(`${API}/repos/${owner}/${repo}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
            throw new Error(res.status === 404
                ? 'repo GitHub tidak ditemukan atau tidak publik'
                : `GitHub menolak permintaan (status ${res.status})`)
        }
        const info = await res.json()
        branch = info.default_branch
    }
    const zipUrl = `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`
    const bytes = await fetchBytes(zipUrl, maxBytes, timeoutMs)
    return { name: `${repo}-${branch.replaceAll('/', '-')}.zip`, size: bytes.length, bytes }
}


function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export default {
    name: 'github',
    aliases: ['gh', 'gitclone', 'gitdl', 'gclone'],
    description: 'Download a repository zip or file from a GitHub link',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const url = findUrl(runtime?.text ?? '', GITHUB_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', GITHUB_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .github bersama link repo atau file GitHub, atau reply link-nya dengan .github. Maksimal 100 MB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const file = await downloadGithub(url, { maxBytes: MAX_BYTES });
            await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal mengunduh dari GitHub: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
