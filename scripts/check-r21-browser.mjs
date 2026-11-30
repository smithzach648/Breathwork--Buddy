import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAuthoredBrowser } from './check-authored-browser.mjs';
import { checkCombinedBrowser } from './check-combined-browser.mjs';
import { checkCollectionsApp } from './check-collections-browser.mjs';
import { checkRevisedBrowser } from './check-revised-browser.mjs';
import { checkLargestTransfers } from './check-largest-transfers.mjs';
import { checkFullCollectionApp } from './check-full-collection-app.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = resolve(process.argv[2] ?? '../tmp/phase-5b');
const verifyRegistry = process.argv.includes('--registry');
const verifyAuthored = process.argv.includes('--authored');
const narrate = process.argv.includes('--narration-only');
const verifyCombined = process.argv.includes('--combined') || process.argv.includes('--sustained') || narrate;
const sustained = process.argv.includes('--sustained');
const complete = sustained && process.argv.includes('--complete');
const timingOnly = verifyCombined && process.argv.includes('--timing-only');
const appOnly = verifyCombined && process.argv.includes('--app-only');
const focusApp = process.argv.includes('--focus-app');
const executable = process.env.BBW_CHROMIUM ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = '/Breathwork--Buddy/';
const name = 'breathward-integrated-acoustic-r21';
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const references = await readJson(join(root, 'src/test/fixtures/phase-5b-r21-reference.json'));
const vendor = join(root, 'src/audio/acoustic/r21/vendor/runtime');
const sha = text => createHash('sha256').update(text).digest('hex');

async function serve(directory) {
    const types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.webmanifest': 'application/manifest+json',
        '.png': 'image/png', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
    const server = createServer(async (req, res) => {
        try {
            const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
            if (!pathname.startsWith(base)) { res.writeHead(404).end(); return; }
            const file = resolve(directory, decodeURIComponent(pathname.slice(base.length)) || 'index.html');
            if (!file.startsWith(directory + sep)) { res.writeHead(404).end(); return; }
            const contents = await readFile(file);
            res.writeHead(200, {
                'Content-Type': types[extname(file)] ?? 'application/octet-stream',
                'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
                'Cache-Control': 'no-cache',
            }).end(contents);
        } catch { res.writeHead(404).end(); }
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    return { server, url: `http://127.0.0.1:${server.address().port}${base}`,
        switchDirectory: next => { directory = resolve(next); } };
}

async function eventually(check, timeout = 10000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        const result = await check();
        if (result) return result;
        await delay(75);
    }
    throw new Error('Timed out waiting for the browser');
}

async function connect(url) {
    const socket = new WebSocket(url);
    await new Promise((done, reject) => {
        socket.addEventListener('open', done, { once: true });
        socket.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const requests = new Map();
    const observers = new Set();
    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.method) for (const observer of observers) observer(message.method, message.params);
        const pending = requests.get(message.id);
        if (!pending) return;
        requests.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.done(message.result);
    });
    return {
        onEvent: observer => { observers.add(observer); return () => observers.delete(observer); },
        close: () => socket.close(),
        send: (method, params = {}) => new Promise((done, reject) => {
            requests.set(++id, { done, reject });
            socket.send(JSON.stringify({ id, method, params }));
        }),
    };
}

