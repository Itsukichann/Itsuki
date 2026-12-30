/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const MAX_BYTES = 1024 * 1024 * 1024;
const TOOLS_DIR = process.env.APK_TOOLS_DIR ?? join(homedir(), 'apk-tools');
const runFile = promisify(execFile);

function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    if (bytes < 1024 * 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
    }
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} GB`;
}

/**
 * Merge base + split APKs into one installable APK with APKEditor,
 * then zipalign and re-sign it with the bot keystore via
 * uber-apk-signer. The merged APK carries the bot signature, not the
 * Play Store one, so it cannot update over a Play Store install.
 *
 * @param {Array<{name: string, bytes: Buffer}>} files - Base and splits.
 * @returns {Promise<Buffer>} Merged, signed APK bytes.
 */
async function mergeSplits(files) {
    const workDir = await mkdtemp(join(tmpdir(), 'playstore-merge-'));
    try {
        const splitsDir = join(workDir, 'splits');
        const outDir = join(workDir, 'out');
        await runFile('mkdir', ['-p', splitsDir, outDir]);
        for (const file of files) {
            await writeFile(join(splitsDir, file.name), file.bytes);
        }
        const java = join(TOOLS_DIR, 'jre', 'bin', 'java');
        const merged = join(workDir, 'merged.apk');
        await runFile(java, ['-jar', join(TOOLS_DIR, 'APKEditor.jar'), 'm', '-i', splitsDir, '-o', merged], {
            timeout: 10 * 60 * 1000,
            maxBuffer: 16 * 1024 * 1024,
        });
        const password = (await readFile(join(TOOLS_DIR, 'keystore.pass'), 'utf8')).trim();
        await runFile(java, [
            '-jar', join(TOOLS_DIR, 'uber-apk-signer.jar'),
            '--apks', merged,
            '--ks', join(TOOLS_DIR, 'itsuki.keystore'),
            '--ksAlias', 'itsuki',
            '--ksPass', password,
            '--ksKeyPass', password,
            '--out', outDir,
        ], {
            timeout: 10 * 60 * 1000,
            maxBuffer: 16 * 1024 * 1024,
        });
        return await readFile(join(outDir, 'merged-aligned-signed.apk'));
    } finally {
        await rm(workDir, { recursive: true, force: true });
    }
}

export default {
    name: 'playstore',
    aliases: ['play', 'apkdl'],
    description: 'Download an APK from a Play Store link or package name (splits merged into one installable .apk)',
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
        const text = (runtime?.text ?? m.quoted?.text ?? '').trim();
        if (!text) {
            await m.reply('Kirim .playstore bersama link Play Store atau nama package, contoh: .playstore org.videolan.vlc. Maksimal total 1 GB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { parsePlayInput, downloadApk, bundleApks } = await loadScraper('playstore');
            if (!parsePlayInput(text)) {
                await m.reply('Link atau nama package tidak dikenali. Contoh: .playstore https://play.google.com/store/apps/details?id=org.videolan.vlc atau .playstore org.videolan.vlc.');
                return;
            }
            const app = await downloadApk(text, { maxBytes: MAX_BYTES });
            const base = app.files.find((file) => file.kind === 'base') ?? app.files[0];
            const hasExtra = app.files.some((file) => file.kind === 'obb' || file.kind === 'asset');
            let outgoing;
            let note;
            if (app.files.length === 1) {
                outgoing = base;
                note = 'APK asli dari Play Store, install seperti biasa.';
            } else if (!hasExtra) {
                try {
                    outgoing = { name: base.name, bytes: await mergeSplits(app.files) };
                    note = 'Split APK sudah digabung jadi satu .apk, install seperti biasa. Signature-nya signature bot, jadi tidak bisa update di atas versi Play Store: uninstall dulu versi Play Store-nya kalau ada.';
                } catch {
                    outgoing = {
                        name: base.name.replace(/\.apk$/i, '.apks'),
                        bytes: bundleApks(app.files),
                    };
                    note = `Penggabungan split gagal, semua file dibungkus jadi satu ${outgoing.name}, install pakai installer split seperti SAI.`;
                }
            } else {
                outgoing = {
                    name: base.name.replace(/\.apk$/i, '.apks'),
                    bytes: bundleApks(app.files),
                };
                note = `Aplikasi ini punya file OBB/asset pack yang tidak bisa ditanam ke APK, jadi semua file dibungkus jadi satu ${outgoing.name}, install pakai installer split seperti SAI.`;
            }
            const lines = app.files.map((file) => `- ${file.name} (${formatSize(file.size)})`);
            await m.reply(`${app.title} ${app.versionString ?? ''} (${formatSize(app.totalSize)})\n${lines.join('\n')}\n\n${note}`);
            await sendFileByType(m, outgoing, `${outgoing.name} (${formatSize(outgoing.bytes.length)})`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'kesalahan tidak dikenal';
            if (message.includes('belum memiliki')) {
                await m.reply('Play Store menolak download aplikasi ini untuk akun bot: mungkin berbayar atau tidak tersedia di wilayah akun.');
            } else if (message.includes('terlalu besar')) {
                await m.reply('Total ukuran APK melebihi batas 1 GB untuk dikirim lewat WhatsApp.');
            } else {
                await m.reply(`Gagal dari Play Store: ${message}`);
            }
        } finally {
            await setProcessing(m, false);
        }
    },
};
