import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const root=resolve(process.argv[2]??'../tmp/phase-5f1d');
const output=join(root,'preview-final/listen');
const ff=join(root,'../phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
const rate=44100;
const hash=data=>createHash('sha256').update(data).digest('hex');
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const packText=await readFile(join(root,'final-pack/manifest.json'),'utf8');
const packPin=(await readFile(join(root,'final-pack/manifest.sha256'),'utf8')).trim();
const registry='src/audio/acoustic/r21/registry';
const {programs}=await json(join(registry,'programs.json'));
const launches=await json(join(registry,'launches-44100.json'));
const browserDecode=await json(join(root,'validation/STAGED_BROWSER_DECODE_VALIDATION.json'));
const supplementalPcm=new Map(browserDecode.results.map(item=>[item.recordingKey,item.d.find(p=>p.rate===rate).pcmSha256]));
await mkdir(output,{recursive:true});

function command(args,input){
    const result=spawnSync(ff,['-nostdin','-hide_banner',...args],{input,maxBuffer:40*1024*1024,windowsHide:true});
    assert.equal(result.status,0,String(result.stderr));
    return result;
}
const toFloats=data=>new Float32Array(data.buffer,data.byteOffset,data.byteLength/4);
const bowl=(await json(join(root,'../phase-5f1b/revised-browser-decode.json'))).bowlDecode.find(item=>item.sampleRate===rate);
const rawBowl=await readFile(join(root,'../phase-5f1b',bowl.file));
assert.equal(hash(rawBowl),bowl.pcmSha256);
const bowlL=new Float32Array(bowl.frames),bowlR=bowlL.slice();
for(let i=0;i<bowlL.length;i++){
    bowlL[i]=rawBowl.readFloatLE(i*8);
    bowlR[i]=rawBowl.readFloatLE(i*8+4);
}
const assets=[{id:'signals.bowl-short.1',left:bowlL,right:bowlR}];
for(const note of (await json(join(root,'revised-browser-notes-decode.json'))).notes){
    const pcm=await readFile(join(root,note.file));
    assert.equal(hash(pcm),note.sha256);
    assert.equal(note.rate,rate);
    assets.push({id:note.id,left:toFloats(pcm)});
}

const server=await createServer({configFile:false,appType:'custom',
    server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]}});
