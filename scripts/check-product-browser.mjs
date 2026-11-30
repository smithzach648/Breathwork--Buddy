import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function observe(rate) {
    const NativeContext = AudioContext, NativeWorklet = AudioWorkletNode;
    const observation = window.productQA = { contexts: [], launches: [], active: 0, maxActive: 0, files: [], failure: '' };
    window.AudioContext = class extends NativeContext {
        constructor(options) {
            super({ ...options, sampleRate: rate });
            observation.contexts.push(this);
        }
    };
    window.AudioWorkletNode = class extends NativeWorklet {
        constructor(context, name, options) {
            super(context, name, options);
            if (name !== 'breathward-authored-r21-v1') return;
            observation.maxActive = Math.max(observation.maxActive, ++observation.active);
            const close = this.port.close.bind(this.port);
            this.port.close = () => { observation.active--; close(); };
            const post = this.port.postMessage.bind(this.port);
            this.port.postMessage = (message, transfer) => {
                if (message.type === 'prepare') observation.launches.push({
                    rate: context.sampleRate, launch: message.launch, revised: message.revised, independent: message.independent,
                    decodedSpeechBytes: message.mix.elder?.assets.reduce((sum, asset) => sum + asset.left.byteLength, 0) ?? 0,
                    recordings: message.mix.elder?.assets.map(asset => asset.recordingKey) ?? [],
                    melodicAssets: message.mix.assets.filter(asset => asset.id.startsWith('felt.melodic.')).map(asset => asset.id),
                });
                post(message, transfer);
            };
        }
    };
    const fetchOriginal = window.fetch;
    window.fetch = function (input, options) {
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
        if (url.includes('/elder-preview/')) {
            observation.files.push(url.split('/').at(-1));
            if (url.endsWith('.flac') && observation.failure === 'hold' && observation.files.length > 4)
                return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
            if (url.endsWith('.flac') && observation.failure === 'corrupt') {
                observation.failure = '';
                return Promise.resolve(new Response('invalid resource'));
            }
        }
        return fetchOriginal.call(this, input, options);
    };
}

function rows(database, names, records = {}) {
    return new Promise((resolve, reject) => {
        const open = records.sessions ? indexedDB.open(database, 10) : indexedDB.open(database);
        open.onupgradeneeded = () => {
            if (records.sessions) open.result.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result, result = {};
            const tx = db.transaction(names, Object.keys(records).length ? 'readwrite' : 'readonly');
            tx.oncomplete = () => { db.close(); resolve(result); };
            tx.onerror = () => { db.close(); reject(tx.error); };
            for (const name of names) {
                const store = tx.objectStore(name);
                if (records[name]) store.put(records[name]);
                const request = store.getAll();
                request.onsuccess = () => { result[name] = request.result; };
            }
        };
    });
}

