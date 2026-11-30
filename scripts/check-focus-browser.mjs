import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function checkFocusApp({ scratch, preview, cdp, evaluate, navigate, eventually, result }) {
    const independent = process.env.BBW_PHASE_MARKERS === '1';
    const elder = process.env.BBW_ELDER_APP === '1';
    if (elder) await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
        const Context=window.AudioContext, Worklet=window.AudioWorkletNode;
        const audit=window.elderAppAudit={contexts:[],active:0,maxActive:0,created:0,released:0};
        window.AudioContext=class extends Context{constructor(options){super(options);audit.contexts.push(this);}};
        window.AudioWorkletNode=class extends Worklet{
            constructor(ctx,name,options){super(ctx,name,options);
                if(name!=='breathward-authored-r21-v1')return;
                audit.created++;audit.maxActive=Math.max(audit.maxActive,++audit.active);
                const close=this.port.close.bind(this.port);let closed=false;
                this.port.close=()=>{if(!closed){closed=true;audit.active--;audit.released++;}close();};
            }
        };
    })()`});
    await navigate(preview.url + '#meditate');
    const press = text => evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent===${JSON.stringify(text)}).click();true`, true);
    const disabled = text => evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent===${JSON.stringify(text)})?.disabled`);
    const label = text => evaluate(`[...document.querySelectorAll('label')].find(x=>x.textContent.includes(${JSON.stringify(text)})).querySelector('input').click();true`, true);
    const status = text => eventually(() => evaluate(`[...document.querySelectorAll('[role=status]')].some(x=>x.textContent===${JSON.stringify(text)})`));
    const db = () => evaluate(`new Promise((resolve,reject)=>{
        const q = indexedDB.open('breathwork-buddy-authored-history-v1');
        q.onerror=()=>reject(q.error); q.onsuccess=()=>{
            const d=q.result; const records=d.transaction('sessions').objectStore('sessions').getAll();
            records.onerror=()=>reject(records.error); records.onsuccess=()=>{ const rows=records.result; d.close(); resolve(rows); };
        };
    })`);
    await eventually(() => evaluate('!!document.querySelector("#focus-practice-title")'));
    assert.equal(await evaluate('document.querySelector("#focus-practice-title").closest("section").querySelectorAll("article").length'), 6);
    await eventually(() => evaluate("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')"), 20000);
    await cdp.send('Page.reload');
    await eventually(() => evaluate("navigator.serviceWorker.controller!==null && !!document.querySelector('#focus-practice-title')"));
    if (elder && process.env.BBW_ELDER_LISTENING_PAGE === '1') {
        await navigate(preview.url + 'listen/index.html');
        await eventually(() => evaluate("document.title.startsWith('Elder listening comparisons') && document.querySelectorAll('audio[controls]').length===12"));
        assert(await evaluate(`Promise.all([...document.querySelectorAll('audio')].map(x=>fetch(x.src,{method:'HEAD'}))).then(r=>r.every(x=>x.ok))`));
        result.listeningPage = { controlledBrowserRoute: true, reachableAlternatives: 12, writesHistory: false };
        await navigate(preview.url + '#meditate');
        await eventually(() => evaluate("navigator.serviceWorker.controller!==null && !!document.querySelector('#focus-practice-title')"));
    }
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    const origin = await evaluate('performance.timeOrigin');
    await cdp.send('Page.reload');
    await eventually(() => evaluate(`performance.timeOrigin!==${origin} && !!document.querySelector('#focus-practice-title')`).catch(() => false));

    await press('Choose A Question to Carry');
    assert.equal(await evaluate(`document.querySelector('section[aria-label="A Question to Carry"] select').value`), '5-5');
    await label('Add available Marshall preparation cues');
    await press('Start Focus Practice');
    await status('Playing');
    await press('Breathe Naturally');
    await eventually(() => evaluate("document.body.textContent.includes('Natural breathing selected.')"));
    await press('Pause');
    await status('Paused');
    const frozen = await evaluate(`document.querySelector('[aria-label="Focus Practice elapsed"]').textContent`);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(await evaluate(`document.querySelector('[aria-label="Focus Practice elapsed"]').textContent`), frozen);
    await press('Resume');
    await status('Playing');
    await evaluate("location.hash='#home';true", true);
    await eventually(() => evaluate("document.body.textContent.includes('Stop Focus Practice before leaving this page.') && location.hash==='#meditate'"));
    await press('Stop');
    await status('Ended early');
    await eventually(() => evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const first = (await db())[0];
    assert.equal(first.scope, 'focus-practice');
    assert.equal(first.launch.templateId, 'a-question-to-carry');
    assert.equal(first.narration.availability, 'shared-partial');
    assert.equal(first.outcome, 'ended-early');
    assert(first.naturalAt !== null && first.actualFrames < first.plannedFrames);
    assert.equal(await evaluate("indexedDB.databases().then(rows=>rows.some(x=>x.name==='breathwork-buddy-authored-evaluation-v1'))"), false);

    await press('Back to Focus Practice');
    await press('Choose Maps and Margins');
    if (independent) {
        await label('Use independent setup (preview)');
        if (!elder && await evaluate("[...document.querySelectorAll('label')].some(x=>x.textContent.includes('Journey Narrator (Elder) preview'))"))
            await label('Journey Narrator (Elder) preview');
        await evaluate(`(() => {
            const set = (label, value) => {
                const e = [...document.querySelectorAll('select')].find(x=>x.parentElement.textContent.startsWith(label));
                e.value=value; e.dispatchEvent(new Event('change',{bubbles:true}));
            };
            set('Preparation guidance','guided');
            set('Affirmation','personal');
        })()`);
        assert.equal(await evaluate(`[...document.querySelectorAll('label')].find(x=>x.textContent.trim()==='Six preparation bowl markers').querySelector('input').checked`), true);
        assert.equal(await evaluate(`[...document.querySelectorAll('select')].find(e=>e.parentElement.textContent.startsWith('Journey and return guidance')).value`), 'off');
    }
    assert.equal(await disabled('Start Focus Practice'), true);
    await label('completed a full introductory journey');
    assert.equal(await disabled('Start Focus Practice'), true);
    await label('choose to start this pilot now');
    await press('Start Focus Practice');
    await status('Playing');
    let storage, recovery;
    if (elder) {
        storage = await evaluate('navigator.storage.estimate()');
        assert(await evaluate("document.body.textContent.includes('Journey Narrator (Elder) · private listening preview')"));
        await eventually(() => evaluate("document.querySelector('[role=timer]').textContent.startsWith('0:08')"));
        assert(!(await evaluate("document.body.textContent.includes('Some optional sounds are unavailable')")));
        await evaluate('elderAppAudit.contexts[0].suspend()');
        await status('Interrupted');
        await eventually(() => evaluate("!document.body.textContent.includes('Checking the frozen audio position')"));
        assert.equal(await disabled('Resume'),false);
        await press('Resume');
        await status('Playing');
        recovery='forced native suspension, explicit verified resume';
    }
    await press('Pause');
    await status('Paused');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    preview.switchDirectory(process.env.BBW_ROLLBACK_BUILD ?? join(scratch, 'baseline/dist'));
    await evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)");
    await eventually(() => evaluate("document.body.textContent.includes('Finish or stop Focus Practice to update.')"), 25000);
    assert.equal(await evaluate("[...document.querySelectorAll('button')].some(x=>x.textContent==='Update app')"), false);
    await press('Stop');
    await status('Ended early');
    await eventually(() => evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    await press('Set up another launch');
    assert.equal(await disabled('Start Focus Practice'), true);
    const rows = await db();
    assert.equal(rows.length, 2);
    const pilot = rows.find(row => row.launch.templateId === 'maps-and-margins');
    assert.equal(pilot.narration.availability, 'acoustic-only');
    if (independent) {
        assert.equal(first.schema, 'bbw.authored-practice-result/1.0.0');
        assert.equal(pilot.schema, elder ? 'bbw.authored-practice-result/3.0.0' : 'bbw.authored-practice-result/2.0.0');
        assert(pilot.independent.options.prepSignals && pilot.independent.options.affirmationMode === 'personal');
        assert.equal(pilot.independent.options.journeyGuidance, 'off');
        assert.deepEqual(pilot.usedAssets, [...(elder ? ['bbw.elder.authorship.v2.81fe23e8c6ce8859b216'] : []), 'signals.bowl-short.1']);
        if (elder) assert.match(pilot.elder.manifestSha256, /^[a-f0-9]{64}$/);
    }
    const ownership = elder ? await evaluate('({contexts:elderAppAudit.contexts.length,maxActive:elderAppAudit.maxActive,created:elderAppAudit.created,released:elderAppAudit.released})') : undefined;
    if (ownership) assert.deepEqual(ownership,{contexts:1,maxActive:1,created:2,released:2});
    await navigate(preview.url + '#history');
    await eventually(() => evaluate(`!!document.querySelector('[aria-label="Focus Practice history"]')`));
    await press('Update app');
    await eventually(() => evaluate(`document.readyState==='complete' && !!document.querySelector('.app-shell') && !document.querySelector('[aria-label="Focus Practice history"]')`));
    assert.equal((await db()).length, 2);
    result.focusApp = { localDiscovery: 6, offlineColdReload: true, partialAssets: true, naturalOverride: true,
        pauseResume: true, navigationProtected: true, pilotConsentEachLaunch: true, idempotentHistoryOutcome: rows.length,
        independentHistory: independent, elderHistoryAndOffline: elder, ownership, storage, recovery, updateBlockedWhilePaused: true, restoredStandardShell: true, authoredHistorySurvivedRollback: true };
}
