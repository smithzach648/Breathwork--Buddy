import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

// Checked private editions. A new set of delivery bytes needs a separately qualified edition.
const verifiedManifestPins = {
    '1.0.0': '06c6cae7a615b6b0f63db00c078b3acd2aaf72311fc04d2ac426c6acf91ac23e',
    '2.0.0': 'cb89a1701d494a5919a3b6dccf06d4d3393d6583e30de37e26c0b635a318a8d2',
    '3.0.0': '4fc5321365907b60766e55efef1e46b3e3d2706958b2852869263e14f759ef03',
};

export function elderPreviewBuild(mode) {
    const android = mode === 'android';
    const delivery = android ? (process.env.BBW_ANDROID_ELDER_DELIVERY ?? 'bundled') : undefined;
    if (android && delivery !== 'bundled' && delivery !== 'download')
        throw new Error('BBW_ANDROID_ELDER_DELIVERY must be bundled or download.');
    const integrated = mode === 'r21-integrated' || android;
    const requested = (mode === 'r21-preview' || mode === 'r21-qa' || integrated) && process.env.BBW_ELDER_PREVIEW_DIR;
    if (integrated && !requested) throw new Error('The private integrated build requires its qualified Elder pack.');
    if (!requested) return { pin: '', combined: false, plugins:[], globs:[] };
    const dir = resolve(requested);
    const hash = data => createHash('sha256').update(data).digest('hex');
    const gate = JSON.parse(readFileSync(join(dirname(dir), 'validation', 'OBJECTIVE_MASTERING_GATE.json'), 'utf8'));
    const manifest = readFileSync(join(dir, 'manifest.json'));
    const pin = readFileSync(join(dir, 'manifest.sha256'), 'utf8').trim();
    if (gate.technical !== 'PASS' || manifest.length > 512 * 1024 || hash(manifest) !== pin) throw new Error('Private Elder preview requires a verified mastered pack.');
    const pack = JSON.parse(manifest.toString('utf8'));
    const entries = Object.values(pack.assets);
    const combined = pack.schema === 'bbw.authored-narration-pack/2.2.0' && pack.collection === 'combined' &&
        pack.id === 'bbw.authored-collections.elder.preview' && pack.version === '2.0.0' && entries.length === 120;
    const revised = pack.schema === 'bbw.authored-narration-pack/2.3.0' && pack.collection === 'combined' &&
        pack.id === 'bbw.authored-collections.elder.preview' && pack.version === '3.0.0' && entries.length === 139 &&
        pack.supplementalSourceIndexSha256 === '9be599a86deeb8b052b0b685315d3e27b97fe028deb1cc78f6976d56ad67fa56' &&
        gate.sourceIndexSha256 === pack.supplementalSourceIndexSha256 && gate.manifestSha256 === pin;
    const focus = pack.schema === 'bbw.authored-narration-pack/2.1.0' && pack.collection === 'focus-practice' &&
        pack.id === 'bbw.focus-practice.elder.preview' && pack.version === '1.0.0' && entries.length === 66;
    if ((!focus && !combined && !revised) || verifiedManifestPins[pack.version] !== pin || pack.distributionApproved !== false ||
        pack.permission !== 'approved-for-local-delivery')
        throw new Error('Only verified private Elder editions may enter a preview.');
    if (integrated && !revised) throw new Error('The private integrated build requires Elder edition 3.0.0.');
    const files = [{ name: 'manifest.json', data: manifest }];
    const names = new Set();
    for (const [key, asset] of Object.entries(pack.assets)) {
        if (asset.file !== key + '.flac' || names.has(asset.file) || basename(asset.file) !== asset.file ||
            (!/^bbw\.elder\.authorship\.v[23]\.[a-f0-9]{20}\.flac$/.test(asset.file) &&
                !(revised && /^bbw\.elder\.preparation\.v1\.[a-f0-9]{24}\.flac$/.test(asset.file))))
            throw new Error('Invalid local Elder asset name.');
        const data = readFileSync(join(dir, asset.file));
        if (data.length !== asset.encodedBytes || data.length > 5 * 1024 * 1024 || hash(data) !== asset.sha256)
            throw new Error('Local Elder asset hash mismatch.');
        names.add(asset.file);
        files.push({ name: asset.file, data });
    }
    const folder = 'elder-preview/' + pack.version + '/';
    const preflight = revised || (combined && process.env.BBW_ARRIVAL_PREFLIGHT === '1');
    const inventory = integrated ? collectionInventory(pack, pin, folder, manifest.length) : undefined;
    if (delivery === 'bundled') inventory.bundled = true;
    return { pin, combined: combined || revised, ...(preflight?{preflight:true}:{}), ...(revised?{revised:true}:{}),
        ...(inventory ? { inventory } : {}), globs: integrated ? [] : [folder + '*.{flac,json}'], plugins: [{
        name: 'elder-preview-assets',
        generateBundle() {
            for (const file of files) if (delivery !== 'download' || file.name === 'manifest.json') this.emitFile({ type: 'asset', fileName: folder + file.name, source: file.data });
        },
    }] };
}

function collectionInventory(pack, pin, folder, manifestBytes) {
    const focus = new Set(), living = new Set();
    const add = (target, key) => {
        if (!pack.assets[key]) throw new Error('Offline resource refers to an unknown recording.');
        if (target !== 'living-substrate') focus.add(key);
        if (target !== 'focus-practice') living.add(key);
    };
    for (const [id, binding] of Object.entries(pack.bindings))
        add(id.startsWith('living-substrate.') ? 'living-substrate' : 'focus-practice', binding.recordingKey);
    for (const binding of Object.values(pack.supplemental.bindings))
        add(binding.eligibility.collection, binding.recordingKey);
    if (new Set([...focus,...living]).size !== Object.keys(pack.assets).length) throw new Error('Offline collection inventory is incomplete.');
    const shared = [...focus].filter(key => living.has(key));
    const files = keys => keys.sort().map(key => {
        const { file, sha256, encodedBytes } = pack.assets[key];
        return { file, sha256, bytes: encodedBytes };
    });
    return { pin, folder, groups: {
        shared: [{ file: 'manifest.json', sha256: pin, bytes: manifestBytes }, ...files(shared)],
        'focus-practice': files([...focus].filter(key => !living.has(key))),
        'living-substrate': files([...living].filter(key => !focus.has(key))),
    }};
}
