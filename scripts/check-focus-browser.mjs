import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function checkFocusApp({ scratch, preview, cdp, evaluate, navigate, eventually, result }) {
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
    assert.equal(await disabled('Start Focus Practice'), true);
    await label('completed a full introductory journey');
    assert.equal(await disabled('Start Focus Practice'), true);
    await label('choose to start this pilot now');
    await press('Start Focus Practice');
    await status('Playing');
    await press('Pause');
    await status('Paused');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    preview.switchDirectory(join(scratch, 'baseline/dist'));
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
    assert.equal(rows.find(row => row.launch.templateId === 'maps-and-margins').narration.availability, 'acoustic-only');
    await navigate(preview.url + '#history');
    await eventually(() => evaluate(`!!document.querySelector('[aria-label="Focus Practice history"]')`));
    await press('Update app');
    await eventually(() => evaluate(`document.readyState==='complete' && !!document.querySelector('.app-shell') && !document.querySelector('[aria-label="Focus Practice history"]')`));
    assert.equal((await db()).length, 2);
    result.focusApp = { localDiscovery: 6, offlineColdReload: true, partialAssets: true, naturalOverride: true,
        pauseResume: true, navigationProtected: true, pilotConsentEachLaunch: true, idempotentHistoryOutcome: rows.length,
        updateBlockedWhilePaused: true, restoredStandardShell: true, authoredHistorySurvivedRollback: true };
}
