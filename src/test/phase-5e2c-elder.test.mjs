import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { authorizeElderManifest, elderEdition, resolveElderSlots } from '../audio/acoustic/r21/authored/elder-pack';
import { bindIndependent, independentBase, independentDefaults } from '../audio/acoustic/r21/authored/independent';
import { independentMix, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { AuthoredMix } from '../audio/acoustic/r21/authored/orchestration';

const rate=44100;
const selection={ ...independentDefaults('natural','focus-practice'), affirmationMode: 'collection' };
const launch=compileAuthored('settle-into-support',rate,independentBase(selection),1,1);
const key='bbw.elder.authorship.v2.654293c6e3eadad99cb0';
const sha=value=>createHash('sha256').update(value).digest('hex');
const emptyNative={ decodedFrames: rate*20, channels:1, audibleStart:100, audibleEnd:rate*16,
    speechIntervals:[[100,rate],[3*rate,4*rate],[6*rate,7*rate],[9*rate,10*rate],[12*rate,13*rate],[15*rate,16*rate]],
    effectTailFrames:0, duckRecoveryFrames: Math.round(rate*.65) };
const asset={ file:key+'.flac', sha256:'a'.repeat(64),encodedBytes:500,sourceTake:'fixture',
    native:{ [rate]:emptyNative } };
function pack() {
    return {schema:'bbw.authored-narration-pack/2.1.0',collection:'focus-practice',
        id:elderEdition.packId,version:elderEdition.packVersion,narratorIdentity:elderEdition.narratorIdentity,voiceId:elderEdition.voiceId,
        model:'eleven_v4',masteringVersion:elderEdition.masteringVersion,playbackProfile:elderEdition.playbackProfile,
        permission:'approved-for-local-delivery',distributionApproved:false,
        assets:{[key]:asset,...Object.fromEntries(Array.from({length:65},(_,i)=>['unused-'+i,{}]))},
        bindings:{'settle-into-support|*|collection|affirmation-guide':{
            recordingKey:key,role:'affirmation',form:'collection',native:{[rate]:[rate*732,rate*810]}}}};
}
async function verified() {
    const bound=await bindIndependent(launch.launch,JSON.parse(launch.scoreText),selection);
    return { score:bound.score, request:{launch:launch.launch,independent:bound.descriptor} };
}
it('pins the private edition, fails closed on a modified manifest and resolves only the exact authorised scored slot',async()=>{
    const text=JSON.stringify(pack());
    expect(await authorizeElderManifest(text,'b'.repeat(64),sha)).toBeUndefined();
    expect(await authorizeElderManifest(text+' ',sha(text),sha)).toBeUndefined();
    const p=await authorizeElderManifest(text,sha(text),sha);
    const { score,request }=await verified();
    expect(resolveElderSlots(p,score,request).map(s=>s.recordingKey)).toEqual([key]);
    const wrong={...score,reservations:score.reservations.map(r=>({...r,start_frame:r.start_frame+1}))};
    expect(()=>resolveElderSlots(p,wrong,request)).toThrow(/reservation/);
    expect(()=>resolveElderSlots(p,score,{...request,launch:{...request.launch,collection:'living-substrate'}})).toThrow(/verified Focus/);
    const off=await bindIndependent(launch.launch,JSON.parse(launch.scoreText),{...selection,affirmationMode:'silent'});
    expect(resolveElderSlots(p,off.score,{launch:launch.launch,independent:off.descriptor})).toEqual([]);
});
it('restores full bed gain between spoken phrases without changing the independent clock',async()=>{
    const {score,request}=await verified();
    const reservation=score.reservations[0];
    const voice=new Float32Array(emptyNative.decodedFrames);
    for(const [a,b] of emptyNative.speechIntervals) voice.fill(.05,a,b);
    const level={voice:1,bed:1,signal:1,note:1};
    let bed;
    const mix=new AuthoredMix(score,{ version:orchestrationVersion,selection:independentMix(selection,level),assets:[] },
      (...args)=>{bed=args[9];},0,undefined,[{recordingKey:key,reservationId:reservation.id,reservation,left:voice,
          speechIntervals:emptyNative.speechIntervals}]);
    const mark=reservation.start_frame;
    const l=new Float32Array(128),r=l.slice();
    for(let frame=mark;frame<mark+rate*.5;frame+=128)mix.render(l,r,frame,128);
    expect(bed).toBeCloseTo(10**(-3/20),6);
    for(let frame=mark+Math.ceil(rate*.5/128)*128;frame<mark+rate*2;frame+=128)mix.render(l,r,frame,128);
    expect(bed).toBeCloseTo(1,10);
    expect(request.independent.options.affirmationMode).toBe('collection');
    expect(mix.usedAssets()).toEqual([key]);
});
