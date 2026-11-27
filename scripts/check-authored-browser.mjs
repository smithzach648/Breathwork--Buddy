import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRenderer } from '../src/audio/acoustic/r21/vendor/engine/r2/validation/r2_core.mjs';

const processor = 'breathward-authored-r21-v1';
const read = async path => JSON.parse(await readFile(path, 'utf8'));

async function probeBrowser({ worklet, processor, launch, scoreText, program, checkpoint, mode, expectFault, timed }) {
    const ctx = new AudioContext({ sampleRate: launch.rate });
    const clock = timed && crossOriginIsolated ? new SharedArrayBuffer(8) : undefined;
    const url = clock && URL.createObjectURL(new Blob([`
        onmessage = ({data}) => {
            const value = new BigInt64Array(data), start = performance.now();
            for (;;) Atomics.store(value, 0, BigInt(Math.floor((performance.now() - start) * 1000)));
        };
    `], { type: 'text/javascript' }));
    const worker = url && new Worker(url);
    worker?.postMessage(clock);
    let node;
    try {
        await ctx.resume();
        await ctx.audioWorklet.addModule(worklet);
        node = new AudioWorkletNode(ctx, processor, { numberOfInputs: 0, outputChannelCount: [2] });
        const result = await new Promise((resolve, reject) => {
            const notices = [], traces = [];
            let terminal, pauseSent = false, stopSent = false, resumed = false, pendingStart, pendingResume;
            const deadline = setTimeout(() => fail('Authored native capture timed out'), 20000);
            function clear() { clearTimeout(deadline); clearTimeout(pendingStart); clearTimeout(pendingResume); }
            function fail(message) { clear(); reject(new Error(message)); }
            function encode(buffer) {
                const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
                let bytes = '';
                for (let i = 0; i < data.length; i += 8192)
                    bytes += String.fromCharCode(...data.subarray(i, i + 8192));
                return btoa(bytes);
            }
            node.onprocessorerror = () => fail('Native authored processor error');
            node.port.onmessage = ({ data }) => {
                if (data.type === 'fault') {
                    clear();
                    resolve({ error: data.error, notices, traces });
                } else if (data.type === 'trace') traces.push(data.entry);
                else if (data.type === 'state') {
                    notices.push([data.status, data.position.frame]);
                    if (data.status === 'ready') {
                        if (expectFault) { fail('Untrusted pack reached ready'); return; }
                        node.connect(ctx.destination);
                        pendingStart = setTimeout(() => node.port.postMessage({ type: 'start' }), 125);
                    } else if (data.status === 'playing' && mode === 'terminal') {
                        node.port.postMessage({ type: 'stop' });
                    } else if (data.status === 'resuming') resumed = true;
                } else if (data.type === 'progress' && mode !== 'terminal') {
                    if (mode === 'pause' && !pauseSent) {
                        pauseSent = true;
                        node.port.postMessage({ type: 'pause' });
                    } else if ((mode === 'stop' || resumed) && !stopSent) {
                        stopSent = true;
                        node.port.postMessage({ type: 'stop' });
                    }
                } else if (data.type === 'frozen' && data.reason === 'pause') {
                    notices.push(['paused', data.position.frame]);
                    pendingResume = setTimeout(() => node.port.postMessage({ type: 'resume' }), 180);
                } else if (data.type === 'terminal') terminal = data;
                else if (data.type === 'capture') {
                    clear();
                    const { raw, output, timings, ...measured } = data;
                    resolve({ ...measured, terminal, notices, traces, timings: [...timings],
                        raw: raw.map(encode), output: output.map(encode) });
                }
            };
            node.port.postMessage({ type: 'prepare', launch, scoreText, program,
                capture: { checkpoint, length: launch.rate * 7, timingClock: clock } });
        });
        return { ...result, actualRate: ctx.sampleRate };
    } finally {
        node?.port.postMessage({ type: 'dispose' });
        node?.port.close();
        node?.disconnect();
        worker?.terminate();
        if (url) URL.revokeObjectURL(url);
        await ctx.close();
    }
}