async function runCapture({ launch, checkpoint, length, rate, worklet, name, invalid, testStop, measureTiming, programId }) {
    const context = new AudioContext({ sampleRate: rate });
    const shared = measureTiming && crossOriginIsolated ? new SharedArrayBuffer(8) : undefined;
    const url = shared && URL.createObjectURL(new Blob([`
        onmessage = ({data}) => {
            const slot = new BigInt64Array(data);
            const start = performance.now();
            for (;;) Atomics.store(slot, 0, BigInt(Math.floor((performance.now() - start) * 1000)));
        };
    `], { type: 'text/javascript' }));
    const timer = url && new Worker(url);
    timer?.postMessage(shared);
    let node;
    try {
        await context.resume();
        await context.audioWorklet.addModule(worklet);
        node = new AudioWorkletNode(context, name, { numberOfInputs: 0, outputChannelCount: [2] });
        const results = await new Promise((resolve, reject) => {
            const deadline = setTimeout(() => reject(new Error('Worklet capture deadline')), 18000);
            const finish = value => { clearTimeout(deadline); resolve(value); };
            const encode = samples => {
                const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
                let data = '';
                for (let i = 0; i < bytes.length; i += 8192)
                    data += String.fromCharCode(...bytes.subarray(i, i + 8192));
                return btoa(data);
            };
            let raw;
            let requestedStopAt;
            node.onprocessorerror = () => { clearTimeout(deadline); reject(new Error('Native processor error')); };
            node.port.onmessage = ({ data }) => {
                if (data.type === 'ready') {
                    if (invalid) { finish({ unexpected: 'ready' }); return; }
                    node.connect(context.destination);
                    // Let the native output graph settle before taking the first captured quantum.
                    setTimeout(() => node.port.postMessage({ type: 'start' }), 125);
                }
                if (data.type === 'error') finish({ reason: data.reason });
                if (data.type === 'progress' && testStop && requestedStopAt === undefined) {
                    requestedStopAt = data.rendered;
                    node.port.postMessage({ type: 'stop' });
                }
                if (data.type === 'capture') {
                    let allPeak = 0, nonfinite = 0;
                    for (let i = 0; i < data.left.length; ++i) {
                        if (!Number.isFinite(data.left[i]) || !Number.isFinite(data.right[i])) nonfinite++;
                        allPeak = Math.max(allPeak, Math.abs(data.left[i]), Math.abs(data.right[i]));
                    }
                    raw = { ...data, timings: [...data.timings], allPeak, nonfinite,
                        last: [data.left.at(-1), data.right.at(-1)],
                        left: encode(data.left.subarray(0, 1603)), right: encode(data.right.subarray(0, 1603)) };
                }
                if (data.type === 'ended') finish({ ended: data, raw, requestedStopAt });
            };
            node.port.postMessage({ type: 'prepare', launch, programId, capture: { checkpoint, length, timingClock: shared } });
        });
        return { ...results, actualRate: context.sampleRate };
    } finally {
        node?.port.postMessage({ type: 'dispose' });
        node?.port.close();
        node?.disconnect();
        timer?.terminate();
        if (url) URL.revokeObjectURL(url);
        await context.close();
    }
}

function compare(raw, caseRef) {
    const expected = Buffer.from(caseRef.pcm24, 'base64');
    const ears = [raw.left, raw.right].map(text => Buffer.from(text, 'base64'));
    const maximum = [0, 0];
    let swapped = 0, peak = 0;
    for (const [ear, samples] of ears.entries()) {
        assert.equal(samples.length, expected.length / 6 * 4);
        for (let i = 0; i < samples.length / 4; ++i) {
            const sample = samples.readFloatLE(i * 4);
            assert(Number.isFinite(sample));
            peak = Math.max(peak, Math.abs(sample));
            maximum[ear] = Math.max(maximum[ear], Math.abs(sample - expected.readIntLE(i * 6 + ear * 3, 3) / 2 ** 23));
            swapped = Math.max(swapped, Math.abs(sample - expected.readIntLE(i * 6 + (1 - ear) * 3, 3) / 2 ** 23));
        }
    }
    assert(Math.max(...maximum) < 3e-7);
    assert(peak < 1);
    return { leftError: maximum[0], rightError: maximum[1], swappedError: swapped, peak,
        final: ears.map(ear => ear.readFloatLE(ear.length - 4)) };
}

function compareRegistryPcm(raw, packed) {
    const expected = Buffer.from(packed, 'base64');
    const frames = expected.length / 8;
    const ears = [raw.left, raw.right].map(text => Buffer.from(text, 'base64'));
    const error = [0, 0];
    let swapped = 0;
    for (const [channel, pcm] of ears.entries()) {
        assert.equal(pcm.length, frames * 4);
        for (let i = 0; i < frames; ++i) {
            const actual = pcm.readFloatLE(i * 4);
            assert(Number.isFinite(actual));
            error[channel] = Math.max(error[channel], Math.abs(actual - expected.readFloatLE(i * 8 + channel * 4)));
            swapped = Math.max(swapped, Math.abs(actual - expected.readFloatLE(i * 8 + (1 - channel) * 4)));
        }
    }
    assert(Math.max(...error) < 3e-7);
    return { frames, leftError: error[0], rightError: error[1], swappedError: swapped };
}

