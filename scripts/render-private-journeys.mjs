import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const root = resolve(process.argv[2] ?? '../tmp/phase-6');
const destination = join(root, 'standalone');
const pack = resolve(process.env.BBW_ELDER_PREVIEW_DIR ?? '../tmp/phase-5f1d/final-pack');
const ffmpeg = resolve(process.env.BBW_FFMPEG ?? '../tmp/phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
const sha = value => createHash('sha256').update(value).digest('hex');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const rate = 44100;
const pin = '4fc5321365907b60766e55efef1e46b3e3d2706958b2852869263e14f759ef03';
const shortBowl = 'public/audio/signals/Singing Bowl Short v1.wav';
const bankDir = 'src/audio/acoustic/r21/authored/pacing-samples';
const programs = (await json('src/audio/acoustic/r21/registry/programs.json')).programs;
const launches = await json(`src/audio/acoustic/r21/registry/launches-${rate}.json`);
const bank = await json(join(bankDir, 'manifest.json'));
const settings = Object.freeze({ bed: .35, voice: .4, note: .8, signal: .75 });
const master = 1;
assert.equal(sha(await readFile(shortBowl)), 'a48919e9c4dde8d492123fa2ad9cdc762cd87d9a90f7270ee395541848b4a42e');
await mkdir(destination, { recursive: true });
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
const module = name => vite.ssrLoadModule('/src/audio/acoustic/r21/authored/' + name + '.ts');
let cancelled = false;
const cancel = () => { cancelled = true; };
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);

