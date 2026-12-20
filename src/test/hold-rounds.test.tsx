import {describe,expect,it,vi} from 'vitest';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {RoutineDesigner} from '../features/routines/RoutineDesigner';
import {newHoldRound} from '../features/routines/HoldRoundFields';
import {defaultPreferences} from '../settings/preferences';
import {createSnapshot,type PracticeConfig} from '../session/config';
import {withPracticeNarration} from '../session/practice-narration';
import {stageCues} from '../audio/cues';
import {cueEnabled} from '../audio/guidance';
import {audioCatalog} from '../audio/catalog';
import {parseRoutine,serializeRoutine} from '../routines/portable';
import {DeterministicSessionEngine} from '../session/engine';
import {PracticeRuntime} from '../session/runtime';
import {WakeLockController} from '../session/wake-lock';
import {hormesisConfig} from '../session/hormesis';
import {FakeTiming} from './fake-time';
import type {Routine} from '../types/domain';

function routine(stages:Routine['stages']):Routine {
    return {name:'Mixed rounds',id:'test-routine',createdAt:'2026-12-20T00:00:00Z',updatedAt:'2026-12-20T00:00:00Z',stages};
}
function makePlan(r:Routine,mode:'full'|'brief'|'off'='full') {
    return createSnapshot(withPracticeNarration({kind:'routine',routine:r,guidanceProfile:'soft-felt-marshall.1'},{...defaultPreferences(),practiceNarration:mode}));
}
function startOfHold(snapshot:ReturnType<typeof makePlan>) {
    return snapshot.stages.slice(0,snapshot.stages.findIndex(s=>s.phase==='retention')).reduce((n,s)=>n+s.durationMs,0);
}
describe('builder-specific optional retention rounds',()=>{
    it('builds independently controlled rounds from the primary browser designer',async()=>{
        const onStart=vi.fn(async (_:PracticeConfig)=>{});
        render(<RoutineDesigner preferences={defaultPreferences()} onBack={()=>{}} onSaved={()=>{}} onStart={onStart}/>);
        fireEvent.change(screen.getByRole('textbox',{name:'Routine name'}),{target:{value:'Before meditation'}});
        for (const kind of ['hormesis-round','hormesis-round','hormesis-round','power-round']) {
            fireEvent.change(screen.getByLabelText('Add to your routine'),{target:{value:kind}});
            fireEvent.click(screen.getByRole('button',{name:'Add block'}));
        }
        fireEvent.click(screen.getByRole('button',{name:'Remove block 1'}));
        fireEvent.click(screen.getByRole('button',{name:'Remove block 1'}));
        const choose=(index:number,label:string,value:number)=>fireEvent.change(screen.getByLabelText('Block '+index+' '+label),{target:{value:String(value)}});
        choose(2,'inhale / exhale interval',2);choose(2,'optional hold after exhale',90);
        choose(3,'inhale / exhale interval',1);choose(3,'optional hold after exhale',120);
        choose(4,'breaths per round',20);choose(4,'optional hold after inhale',45);
        fireEvent.click(screen.getByRole('button',{name:'Start routine'}));
        await waitFor(()=>expect(onStart).toHaveBeenCalledOnce());
        const config=onStart.mock.calls[0][0];expect(config.kind).toBe('routine');
        if(config.kind!=='routine')throw new Error('Expected routine');
        expect(config.routine.stages.map(b=>[b.kind,'intervalSeconds' in b&&b.intervalSeconds,'retentionSeconds' in b&&b.retentionSeconds])).toEqual([['hormesis-round',4,60],['hormesis-round',2,90],['hormesis-round',1,120],['power-round',4,45]]);
        expect(parseRoutine(serializeRoutine(config.routine)).stages.map(({id,...b})=>b)).toEqual(config.routine.stages.map(({id,...b})=>b));
    });
    it.each([15,20] as const)('has %s complete Power cycles, then a separate inhale and exhale on early release',cycles=>{
        const r=routine([{kind:'power-round',presetId:'power-round',id:'power',intervalSeconds:4,retentionSeconds:45,cycles}]);
        const snap=makePlan(r), index=snap.stages.findIndex(s=>s.phase==='retention');
        expect(snap.stages.filter(s=>s.phase==='inhale')).toHaveLength(cycles);
        expect(snap.stages.filter(s=>s.phase==='exhale')).toHaveLength(cycles);
        expect(snap.stages.slice(index-1,index+2).map(s=>s.phase)).toEqual(['recovery-inhale','retention','recovery-exhale']);
        const timing=new FakeTiming(),engine=new DeterministicSessionEngine(timing,timing);
        engine.start(snap);timing.advance(startOfHold(snap)+1000);
        expect(engine.getState().remainingMs).toBe(44000);
        engine.releaseRetention();
        expect(engine.getState().stage?.phase).toBe('recovery-exhale');
        timing.advance(21000);
        expect(engine.getState().result?.retentions).toMatchObject([{outcome:'released',durationSeconds:1}]);
    });
    it('releases the optional exhale hold into an inhale and also lets people skip the recovery hold',()=>{
        const snap=makePlan(routine([newHoldRound('h','hormesis-round')]));
        const timing=new FakeTiming(),engine=new DeterministicSessionEngine(timing,timing);
        engine.start(snap);timing.advance(startOfHold(snap));engine.releaseRetention();
        expect(engine.getState().stage?.phase).toBe('recovery-inhale');
        timing.advance(4000);
        expect(engine.getState().releaseAvailable).toBe(true);
        engine.releaseRetention();
        expect(engine.getState().stage?.phase).toBe('recovery-exhale');
    });
    it('does not resume a hold after the tab is hidden',async()=>{
        const timing=new FakeTiming(),audio={enter:vi.fn(),cancelStage:vi.fn(),cancelSession:vi.fn(),unlock:vi.fn(async()=>{}),resynchronize:vi.fn(),setPreferences:vi.fn(),diagnostics:()=>({scheduled:0,skipped:0,failures:[],playing:0,state:'running'}),subscribe:()=>()=>{}};
        const runtime=new PracticeRuntime(timing,timing,audio,new WakeLockController(undefined,()=>true),async()=>{});
        const r=routine([newHoldRound('power','power-round')]);
        await runtime.start(makePlan(r).config);
        timing.advance(startOfHold(runtime.engine.getState().snapshot!)+1000);
        expect(runtime.engine.getState().stage?.phase).toBe('retention');
        runtime.visibilityChanged(false);runtime.visibilityChanged(true);
        expect(runtime.engine.getState().status).not.toBe('running');
        expect(runtime.engine.getState().releaseAvailable).toBe(false);
    });
    it.each([30,45,60,90,120] as const)('announces the selected %s-second limit in Full and Brief, not Off',seconds=>{
        const block:Routine['stages'][number]=seconds===90||seconds===120?{kind:'hormesis-round',presetId:'hormesis-round',id:'h',cycles:20,intervalSeconds:4,retentionSeconds:seconds}:{kind:'power-round',presetId:'power-round',id:'p',cycles:15,intervalSeconds:4,retentionSeconds:seconds};
        for(const mode of ['full','brief','off'] as const) {
            const stage=makePlan(routine([block]),mode).stages.find(s=>s.phase==='retention')!;
            const cues=stageCues({stage,start:0,deadline:stage.durationMs,sessionId:'x',stageId:'x'});
            if(mode==='off'){expect(cues).toEqual([]);continue;}
            const id='practice.voice.round-limit-'+seconds+'.1';
            expect(cues.map(c=>c.id)).toEqual([id]);
            expect(cueEnabled(id,{...defaultPreferences(),practiceNarration:mode})).toBe(true);
            expect(audioCatalog.find(a=>a.id===id)?.durationSeconds).toBeLessThan(8);
        }
    });
    it('leaves named Hormesis presets on their original hold path',()=>{
        const hold=createSnapshot({...hormesisConfig('advanced'),guidanceProfile:'soft-felt-marshall.1'}).stages.find(s=>s.phase==='retention')!;
        expect(hold.optionalHold).toBeUndefined();
        expect(stageCues({stage:hold,start:0,deadline:hold.durationMs,sessionId:'x',stageId:'x'})[0].id).toBe('practice.voice.hold60.1');
    });
});
