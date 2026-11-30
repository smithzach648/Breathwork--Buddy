import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createServer } from 'vite';

const dir=resolve(process.argv[2]??'../tmp/phase-5f1b');
const out=join(dir,'validation');
const final=process.argv.includes('--final-plus-four');
const stagedFour=final||process.argv.includes('--staged-plus-four');
const read=async name=>JSON.parse(await readFile(name,'utf8'));
const projection=await read(join(dir,'../phase-5e2b4-finalization/PRODUCTION_PLACEMENT_MAP.json'));
const queue=await read(join(stagedFour?join(dir,'../phase-5f1b/validation'):out,'BBW_PHASE_5F_1C_SUPPLEMENTAL_PRODUCTION_QUEUE.json'));
const packDir=join(dir,final?'final-pack':'../phase-5f/combined-pack');
const raw=await readFile(join(packDir,'manifest.json'),'utf8');
const pin=(await readFile(join(packDir,'manifest.sha256'),'utf8')).trim();
const sha=s=>createHash('sha256').update(s).digest('hex');
const server=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
const reports={perRate:{},perCollection:{},modes:{},voices:{},occurrences:0,configurations:0,retainedVoiceOccurrences:0,
    notes:0,visualPhases:0,markers:0,supplementalFixtures:0};
const example={};
const invalid=new Set([...queue.supersededOnlyInRevised,...queue.distinctLegacyNaturalCollision.records].map(x=>x.recordingKey));
const seal=createHash('sha256');
const actual=new Map(stagedFour?(await read(join(out,'STAGED_BROWSER_DECODE_VALIDATION.json'))).results.map(row=>[row.recordingKey,row.d]):[]);
const retainedKeys=new Set();
let minimumMargin;
const largestEligibleSessions={};
try {
    const { compileAuthored }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
    const { bindIndependent,independentBase }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
    const { bindRevised,arrivalModes,bowlLevels,finalBowlDb,finalBowl,finalRevisedBinding,revisedVoiceSlots,rhythms,requiresAudibleNotes }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/revised.ts');
    const { authorizeElderManifest,resolveElderSlots }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/elder-pack.ts');
    const pack=await authorizeElderManifest(raw,pin,sha);
    assert(pack && Object.keys(pack.assets).length===(final?139:120));
    const observedKeys=new Set();
    for(const g of projection.groups){
        const rate=g.rate;
        for(const v of g.variants){
            const options={breath:g.breath,prepGuidance:g.prepGuidance,journeyGuidance:g.journeyGuidance,affirmationMode:g.affirmationMode,
                softFelt:g.softFelt,prepSignals:v.prepSignals,privateHum:v.privateHum,...(g.register?{register:g.register}:{})};
            const launch=compileAuthored(g.template,rate,independentBase(options),1,1);
            const historical=await bindIndependent(launch.launch,JSON.parse(launch.scoreText),options,sha);
            assert.equal(historical.descriptor.supplementalSha256,v.sha256);
            for(const arrival of arrivalModes) for(const bowlDb of (options.prepSignals?(stagedFour?[finalBowlDb]:bowlLevels):[0])){
                const {descriptor,score,retained}=await bindRevised(launch.launch,historical.score,historical.descriptor,
                    {arrival,bowlDb},sha,final?finalRevisedBinding:undefined);
                if(stagedFour)assert.equal(descriptor.bowlProfile===finalBowl,options.prepSignals);
                const shift=arrival==='skip'?0:rate*120;
                assert.equal(descriptor.offset,shift);
                assert.equal(score.frames,launch.launch.frames+shift);
                assert.deepEqual(score.acoustic.slice(shift?1:0).map(x=>[x.start_frame-shift,x.end_frame-shift]),
                    historical.score.acoustic.map(x=>[x.start_frame,x.end_frame]));
                assert.deepEqual(score.protected,[465*rate+shift,555*rate+shift]);
                const previous=resolveElderSlots(pack,retained,{launch:launch.launch,independent:historical.descriptor});
                const selected=final?resolveElderSlots(pack,retained,{launch:launch.launch,independent:historical.descriptor,revised:{descriptor,score}}):undefined;
                if(g.template.endsWith('.warmth-returns')){
                    const four=score.stages.find(x=>x.start_frame===989*rate+shift);
                    assert(four.quiet && four.end_frame===1079*rate+shift);
                }
                for(const row of previous){
                    assert(!invalid.has(row.recordingKey));
                    retainedKeys.add(row.recordingKey);
                    assert(score.reservations.some(r=>r.id===row.reservation.id&&r.start_frame===row.reservation.start_frame+shift&&r.end_frame===row.reservation.end_frame+shift));
                }
                const exactExpected=g.placements.map(i=>projection.placements[i]).filter(x=>!invalid.has(x.key));
                assert.deepEqual(previous.map(x=>x.recordingKey).sort(),exactExpected.map(x=>x.key).sort());
                const notes=score.reservations.filter(x=>x.bus==='note');
                const phases=score.reservations.filter(x=>x.bus==='breath_clock');
                const count=rhythms[options.breath].cycles;
                const route=rhythms[options.breath].phases;
                assert.equal(notes.length,options.softFelt?count*route.length:0);
                assert.equal(phases.length,count*route.length);
                for(let i=0;i<phases.length;i++){
                    const r=phases[i], phase=route[i%route.length];
                    assert(r.id.endsWith('-'+phase[0]));
                    assert.equal(r.start_frame,phases[i-1]?.end_frame??190*rate+shift);
                    assert.equal(r.end_frame-r.start_frame,phase[1]*rate);
                    if(options.softFelt)assert.equal(notes[i].end_frame,r.start_frame+Math.round(1.2*rate));
                }
                assert((phases.at(-1)?.end_frame??0)<=400*rate+shift);
                const signals=score.reservations.filter(x=>x.bus==='bowl');
                assert.equal(signals.length,options.prepSignals?6:0);
                signals.forEach((r,i)=>assert.deepEqual([r.start_frame,r.end_frame],[[0,120,420,570,720,840][i]*rate+shift,
                    ([0,120,420,570,720,840][i]+6)*rate+shift]));
                const added=score.reservations.filter(r=>Object.values(revisedVoiceSlots).includes(r.id));
                const allowed=(arrival==='guided'?2:0)+(options.prepGuidance==='independent' ? 0 :
                    1+Number(!requiresAudibleNotes(options.breath)||options.softFelt));
                assert.equal(added.length,allowed);
                if(selected)assert.equal(selected.length,previous.length+allowed);
                for(const r of added){
                    const eligible=queue.recordings.filter(x=>x.role===r.id &&
                        (!x.eligibility.template || x.eligibility.template===g.template) &&
                        (!x.eligibility.breathing || x.eligibility.breathing===options.breath) &&
                        (!x.eligibility.prepGuidance || x.eligibility.prepGuidance.includes(options.prepGuidance)));
                    assert.equal(eligible.length,1);
                    const [matched]=eligible;
                    const native=matched.native[rate], base=r.id.startsWith('arrival.')?0:shift;
                    assert.deepEqual([r.start_frame,r.end_frame],[native.startFrame+base,native.endFrame+base]);
                    assert(r.end_frame<=190*rate+shift);
                    if(stagedFour){
                        const clock=actual.get(matched.recordingKey).find(item=>item.rate===rate);
                        const marginFrames=r.end_frame-r.start_frame-clock.occupiedFrames;
                        assert.equal(marginFrames,clock.marginFrames);
                        assert(marginFrames>=0);
                        const marginSeconds=marginFrames/rate;
                        if(!minimumMargin||marginSeconds<minimumMargin.seconds)
                            minimumMargin={code:matched.id,rate,frames:marginFrames,seconds:marginSeconds};
                    }
                    if(selected){
                        const resolution=selected.find(item=>item.reservation.id===r.id);
                        assert(resolution?.recordingKey===matched.recordingKey);
                        assert(resolution.reservation===r);
                        assert(!phases.length || r.end_frame<=phases[0].start_frame);
                    }
                    observedKeys.add(matched.recordingKey);
                    reports.voices[matched.id]=(reports.voices[matched.id]??0)+1;
                }
                if(selected){
                    const pcmBytes=selected.reduce((total,item)=>total+item.native.decodedFrames*4,0);
                    const key=g.collection+' at '+rate+' Hz';
                    if(!largestEligibleSessions[key]||pcmBytes>largestEligibleSessions[key].pcmBytes)
                        largestEligibleSessions[key]={template:g.template,arrival,bowlDb,options,recordings:selected.length,pcmBytes};
                }
                reports.configurations++;
                reports.supplementalFixtures+=added.length;
                reports.retainedVoiceOccurrences+=previous.length;
                reports.occurrences+=score.reservations.length;
                reports.notes+=notes.length;reports.visualPhases+=phases.length;reports.markers+=signals.length;
                reports.perRate[rate]=(reports.perRate[rate]??0)+1;
                reports.perCollection[g.collection]=(reports.perCollection[g.collection]??0)+1;
                reports.modes[arrival]=(reports.modes[arrival]??0)+1;
                seal.update(descriptor.transportSha256);
                if(g.template.endsWith('.warmth-returns')&&g.register==='poetic'&&options.prepGuidance==='guided'&&options.journeyGuidance==='guided'&&
                    v.prepSignals&&!v.privateHum&&options.affirmationMode==='collection'&&(options.breath==='natural'||options.softFelt)&&bowlDb===(stagedFour?finalBowlDb:12)){
                    example[rate+'|'+arrival+'|'+options.breath]={descriptor,score};
                }
            }
        }
    }
    assert.equal(observedKeys.size,19);
    if(stagedFour){
        assert.equal(retainedKeys.size+invalid.size+(final?observedKeys.size:0),Object.keys(pack.assets).length);
        assert.equal(actual.size,observedKeys.size);
    }
    const result={status:'PASS',historicalSignedVariants:projection.groups.flatMap(g=>g.variants).length,
        validExpansion:final?'One approved gain with signals on, neutral with signals off. Both humming choices, all Arrival modes, and the final trusted pack.':
            stagedFour?'One approved gain with signals on, neutral with signals off. Both humming choices and all Arrival modes are included. The final manifest binding is pending source-index verification.':
            'Per original group and rate, enumerate both private humming flags, each Arrival mode, and one gain for signals Off or five gains for signals On. Runtime note availability or mute does not add a score option.',inputManifestSha256:pin,
        ...(stagedFour?{retainedUnique:retainedKeys.size,supplementalUnique:observedKeys.size,minimumActualStagedNativeMargin:minimumMargin}:{}),
        ...(final?{largestEligibleSessions,libraryUnique:Object.keys(pack.assets).length,revisedUnique:retainedKeys.size+observedKeys.size}:{}),
        compiledDigest:seal.digest('hex'),...reports};
    await writeFile(join(out,final?'FINAL_OPTION_AND_BINDING_VALIDATION.json':stagedFour?'STAGED_OPTION_AND_BINDING_VALIDATION.json':'REVISED_OPTION_AND_BINDING_VALIDATION.json'),JSON.stringify(result,null,2)+'\n');
    await writeFile(join(out,'REVISED_PREPARATION_SCORE.json'),JSON.stringify({status:'PASS',coordinates:'Native half-open session frames',example},null,2)+'\n');
    console.log(JSON.stringify(result,null,2));
} finally { await server.close(); }
