import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createServer } from 'vite';
import { createCheckedRenderer,verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const root=resolve(process.argv[2]??'../tmp/phase-5f1b');
const output=join(root,'preview-final/listen');
const ff=join(root,'../phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
const hash=data=>createHash('sha256').update(data).digest('hex');
const json=async file=>JSON.parse(await readFile(file,'utf8'));
await mkdir(output,{recursive:true});
const rate=44100,id='living-substrate.warmth-returns';
const rawBowl=await readFile(join(root,'bowl-native-44100.f32le'));
const bowlRow=(await json(join(root,'revised-browser-decode.json'))).bowlDecode[0];
assert.equal(hash(rawBowl),bowlRow.pcmSha256);
const bowlL=new Float32Array(bowlRow.frames),bowlR=bowlL.slice();
for(let i=0;i<bowlL.length;i++){bowlL[i]=rawBowl.readFloatLE(i*8);bowlR[i]=rawBowl.readFloatLE(i*8+4);}
const packText=await readFile(join(root,'../phase-5f/combined-pack/manifest.json'),'utf8');
const packPin=(await readFile(join(root,'../phase-5f/combined-pack/manifest.sha256'),'utf8')).trim();
const registry='src/audio/acoustic/r21/registry';
const {programs}=await json(join(registry,'programs.json'));
const program=await verifyLaunch((await json(join(registry,'launches-44100.json')))[programs.find(x=>x.id===id).rates[rate].programSha256]);
const server=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
const results=[];
try {
    const {compileAuthored}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
    const {bindIndependent,independentBase,independentDefaults}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
    const {bindRevised}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/revised.ts');
    const {ArrivalPresentation}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/arrival-presentation.ts');
    const {AuthoredMix}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/orchestration.ts');
    const {AuthoredClock}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/clock.ts');
    const {independentMix,orchestrationVersion}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/mix-config.ts');
    const {authorizeElderManifest,resolveElderSlots}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/elder-pack.ts');
    const opts={...independentDefaults('natural','living-substrate'),prepGuidance:'guided',prepSignals:true};
    const levels={bed:.35,voice:.4,note:.8,signal:.75};
    const original=compileAuthored(id,rate,independentBase(opts),levels.bed,1);
    const historical=await bindIndependent(original.launch,JSON.parse(original.scoreText),opts,hash);
    const pp=await authorizeElderManifest(packText,packPin,hash);
    const slot=resolveElderSlots(pp,historical.score,{launch:original.launch,independent:historical.descriptor})
        .find(x=>x.reservation.id==='ecb-guide');
    const encoded=await readFile(join(root,'../phase-5f/combined-pack',slot.asset.file));
    assert.equal(hash(encoded),slot.asset.sha256);
    const decode=spawnSync(ff,['-nostdin','-hide_banner','-loglevel','error','-i','pipe:0','-f','f32le','-c:a','pcm_f32le','pipe:1'],
        {input:encoded,maxBuffer:16*1024*1024,windowsHide:true});
    assert.equal(decode.status,0,String(decode.stderr));
    assert.equal(hash(decode.stdout),slot.native.browserPcmSha256);
    const mono=new Float32Array(decode.stdout.buffer,decode.stdout.byteOffset,decode.stdout.byteLength/4);
    for(const [mode,name,fixture] of [
        ['historical','original-immediate-ecb',undefined],['silent','silent-arrival-complete',undefined],
        ['guided','guided-arrival-complete-fixtures','short']
    ]){
        const revised=mode==='historical'?undefined:await bindRevised(original.launch,historical.score,historical.descriptor,{arrival:mode,bowlDb:0},hash);
        const score=revised?.score??historical.score;
        const create=cp=>createCheckedRenderer(program,'integrated',cp);
        const arrival=revised ? new ArrivalPresentation(create,revised.descriptor.offset,rate) : undefined;
        const clip={reservationId:slot.reservation.id,reservation:score.reservations.find(x=>x.id===slot.reservation.id),
            recordingKey:slot.recordingKey,left:mono,speechIntervals:slot.native.speechIntervals};
        const mixer=new AuthoredMix(score,{version:orchestrationVersion,selection:independentMix(opts,levels),
            assets:[{id:'signals.bowl-short.1',left:bowlL,right:bowlR}]},undefined,0,undefined,[clip],revised?.descriptor,fixture);
        const clock=new AuthoredClock(score,revised?.descriptor.transportSha256??historical.descriptor.supplementalSha256,
            create(),create,()=>{},()=>{},0,mixer,arrival);
        clock.start();
        const frames=(34+(revised?120:0))*rate, pcm=Buffer.alloc(frames*8);
        const l=new Float32Array(128),r=l.slice();let maximum=0;
        for(let at=0;at<frames;at+=128){
            const count=Math.min(frames-at,128);
            clock.render(l.subarray(0,count),r.subarray(0,count));
            for(let i=0;i<count;i++){
                const f=at+i, fade=Math.min(1,(frames-1-f)/(.5*rate));
                const a=l[i]*fade,b=r[i]*fade;
                assert(Number.isFinite(a)&&Number.isFinite(b));
                maximum=Math.max(maximum,Math.abs(a),Math.abs(b));
                pcm.writeFloatLE(a,f*8);pcm.writeFloatLE(b,f*8+4);
            }
        }
        const dest=join(output,name+'.flac');
        const encoded=spawnSync(ff,['-nostdin','-y','-hide_banner','-loglevel','error','-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0',
            '-map_metadata','-1','-c:a','flac','-sample_fmt','s32','-bits_per_raw_sample','24',dest],{input:pcm,windowsHide:true});
        assert.equal(encoded.status,0,String(encoded.stderr));
        results.push({mode,template:id,levels,rate,frameCount:frames,sha256:hash(await readFile(dest)),maximumSample:maximum,
            actualElder:slot.recordingKey,fixture, used:mixer.usedAssets(),excerptFadeSeconds:.5});
    }
}finally{await server.close();}
await writeFile(join(root,'validation/ARRIVAL_LISTENING_EXCERPTS.json'),JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results));
