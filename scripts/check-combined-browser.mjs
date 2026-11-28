import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import { createRenderer } from '../src/audio/acoustic/r21/vendor/engine/r2/validation/r2_core.mjs';

async function captureCombined({ loader, id, rate, mode, options, levels, checkpoint, stopAt, control, fault, timed, seconds,
    playbackProfile, preRoll = Boolean(playbackProfile), controlAfter = 0, measureOnly = false, profileKernel = false }) {
    const context = new AudioContext({ sampleRate: rate });
    const { loadAuthoredAssets, loadSealedAsset } = await import(new URL(loader, location.href));
    const { compileAuthored, authoredWorkletUrl, preloadAuthoredMix } = await loadAuthoredAssets();
    const { launch, scoreText } = compileAuthored(id, rate, options, levels.bed, 1);
    const program = await loadSealedAsset(id, rate);
    const score = JSON.parse(scoreText);
    const selection = { mode, levels, notes: true, chimes: true, preparation: { tuning: 'quiet', space: 'room' },
        ...(playbackProfile ? { playbackProfile } : {}) };
    let node, oscillatorClock, workerUrl;
    const originalFetch = globalThis.fetch;
    try {
        if (fault) globalThis.fetch = (url, init) => String(url).includes(fault.url) ?
            (fault.stall ? new Promise(() => {}) : Promise.resolve(new Response('broken optional asset', { status: fault.status ?? 200 }))) :
            originalFetch(url, init);
        const { mix, missing } = await preloadAuthoredMix(context, score, selection);
        globalThis.fetch = originalFetch;
        const loaded = mix.assets.map(asset => ({
            id: asset.id, frames: asset.left.length, channels: asset.right ? 2 : 1,
        }));
        let speechReference;
        if (playbackProfile && options.guidance !== 'off' && !fault && !measureOnly) {
            const asset = await originalFetch(new URL('audio/voice/suite.body.face.v2.mp3', location.href));
            const body = await context.decodeAudioData(await asset.arrayBuffer());
            speechReference = body.getChannelData(0);
        }
        const decodedBytes = loaded.reduce((total, asset) => total + asset.frames * asset.channels * 4, 0);
        const inspect = seconds < 30 && !measureOnly;
        const firstOffsets = {};
        for (const asset of mix.assets) firstOffsets[asset.id] = asset.left.findIndex(value => value !== 0);
        const begin = performance.now();
        let clock;
        if (timed) {
            clock = new SharedArrayBuffer(8);
            workerUrl = URL.createObjectURL(new Blob([`
                onmessage=({data})=>{
                    const slot=new BigInt64Array(data), start=performance.now();
                    postMessage('ready');
                    while(true) Atomics.store(slot,0,BigInt(Math.floor((performance.now()-start)*1000)));
                };
            `], { type: 'text/javascript' }));
            oscillatorClock = new Worker(workerUrl);
            await new Promise((resolve, reject) => {
                const deadline = setTimeout(() => reject(new Error('Combined timing clock did not initialize')), 3000);
                oscillatorClock.onmessage = () => { clearTimeout(deadline); resolve(); };
                oscillatorClock.postMessage(clock);
            });
        }
        await context.audioWorklet.addModule(authoredWorkletUrl);
        await context.resume();
        node = new AudioWorkletNode(context, 'breathward-authored-r21-v1', { numberOfInputs: 0, outputChannelCount: [2] });
        const master = context.createGain();
        node.connect(master).connect(context.destination);
        const notices = [];
        const traces = [];
        let terminal, commanded = false, complete;
        const data = await new Promise((resolve, reject) => {
            let startTimer;
            const deadline = setTimeout(() => reject(new Error('Combined capture deadline')), (seconds + 25) * 1000);
            const fail = message => { clearTimeout(deadline); clearTimeout(startTimer); reject(new Error(message)); };
            node.onprocessorerror = () => fail('Combined processor failed');
            node.port.onmessage = ({ data }) => {
                if (data.type === 'fault') fail(data.error);
                if (data.type === 'trace') traces.push(data.entry);
                if (data.type === 'terminal') terminal = data;
                if (data.type === 'state') {
                    notices.push([data.status, data.position.frame]);
                    if (data.status === 'ready') {
                        // Let Chromium pull the connected silent graph before starting a measured transport.
                        if (preRoll) startTimer = setTimeout(() => node.port.postMessage({ type: 'start' }), 175);
                        else node.port.postMessage({ type: 'start' });
                    }
                }
                if (data.type === 'progress' && !commanded && control &&
                    data.position.frame >= (checkpoint?.frame ?? 0) + controlAfter * rate) {
                    commanded = true;
                    node.port.postMessage(control === 'muteVoice' ? { type: 'levels', levels: { ...levels, voice: 0 } } : { type: control });
                }
                if (data.type === 'progress' && !inspect) globalThis.combinedMeasure =
                    { rate, frame: data.position.frame, stage: data.position.stage.role };
                if (data.type === 'frozen') {
                    notices.push([data.reason === 'pause' ? 'paused' : 'interrupted', data.position.frame]);
                    node.port.postMessage({ type: 'resume' });
                }
                if (data.type === 'capture') {
                    clearTimeout(deadline);
                    complete = performance.now();
                    resolve(data);
                }
            };
            node.port.postMessage({ type: 'prepare', launch, scoreText, program, mix,
                capture: { checkpoint, length: inspect || measureOnly ? Math.ceil(seconds * rate) : 1,
                    buses: inspect, audit: !inspect && !measureOnly, timingClock: clock, timingOnly: measureOnly,
                    profileKernel, stopFrame: stopAt, auditionFromCheckpoint: Boolean(playbackProfile && checkpoint) } },
            mix.assets.flatMap(asset => asset.right ? [asset.left.buffer, asset.right.buffer] : [asset.left.buffer]));
        });
        oscillatorClock?.terminate();
        oscillatorClock = undefined;
        const { raw, output, buses, timings, kernelTimings, ...counters } = data;
        const describe = samples => {
            const stats = [...samples.slice(10)].sort((a, b) => a - b);
            return {
                count: stats.length, zero: stats.filter(x => x === 0).length, max: stats.at(-1),
                p95: stats[Math.ceil(stats.length * .95) - 1], p99: stats[Math.ceil(stats.length * .99) - 1],
                quantum: 1000 * counters.quantum / rate, startup: [...samples.slice(0, 10)],
            };
        };
        const timing = timed ? describe(timings) : undefined;
        const breakdown = kernelTimings ? { kernel: describe(kernelTimings),
            other: describe(timings.map((whole, i) => whole - kernelTimings[i])) } : undefined;
        const result = { ...counters, loaded, missing, decodedBytes, firstOffsets, timing, breakdown, elapsedSeconds: (complete - begin) / 1000,
            terminal: [terminal.outcome, terminal.position.frame], notices, traces };
        if (!inspect) return result;
        const encode = samples => {
            const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
            let data = '';
            for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return btoa(data);
        };
        const peaks = [], first = [], last = [];
        let nonfinite = 0;
        for (const samples of [...buses, ...output]) {
            let peak = 0, onset = -1, final = -1;
            for (let i = 0; i < samples.length; i++) {
                const value = samples[i];
                if (!Number.isFinite(value)) nonfinite++;
                peak = Math.max(peak, Math.abs(value));
                if (value !== 0) {
                    if (onset < 0) onset = i + data.startFrame;
                    final = i + data.startFrame;
                }
            }
            peaks.push(peak);
            first.push(onset);
            last.push(final);
        }
        const [voiceL, voiceR, noteL, noteR, signalL, signalR, bedL, bedR, bedGain] = buses;
        let minimumBedGain = 1, stereoError = 0, sumError = 0, signalStereo = 0, firstDucked = -1, lastDucked = -1;
        const state = Object.fromEntries(notices);
        const fadeLength = terminal.position.frame - state.stopping;
        const interleaved = new Float32Array(output[0].length * 2);
        for (let i = 0; i < output[0].length; i++) {
            const frame = i + data.startFrame;
            minimumBedGain = Math.min(minimumBedGain, bedGain[i]);
            if (bedGain[i] < levels.bed - 1e-7) {
                if (firstDucked < 0) firstDucked = frame;
                lastDucked = frame;
            }
            signalStereo = Math.max(signalStereo, Math.abs(signalL[i] - signalR[i]));
            stereoError = Math.max(stereoError, Math.abs(bedL[i] - raw[0][i] * bedGain[i]), Math.abs(bedR[i] - raw[1][i] * bedGain[i]));
            let gain = 1;
            if (frame >= state.stopping) gain = fadeLength < 2 ? 0 : .5 + .5 * Math.cos(Math.PI * (frame - state.stopping) / (fadeLength - 1));
            else if (frame >= state.pausing && frame < state.paused) gain = 1 - (frame - state.pausing) / (state.paused - state.pausing - 1);
            else if (frame >= state.resuming && frame < state.resuming + Math.round(rate * .08))
                gain = (frame - state.resuming) / (Math.round(rate * .08) - 1);
            sumError = Math.max(sumError, Math.abs(output[0][i] - (voiceL[i] + noteL[i] + signalL[i] + bedL[i]) * gain),
                Math.abs(output[1][i] - (voiceR[i] + noteR[i] + signalR[i] + bedR[i]) * gain));
            interleaved[i * 2] = output[0][i];
            interleaved[i * 2 + 1] = output[1][i];
        }
        let speechAudit;
        if (speechReference) {
            let peak = 0, error = 0, boundaryChange = 0;
            for (const x of speechReference) peak = Math.max(peak, Math.abs(x));
            const scale = Math.min(1, .18 / peak);
            const firstSpeechIndex = 4 * rate + Math.round(.2 * rate);
            const candidate = playbackProfile.includes('.audible-entry/');
            const a = Math.round(.045 * rate), b = Math.round(.135 * rate), c = Math.round(5.24 * rate);
            if (options.guidance !== 'off' && !fault && !control) for (let i = 0; i < speechReference.length; i++) {
                const dry = Math.fround(speechReference[i] * scale);
                let shaped = dry;
                if (candidate && i < b)
                    shaped *= 1 - .16 * (1 + Math.cos(Math.PI * Math.max(0, i - a) / (b - a)));
                if (candidate && i > c)
                    shaped *= 1 - .16 * (1 - Math.cos(Math.PI * (i - c) / (speechReference.length - 1 - c)));
                const played = voiceL[firstSpeechIndex + i];
                error = Math.max(error, Math.abs(played - Math.fround(shaped) * levels.voice));
                if (i < b || i > c)
                    boundaryChange = Math.max(boundaryChange, Math.abs(played - dry * levels.voice));
            }
            const rms = (left, right, from, length, gain = 1) => {
                let sum = 0;
                for (let i = from; i < from + length; i++) sum += (left[i] ** 2 + right[i] ** 2) / 2;
                return 10 * Math.log10(sum * gain ** 2 / length);
            };
            const audible = firstSpeechIndex + Math.round(.050 * rate);
            const onset = [100, 400].map(ms => {
                const n = Math.round(rate * ms / 1000);
                const bed = rms(raw[0], raw[1], audible, n, levels.bed);
                const voice = rms(voiceL, voiceR, audible, n);
                const prior = rms(output[0], output[1], firstSpeechIndex - n, n);
                const combined = rms(output[0], output[1], audible, n);
                return { ms, prior, bed, voice, combined, rise: combined - prior, speechToBed: voice - bed };
            });
            const window = Math.round(rate * .4);
            speechAudit = { error, boundaryChange, onset, speechFrames: speechReference.length,
                firstSourceNonzero: speechReference.findIndex(x => x !== 0), lastSourceNonzero: speechReference.findLastIndex(x => x !== 0),
                beforeRmsDbfs: rms(output[0], output[1], firstSpeechIndex - window, window),
                firstSpeechRmsDbfs: rms(output[0], output[1], firstSpeechIndex, window) };
        }
        return { ...result, peaks, first, last, nonfinite, minimumBedGain, firstDucked, lastDucked, stereoError, signalStereo, sumError, speechAudit,
            final: [output[0].at(-1), output[1].at(-1)], pcm: encode(interleaved),
            raw: raw.map(encode) };
    } finally {
        globalThis.fetch = originalFetch;
        node?.port.close();
        node?.disconnect();
        oscillatorClock?.terminate();
        if (workerUrl) URL.revokeObjectURL(workerUrl);
        await context.close();
    }
}

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const withinQuantum = timing => timing.p95 <= timing.quantum * .5 &&
    timing.p99 <= timing.quantum * .75 && timing.zero < timing.count * .02;

