import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function decodeBowl(rate) {
    const response=await fetch(new URL('audio/signals/Singing%20Bowl%20Short%20v1.wav',location.href));
    if(!response.ok)throw new Error('Verified Bowl source unavailable.');
    const source=await response.arrayBuffer();
    const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',source))].map(b=>b.toString(16).padStart(2,'0')).join('');
    const audio=await new OfflineAudioContext(2,1,rate).decodeAudioData(source);
    const l=audio.getChannelData(0),r=audio.getChannelData(1);
    const pcm=new Float32Array(l.length*2);
    for(let i=0;i<l.length;i++){pcm[i*2]=l[i];pcm[i*2+1]=r[i];}
    const bytes=new Uint8Array(pcm.buffer);
    let str='';
    for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return { encoded:btoa(str),frames:audio.length,channels:audio.numberOfChannels,sampleRate:audio.sampleRate,sourceSha256:sha };
}

async function decodeProductionNotes(loader) {
    const rate=44100;
    const { loadAuthoredAssets } = await import(new URL(loader, location.href));
    const { compileAuthored, preloadAuthoredMix, bindIndependent, independentDefaults, independentBase, independentMix, bindRevised } =
        await loadAuthoredAssets();
    const options={...independentDefaults('4-4-6','living-substrate'),softFelt:true};
    const {launch,scoreText}=compileAuthored('living-substrate.warmth-returns',rate,independentBase(options),.35,1);
    const base=await bindIndependent(launch,JSON.parse(scoreText),options);
    const revised=await bindRevised(launch,base.score,base.descriptor,{arrival:'skip',bowlDb:0});
    const context=new AudioContext({sampleRate:rate});
    try {
        const result=await preloadAuthoredMix(context,revised.score,independentMix(options,{bed:.35,voice:.4,note:.8,signal:.75}));
        return result.mix.assets.filter(asset=>asset.id.startsWith('felt.')).map(({id,left})=>{
            let bytes='';
            const array=new Uint8Array(left.buffer,left.byteOffset,left.byteLength);
            for(let i=0;i<array.length;i+=8192)bytes+=String.fromCharCode(...array.subarray(i,i+8192));
            return {id,rate,encoded:btoa(bytes),frames:left.length};
        });
    } finally {
        await context.close();
    }
}
function observeApp() {
    const C=AudioContext,W=AudioWorkletNode;
    const report=globalThis.arrivalApp={contexts:[],created:0,released:0,active:0,latest:null,savedOptions:[],posted:[]};
    globalThis.AudioContext=class extends C{constructor(o){super(o);report.contexts.push(this);}};
    globalThis.AudioWorkletNode=class extends W {
        constructor(context,name,options){
            super(context,name,options);
            if(name!=='breathward-authored-r21-v1')return;
            const port=this.port,close=port.close.bind(port),post=port.postMessage.bind(port);
            report.created++;report.active++;
            let closed=false;
            port.close=()=>{if(!closed){closed=true;report.active--;report.released++;}close();};
            port.postMessage=(message,transfer)=>{
                if(message.type==='prepare'){
                    report.posted.push({revised:message.revised,keys:message.mix.elder?.assets.map(x=>x.recordingKey)??[],
                        bytes:message.mix.elder?.assets.reduce((n,x)=>n+x.left.byteLength,0)??0});
                }
                post(message,transfer);
            };
        }
    };
}
export async function checkRevisedBrowser({scratch,preview,cdp,evaluate,call,navigate,eventually,result}) {
    if(process.env.BBW_REVISED_BROWSER==='notes-decode'){
        const dir=process.env.BBW_BROWSER_PREVIEW_DIR;
        const loader=(await readdir(join(dir,'assets'))).find(file=>/^_virtual_r21-preview-assets-.*\.js$/.test(file));
        assert(loader);
        await navigate(preview.url);
        const notes=await call(decodeProductionNotes,['assets/'+loader]);
        assert.deepEqual(notes.map(note=>note.id).sort(),['felt.exhale','felt.hold-in','felt.inhale']);
        result.notes=await Promise.all(notes.map(async ({encoded,...evidence})=>{
            const pcm=Buffer.from(encoded,'base64');
            const file=evidence.id+'.f32le';
            await writeFile(join(scratch,file),pcm);
            return {...evidence,file,sha256:createHash('sha256').update(pcm).digest('hex')};
        }));
        return;
    }
    if(process.env.BBW_REVISED_BROWSER==='decode'){
        await navigate(preview.url);
        const rows=[];
        for (const rate of [44100,48000]){
            const {encoded,...native}=await call(decodeBowl,[rate]);
            assert.equal(native.sourceSha256,'a48919e9c4dde8d492123fa2ad9cdc762cd87d9a90f7270ee395541848b4a42e');
            assert.equal(native.frames,rate*4.5);
            assert.equal(native.channels,2);assert.equal(native.sampleRate,rate);
            const pcm=Buffer.from(encoded,'base64');
            const file='bowl-native-'+rate+'.f32le';
            await writeFile(join(scratch,file),pcm);
            rows.push({...native,file,pcmSha256:createHash('sha256').update(pcm).digest('hex')});
        }
        result.bowlDecode=rows;
        console.log(JSON.stringify(rows));
        return;
    }
    const final=process.env.BBW_FINAL_ELDER_APP==='1';
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${observeApp})()`});
    await navigate(preview.url+'?collection=living-substrate#meditate');
    const button=label=>`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
    const press=label=>evaluate(button(label)+'.click(); true',true);
    const status=value=>eventually(()=>evaluate(`document.querySelector('.suite-active [role=status]')?.textContent===${JSON.stringify(value)}`),20000);
    const set=(label,value)=>evaluate(`(() => {
        const el=[...document.querySelectorAll('.suite-setup select')].find(node=>node.parentElement.textContent.startsWith(${JSON.stringify(label)}));
        el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));return true;
    })()`,true);
    const records=()=>evaluate(`new Promise((resolve,reject)=>{
        const q=indexedDB.open('breathwork-buddy-authored-history-v1');
        q.onerror=()=>reject(q.error);
        q.onsuccess=()=>{
            const db=q.result,r=db.transaction('sessions').objectStore('sessions').getAll();
            r.onsuccess=()=>{db.close();resolve(r.result);};r.onerror=()=>reject(r.error);
        };
    })`);
    await eventually(()=>evaluate("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')"),90000);
    await cdp.send('Page.reload');
    await eventually(()=>evaluate("navigator.serviceWorker.controller!==null && Boolean(document.querySelector('#focus-practice-title'))"));
    const journeyCards="document.querySelectorAll('[aria-labelledby=focus-practice-title] .suite-card').length";
    if(final)assert.equal(await evaluate(journeyCards),6);
    const resources=await evaluate("caches.keys().then(async keys=>(await (await caches.open(keys[0])).keys()).length)");
    assert.equal(resources,final?287:268);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    const origin=await evaluate('performance.timeOrigin');
    await cdp.send('Page.reload');
    await eventually(()=>evaluate(`performance.timeOrigin!==${origin} && Boolean(${button('Choose The Warmth Returns')})`).catch(()=>false));
    await press('Choose The Warmth Returns');
    assert(await evaluate("document.querySelector('.suite-setup').textContent.includes('Follow preparation preference (skip)')"));
    await set('Preparation guidance','guided');
    assert(await evaluate("document.querySelector('.suite-setup').textContent.includes('Follow preparation preference (guided)')"));
    await set('Arrival','silent');
    await set('Preparation guidance','familiar');
    assert(await evaluate("localStorage.getItem('breathward.authored-arrival/1')==='silent'"));
    await set('Preparation guidance','independent');
    assert.equal(await evaluate("[...document.querySelectorAll('.suite-setup select')].find(e=>e.parentElement.textContent.startsWith('Arrival')).value"),'silent');
    await set('Preparation guidance','guided');
    if(final) await set('Arrival','guided');
    await press('Start Living Substrate');
    await status('Playing');
    await eventually(()=>evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:02')"));
    assert(await evaluate("document.querySelector('.suite-active [role=timer]').textContent.endsWith('/ 27:00')"));
    await press('Pause');await status('Paused');
    const frozen=await evaluate("document.querySelector('.suite-active [role=timer]').textContent");
    await delay(500);
    assert.equal(await evaluate("document.querySelector('.suite-active [role=timer]').textContent"),frozen);
    await press('Resume');await status('Playing');
    await evaluate('arrivalApp.contexts[0].suspend()');
    await status('Interrupted');
    await eventually(()=>evaluate(button('Resume')+'.disabled===false'));
    await press('Resume');await status('Playing');
    if(final) await eventually(()=>evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:17')"),28000);
    await press('Stop');await status('Ended early');
    await eventually(()=>evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const [revised]=await records();
    assert.equal(revised.schema,'bbw.authored-practice-result/5.0.0');
    assert.equal(revised.revised.options.arrival,final?'guided':'silent');
    const approvedBowl = process.env.BBW_APPROVED_BOWL === '1';
    assert.equal(revised.revised.options.bowlDb,approvedBowl ? 4 : 12);
    if (approvedBowl) assert.equal(revised.revised.bowlProfile,'bbw.preparation-bowl-plus-4db/1.0.0');
    assert.equal(revised.plannedFrames,revised.launch.frames+120*revised.launch.rate);
    assert.equal(revised.outcome,'ended-early');
    if(final) {
        assert.equal(revised.elder.packVersion,'3.0.0');
        assert.equal(revised.revised.bindings,'bbw.elder.arrival-preparation/1.0.0');
        assert.equal(revised.orchestration.loadedAssets.filter(key=>key.startsWith('bbw.elder.preparation.v1.')).length,4);
        assert.equal(revised.usedAssets.filter(key=>key.startsWith('bbw.elder.preparation.v1.')).length,1);
    } else assert.deepEqual(revised.usedAssets,[]);
    await press('Back to Living Substrate');
    await press('Focus Practice');
    if(final)assert.equal(await evaluate(journeyCards),6);
    await press('Choose Settle Into Support');
    await evaluate("[...document.querySelectorAll('.suite-setup label')].find(el=>el.textContent.includes('Use independent setup')).querySelector('input').click();true",true);
    await set('Preparation edition','prior');
    await set('Preparation guidance','guided');
    await press('Start Focus Practice');await status('Playing');
    await eventually(()=>evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:08')"));
    await press('Stop');await status('Ended early');
    await eventually(()=>evaluate("document.body.textContent.includes('Saved to Practice history.')"));
    const rows=await records();
    const old=rows.find(r=>r.scope==='focus-practice');
    assert.equal(old.schema,'bbw.authored-practice-result/3.0.0');
    assert.equal(old.plannedFrames,old.launch.frames);
    assert(old.usedAssets.some(id=>id.startsWith('bbw.elder.authorship.')));
    const owned=await evaluate("({contexts:arrivalApp.contexts.length,active:arrivalApp.active,created:arrivalApp.created,released:arrivalApp.released,posted:arrivalApp.posted})");
    assert.deepEqual([owned.contexts,owned.active,owned.created,owned.released],[1,0,2,2]);
    assert(!owned.posted[0].keys.some(x=>x.startsWith('qa.')));
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    preview.switchDirectory(process.env.BBW_REVISED_ROLLBACK_DIR ?? join(scratch,'baseline-preview'));
    await navigate(preview.url+'#history');
    await evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)");
    await eventually(()=>evaluate('Boolean('+button('Update app')+')'),90000);
    await press('Update app');
    await eventually(()=>evaluate("document.readyState==='complete' && Boolean(document.querySelector('[aria-label=\"Authored practice history\"]'))"));
    assert.deepEqual(await records(),rows);
    result.revisedApp={status:'PASS',resources,offlineBothCollections:true,arrivalPreferencePreserved:true,forcedSuspendAndResume:true,
        v5AndV3HistoryRowsRetained:true,ownership:owned,history:rows,rollback:true};
    console.log(JSON.stringify(result.revisedApp));
}

export async function checkRevisedStarts({qa,cdp,evaluate,eventually,result,auditAppStartup}){
    result.revisedOrdinaryStarts=[];
    const button=text=>`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(text)})`;
    const press=text=>evaluate(button(text)+'.click();true',true);
    const set=(label,val)=>evaluate(`(() => {
        const e=[...document.querySelectorAll('.suite-setup select')].find(x=>x.parentElement.textContent.startsWith(${JSON.stringify(label)}));
        e.value=${JSON.stringify(val)}; e.dispatchEvent(new Event('change',{bubbles:true}));return true;
    })()`,true);
    for(const rate of [44100,48000]){
        const script=await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${auditAppStartup})(${rate},true)`});
        for(const [collection,title,label,mode] of [['living-substrate','The Warmth Returns','Living Substrate','silent'],
                ['focus-practice','Settle Into Support','Focus Practice','skip']]){
            await cdp.send('Page.navigate',{url:qa.url+`?collection=${collection}&probe=${rate}#meditate`});
            await eventually(()=>evaluate(`Boolean(${button('Choose '+title)})`).catch(()=>false),30000);
            await press('Choose '+title);
            if(collection==='focus-practice')await evaluate("[...document.querySelectorAll('.suite-setup label')].find(el=>el.textContent.includes('Use independent setup')).querySelector('input').click();true",true);
            await set('Preparation guidance','guided');
            await set('Arrival',mode);
            await press('Start '+label);
            await eventually(()=>evaluate("document.querySelector('.suite-active [role=timer]')?.textContent.startsWith('0:02')"),20000);
            await press('Stop');
            await eventually(()=>evaluate('startupCaptures.length===1'));
            const row={collection,mode,...await evaluate('startupCaptures[0]')};
            result.revisedOrdinaryStarts.push(row);
            console.log(JSON.stringify(row));
            assert.equal(row.startFrame,0);
            assert.equal(row.rate,rate);
            assert.equal(row.gaps,0);
            if(mode==='silent'){
                assert(row.firstMarker.start===120*rate && row.firstMarker.first===null && !row.usedAssets.includes('signals.bowl-short.1'));
            }else{
                assert.equal(row.firstMarker.start,0);
                assert.ok(row.firstMarker.first>=0 && row.usedAssets.includes('signals.bowl-short.1'));
            }
        }
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument',script);
    }
}

