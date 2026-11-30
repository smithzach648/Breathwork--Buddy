import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const scratch=resolve(process.argv[2]??'../tmp/phase-5f1b');
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const registry='src/audio/acoustic/r21/registry';
const {programs}=await json(join(registry,'programs.json'));
const server=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
const evidence=[];
try {
    const {ArrivalPresentation}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/arrival-presentation.ts');
    const {arrivalSeconds,crossfadeSeconds,emergenceSeconds}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/revised.ts');
    for(const rate of [44100,48000]){
        const id=rate===44100?'living-substrate.warmth-returns':'settle-into-support';
        const pin=programs.find(x=>x.id===id).rates[rate].programSha256;
        const collection=await json(join(registry,`launches-${rate}.json`));
        const verified=await verifyLaunch(collection[pin]);
        const create=state=>createCheckedRenderer(verified,'integrated',state);
        const offset=arrivalSeconds*rate,crossfade=crossfadeSeconds*rate,start=offset-3*rate,width=6*rate;
        const intro=create(), base=create(), untouched=create();
        const w=new Float32Array(8192),wR=w.slice();
        for(let f=0;f<start;f+=w.length){
            const n=Math.min(start-f,w.length);
            intro(w.subarray(0,n),wR.subarray(0,n));
        }
        const saved=intro.checkpoint(pin);
        const presentation=new ArrivalPresentation(create,offset,rate,start,saved);
        const originalArrival=[new Float32Array(width),new Float32Array(width)];
        const rawReference=[new Float32Array(width/2),new Float32Array(width/2)];
        intro(...originalArrival);
        untouched(...rawReference);
        const reportedRaw=[new Float32Array(width),new Float32Array(width)];
        const output=[new Float32Array(width),new Float32Array(width)];
        const point=offset-start;
        for(let block=0;block<width;block+=128){
            const slice=output.map(ch=>ch.subarray(block,block+128));
            presentation.render(base,start+block,...slice,(left,right)=>{
                reportedRaw[0].set(left,block);reportedRaw[1].set(right,block);
            });
        }
        assert.deepEqual(base.checkpoint(pin),untouched.checkpoint(pin));
        for(const [channel,all] of reportedRaw.entries())assert.deepEqual(all.subarray(point),rawReference[channel]);
        assert.equal(presentation.checkpoint(pin),undefined);
        const initial=create(),initOutput=[new Float32Array(128),new Float32Array(128)];
        new ArrivalPresentation(create,offset,rate).render(initial,0,...initOutput);
        assert.deepEqual(initOutput.map(ch=>ch[0]+0),[0,0]);
        assert.equal(initial.checkpoint(pin).frame,0);
        const edges=output.map((channel,i)=>{
            const joinDelta=channel[point]-channel[point-1];
            const expected=originalArrival[i][point]-originalArrival[i][point-1];
            assert.equal(joinDelta,expected);
            assert.equal(channel[point+crossfade-1],rawReference[i][crossfade-1]);
            assert.equal(channel[point+crossfade],rawReference[i][crossfade]);
            return {arrivalToPreparationSampleStep:joinDelta,referenceIntroductionSampleStep:expected,
                lastCrossfadeSampleMatchesRaw:true,firstUnblendedSampleMatchesRaw:true};
        });
        evidence.push({rate,template:id,programSha256:pin,offsetFrames:offset,crossfadeFrames:crossfade,
            emergenceFrames:emergenceSeconds*rate,unalteredCanonicalFramesCompared:width/2,rawPcmBitExact:true,rawRendererStateExact:true,
            initialPresentationSample:[0,0],eachEar:edges});
    }
    await writeFile(join(scratch,'validation/ARRIVAL_ACOUSTIC_HANDOFF_VALIDATION.json'),
        JSON.stringify({status:'PASS',scope:'Exact native-rate arithmetic through the production render/mix boundary. Audition quality remains subjective.',evidence},null,2)+'\n');
    console.log(JSON.stringify(evidence));
}finally{await server.close();}