function trackMixResources() {
    const Context = AudioContext, NativeNode = AudioWorkletNode;
    const stats = globalThis.mixResources = { contexts: 0, created: 0, released: 0, active: 0, maxActive: 0,
        allocation: [], transfers: [], voiceLevel: null };
    globalThis.AudioContext = class extends Context {
        constructor(options) { super(options); stats.contexts++; }
    };
    globalThis.AudioWorkletNode = class extends NativeNode {
        constructor(context, name, options) {
            super(context, name, options);
            if (name !== 'breathward-authored-r21-v1') return;
            stats.created++;
            stats.maxActive = Math.max(stats.maxActive, ++stats.active);
            const port = this.port, post = port.postMessage.bind(port), close = port.close.bind(port);
            port.postMessage = (message, transfer = []) => {
                if (message.type === 'levels') stats.voiceLevel = message.levels.voice;
                if (message.type !== 'prepare' || !message.mix) return post(message, transfer);
                stats.allocation.push(transfer.reduce((count, buffer) => count + buffer.byteLength, 0));
                post(message, transfer);
                stats.transfers.push(transfer.every(buffer => buffer.byteLength === 0));
            };
            port.close = () => { stats.released++; stats.active--; close(); };
        }
    };
}

function auditAppStartup(rate) {
    const Audio = globalThis.AudioContext, Worklet = globalThis.AudioWorkletNode;
    globalThis.startupCaptures = [];
    globalThis.AudioContext = class extends Audio {
        constructor(options) { super({ ...options, sampleRate: rate }); }
    };
    globalThis.AudioWorkletNode = class extends Worklet {
        constructor(context, name, options) {
            super(context, name, options);
            if (name !== 'breathward-authored-r21-v1') return;
            const port = this.port, post = port.postMessage.bind(port), close = port.close.bind(port);
            port.postMessage = (message, transfer) => post(message.type === 'prepare' ?
                { ...message, capture: { length: 1, timingOnly: true } } : message, transfer);
            // Keep the QA capture port alive through the app's synchronous terminal cleanup.
            let closed = false, captured = false;
            port.close = () => {
                closed = true;
                if (captured) close();
                else setTimeout(close, 1000);
            };
            port.addEventListener('message', ({ data }) => {
                if (data.type !== 'capture') return;
                captured = true;
                const { rate, startFrame, processed, gaps, firstGap, quantum } = data;
                globalThis.startupCaptures.push({ rate, startFrame, processed, gaps, firstGap, quantum });
                if (closed) close();
            });
        }
    };
}

