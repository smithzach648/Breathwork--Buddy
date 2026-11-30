import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkLivingNative } from './check-living-native.mjs';
import { checkCollectionStarts } from './check-collections-browser.mjs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import { createRenderer } from '../src/audio/acoustic/r21/vendor/engine/r2/validation/r2_core.mjs';
import { checkRevisedStarts } from './check-revised-browser.mjs';
import { checkRevisedNative } from './check-revised-native.mjs';
import { checkIndependentLifecycle } from './check-independent-lifecycle.mjs';

async function captureCombined({ loader, id, rate, mode, options, levels, checkpoint, stopAt, control, fault, timed, seconds,
    playbackProfile, preRoll = Boolean(playbackProfile), controlAfter = 0, measureOnly = false, profileKernel = false, independent, connectOnReady = false, independentVoiceFixture, startupTopology, installFollowupControl, realElder = false, auditLevelsAt = [], revised, revisedFixture, sessionStart, introductionCheckpoint, masterLevel = 1, omitAsset, strikeFixture, actualStrikes }) {
    const context = new AudioContext({ sampleRate: rate });
    const { loadAuthoredAssets, loadSealedAsset } = await import(new URL(loader, location.href));
    const { compileAuthored, authoredWorkletUrl, preloadAuthoredMix, bindIndependent, independentDefaults,
        independentBase, independentMix, bindRevised } = await loadAuthoredAssets();
    const choices = independent ? { ...independentDefaults(options.breath, id.startsWith('living-substrate.') ? 'living-substrate' : 'focus-practice'), ...independent } : undefined;
    const { launch, scoreText } = compileAuthored(id, rate, choices ? independentBase(choices) : options, levels.bed, masterLevel);
    const program = await loadSealedAsset(id, rate);
    const sealedScore = JSON.parse(scoreText);
    const projected = choices ? await bindIndependent(launch, sealedScore, choices) : undefined;
    const revisedBound = revised ? await bindRevised(launch,projected.score,projected.descriptor,revised) : undefined;
    const score = revisedBound?.score ?? projected?.score ?? sealedScore;
    const selection = choices ? independentMix(choices, levels) : { mode, levels, notes: true, chimes: true, preparation: { tuning: 'quiet', space: 'room' },
        ...(playbackProfile ? { playbackProfile } : {}) };
    let node, oscillatorClock, workerUrl;
    const originalFetch = globalThis.fetch;
    try {
        if (fault) globalThis.fetch = (url, init) => String(url).includes(fault.url) ?
            (fault.stall ? new Promise(() => {}) : Promise.resolve(new Response('broken optional asset', { status: fault.status ?? 200 }))) :
            originalFetch(url, init);
        const preloadBegan = performance.now();
        const { mix, missing, loadedElder } = await preloadAuthoredMix(context, score, selection, undefined,
            realElder ? { launch, independent: projected.descriptor, ...(revisedBound ? { revised: revisedBound } : {}) } : undefined,
            revisedBound?.retained);
        const preloadMs = performance.now() - preloadBegan;
        globalThis.fetch = originalFetch;
        if (omitAsset) {
            mix.assets=mix.assets.filter(asset=>asset.id!==omitAsset);
            missing.push(omitAsset);
        }
        if (strikeFixture) {
            // Diagnostic pulse only. It checks delivery and cancellation without substituting an audition sample.
            for (const key of [...missing].filter(id=>id.startsWith('felt.melodic.'))) {
                const frames = Math.round(rate * (key.endsWith('.onset') ? .7 : .581)), audible = frames;
                const peak = key.endsWith('.onset') ? .015 : .0075;
                const samples = Float32Array.from({ length:frames }, (_, i) => i >= audible - 1 ? 0 :
                    peak * Math.sin(Math.PI * i / (audible - 1)) ** 2 * Math.sin(Math.PI * i / 16));
                mix.assets.push({ id:key, left:samples });
                missing.splice(missing.indexOf(key), 1);
            }
        }
        const loaded = mix.assets.map(asset => ({
            id: asset.id, frames: asset.left.length, channels: asset.right ? 2 : 1,
        }));
        let speechReference;
        if (playbackProfile && options.guidance !== 'off' && !fault && !measureOnly) {
            const asset = await originalFetch(new URL('audio/voice/suite.body.face.v2.mp3', location.href));
            const body = await context.decodeAudioData(await asset.arrayBuffer());
            speechReference = body.getChannelData(0);
        }
        const decodedBytes = loaded.reduce((total, asset) => total + asset.frames * asset.channels * 4, 0) +
            (mix.elder?.assets.reduce((sum, asset) => sum + asset.left.byteLength, 0) ?? 0);
        const edition = mix.elder && JSON.parse(mix.elder.manifest);
        const elderAssets = mix.elder?.assets.map(clip => ({ key: clip.recordingKey, reservation: clip.reservationId,
            frames:clip.left.length, firstNonzero:clip.left.findIndex(x => x!==0),
            speech: edition.assets[clip.recordingKey].native[rate].speechIntervals })) ?? [];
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
        master.gain.value = masterLevel;
        const bed = startupTopology === 'ready-bed' || startupTopology === 'ready-app-graph' ? context.createGain() : undefined;
        const legacy = startupTopology === 'ready-app-graph' ? context.createGain() : undefined;
        const fallback = legacy ? context.createGain() : undefined;
        if (legacy) {
            context.createGain().connect(legacy);
            context.createGain().connect(legacy);
            legacy.connect(master);
            master.connect(fallback);
            fallback.connect(context.destination);
        } else master.connect(context.destination);
        if (!connectOnReady) node.connect(master);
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
                        if (legacy) {
                            legacy.gain.value = 0;
                            master.disconnect(fallback);
                            master.connect(context.destination);
                        }
                        if (connectOnReady) node.connect(bed ?? master);
                        bed?.connect(master);
                        // Let Chromium pull the connected silent graph before starting a measured transport.
                        if (preRoll) startTimer = setTimeout(() => node.port.postMessage({ type: 'start' }), 175);
                        else node.port.postMessage({ type: 'start' });
                    }
                }
                if (data.type === 'progress' && !commanded && control &&
                    data.position.frame >= (sessionStart ?? checkpoint?.frame ?? 0) + controlAfter * rate) {
                    commanded = true;
                    node.port.postMessage(control === 'muteVoice' || control === 'muteSignal' ?
                        { type: 'levels', levels: { ...levels, [control === 'muteVoice' ? 'voice' : 'signal']: 0 } } : { type: control });
                }
                if (data.type === 'progress' && installFollowupControl) {
                    const next = installFollowupControl.find(step => !step.sent &&
                        data.position.frame >= step.frame);
                    if (next) {
                        next.sent = data.position.frame;
                        node.port.postMessage(next.command);
                    }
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
            node.port.postMessage({ type: 'prepare', launch, scoreText, program, mix, ...(projected ? { independent: projected.descriptor } : {}),
                ...(revisedBound ? {revised:revisedBound.descriptor} : {}),
                capture: { checkpoint, length: inspect || measureOnly ? Math.ceil(seconds * rate) : 1,
                    buses: inspect, audit: !inspect && !measureOnly, timingClock: clock, timingOnly: measureOnly,
                    profileKernel, independentVoiceFixture,revisedFixture,sessionStart,introductionCheckpoint, stopFrame: stopAt, auditionFromCheckpoint: Boolean(playbackProfile && checkpoint) } },
            [...mix.assets.flatMap(asset => asset.right ? [asset.left.buffer, asset.right.buffer] : [asset.left.buffer]),
                ...(mix.elder?.assets.map(asset => asset.left.buffer) ?? [])]);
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
        if (timing && revised && revised.arrival!=='skip' && counters.startFrame<120*rate && counters.startFrame+counters.processed>=122*rate) {
            const first=Math.ceil((120*rate-counters.startFrame)/counters.quantum);
            const last=Math.floor((122*rate-counters.startFrame)/counters.quantum);
            timing.handoff=describe(timings.subarray(first,last));
        }
        const breakdown = kernelTimings ? { kernel: describe(kernelTimings),
            other: describe(timings.map((whole, i) => whole - kernelTimings[i])) } : undefined;
        const result = { ...counters, loaded, missing, loadedElder, elderAssets, decodedBytes, preloadMs, firstOffsets, timing, breakdown, elapsedSeconds: (complete - begin) / 1000,
            plannedFrames:score.frames,revised:revisedBound?.descriptor,
            terminal: [terminal.outcome, terminal.position.frame], usedAssets: terminal.usedAssets, notices, traces, controls: installFollowupControl };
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
        const noteRuns = [];
        let noteStart = -1, notePeak = 0, noteVoiceOverlap = 0, noteDuckedFrames = 0;
        const noteWindows = actualStrikes ? traces.filter(t => t.type === 'cue' && t.bus === 'note' && t.disposition === 'eligible')
            .map(t => ({ id:t.id, start:t.frame, end:t.expires, first:-1, last:-1, peak:0, notePower:0, bedPower:0 })) : [];
        let noteWindowIndex = 0, strayNotes = 0;
        const state = Object.fromEntries(notices);
        const fadeLength = terminal.position.frame - state.stopping;
        const interleaved = new Float32Array(output[0].length * 2);
        for (let i = 0; i < output[0].length; i++) {
            const frame = i + data.startFrame;
            if (strikeFixture) {
                if (noteL[i] || noteR[i]) {
                    if (noteStart < 0) noteStart = frame;
                    notePeak = Math.max(notePeak, Math.abs(noteL[i]));
                    if (voiceL[i] || voiceR[i]) noteVoiceOverlap++;
                    if (bedGain[i] < levels.bed - 1e-7) noteDuckedFrames++;
                } else if (noteStart >= 0) {
                    noteRuns.push({ start:noteStart,end:frame,peak:notePeak });
                    noteStart = -1;
                    notePeak = 0;
                }
            }
            if (actualStrikes) {
                while (noteWindows[noteWindowIndex]?.end <= frame) noteWindowIndex++;
                const window = noteWindows[noteWindowIndex];
                if (window && window.start <= frame) {
                    window.bedPower += (bedL[i] ** 2 + bedR[i] ** 2) / 2;
                    window.notePower += noteL[i] ** 2;
                    if (noteL[i] || noteR[i]) {
                        if (window.first < 0) window.first = frame;
                        window.last = frame;
                        window.peak = Math.max(window.peak, Math.abs(noteL[i]));
                    }
                } else if (noteL[i] || noteR[i]) strayNotes++;
                if ((noteL[i] || noteR[i]) && (voiceL[i] || voiceR[i])) noteVoiceOverlap++;
                if ((noteL[i] || noteR[i]) && bedGain[i] < levels.bed - 1e-7) noteDuckedFrames++;
            }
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
        const levelAudit = auditLevelsAt.map(frame => [frame, bedGain[frame - data.startFrame]]);
        const entryEdges = voiceL.some(Boolean) && realElder ? (() => {
            const active = elderAssets.find(a => score.reservations.some(slot => slot.id === a.reservation &&
                slot.start_frame + a.firstNonzero === first[0]));
            if (!active) return undefined;
            const onset = score.reservations.find(slot => slot.id === active.reservation).start_frame + active.speech[0][0] - data.startFrame;
            const windows = Object.fromEntries([.1,.4].map(window => {
                const n = Math.round(window * rate);
                if (onset < n || onset+n > output[0].length) return [window,null];
                const rms = (left,right,from,to) => {
                    let sum=0;
                    for(let i=from; i<to; i++) sum+=(left[i]**2+right[i]**2)/2;
                    return 10*Math.log10(sum/(to-from));
                };
                const voiceDbfs = rms(voiceL, voiceR,onset,onset+n), bedDbfs = rms(bedL,bedR,onset,onset+n);
                return [window,{ preDbfs:rms(...output,onset-n,onset), postDbfs:rms(...output,onset,onset+n),
                    voiceDbfs, bedDbfs, voiceToBedDb: voiceDbfs - bedDbfs }];
            }));
            return { onsetSeconds: onset/rate, ...windows };
        })() : undefined;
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
        return { ...result, peaks, first, last, nonfinite, minimumBedGain, firstDucked, lastDucked, stereoError, signalStereo, sumError, speechAudit, entryEdges, levelAudit,
            ...(strikeFixture ? { noteRuns, noteVoiceOverlap, noteDuckedFrames } : {}),
            ...(actualStrikes ? { noteWindows:noteWindows.map(({notePower,bedPower,...item})=>({...item,
                noteToBedRmsDb: 10*Math.log10(Math.max(notePower,1e-18)/Math.max(bedPower,1e-18))})), strayNotes, noteVoiceOverlap, noteDuckedFrames } : {}),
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

function auditAppStartup(rate, markers) {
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
                { ...message, capture: { length: 1, timingOnly: !markers, audit: markers } } : message, transfer);
            // Keep the QA capture port alive through the app's synchronous terminal cleanup.
            let closed = false, captured = false, usedAssets;
            port.close = () => {
                closed = true;
                if (captured) close();
                else setTimeout(close, 1000);
            };
            port.addEventListener('message', ({ data }) => {
                if (data.type === 'terminal') usedAssets = data.usedAssets;
                if (data.type !== 'capture') return;
                captured = true;
                const { rate, startFrame, processed, gaps, firstGap, quantum, audit } = data;
                globalThis.startupCaptures.push({ rate, startFrame, processed, gaps, firstGap, quantum, firstMarker: audit?.markers?.[0], usedAssets });
                if (closed) close();
            });
        }
    };
}

