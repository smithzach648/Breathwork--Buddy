import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const dir=resolve(process.argv[2]??'../tmp/phase-5f1b');
const out=join(dir,'validation'), listening=join(dir,'preview-revised/listen');
const plusFour=process.argv.includes('--plus-four');
const decodeDir=plusFour?join(dir,'../phase-5f1b'):dir;
const ffmpeg=join(dir,'../phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
await mkdir(listening,{recursive:true});
const digest=x=>createHash('sha256').update(x).digest('hex');
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const native=(await json(join(decodeDir,'revised-browser-decode.json'))).bowlDecode;
const bowlSource=await readFile('public/audio/signals/Singing Bowl Short v1.wav');
assert(native.every(row=>row.sourceSha256===digest(bowlSource)));
const {programs}=await json('src/audio/acoustic/r21/registry/programs.json');
const server=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
const markerSeconds=[0,120,420,570,720,840];
const markerNames=['ecb','breathing','tuning','resonant-field','affirmation','entry'];
const rows=[],source=[];
const defaultBedOnly=process.argv.includes('--default-bed');
function command(args,input){
    const r=spawnSync(ffmpeg,['-nostdin','-hide_banner',...args],{input,windowsHide:true});
    assert.equal(r.status,0,String(r.stderr));return String(r.stderr);
}
function loudness(data,rate){
    const str=command(['-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0','-af','ebur128=peak=true:framelog=info','-f','null','-'],data);
    const number=regexp=>Number(regexp.exec(str)?.[1]);
    const p=number(/True peak:\s*Peak:\s*(-?[\d.]+) dBFS/);
    const i=number(/Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/);
    const windows=[...str.matchAll(/t:\s*([\d.]+)\s+TARGET:.*?M:\s*(-?[\d.]+)\s+S:\s*(-?[\d.]+)/g)]
        .map(([,time,momentary,short])=>({time:Number(time),momentary:Number(momentary),short:Number(short)}));
    assert(Number.isFinite(p) && Number.isFinite(i) && windows.length>10);
    return {truePeakDbtp:p,integratedLufs:i,maximumMomentaryLufs:Math.max(...windows.map(x=>x.momentary)),
        maximumShortTermLufs:Math.max(...windows.filter(x=>x.time>=3).map(x=>x.short))};
}
const db=x=>20*Math.log10(Math.max(1e-9,x));
const rms=(power,n)=>db(Math.sqrt(power/Math.max(1,n)));
try{
    const {compileAuthored}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
    const {bindIndependent,independentBase,independentDefaults}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
    const {bindRevised,bowlLevels,finalBowlDb}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/revised.ts');
    const gains=plusFour?[0,finalBowlDb,6]:bowlLevels;
    const {ArrivalPresentation}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/arrival-presentation.ts');
    const {AuthoredMix}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/orchestration.ts');
    const {independentMix,orchestrationVersion}=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/mix-config.ts');
    for(const row of native){
        const rate=row.sampleRate,id=rate===44100?'living-substrate.warmth-returns':'settle-into-support';
        const raw=await readFile(join(decodeDir,row.file));
        assert.equal(digest(raw),row.pcmSha256);
        const left=new Float32Array(row.frames),right=left.slice();
        for(let i=0;i<left.length;i++){left[i]=raw.readFloatLE(i*8);right[i]=raw.readFloatLE(i*8+4);}
        const original={id:'signals.bowl-short.1',left,right};
        const options={...independentDefaults('natural',id.startsWith('living-substrate')?'living-substrate':'focus-practice'),prepSignals:true};
        const {launch,scoreText}=compileAuthored(id,rate,independentBase(options),1,1);
        const bound=await bindIndependent(launch,JSON.parse(scoreText),options,digest);
        const ratePack=await json(`src/audio/acoustic/r21/registry/launches-${rate}.json`);
        const program=await verifyLaunch(ratePack[programs.find(p=>p.id===id).rates[rate].programSha256]);
        const create=checkpoint=>createCheckedRenderer(program,'integrated',checkpoint);
        const scratchL=new Float32Array(8192),scratchR=scratchL.slice();
        function warm(renderer,frame,total){
            while(frame<total){
                const n=Math.min(scratchL.length,total-frame);
                renderer(scratchL.subarray(0,n),scratchR.subarray(0,n));frame+=n;
            }
        }
        for(const gain of gains){
            const derived=Buffer.alloc(raw.length), factor=10**(gain/20);
            let peak=0,maxDecayError=0;
            for(let i=0;i<row.frames*2;i++){
                const value=raw.readFloatLE(i*4)*factor;
                derived.writeFloatLE(value,i*4);
                peak=Math.max(peak,Math.abs(value));
                maxDecayError=Math.max(maxDecayError,Math.abs(derived.readFloatLE(i*4)/factor-raw.readFloatLE(i*4)));
            }
            assert(peak<.115 && maxDecayError<1e-8);
            const measured=loudness(derived,rate);
            assert(Math.abs(measured.truePeakDbtp-(source.find(s=>s.rate===rate&&s.gain===0)?.truePeakDbtp??measured.truePeakDbtp)-gain)<=.2);
            source.push({rate,gain,factor,samplePeakDbfs:db(peak),maxEnvelopeReconstructionError:maxDecayError,...measured});
        }
        const canonical=create(); let rawCursor=0;
        for(const [i,marker] of markerSeconds.entries()){
            const start=(marker+119.5)*rate, markerFrame=(marker+120)*rate, count=6*rate;
            const bedLeft=new Float32Array(count),bedRight=bedLeft.slice();
            if(i===0){
                const warmIntro=create();warm(warmIntro,0,start);
                const p=new ArrivalPresentation(create,rate*120,rate,start,warmIntro.checkpoint(launch.programSha256));
                for(let at=0;at<count;at+=128) p.render(canonical,start+at,bedLeft.subarray(at,at+128),bedRight.subarray(at,at+128));
                rawCursor=start+count-120*rate;
            }else{
                const rawStart=start-120*rate;
                warm(canonical,rawCursor,rawStart);
                for(let at=0;at<count;at+=128)canonical(bedLeft.subarray(at,at+128),bedRight.subarray(at,at+128));
                rawCursor=rawStart+count;
            }
            for(const gain of gains){
                const edition=await bindRevised(launch,bound.score,bound.descriptor,{arrival:'silent',bowlDb:gain},digest);
                for(const bed of (plusFour?[.2,.35,.65,1]:defaultBedOnly?[1]:[.2,.35,.65])) for(const signal of [.75,1]){
                    const output=Buffer.alloc(count*8), ordinary={bed,voice:.4,note:.8,signal};
                    let signalPower=0,bedPower=0,onsetSignal=0,onsetBed=0,decaySignal=0,peak=0,mixPeak=0,nonfinite=0,clipped=0,stray=0,duck=0,first=-1,last=-1;
                    const mix=new AuthoredMix(edition.score,{version:orchestrationVersion,selection:independentMix(options,ordinary),assets:[original]},
                        (frame,_vl,_vr,_nl,_nr,sl,sr,bl,br,g)=>{
                            const offset=frame-markerFrame, index=(frame-start)*8, sig=(sl*sl+sr*sr)/2, pad=(bl*bl+br*br)/2;
                            if (sl||sr) {
                                if(first<0)first=offset;
                                last=offset;
                                if(offset<0||offset>=row.frames)stray++;
                            }
                            if(offset>=0&&offset<row.frames){signalPower+=sig;bedPower+=pad;}
                            if(offset>=0&&offset<.1*rate){onsetSignal+=sig;onsetBed+=pad;}
                            if(offset>=3.5*rate&&offset<4.5*rate)decaySignal+=sig;
                            peak=Math.max(peak,Math.abs(sl),Math.abs(sr));
                            duck=Math.max(duck,Math.abs(g-bed));
                            const l=sl+bl,r=sr+br;
                            if(!Number.isFinite(l)||!Number.isFinite(r))nonfinite++;
                            if(Math.abs(l)>=1||Math.abs(r)>=1)clipped++;
                            mixPeak=Math.max(mixPeak,Math.abs(l),Math.abs(r));
                            output.writeFloatLE(l,index);output.writeFloatLE(r,index+4);
                        },0,undefined,[],edition.descriptor);
                    const l=bedLeft.slice(),r=bedRight.slice();
                    for(let at=0;at<count;at+=128)mix.render(l.subarray(at,at+128),r.subarray(at,at+128),start+at,Math.min(128,count-at));
                    let maximumImplementationError=0;
                    for(let f=0;f<count;f++)maximumImplementationError=Math.max(maximumImplementationError,
                        Math.abs(output.readFloatLE(f*8)-l[f]),Math.abs(output.readFloatLE(f*8+4)-r[f]));
                    assert(maximumImplementationError<3e-7 && !stray && !duck && !nonfinite && !clipped && peak<.115);
                    const name=`bowl-${markerNames[i]}-${gain}db-${rate}.flac`;
                    if(rate===44100&&bed===.35&&signal===.75)
                        command(['-y','-loglevel','error','-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0','-c:a','flac','-sample_fmt','s32',
                            '-bits_per_raw_sample','24',join(listening,name)],output);
                    for(const master of (plusFour?[.5,1]:[1])){
                        const mastered=master===1?output:Buffer.from(output);
                        if(master!==1)for(let byte=0;byte<mastered.length;byte+=4)
                            mastered.writeFloatLE(mastered.readFloatLE(byte)*master,byte);
                        const measurements=loudness(mastered,rate);
                        assert(measurements.truePeakDbtp<=-3);
                        rows.push({template:id,rate,marker:markerNames[i],originalPreparationSecond:marker,
                            sessionArrivalFrames:rate*120,settings:{bed,signal,voice:.4,master},gain,
                            firstNonzeroOffset:first,lastNonzeroOffset:last,signalOnlySamplePeakDbfs:db(peak*master),mixSamplePeakDbfs:db(mixPeak*master),
                            signalToBedRmsDb:rms(signalPower,row.frames)-rms(bedPower,row.frames),
                            first100MsSignalToBedDb:rms(onsetSignal,.1*rate)-rms(onsetBed,.1*rate),
                            decayLastSecondSignalDbfs:rms(decaySignal,row.frames)+db(master),maxDuck:duck,nonfinite,clipped,maximumImplementationError,...measurements});
                    }
                }
            }
            console.log(`Done ${rate} ${markerNames[i]} (${rows.length} matched cases).`);
        }
    }
    if(plusFour){
        const baseline=new Map();
        for(const row of rows){
            const key=JSON.stringify([row.rate,row.marker,row.settings]);
            if(row.gain===0)baseline.set(key,row);
            const original=baseline.get(key);
            assert(Math.abs(row.signalOnlySamplePeakDbfs-original.signalOnlySamplePeakDbfs-row.gain)<.001);
            assert.equal(row.firstNonzeroOffset,original.firstNonzeroOffset);
            assert.equal(row.lastNonzeroOffset,original.lastNonzeroOffset);
        }
    }
    const evidence={status:'PASS',source:'Original exact encoded WAV, Chromium native decode, actual checked renderer and AuthoredMix at each native sample rate. Offline windows; live evidence is separate.',
        sourceIdentity:'signals.bowl-short.1',sourceSha256:native[0].sourceSha256,derivedSource:source,measurementCount:rows.length,rows,
        maximumCombinedTruePeakDbtp:Math.max(...rows.map(x=>x.truePeakDbtp)),preferredForListeningDb:plusFour?finalBowlDb:12};
    await writeFile(join(out,plusFour?'BOWL_PLUS_4DB_QUALIFICATION.json':defaultBedOnly?'BOWL_DEFAULT_BED_COMPARISON.json':'BOWL_GAIN_TREATMENT_COMPARISON.json'),JSON.stringify(evidence,null,2)+'\n');
}finally{await server.close();}