export async function checkCombinedBrowser({ scratch, root, qa, preview, cdp, evaluate, call, navigate, eventually,
    result, sustained, complete, timingOnly, appOnly, narrate }) {
    const loader = 'assets/' + (await readdir(join(scratch, 'qa/assets'))).find(file => /^_virtual_r21-preview-assets-.*\.js$/.test(file));
    const registry = join(root, 'src/audio/acoustic/r21/registry');
    const id = complete ? 'living-substrate.warmth-returns' : 'settle-into-support';
    const { programs } = await read(join(registry, 'programs.json'));
    const reference = await read(join(root, 'src/test/fixtures/phase-5b-r21-reference.json'));
    const windows = await read(join(scratch, '../phase-5c/generated/native-reference.json'));
    const levels = { bed: 1, voice: 1, note: 1, signal: 1 };
    const options = { breath: '5-5', guidance: 'guided', intent: 'neutral', chime: true, note: true,
        ...(complete ? { register: 'plain' } : {}) };
    const ffmpeg = process.env.BBW_FFMPEG ?? join(scratch, '../phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
    result.combined = [];
    let auditionTimingFailed = false;
    if (!appOnly) await navigate(qa.url);
    const requestedRate = sustained ? process.env.BBW_SUSTAIN_RATE : narrate ? process.env.BBW_NARRATION_RATE : undefined;
    const rates = requestedRate ? [Number(requestedRate)] : [44100, 48000];
    for (const rate of appOnly ? [] : rates) {
        const launches = await read(join(registry, `launches-${rate}.json`));
        const programFor = name => launches[programs.find(item => item.id === name).rates[rate].programSha256];
        const program = programFor(id);
        const base = { loader, id, rate, mode: 'preparation', options, levels };
        async function run(name, config) {
            console.log(JSON.stringify({ starting: name, rate, seconds: config.seconds }));
            const ticker = sustained ? setInterval(() => {
                void evaluate('globalThis.combinedMeasure').then(measure => console.log(JSON.stringify({ progress: name, ...measure }))).catch(() => {});
            }, 60000) : undefined;
            let captured;
            try { captured = await call(captureCombined, [{ ...base, ...config }], true); }
            finally { clearInterval(ticker); }
            const { pcm, raw, ...response } = captured;
            const row = { name, ...response };
            result.combined.push(row);
            if (!pcm) console.log(JSON.stringify({ ...row, traces: undefined }));
            assert.equal(response.rate, rate);
            assert.equal(response.gaps, 0);
            assert.equal(response.processed, response.terminal[1] - response.startFrame);
            if (pcm) {
                assert.equal(response.frames, response.processed);
                assert.equal(response.nonfinite, 0);
                assert(response.stereoError < 3e-7);
                assert(response.sumError < 3e-7, `Common gain error: ${response.sumError}`);
                assert.deepEqual(response.final, [0, 0]);
                const file = join(scratch, `combined-${name}-${rate}.f32le`);
                await writeFile(file, Buffer.from(pcm, 'base64'));
                const ebur = spawnSync(ffmpeg, ['-hide_banner', '-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', file,
                    '-af', 'ebur128=peak=true:framelog=info', '-f', 'null', '-'], { encoding: 'utf8' });
                assert.equal(ebur.status, 0, ebur.error?.message ?? ebur.stderr);
                const measured = /True peak:\s*Peak:\s*(-?(?:\d+(?:\.\d+)?|inf)) dBFS/.exec(ebur.stderr);
                assert(measured, ebur.stderr);
                row.truePeakDbtp = Number(measured[1]);
                assert(row.truePeakDbtp <= -3);
                const integrated = /Integrated loudness:\s*I:\s*(-?\d+(?:\.\d+)?) LUFS/.exec(ebur.stderr);
                if (integrated) row.integratedLufs = Number(integrated[1]);
                const loudness = [...ebur.stderr.matchAll(/t:\s*(\d+(?:\.\d+)?)\s+TARGET:.*?S:\s*(-?\d+(?:\.\d+)?)\s+I:/g)];
                if (row.speechAudit) {
                    const at = seconds => Number(loudness.find(([_, t]) => Math.abs(Number(t) - seconds) < .015)?.[2]);
                    row.precedingShortTermLufs = at(4.19998);
                    row.entryShortTermLufs = at(7.19998);
                }
                const [left, right] = raw.map(bytes => Buffer.from(bytes, 'base64'));
                const expected = [new Float32Array(left.length / 4), new Float32Array(right.length / 4)];
                createRenderer(JSON.parse(programFor(config.id ?? id).program_json), 'integrated', config.checkpoint)(...expected);
                row.rawError = Math.max(...[left, right].map((ear, ch) =>
                    expected[ch].reduce((error, value, i) => Math.max(error, Math.abs(value - ear.readFloatLE(i * 4))), 0)));
                assert(row.rawError <= 3e-7);
            }
            if (pcm) console.log(JSON.stringify({ ...row, traces: undefined }));
            return row;
        }
        if (sustained) {
            const requested = complete ? program.frames / rate : Number(process.env.BBW_SUSTAIN_SECONDS ?? 900);
            const repetitions = complete ? 1 : Number(process.env.BBW_SUSTAIN_REPEATS ?? 2);
            assert([44100, 48000].includes(rate) && Number.isInteger(requested) && requested >= 30 &&
                Number.isInteger(repetitions) && repetitions >= 1);
            for (let i = 1; i <= repetitions; i++) {
                const stopAt = complete ? undefined : rate * requested;
                const row = await run(`realtime-${i}`, { seconds: requested + 5, stopAt });
                assert(row.processed >= rate * requested);
                assert(row.loaded.length >= 7 && row.missing.length === 0);
                assert(row.elapsedSeconds >= requested * .99);
                assert.equal(row.audit.nonfinite, 0);
                assert.equal(row.audit.protectedSupplementalPeak, 0);
                assert.equal(row.audit.protectedGainDeviation, 0);
                if (requested >= 555) assert.equal(row.audit.protectedFrames, rate * 90);
                if (complete) assert.deepEqual(row.terminal, ['completed', program.frames]);
            }
            continue;
        }
        if (narrate) {
            const requested = process.env.BBW_NARRATION_CASES?.split(',') ?? [];
            const includes = name => !requested.length || requested.includes(name);
            async function audition(name, config) {
                for (let attempt = 1; attempt <= 3; attempt++) {
                    const label = attempt === 1 ? name : `${name}-repeat-${attempt - 1}`;
                    let row;
                    try { row = await run(label, config); }
                    catch (error) {
                        row = result.combined.at(-1);
                        if (row?.name !== label || !row.gaps) throw error;
                        row.rejected = 'browser graph discontinuity';
                    }
                    if (!row.rejected && row.timing && !withinQuantum(row.timing)) {
                        if (config.measureOnly) row.rejected = 'callback timing or shared-clock quality outside acceptance';
                        else {
                            // Preserve the PCM trace and verify callback timing independently of per-bus copying.
                            row.timingRejected = 'instrumented callback timing or shared-clock quality outside acceptance';
                            await audition(name + '-timing-only', { ...config, measureOnly: true });
                        }
                    }
                    if (!row.rejected) return row;
                    console.log(JSON.stringify({ rejected: label, rate, reason: row.rejected }));
                    await delay(1250);
                }
                if (config.measureOnly) {
                    auditionTimingFailed = true;
                    return;
                }
                throw new Error(`No accepted desktop capture for ${name} at ${rate} Hz.`);
            }
            const candidate = process.env.BBW_NARRATION_PROFILE === 'audible-entry';
            const playbackProfile = candidate ? 'bbw.narration-playback.audible-entry/1.0.0' : 'bbw.narration-playback.gentle/1.0.0';
            const stable = reference[rate].cases.find(item => item.label === 'stable Threshold').checkpoint;
            const returning = reference[rate].cases.find(item => item.label === 'late Focus 21 dwell').checkpoint;
            const transition = reference[rate].cases.find(item => item.label === 'directed 15 to 21 transition').checkpoint;
            const sealed = programFor('maps-and-margins');
            const destinationFrame = 2300 * rate;
            const cache = join(scratch, `narration-dwell-checkpoint-${rate}.json`);
            let dwell = await read(cache).catch(() => undefined);
            if ((includes('extended-dwell-high-bed') || requested.some(name => ['bed-reference', 'profile-dense', 'startup-unsettled'].includes(name))) &&
                (dwell?.program_sha256 !== sealed.program_sha256 || dwell.frame !== destinationFrame)) {
                const warming = createCheckedRenderer(await verifyLaunch(sealed), 'integrated', transition);
                const l = new Float32Array(4096), r = new Float32Array(4096);
                for (let frame = transition.frame; frame < destinationFrame;) {
                    const n = Math.min(destinationFrame - frame, l.length);
                    warming(l.subarray(0, n), r.subarray(0, n));
                    frame += n;
                }
                dwell = warming.checkpoint(sealed.program_sha256);
                await writeFile(cache, JSON.stringify(dwell));
            }
            if (requested.includes('profile-dense')) {
                const common = { id: 'maps-and-margins', seconds: 12, preRoll: true, measureOnly: true, timed: true };
                const cases = [
                    ['dense-bed', dwell, false, false],
                    ['dense-voice', dwell, true, false],
                    ['dense-voice-kernel', dwell, true, true],
                    ['return-kernel', returning, true, true],
                ];
                for (const [name, checkpoint, voice, profileKernel] of cases) {
                    const config = { ...common, checkpoint, stopAt: checkpoint.frame + 7 * rate, profileKernel,
                        mode: voice ? 'fixture' : 'preparation', playbackProfile: voice ? playbackProfile : undefined,
                        options: voice ? options : { ...options, breath: 'natural', guidance: 'off', chime: false, note: false } };
                    await audition(name, config);
                    if (!profileKernel) await audition(name + '-repeat', config);
                }
                continue;
            }
            if (requested.includes('startup-unsettled')) {
                const config = { id: 'maps-and-margins', checkpoint: dwell, seconds: 6, stopAt: dwell.frame + rate, preRoll: false,
                    mode: 'fixture', playbackProfile, measureOnly: true, timed: true };
                await audition('startup-unsettled', config);
                continue;
            }
            if (requested.includes('bed-reference')) {
                await run('sealed-bed-only-dwell', { id: 'maps-and-margins', checkpoint: dwell, seconds: 15.5,
                    stopAt: dwell.frame + 11 * rate, mode: 'preparation', preRoll: true, measureOnly: true, timed: true,
                    options: { ...options, breath: 'natural', guidance: 'off', chime: false, note: false } });
                continue;
            }
            for (const entry of [
                { name: 'stable-low-bed', id: 'maps-and-margins', checkpoint: stable, bed: .35, voice: .55 },
                ...(candidate ? [{ name: 'stable-lower-voice', id: 'maps-and-margins', checkpoint: stable, bed: .35, voice: .38 }] : []),
                { name: 'extended-dwell-high-bed', id: 'maps-and-margins', checkpoint: dwell, bed: 1, voice: 1 },
                { name: 'reorientation', id: 'maps-and-margins', checkpoint: returning, bed: 1, voice: .55 },
            ].filter(entry => includes(entry.name))) {
                const { name, id, checkpoint, bed, voice } = entry;
                const row = await audition(name, { id, checkpoint, seconds: 15.5, stopAt: checkpoint.frame + 11 * rate,
                    mode: 'fixture', playbackProfile, levels: { ...levels, bed, voice },
                    options: id.startsWith('living-substrate.') ? { ...options, register: 'plain' } : options, timed: true });
                const start = checkpoint.frame + 4 * rate + Math.round(.2 * rate);
                // The complete spoken clip must precede Stop in the capture; compare before the common stop ramp.
                assert(row.speechAudit.error <= 3e-7 && row.loaded.length === 1 && row.missing.length === 0);
                assert.equal(row.first[0], start + row.speechAudit.firstSourceNonzero);
                assert.equal(row.last[0], start + row.speechAudit.lastSourceNonzero);
                assert.equal(row.firstDucked, start + (candidate ? Math.round(.05 * rate) : 0));
                if (candidate) assert(row.speechAudit.boundaryChange > .001);
                assert(row.lastDucked < checkpoint.frame + 11 * rate);
            }
            const low = { id: 'maps-and-margins', checkpoint: stable, seconds: 11, stopAt: stable.frame + 6 * rate, mode: 'fixture',
                playbackProfile, levels: { ...levels, bed: .35, voice: .55 } };
            if (includes('gentle-voice-off')) {
                const off = await audition('gentle-voice-off', { ...low, stopAt: stable.frame + Math.round(4.5 * rate),
                    options: { ...options, guidance: 'off' } });
                assert.equal(off.peaks[0], 0);
                assert.equal(off.firstDucked, -1);
            }
            if (includes('gentle-optional-missing')) {
                const missing = await audition('gentle-optional-missing', { ...low, stopAt: stable.frame + Math.round(4.5 * rate),
                    fault: { url: 'suite.body.face.v2.mp3', status: 404 } });
                assert.deepEqual(missing.missing, ['suite.body.face.v2']);
                assert.equal(missing.peaks[0], 0);
                assert.equal(missing.firstDucked, -1);
            }
            if (candidate && includes('muted-audible-entry')) {
                const muted = await audition('muted-audible-entry', { ...low, levels: { ...low.levels, voice: 0 },
                    stopAt: stable.frame + Math.round(4.5 * rate) });
                assert.equal(muted.peaks[0], 0);
                assert.equal(muted.firstDucked, -1);
            }
            if (includes('gentle-pause-voice')) {
                const paused = await audition('gentle-pause-voice', { ...low, control: 'pause', controlAfter: 4.4 });
                const positions = Object.fromEntries(paused.notices);
                assert.equal(positions.resuming, positions.paused);
                assert(paused.last[0] >= positions.pausing && paused.last[0] < positions.paused);
            }
            continue;
        }
        for (let i = 1; i <= 2; i++) {
            const row = await run(`overlap-${i}`, { mode: 'fixture', seconds: 12, stopAt: rate * 7, timed: true });
            assert.deepEqual(row.missing, []);
            assert.equal(row.loaded.length, 4);
            assert(row.peaks.slice(0, 8).every(x => x > 0));
            assert(row.first[0] === row.firstOffsets['suite.ecb.familiar.v2']);
            assert(row.first[2] === row.firstOffsets['felt.inhale']);
            assert(row.first[4] === row.firstOffsets['signals.bowl-short.1']);
            assert.equal(row.signalStereo, 0); // Both supplied files tested here are dual mono.
            assert(row.last[2] > 5 * rate && row.last[4] > 5 * rate);
            assert(Math.abs(row.minimumBedGain - 10 ** (-3 / 20)) < 1e-6);
            assert.equal(row.terminal[1] - Object.fromEntries(row.notices).stopping, 4 * rate);
        }
        if (timingOnly) {
            const quiet = reference[rate].cases.find(item => item.label === 'protected entry').checkpoint;
            await run('protected-timing', { id: 'maps-and-margins', checkpoint: quiet, seconds: 6, stopAt: quiet.frame + rate, timed: true });
            const transition = windows.find(item => item.rate === rate && item.name === 'transition') ??
                windows.find(item => item.rate === rate && item.name === 'return');
            await run('return-or-transition-timing', { id: transition.id, checkpoint: transition.checkpoint, seconds: 8,
                stopAt: transition.checkpoint.frame + rate * 3, timed: true, options: { ...options, register: 'plain' } });
            continue;
        }
        const voiceOff = await run('voice-off', { mode: 'fixture', seconds: 6, stopAt: rate, options: { ...options, guidance: 'off' } });
        assert.equal(voiceOff.minimumBedGain, 1);
        assert.equal(voiceOff.peaks[0], 0);
        const fault = { url: 'suite.ecb.familiar.v2.mp3' };
        const missing = await run('bad-voice', { mode: 'fixture', seconds: 6, stopAt: rate, fault });
        assert.deepEqual(missing.missing, ['suite.ecb.familiar.v2']);
        assert.equal(missing.minimumBedGain, 1);
        assert.equal(missing.peaks[0], 0);
        const delayed = await run('slow-voice', { mode: 'fixture', seconds: 6, stopAt: rate, fault: { ...fault, stall: true } });
        assert.deepEqual(delayed.missing, ['suite.ecb.familiar.v2']);
        assert.equal(delayed.minimumBedGain, 1);
        assert.equal(delayed.peaks[0], 0);
        const muted = await run('live-voice-mute', { mode: 'fixture', seconds: 7, stopAt: rate * 2, control: 'muteVoice' });
        assert(muted.last[0] > rate * .25 && muted.last[0] < rate * .5);
        assert(muted.last[2] > rate * .8 && muted.last[4] > rate * 2);
        assert(muted.lastDucked < rate);
        const paused = await run('pause-voice', { mode: 'fixture', seconds: 7, stopAt: rate * 2, control: 'pause' });
        const positions = Object.fromEntries(paused.notices);
        assert.equal(positions.paused - positions.pausing, Math.round(rate * .08));
        assert.equal(positions.resuming, positions.paused);
        assert(paused.last[0] < positions.paused);
        const interrupted = await run('interrupt-voice', { mode: 'fixture', seconds: 7, stopAt: rate * 2, control: 'interrupt' });
        const interruption = Object.fromEntries(interrupted.notices);
        assert.equal(interruption.resuming, interruption.interrupted);
        assert(interrupted.last[0] < interruption.interrupted && interrupted.lastDucked < interruption.interrupted);
        const normal = createCheckedRenderer(await verifyLaunch(program), 'integrated');
        const scratchLeft = new Float32Array(4096), scratchRight = new Float32Array(4096);
        let frame = 0;
        function warm(to) {
            while (frame < to) {
                const count = Math.min(to - frame, scratchLeft.length);
                normal(scratchLeft.subarray(0, count), scratchRight.subarray(0, count));
                frame += count;
            }
            return normal.checkpoint(program.program_sha256);
        }
        const chime = await run('scored-chime', { checkpoint: warm(120 * rate - 512), seconds: 10, stopAt: 125 * rate });
        assert.deepEqual(chime.missing, []);
        assert.equal(chime.first[4], 120 * rate + chime.firstOffsets['signals.bowl-short.1']);
        assert(chime.last[4] < 126 * rate);
        assert.equal(chime.peaks[0], 0);
        const voice = await run('scored-body', { checkpoint: warm(145 * rate - 512), seconds: 12, stopAt: 152 * rate });
        assert.equal(voice.first[0], 145 * rate + voice.firstOffsets['suite.body.face.v2']);
        assert.equal(voice.firstDucked, 145 * rate);
        assert(voice.lastDucked < 155 * rate && voice.lastDucked >= 151 * rate);
        const natural = await run('scored-natural', { checkpoint: warm(155 * rate - 512), seconds: 11,
            stopAt: Math.round(161 * rate), control: 'natural' });
        const cancellation = natural.traces.find(item => item.type === 'cancel-bus' && item.reason === 'natural');
        assert.equal(natural.first[2], 155 * rate + natural.firstOffsets['felt.inhale']);
        assert(natural.last[2] >= cancellation.frame && natural.last[2] < cancellation.frame + Math.round(.025 * rate));
        assert(natural.traces.some(item => item.id?.endsWith('-exhale.note') && item.disposition === 'cancelled'));
        const hold = await run('scored-hold', { checkpoint: warm(157 * rate - 512), seconds: 6, stopAt: 158 * rate,
            options: { ...options, breath: '4-4-6' } });
        assert.deepEqual(hold.missing, []);
        assert.equal(hold.first[2], 157 * rate + hold.firstOffsets['felt.hold-in']);
        assert(hold.last[2] < 157 * rate + Math.round(1.2 * rate));
        const protectedEntry = reference[rate].cases.find(item => item.label === 'protected entry').checkpoint;
        const protectedExit = reference[rate].cases.find(item => item.label === 'protected exit').checkpoint;
        for (const [name, checkpoint] of [['protected-entry', protectedEntry], ['protected-exit', protectedExit]]) {
            assert.equal(checkpoint.program_sha256, programFor('maps-and-margins').program_sha256);
            const quiet = await run(name, { id: 'maps-and-margins', checkpoint, seconds: 6, stopAt: checkpoint.frame + rate, timed: true });
            assert.deepEqual(quiet.peaks.slice(0, 6), [0, 0, 0, 0, 0, 0]);
            assert.equal(quiet.minimumBedGain, 1);
            assert(quiet.peaks[6] > 0 && quiet.peaks[7] > 0);
            const carrierL = new Float32Array(quiet.frames), carrierR = new Float32Array(quiet.frames);
            createRenderer(JSON.parse(programFor('maps-and-margins').program_json), 'integrated', checkpoint)(carrierL, carrierR, true);
            const protectedA = Math.max(0, 465 * rate - quiet.startFrame), protectedB = Math.min(quiet.frames, 555 * rate - quiet.startFrame);
            for (let i = protectedA; i < protectedB; i++) assert(carrierL[i] === 0 && carrierR[i] === 0);
        }
        const terminal = windows.find(item => item.rate === rate && item.end);
        const finish = await run('terminal-stop', { id: terminal.id, checkpoint: terminal.checkpoint,
            seconds: 1, stopAt: terminal.checkpoint.frame, options: { ...options, register: 'plain' } });
        assert.deepEqual(finish.terminal, ['ended-early', programFor(terminal.id).frames]);
    }
    if (appOnly && process.env.BBW_AUDITION_APP_STARTUP === '1') {
        result.appStartup = [];
        for (const rate of [44100, 48000]) {
            const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${auditAppStartup})(${rate})` });
            await navigate(qa.url + '?startupRate=' + rate + '#meditate');
            const section = "document.querySelector('#authored-transport-title')?.closest('section')";
            const press = label => evaluate(`[...${section}.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}).click(); true`, true);
            const status = label => eventually(() => evaluate(`[...(${section}?.querySelectorAll('[role=status]') ?? [])].some(x=>x.textContent===${JSON.stringify(label)})`));
            await eventually(() => evaluate(`Boolean(${section})`));
            for (let run = 1; run <= 2; run++) {
                await press('Start');
                await status('playing');
                await eventually(() => evaluate(`${section}.querySelector('[aria-label="Authored elapsed and planned"]').textContent.startsWith('0:01')`));
                await press('Stop');
                await status('ended early');
                await eventually(() => evaluate(`startupCaptures.length === ${run}`));
                const capture = await evaluate('startupCaptures.at(-1)');
                console.log(JSON.stringify({ ordinaryLaunch: run, ...capture }));
                assert.equal(capture.rate, rate);
                assert.equal(capture.startFrame, 0);
                result.appStartup.push({ run, ...capture });
            }
            await cdp.send('Page.removeScriptToEvaluateOnNewDocument', script);
        }
        if (result.appStartup.some(row => row.gaps)) throw new Error('Ordinary authored startup had a graph discontinuity.');
        return;
    }
    if (sustained) result.sustainedPass = true;
    else if (!appOnly) result.performancePass = !auditionTimingFailed && result.combined.filter(row => row.timing && !row.rejected && !row.timingRejected)
        .every(({ timing }) => withinQuantum(timing));
    if (!sustained && !timingOnly && !narrate) {
        const tracker = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${trackMixResources})()` });
        await navigate(preview.url + '#meditate');
        await eventually(() => evaluate("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')"), 25000);
        await cdp.send('Page.reload');
        await eventually(() => evaluate("navigator.serviceWorker.controller!==null && !!document.querySelector('#authored-transport-title')"));
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        const origin = await evaluate('performance.timeOrigin');
        await cdp.send('Page.reload');
        await eventually(() => evaluate(`performance.timeOrigin !== ${origin} && !!document.querySelector('#authored-transport-title')`).catch(() => false));
        const section = "document.querySelector('#authored-transport-title').closest('section')";
        const press = caption => evaluate(`[...${section}.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(caption)}).click(); true`, true);
        const status = label => eventually(() => evaluate(`[...${section}.querySelectorAll('[role=status]')].some(x=>x.textContent===${JSON.stringify(label)})`));
        for (let i = 0; i < 2; i++) {
            await press('Play 21-second mix check');
            await status('playing');
            assert.equal(await evaluate(`${section}.textContent.includes('Some preparation audio is unavailable')`), false);
            if (i === 0) {
                await evaluate(`(() => {
                    const label = [...${section}.querySelectorAll('label')].find(x => x.textContent.trim() === 'Voice');
                    const slider = label.querySelector('input[type=range]');
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '0.42');
                    slider.dispatchEvent(new Event('input', { bubbles: true }));
                })()`);
                await eventually(() => evaluate('mixResources.voiceLevel === 0.42'));
                await press('Pause');
                await status('paused');
                await press('Resume');
                await status('playing');
                await press('Stop');
                await status('ended early');
            } else {
                await eventually(() => evaluate(`${section}.textContent.includes('Mix check finished.')`), 25000);
            }
        }
        await evaluate(`${section}.querySelector('details:last-of-type').open = true`);
        await evaluate(`(() => {
            const select = [...${section}.querySelectorAll('select')].find(s=>s.parentElement.textContent.includes('Entrance treatment'));
            select.value = 'bbw.narration-playback.audible-entry/1.0.0';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await press('Play narration entrance check');
        await status('playing');
        assert.equal(await evaluate(`${section}.textContent.includes('Some preparation audio is unavailable')`), false);
        await eventually(() => evaluate(`${section}.querySelector('[aria-label="Authored elapsed and planned"]').textContent.startsWith('0:06')`), 8000);
        await press('Stop');
        await status('ended early');
        assert.equal(await evaluate("indexedDB.databases().then(dbs=>dbs.some(db=>db.name==='breathwork-buddy-authored-evaluation-v1'))"), false);
        const ownership = await evaluate('mixResources');
        assert.deepEqual([ownership.contexts, ownership.created, ownership.released, ownership.active, ownership.maxActive], [1, 3, 3, 0, 1]);
        assert.deepEqual(ownership.transfers, [true, true, true]);
        assert(ownership.allocation[0] > 0 && ownership.allocation[0] === ownership.allocation[1]);
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument', tracker);
        result.combinedApp = { freshInstall: true, offlineCachedAudio: true, repeatedPlayback: true, pauseResume: true,
            savedFixture: false, audibleEntryOffline: true, ownership };
    }
}
