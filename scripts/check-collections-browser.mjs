import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkCollectionsApp({ scratch, preview, cdp, evaluate, navigate, eventually, result }) {
    const evidence = result.collectionsApp = {};
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
        const NativeContext=AudioContext, Node=AudioWorkletNode;
        const stats=window.collectionAudio={contexts:[],active:0,created:0,released:0,maxActive:0,selected:[],posts:[],faults:[]};
        const realFetch=fetch;
        window.fetch=(url,opts)=> {
            const target=String(url);
            if (!target.includes('/elder-preview/')) return realFetch(url,opts);
            stats.selected.push(target.split('/').pop());
            if (target.endsWith('/manifest.json') && window.testManifest==='stall') {
                return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{stats.faults.push('aborted manifest');reject(opts.signal.reason);},{once:true}));
            }
            if (target.endsWith('/manifest.json') && window.testManifest==='invalid') return Promise.resolve(new Response('{}'));
            return realFetch(url,opts);
        };
        window.AudioContext=class extends NativeContext{constructor(options){super(options);stats.contexts.push(this);}};
        window.AudioWorkletNode=class extends Node{
            constructor(context,name,options){super(context,name,options);
                if(name!=='breathward-authored-r21-v1')return;
                const port=this.port, close=port.close.bind(port), send=port.postMessage.bind(port);
                stats.created++; stats.maxActive=Math.max(stats.maxActive,++stats.active);
                let closed=false;
                port.close=()=>{if(!closed){closed=true;stats.active--;stats.released++;} close();};
                port.postMessage=(message,xfer)=> {
                    if(message.type==='prepare')stats.posts.push({ edition:message.mix.elder ? JSON.parse(message.mix.elder.manifest).id : null,
                        template:message.launch.templateId, speechBytes:message.mix.elder?.assets.reduce((n,x)=>n+x.left.byteLength,0) ?? 0,
                        keys:message.mix.elder?.assets.map(x=>x.recordingKey) ?? [] });
                    send(message,xfer);
                };
            }
        };
    })()`});
    const button = label => `[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===${JSON.stringify(label)})`;
    const press = label => evaluate(`${button(label)}.click(); true`,true);
    const disabled = label => evaluate(button(label)+'.disabled');
    const status = label => eventually(() => evaluate(`[...document.querySelectorAll('.suite-active [role=status]')].some(node=>node.textContent===${JSON.stringify(label)})`),25000);
    const set = (label,value) => evaluate(`(() => {
        const el=[...document.querySelectorAll('.suite-setup select')].find(node=>node.parentElement.textContent.startsWith(${JSON.stringify(label)}));
        el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));return true;
    })()`,true);
    const check = label => evaluate(`[...document.querySelectorAll('.suite-setup label')].find(node=>node.textContent.includes(${JSON.stringify(label)})).querySelector('input').click(); true`,true);
    const stored = () => evaluate(`new Promise((resolve,reject)=>{
        const req=indexedDB.open('breathwork-buddy-authored-history-v1');
        req.onerror=()=>reject(req.error);req.onsuccess=()=>{
            const db=req.result;
            if (!db.objectStoreNames.contains('sessions')) { db.close(); resolve([]); return; }
            const list=db.transaction('sessions').objectStore('sessions').getAll();
            list.onerror=()=>reject(list.error);
            list.onsuccess=()=>{db.close();resolve(list.result);};
        };
    })`);
    async function countCards(heading) {
        await eventually(() => evaluate(`document.querySelector('#focus-practice-title')?.textContent===${JSON.stringify(heading)}`));
        return await evaluate("document.querySelector('#focus-practice-title').closest('section').querySelectorAll('article').length");
    }
    evidence.memory = { before: await cdp.send('Runtime.getHeapUsage') };
    const med = preview.url + '?collection=living-substrate#meditate';
    await navigate(med);
    assert.equal(await countCards('Living Substrate'),6);
    await eventually(() => evaluate("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')"),90000);
    await cdp.send('Page.reload');
    await eventually(() => evaluate("navigator.serviceWorker.controller!==null && !!document.querySelector('#focus-practice-title')"));
    evidence.cached = await evaluate(`(async () => {
        const names=await caches.keys();
        const requests=(await Promise.all(names.map(async name=>await (await caches.open(name)).keys()))).flat();
        return {names,entries:requests.length, elder:requests.filter(r=>r.url.includes('/elder-preview/2.0.0/')).length,
            oldEdition:requests.filter(r=>r.url.includes('/elder-preview/1.0.0/')).length,storage:await navigator.storage.estimate()};
    })()`);
    assert.equal(evidence.cached.entries,268);
    assert.equal(evidence.cached.elder,121);
    assert.equal(evidence.cached.oldEdition,0);

    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    const origin = await evaluate('performance.timeOrigin');
    await cdp.send('Page.reload');
    await eventually(() => evaluate(`performance.timeOrigin!==${origin} && !!document.querySelector('#focus-practice-title')`).catch(()=>false));
    evidence.offlineColdReload = true;
    console.log('Combined preview reloaded from 268 offline resources.');
    await press('Choose The Space Between');
    assert.equal(await disabled('Start Living Substrate'),true);
    await check('I choose this exploration now.');
    assert.equal(await disabled('Start Living Substrate'),false);
    await press('Back to Living Substrate');
    await press('Choose The Warmth Returns');
    await set('Preparation guidance','guided');
    await set('Journey and return guidance','guided');
    await set('Narrative register','poetic');
    assert.equal(await evaluate("document.querySelector('.suite-setup input[aria-label=Voice]').valueAsNumber"),.4);
    await evaluate(`(() => {
        const slider=document.querySelector('.suite-setup input[aria-label=Voice]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'0.38');
        slider.dispatchEvent(new Event('input',{bubbles:true}));return true;
    })()`,true);
    await eventually(() => evaluate("localStorage.getItem('breathward.authored-elder-voice/1')==='0.38'"));
    const began = performance.now();
    await press('Start Living Substrate');
    await status('Playing');
    evidence.ordinaryStartMs = performance.now() - began;
    evidence.memory.livingPlaying = await cdp.send('Runtime.getHeapUsage');
    await eventually(() => evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:08')"),20000);
    assert(!(await evaluate("document.body.textContent.includes('Some optional sounds are unavailable')")));
    await press('Pause');
    await status('Paused');
    const before = await evaluate("document.querySelector('.suite-active [role=timer]').textContent");
    await delay(300);
    assert.equal(await evaluate("document.querySelector('.suite-active [role=timer]').textContent"),before);
    await press('Resume');
    await status('Playing');
    await press('Pause');
    await status('Paused');
    await press('Resume');
    await status('Playing');
    await evaluate('collectionAudio.contexts[0].suspend()');
    await status('Interrupted');
    await eventually(() => evaluate(button('Resume')+'.disabled===false'));
    await press('Resume');
    await status('Playing');
    await evaluate("location.hash='#home';true",true);
    await eventually(() => evaluate("location.hash==='#meditate' && document.body.textContent.includes('Stop the active journey before leaving this page.')"));
    await press('Stop');
    await status('Ended early');
    await eventually(() => evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const living = (await stored())[0];
    assert.equal(living.schema,'bbw.authored-practice-result/4.0.0');
    assert.equal(living.scope,'living-substrate');
    assert.equal(living.launch.templateId,'living-substrate.warmth-returns');
    assert.equal(living.independent.options.register,'poetic');
    assert.equal(living.independent.options.affirmationMode,'collection');
    assert.equal(living.orchestration.selection.levels.voice,.38);
    assert.equal(living.elder.packVersion,'2.0.0');
    assert(living.usedAssets.includes('signals.bowl-short.1') && living.usedAssets.some(key=>key.startsWith('bbw.elder.authorship.')));
    evidence.living = living;
    console.log('Living Substrate narrated offline; repeat pause, native interruption and safe stop verified.');
    await press('Back to Living Substrate');
    await press('Focus Practice');
    assert.equal(await countCards('Focus Practice'),6);
    await press('Choose Settle Into Support');
    await check('Use independent setup (preview)');
    await set('Preparation guidance','guided');
    await set('Affirmation','personal');
    assert.equal(await evaluate("document.querySelector('.suite-setup input[aria-label=Voice]').valueAsNumber"),.38);
    assert.equal(await evaluate(`[...document.querySelector('section[aria-label="Settle Into Support"]').querySelectorAll('label')].some(x=>x.textContent.includes('Narrative register'))`),false);

    await evaluate("window.testManifest='stall';true");
    const requestCount = await evaluate('collectionAudio.selected.length');
    await press('Start Focus Practice');
    await eventually(() => evaluate(`collectionAudio.selected.length>${requestCount}`));
    await press('Cancel start');
    await eventually(() => evaluate("collectionAudio.faults.includes('aborted manifest')"));
    assert.equal((await stored()).length,1);
    assert.equal(await evaluate('collectionAudio.active'),0);
    evidence.cancelledPreflight = true;
    console.log('The stalled preload was aborted without creating a history row.');

    await evaluate("window.testManifest=undefined;true");
    const focusBegan = performance.now();
    await press('Start Focus Practice');
    await status('Playing');
    evidence.focusOfflineStartMs = performance.now() - focusBegan;
    evidence.memory.focusPlaying = await cdp.send('Runtime.getHeapUsage');
    await eventually(() => evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:08')"),20000);
    await press('Stop');
    await status('Ended early');
    await eventually(() => evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const focusSpoken = (await stored()).find(row=>row.scope==='focus-practice');
    assert(focusSpoken.usedAssets.some(key=>key.startsWith('bbw.elder.authorship.')));
    assert.equal(focusSpoken.orchestration.selection.levels.voice,.38);
    evidence.focusOfflineWithElder = true;
    console.log('Focus Practice narrated offline using the same AudioContext and remembered volume.');
    await press('Set up another launch');
    await evaluate("window.testManifest='invalid';true");
    await press('Start Focus Practice');
    await status('Playing');
    assert(await evaluate("document.body.textContent.includes('Elder is unavailable')"));
    await press('Stop');
    await status('Ended early');
    await eventually(() => evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const focus = (await stored()).find(row=>row.scope==='focus-practice' && row.id!==focusSpoken.id);
    assert.equal(focus.schema,'bbw.authored-practice-result/3.0.0');
    assert.equal(focus.independent.options.affirmationMode,'personal');
    assert(!JSON.stringify(focus).includes('private-affirmation'));
    assert(!focus.usedAssets.some(key=>key.startsWith('bbw.elder.authorship.')));
    evidence.invalidManifestPlayedBed = true;
    console.log('An invalid edition stayed quiet and the selected bed kept playing.');
    evidence.ownership = await evaluate("({contexts:collectionAudio.contexts.length,maxActive:collectionAudio.maxActive,active:collectionAudio.active,created:collectionAudio.created,released:collectionAudio.released,posts:collectionAudio.posts})");
    assert.deepEqual([evidence.ownership.contexts,evidence.ownership.maxActive,evidence.ownership.active,evidence.ownership.created,evidence.ownership.released],[1,1,0,3,3]);
    evidence.forcedSuspension = evidence.repeatedPauseResume = evidence.navProtected = true;
    evidence.focus = focus;
    evidence.focusSpoken = focusSpoken;
    evidence.memory.afterStops = await cdp.send('Runtime.getHeapUsage');
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await navigate(preview.url+'#history');
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Authored practice history\"]')"));
    assert(await evaluate("document.querySelector('[aria-label=\"Authored practice history\"]').textContent.includes('The Warmth Returns')"));
    await evaluate("[...document.querySelectorAll('.history-list li')].find(x=>x.querySelector('h3')?.textContent==='The Warmth Returns').querySelector('button').click(); true",true);
    await eventually(() => evaluate("!!document.querySelector('textarea')"));
    await navigate(preview.url+'#history');
    await eventually(() => evaluate("!!document.querySelector('[aria-label=\"Authored practice history\"]')"));
    preview.switchDirectory(join(scratch,'../phase-5e2c/preview'));
    await evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)");
    await eventually(() => evaluate( button('Update app')+'!==undefined'),90000);
    await press('Update app');
    await eventually(() => evaluate("document.readyState==='complete' && !!document.querySelector('[aria-label=\"Focus Practice history\"]')"));
    const rolled = await stored();
    assert.deepEqual(rolled.sort((a,b)=>a.id.localeCompare(b.id)),[living,focus,focusSpoken].sort((a,b)=>a.id.localeCompare(b.id)));
    evidence.journalAndRollback = true;
    evidence.status = 'PASS';
    console.log('Both private result versions and reflection survived the Focus-only rollback.');
}

export async function checkCollectionStarts({ cdp, evaluate, eventually, qa, result, auditAppStartup }) {
    result.appStartup = [];
    const scenarios = [['focus-practice','Settle Into Support','Focus Practice'],['living-substrate','The Warmth Returns','Living Substrate']];
    for (const rate of [44100,48000]) {
        const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument',{
            source: `(${auditAppStartup})(${rate},true)`,
        });
        for (const [collection,title,label] of scenarios) {
            const url = new URL(qa.url);
            url.searchParams.set('collection',collection);
            url.searchParams.set('frequency',String(rate));
            url.hash='meditate';
            await cdp.send('Page.navigate',{url:url.href});
            try {
                await eventually(() => evaluate(`location.origin===${JSON.stringify(url.origin)} && location.hash==='#meditate' && Boolean(document.querySelector('#focus-practice-title'))`).catch(()=>false),35000);
            } catch (error) {
                console.log(JSON.stringify({startupNavigation:url.href,actual:await evaluate('({href:location.href,ready:document.readyState,title:document.title})')}));
                throw error;
            }
            const choose = text => `[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)})`;
            await eventually(() => evaluate(`Boolean(${choose('Choose '+title)})`));
            await evaluate(`${choose('Choose '+title)}.click();true`,true);
            if (collection==='focus-practice') await evaluate(`[...document.querySelectorAll('label')].find(e=>e.textContent.includes('Use independent setup (preview)')).querySelector('input').click();true`,true);
            await evaluate(`(() => {
                const el=[...document.querySelectorAll('.suite-setup select')].find(el=>el.parentElement.textContent.startsWith('Preparation guidance'));
                el.value='guided';el.dispatchEvent(new Event('change',{bubbles:true}));return true;
            })()`,true);
            await evaluate(`${choose('Start '+label)}.click();true`,true);
            await eventually(() => evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:02')"),20000);
            await evaluate(`${choose('Stop')}.click();true`,true);
            await eventually(() => evaluate('startupCaptures.length===1'),15000);
            const row = { collection, title, ...await evaluate('startupCaptures[0]') };
            result.appStartup.push(row);
            console.log(JSON.stringify(row));
            assert.equal(row.startFrame,0);
            assert.equal(row.rate,rate);
            assert.equal(row.gaps,0);
            assert.equal(row.firstMarker.start,0);
            assert(row.firstMarker.first>=0 && row.usedAssets.includes('signals.bowl-short.1'));
        }
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument',script);
    }
}