const results=[];
try{
    const {compileAuthored}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
    const {bindIndependent,independentBase,independentDefaults}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
    const {bindRevised,finalRevisedBinding}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/revised.ts');
    const {ArrivalPresentation}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/arrival-presentation.ts');
    const {AuthoredMix,availableMixSlots}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/orchestration.ts');
    const {AuthoredClock}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/clock.ts');
    const {independentMix,orchestrationVersion}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/mix-config.ts');
    const {authorizeElderManifest,resolveElderSlots}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/elder-pack.ts');
    const pack=await authorizeElderManifest(packText,packPin,hash);
    assert(pack);
    const focus='settle-into-support',living='living-substrate.warmth-returns';
    const levels={bed:.35,voice:.40,note:.8,signal:.75};
    for(const [name,id,begin,end] of [
        ['focus-arrival-and-ecb',focus,0,156],
        ['living-arrival-and-ecb',living,0,156],
        ['living-release-and-pacing',living,239,340],
    ]){
        const opts={...independentDefaults(id===focus?'5-5':'4-4-6',id===focus?'focus-practice':'living-substrate'),
            prepGuidance:'guided',prepSignals:true,softFelt:true};
        const {launch,scoreText}=compileAuthored(id,rate,independentBase(opts),levels.bed,1);
        const historical=await bindIndependent(launch,JSON.parse(scoreText),opts,hash);
        const revised=await bindRevised(launch,historical.score,historical.descriptor,{arrival:'guided',bowlDb:4},hash,finalRevisedBinding);
        const slots=resolveElderSlots(pack,revised.retained,{launch,independent:historical.descriptor,revised});
        const clips=[];
        for(const slot of slots){
            const reservation=revised.score.reservations.find(x=>x.id===slot.reservation.id);
            if(reservation.start_frame>=end*rate || reservation.end_frame<=begin*rate)continue;
            const encoded=await readFile(join(root,'final-pack',slot.asset.file));
            assert.equal(hash(encoded),slot.asset.sha256);
            const pcm=command(['-loglevel','error','-i','pipe:0','-f','f32le','-c:a','pcm_f32le','pipe:1'],encoded).stdout;
            const pcmPin=supplementalPcm.get(slot.recordingKey)??slot.native.browserPcmSha256;
            assert.equal(hash(pcm),pcmPin,slot.recordingKey);
            clips.push({reservationId:reservation.id,reservation,recordingKey:slot.recordingKey,left:toFloats(pcm),
                speechIntervals:slot.native.speechIntervals});
        }
        const program=await verifyLaunch(launches[programs.find(item=>item.id===id).rates[rate].programSha256]);
        const create=cp=>createCheckedRenderer(program,'integrated',cp);
        const base=create(),start=begin*rate;
        const arrival=new ArrivalPresentation(create,120*rate,rate,start);
        const warmL=new Float32Array(8192),warmR=warmL.slice();
        const warm=Math.max(0,start-120*rate);
        for(let at=0;at<warm;at+=warmL.length){
            const count=Math.min(warmL.length,warm-at);
            base(warmL.subarray(0,count),warmR.subarray(0,count));
        }
        const selection=independentMix(opts,levels);
        const allowed=new Set(availableMixSlots(revised.score,selection).map(slot=>slot.asset.id));
        const mixer=new AuthoredMix(revised.score,{version:orchestrationVersion,selection,assets:assets.filter(asset=>allowed.has(asset.id))},
            undefined,0,undefined,clips,revised.descriptor);
        const clock=new AuthoredClock(revised.score,revised.descriptor.transportSha256,base,create,()=>{},()=>{},start,mixer,arrival);
        clock.start();
        const frames=(end-begin)*rate, pcm=Buffer.alloc(frames*8);
        const l=new Float32Array(128),r=l.slice();
        for(let at=0;at<frames;at+=128){
            const count=Math.min(frames-at,128);
            clock.render(l.subarray(0,count),r.subarray(0,count));
            for(let i=0;i<count;i++){
                const frame=at+i;
                const fade=Math.min(1,(frames-1-frame)/(.5*rate),begin===0?1:frame/(.25*rate));
                const a=l[i]*fade,b=r[i]*fade;
                assert(Number.isFinite(a)&&Number.isFinite(b));
                pcm.writeFloatLE(a,frame*8);
                pcm.writeFloatLE(b,frame*8+4);
            }
        }
        const input=['-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0'];
        const meter=String(command([...input,'-af','ebur128=peak=true:framelog=info','-f','null','-'],pcm).stderr);
        const truePeakDbtp=Number(/True peak:\s*Peak:\s*(-?[\d.]+) dBFS/.exec(meter)?.[1]);
        assert(truePeakDbtp<=-3);
        const file=name+'.flac',dest=join(output,file);
        command(['-y','-loglevel','error',...input,'-map_metadata','-1','-c:a','flac','-sample_fmt','s32','-bits_per_raw_sample','24',dest],pcm);
        const used=mixer.usedAssets();
        assert(clips.every(clip=>used.includes(clip.recordingKey)));
        if(begin) assert(used.includes('felt.inhale')&&used.includes('felt.exhale')&&used.includes('felt.hold-in'));
        results.push({file,template:id,fromFrame:start,toFrame:end*rate,rate,levels,truePeakDbtp,sha256:hash(await readFile(dest)),used});
        console.log(name,truePeakDbtp,used.length);
    }
}finally{await server.close();}
for(const name of ['bowl-ecb-0db-44100.flac','bowl-ecb-4db-44100.flac','bowl-ecb-6db-44100.flac',
    '093-opening-phrase.flac','103-opening-phrase.flac'])
    await copyFile(join(root,'preview-bowl/listen',name),join(output,name));
await writeFile(join(root,'validation/FINAL_LISTENING_EXCERPTS.json'),JSON.stringify(results,null,2)+'\n');
