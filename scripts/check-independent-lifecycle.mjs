import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

function instrument(rate) {
    const Context = AudioContext, Worklet = AudioWorkletNode, fetchNative = globalThis.fetch;
    const t = globalThis.independentLifecycle = { contexts: [], nodes: [], events: [], closed: 0, attempts: [],
        holdBowl: false, holdReady: false, corruptTransfer: false, late: [], transfers: [] };
    globalThis.AudioContext = class extends Context {
        constructor(options) { super({ ...options, sampleRate: rate }); t.contexts.push(this); }
    };
    globalThis.fetch = (url, init) => {
        if (!t.holdBowl || !String(url).includes('Singing%20Bowl%20Short%20v1.wav')) return fetchNative(url, init);
        return new Promise(resolve => {
            const attempt = { aborted: false, finished: false };
            t.attempts.push(attempt);
            init?.signal?.addEventListener('abort', () => { attempt.aborted = true; }, { once: true });
            t.late.push(async () => {
                // The injected provider ignores cancellation and can still return real bytes.
                attempt.finished = true;
                resolve(await fetchNative(url));
            });
        });
    };
    globalThis.AudioWorkletNode = class extends Worklet {
        constructor(context, name, options) {
            super(context, name, options);
            if (name !== 'breathward-authored-r21-v1') return;
            const id = t.nodes.length;
            const port = this.port, send = port.postMessage.bind(port), close = port.close.bind(port);
            const item = { id, closed: false, commands: [] };
            t.nodes.push(item);
            port.close = () => { if (!item.closed) { item.closed = true; t.closed++; } close(); };
            port.postMessage = (message, transfer = []) => {
                item.commands.push(message.type);
                if (message.type !== 'prepare') return send(message, transfer);
                const receive = port.onmessage;
                const captureReady = t.holdReady;
                port.onmessage = event => {
                    const data = event.data;
                    t.events.push({ id, ...data });
                    if (captureReady && data.type === 'state' && data.status === 'ready') item.delayed = event;
                    else receive.call(port, event);
                };
                item.deliver = data => receive.call(port, { data });
                if (t.corruptTransfer) message.mix.assets.find(a => a.id === 'signals.bowl-short.1').left[0] = NaN;
                send(message, transfer);
                t.transfers.push({ id, independent: !!message.independent, detached: transfer.every(buffer => buffer.byteLength === 0),
                    count: transfer.length });
            };
        }
    };
}

