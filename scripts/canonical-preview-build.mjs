import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const titles = {
    'settle-into-support': ['Settle Into Support', 'breathward-settle-into-support-guided.mp3', 29 * 60],
    'living-substrate.warmth-returns': ['The Warmth Returns', 'breathward-warmth-returns-guided.mp3', 27 * 60],
};

export function canonicalPreviewBuild(mode) {
    const android = mode === 'android';
    const directory = (mode === 'r21-integrated' || android) && process.env.BBW_CANONICAL_AUDIO_DIR;
    const catalog = {};
    if (!directory) return { catalog, plugins: [] };
    const folder = resolve(directory);
    const { version, recordings } = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
    if (version !== 1 || !recordings || !Object.keys(recordings).length) throw new Error('Invalid standalone audio manifest.');
    const files = Object.entries(recordings).map(([id, record]) => {
        const [title, file, durationSeconds] = titles[id] ?? [];
        if (!file || record.file !== file || record.title !== title || record.durationSeconds !== durationSeconds ||
            record.publicDistributionApproved !== false || record.outcome !== 'completed' || record.rate !== 44100 ||
            record.arrival !== 'guided' || record.options.breath !== '5-5' || record.encoding !== 'MP3 256 kbps, stereo')
            throw new Error('Unqualified standalone audio.');
        const data = readFileSync(join(folder, file));
        if (data.length !== record.bytes || data.length > 60 * 1024 * 1024 ||
            createHash('sha256').update(data).digest('hex') !== record.sha256)
            throw new Error('Standalone audio checksum mismatch.');
        catalog[id] = { file, bytes: data.length, durationSeconds };
        return { file, data };
    });
    return { catalog, plugins: [{
        name: 'private-canonical-audio',
        generateBundle() {
            for (const { file, data } of files) if (!android) this.emitFile({ type: 'asset', fileName: 'listen/' + file, source: data });
        },
    }] };
}
