import assert from 'node:assert/strict';

function trackFullLaunch(rate) {
    const NativeContext=AudioContext, NativeNode=AudioWorkletNode;
    globalThis.fullAudio={ready:0,traces:[],notices:[]};
    const full=globalThis.fullAudio;
    full.done=new Promise(resolve=>{full.resolve=resolve;});
    globalThis.AudioContext=class extends NativeContext{constructor(options){super({...options,sampleRate:rate});}};
    globalThis.AudioWorkletNode=class extends NativeNode{
        constructor(context,name,options){
            super(context,name,options);
            if(name!=='breathward-authored-r21-v1')return;
            const port=this.port,post=port.postMessage.bind(port),close=port.close.bind(port);
            let closed=false,captured=false;
            port.close=()=>{
                closed=true;
                if(captured)close();
                else setTimeout(close,1000);
            };
            port.postMessage=(message,xfer)=>{
                if(message.type==='prepare'){
                    const payload=message.mix.elder;
                    const pack=payload&&JSON.parse(payload.manifest);
                    full.launch = message.launch;
                    full.descriptor=message.independent;
                    full.selection=message.mix.selection;
                    full.edition=pack?.id;
                    full.elderAssets=payload?.assets.map(clip=>({key:clip.recordingKey,reservation:clip.reservationId,frames:clip.left.length,
                        speech:pack.assets[clip.recordingKey].native[rate].speechIntervals}))??[];
                    full.loaded=message.mix.assets.map(asset=>({id:asset.id,frames:asset.left.length}));
                    post({...message,capture:{length:1,audit:true}},xfer);
                    return;
                }
                post(message,xfer);
            };
            port.addEventListener('message',({data})=>{
                if(data.type==='state'){
                    full.notices.push([data.status,data.position.frame]);
                    if(data.status==='playing'&&!full.began)full.began=performance.now();
                }
                if(data.type==='progress')full.last={rate,frame:data.position.frame,stage:data.position.stage.role};
                if(data.type==='trace')full.traces.push(data.entry);
                if(data.type==='fault')full.resolve({fault:data.error});
                if(data.type==='terminal')full.terminal=data;
                if(data.type!=='capture')return;
                captured=true;
                if(closed)close();
                const {rate,startFrame,frames,processed,gaps,firstGap,callbacks,quantum,audit}=data;
                full.resolve({name:'ordinary-app-full',launch:full.launch,descriptor:full.descriptor,selection:full.selection,
                    edition:full.edition,rate,startFrame,frames,processed,gaps,firstGap,callbacks,quantum,audit,
                    terminal:[full.terminal.outcome,full.terminal.position.frame],usedAssets:full.terminal.usedAssets,
                    elapsedSeconds:(performance.now()-full.began)/1000,traces:full.traces,notices:full.notices,
                    loaded:full.loaded,elderAssets:full.elderAssets,loadedElder:full.elderAssets.map(clip=>clip.key),
                    missing:document.body.textContent.includes('Some optional sounds are unavailable') ? ['visible warning'] : []});
            });
        }
    };
}
export async function checkFullCollectionApp({ cdp, evaluate, eventually, qa, result }) {
    const rate=Number(process.env.BBW_SUSTAIN_RATE);
    const warmth=rate===44100;
    assert(rate===44100||rate===48000);
    const title=warmth?'The Warmth Returns':'The Space Between';
    const duration=warmth?1500:2940;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${trackFullLaunch})(${rate})`});
    const url=qa.url+'?collection=living-substrate#meditate';
    await cdp.send('Page.navigate',{url});
    const button=text=>`[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)})`;
    const press=text=>evaluate(`${button(text)}.click();true`,true);
    const set=(label,value)=>evaluate(`(() => {
        const e=[...document.querySelectorAll('section[aria-label=${JSON.stringify(title)}] select')].find(el=>el.parentElement.textContent.startsWith(${JSON.stringify(label)}));
        e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));return true;
    })()`,true);
    await eventually(()=>evaluate(`Boolean(${button('Choose '+title)})`).catch(()=>false),35000);
    await press('Choose '+title);
    const checkbox=label=>evaluate(`[...document.querySelectorAll('.suite-setup label')].find(x=>x.textContent.trim()===${JSON.stringify(label)}).querySelector('input').click();true`,true);
    if(!warmth){
        await checkbox('I choose this exploration now.');
        await set('Preparation breathing','5-5');
        await checkbox('Soft Felt pacing notes');
    }
    await set('Preparation guidance','guided');
    await set('Journey and return guidance','guided');
    await set('Narrative register','poetic');
    await evaluate(`(() => {
        const section=[...document.querySelectorAll('section.suite-setup')].find(x=>x.getAttribute('aria-label')===${JSON.stringify(title)});
        const el=section.querySelector('[aria-label="Acoustic bed"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'0.35');
        el.dispatchEvent(new Event('input',{bubbles:true}));return true;
    })()`,true);
    await press('Start Living Substrate');
    await eventually(()=>evaluate("document.querySelector('.suite-active [role=status]')?.textContent==='Playing'"),25000);
    console.log(JSON.stringify({actualAppFullStarted:title,rate,duration,selection:await evaluate('fullAudio.selection')}));
    const tick=setInterval(()=>{void evaluate('fullAudio.last').then(x=>console.log(JSON.stringify({actualAppFullProgress:title,...x}))).catch(()=>{});},60000);
    let deadline,row;
    try {
        row=await Promise.race([evaluate('fullAudio.done'),new Promise((_,reject)=>{
            deadline=setTimeout(()=>reject(new Error('Full app capture deadline exceeded.')),(duration+120)*1000);
        })]);
    } finally { clearInterval(tick);clearTimeout(deadline); }
    result.combined=[row];
    console.log(JSON.stringify({...row,traces:undefined}));
    assert.equal(row.rate,rate);
    assert.equal(row.gaps,0);
    assert.equal(row.selection.levels.bed,.35);
    assert.equal(row.selection.levels.voice,.4);
    assert.equal(row.edition,'bbw.authored-collections.elder.preview');
    assert.equal(row.descriptor.options.register,'poetic');
    assert.equal(row.descriptor.options.affirmationMode,'collection');
    assert.equal(row.processed,rate*duration);
    assert.deepEqual(row.terminal,['completed',rate*duration]);
    assert.equal(row.missing.length,0);
    assert(row.loadedElder.length>=10 && row.loadedElder.every(key=>row.usedAssets.includes(key)));
    assert(row.audit.quietStages.every(stage=>stage.frames===stage.end-stage.start&&stage.supplementalPeak===0&&stage.duckDeviation===1-.35));
    assert.equal(row.audit.protectedFrames,rate*90);
    assert.equal(row.audit.protectedGainDeviation,1-.35);
    await eventually(()=>evaluate("document.body.textContent.includes('Saved to Practice history.')"),15000);
    result.sustainedPass=true;
}