function timing(raw) {
    const data = raw.timings.slice(10).sort((a, b) => a - b);
    const at = quantile => data[Math.ceil(data.length * quantile) - 1];
    const quantumMs = raw.quantum / raw.rate * 1000;
    return { clock: raw.clock, callbacks: raw.timings.length, quantum: raw.quantum, quantumMs,
        p95Ms: at(.95), p99Ms: at(.99), maxMs: data.at(-1),
        zeroTimings: data.filter(value => !value).length, timedCallbacks: data.length };
}

function instrument(rate) {
    const NativeContext = window.AudioContext;
    const NativeNode = window.AudioWorkletNode;
    const nativeAddModule = AudioWorklet.prototype.addModule;
    const nativeConnect = AudioNode.prototype.connect;
    const nativeDisconnect = AudioNode.prototype.disconnect;
    const test = window.r21 = { contexts: [], nodes: [], links: [], disposals: [], messages: [],
        failModule: false, failProcessor: false, prepDelay: 0 };
    window.AudioContext = class extends NativeContext {
        constructor(options) { super({ ...options, sampleRate: rate }); test.contexts.push(this); }
    };
    window.AudioWorkletNode = class extends NativeNode {
        constructor(context, processor, options) {
            const integrated = processor === 'breathward-integrated-acoustic-r21';
            super(context, integrated && test.failProcessor ? 'phase-5b-failing-processor' : processor, options);
            if (!integrated) return;
            test.nodes.push(this);
            const post = this.port.postMessage.bind(this.port);
            const close = this.port.close.bind(this.port);
            this.port.postMessage = data => { test.messages.push(data.type); post(data); };
            this.port.close = () => { test.disposals.push(this); close(); };
        }
    };
    AudioWorklet.prototype.addModule = async function (url, ...rest) {
        if (test.failModule && /\/worklet-/.test(url)) throw new Error('Injected module failure');
        if (test.prepDelay && /\/worklet-/.test(url)) await new Promise(done => setTimeout(done, test.prepDelay));
        return nativeAddModule.call(this, url, ...rest);
    };
    AudioNode.prototype.connect = function (target, ...rest) {
        const result = nativeConnect.call(this, target, ...rest);
        if (target instanceof AudioNode) test.links.push([this, target]);
        return result;
    };
    AudioNode.prototype.disconnect = function (target, ...rest) {
        const result = target === undefined ? nativeDisconnect.call(this) : nativeDisconnect.call(this, target, ...rest);
        test.links = test.links.filter(([source, sink]) => source !== this || target !== undefined && sink !== target);
        return result;
    };
}

async function injectProcessorFailure() {
    const source = URL.createObjectURL(new Blob([`
        class FailingProcessor extends AudioWorkletProcessor {
            constructor() {
                super();
                this.port.onmessage = ({ data }) => {
                    if (data.type === 'prepare') this.port.postMessage({ type: 'ready' });
                    if (data.type === 'start') this.started = true;
                };
            }
            process() {
                if (this.started) throw new Error('Intentional browser validation failure');
                return true;
            }
        }
        registerProcessor('phase-5b-failing-processor', FailingProcessor);
    `], { type: 'text/javascript' }));
    try { await r21.contexts[0].audioWorklet.addModule(source); }
    finally { URL.revokeObjectURL(source); }
    r21.failProcessor = true;
}

