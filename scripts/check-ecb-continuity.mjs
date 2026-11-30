import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const output = resolve(process.argv[2] ?? '../tmp/final-audio');
const prior = resolve('../tmp/phase-5f1b');
const ffmpeg = resolve('../tmp/phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const digest = data => createHash('sha256').update(data).digest('hex');
const db = value => 10 * Math.log10(Math.max(value, 1e-18));
const stereo = n => [new Float32Array(n), new Float32Array(n)];
const readPcm = (data, frames) => stereo(frames).map((samples, c) => samples.map((_, i) => data.readFloatLE((i * 2 + c) * 4)));
const windows = (shape, start, end) => {
    let l = 0, r = 0;
    for (let i = start; i < end; i++) {
        l += shape[0][i] ** 2;
        r += shape[1][i] ** 2;
    }
    return [(l + r) / (2 * (end - start)), l / (end - start), r / (end - start)];
};
const covariance = (a, b, start, end) => {
    const cross = [0,0];
    for (let i = start; i < end; i++)
        for (let c = 0; c < 2; c++) cross[c] += a[c][i] * b[c][i];
    const x = windows(a,start,end), y = windows(b,start,end);
    return cross.map((value,c) => value / ((end - start) * Math.sqrt(x[c+1] * y[c+1])));
};
function interleave([left, right]) {
    const bytes = Buffer.alloc(left.length * 8);
    for (let i = 0; i < left.length; i++) {
        bytes.writeFloatLE(left[i], i * 8);
        bytes.writeFloatLE(right[i], i * 8 + 4);
    }
    return bytes;
}
function wav(file, channels, rate) {
    // Only the ends of a selected excerpt get an audition fade.
    const edge = Math.floor(.03 * rate);
    const samples = channels.map(channel => channel.map((sample, i) => sample * Math.min(1, i / edge, (channel.length - 1 - i) / edge)));
    const r = spawnSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', String(rate), '-ac','2',
        '-i','pipe:0','-c:a','pcm_s24le',file], { input: interleave(samples), windowsHide: true });
    assert.equal(r.status, 0, r.error?.message ?? String(r.stderr));
}
await mkdir(join(output, 'ecb'), { recursive: true });
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
try {
    const mod = name => vite.ssrLoadModule('/src/audio/acoustic/r21/authored/' + name + '.ts');
    const [{ compileAuthored }, { bindIndependent, independentBase, independentDefaults }, revised,
        presentation, { AuthoredMix }, { independentMix, orchestrationVersion }, { limitAsset }] = await Promise.all([
        mod('compile'),mod('independent'),mod('revised'),mod('arrival-presentation'),mod('orchestration'),mod('mix-config'),mod('orchestration'),
    ]);
    const { programs } = await json('src/audio/acoustic/r21/registry/programs.json');
    const rows = [];
    const representative = ['settle-into-support', 'living-substrate.warmth-returns'];
    for (const { sampleRate: rate, frames, file, pcmSha256, sourceSha256 } of (await json(join(prior, 'revised-browser-decode.json'))).bowlDecode) {
        assert.equal(digest(await readFile('public/audio/signals/Singing Bowl Short v1.wav')), sourceSha256);
        const raw = await readFile(join(prior, file));
        assert.equal(digest(raw), pcmSha256);
        const [left, right] = readPcm(raw, frames);
        const bowl = limitAsset('signals.bowl-short.1', left, right);
        const registry = await json(`src/audio/acoustic/r21/registry/launches-${rate}.json`);
        const prefix = 2 * rate, length = 7 * rate, offset = 120 * rate;
        const begin = offset - prefix;
        for (const { id, rates } of programs.filter(item => registry[item.rates[rate]?.programSha256] &&
            (!process.argv.includes('--representative') || representative.includes(item.id)))) {
            const collection = id.startsWith('living-substrate.') ? 'living-substrate' : 'focus-practice';
            const options = { ...independentDefaults('natural', collection), prepGuidance:'guided', journeyGuidance:'guided', affirmationMode:'collection' };
            let launch, score;
            try {
                ({ launch, scoreText: score } = compileAuthored(id, rate, independentBase(options), 1, 1, collection));
            } catch (error) {
                if (!representative.includes(id) && !String(error).includes('consent')) continue;
                throw error;
            }
            const checked = await verifyLaunch(registry[rates[rate].programSha256]);
            presentation.assertEcbEnvelope?.(checked);
            const create = checkpoint => createCheckedRenderer(checked, 'integrated', checkpoint);
            const warm = create();
            const scratch = stereo(8192);
            const render = (renderer, shape, start = 0, count = shape[0].length - start) => {
                for (let i = 0; i < count; i += 128)
                    renderer(...shape.map(channel => channel.subarray(start + i, start + Math.min(count, i + 128))));
            };
            for (let i = 0; i < begin; i += scratch[0].length)
                warm(...scratch.map(channel => channel.subarray(0, Math.min(channel.length, begin - i))));
            const checkpoint = warm.checkpoint(launch.programSha256);
            const outgoing = stereo(length), incoming = stereo(length);
            render(warm, outgoing);
            render(create(), incoming, prefix);
            const profiles = presentation.continuousEcbPresentation ? ['before','after'] : ['before'];
            for (const profile of profiles) {
                const presented = stereo(length), base = create();
                const arrival = new presentation.ArrivalPresentation(create, offset, rate, begin, checkpoint,
                    profile === 'after' ? presentation.continuousEcbPresentation : undefined);
                for (let i = 0; i < length; i += 128)
                    arrival.render(base, begin+i, ...presented.map(channel => channel.subarray(i,i+128)));
                const skipped = stereo(length);
                const skipPresentation = new presentation.ArrivalPresentation(create, 0, rate, 0, undefined,
                    profile === 'after' ? presentation.continuousEcbPresentation : undefined);
                const skipBase = create();
                for (let i = prefix; i < length; i += 128)
                    skipPresentation.render(skipBase, i-prefix, ...skipped.map(channel => channel.subarray(i,i+128)));
                for (const arrivalMode of ['guided','silent','skip']) for (const prepSignals of [false,true]) {
                    const bound = await bindIndependent(launch, JSON.parse(score), { ...options, prepSignals }, digest);
                    const scored = await revised.bindRevised(launch,bound.score,bound.descriptor,
                        { arrival:arrivalMode, bowlDb:prepSignals ? 4 : 0 },digest);
                    const skip = arrivalMode === 'skip';
                    const start = skip ? prefix : 0;
                    const mixed = (skip ? skipped : presented).map(channel => channel.slice());
                    const bed = stereo(length), signal = stereo(length);
                    const mix = new AuthoredMix(scored.score, { version:orchestrationVersion,
                        selection:independentMix(bound.descriptor.options,{ bed:.35,voice:.4,note:.8,signal:.75 }),assets:prepSignals?[bowl]:[] },
                    (frame,_a,_b,_c,_d,sl,sr,bl,br,gain) => {
                        assert.equal(gain,.35); // No scored speech, hence no ducking, in this exact window.
                        const i = skip ? frame + prefix : frame - begin;
                        signal[0][i]=sl; signal[1][i]=sr; bed[0][i]=bl; bed[1][i]=br;
                    }, 0, undefined, [], scored.descriptor);
                    for (let i = start; i < length; i += 128) {
                        const n = Math.min(128,length-i);
                        mix.render(...mixed.map(channel => channel.subarray(i,i+n)),skip ? i-prefix : begin+i,n);
                    }
                    const timeline = [];
                    for (let t = skip ? 0 : -2; t < 4.99; t += .1) {
                        const a = prefix + Math.round(t * rate), b = a + rate/10;
                        const energy = x => windows(x,a,b).map(db);
                        const position = Math.max(0, Math.min(1,(t+.05)/2));
                        const gain = .5-.5*Math.cos(Math.PI*position);
                        const out = windows(outgoing,a,b)[0], ins = windows(incoming,a,b)[0];
                        timeline.push({ second:Number(t.toFixed(1)), outgoing:energy(outgoing), incoming:energy(incoming),
                            presentedBed:energy(bed), combined:energy(mixed), bowl:energy(signal),
                            correlationLR: t < 0 ? undefined : covariance(outgoing,incoming,a,b),
                            bedVsIndependentEnvelopeDb: skip ? undefined : energy(bed)[0]-db(.35**2*((1-gain)**2*out+gain**2*ins)) });
                    }
                    rows.push({ profile, id, rate, arrival:arrivalMode, prepSignals, timeline });
                    if (rate === 48000 && representative.includes(id) && (prepSignals || arrivalMode === 'guided')) {
                        const name = `${id.split('.').at(-1)}-${arrivalMode}-${prepSignals ? 'bowl' : 'no-bowl'}-${profile}`;
                        wav(join(output,'ecb',name+'.wav'),mixed.map(channel=>channel.subarray(start)),rate);
                        if (arrivalMode === 'guided' && prepSignals) {
                            wav(join(output,'ecb',name+'-bed.wav'),bed,rate);
                            if (profile === 'before') {
                                wav(join(output,'ecb',name+'-outgoing.wav'),outgoing.map(c=>c.map(x=>x*.35)),rate);
                                wav(join(output,'ecb',name+'-incoming.wav'),incoming.map(c=>c.map(x=>x*.35)),rate);
                            }
                        }
                    }
                }
            }
            console.log(id, rate, rows.length);
        }
    }
    assert(rows.some(row => row.id === representative[0]) && rows.some(row => row.id === representative[1]));
    await writeFile(join(output,'ECB_CONTINUITY.json'),JSON.stringify({ source:'Sealed checked renderer and AuthoredMix. Verified Chromium-decoded bowl. No control ramps or narration overlap in the measurement window.', rows },null,2)+'\n');
} finally {
    await vite.close();
}