function decode(file, channels) {
    const result = spawnSync(ffmpeg, ['-v','error','-nostdin','-i',file,'-ar',String(rate),'-ac',String(channels),'-f','f32le','pipe:1'],
        { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    assert.equal(result.status, 0, result.error?.message ?? String(result.stderr));
    const frames = result.stdout.length / (4 * channels);
    return Array.from({ length: channels }, (_, channel) =>
        Float32Array.from({ length: frames }, (_, i) => result.stdout.readFloatLE(4 * (i * channels + channel))));
}

try {
    const { compileAuthored } = await module('compile');
    const { bindIndependent, independentBase, independentDefaults } = await module('independent');
    const { bindRevised, finalRevisedBinding, continuousEcbPresentation } = await module('revised');
    const { melodicPacingProfile } = await module('melodic-pacing');
    const { authorizeElderManifest, resolveElderSlots } = await module('elder-pack');
    const { AuthoredMix, availableMixSlots, limitAsset, validDecodedAsset } = await module('orchestration');
    const { independentMix, orchestrationVersion } = await module('mix-config');
    const { ArrivalPresentation, assertEcbEnvelope } = await module('arrival-presentation');
    const { AuthoredClock } = await module('clock');
    const packManifest = await authorizeElderManifest(await readFile(join(pack, 'manifest.json'), 'utf8'), pin, sha);
    assert(packManifest);
    const editions = [
        { id: 'settle-into-support', title: 'Settle Into Support', breath: '5-5', arrival: 'guided', register: undefined },
        { id: 'living-substrate.warmth-returns', title: 'The Warmth Returns', breath: '5-5', arrival: 'guided', register: 'plain' },
    ];
    const results = {};
    for (const edition of editions.filter(item => !process.env.BBW_CANONICAL_ID || item.id === process.env.BBW_CANONICAL_ID)) {
        const { id, title, breath, arrival, register } = edition;
        const collection = register ? 'living-substrate' : 'focus-practice';
        const options = { ...independentDefaults(breath, collection), prepGuidance: 'guided', journeyGuidance: 'guided',
            affirmationMode: 'collection', prepSignals: true, softFelt: true, ...(register ? { register } : {}) };
        const { launch, scoreText } = compileAuthored(id, rate, independentBase(options), settings.bed, master);
        const base = await bindIndependent(launch, JSON.parse(scoreText), options, sha);
        const revised = await bindRevised(launch, base.score, base.descriptor,
            { arrival, bowlDb: 4, ecbPresentation: continuousEcbPresentation, pacingProfile: melodicPacingProfile }, sha, finalRevisedBinding);
        const clips = [];
        const unique = new Map();
        const voiceSlots = resolveElderSlots(packManifest, revised.retained, { launch, independent: base.descriptor, revised });
        for (const { reservation, recordingKey, asset, native } of voiceSlots) {
            assert(!cancelled, 'Export cancelled');
            let left = unique.get(recordingKey);
            if (!left) {
                const file = join(pack, asset.file);
                const encoded = await readFile(file);
                assert.equal(encoded.length, asset.encodedBytes);
                assert.equal(sha(encoded), asset.sha256);
                [left] = decode(file, 1);
                assert.equal(left.length, native.decodedFrames);
                assert(left.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .1800001));
                unique.set(recordingKey, left);
            }
            const scored = revised.score.reservations.find(slot => slot.id === reservation.id);
            assert(scored);
            clips.push({ reservation: scored, recordingKey, left, speechIntervals: native.speechIntervals });
        }
        const selection = independentMix(options, settings);
        const supplemental = [];
        for (const id of new Set(availableMixSlots(revised.score, selection).map(({ asset }) => asset.id))) {
            if (id === 'signals.bowl-short.1') supplemental.push(limitAsset(id, ...decode(shortBowl, 2)));
            else {
                const file = join(bankDir, id + '.wav');
                const wave = await readFile(file);
                const sample = bank.samples[id];
                assert.equal(sha(wave), sample.sha256);
                assert.equal(wave.subarray(36,40).toString(), 'data');
                assert.equal(wave.readUInt32LE(40), sample.frames * 2);
                // Match Chromium's native-rate PCM16 Web Audio decode for the pinned felt WAVs.
                const mono = Float32Array.from({ length:sample.frames }, (_, frame) => {
                    const value = wave.readInt16LE(44 + frame * 2);
                    return value / (value < 0 ? 32768 : 32767);
                });
                supplemental.push(limitAsset(id, mono));
            }
        }
        assert(supplemental.every(asset => validDecodedAsset(asset, rate)));
        const verified = await verifyLaunch(launches[programs.find(program => program.id === id).rates[rate].programSha256]);
        assertEcbEnvelope(verified);
        const create = checkpoint => createCheckedRenderer(verified, 'integrated', checkpoint);
        const presentation = new ArrivalPresentation(create, revised.descriptor.offset, rate, 0, undefined, continuousEcbPresentation);
        let markerUses = 0, protectedSupplementalPeak = 0, protectedFrames = 0, outcome;
        const mix = new AuthoredMix(revised.score, { version: orchestrationVersion, selection, assets: supplemental },
            (f, vl, vr, nl, nr, sl, sr) => {
                if (f >= revised.score.protected[0] && f < revised.score.protected[1]) {
                    protectedFrames++;
                    protectedSupplementalPeak = Math.max(protectedSupplementalPeak, Math.abs(vl), Math.abs(vr), Math.abs(nl), Math.abs(nr), Math.abs(sl), Math.abs(sr));
                }
            }, 0, undefined, clips, revised.descriptor);
        const clock = new AuthoredClock(revised.score, revised.descriptor.transportSha256, create(), create,
            notice => { if (notice.type === 'terminal') outcome = notice.outcome; },
            trace => { if (trace.bus === 'bowl' && trace.disposition === 'eligible') markerUses++; },
            0, mix, presentation);
        const name = `breathward-${id.split('.').at(-1)}-guided.mp3`;
        const file = join(destination, name), part = file + '.part';
        const encoder = spawn(ffmpeg, ['-y','-v','error','-nostdin','-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0',
            '-c:a','libmp3lame','-b:a','256k','-joint_stereo','0','-map_metadata','-1','-metadata','title=' + title,
            '-f','mp3',part], { windowsHide: true, stdio: ['pipe','ignore','inherit'] });
        const closed = once(encoder, 'close');
        encoder.stdin.on('error', () => {}); // The encoder exit/stream state is checked below.
        const channels = [new Float32Array(4096), new Float32Array(4096)];
        const pcm = new Float32Array(channels[0].length * 2);
        const byteView = Buffer.from(pcm.buffer);
        const hash = createHash('sha256');
        const compare = id === 'settle-into-support' ? Buffer.alloc(5 * rate * 8) : undefined;
        const compareFrame = 310 * rate;
        let samplePeak = 0, differencePower = 0, frames = 0, lastMinute = -1;
        clock.start();
        try {
            while (frames < revised.score.frames) {
                assert(!cancelled, 'Export cancelled');
                assert(!encoder.stdin.destroyed, 'Local encoder closed early');
                const count = clock.render(...channels);
                assert(count > 0);
                for (let i = 0; i < count; i++) {
                    const left = channels[0][i] * master, right = channels[1][i] * master;
                    assert(Number.isFinite(left) && Number.isFinite(right));
                    samplePeak = Math.max(samplePeak, Math.abs(left), Math.abs(right));
                    differencePower += (left - right) ** 2;
                    pcm[2 * i] = left; pcm[2 * i + 1] = right;
                }
                const first = Math.max(frames, compareFrame);
                const last = Math.min(frames + count, compareFrame + 5 * rate);
                if (compare && first < last) byteView.copy(compare, (first - compareFrame) * 8, (first - frames) * 8, (last - frames) * 8);
                frames += count;
                const bytes = byteView.subarray(0, count * 8);
                hash.update(bytes);
                // Own each in-flight input chunk. Honor pipe backpressure throughout the render.
                if (!encoder.stdin.write(Buffer.from(bytes))) await once(encoder.stdin, 'drain');
                const minute = Math.floor(frames / (60 * rate));
                if (minute !== lastMinute) { lastMinute = minute; console.log(`${id} ${minute} / ${Math.floor(revised.score.frames / (60 * rate))} min`); }
            }
            encoder.stdin.end();
            assert.equal((await closed)[0], 0);
            assert(!cancelled && samplePeak <= 10 ** (-3 / 20));
            assert.equal(frames, revised.descriptor.totalFrames);
            assert.equal(markerUses, 6);
            assert.equal(protectedSupplementalPeak, 0);
            assert.equal(protectedFrames, revised.score.protected[1] - revised.score.protected[0]);
            assert.equal(outcome, 'completed');
            await rename(part, file);
        } finally {
            if (encoder.exitCode === null && encoder.signalCode === null) { encoder.kill(); await closed.catch(() => {}); }
            await rm(part, { force: true });
        }
        if (compare) await writeFile(join(root, 'canonical-focus-pacing-reference.f32le'), compare);
        results[id] = { title, file: name, bytes: (await stat(file)).size, sha256: sha(await readFile(file)), frames, rate, options,
            arrival, durationSeconds: frames / rate, mix: { ...settings, master }, seed: verified.program.seed_u32,
            transportSha256: revised.descriptor.transportSha256, packSha256: pin, encoding:'MP3 256 kbps, stereo',
            sourcePcmSha256: hash.digest('hex'), samplePeak, stereoDifferenceRms: Math.sqrt(differencePower / frames),
            protectedFrames, protectedSupplementalPeak, markerUses, decodedVoiceBytes: [...unique.values()].reduce((n,a) => n + a.byteLength,0),
            largestRenderBlockBytes: byteView.length, usedVoiceRecordings: voiceSlots.length, outcome, publicDistributionApproved: false };
        await writeFile(join(destination,'manifest.json'), JSON.stringify({ version:1, recordings:results },null,2)+'\n');
    }
} finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    await vite.close();
}
