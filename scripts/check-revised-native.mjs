import assert from 'node:assert/strict';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

export async function checkRevisedNative({run,programFor,rate,options,result}) {
    const focus='settle-into-support', living='living-substrate.warmth-returns';
    const reference={bed:.35,voice:.40,note:.8,signal:.75};
    const guided={prepGuidance:'guided',journeyGuidance:'guided',affirmationMode:'collection',prepSignals:true,softFelt:true};
    const opts=(id,breath,prep={})=>({id,options:{...options,breath},independent:{...guided,softFelt:breath!=='natural',
        ...(id.startsWith('living-substrate.') ? {register:'poetic'} : {}),...prep}, levels:reference,realElder:true});
    const suite=process.env.BBW_REVISED_RUN;
    if(suite==='final-full'){
        const id=rate===44100?living:focus;
        const duration=programFor(id).frames/rate+120;
        assert.equal(duration,id===living?27*60:29*60);
        const row=await run('final-full-'+id,{...opts(id,id===living?'4-4-6':'5-5'),
            revised:{arrival:'guided',bowlDb:4},connectOnReady:true,preRoll:true,seconds:duration+7});
        assert.deepEqual(row.terminal,['completed',duration*rate]);
        assert.equal(row.processed,duration*rate);
        assert.equal(row.gaps,0);
        assert.equal(row.audit.nonfinite,0);
        assert(row.audit.peak<1);
        assert.equal(row.audit.voiceNoteOverlap+row.audit.maximumDuckWhilePacing,0);
        assert.equal(row.audit.protectedFrames,90*rate);
        assert.equal(row.audit.protectedSupplementalPeak+row.audit.straySignalFrames,0);
        assert.equal(row.audit.protectedGainDeviation,1-reference.bed);
        assert.equal(row.audit.markers.length,6);
        for (const [i,second] of [0,120,420,570,720,840].entries()) {
            const marker=row.audit.markers[i];
            assert.equal(marker.start,(120+second)*rate);
            assert.equal(marker.end,marker.start+6*rate);
            assert(marker.first>=marker.start && marker.last<marker.end && marker.peak>0);
        }
        if(id===living){
            const still=row.audit.quietStages.find(span=>span.start===(120+989)*rate);
            assert(still?.frames===90*rate && still.supplementalPeak===0 && still.duckDeviation===1-reference.bed);
        }
        for(const slot of ['arrival.welcome','arrival.preparation-overview','revised.progressive-release','revised.breath-instruction','affirmation-guide',id===living?'ls.return':'r3.return.orient']){
            const asset=row.elderAssets.find(item=>item.reservation===slot);
            assert(asset && row.usedAssets.includes(asset.key),slot);
        }
        assert.equal(row.elderAssets.filter(a=>a.key.startsWith('bbw.elder.preparation.v1.')).length,4);
        assert(!row.loadedElder.some(key=>row.elderAssets.some(a=>a.key===key&&(/body-cue|technique-intro/.test(a.reservation)))));
        assert(!row.usedAssets.some(key=>key.startsWith('qa.')));
        return;
    }
    if(suite==='continuous' || suite==='full'){
        const full=suite==='full';
        const lower=rate===44100, id=lower?living:focus;
        const duration=programFor(id).frames/rate+120;
        const row=await run('arrival-preparation-continuous',{...opts(id,lower?'4-4-6':'5-5',lower?{}:{prepGuidance:'familiar'}),
            revised:{arrival:lower?'guided':'silent',bowlDb:12},revisedFixture:'maximum',connectOnReady:true,preRoll:true,
            stopAt:full?undefined:1022*rate,seconds:full?duration+7:1032});
        if(full) assert.deepEqual(row.terminal,['completed',duration*rate]);
        else assert.equal(row.terminal[0],'ended-early');
        assert(row.processed>=1026*rate && row.elapsedSeconds>=1025);
        assert.equal(row.audit.nonfinite,0);
        assert.equal(row.audit.voiceNoteOverlap,0);
        assert.equal(row.audit.maximumDuckWhilePacing,0);
        assert.equal(row.audit.protectedFrames,90*rate);
        assert.equal(row.audit.protectedSupplementalPeak,0);
        assert.equal(row.audit.protectedGainDeviation,1-reference.bed);
        assert.equal(row.audit.straySignalFrames,0);
        assert.equal(row.audit.markers.length,6);
        for (const [i,second] of [0,120,420,570,720,840].entries()) {
            const mark=row.audit.markers[i];
            assert.equal(mark.start,(120+second)*rate);
            assert.equal(mark.end,mark.start+6*rate);
            assert(mark.first>=mark.start && mark.last<mark.end && mark.peak>0);
        }
        if(lower) {
            assert(row.usedAssets.includes('qa.arrival.welcome-maximum'));
            assert(row.usedAssets.includes('qa.arrival.preparation-overview-maximum'));
            const four=row.audit.quietStages.find(x=>x.start===(120+989)*rate);
            assert(four && four.frames===(full?90*rate:0));
            if(full) assert(four.supplementalPeak===0 && four.duckDeviation===1-reference.bed);
        } else assert(!row.usedAssets.some(key=>key.startsWith('qa.arrival.')));
        assert(row.usedAssets.includes('qa.revised.progressive-release-maximum') && row.usedAssets.includes('qa.revised.breath-instruction-maximum'));
        assert(!row.loadedElder.some(key=>row.elderAssets.some(a=>a.key===key&&(/body-cue|technique-intro/.test(a.reservation)))));
        return;
    }

    const builders=new Map();
    async function checkpoint(id,seconds) {
        if(seconds===0) return;
        const limit=Math.round(seconds*rate);
        let b=builders.get(id);
        if(!b || b.frame>limit) {
            const sealed=programFor(id);
            b={sealed,frame:0,render:createCheckedRenderer(await verifyLaunch(sealed),'integrated')};
            builders.set(id,b);
        }
        const a=new Float32Array(8192),r=a.slice();
        while(b.frame<limit){
            const n=Math.min(a.length,limit-b.frame);
            b.render(a.subarray(0,n),r.subarray(0,n));
            b.frame+=n;
        }
        return b.render.checkpoint(b.sealed.program_sha256);
    }
    async function window(label,config,start,end,extra={}) {
        const mode=config.revised?.arrival??'skip', offset=mode==='skip'?0:120;
        // Each stream starts from its actual warm diagnostic checkpoint. The frozen preparation stream is independent.
        const source=Math.max(0,start-offset);
        const introduction=offset && start<122 ? await checkpoint(config.id,start) : undefined;
        const base=await checkpoint(config.id,source);
        for(let attempt=0;attempt<3;attempt++) {
            const name='revised-'+label+(attempt?'-repeat-'+attempt:'');
            try {
                const row=await run(name,{...config,seconds:16,preRoll:true,sessionStart:Math.round(start*rate),
                    checkpoint:base,introductionCheckpoint:introduction,stopAt:end===null?undefined:Math.round(end*rate),...extra});
                const timingFits=t=>t.p95<=t.quantum*.5 && t.p99<=t.quantum*.75 && t.zero<t.count*.02;
                if(extra.timed && (!timingFits(row.timing) || (row.timing.handoff && !timingFits(row.timing.handoff)))){
                    row.timingRejected='Callback percentile or diagnostic clock quality';
                    continue;
                }
                return row;
            } catch(error) {
                const row=result.combined.at(-1);
                if(row?.name!==name || !row.gaps) throw error;
                row.rejected=String(error);
            }
        }
        throw new Error('No accepted revised capture for '+label);
    }
    const guidedNatural={...opts(living,'natural',{softFelt:false}),revised:{arrival:'guided',bowlDb:12},revisedFixture:'short'};
    const silent={...guidedNatural,revised:{arrival:'silent',bowlDb:12}};
    const guidedIndependent={...opts(focus,'natural',{prepGuidance:'independent',softFelt:false}),
        revised:{arrival:'guided',bowlDb:12},revisedFixture:'maximum'};
    const final=(id,breath,arrival='guided',overrides={})=>({...opts(id,breath,overrides),revised:{arrival,bowlDb:4}});
    function played(row,slot,at) {
        const recording=row.elderAssets.find(item=>item.reservation===slot);
        assert(recording?.key.startsWith('bbw.elder.preparation.v1.'));
        assert(row.usedAssets.includes(recording.key),slot);
        assert.equal(row.first[0],Math.round(at*rate)+recording.firstNonzero);
        return recording;
    }
    if (suite === 'ecb-continuity') {
        const profile = 'bbw.authored-arrival-presentation/1.1.0';
        const id = rate === 44100 ? living : focus;
        for (const [arrival, signals] of [['guided', true], ['silent', false], ['skip', true], ['skip', false]]) {
            const start = arrival === 'skip' ? 0 : 118;
            const bowl = arrival === 'skip' ? 0 : 120 * rate;
            const row = await window('ecb-continuity-' + arrival + '-' + signals,
                { ...final(id,'natural',arrival,{ softFelt:false,prepSignals:signals }),
                    revised:{ arrival, bowlDb:signals ? 4 : 0, ecbPresentation:profile } },
                start,start+5,{ connectOnReady:true });
            assert.equal(row.revised.presentation, profile);
            assert.equal(row.rawError, 0);
            assert.equal(row.first[4], signals ? bowl + row.firstOffsets['signals.bowl-short.1'] : -1);
            assert(row.truePeakDbtp <= -3 && row.sumError < 3e-7);
        }
        return;
    }
    if (suite === 'ecb-continuity-timing') {
        const id = rate === 44100 ? living : focus;
        for (const [arrival, begin, end] of [['guided',116,125],['skip',0,8]]) {
            const config = final(id,'natural',arrival,{ softFelt:false });
            await window('ecb-continuity-timing-' + arrival,
                { ...config, revised:{ ...config.revised, ecbPresentation:'bbw.authored-arrival-presentation/1.1.0' } },
                begin,end,{ timed:true, measureOnly:true, profileKernel:true, connectOnReady:true });
        }
        return;
    }
    if (suite === 'melodic-strike-fixture') {
        const id = rate === 44100 ? living : focus;
        const pacingProfile = 'bbw.preparation-felt-pentatonic/1.0.0';
        const ecbPresentation = 'bbw.authored-arrival-presentation/1.1.0';
        const settings = breath => ({ ...final(id,breath,'skip'), revised:{ arrival:'skip',bowlDb:4,pacingProfile,ecbPresentation }, strikeFixture:true });
        for (const breath of ['5-5','4-4-6','4-7-8']) {
            const row = await window('melodic-' + breath, settings(breath), 189.5, 198.5, {connectOnReady:true});
            assert.equal(row.rawError, 0);
            assert.equal(row.noteVoiceOverlap + row.noteDuckedFrames, 0);
            assert.deepEqual(row.noteRuns.map(run=>run.start), Array.from({length:9},(_,i)=>(190+i)*rate+1));
            assert(row.noteRuns.every(run=>run.end-run.start<.83*rate));
            assert(row.noteRuns[0].peak > row.noteRuns[1].peak * 1.9);
            const notes=row.traces.filter(t=>t.bus==='note' && t.disposition==='eligible');
            assert.deepEqual(notes.map(t=>t.frame+1),row.noteRuns.map(run=>run.start));
        }
        const pause = await window('melodic-pause-resume',settings('4-4-6'),189.5,195.5,{control:'pause',controlAfter:1});
        assert(pause.notices.some(x=>x[0]==='paused'));
        assert.equal(new Set(pause.noteRuns.map(run=>run.start)).size,pause.noteRuns.length);
        assert(pause.noteRuns.slice(1).every(run=>(run.start-1)%rate===0));
        assert(pause.noteRuns.length>3);
        const override = await window('melodic-natural-release',settings('4-7-8'),189.5,195.5,{control:'natural',controlAfter:1});
        const frame = override.traces.find(t=>t.type==='cancel-bus'&&t.reason==='natural').frame;
        assert.equal(override.noteRuns.length,1);
        assert(override.noteRuns[0].end<=frame + Math.round(rate*.025));
        assert(override.traces.some(t=>t.bus==='note'&&t.disposition==='cancelled'&&t.frame%rate===0));
        const mute = await window('melodic-muted', { ...settings('4-7-8'), levels:{...reference,note:0} },189.5,193.5);
        assert.equal(mute.first[2],-1);
        assert(mute.traces.some(t=>t.bus==='breath_clock'&&t.disposition==='eligible'));
        return;
    }
    if (suite === 'qualified-melodic') {
        const id = rate === 44100 ? focus : living;
        for (const breath of ['5-5','4-4-6','4-7-8']) {
            const config = final(id,breath,'guided',{ ...(id===living?{register:'plain'}:{}) });
            const row = await window('qualified-melodic-' + breath,
                { ...config, revised:{ ...config.revised, ecbPresentation:'bbw.authored-arrival-presentation/1.1.0',
                    pacingProfile:'bbw.preparation-felt-pentatonic/1.0.0' }, actualStrikes:true },
                309.5,319,{ connectOnReady:true });
            assert.equal(row.rawError,0);
            assert.equal(row.noteVoiceOverlap+row.noteDuckedFrames+row.strayNotes,0);
            assert.equal(row.missing.length,0);
            const completeWindows = row.noteWindows.filter(note => note.start < 319 * rate);
            assert.equal(completeWindows.length,9);
            for (const [index,note] of completeWindows.entries()) {
                assert.equal(note.start,(310+index)*rate);
                assert(note.first>=note.start && note.first-note.start<rate*.025);
                assert(note.last<note.start+.701*rate && note.last>note.first);
            }
            assert(completeWindows[0].peak > 2.4 * completeWindows[1].peak);
        }
        return;
    }
    if(suite==='final-welcomes'){
        const ids=rate===44100 ? [focus,'room-to-notice','a-question-to-carry','a-moment-revisited','maps-and-margins','room-to-begin-again'] :
            [living,'living-substrate.beneath-the-noise','living-substrate.stillpoint','living-substrate.seed','living-substrate.fracture-and-fusion','living-substrate.space-between'];
        const keys=new Set();
        for(const id of ids){
            const row=await window('welcome-'+id,final(id,'natural','guided',{prepGuidance:'independent',affirmationMode:'silent',
                journeyGuidance:'off',softFelt:false}),14,21);
            keys.add(played(row,'arrival.welcome',15).key);
            assert.equal(row.loadedElder.length,2);
        }
        assert.equal(keys.size,6);
        const overview=await window('shared-overview',final(ids[0],'natural','guided',{prepGuidance:'independent',softFelt:false}),57,63);
        played(overview,'arrival.preparation-overview',58);
        return;
    }
    if(suite==='final-targeted'){
        const pure=rate===44100?living:focus;
        const silence=await window('final-silent-arrival',final(pure,'natural','silent'),14,21);
        assert.equal(silence.first[0],-1);
        assert.equal(silence.firstDucked,-1);
        const handoff=await window('final-first-marker-pause',final(pure,'5-5'),118.5,127.5,{control:'pause',controlAfter:1});
        assert(handoff.notices.find(x=>x[0]==='paused')[1]<120*rate);
        assert.equal(handoff.first[4],120*rate+handoff.firstOffsets['signals.bowl-short.1']);
        assert.equal(handoff.traces.filter(t=>t.id==='prep-phase-bowl.ecb'&&t.disposition==='eligible').length,1);
        const release=await window('final-release',final(pure,'natural','skip',{prepGuidance:rate===44100?'guided':'familiar'}),125.5,135);
        played(release,'revised.progressive-release',126);
        for(const breath of (rate===44100?['5-5','4-7-8']:['natural','4-4-6'])){
            const active=await window('final-breath-'+breath,final(pure,breath,'skip',
                {softFelt:breath!=='natural'&&breath!=='4-7-8',...(pure===living?{register:'plain'}:{})}),159.5,169);
            played(active,'revised.breath-instruction',160);
        }
        const paced=final(pure,'4-4-6','skip');
        const naturalBefore=await window('final-natural-before',paced,158,167,{control:'natural',controlAfter:.6});
        assert.equal(naturalBefore.first[0],-1);
        const cancel=await window('final-natural-during-voice',paced,158,169,{control:'natural',controlAfter:4});
        const cancelled=cancel.traces.find(t=>t.type==='cancel-bus'&&t.reason==='natural');
        assert(cancelled && cancel.first[0]>=160*rate && cancel.last[0]<cancelled.frame+.025*rate);
        const missing=await window('final-note-buffer-missing',paced,159,168,{omitAsset:'felt.hold-in'});
        assert.equal(missing.first[0],-1);
        const muted=await window('final-note-bus-muted',{...paced,levels:{...reference,note:0}},159,168);
        assert.equal(muted.first[0],-1);
        const naturalPacing=await window('final-natural-during-pacing',paced,189,200,{control:'natural',controlAfter:1.25});
        const stopped=naturalPacing.traces.find(t=>t.type==='cancel-bus'&&t.reason==='natural');
        assert(stopped && naturalPacing.first[2]<stopped.frame && naturalPacing.last[2]<stopped.frame+.025*rate);
        const activeWelcome=await window('final-stop-during-welcome',final(pure,'5-5'),14,19,{control:'pause',controlAfter:2});
        assert(activeWelcome.notices.some(x=>x[0]==='paused'));
        played(activeWelcome,'arrival.welcome',15);
        const fault=await window('final-missing-welcome',final(pure,'5-5'),14,21,
            {fault:{url:activeWelcome.elderAssets.find(a=>a.reservation==='arrival.welcome').key+'.flac',status:404}});
        assert.equal(fault.first[0],-1);
        const past=await window('final-original-prep',{...opts(pure,'5-5')},124.5,134);
        assert(past.elderAssets.some(a=>a.reservation==='technique-intro')&&past.first[0]>=126*rate);
        return;
    }
    if(suite==='final-timing'){
        const id=rate===44100?living:focus;
        for(const [label,start,end] of [['welcome',14,24],['handoff',116,126],['release',245,254],['pacing',311,321]])
            await window('final-'+label+'-timing',final(id,rate===44100?'4-4-6':'5-5'),start,end,
                {timed:true,measureOnly:true,profileKernel:true});
        return;
    }
    if(suite==='final-limits'){
        const id=rate===44100?living:focus;
        const loud={...final(id,'5-5'),levels:{bed:1,voice:1,note:1,signal:1}};
        const welcome=await window('final-full-level-welcome',loud,14,24);
        played(welcome,'arrival.welcome',15);
        const preparation=await window('final-full-level-first-bowl-and-ecb',loud,119,129);
        assert.equal(preparation.first[4],120*rate+preparation.firstOffsets['signals.bowl-short.1']);
        const release=await window('final-full-level-release',loud,245,255);
        played(release,'revised.progressive-release',246);
        const mute=await window('final-note-mute-and-resume',{...final(id,'5-5','skip')},158,169,{installFollowupControl:[
            {frame:162*rate,command:{type:'levels',levels:{...reference,note:0}}},
            {frame:165*rate,command:{type:'levels',levels:reference}},
        ]});
        played(mute,'revised.breath-instruction',160);
        assert(mute.appliedLevelFrames[0]<mute.appliedLevelFrames[1]);
        assert(mute.last[0]>=mute.appliedLevelFrames[0] && mute.last[0]<mute.appliedLevelFrames[0]+.025*rate);
        return;
    }
    if(suite==='timing'){
        for (const [label,begin,end] of [['arrival',10,19],['handoff',116,126],['practice',311,321]]) {
            const config=label==='practice'?{...opts(living,'4-4-6'),revised:{arrival:'guided',bowlDb:12},revisedFixture:'maximum'}:guidedNatural;
            const row=await window(label+'-timing',config,begin,end,{timed:true,measureOnly:true,profileKernel:true});
            assert.equal(row.gaps,0);
        }
        return;
    }
    if (suite==='bowl-live' || suite==='bowl-live-plus-four') {
        const baseline=[];
        const gains=suite==='bowl-live-plus-four'?[0,4,6]:[0,6,9,12,15];
        for(const bowlDb of gains){
            const row=await window('bowl-live-'+bowlDb+'db',{...silent,revised:{arrival:'silent',bowlDb}},119.5,125);
            assert.equal(row.first[4],120*rate+row.firstOffsets['signals.bowl-short.1']);
            baseline.push(row);
        }
        for(const row of baseline)assert(Math.abs(row.peaks[4]/baseline[0].peaks[4]-10**(row.revised.options.bowlDb/20))<2e-6);
        return;
    }
    if (suite==='audition') {
        await window('historical-interleaved',{...opts(living,'5-5')},144.7,156.15);
        const natural=await window('natural-quiet',{...guidedNatural,revised:{arrival:'skip',bowlDb:12},revisedFixture:undefined},187,197);
        assert.equal(natural.first[2],-1);
        return;
    }
    if (suite==='boundaries') {
        const skip={...opts(focus,'natural',{softFelt:false}),revised:{arrival:'skip',bowlDb:12}};
        const marker=await window('signal-controls-straddle-marker',skip,118.5,126,{installFollowupControl:[
            {frame:Math.round(119.4*rate),command:{type:'levels',levels:{...reference,signal:0}}},
            {frame:120*rate+128,command:{type:'levels',levels:reference}},
        ]});
        assert(marker.appliedLevelFrames[0]<120*rate && marker.appliedLevelFrames[1]>=120*rate);
        assert.equal(marker.first[4],-1);
        assert.equal(marker.usedAssets.includes('signals.bowl-short.1'),false);
        const mute=await window('guidance-disabled', {...guidedIndependent,
            independent:{...guidedIndependent.independent,journeyGuidance:'off',affirmationMode:'silent'},
            revised:{arrival:'silent',bowlDb:12}},12,22);
        assert.deepEqual(mute.loadedElder,[]);
        assert.equal(mute.first[0],-1);
        const affirmations=[];
        for(const id of [focus,living]){
            const row=await window('canonical-affirmation-'+id,{...opts(id,'natural',{softFelt:false}),
                revised:{arrival:'skip',bowlDb:12}},731,739);
            const asset=row.elderAssets.find(x=>x.reservation==='affirmation-guide');
            assert(asset && row.usedAssets.includes(asset.key));
            assert.equal(row.first[0],732*rate+asset.firstNonzero);
            affirmations.push(asset.key);
        }
        assert.notEqual(...affirmations);
        return;
    }
    if (suite==='extras') {
        const speech=await window('short-speech-fixture',{...guidedNatural,revisedFixture:'speech-sample'},12,22);
        assert(speech.usedAssets.includes('qa.arrival.welcome-speech-sample'));
        const noFixture=await window('optional-fixture-unavailable',{...guidedNatural,revisedFixture:undefined},12,22);
        assert.equal(noFixture.first[0],-1);
        const bad=await window('short-speech-source-corrupt',{...guidedNatural,revisedFixture:'speech-sample'},12,22,
            {fault:{url:'bbw.elder.authorship.v2.81fe23e8c6ce8859b216.flac'}});
        assert.equal(bad.first[0],-1);
        const stalled=await window('short-speech-source-stalled',{...guidedNatural,revisedFixture:'speech-sample'},12,22,
            {fault:{url:'bbw.elder.authorship.v2.81fe23e8c6ce8859b216.flac',stall:true}});
        assert(stalled.preloadMs<3700 && stalled.first[0]===-1);
        const paced={...opts(living,'4-4-6'),revised:{arrival:'skip',bowlDb:12},revisedFixture:'maximum'};
        const gap=await window('note-buffer-unavailable',paced,158,167,{omitAsset:'felt.hold-in'});
        assert(gap.missing.includes('felt.hold-in') && gap.first[0]===-1);
        const inactive=await window('note-control-mid-instruction',paced,158,168,{installFollowupControl:[{frame:Math.round(161.5*rate),
            command:{type:'levels',levels:{...reference,note:0}}}]});
        const applied=inactive.appliedLevelFrames[0];
        assert(applied>=inactive.controls[0].sent && inactive.first[0]>160*rate && inactive.last[0]<applied+.025*rate);
        const cancelledSpeech=await window('natural-during-instruction',paced,158,168,{control:'natural',controlAfter:3.25});
        const changed=cancelledSpeech.traces.find(t=>t.type==='cancel-bus'&&t.reason==='natural');
        assert(changed && cancelledSpeech.first[0]>=160*rate && cancelledSpeech.last[0]<changed.frame+.025*rate);
        const hold=await window('478-plain-hold',{...opts(living,'4-7-8',{register:'plain'}),revised:{arrival:'skip',bowlDb:12}},189,199);
        assert(hold.usedAssets.includes('felt.hold-in')&&hold.first[0]===-1);
        return;
    }
    const handoff=await window('silent-handoff',silent,116,127.5);
    assert.equal(handoff.rawError,0);
    assert.equal(handoff.first[4],120*rate+handoff.firstOffsets['signals.bowl-short.1']);
    assert.equal(handoff.first[0],126*rate+handoff.elderAssets.find(a=>a.reservation==='ecb-guide').firstNonzero);
    const old=await window('historical-ecb',{...opts(living,'natural',{softFelt:false})},0,10);
    assert(old.usedAssets.includes('signals.bowl-short.1'));
    const narrated=await window('guided-welcome',guidedIndependent,12,23,{control:'pause',controlAfter:4});
    assert(narrated.usedAssets.includes('qa.arrival.welcome-maximum') && narrated.notices.some(n=>n[0]==='paused'));
    const early=await window('arrival-stop',guidedNatural,0,6);
    assert.equal(early.first[0],-1);
    assert.equal(early.first[4],-1);
    assert.equal(early.terminal[0],'ended-early');
    const marker=await window('pause-before-first-bowl',silent,118.5,126,{control:'pause',controlAfter:1});
    assert(marker.notices.find(n=>n[0]==='paused')[1]<120*rate);
    assert.equal(marker.traces.filter(t=>t.id==='prep-phase-bowl.ecb'&&t.disposition==='eligible').length,1);
    assert.equal(marker.first[4],120*rate+marker.firstOffsets['signals.bowl-short.1']);
    const skip={...opts(focus,'5-5'),revised:{arrival:'skip',bowlDb:12},revisedFixture:'maximum'};
    const pacing=await window('skip-pacing',skip,187,197);
    assert.equal(pacing.first[0],-1);
    assert.equal(pacing.first[2],190*rate+pacing.firstOffsets['felt.inhale']);
    assert.equal(pacing.firstDucked,-1);
    const quiet=await window('notes-disabled',{...skip,independent:{...skip.independent,softFelt:false}},158,168);
    assert.equal(quiet.first[0],-1);
    assert(!quiet.traces.some(t=>t.id==='revised.breath-instruction'&&t.disposition==='eligible'));
    const cancelled=await window('natural-before-instruction',skip,158,168,{control:'natural',controlAfter:.5});
    assert.equal(cancelled.first[0],-1);
    const normal=await window('natural-during-pacing',skip,189,200,{control:'natural',controlAfter:1.25});
    const cancel=normal.traces.find(t=>t.type==='cancel-bus'&&t.reason==='natural');
    assert(cancel && normal.last[2]<cancel.frame+.025*rate && normal.first[2]<cancel.frame);
    const disabled=await window('voice-muted',{...guidedIndependent,levels:{...reference,voice:0}},12,23);
    assert.equal(disabled.first[0],-1);
    assert.equal(disabled.firstDucked,-1);
    const fault=await window('retained-ecb-missing',silent,116,127.5,{fault:{url:'bbw.elder.authorship.v2.81fe23e8c6ce8859b216.flac',status:404}});
    assert(fault.missing.includes('bbw.elder.authorship.v2.81fe23e8c6ce8859b216'));
    assert.equal(fault.first[0],-1);
    const end=(programFor(living).frames/rate)+120;
    const terminal=await window('exact-terminal',guidedNatural,end-10,null);
    assert.deepEqual(terminal.terminal,['completed',end*rate]);
}
