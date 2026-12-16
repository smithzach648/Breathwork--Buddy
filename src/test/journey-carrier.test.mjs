import { it, expect, vi } from 'vitest';
import { journeyRenderer } from '../audio/acoustic/r21/authored/journey-renderer';
import { createCheckedRenderer } from '../audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import { getProgramRate, journeyProgramRegistry } from '../audio/acoustic/r21/registry';
import { verifySealedLaunch } from '../audio/acoustic/r21/launch';
import { sha256Ascii } from '../audio/acoustic/r21/sha256';
import raw44 from '../audio/acoustic/r21/registry/launches-44100.json';
import raw48 from '../audio/acoustic/r21/registry/launches-48000.json';
import { createJourneyConfig, layerMix } from '../meditation-suite/model';
import { warm } from '../audio/acoustic/dsp';

const stereo = () => [new Float32Array(512), new Float32Array(512)];
function check(base, tone, actual, quiet=false) {
    let error=0, peak=0, carrier=0;
    for (let c=0;c<2;c++) for (let i=0;i<512;i++) {
        error=Math.max(error,Math.abs(actual[c][i]-base[c][i]-tone[c][i]*(10**.9-1)));
        peak=Math.max(peak,Math.abs(actual[c][i]));
        carrier=Math.max(carrier,Math.abs(tone[c][i]));
    }
    expect(error).toBeLessThan(1e-7);
    expect(peak).toBeLessThan(.85);
    if(quiet) expect(carrier).toBe(0);
    else expect(carrier).toBeGreaterThan(1e-6);
}

for (const [rate,raw] of [[44100,raw44],[48000,raw48]]) {
    for(const {id} of journeyProgramRegistry.programs) {
        it(id+' isolates +18 dB and restores the same carrier phase at '+rate,async()=>{
            const pin=getProgramRate(id,rate);
            const verified=await verifySealedLaunch(raw[pin.programSha256],rate,sha256Ascii,id);
            const initial=journeyRenderer(verified).checkpoint(pin.programSha256);
            for(const second of [500,1000]) {
                const state={...initial,frame:second*rate};
                const base=stereo(), tone=stereo(), actual=stereo();
                createCheckedRenderer(verified,'integrated',state)(...base);
                createCheckedRenderer(verified,'integrated',state)(...tone,true);
                const render=journeyRenderer(verified,state);
                render(...actual);
                check(base,tone,actual,second===500);
                const resumed=journeyRenderer(verified,render.checkpoint(pin.programSha256));
                const next=stereo();
                resumed(...next); render(...actual);
                expect(next).toEqual(actual);
            }
        });
    }
    it('applies Legacy trim once and respects live mute at '+rate,async()=>{
        let Processor;
        vi.stubGlobal('sampleRate',rate);
        vi.stubGlobal('AudioWorkletProcessor',class {port={postMessage(){}}});
        vi.stubGlobal('registerProcessor',(_,ctor)=>{Processor=ctor;});
        try {
            vi.resetModules();
            await import('../audio/acoustic/suite-worklet');
            const wave=warm(rate,104729);
            for(const id of ['foundation','beyond']){
                const config=createJourneyConfig(id), mix=layerMix(config);
                const make=(journey,mix)=>new Processor({processorOptions:{journey,program:config.sound,origin:0,mix,wave}});
                const original=make(false,mix), tuned=make(true,mix), tone=make(false,{...mix,warm:0});
                const read=p=>{const data=stereo();p.process([],[data]);return data;};
                vi.stubGlobal('currentFrame',600*rate);
                for(const p of [original,tuned,tone])read(p);
                vi.stubGlobal('currentFrame',601*rate);
                check(read(original),read(tone),read(tuned),true);
                vi.stubGlobal('currentFrame',1000*rate);
                check(read(original),read(tone),read(tuned));
                for(const p of [original,tuned])p.port.onmessage({data:{mix:{warm:1,binaural:0}}});
                vi.stubGlobal('currentFrame',1001*rate);
                expect(read(tuned)).toEqual(read(original));
            }
        } finally {vi.unstubAllGlobals();}
    });
}
