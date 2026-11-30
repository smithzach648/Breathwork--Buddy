import { createHash } from 'node:crypto';
import { expect,it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { bindIndependent, independentBase, independentDefaults } from '../audio/acoustic/r21/authored/independent';
import { bindRevised, defaultArrival, finalBowl, finalBowlDb, finalRevisedBinding, revisedBowl, revisedVoiceSlots, verifyRevised } from '../audio/acoustic/r21/authored/revised';
import { resolveElderSlots } from '../audio/acoustic/r21/authored/elder-pack';
import { ArrivalPresentation } from '../audio/acoustic/r21/authored/arrival-presentation';
import { AuthoredClock } from '../audio/acoustic/r21/authored/clock';
import { mixDefaults, independentMix, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { AuthoredMix } from '../audio/acoustic/r21/authored/orchestration';
import { readArrivalPreference, writeArrivalPreference } from '../features/focus-practice/arrival-preference';
import { focusResult, FocusHistoryDatabase } from '../features/focus-practice/history';

const sha=text=>createHash('sha256').update(text).digest('hex');
async function plan(rate=44100,changes={},revised={arrival:'guided',bowlDb:12},id='living-substrate.warmth-returns'){
    const options={...independentDefaults('4-4-6',id.startsWith('living-substrate')?'living-substrate':'focus-practice'),
        prepGuidance:'guided',journeyGuidance:'guided',affirmationMode:'collection',prepSignals:true,softFelt:true,...changes};
    const {launch,scoreText}=compileAuthored(id,rate,independentBase(options),1,1);
    const historical=await bindIndependent(launch,JSON.parse(scoreText),options,sha);
    return {launch,history:historical,edition:await bindRevised(launch,historical.score,historical.descriptor,revised,sha),options};
}

it('uses preparation defaults only until the listener makes an explicit Arrival selection',()=>{
    expect(['guided','familiar','independent'].map(defaultArrival)).toEqual(['guided','silent','skip']);
    expect(readArrivalPreference(localStorage)).toBeUndefined();
    writeArrivalPreference(localStorage,'silent');
    expect(readArrivalPreference(localStorage)??defaultArrival('guided')).toBe('silent');
    expect(readArrivalPreference(localStorage)??defaultArrival('independent')).toBe('silent');
    writeArrivalPreference(localStorage);
    expect(readArrivalPreference(localStorage)).toBeUndefined();
});

it('binds and validates the exact 120-second session offset without changing sealed coordinates or protected timing',async()=>{
    for(const rate of [44100,48000]){
        const {edition:{score,descriptor},history,launch}=await plan(rate);
        expect(descriptor.offset).toBe(120*rate);
        expect(descriptor.totalFrames).toBe(1620*rate);
        expect(score.reservations.find(r=>r.id==='prep-phase-bowl.ecb').start_frame).toBe(120*rate);
        expect(score.protected).toEqual([585*rate,675*rate]);
        expect(score.stages.find(r=>r.start_frame===1109*rate)).toMatchObject({quiet:true,end_frame:1199*rate});
        expect(score.reservations.filter(r=>r.bus==='breath_clock')).toHaveLength(45);
        expect(score.reservations.find(r=>r.bus==='breath_clock').start_frame).toBe(310*rate);
        expect(score.reservations.filter(r=>r.bus==='breath_clock').at(-1).end_frame).toBe(520*rate);
        expect(score.reservations.filter(r=>r.id==='technique-intro'||r.id.startsWith('body-cue'))).toEqual([]);
        await expect(verifyRevised(launch,history.score,history.descriptor,{...descriptor,offset:0},sha)).rejects.toThrow(/Unverified/);
        expect(history.score.reservations.some(r=>r.id==='technique-intro')).toBe(true);
    }
});

it('keeps silent, skip, visual pacing and independent narration configurations distinct',async()=>{
    const rate=48000;
    const silent=await plan(rate,{softFelt:false},{arrival:'silent',bowlDb:12});
    expect(silent.edition.score.stages[0]).toMatchObject({role:'arrival',quiet:true,end_frame:120*rate});
    expect(silent.edition.score.reservations.every(r=>r.start_frame>=120*rate)).toBe(true);
    expect(silent.edition.score.reservations.some(r=>r.bus==='breath_clock')).toBe(true);
    expect(silent.edition.score.reservations.some(r=>r.id===revisedVoiceSlots.breath)).toBe(false);
    const skip=await plan(rate,{breath:'4-7-8',softFelt:false},{arrival:'skip',bowlDb:12});
    expect(skip.edition.descriptor.totalFrames).toBe(skip.launch.frames);
    expect(skip.edition.score.reservations.some(r=>r.id===revisedVoiceSlots.breath)).toBe(true);
    expect(skip.edition.score.reservations.filter(r=>r.bus==='breath_clock')).toHaveLength(12);
    const independent=await plan(rate,{prepGuidance:'independent'},{arrival:'guided',bowlDb:12});
    expect(independent.edition.score.reservations.some(r=>r.id===revisedVoiceSlots.welcome)).toBe(true);
    expect(independent.edition.score.reservations.some(r=>r.id===revisedVoiceSlots.release)).toBe(false);
    await expect(plan(rate,{prepSignals:false},{arrival:'skip',bowlDb:12})).rejects.toThrow(/canonical neutral/);
});

function counted(initial=0){
    let frame=initial;
    const render=(l,r)=>{for(let i=0;i<l.length;i++){l[i]=(++frame)/100;r[i]=-l[i];}};
    render.checkpoint=pin=>({frame,program_sha256:pin});
    return render;
}

it('pins the selected +4 dB treatment without moving a bowl or changing historical profile identities', async () => {
    for (const rate of [44100, 48000]) {
        const { launch, history, edition: { descriptor, score } } = await plan(rate, {}, { arrival: 'silent', bowlDb: finalBowlDb });
        const { edition: previous } = await plan(rate, {}, { arrival: 'silent', bowlDb: 12 });
        expect(descriptor).toMatchObject({ bowlProfile: finalBowl, options: { bowlDb: 4 } });
        expect(previous.descriptor.bowlProfile).toBe(revisedBowl);
        expect(score).toEqual(previous.score);
        expect(score.reservations.filter(row => row.bus === 'bowl')).toHaveLength(6);
        await expect(verifyRevised(launch, history.score, history.descriptor, { ...descriptor, bowlProfile: revisedBowl }, sha))
            .rejects.toThrow(/Unverified/);
        await expect(plan(rate, { prepSignals: false }, { arrival: 'skip', bowlDb: finalBowlDb })).rejects.toThrow(/neutral/);
    }
});

it('resolves only the selected journey welcome and the shared overview during Guided independent Arrival', async () => {
    const { launch, history } = await plan(44100, {
        prepGuidance: 'independent', journeyGuidance: 'off', affirmationMode: 'silent', softFelt: false,
    });
    const pack = { schema: 'bbw.authored-narration-pack/2.3.0', collection: 'combined', assets: {}, bindings: {},
        supplemental: { version: finalRevisedBinding, bindings: {} } };
    const guided = await bindRevised(launch, history.score, history.descriptor, { arrival: 'guided', bowlDb: 4 }, sha, finalRevisedBinding);
    for (const [number, role, form] of [[1, revisedVoiceSlots.welcome, launch.templateId], [2, revisedVoiceSlots.overview, '*']]) {
        const span = guided.score.reservations.find(row => row.id === role);
        const recordingKey = 'bbw.elder.preparation.v1.' + String(number).padStart(24, '0');
        pack.assets[recordingKey] = { file: recordingKey + '.flac', sha256: 'a'.repeat(64), encodedBytes: 100,
            sourceTake: '1', originalSha256: 'b'.repeat(64), providerPromptSha256: 'c'.repeat(64),
            native: { 44100: { channels: 1, decodedFrames: 44100, audibleStart: 8820, audibleEnd: 22050,
                effectTailFrames: 0, duckRecoveryFrames: 28665, speechIntervals: [[8820, 22050]] } } };
        pack.supplemental.bindings[role+'|'+form] = { recordingKey, role, form, native: { 44100: [span.start_frame, span.end_frame] } };
    }
    const request = { launch, independent: history.descriptor, revised: guided };
    expect(resolveElderSlots(pack, guided.retained, request).map(slot => slot.reservation.id))
        .toEqual([revisedVoiceSlots.welcome, revisedVoiceSlots.overview]);
    const silent = await bindRevised(launch, history.score, history.descriptor, { arrival: 'silent', bowlDb: 4 }, sha, finalRevisedBinding);
    expect(resolveElderSlots(pack, silent.retained, { ...request, revised: silent })).toEqual([]);
    const release = pack.supplemental.bindings[revisedVoiceSlots.welcome+'|'+launch.templateId];
    release.native[44100][0]++;
    expect(() => resolveElderSlots(pack, guided.retained, request)).toThrow(/reservation/);
});
it('keeps raw preparation sample zero cold and blends through the introduction boundary',()=>{
    const offset=10,rate=6,primary=counted(),create=cp=>counted(cp?.frame??0);
    const intro=new ArrivalPresentation(create,offset,rate);
    const l=new Float32Array(16),r=l.slice();
    let raw;
    intro.render(primary,0,l,r,(a)=>{raw=a.slice();});
    expect(raw[offset]).toBeCloseTo(.01);
    expect(raw[offset+1]).toBeCloseTo(.02);
    expect(primary.checkpoint('pin').frame).toBe(6);
    expect(l[0]).toBe(0);
    expect(l[offset]).toBeCloseTo(.11);
    expect(intro.checkpoint('pin').frame).toBe(16);
});

it('freezes both the native Arrival and canonical renderer positions and resumes from the verified pair',async()=>{
    const {edition:{score,descriptor},options}=await plan();
    const base=counted(),create=cp=>counted(cp?.frame??0),intro=new ArrivalPresentation(create,descriptor.offset,score.rate);
    const notices=[];
    const clock=new AuthoredClock(score,descriptor.transportSha256,base,create,n=>notices.push(n),()=>{},0,
        new AuthoredMix(score,{version:orchestrationVersion,selection:independentMix(options,mixDefaults),assets:[]}),intro);
    const l=new Float32Array(128),r=l.slice();
    clock.start();clock.render(l,r);
    clock.pause();
    while(clock.status==='pausing') clock.render(l,r);
    const cp=clock.checkpoint();
    expect(cp.renderer.frame).toBe(0);
    expect(cp.introduction.frame).toBe(clock.framePosition);
    clock.resume();
    expect(clock.status).toBe('resuming');
    expect(clock.render(l,r)).toBe(128);
});
it('saves incomplete Arrival provenance in the existing history store while keeping old duration records intact',async()=>{
    const {launch,history,edition:{descriptor},options}=await plan();
    const mix={version:orchestrationVersion,selection:independentMix(options,mixDefaults),loadedAssets:[]};
    const position={frame:45000,naturalAt:null};
    const args=['revised','2026-11-29T00:00:00Z',launch,position,'ended-early',mix,{observation:'room'},history.descriptor,[]];
    const newResult=focusResult(...args,undefined,descriptor);
    const prior=focusResult('original',...args.slice(1));
    const db=new FocusHistoryDatabase('revised-qualification-test');
    try{
        await db.save(newResult);await db.save(prior);await db.save(newResult);
        expect(await db.sessions.count()).toBe(2);
        expect(newResult).toMatchObject({schema:'bbw.authored-practice-result/5.0.0',plannedFrames:launch.frames+120*launch.rate});
        expect(prior.plannedFrames).toBe(launch.frames);
        expect(newResult).not.toHaveProperty('personalText');
    }finally{await db.delete();}
});
