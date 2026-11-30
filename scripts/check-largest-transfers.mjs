import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function measureTransfers(rate) {
    const C=AudioContext,N=AudioWorkletNode;
    const m=globalThis.transferProbe={contexts:0,active:0,closed:0,posts:[]};
    globalThis.AudioContext=class extends C{constructor(options){super({...options,sampleRate:rate});m.contexts++;}};
    globalThis.AudioWorkletNode=class extends N{
        constructor(context,name,options){
            super(context,name,options);
            if(name!=='breathward-authored-r21-v1')return;
            m.active++;
            const port=this.port,post=port.postMessage.bind(port),close=port.close.bind(port);
            let closed=false;
            port.close=()=>{if(!closed){closed=true;m.active--;m.closed++;}close();};
            port.postMessage=(message,transfer)=>{
                if(message.type==='prepare'){
                    const clips=message.mix.elder.assets;
                    m.posts.push({template:message.launch.templateId,rate:message.launch.rate,count:clips.length,
                        pcmBytes:[...new Set(clips.map(clip=>clip.left.buffer))].reduce((n,buf)=>n+buf.byteLength,0)});
                }
                post(message,transfer);
            };
        }
    };
}

export async function checkLargestTransfers({ scratch, preview, cdp, evaluate, navigate, eventually, result }) {
    const final=process.env.BBW_FINAL_ELDER_APP==='1';
    const file=final?'FINAL_OPTION_AND_BINDING_VALIDATION.json':'NATIVE_RESERVATION_VALIDATION.json';
    const refs=JSON.parse(await readFile(join(scratch,'validation',file),'utf8')).largestEligibleSessions;
    result.maximumTransfers=[];
    const button=text=>`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(text)})`;
    const press=text=>evaluate(button(text)+'.click();true',true);
    const set=(label,value)=>evaluate(`(() => {
        const input=[...document.querySelectorAll('.suite-setup select')].find(el=>el.parentElement.textContent.startsWith(${JSON.stringify(label)}));
        input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('change',{bubbles:true}));return true;
    })()`,true);
    const chooseCheck=text=>evaluate(`[...document.querySelectorAll('.suite-setup label')].find(el=>el.textContent.includes(${JSON.stringify(text)})).querySelector('input').click();true`,true);
    const status=value=>eventually(()=>evaluate(`document.querySelector('.suite-active [role=status]')?.textContent===${JSON.stringify(value)}`),20000);
    for(const rate of [44100,48000]){
        const script=await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${measureTransfers})(${rate})`});
        await navigate(preview.url+`?collection=focus-practice&memory=${rate}#meditate`);
        for(const [collection,journey,label] of [
            ['focus-practice','Room to Begin Again','Focus Practice'],['living-substrate','The Space Between','Living Substrate'],
        ]){
            if(collection==='living-substrate')await press(label);
            await eventually(()=>evaluate(`Boolean(${button('Choose '+journey)})`));
            await press('Choose '+journey);
            await eventually(()=>evaluate(`document.activeElement?.tagName==='H2' && document.activeElement.textContent===${JSON.stringify(journey)}`));
            await set('Preparation breathing','5-5');
            if(collection==='focus-practice'){
                await chooseCheck('Use independent setup (preview)');
                const gated=await evaluate("document.querySelector('.suite-setup')?.textContent.includes('completed a full introductory journey')");
                if(gated){
                    await chooseCheck('completed a full introductory journey');
                    await chooseCheck('choose to start this pilot now');
                }
            }else await chooseCheck('I choose this exploration now.');
            await set('Preparation guidance','guided');
            await set('Journey and return guidance','guided');
            if(final){
                await chooseCheck('Soft Felt pacing notes');
                await set('Arrival','guided');
            }
            if(collection==='living-substrate')await set('Narrative register','poetic');
            const before=await cdp.send('Runtime.getHeapUsage');
            const samples=[];
            let sampling=true, probed;
            const probe=async ()=>{
                while(sampling){
                    samples.push(await cdp.send('Runtime.getHeapUsage'));
                    await delay(35);
                }
            };
            const began=performance.now();
            try{
                probed=probe();
                await press('Start '+label);
                await status('Playing');
            } finally { sampling=false;await probed; }
            const startupMs=performance.now()-began;
            const actual=await evaluate('transferProbe.posts.at(-1)');
            assert.equal(actual.rate,rate);
            const ref=refs[collection+' at '+rate+' Hz'];
            assert.deepEqual(actual,{template:ref.template,rate,count:ref.recordings,pcmBytes:final?ref.pcmBytes:ref.uniquePCMBytes});
            await press('Stop');
            await status('Ended early');
            await eventually(()=>evaluate("document.body.textContent.includes('Saved to Practice history.')"));
            const afterStop=await cdp.send('Runtime.getHeapUsage');
            await cdp.send('HeapProfiler.collectGarbage');
            const afterTestGC=await cdp.send('Runtime.getHeapUsage');
            const ownership=await evaluate('({contexts:transferProbe.contexts,active:transferProbe.active,closed:transferProbe.closed})');
            assert.equal(ownership.contexts,1);
            assert.equal(ownership.active,0);
            const evidence={...actual,collection,ownership,startupMs,before,startupSamples:samples,afterStop,afterTestGC};
            result.maximumTransfers.push(evidence);
            console.log(JSON.stringify(evidence));
            await press('Back to '+label);
            await eventually(()=>evaluate("document.activeElement?.id==='focus-practice-title'"));
        }
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument',script);
    }
    result.memoryPass=true;
}