export async function checkIndependentLifecycle({ cdp, evaluate, navigate, eventually, preview, result }) {
    const runs = result.independentLifecycle = [];
    for (const rate of [44100, 48000]) {
        const row = { rate, checks: [] };
        runs.push(row);
        const injected = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument})(${rate})` });
        try {
            await navigate(preview.url + '?lifecycle=' + rate + '#meditate');
            const section = "document.querySelector('#authored-transport-title').closest('section')";
            const t = 'independentLifecycle';
            const state = value => eventually(() => evaluate(`[...${section}.querySelectorAll('[role=status]')].some(n => n.textContent === ${JSON.stringify(value)})`), 12000);
            const press = label => evaluate(`(() => { const b = [...${section}.querySelectorAll('button')].find(n => n.textContent === ${JSON.stringify(label)});
                if (!b || b.disabled) throw new Error('Unavailable button ' + ${JSON.stringify(label)}); b.click(); return true; })()`, true);
            const checked = label => evaluate(`[...${section}.querySelectorAll('label')].find(n => n.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click(); true`, true);
            await eventually(() => evaluate("!!document.querySelector('#authored-transport-title')"));
            await checked('Use independent setup (preview)');
            assert(await evaluate(`${section}.textContent.includes('Resonant Field') && !/\\bREBAL\\b/.test(${section}.textContent)`));
            await checked('Six preparation bowl markers');

            await evaluate(`${t}.holdBowl = true`);
            await press('Start');
            await eventually(() => evaluate(`${t}.attempts.length === 1`), 12000);
            await press('Stop');
            await state('idle');
            await eventually(() => evaluate(`${t}.attempts[0].aborted`));
            await evaluate(`${t}.holdBowl = false; ${t}.holdReady = true`);
            await press('Start');
            await eventually(() => evaluate(`Boolean(${t}.nodes[0]?.delayed)`), 12000);
            await press('Stop');
            await state('idle');
            assert.equal(await evaluate(`${t}.closed`), 1);
            row.checks.push('Stopped during actual asset preflight; AbortSignal fired. Stopped a second launch with a real transferred buffer and a withheld Ready acknowledgement.');

            await evaluate(`${t}.holdReady = false`);
            await press('Start');
            await state('playing');
            await evaluate(`(async () => {
                await ${t}.late[0]();
                const old = ${t}.nodes[0], ready = old.delayed.data;
                old.deliver(ready);
                old.deliver({type:'progress', position:ready.position});
                old.deliver({type:'terminal', outcome:'ended-early', position:ready.position, usedAssets:[]});
            })()`);
            await state('playing');
            assert.equal(await evaluate(`${t}.nodes.length`), 2);
            assert.equal(await evaluate(`${t}.nodes[1].commands.filter(x=>x==='start').length`), 1);
            assert(await evaluate(`${t}.attempts[0].finished && ${t}.transfers.every(x=>x.independent && x.detached && x.count===2)`));
            row.checks.push('Late asset bytes, stale Ready, progress and terminal acknowledgement did not affect the replacement launch.');

            for (let i = 0; i < 3; i++) {
                await press('Pause');
                await state('paused');
                const held = await evaluate(`${t}.events.filter(x=>x.type==='frozen').at(-1).position.frame`);
                await delay(180);
                assert.equal(await evaluate(`${t}.events.filter(x=>x.type==='frozen').at(-1).position.frame`), held);
                await press('Resume');
                await state('playing');
            }
            row.checks.push('Three trusted pause/resume cycles; frozen score frames remained fixed.');

            await evaluate(`${t}.contexts[0].suspend()`);
            await state('interrupted');
            await eventually(() => evaluate(`!${section}.textContent.includes('Checking the frozen audio position')`));
            const warm = await evaluate(`![...${section}.querySelectorAll('button')].find(n=>n.textContent==='Resume').disabled`);
            await delay(300);
            await state('interrupted');
            await press(warm ? 'Resume' : 'Restart');
            await state('playing');
            row.recovery = warm ? 'trusted resume' : 'trusted restart after no verified recovery';
            await evaluate("location.hash='#home'; true");
            await eventually(() => evaluate(`${t}.nodes.length===${t}.closed`));
            assert.equal(await evaluate(`${t}.contexts.length`), 1);
            row.checks.push('Forced native suspend stayed interrupted until an explicit action. Route exit released all ports.');

            await evaluate("location.hash='#meditate'; true");
            await eventually(() => evaluate("!!document.querySelector('#authored-transport-title')"));
            const selected = await evaluate(`[...${section}.querySelectorAll('label')].find(n=>n.textContent.trim()==='Use independent setup (preview)').querySelector('input').checked`);
            if (!selected) await checked('Use independent setup (preview)');
            const marker = await evaluate(`[...${section}.querySelectorAll('label')].find(n=>n.textContent.trim()==='Six preparation bowl markers').querySelector('input').checked`);
            if (!marker) await checked('Six preparation bowl markers');
            await evaluate(`${t}.corruptTransfer=true`);
            await press('Start');
            await state('failed');
            assert(await evaluate(`${t}.events.some(x=>x.type==='fault' && /Invalid preloaded/.test(x.error))`));
            await eventually(() => evaluate(`${t}.nodes.length===${t}.closed`));
            row.checks.push('Invalid transferred PCM was rejected by the native worklet before playback; ownership was released.');
            row.resources = await evaluate(`({contexts:${t}.contexts.length,nodes:${t}.nodes.length,closed:${t}.closed,transfers:${t}.transfers})`);
            row.passed = true;
            console.log(JSON.stringify(row));
        } finally {
            await cdp.send('Page.removeScriptToEvaluateOnNewDocument', injected);
        }
    }
}