function analyze(result, launch, program, checkpoint, mode, referencePcm) {
    assert.equal(result.actualRate, launch.rate);
    assert.equal(result.startFrame, checkpoint.frame);
    assert.equal(result.gaps, 0);
    const count = result.terminal.position.frame - checkpoint.frame;
    assert.equal(result.frames, count);
    const left = new Float32Array(count), right = new Float32Array(count);
    const render = createRenderer(JSON.parse(program.program_json), 'integrated', checkpoint);
    for (let start = 0; start < count; start += 257)
        render(left.subarray(start, start + 257), right.subarray(start, start + 257));
    const phases = Object.fromEntries(result.notices);
    const stopAt = phases.stopping;
    const pauseFrames = Math.round(launch.rate * .08);
    function gain(frame) {
        if (mode === 'terminal') return 1;
        if (frame >= stopAt) return 1 - (frame - stopAt) / (launch.rate * 4 - 1);
        if (phases.pausing !== undefined && frame >= phases.pausing && frame < phases.paused)
            return 1 - (frame - phases.pausing) / (pauseFrames - 1);
        if (phases.resuming !== undefined && frame >= phases.resuming && frame < phases.resuming + pauseFrames)
            return (frame - phases.resuming) / (pauseFrames - 1);
        return 1;
    }
    if (mode === 'pause') {
        assert.equal(phases.paused - phases.pausing, pauseFrames);
        assert.equal(phases.resuming, phases.paused);
    }
    if (mode === 'terminal') {
        assert.equal(result.terminal.outcome, 'completed');
        assert.equal(result.terminal.position.frame, launch.frames);
    } else {
        assert.equal(result.terminal.outcome, 'ended-early');
        assert.equal(result.terminal.position.frame - stopAt, launch.rate * 4);
    }
    let rawError = 0, rampError = 0, independentError = 0, peak = 0;
    for (const [ear, continuous] of [left, right].entries()) {
        const input = Buffer.from(result.raw[ear], 'base64');
        const output = Buffer.from(result.output[ear], 'base64');
        assert.equal(input.length, count * 4);
        for (let i = 0; i < count; i++) {
            const sample = input.readFloatLE(i * 4);
            const played = output.readFloatLE(i * 4);
            assert(Number.isFinite(sample) && Number.isFinite(played));
            rawError = Math.max(rawError, Math.abs(sample - continuous[i]));
            rampError = Math.max(rampError, Math.abs(played - sample * gain(checkpoint.frame + i)));
            peak = Math.max(peak, Math.abs(played));
            if (referencePcm && i * 8 < referencePcm.length)
                independentError = Math.max(independentError, Math.abs(sample - referencePcm.readFloatLE(i * 8 + ear * 4)));
        }
        assert(output.readFloatLE((count - 1) * 4) === 0);
    }
    assert(rawError < 3e-7 && rampError < 3e-7 && independentError < 3e-7 && peak < 1, { rawError, rampError, independentError });
    const positive = result.timings.slice(10).sort((a, b) => a - b);
    const quantumMs = 1000 * result.quantum / result.rate;
    const at = p => positive[Math.ceil(positive.length * p) - 1];
    return { mode, frame: checkpoint.frame, frames: count, phases, rawError, rampError, independentError, peak, gaps: result.gaps,
        terminal: result.terminal.outcome,
        ...(mode === 'terminal' ? {} : { timing: { callbacks: positive.length, p95: at(.95), p99: at(.99),
            max: positive.at(-1), zero: positive.filter(x => !x).length, quantumMs } }) };
}