async function measureAppGain() {
    const { contexts: [context], nodes, links } = window.r21;
    const source = nodes.at(-1);
    const bed = links.find(([from]) => from === source)?.[1];
    const master = links.find(([from]) => from === bed)?.[1];
    if (!bed || !master || !links.some(([from, to]) => from === master && to === context.destination))
        throw new Error('Active bed did not take the shared Master listener route');
    const url = URL.createObjectURL(new Blob([`
        class Tap extends AudioWorkletProcessor {
            buffers = Array.from({ length: 3 }, () => new Float32Array(8192 * 2));
            pos = 0;
            process(inputs) {
                if (inputs.every(input => input.length === 2)) {
                    const size = Math.min(8192 - this.pos, inputs[0][0].length);
                    for (let input = 0; input < inputs.length; ++input)
                        for (let i = 0; i < size; ++i) {
                            this.buffers[input][(this.pos + i) * 2] = inputs[input][0][i];
                            this.buffers[input][(this.pos + i) * 2 + 1] = inputs[input][1][i];
                        }
                    this.pos += size;
                    if (this.pos === 8192) {
                        this.port.postMessage(this.buffers, this.buffers.map(x => x.buffer));
                        return false;
                    }
                }
                return true;
            }
        }
        registerProcessor('phase-5b-diagnostic-tap', Tap);
    `], { type: 'text/javascript' }));
    await context.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    async function capture() {
        const tap = new AudioWorkletNode(context, 'phase-5b-diagnostic-tap', { numberOfInputs: 3, channelCount: 2 });
        const done = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Gain capture deadline')), 4000);
            tap.port.onmessage = event => { clearTimeout(timer); resolve(event.data); };
        });
        try {
            source.connect(tap, 0, 0);
            bed.connect(tap, 0, 1);
            master.connect(tap, 0, 2);
            tap.connect(context.destination);
            const [raw, afterBed, afterMaster] = await done;
            const peak = [0, 0, 0];
            let bedError = 0, masterError = 0, nonfinite = 0;
            for (let i = 0; i < raw.length; ++i) {
                [raw, afterBed, afterMaster].forEach((samples, index) => {
                    if (!Number.isFinite(samples[i])) nonfinite++;
                    peak[index] = Math.max(peak[index], Math.abs(samples[i]));
                });
                bedError = Math.max(bedError, Math.abs(afterBed[i] - raw[i] * bed.gain.value));
                masterError = Math.max(masterError, Math.abs(afterMaster[i] - afterBed[i] * master.gain.value));
            }
            const bytes = new Uint8Array(afterMaster.buffer);
            let encoded = '';
            for (let i = 0; i < bytes.length; i += 8192)
                encoded += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return { peak, bedError, masterError, nonfinite, bed: bed.gain.value, master: master.gain.value, pcm: btoa(encoded) };
        } finally {
            source.disconnect(tap);
            bed.disconnect(tap);
            master.disconnect(tap);
            tap.port.close();
            tap.disconnect();
        }
    }
    const full = await capture();
    const slider = document.querySelector('#integrated-preview-title').closest('section').querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '.4');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(done => setTimeout(done, 320));
    const quieter = await capture();
    return { full, quieter };
}