export async function checkCombinedBrowser({ scratch, root, qa, preview, cdp, evaluate, call, navigate, eventually,
    result, sustained, complete, timingOnly, appOnly, narrate }) {
    const loader = 'assets/' + (await readdir(join(process.env.BBW_BROWSER_QA_DIR??join(scratch,'qa'),'assets'))).find(file => /^_virtual_r21-preview-assets-.*\.js$/.test(file));
    const registry = join(root, 'src/audio/acoustic/r21/registry');
    const independentRun = process.env.BBW_PHASE_MARKERS === '1';
    if (appOnly && process.env.BBW_REVISED_STARTUP === '1') {
        await checkRevisedStarts({qa,cdp,evaluate,eventually,result,auditAppStartup});
        return;
    }
    if (appOnly && process.env.BBW_COLLECTION_STARTUP === '1') {
        await checkCollectionStarts({cdp,evaluate,eventually,qa,result,auditAppStartup});
        return;
    }
    if (appOnly && independentRun && process.env.BBW_INDEPENDENT_LIFECYCLE === '1') {
        await checkIndependentLifecycle({ cdp, evaluate, call, navigate, eventually, preview, result });
        return;
    }
    const elderRun = process.env.BBW_REAL_ELDER === '1';
    const id = complete && process.env.BBW_FULL_ELDER_JOURNEY ||
        (complete && !elderRun ? 'living-substrate.warmth-returns' : 'settle-into-support');
    const fullLiving = complete && elderRun && id.startsWith('living-substrate.');
    const { programs } = await read(join(registry, 'programs.json'));
    const reference = await read(join(root, 'src/test/fixtures/phase-5b-r21-reference.json'));
    const windows = await read(join(scratch, '../phase-5c/generated/native-reference.json'));
    const levels = { bed: 1, voice: 1, note: 1, signal: 1 };
    const options = { breath: '5-5', guidance: 'guided', intent: 'neutral', chime: true, note: true,
        ...(id.startsWith('living-substrate.') ? { register: fullLiving ? 'poetic' : 'plain' } : {}),
        ...(independentRun && process.env.BBW_MARKER_BREATH ? { breath: process.env.BBW_MARKER_BREATH } : {}) };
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
            if (response.gaps && pcm) {
                const rejected = join(scratch, `rejected-${name}-${rate}`);
                await writeFile(rejected + '-output.f32le', Buffer.from(pcm, 'base64'));
                await Promise.all(raw.map((ear,i)=>writeFile(rejected + `-raw-${i}.f32le`, Buffer.from(ear,'base64'))));
            }
            assert.equal(response.gaps, 0);
            assert.equal(response.processed, response.terminal[1] - response.startFrame);
            if (pcm) {
                assert.equal(response.frames, response.processed);
                assert.equal(response.nonfinite, 0);
                const arrivalOffset = config.revised?.arrival === 'skip' ? 0 : 120;
                const unmodifiedBed = config.revised?.ecbPresentation ? response.startFrame >= rate * (arrivalOffset + 16) :
                    !config.revised || config.revised.arrival === 'skip' || response.startFrame >= rate * 122;
                if (unmodifiedBed) assert(response.stereoError < 3e-7);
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
                if (row.speechAudit || row.entryEdges) {
                    const at = seconds => Number(loudness.find(([_, t]) => Math.abs(Number(t) - seconds) < .015)?.[2]);
                    const onset = row.entryEdges?.onsetSeconds ?? 4.19998;
                    row.precedingShortTermLufs = at(Math.round(onset*10)/10);
                    row.entryShortTermLufs = at(Math.round(onset*10)/10+3);
                }
                const [left, right] = raw.map(bytes => Buffer.from(bytes, 'base64'));
                row.rawSha256 = createHash('sha256').update(left).update(right).digest('hex');
                const expected = [new Float32Array(left.length / 4), new Float32Array(right.length / 4)];
                const rawProgram=JSON.parse(programFor(config.id ?? id).program_json);
                const introPrefix=config.revised && config.revised.arrival!=='skip' ? Math.min(expected[0].length,Math.max(0,rate*120-response.startFrame)) : 0;
                if (introPrefix) createRenderer(rawProgram,'integrated',config.introductionCheckpoint)(...expected.map(ch=>ch.subarray(0,introPrefix)));
                if (introPrefix<expected[0].length) createRenderer(rawProgram,'integrated',config.checkpoint)(...expected.map(ch=>ch.subarray(introPrefix)));
                row.rawError = Math.max(...[left, right].map((ear, ch) =>
                    expected[ch].reduce((error, value, i) => Math.max(error, Math.abs(value - ear.readFloatLE(i * 4))), 0)));
                assert(row.rawError <= 3e-7);
            }
            if (pcm) console.log(JSON.stringify({ ...row, traces: undefined }));
            return row;
        }
        if (process.env.BBW_REVISED_RUN) {
            await checkRevisedNative({ scratch, run, programFor, rate, options, result });
            continue;
        }
        if (elderRun && narrate && process.env.BBW_LIVING_CAPTURE) {
            await checkLivingNative({scratch,run,programFor,rate,options,result});
            continue;
        }
        if (elderRun && narrate) {
            const opts = { ...options, breath: 'natural' };
            const prep = { prepSignals: true, prepGuidance: 'guided', journeyGuidance: 'guided', affirmationMode: 'collection' };
            if (process.env.BBW_ELDER_PRACTICE_CONTROLS === '1') {
                const id='settle-into-support', sealed=programFor(id);
                const renderer=createCheckedRenderer(await verifyLaunch(sealed),'integrated');
                const l = new Float32Array(4096), r = l.slice(), start=Math.round(125.75*rate);
                for(let frame=0;frame<start;){
                    const n=Math.min(start-frame,l.length);
                    renderer(l.subarray(0,n),r.subarray(0,n));frame+=n;
                }
                const checkpoint=renderer.checkpoint(sealed.program_sha256);
                const base={id, checkpoint, preRoll:true, options:{...opts,breath:'5-5'}, realElder:true,
                    independent:{...prep,softFelt:true,journeyGuidance:'off',affirmationMode:'silent'},
                    installFollowupControl:[{frame:Math.round(127.6*rate),command:{type:'natural'}}]};
                const row = await run('elder-natural-during-paced-instruction',{...base,seconds:13,stopAt:134*rate});
                const cancel = row.traces.find(x=>x.type==='cancel-bus' && x.reason==='natural');
                const voice = row.elderAssets.find(a=>a.reservation==='technique-intro');
                assert(voice && row.first[0]===126*rate+voice.firstNonzero && row.first[0]<cancel.frame);
                assert(row.last[0]>=cancel.frame && row.last[0]<cancel.frame+Math.round(.025*rate));
                const follow = await run('elder-natural-keeps-unrelated-guidance',{...base,seconds:40,stopAt:156*rate,
                    installFollowupControl:[{frame:Math.round(127.6*rate),command:{type:'natural'}}]});
                const body=follow.elderAssets.find(a=>a.reservation==='body-cue-1');
                assert(follow.usedAssets.includes(voice.key) && follow.usedAssets.includes(body.key));
                assert(!follow.usedAssets.some(key=>key.startsWith('felt.')));
                assert(follow.traces.some(x=>x.bus==='note' && x.disposition==='cancelled'));
                continue;
            }
            if (process.env.BBW_ELDER_LATE === '1') {
                const id = 'maps-and-margins', manifest = await read(join(scratch,'preview-pack','manifest.json'));
                const sealed = programFor(id), checked = await verifyLaunch(sealed);
                const edges = reference[rate].cases;
                const timing = process.env.BBW_ELDER_LATE_TIMING === '1';
                const checkpoint = (sec, label) => {
                    const prior = edges.find(x => x.label===label).checkpoint;
                    const renderer = createCheckedRenderer(checked,'integrated',prior);
                    const a=new Float32Array(4096), b=a.slice(), limit=Math.round(sec*rate);
                    for(let frame=prior.frame;frame<limit;) {
                        const n=Math.min(limit-frame,a.length);
                        renderer(a.subarray(0,n),b.subarray(0,n));frame+=n;
                    }
                    return renderer.checkpoint(sealed.program_sha256);
                };
                const cases = [
                    ['affirmation',732,'affirmation-guide',checkpoint(730.7,'protected exit'),9],
                    ['focus-21',2559,'r3.maps-and-margins.427',checkpoint(2557.7,'directed 15 to 21 transition'),9],
                    ['return',3061,'r3.return.orient',edges.find(x=>x.label==='late Focus 21 dwell').checkpoint,9],
                ];
                for (const [name,onset,reservation,checkpoint,until] of cases) {
                    const key=manifest.bindings[id+'|*|'+(name==='affirmation'?'collection':'guided')+'|'+reservation].recordingKey;
                    const native=manifest.assets[key].native[rate];
                    const checkAt=name==='affirmation'?[onset*rate+Math.round((native.speechIntervals[0][1]+native.speechIntervals[1][0])/2)]:[];
                    for (const [voice,bed] of timing ? [[1,1],[1,1]] : [[.38,.35],[.55,.35]]) {
                        const row=await run('elder-'+name+'-'+voice+'-'+result.combined.length,{id, checkpoint, preRoll:true, options:opts,
                            independent:prep, realElder:true, levels:{...levels,voice,bed}, stopAt:(onset+until)*rate, seconds:16,
                            auditLevelsAt:checkAt, measureOnly:timing, timed:timing, profileKernel:timing});
                        if(timing) {
                            if(!withinQuantum(row.timing)){row.timingRejected='Native callback or clock guard';auditionTimingFailed=true;}
                        } else {
                            assert.equal(row.first[0],onset*rate+native.firstNonzero);
                            assert.equal(row.firstDucked,onset*rate+native.audibleStart);
                            assert(row.usedAssets.includes(key));
                            assert(row.levelAudit.every(([,value])=>Math.abs(value-bed)<1e-6));
                        }
                    }
                }
                continue;
            }
            const sealed = programFor('settle-into-support');
            const initial = createCheckedRenderer(await verifyLaunch(sealed), 'integrated').checkpoint(sealed.program_sha256);
            const base = { checkpoint: initial, preRoll: true, options: opts, independent: prep, realElder: true,
                stopAt: Math.round(10.5 * rate), seconds: 15 };
            const orientationKey = 'bbw.elder.authorship.v2.81fe23e8c6ce8859b216';
            const failures = [];
            const selectedTests = process.env.BBW_ELDER_CASES?.split(',');
            for (const [tag, extra] of [
                ['opening-38', { levels: { ...levels, bed: .35, voice: .38 } }],
                ['opening-55', { levels: { ...levels, bed: .35, voice: .55 } }],
                ['opening-full', {}],
                ['pause-during-voice', { control: 'pause', controlAfter: 8.5 }],
                ['missing-orientation', { fault: { url: orientationKey + '.flac', status: 404 } }],
                ['corrupt-orientation', { fault: { url: orientationKey + '.flac' } }],
                ['stalled-orientation', { fault: { url: orientationKey + '.flac', stall: true } }],
                ['muted-voice', { levels: { ...levels, voice: 0 } }],
                ['no-voice-selected', { independent: { prepSignals: true, prepGuidance: 'independent', journeyGuidance: 'off', affirmationMode:'silent' } }],
            ]) {
                if (selectedTests && !selectedTests.includes(tag)) continue;
                try {
                    const row = await run('elder-' + tag, { ...base, ...extra });
                    const heard = ['opening-38','opening-55','opening-full','pause-during-voice'].includes(tag);
                    if (heard) {
                        const clip = row.elderAssets.find(asset => asset.key === orientationKey);
                        assert(clip);
                        assert.equal(row.first[0],6 * rate + clip.firstNonzero);
                        assert(row.firstDucked > row.first[0] && row.minimumBedGain >= (extra.levels?.bed ?? 1)*10**(-3/20)-1e-6);
                        assert(row.usedAssets.includes(orientationKey));
                        if (tag === 'pause-during-voice') assert(row.last[0] < Object.fromEntries(row.notices).paused);
                    } else {
                        assert.equal(row.first[0], -1);
                        assert.equal(row.firstDucked, -1);
                        assert(!row.usedAssets.includes(orientationKey));
                        if (extra.fault) assert(row.missing.includes(orientationKey) && row.loadedElder.length >= 7);
                    }
                } catch (error) {
                    failures.push({ tag, error: String(error) });
                    const latest = result.combined.at(-1);
                    if (latest?.name === 'elder-' + tag) latest.rejected = String(error);
                }
            }
            if (failures.length) { auditionTimingFailed = true; (result.markerFailures ??= []).push({ rate, failures }); }
            continue;
        }
        if (independentRun && narrate && process.env.BBW_DIRECT_STARTUP_MATRIX === '1') {
            const minimalAudit = process.env.BBW_DIRECT_STARTUP_AUDIT === '1';
            const topologies = minimalAudit ? ['ready-direct', 'ready-app-graph'] :
                ['already-connected', 'ready-direct', 'ready-bed', 'ready-app-graph'];
            for (const topology of topologies) {
                for (let attempt = 1; attempt <= 3; attempt++) {
                    const name = topology + '-' + attempt;
                    await navigate(qa.url + '?startup=' + name + '-' + rate);
                    try {
                        await run(name, { seconds: minimalAudit ? 30 : 5, stopAt: rate / 2, independent: { prepSignals: true },
                            options: { ...options, breath: 'natural' }, startupTopology: topology, connectOnReady: topology !== 'already-connected' });
                    } catch (error) {
                        const row = result.combined.at(-1);
                        if (row?.name !== name) throw error;
                        row.rejected = String(error);
                        auditionTimingFailed = true;
                    }
                }
            }
            continue;
        }
        if (independentRun && narrate && process.env.BBW_MARKER_BOUNDARIES === '1') {
            async function checkpoints(template, times) {
                const launch = programFor(template);
                const renderer = createCheckedRenderer(await verifyLaunch(launch), 'integrated');
                const left = new Float32Array(4096), right = left.slice();
                let frame = 0;
                return times.map(time => {
                    const target = Math.round(rate * time);
                    while (frame < target) {
                        const n = Math.min(left.length, target - frame);
                        renderer(left.subarray(0, n), right.subarray(0, n));
                        frame += n;
                    }
                    return renderer.checkpoint(launch.program_sha256);
                });
            }
            const [beforeBowl, beforeNote] = await checkpoints('settle-into-support', [119.62, 154.60]);
            const markers = { id: 'settle-into-support', checkpoint: beforeBowl, preRoll: true,
                seconds: 10, stopAt: 125 * rate, options: { ...options, breath: 'natural' }, independent: { prepSignals: true } };
            const paused = await run('pause-before-second-bowl', { ...markers,
                installFollowupControl: [{ frame: beforeBowl.frame, command: { type: 'pause' } }] });
            const notices = Object.fromEntries(paused.notices);
            assert(notices.paused < 120 * rate && notices.paused > 119.8 * rate);
            assert.equal(notices.resuming, notices.paused);
            assert.equal(paused.first[4], 120 * rate + paused.firstOffsets['signals.bowl-short.1']);
            assert(paused.last[4] < 124.5 * rate && paused.last[4] > 124 * rate);
            assert.deepEqual(paused.usedAssets, ['signals.bowl-short.1']);

            const muted = await run('mute-before-second-bowl-unmute-inside', { ...markers, installFollowupControl: [
                { frame: beforeBowl.frame, command: { type: 'levels', levels: { ...levels, signal: 0 } } },
                { frame: 120 * rate + 128, command: { type: 'levels', levels } },
            ] });
            assert(muted.controls[0].sent < 120 * rate && muted.controls[1].sent >= 120 * rate);
            assert.equal(muted.first[4], -1);
            assert.deepEqual(muted.usedAssets, []);

            const natural = await run('natural-during-active-felt-note', { id: 'settle-into-support',
                checkpoint: beforeNote, preRoll: true, options: { ...options, breath: '5-5' }, independent: { softFelt: true },
                seconds: 11, stopAt: Math.floor(160.5 * rate), installFollowupControl: [
                    { frame: Math.floor(155.04 * rate), command: { type: 'natural' } },
                ] });
            const cancel = natural.traces.find(x => x.type === 'cancel-bus' && x.reason === 'natural');
            assert(cancel && natural.first[2] >= 155 * rate && cancel.frame > natural.first[2] && cancel.frame < 156 * rate);
            assert(natural.last[2] >= cancel.frame && natural.last[2] < cancel.frame + Math.round(.025 * rate));
            assert(natural.traces.some(x => x.bus === 'note' && x.frame === 160 * rate && x.disposition === 'cancelled'));
            assert.deepEqual(natural.usedAssets, ['felt.inhale']);

            const living = 'living-substrate.warmth-returns';
            const starts = await checkpoints(living, [946.60, 1080.60, 1320.60]);
            const cases = [
                [starts[0], 'ls.warmth-returns.10.0', 947, 'guided', 'poetic'],
                [starts[1], 'ls.warmth-returns.10.134', 1081, 'familiar', 'plain'],
                [starts[2], 'ls.return', 1321, 'guided', 'plain'],
            ];
            for (const [checkpoint, position, onset, guidance, register] of cases) {
                const config = { id: living, checkpoint, preRoll: true, options: { ...options, breath: 'natural' },
                    seconds: 7, stopAt: (onset + 2) * rate, independent: { journeyGuidance: guidance, register } };
                const captured = await run('amendment-' + position, { ...config, independentVoiceFixture: position });
                assert.equal(captured.first[0], onset * rate + 1);
                assert.equal(captured.last[0], Math.round((onset + .6) * rate) - 2);
                assert(captured.firstDucked === captured.first[0] && captured.lastDucked < (onset + 1.25) * rate);
                assert.deepEqual(captured.usedAssets, ['qa.independent.non-speech']);
                const quiet = await run('unrecorded-' + position, config);
                assert.equal(quiet.first[0], -1);
                assert.equal(quiet.firstDucked, -1);
                assert.deepEqual(quiet.usedAssets, []);
            }
            continue;
        }
        if (independentRun && narrate && process.env.BBW_MARKER_SHORT === '1') {
            const plain = programFor('settle-into-support');
            const restoredInitialState = process.env.BBW_MARKER_RESTORED_INITIAL === '1';
            const checkpoint = restoredInitialState ? createCheckedRenderer(await verifyLaunch(plain), 'integrated')
                .checkpoint(plain.program_sha256) : undefined;
            const config = { id: 'settle-into-support', options: { ...options, breath: 'natural' }, seconds: 9,
                stopAt: Math.round(4.75 * rate), independent: { prepSignals: true }, connectOnReady: !checkpoint,
                ...(checkpoint ? { checkpoint, preRoll: true } : {}) };
            const failures = [];
            for (const [tag, extra] of [
                ['active', {}], ['lower-bed', { levels: { ...levels, bed: .35, voice: .38 } }],
                ['muted-at-start', { levels: { ...levels, signal: 0 } }],
                ['muted-during', { control: 'muteSignal', controlAfter: 1 }],
                ['paused-during', { control: 'pause', controlAfter: 1 }],
                ['missing', { fault: { url: 'Singing%20Bowl%20Short%20v1.wav', status: 404 } }],
                ['corrupt', { fault: { url: 'Singing%20Bowl%20Short%20v1.wav' } }],
                ['stalled', { fault: { url: 'Singing%20Bowl%20Short%20v1.wav', stall: true } }],
            ]) {
                try {
                    const row = await run('phase-bowl-' + tag, { ...config, ...extra });
                    assert.equal(row.firstDucked, -1);
                    const audible = ['active', 'lower-bed', 'muted-during', 'paused-during'].includes(tag);
                    if (audible) {
                        assert(row.peaks[4] > 0 && row.peaks[4] <= .1150001);
                        assert.deepEqual(row.usedAssets, ['signals.bowl-short.1']);
                        if (tag === 'active' || tag === 'lower-bed') {
                            assert.equal(row.first[4], row.firstOffsets['signals.bowl-short.1']);
                            assert(row.last[4] < 4.5 * rate && row.last[4] > 4 * rate);
                        }
                        if (tag === 'paused-during') assert(row.last[4] < Object.fromEntries(row.notices).paused);
                        if (tag === 'muted-during') assert(row.last[4] < 1.4 * rate);
                    } else {
                        assert.equal(row.peaks[4], 0);
                        assert.deepEqual(row.usedAssets, []);
                        if (extra.fault) assert.deepEqual(row.missing, ['signals.bowl-short.1']);
                    }
                } catch (error) {
                    const row = result.combined.at(-1);
                    if (row?.name === 'phase-bowl-' + tag) row.rejected = String(error);
                    failures.push({ tag, error: String(error) });
                }
            }
            const voiced = { ...config, seconds: 12, stopAt: Math.round(7.5 * rate), independentVoiceFixture: 'ecb-guide',
                independent: { prepSignals: true, prepGuidance: 'guided' } };
            for (const [tag, extra] of [['non-speech-voice', {}], ['pause-non-speech-voice', { control: 'pause', controlAfter: 6.2 }],
                ['lower-voice-fixture', { levels: { ...levels, bed: .35, voice: .38 } }]]) {
                try {
                    const row = await run(tag, { ...voiced, ...extra });
                    assert.equal(row.first[0], 6 * rate + 1);
                    assert(row.last[4] < row.first[0] && row.firstDucked === row.first[0]);
                    assert(row.minimumBedGain >= (extra.levels?.bed ?? 1) * (10 ** (-3 / 20)) - 1e-6);
                    assert(row.usedAssets.includes('qa.independent.non-speech'));
                    if (extra.control) assert(row.last[0] < Object.fromEntries(row.notices).paused);
                } catch (error) {
                    const row = result.combined.at(-1);
                    if (row?.name === tag) row.rejected = String(error);
                    failures.push({ tag, error: String(error) });
                }
            }
            if (failures.length) { auditionTimingFailed = true; (result.markerFailures ??= []).push({ rate, failures }); }
            continue;
        }
        if (independentRun && narrate && process.env.BBW_MARKER_TIMING === '1') {
            const capturePcm = process.env.BBW_MARKER_TIMING_PCM === '1';
            const activeTiming = process.env.BBW_MARKER_ACTIVE_TIMING === '1';
            const windows = reference[rate].cases;
            const reorientation = windows.find(x => x.label === 'late Focus 21 dwell').checkpoint;
            const maps = programFor('maps-and-margins');
            const initial = activeTiming ? createCheckedRenderer(await verifyLaunch(maps), 'integrated')
                .checkpoint(maps.program_sha256) : undefined;
            const checkpoints = activeTiming ? [
                ['marker-and-fixture', initial, 'ecb-guide', 7.5],
                ['reorientation', reorientation, 'r3.return.orient', 2],
            ] : [
                ['steady-threshold', windows.find(x => x.label === 'stable Threshold').checkpoint, undefined, 2],
                ['dense-destination', await read(join(scratch, '../phase-5e2a/narration-dwell-checkpoint-' + rate + '.json')), undefined, 2],
                ['reorientation', reorientation, capturePcm ? 'r3.return.orient' : undefined, 2],
            ];
            for (const [window, checkpoint, fixture, stopAfter] of checkpoints) for (let repeat = 1; repeat <= 2; repeat++) {
                const name = 'independent-' + window + (capturePcm ? '-pcm-' : activeTiming ? '-active-' : '-') + repeat;
                try {
                    const returnFixture = fixture === 'r3.return.orient';
                    const row = await run(name, { id: 'maps-and-margins', checkpoint, seconds: stopAfter + 5,
                        stopAt: checkpoint.frame + Math.round(stopAfter * rate), options: { ...options, breath: 'natural' },
                        independent: { prepSignals: true, journeyGuidance: returnFixture ? 'guided' : 'off',
                            prepGuidance: fixture === 'ecb-guide' ? 'guided' : 'independent' },
                        ...(fixture ? { independentVoiceFixture: fixture } : {}),
                        preRoll: true, measureOnly: !capturePcm, profileKernel: !capturePcm, timed: !capturePcm });
                    if (!capturePcm && !withinQuantum(row.timing)) {
                        row.timingRejected = 'Callback gate exceeded';
                        auditionTimingFailed = true;
                    }
                    if (fixture) {
                        assert(row.usedAssets.includes('qa.independent.non-speech'));
                        if (fixture === 'ecb-guide') assert(row.usedAssets.includes('signals.bowl-short.1'));
                        if (capturePcm && returnFixture) assert.equal(row.first[0], 3061 * rate + 1);
                    }
                } catch (error) {
                    const row = result.combined.at(-1);
                    if (row?.name === name) row.rejected = String(error);
                    (result.markerFailures ??= []).push({ name, rate, error: String(error) });
                    auditionTimingFailed = true;
                }
            }
            continue;
        }
        if (sustained) {
            const requested = complete ? program.frames / rate : Number(process.env.BBW_SUSTAIN_SECONDS ?? 900);
            const repetitions = complete ? 1 : Number(process.env.BBW_SUSTAIN_REPEATS ?? 2);
            assert([44100, 48000].includes(rate) && Number.isInteger(requested) && requested >= 30 &&
                Number.isInteger(repetitions) && repetitions >= 1);
            for (let i = 1; i <= repetitions; i++) {
                const stopAt = complete ? undefined : rate * requested;
                const row = await run(`realtime-${i}`, { seconds: requested + 5, stopAt,
                    ...(independentRun ? { independent: { prepSignals: true, softFelt: options.breath !== 'natural', prepGuidance: 'guided',
                        journeyGuidance: elderRun ? 'guided' : 'familiar', affirmationMode: 'collection',
                        ...(options.register ? { register: options.register } : {}) }, connectOnReady: true, realElder: elderRun,
                        ...(fullLiving ? { levels: { ...levels, bed: .35, voice: .40 } } : {}) } : {}) });
                assert(row.processed >= rate * requested);
                if (independentRun) {
                    assert.deepEqual(row.loaded.map(x => x.id).sort(), options.breath === 'natural' ? ['signals.bowl-short.1'] :
                        (options.breath === '5-5' ? ['felt.exhale', 'felt.inhale', 'signals.bowl-short.1'] :
                            ['felt.exhale', 'felt.hold-in', 'felt.inhale', 'signals.bowl-short.1']));
                    assert(row.missing.length === 0);
                    assert.equal(row.audit.straySignalFrames, 0);
                    assert.equal(row.audit.markers.length, 6);
                    for (const marker of row.audit.markers) assert(marker.first >= marker.start && marker.last <= marker.end && marker.last > marker.first);
                } else assert(row.loaded.length >= 7 && row.missing.length === 0);
                if (elderRun) {
                    assert(row.loadedElder.length >= 10 && row.missing.length === 0);
                    assert(row.loadedElder.every(key => row.usedAssets.includes(key)));
                }
                assert(row.elapsedSeconds >= requested * .99);
                assert.equal(row.audit.nonfinite, 0);
                assert.equal(row.audit.protectedSupplementalPeak, 0);
                const selectedBed = fullLiving ? .35 : 1;
                assert.equal(row.audit.protectedGainDeviation, 1 - selectedBed);
                if (requested >= 555) assert.equal(row.audit.protectedFrames, rate * 90);
                if (fullLiving) {
                    const quiet = row.audit.quietStages;
                    assert(quiet.length > 0 && quiet.every(stage => stage.frames === stage.end - stage.start &&
                        stage.supplementalPeak === 0 && stage.duckDeviation === 1 - selectedBed));
                    if (id.endsWith('warmth-returns')) assert(quiet.some(stage => stage.start === rate * 989 && stage.end === rate * 1079));
                }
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
            const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${auditAppStartup})(${rate}, ${independentRun})` });
            if (elderRun) {
                for (let run = 1; run <= 2; run++) {
                    await navigate(qa.url + '?elderStart=' + rate + '-' + run + '#meditate');
                    const choose = caption => evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(caption)}).click();true`,true);
                    await eventually(() => evaluate("!!document.querySelector('#focus-practice-title')"));
                    await choose('Choose Settle Into Support');
                    await evaluate("[...document.querySelectorAll('label')].find(x=>x.textContent.trim()==='Use independent setup (preview)').querySelector('input').click();true",true);
                    await evaluate(`(() => {
                        const label=[...document.querySelectorAll('label')].find(x=>x.textContent.startsWith('Preparation guidance'));
                        const select=label.querySelector('select');select.value='guided';select.dispatchEvent(new Event('change',{bubbles:true}));
                    })()`);
                    await choose('Start Focus Practice');
                    await eventually(() => evaluate("document.querySelector('[role=timer]')?.textContent.startsWith('0:08')"),20000);
                    await choose('Stop');
                    await eventually(() => evaluate('startupCaptures.length===1'));
                    const capture=await evaluate('startupCaptures[0]');
                    result.appStartup.push({run,...capture});
                    assert.equal(capture.rate,rate);
                    assert.equal(capture.startFrame,0);
                    assert.equal(capture.firstMarker.start,0);
                    assert(capture.usedAssets.includes('bbw.elder.authorship.v2.81fe23e8c6ce8859b216'));
                    console.log(JSON.stringify({ordinaryElderLaunch:run,...capture}));
                }
                await cdp.send('Page.removeScriptToEvaluateOnNewDocument',script);
                continue;
            }
            await navigate(qa.url + '?startupRate=' + rate + '#meditate');
            const section = "document.querySelector('#authored-transport-title')?.closest('section')";
            const press = label => evaluate(`[...${section}.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}).click(); true`, true);
            const status = label => eventually(() => evaluate(`[...(${section}?.querySelectorAll('[role=status]') ?? [])].some(x=>x.textContent===${JSON.stringify(label)})`));
            await eventually(() => evaluate(`Boolean(${section})`));
            if (independentRun) {
                for (const label of ['Use independent setup (preview)', 'Six preparation bowl markers'])
                    await evaluate(`[...${section}.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(label)}).querySelector('input').click()`);
            }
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
                if (independentRun) assert(capture.firstMarker.start === 0 && Number.isFinite(capture.firstMarker.first) && capture.firstMarker.peak > 0);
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
        if (independentRun) {
            for (const label of ['Use independent setup (preview)', 'Six preparation bowl markers'])
                await evaluate(`[...${section}.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(label)}).querySelector('input').click()`);
            await evaluate(`(() => {
                const select = [...${section}.querySelectorAll('select')].find(s=>s.parentElement.textContent.startsWith('Affirmation'));
                select.value = 'personal'; select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await eventually(() => evaluate(`Boolean(${section}.querySelector('textarea'))`));
            await evaluate(`(() => {
                const old = document.querySelector('#authored-transport-title').closest('section').querySelector('textarea');
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(old, 'phase-private-fixture-text');
                old.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
            assert.equal(await evaluate("localStorage.getItem('breathwork-buddy.private-affirmation/1')"), null);
            await press('Start'); await status('playing');
            assert.equal(await evaluate(`Boolean(${section}.querySelector('textarea'))`), false);
            assert.equal(await evaluate(`${section}.textContent.includes('Some preparation audio is unavailable')`), false);
            await press('Pause'); await status('paused'); await press('Resume'); await status('playing');
            await press('Stop'); await status('ended early');
            assert.equal(await evaluate("localStorage.getItem('breathwork-buddy.private-affirmation/1')"), null);
        }
        assert.equal(await evaluate("indexedDB.databases().then(dbs=>dbs.some(db=>db.name==='breathwork-buddy-authored-evaluation-v1'))"), false);
        const ownership = await evaluate('mixResources');
        assert.deepEqual([ownership.contexts, ownership.created, ownership.released, ownership.active, ownership.maxActive], independentRun ? [1, 4, 4, 0, 1] : [1, 3, 3, 0, 1]);
        assert.deepEqual(ownership.transfers, Array(independentRun ? 4 : 3).fill(true));
        assert(ownership.allocation[0] > 0 && ownership.allocation[0] === ownership.allocation[1]);
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument', tracker);
        result.combinedApp = { freshInstall: true, offlineCachedAudio: true, repeatedPlayback: true, pauseResume: true,
            savedFixture: false, audibleEntryOffline: true, independentOffline: independentRun, ownership };
    }
}