export async function checkAuthoredBrowser({ scratch, root, qa, preview, cdp, evaluate, call, navigate, eventually, result }) {
    const phases = join(scratch, '../phase-5c/generated');
    const registry = join(root, 'src/audio/acoustic/r21/registry');
    const { programs } = await read(join(registry, 'programs.json'));
    const references = await read(join(phases, 'native-reference.json'));
    const focusFixture = await read(join(root, 'src/test/fixtures/phase-5b-r21-reference.json'));
    const focusProgram = programs.find(x => x.id === 'maps-and-margins');
    const worklet = 'assets/' + (await readdir(join(scratch, 'qa/assets'))).find(file => /^authored-worklet-.*\.js$/.test(file));
    await navigate(qa.url);
    const cases = [
        ...references.filter(x => x.name === 'return' || x.name === 'transition' || x.end),
        { id: focusProgram.id, rate: 44100, name: 'protected-entry',
            checkpoint: focusFixture[44100].cases.find(x => x.label === 'protected entry').checkpoint },
    ];
    result.authored = [];
    for (const ref of cases) {
        const { id, rate, checkpoint } = ref;
        const meta = programs.find(x => x.id === id);
        const pin = meta.rates[rate];
        const program = (await read(join(registry, `launches-${rate}.json`)))[pin.programSha256];
        const scoreText = (await readFile(join(phases, 'transports', `${id}-${rate}.json`), 'utf8')).trimEnd();
        const launch = {
            schema: 'bbw.authored-launch/1.0.0', engine: 'r21', renderer: 'r21-browser-warm/1.0.0',
            clock: 'bbw.authored-clock/1.0.0', collection: meta.collection, templateId: id, templateVersion: meta.templateVersion,
            title: meta.title, rate, frames: pin.frames, seed: pin.seed, programSchema: pin.programSchema,
            programSha256: pin.programSha256, transportSchema: pin.transportSchema, transportSha256: pin.transportSha256,
            preparation: 'warm-first', options: { breath: 'natural', guidance: 'off', intent: 'neutral', chime: false, note: false,
                ...(meta.collection === 'living-substrate' ? { register: 'plain' } : {}) },
            supplemental: 'reservation-trace-only', bed: 1, master: .8,
        };
        const mode = ref.end ? 'terminal' : ref.name === 'return' ? 'stop' : 'pause';
        const args = { worklet, processor, launch, scoreText, program, checkpoint, mode, timed: !ref.end };
        const data = await call(probeBrowser, [args], true);
        const row = { id, rate, case: ref.name,
            ...analyze(data, launch, program, checkpoint, mode, ref.pcm && Buffer.from(ref.pcm, 'base64')) };
        result.authored.push(row);
        console.log(JSON.stringify(row));
        if (ref.name === 'transition') {
            const corrupt = await call(probeBrowser, [{ ...args, scoreText: scoreText + ' ', expectFault: true }], true);
            assert.match(corrupt.error, /binding/);
            assert.equal(corrupt.notices.length, 0);
            const badCheckpoint = await call(probeBrowser, [{ ...args, checkpoint: { ...checkpoint, fs: 44100 }, expectFault: true }], true);
            assert.match(badCheckpoint.error, /checkpoint clock/);
            const ordinary = 'assets/' + (await readdir(join(scratch, 'preview/assets'))).find(file => /^authored-worklet-.*\.js$/.test(file));
            await navigate(preview.url + '?trusted-processor');
            const rejected = await call(probeBrowser, [{ ...args, worklet: ordinary, expectFault: true }], true);
            assert.match(rejected.error, /injection is unavailable/);
            result.authoredRejections = [corrupt.error, badCheckpoint.error, rejected.error];
            await navigate(qa.url);
        }
    }
    result.performancePass = result.authored.filter(row => row.timing).every(({ timing }) =>
        timing.p95 <= .5 * timing.quantumMs && timing.p99 <= .75 * timing.quantumMs && timing.zero < .02 * timing.callbacks);

    const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrumentAuthored})()` });
    await navigate(preview.url + '?authored-app#meditate');
    const section = "document.querySelector('#authored-transport-title').closest('section')";
    const status = value => eventually(() => evaluate(`[${section}.querySelectorAll('[role=status]')].flatMap(x=>[...x]).some(x=>x.textContent===${JSON.stringify(value)})`));
    const press = caption => evaluate(`[...${section}.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(caption)}).click(); true`, true);
    const selected = (name, value) => evaluate(`(() => {
        const field = [...${section}.querySelectorAll('label')].find(x => x.textContent.startsWith(${JSON.stringify(name)})).querySelector('select');
        field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await eventually(() => evaluate("!!document.querySelector('#authored-transport-title')"));
    await evaluate('authoredTest.failModule = true');
    await press('Start');
    await status('failed');
    await evaluate('authoredTest.failModule = false; authoredTest.delay = 400');
    await press('Start');
    await press('Stop');
    await status('idle');
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(await evaluate('authoredTest.nodes.length'), 0);
    await evaluate('authoredTest.delay = 0');
    await selected('Preparation pacing', '5-5');
    await press('Start');
    await status('playing');
    assert(await evaluate("[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')].find(b=>b.textContent==='Start').disabled"));
    await press('Breathe Naturally');
    await eventually(() => evaluate(`${section}.textContent.includes('Natural breathing selected')`));
    await press('Pause');
    await status('paused');
    const holdTime = await evaluate("document.querySelector('[aria-label=\"Authored elapsed and planned\"]').textContent");
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.equal(await evaluate("document.querySelector('[aria-label=\"Authored elapsed and planned\"]').textContent"), holdTime);
    await press('Resume');
    await status('playing');
    await evaluate('authoredTest.contexts[0].suspend()');
    await status('interrupted');
    await eventually(() => evaluate(`!${section}.textContent.includes('Checking the frozen audio position')`));
    const warmInterruption = await evaluate(`![...${section}.querySelectorAll('button')].find(b=>b.textContent==='Resume').disabled`);
    await press(warmInterruption ? 'Resume' : 'Restart');
    await status('playing');
    await evaluate("location.hash = '#home'; true");
    await eventually(() => evaluate('authoredTest.nodes.length === authoredTest.released'));
    assert.equal(await evaluate('authoredTest.contexts.length'), 1);
    await evaluate("location.hash = '#meditate'; true");
    await eventually(() => evaluate("!!document.querySelector('#authored-transport-title')"));
    await call(armProcessorFault, []);
    await press('Start');
    await status('failed');
    assert(await evaluate(`${section}.textContent.includes('audio processor failed')`));
    await eventually(() => evaluate('authoredTest.nodes.length === authoredTest.released'));
    await evaluate('authoredTest.failProcessor = false');
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', script);

    await navigate(preview.url + '#meditate');
    await eventually(() => evaluate("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')"), 20000);
    await cdp.send('Page.reload');
    await eventually(() => evaluate("navigator.serviceWorker.controller!==null && !!document.querySelector('#authored-transport-title')"));
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    const origin = await evaluate('performance.timeOrigin');
    await cdp.send('Page.reload');
    await eventually(() => evaluate(`performance.timeOrigin !== ${origin} && !!document.querySelector('#authored-transport-title')`).catch(() => false));
    await selected('Authored pathway', 'room-to-begin-again');
    await press('Start');
    await status('playing');
    await press('Pause');
    await status('paused');
    await press('Resume');
    await status('playing');
    await eventually(() => evaluate("document.querySelector('[aria-label=\"Authored elapsed and planned\"]').textContent.includes('/ 65:00')"));
    await press('Stop');
    await status('ended early');
    const databases = await evaluate('indexedDB.databases().then(rows=>rows.map(x=>x.name))');
    assert(!databases.includes('breathwork-buddy-authored-evaluation-v1'));
    await evaluate(`[...${section}.querySelectorAll('label')].find(label =>
        label.textContent.includes('Save this evaluation separately from History')).querySelector('input').click(); true`);
    await press('Start');
    await status('playing');
    await press('Pause');
    await status('paused');
    await press('Stop');
    await status('ended early');
    await eventually(() => evaluate(`${section}.textContent.includes('Evaluation saved separately from History.')`));
    assert.equal(await call(tableCount, ['breathwork-buddy-authored-evaluation-v1', 'results']), 1);
    assert.equal(await call(tableCount, ['breathwork-buddy-v2', 'history']), 0);

    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await press('Start');
    await status('playing');
    await press('Pause');
    await status('paused');
    preview.switchDirectory(join(scratch, 'baseline/dist'));
    await evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)");
    await eventually(() => evaluate("document.body.textContent.includes('Finish or stop the authored evaluation to update.')"), 20000);
    assert(!(await evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Update app')")));
    await press('Stop');
    await status('ended early');
    await eventually(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent==='Update app')"));
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Update app').click(); true", true);
    await eventually(() => evaluate("document.readyState==='complete' && !!document.querySelector('.app-shell') && !document.querySelector('#authored-transport-title')"));
    assert.equal(await call(tableCount, ['breathwork-buddy-v2', 'history']), 0);
    result.authoredApp = { offline: true, pausedOffline: true, singleContext: true, interrupted: true, warmInterruption,
        preparationCancellation: true, moduleFailure: true, processorFailure: true, navigationCleanup: true,
        optInRecorded: true, ordinaryHistoryUntouched: true, updateBlockedWhilePaused: true, rollback: true };
}

function tableCount(name, table) {
    return new Promise((resolve, reject) => {
        const create = indexedDB.open(name);
        create.onerror = () => reject(create.error);
        create.onsuccess = () => {
            const db = create.result;
            const count = db.transaction(table).objectStore(table).count();
            count.onsuccess = () => { db.close(); resolve(count.result); };
            count.onerror = () => { db.close(); reject(count.error); };
        };
    });
}

async function armProcessorFault() {
    const test = window.authoredTest;
    const url = URL.createObjectURL(new Blob([`
        class Test extends AudioWorkletProcessor {
            constructor() {
                super();
                this.port.onmessage = ({data}) => {
                    if (data.type === 'prepare') this.port.postMessage({type:'state',status:'ready',
                        position:{frame:0,stage:{id:'test',role:'test',quiet:false},naturalAt:null,canOverride:false}});
                    if (data.type === 'start') this.play = true;
                };
            }
            process() { if (this.play) throw new Error('Authored diagnostic processor exception'); return true; }
        }
        registerProcessor('authored-test-processor-fault', Test);
    `], { type: 'text/javascript' }));
    try { await test.contexts[0].audioWorklet.addModule(url); }
    finally { URL.revokeObjectURL(url); }
    test.failProcessor = true;
}

function instrumentAuthored() {
    const context = window.AudioContext;
    const node = window.AudioWorkletNode;
    const addModule = AudioWorklet.prototype.addModule;
    const stats = window.authoredTest = { contexts: [], nodes: [], released: 0, failModule: false, failProcessor: false, delay: 0 };
    window.AudioContext = class extends context {
        constructor(options) { super(options); stats.contexts.push(this); }
    };
    window.AudioWorkletNode = class extends node {
        constructor(ctx, processor, options) {
            const authored = processor === 'breathward-authored-r21-v1';
            super(ctx, authored && stats.failProcessor ? 'authored-test-processor-fault' : processor, options);
            if (!authored) return;
            stats.nodes.push(this);
            const close = this.port.close.bind(this.port);
            this.port.close = () => { stats.released++; close(); };
        }
    };
    AudioWorklet.prototype.addModule = async function(url, ...rest) {
        if (/authored-worklet-/.test(url)) {
            if (stats.failModule) throw new Error('Injected authored module load failure');
            if (stats.delay) await new Promise(resolve => setTimeout(resolve, stats.delay));
        }
        return addModule.call(this, url, ...rest);
    };
}