const qa = await serve(resolve(process.env.BBW_BROWSER_QA_DIR ?? join(scratch, 'qa')));
const preview = await serve(resolve(process.env.BBW_BROWSER_PREVIEW_DIR ?? join(scratch, 'preview')));
const profile = await mkdtemp(join(scratch, 'chromium-'));
const chrome = spawn(executable, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-background-networking',
    'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
let browserLog = '';
chrome.stderr.on('data', data => { browserLog = (browserLog + data).slice(-4000); });
chrome.on('error', error => { browserLog += error.message; });
const result = { raw: [], rejected: [], app: [], performancePass: false };
let cdp;
try {
    const debug = join(profile, 'DevToolsActivePort');
    try { await eventually(async () => access(debug).then(() => true, () => false)); }
    catch { throw new Error(`Chromium could not start (exit ${chrome.exitCode}): ${browserLog}`); }
    const [port] = (await readFile(debug, 'utf8')).trim().split(/\r?\n/);
    const endpoint = `http://127.0.0.1:${port}`;
    result.browser = (await (await fetch(endpoint + '/json/version')).json()).Browser;
    const [page] = await (await fetch(endpoint + '/json/list')).json();
    cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    const evaluate = async (expression, userGesture = false) => {
        const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
        return response.result.value;
    };
    const call = (fn, args, userGesture = false) => evaluate(`(${fn})(${args.map(x => JSON.stringify(x)).join(',')})`, userGesture);
    const navigate = async url => {
        await cdp.send('Page.navigate', { url });
        await eventually(() => evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`).catch(() => false));
    };
    if (focusApp && process.env.BBW_LOCAL_PLAYER_FILE) {
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
        await navigate(pathToFileURL(resolve(process.env.BBW_LOCAL_PLAYER_FILE)).href);
        const player = "document.querySelector('video,audio')";
        await eventually(() => evaluate(`Number.isFinite(${player}?.duration)`));
        assert(await evaluate(`${player}.play().then(()=>true)`, true));
        await eventually(() => evaluate(`${player}.currentTime>.3`));
        assert(await evaluate(`${player}.pause();${player}.paused`));
        const pausedAt = await evaluate(`${player}.currentTime`);
        assert(await evaluate(`${player}.play().then(()=>true)`, true));
        await eventually(() => evaluate(`${player}.currentTime>${pausedAt+.25}`));
        result.localMedia = await evaluate(`({seconds:${player}.duration,pausedAt:${pausedAt},resumedAt:${player}.currentTime,
            readyState:${player}.readyState,offline:!navigator.onLine,urlProtocol:location.protocol})`);
        assert.equal(result.localMedia.urlProtocol,'file:');
        assert(result.localMedia.offline);
    } else if (focusApp && process.env.BBW_PRODUCT_APP === '1') {
        const { checkProductBrowser } = await import('./check-product-browser.mjs');
        await checkProductBrowser({ scratch, preview, cdp, evaluate, call, navigate, eventually, result });
    } else if (focusApp && process.env.BBW_REVISED_BROWSER) {
        await checkRevisedBrowser({scratch,preview,cdp,evaluate,call,navigate,eventually,result});
    } else if (focusApp && process.env.BBW_COMBINED_MEMORY_MATRIX === '1') {
        await checkLargestTransfers({scratch,preview,cdp,evaluate,navigate,eventually,result});
    } else if (focusApp && process.env.BBW_FULL_COLLECTION_APP === '1') {
        await checkFullCollectionApp({qa,cdp,evaluate,eventually,result});
    } else if (focusApp && process.env.BBW_COMBINED_COLLECTION_APP === '1') {
        await checkCollectionsApp({scratch,preview,cdp,evaluate,navigate,eventually,result});
    } else if (focusApp) {
        const { checkFocusApp } = await import('./check-focus-browser.mjs');
        await checkFocusApp({ scratch, preview, cdp, evaluate, navigate, eventually, result });
    } else if (verifyCombined) {
        await checkCombinedBrowser({ scratch, root, qa, preview, cdp, evaluate, call, navigate, eventually, result,
            sustained, complete, timingOnly, appOnly, narrate });
    } else if (verifyAuthored) {
        await checkAuthoredBrowser({ scratch, root, qa, preview, cdp, evaluate, call, navigate, eventually, result });
    } else {
    await navigate(qa.url);
    const worklet = 'assets/' + (await readdir(join(scratch, 'qa/assets'))).find(file => /^worklet-.*\.js$/.test(file));
    for (const [rateString, fixture] of Object.entries(references)) {
        const rate = Number(rateString);
        const launch = await readJson(join(vendor, `focus-21-${rate}.launch.json`));
        for (const caseRef of fixture.cases) {
            const expectedLength = Buffer.from(caseRef.pcm24, 'base64').length / 6;
            const benchmarkSeconds = caseRef.label.startsWith('directed') ? 8 : caseRef.label.startsWith('late') ? 4 : 0;
            const length = benchmarkSeconds ? rate * benchmarkSeconds : expectedLength;
            const native = await call(runCapture, [{ launch, checkpoint: caseRef.checkpoint, worklet, name, rate, length,
                measureTiming: Boolean(benchmarkSeconds) }], true);
            assert.equal(native.actualRate, rate);
            assert.equal(native.raw.startFrame, caseRef.frame);
            assert.equal(native.raw.gaps, 0, `${rate} Hz ${caseRef.label} native graph gaps`);
            assert.equal(native.raw.rendered, length);
            assert(native.raw.allPeak < 1 && native.raw.nonfinite === 0);
            assert.equal(native.ended.rendered, caseRef.frame + length);
            assert.equal(native.ended.complete, caseRef.frame + length === launch.frames);
            const measured = compare(native.raw, caseRef);
            if (caseRef.label === 'final partial quantum') assert(measured.final.every(sample => sample === 0));
            const row = { rate, case: caseRef.label, frame: caseRef.frame, comparedFrames: expectedLength, rendered: length, gaps: native.raw.gaps,
                ...measured, capturePeak: native.raw.allPeak, ...(benchmarkSeconds ? { timing: timing(native.raw) } : {}) };
            result.raw.push(row);
            console.log(JSON.stringify(row));
        }
        const altered = launch.program_json + ' ';
        for (const [label, bad] of [
            ['malformed', null],
            ['modified', { ...launch, program_json: altered }],
            ['truncated', { ...launch, program_json: launch.program_json.slice(0, -1) }],
            ['wrong rate', { ...launch, fs: 96000 }],
            ['unauthorized matching digest', { ...launch, program_json: altered, program_sha256: sha(altered) }],
        ]) {
            const invalid = await call(runCapture, [{ launch: bad, invalid: true, worklet, name, rate, length: 128 }], true);
            assert(invalid.reason);
            result.rejected.push({ rate, case: label, reason: invalid.reason });
        }
        const stable = fixture.cases.find(row => row.label === 'stable Threshold');
        const stop = await call(runCapture, [{ launch, checkpoint: stable.checkpoint, worklet, name, rate, length: rate * 3, testStop: true }], true);
        assert(stop.raw.last.every(sample => sample === 0));
        assert.equal(stop.raw.gaps, 0);
        assert(!stop.ended.complete);
        const observedStopFrames = stop.ended.rendered - stop.requestedStopAt;
        assert(observedStopFrames >= Math.round(rate / 10) && observedStopFrames < Math.round(rate / 10) + rate / 2);
        (result.fade ??= []).push({ rate, observedStopFrames, final: stop.raw.last });
    }
    if (verifyRegistry) {
        const registry = join(root, 'src/audio/acoustic/r21/registry');
        const { programs } = await readJson(join(registry, 'programs.json'));
        const launchSets = Object.fromEntries(await Promise.all([44100, 48000].map(async rate =>
            [rate, await readJson(join(registry, `launches-${rate}.json`))])));
        const cases = await readJson(join(scratch, 'generated/native-reference.json'));
        result.registry = [];
        for (const fixture of cases) {
            const { id, rate, checkpoint, pcm, end } = fixture;
            const pin = programs.find(program => program.id === id).rates[rate].programSha256;
            const launch = launchSets[rate][pin];
            const measureTiming = fixture.name === 'transition' || fixture.name === 'return';
            const length = measureTiming ? rate * 4 : Buffer.from(pcm, 'base64').length / 8;
            const native = await call(runCapture, [{ launch, programId: id, checkpoint, worklet, name, rate, length, measureTiming }], true);
            assert.equal(native.actualRate, rate);
            assert.equal(native.raw.startFrame, checkpoint.frame);
            assert.equal(native.raw.gaps, 0);
            assert.equal(native.raw.rendered, length);
            assert.equal(native.ended.rendered, checkpoint.frame + length);
            assert.equal(native.ended.complete, end);
            assert(native.raw.allPeak < 1 && native.raw.nonfinite === 0);
            if (end) assert(native.raw.last.every(sample => sample === 0));
            const row = { id, rate, case: fixture.name, frame: checkpoint.frame, rendered: length, gaps: native.raw.gaps,
                ...compareRegistryPcm(native.raw, pcm), peak: native.raw.allPeak,
                ...(measureTiming ? { timing: timing(native.raw) } : {}) };
            result.registry.push(row);
            console.log(JSON.stringify(row));
        }
        for (const rate of [44100, 48000]) {
            const program = programs.find(x => x.id === 'room-to-begin-again');
            const launch = launchSets[rate][program.rates[rate].programSha256];
            const rejected = await call(runCapture, [{ launch, programId: 'room-to-notice', invalid: true, worklet, name, rate, length: 128 }], true);
            assert.equal(rejected.reason, 'pinned program digest');
            result.rejected.push({ rate, case: 'wrong registry binding', reason: rejected.reason });
        }
    }
    result.performancePass = [...result.raw, ...(result.registry ?? [])].filter(row => row.timing).every(({ timing: t }) =>
        t.zeroTimings / t.timedCallbacks < .01 && t.p95Ms <= t.quantumMs * .5 && t.p99Ms <= t.quantumMs * .75);
    // The user-facing build has no capture options. Instrument its normal owner and routes.
    for (const rate of [44100, 48000]) {
        const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument})(${rate})` });
        await navigate(preview.url + `?rate=${rate}#meditate`);
        const ready = () => eventually(() => evaluate("!!document.querySelector('#integrated-preview-title')"));
        await ready();
        const expectedMaster = rate === 44100 ? .8 : .5;
        if (rate === 48000) {
            await evaluate("document.querySelector('button[aria-label=Settings]').click(); true");
            await eventually(() => evaluate("!!document.querySelector('input[aria-label=\"Master volume\"]')"));
            await evaluate(`(() => {
                const slider = document.querySelector('input[aria-label="Master volume"]');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '0.5');
                slider.dispatchEvent(new Event('input', { bubbles: true }));
                return Number(slider.value);
            })()`);
            await evaluate("location.hash = '#meditate'; true");
            await ready();
        }
        const press = button => evaluate(`[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')].find(b => b.textContent === '${button}').click(); true`, true);
        const playing = () => eventually(() => evaluate("r21.messages.at(-1) === 'start'"));
        const released = () => eventually(() => evaluate('r21.nodes.length > 0 && r21.nodes.length === r21.disposals.length && !r21.links.some(([from]) => r21.nodes.includes(from))'));
        await evaluate('r21.failModule = true');
        await press('Start');
        await eventually(() => evaluate("document.querySelector('#integrated-preview-title').closest('section').querySelector('[role=alert]')?.textContent.includes('Injected module failure')"));
        await evaluate('r21.failModule = false; r21.prepDelay = 400');
        await press('Start');
        await press('Stop');
        await delay(500);
        assert.equal(await evaluate('r21.nodes.length'), 0);
        await evaluate('r21.prepDelay = 0');
        await press('Start');
        await playing();
        await delay(1300);
        const gain = await call(measureAppGain, []);
        for (const [label, values] of Object.entries(gain)) {
            assert(values.peak[0] > 0 && values.peak[2] < 1 && values.nonfinite === 0);
            assert(values.bedError < 3e-7 && values.masterError < 3e-7);
            assert(Math.abs(values.master - expectedMaster) < .00001);
            await writeFile(join(scratch, `browser-output-${rate}-${label}.f32le`), Buffer.from(values.pcm, 'base64'));
            delete values.pcm;
        }
        assert.equal(gain.full.bed, 1);
        assert(Math.abs(gain.quieter.bed - .4) < .00001);
        await press('Stop');
        await released();
        await press('Start');
        await playing();
        await evaluate('r21.contexts[0].suspend()');
        await released();
        await eventually(() => evaluate("document.querySelector('#integrated-preview-title').closest('section').querySelector('[role=alert]')?.textContent.includes('interrupted')"));
        await call(injectProcessorFailure, []);
        await press('Start');
        await eventually(() => evaluate("document.querySelector('#integrated-preview-title').closest('section').querySelector('[role=alert]')?.textContent.includes('processor stopped')"));
        await released();
        await evaluate('r21.failProcessor = false');
        await press('Start');
        await playing();
        await evaluate("location.hash = '#home'");
        await released();
        const owner = await evaluate(`({
            contexts:r21.contexts.length, nodes:r21.nodes.length, disposals:r21.disposals.length,
            restoredLegacyTrim:r21.links.some(([from,to])=>from instanceof GainNode && to instanceof GainNode && to.gain.value===.25),
            workletMessages:r21.messages
        })`);
        assert.equal(owner.contexts, 1);
        assert.equal(owner.nodes, 4);
        assert.equal(owner.disposals, 4);
        assert(owner.restoredLegacyTrim);
        assert(owner.workletMessages.includes('stop'));
        const history = await evaluate(`new Promise((resolve, reject) => {
            const request = indexedDB.open('breathwork-buddy-v2');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                const count = db.transaction('history').objectStore('history').count();
                count.onerror = () => { db.close(); reject(count.error); };
                count.onsuccess = () => { db.close(); resolve(count.result); };
            };
        })`);
        assert.equal(history, 0);
        owner.history = history;
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument', script);
        result.app.push({ rate, gain, owner });
        console.log(JSON.stringify({ rate, gain, owner }));
    }
    await navigate(preview.url + '#meditate');
    await eventually(() => evaluate("navigator.serviceWorker.getRegistration().then(registration => registration?.active?.state === 'activated')"), 20000);
    await cdp.send('Page.reload');
    await eventually(() => evaluate("navigator.serviceWorker.controller !== null"));
    const cached = await evaluate("caches.keys().then(keys => Promise.all(keys.map(async key => (await (await caches.open(key)).keys()).map(request => request.url)))).then(groups => groups.flat())");
    assert(cached.some(url => /\/assets\/_virtual_r21-preview-assets-.*\.js/.test(url)));
    assert(cached.some(url => /\/assets\/worklet-.*\.js/.test(url)));
    // Reload, then confirm first worklet use and its dynamic assets are cache hits without network.
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    const beforeReload = await evaluate('performance.timeOrigin');
    await cdp.send('Page.reload');
    await eventually(() => evaluate(`performance.timeOrigin !== ${beforeReload} && document.querySelector('#integrated-preview-title') !== null`).catch(() => false));
    await evaluate("[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')][0].click(); true", true);
    await eventually(() => evaluate("document.querySelector('[aria-label=\"Elapsed and planned playback\"]')?.textContent === '0:01 / 54:00'"), 12000);
    await evaluate("[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')][1].click(); true", true);
    result.offline = true;
    if (verifyRegistry) {
        const selector = "document.querySelector('#integrated-preview-title').closest('section').querySelector('select')";
        await eventually(() => evaluate(`!${selector}.disabled`));
        assert.equal(await evaluate(`${selector}.value`), 'focus-21-pathway-example');
        await evaluate(`(() => {
            const select = ${selector};
            select.value = 'room-to-begin-again';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await eventually(() => evaluate("document.querySelector('[aria-label=\"Elapsed and planned playback\"]')?.textContent === '0:00 / 65:00'"));
        await evaluate("[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')][0].click(); true", true);
        await eventually(() => evaluate("document.querySelector('[aria-label=\"Elapsed and planned playback\"]')?.textContent === '0:01 / 65:00'"), 12000);
        assert.equal(await evaluate(`${selector}.disabled`), true);
        await evaluate("[...document.querySelector('#integrated-preview-title').closest('section').querySelectorAll('button')][1].click(); true", true);
        result.registryOffline = true;
    }
    }
} finally {
    const rateSuffix = ['44100', '48000'].includes(process.env.BBW_SUSTAIN_RATE) ? '-' + process.env.BBW_SUSTAIN_RATE : '';
    const name = sustained ? (complete ? 'complete' : 'sustained') + rateSuffix + '-validation.json' :
        focusApp ? (process.env.BBW_LOCAL_PLAYER_FILE ? 'LOCAL_MEDIA_PLAYER_VALIDATION.json' :
            process.env.BBW_PRODUCT_APP === '1' ? 'integrated-app-validation.json' :
            process.env.BBW_REVISED_BROWSER ? 'revised-browser-'+process.env.BBW_REVISED_BROWSER+'.json' :
            process.env.BBW_FULL_COLLECTION_APP === '1' ? 'full-app'+rateSuffix+'-validation.json' :
            process.env.BBW_COMBINED_MEMORY_MATRIX === '1' ? 'largest-transfers-validation.json' :
            process.env.BBW_COMBINED_COLLECTION_APP === '1' ? 'combined-collections-app.json' : 'focus-app-validation.json') : narrate ?
            process.env.BBW_NARRATION_REPORT ?? (process.env.BBW_NARRATION_CASES === 'bed-reference' ? 'narration-bed-reference-validation.json' : 'narration-validation.json') :
            timingOnly ? 'combined-timing-validation.json' : appOnly ? (process.env.BBW_REVISED_STARTUP === '1' ? 'revised-ordinary-startup.json' :
            process.env.BBW_COLLECTION_STARTUP === '1' ? 'combined-ordinary-startup.json' :
            process.env.BBW_AUDITION_APP_STARTUP === '1' ? 'ordinary-startup-validation.json' :
            process.env.BBW_INDEPENDENT_LIFECYCLE === '1' ? 'independent-lifecycle-validation.json' : 'combined-app-validation.json') :
            verifyCombined ? 'combined-validation.json' : 'browser-validation.json';
    await writeFile(join(scratch, name), JSON.stringify(result, null, 2) + '\n');
    cdp?.close();
    chrome.kill();
    qa.server.close();
    preview.server.close();
}
if (sustained) assert(result.sustainedPass, 'Sustained authored playback did not clear its checks');
else if (!appOnly && !focusApp) assert(result.performancePass, 'Native callback timing did not clear the R2.1 gate');