export async function checkProductBrowser({ scratch, preview, cdp, evaluate, call, navigate, eventually, result }) {
    const qa = result.product = { workflows: {}, viewports: {}, evidence: {} };
    const pack = JSON.parse(await readFile(join(scratch, 'integrated', 'elder-preview', '3.0.0', 'manifest.json'), 'utf8'));
    const earlier = JSON.parse(await readFile(join(scratch, '..', 'phase-5f1d', 'revised-browser-certified-app.json'), 'utf8'));
    const historical = earlier.revisedApp.history.find(row => row.schema === 'bbw.authored-practice-result/3.0.0');
    assert(historical);
    const mark = (name, evidence = true) => { qa.workflows[name] = evidence; console.log(name); };
    const position = (label, root) => `[...document.querySelectorAll(${JSON.stringify(root ?? 'button')})].find(el=>el.textContent.trim()===${JSON.stringify(label)})`;
    async function wait(expression, timeout = 20000) {
        return eventually(() => evaluate(expression).catch(() => false), timeout).catch(async error => {
            throw new Error(`${expression.slice(0, 120)}: ${error.message}; ${await evaluate('document.body.innerText.slice(-1800)').catch(() => '')}`);
        });
    }
    async function press(label, root) {
        const el = position(label, root);
        await wait(`!!(${el}) && !(${el}).disabled`);
        await evaluate(`(${el}).click();true`, true);
    }
    const has = (text, selector = 'body', timeout) => wait(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)})`, timeout);
    const status = label => has(label, '.collection-resources .resource-status', 90000);
    const phase = label => wait(`document.querySelector('.suite-active [role=status]')?.textContent===${JSON.stringify(label)}`);
    const select = (label, value) => call((label, value) => {
        const el = [...document.querySelectorAll('select')].find(node => node.parentElement.textContent.trim().startsWith(label));
        if (!el || ![...el.options].some(option => option.value === value)) throw new Error('Unknown option ' + label + ' / ' + value);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [label, value], true);
    const input = (selector, value) => call((selector, value) => {
        const field = document.querySelector(selector);
        const prototype = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }, [selector, value], true);
    const capture = async (id, width, height, mobile = false) => {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        if (height < 450) await evaluate("document.querySelector('.suite-setup h2')?.scrollIntoView({block:'start'});true");
        const evidence = await evaluate(`({ width:innerWidth, height:innerHeight, bodyWidth:document.documentElement.scrollWidth,
            buttons:[...document.querySelectorAll('.meditation-choices nav button')].map(el=>{
                const r=el.getBoundingClientRect();
                return {label:el.textContent.trim(),height:r.height,pointerReachable:el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
            }) })`);
        const file = `screenshot-${id}.png`;
        const picture = await cdp.send('Page.captureScreenshot', { captureBeyondViewport: false });
        await writeFile(join(scratch, 'validation', file), Buffer.from(picture.data, 'base64'));
        qa.viewports[id] = { ...evidence, file, fits: evidence.bodyWidth <= evidence.width };
        assert(qa.viewports[id].fits);
        if (height >= 844) assert(evidence.buttons.every(button => button.height >= 44 && button.pointerReachable));
    };
    const data = (records = {}) => call(rows, ['breathwork-buddy-v2', ['preferences', 'history', 'journal', 'routines'], records]);
    const authored = () => call(rows, ['breathwork-buddy-authored-history-v1', ['sessions']]).then(data => data.sessions);
    const homeMeditate = () => evaluate("[...document.querySelectorAll('.path-row')].find(b=>b.querySelector('strong')?.textContent==='Meditate').click();true", true);
    const collections = () => has('Living Substrate', '.meditation-choices');
    const setup = async (collection, title) => {
        await collections();
        const begin = Date.now();
        await press(collection, '.meditation-choices button');
        await wait("document.querySelectorAll('[aria-labelledby=focus-practice-title] .suite-card').length===6");
        qa.evidence[collection] = await evaluate("[...document.querySelectorAll('[aria-labelledby=focus-practice-title] .suite-card h3')].map(el=>el.innerText)");
        (qa.evidence.navigation ??= []).push({ collection, collectionClickToCatalogMs: Date.now() - begin });
        await press('Choose ' + title);
    };
    const start = async (collection, title) => {
        const time = Date.now();
        await press('Start ' + collection);
        await phase('Playing');
        const recorded = await evaluate('productQA.launches.at(-1)');
        assert(recorded);
        qa.evidence[title] = { ...recorded, startToPlayingMs: Date.now() - time };
        return recorded;
    };
    const finish = async () => {
        await press('Stop');
        await phase('Ended early');
        await has('Saved to Practice history.', '.suite-active');
        assert.equal(await evaluate('productQA.active'), 0);
    };
    const network = offline => cdp.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const control = () => wait('!!navigator.serviceWorker.controller');

    await cdp.send('Network.enable');
    await navigate(preview.url);
    await wait("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')", 90000);
    if (!await evaluate('!!navigator.serviceWorker.controller')) {
        await cdp.send('Page.reload');
        await control();
    }
    await press('Reflect', '.bottom-nav button');
    await press('Write a note');
    await input('textarea[aria-label="Your words"]', 'Phase 5G local upgrade note.');
    await press('Save reflection');
    await has('Phase 5G local upgrade note.');
    const routine = { id: 'phase-5g-routine', name: 'Saved before integration', createdAt: '2026-10-09T12:00:00Z', updatedAt: '2026-10-09T12:00:00Z',
        stages: [{ id: 'block', kind: 'patterned', presetId: 'box', cycles: 5, durationSeconds: 80 }] };
    const history = { id: 'phase-5g-history', routineId: 'box', startedAt: '2026-10-09T12:00:00Z',
        endedAt: '2026-10-09T12:01:00Z', actualDurationSeconds: 60, outcome: 'completed', stagesCompleted: 4 };
    const seeded = await data({ routines: routine, history });
    await call(rows, ['breathwork-buddy-authored-history-v1', ['sessions'], { sessions: historical }]);
    assert(seeded.journal.some(entry => entry.text === 'Phase 5G local upgrade note.'));
    await evaluate("localStorage.setItem('breathward-ui-v1', JSON.stringify({favorites:['box'],last:'box'}));true");
    await press('Home', '.bottom-nav button');
    await press('Begin a breathing practice');
    await select('Practice narration', 'off');
    const before = await wait('(async()=>{const r=await (' + rows + ")('breathwork-buddy-v2',['preferences','history','journal','routines']);return r.preferences[0]?.practiceNarration==='off' && r})()");
    const previousFavorites = await evaluate("JSON.parse(localStorage.getItem('breathward-ui-v1')).favorites");
    preview.switchDirectory(join(scratch, 'integrated'));
    let observation = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${observe})(48000)` });
    await evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)');
    await press('Update app');
    await control();
    await wait('!!window.productQA');
    assert.deepEqual(await data(), before);
    assert.deepEqual(await authored(), [historical]);
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('breathward-ui-v1')).favorites"), previousFavorites);
    assert(previousFavorites.includes('box'));
    mark('G populated installation upgrade', { sameOrigin: true, dataStores: Object.keys(before),
        rows: Object.fromEntries(Object.entries(before).map(([key, value]) => [key, value.length])),
        routineAndHistoryAreSeededFixtures: true, journalAndPreferenceWrittenInOriginalUi: true, existingFavorite: 'box',
        retainedAuthoredSchema: historical.schema });

    await press('Home', '.bottom-nav button');
    await press('Return to this practice');
    await press('Choose another cycle count', 'summary');
    await input('#breathing-cycles', '1');
    await press('Start practice');
    await has('1 of 1 complete breathing cycles', 'body', 42000);
    assert.equal(await evaluate('productQA.files.length'), 0);
    assert.equal((await data()).history.length, before.history.length + 1);
    mark('A ordinary breathwork completed without downloads', { completedCycles: 1 });
    await press('Home', '.bottom-nav button');
    await homeMeditate();
    await collections();
    assert.equal(await evaluate("document.querySelectorAll('main h1').length"), 1);
    await capture('desktop-meditation-library', 1440, 1000);
    assert(await evaluate(`(() => {
        const selected = document.querySelector('.meditation-choices nav [aria-pressed="true"]');
        const inactive = document.querySelector('.meditation-choices nav [aria-pressed="false"]');
        return getComputedStyle(selected).backgroundColor !== getComputedStyle(inactive).backgroundColor;
    })()`));
    await evaluate("document.querySelector('.meditation-choices nav button').focus();true");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    qa.evidence.keyboard = await evaluate(`({ label:document.activeElement.textContent.trim(), focusVisible:document.activeElement.matches(':focus-visible'),
        outline:getComputedStyle(document.activeElement).outlineStyle })`);
    assert.deepEqual(qa.evidence.keyboard, { label: 'Focus Practice', focusVisible: true, outline: 'solid' });
    await setup('Focus Practice', 'Settle Into Support');
    await has('29:00', '.suite-setup');
    await has('Guided preparation · Guided Arrival', '.suite-setup');
    assert(await evaluate("document.querySelector('.suite-setup button.primary').disabled"));
    await capture('mobile-portrait-focus-setup', 390, 844, true);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"));
    await capture('mobile-landscape-focus-setup', 844, 390, true);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await status('Available to download');
    await evaluate("productQA.failure='hold';true");
    await press('Download Focus Practice');
    await wait('productQA.files.length>4');
    await press('Pause download');
    await status('Download incomplete');
    await cdp.send('Page.reload');
    await control();
    await setup('Focus Practice', 'Settle Into Support');
    await status('Download incomplete');
    assert(await evaluate("document.querySelector('.suite-setup button.primary').disabled"));
    await evaluate("productQA.failure='corrupt';true");
    await press('Retry download');
    await status('Invalid resources');
    await press('Retry download');
    await status('Ready offline');
    mark('F interrupted and corrupt resource recovery');
    await network(true);
    await cdp.send('Page.reload');
    await control();
    await setup('Focus Practice', 'Settle Into Support');
    await status('Ready offline');
    const focus = await start('Focus Practice', 'focusGuided');
    assert.equal(focus.rate, 48000);
    assert.equal(focus.revised.options.arrival, 'guided');
    assert.equal(focus.revised.options.bowlDb, 4);
    if (process.env.BBW_EXPECT_ECB_PROFILE) assert.equal(focus.revised.presentation, process.env.BBW_EXPECT_ECB_PROFILE);
    assert(focus.recordings.length > 0);
    await press('Home', '.bottom-nav button');
    assert.equal(await evaluate('location.hash'), '#meditate');
    await press('Pause');
    await phase('Paused');
    await press('Resume');
    await phase('Playing');
    await evaluate('productQA.contexts.at(-1).suspend().then(()=>true)');
    await phase('Interrupted');
    await press('Resume');
    await phase('Playing');
    await wait("document.querySelector('.suite-active [role=timer]')?.innerText.startsWith('0:18')", 38000);
    await finish();
    const current = (await authored()).find(row => row.id !== historical.id);
    assert(current.usedAssets.includes(pack.supplemental.bindings['arrival.welcome|settle-into-support'].recordingKey));
    assert.equal(await evaluate('productQA.files.length'), 0);
    assert.equal(await evaluate('productQA.contexts.length'), 1);
    assert.equal(await evaluate('productQA.maxActive'), 1);
    mark('B Guided Focus offline playback with Elder welcome', { historySchema: current.schema, usedAssets: current.usedAssets });
    await press('Write a reflection');
    await input('textarea[aria-label="Your words"]', 'Offline authored reflection.');
    await press('Save reflection');
    await has('Offline authored reflection.');
    assert.equal((await data()).journal.find(entry => entry.text === 'Offline authored reflection.').sessionId, current.id);
    await press('Practice history', '[role=tab]');
    await has('Settle Into Support', '[aria-label="Authored practice history"]');
    await press('Use these settings');
    await has('29:00', '.suite-setup');
    assert.equal(await evaluate('productQA.active'), 0);
    mark('E offline relaunch, authored history and linked reflection', { networkDisabled: true, elderNetworkRequests: 0, replayRequiresStart: true });
    await network(false);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: observation.identifier });
    observation = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${observe})(44100)` });
    await cdp.send('Page.reload');
    await control();
    await setup('Living Substrate', 'The Warmth Returns');
    await press('About this journey', 'summary');
    await capture('mobile-portrait-living-orientation', 390, 844, true);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await press('Customize this journey', 'summary');
    await select('Arrival', 'skip');
    await select('Preparation guidance', 'familiar');
    await select('Narrative register', 'poetic');
    await has('25:00', '.suite-setup');
    await press('Download Living Substrate');
    await status('Ready offline');
    const priorFetches = await evaluate('productQA.files.length');
    await network(true);
    const warmth = await start('Living Substrate', 'livingPoeticSkip');
    assert.equal(warmth.rate, 44100);
    assert.equal(warmth.revised.options.arrival, 'skip');
    assert.equal(warmth.revised.options.bowlDb, 4);
    if (process.env.BBW_EXPECT_ECB_PROFILE) assert.equal(warmth.revised.presentation, process.env.BBW_EXPECT_ECB_PROFILE);
    assert.equal(warmth.independent.options.prepGuidance, 'familiar');
    assert.equal(warmth.independent.options.register, 'poetic');
    assert(warmth.recordings.includes(pack.bindings['living-substrate.warmth-returns|*|collection|affirmation-guide'].recordingKey));
    await has('0:03', '.suite-active [role=timer]');
    await finish();
    assert.equal(await evaluate('productQA.files.length'), priorFetches);
    await network(false);
    assert((await authored()).some(row => row.scope === 'living-substrate' && row.usedAssets.includes('signals.bowl-short.1')));
    mark('C Living Substrate Poetic, canonical affirmation selection and +4 dB bowl', { renderedBowlMarker: true, affirmationTransferred: true, offlineAtStart: true });
    mark('D Skip and Familiar configured independently', { seconds: 1500, recorded: warmth.independent.options });
    assert.equal(await evaluate('productQA.maxActive'), 1);
    assert.equal(await evaluate('productQA.contexts.length'), 1);
    mark('H pause, suspension, resume, repeated launch, navigation guard and released renderer');
    await navigate(preview.url + '#settings');
    await has('Offline journeys');
    await press('Remove Living Substrate audio');
    await press('Remove downloaded audio');
    await wait("[...document.querySelectorAll('.collection-resources .resource-status')].every((el,i)=>el.textContent.includes(i===0?'Ready offline':'Available to download'))");
    assert((await data()).journal.some(entry => entry.text === 'Offline authored reflection.'));
    const installed = await evaluate('caches.keys()');
    assert(installed.some(key => key.endsWith('/shared')));
    assert(!installed.some(key => key.endsWith('/living-substrate')));
    await press('Download Living Substrate');
    await wait("[...document.querySelectorAll('.collection-resources .resource-status')].every(el=>el.textContent==='Ready offline')");
    qa.evidence.browserStorage = await evaluate(`Promise.all([navigator.storage.estimate(), navigator.storage.persisted(), caches.keys()])`);
    mark('I removal kept shared assets, other collection and local data; redownload ready');

    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: observation.identifier });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${observe})(48000)` });
    await navigate(preview.url + '#meditate');
    await cdp.send('Page.reload');
    await control();
    await setup('Focus Practice', 'Room to Begin Again');
    await press('Customize this journey', 'summary');
    await select('Preparation breathing', '5-5');
    await select('Preparation guidance', 'guided');
    await select('Journey and return guidance', 'guided');
    await select('Arrival', 'guided');
    await call(() => {
        for (const label of document.querySelectorAll('.suite-setup label')) {
            const check = label.querySelector('input[type=checkbox]');
            if (check && /completed a full introductory|choose to start this pilot|Soft Felt pacing notes/.test(label.innerText) && !check.checked) check.click();
        }
    }, [], true);
    if (process.env.BBW_PHASE_6 === '1') await network(true);
    const largest = await start('Focus Practice', 'largestFocus48');
    assert.equal(largest.decodedSpeechBytes, 70894080);
    assert.equal(largest.rate, 48000);
    if (process.env.BBW_PHASE_6 === '1') {
        assert.equal(largest.revised.options.pacingProfile, 'bbw.preparation-felt-pentatonic/1.0.0');
        assert.equal(largest.melodicAssets.length, 7);
    }
    await finish();
    if (process.env.BBW_PHASE_6 === '1') await network(false);
    mark('Largest qualified transfer repeated in integrated app', { decodedSpeechBytes: largest.decodedSpeechBytes });

    await press('Independent practice', '.meditation-choices button');
    await press('Open meditation timer');
    await press('Start meditation');
    await press('End Early');
    await has('Ended early', 'main h1');
    assert.equal(await evaluate('productQA.active'), 0);
    mark('Existing meditation timer starts after authored teardown');

    if (process.env.BBW_PHASE_6 === '1') {
        const directory = join(scratch, 'browser-downloads');
        await mkdir(directory, {recursive:true});
        await cdp.send('Browser.setDownloadBehavior', { behavior:'allow', downloadPath:directory, eventsEnabled:true });
        const events = [];
        const unsubscribe = cdp.onEvent((method, params) => {
            if (method.startsWith('Browser.download')) events.push({method, ...params});
        });
        try {
            await press('Home', '.bottom-nav button');
            await homeMeditate();
            await setup('Focus Practice', 'Settle Into Support');
            await press('Export as audio', 'summary');
            const beforeAudio = await authored();
            const action = "document.querySelector('a[download$=\".mp3\"]').click();true";
            await cdp.send('Network.emulateNetworkConditions', { offline:false, latency:50, downloadThroughput:200000, uploadThroughput:-1 });
            await evaluate(action,true);
            const started = await eventually(() => events.find(event => event.method==='Browser.downloadWillBegin'),15000);
            await cdp.send('Browser.cancelDownload', { guid:started.guid });
            await eventually(() => events.some(event => event.guid===started.guid && event.state==='canceled'),15000);
            await network(false);
            await evaluate(action,true);
            const second = await eventually(() => events.find(event => event.method==='Browser.downloadWillBegin' && event.guid!==started.guid),15000);
            await eventually(() => events.some(event => event.guid===second.guid && event.state==='completed'),35000);
            const saved = await readFile(join(directory,second.suggestedFilename));
            const expected = await readFile(join(scratch,'standalone',second.suggestedFilename));
            const digest = bytes => createHash('sha256').update(bytes).digest('hex');
            assert.equal(digest(saved),digest(expected));
            assert.deepEqual(await authored(),beforeAudio);
            assert.equal(await evaluate('productQA.active'),0);
            mark('Canonical MP3 download canceled and saved by Chrome without playing or changing history',
                { file:second.suggestedFilename, bytes:saved.length, sha256:digest(saved) });
        } finally { unsubscribe(); }
        await press('Saved','.bottom-nav button');
        await press('My Routines');
        await press('Import a routine file','summary');
        const beforeRoutine = await data();
        await cdp.send('DOM.enable');
        const { root } = await cdp.send('DOM.getDocument');
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId:root.nodeId, selector:'input[type=file]' });
        await cdp.send('DOM.setFileInputFiles', { nodeId, files:[join(scratch,'phase-6-example.routine.json')] });
        await has('Imported “Saved before integration (2)”.');
        const afterRoutine = await data();
        assert.equal(afterRoutine.routines.length,beforeRoutine.routines.length+1);
        assert.deepEqual(afterRoutine.history,beforeRoutine.history);
        await evaluate(`[...document.querySelectorAll('.routine-list li')].find(row=>row.querySelector('h2')?.innerText==='Saved before integration (2)')
            .querySelectorAll('button').values().find(button=>button.innerText==='Export routine file').click();true`,true);
        const routineFile = await eventually(() => readFile(join(directory,'saved-before-integration-2.routine.json')).catch(() => false),15000);
        assert.equal(JSON.parse(routineFile).routine.stages.length,3);
        mark('Routine configuration imported and exported through normal controls without changing History');
    }
}
