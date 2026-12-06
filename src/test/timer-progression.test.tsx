import {fireEvent,render,screen} from '@testing-library/react';
import {useState} from 'react';
import {describe,expect,it,vi} from 'vitest';
import {timerProgram} from '../audio/acoustic/r21/timer-program';
import {Meditation} from '../features/meditation/Meditation';
import {Practice} from '../features/practice/Practice';
import {focusLabel,R21_ACOUSTIC_SCENES,acousticProgram,acousticSelection} from '../meditation/acoustic-scenes';
import {developedRecipe,resolveEnvironment} from '../meditation/environment';
import {defaultProgression,progressionIssue,progressionSeconds,transitionsFrom,type FocusProgression} from '../meditation/progression';
import {freezeSound} from '../meditation/profile';
import {meditationMix} from '../meditation/soundscape-mix';
import {parseRoutine,serializeRoutine} from '../routines/portable';
import {createSnapshot,cyclePattern,type PracticeConfig} from '../session/config';
import {DeterministicSessionEngine} from '../session/engine';
import {meditationBridge} from '../session/meditation-bridge';
import {withMeditation} from '../session/practice-followup';
import type {PracticeRuntime,RuntimeState} from '../session/runtime';
import {defaultPreferences,normalizePreferences} from '../settings/preferences';

describe('private meditation progressions',()=>{
    const prefs=defaultPreferences();
    it.each(R21_ACOUSTIC_SCENES)('preserves every directed automation interval leaving $name',scene=>{
        for(const edge of transitionsFrom(scene.id)){
            for(const seconds of [edge.duration.minimum,edge.duration.maximum]){
                const score:FocusProgression={version:'focus-progression.1',stages:[
                    {scene:scene.id,dwellSeconds:60},
                    {scene:edge.to,dwellSeconds:180,incoming:{edgeId:edge.id,seconds}},
                ]};
                expect(progressionIssue(score)).toBeUndefined();
                for(const rate of [44100,48000]){
                    const program=timerProgram(score,rate,240+seconds);
                    expect(program.frames).toBe((240+seconds)*rate);
                    for(const step of edge.automation){
                        const field=program.curves[step.parameter_path];
                        expect(field.initial).toBe(step.from_value);
                        expect(field.final).toBe(step.to_value);
                        if(step.from_value!==step.to_value)expect(field.curves_frames).toEqual([[
                            60*rate+Math.round(seconds*rate*step.start_fraction),
                            60*rate+Math.round(seconds*rate*step.end_fraction),
                            step.to_value-step.from_value,
                        ]]);
                    }
                }
            }
        }
    });
    it('prevents unsupported jumps, retiming, and nonmatching transition identities',()=>{
        const score=defaultProgression();
        score.stages[1].incoming!.seconds=121;
        expect(progressionIssue(score)).toMatch(/35–120/);
        score.stages[1].incoming!.seconds=120;
        expect(()=>timerProgram(score,48000,progressionSeconds(score)-1)).toThrow();
        score.stages[1].incoming!.edgeId='12-to-10';
        expect(progressionIssue(score)).toMatch(/supported route/);
        score.stages[1].scene='r21-27';
        expect(progressionIssue(score)).toMatch(/intermediate/);
    });
    it('keeps existing Beyond allocation, warm source and minimum',()=>{
        const selection=acousticSelection('flow');
        for(const [seconds,stages] of [[180,[60,72,48]],[300,[100,120,80]],[901,[300,360,241]]] as const){
            const sound=acousticProgram(selection,seconds);
            expect(sound.stages.map(stage=>stage.durationSeconds)).toEqual(stages);
            expect(sound.sourcePolicy).toBe('shared-warm');
            expect(selection.recipes.map(recipe=>recipe.id)).toEqual(['threshold','expansion','timeless']);
        }
        expect(()=>acousticProgram(selection,179)).toThrow();
    });
    it('saves exact fractional-minute meditation independently of breathwork and accepts a routine round-trip',()=>{
        const score=defaultProgression(); score.stages[1].incoming!.seconds=61;
        const breath=cyclePattern('coherent',1);
        const launch=withMeditation(breath,30,'r21-custom',prefs,score);
        if(launch.kind!=='routine')throw Error('Expected routine');
        const saved=parseRoutine(serializeRoutine(launch.routine));
        expect(saved.stages[1]).toMatchObject({durationSeconds:421,sound:{acoustic:{progression:score}}});
        const config={...launch,routine:{...saved,flowGuidance:'flow.1' as const}};
        const snapshot=createSnapshot(config,undefined,undefined,{...freezeSound(prefs),environment:resolveEnvironment(config,prefs)});
        expect(snapshot.stages[0].durationMs).toBeGreaterThan(0);
        for(const phase of snapshot.stages){
            expect(meditationBridge(snapshot,phase,0)).toBeUndefined();
            if(phase.phase!=='meditation')expect(phase.soundRecipe?.acoustic).toBeUndefined();
        }
        expect(snapshot.stages.at(-1)).toMatchObject({phase:'meditation',durationMs:421000});
        const corrupt=JSON.parse(serializeRoutine(saved));
        corrupt.routine.stages[1].durationSeconds=420;
        expect(()=>parseRoutine(JSON.stringify(corrupt))).toThrow(/dwell and transition total/);
    });
    it('keeps separate timer defaults and reads the previous shared listener levels',()=>{
        const saved=defaultPreferences();
        delete saved.meditation.soundscapeLevels;
        saved.journeyMix={...saved.journeyMix!,preset:'custom',levels:{...saved.journeyMix!.levels,warm:.24,binaural:.18}};
        saved.meditation.acousticScene='flow';
        const restored=normalizePreferences(saved);
        expect(restored.meditation.acousticScene).toBe('flow');
        expect(meditationMix(restored).levels).toMatchObject({warm:.24,binaural:.18});
        restored.journeyMix!.levels.warm=.9;
        expect(developedRecipe(restored).acoustic?.mix.levels.warm).toBe(.24);
        restored.meditation.acousticScene='legacy';
        expect(developedRecipe(restored).acoustic).toBeUndefined();
    });
    it('offers typed Focus labels and derives a 15-minute timer from the editor',()=>{
        const runtime={stopNoisePreview:vi.fn()} as unknown as PracticeRuntime, onStart=vi.fn();
        function Setup(){const [p,set]=useState(defaultPreferences);return <Meditation preferences={p} onChange={set} runtime={runtime} onStart={onStart}/>;}
        render(<Setup/>);
        for(const scene of R21_ACOUSTIC_SCENES)expect(screen.getByRole('option',{name:focusLabel(scene)})).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Sound environment'),{target:{value:'r21-custom'}});
        expect(screen.queryByLabelText('Meditation duration')).toBeNull();
        fireEvent.change(screen.getByLabelText('Transition into stage 2 · seconds'),{target:{value:'120'}});
        fireEvent.click(screen.getByRole('button',{name:'Add Focus stage'}));
        fireEvent.change(screen.getByLabelText('Transition into stage 3 · seconds'),{target:{value:'120'}});
        fireEvent.change(screen.getByLabelText('Stage 3 dwell · minutes'),{target:{value:'5'}});
        expect(screen.getByText('Meditation total 15:00')).toBeTruthy();
        fireEvent.click(screen.getByRole('button',{name:'Start meditation'}));
        expect(onStart).toHaveBeenCalledWith(expect.objectContaining({durationSeconds:900,sound:expect.objectContaining({
            acoustic:expect.objectContaining({version:'acoustic-environment.3',scene:'r21-custom'}),
        })}));
    });
    it('supports a custom add-on while the planned breathing is unchanged',()=>{
        const launch=vi.fn(),runtime={start:launch,stopNoisePreview:vi.fn()} as unknown as PracticeRuntime;
        render(<Practice preferences={prefs} runtime={runtime} state={{session:{status:'idle'},audio:{},starting:false} as RuntimeState} onDone={()=>{}}/>);
        fireEvent.click(screen.getByLabelText('Add meditation afterward'));
        fireEvent.change(screen.getByLabelText('Sound environment'),{target:{value:'r21-custom'}});
        fireEvent.click(screen.getByRole('button',{name:'Start practice'}));
        expect(launch.mock.calls[0][0]).toMatchObject({kind:'routine',routine:{stages:[
            {kind:'patterned',cycles:10},{kind:'meditation',durationSeconds:420,sound:{acoustic:{version:'acoustic-environment.3'}}},
        ]}});
    });
    it('freezes the timer deadline during pause and excludes pauses from played time',()=>{
        let time=0;
        const audio={enter:vi.fn(),cancelStage:vi.fn(),cancelSession:vi.fn(),pauseMeditation:vi.fn(),resumeMeditation:vi.fn()};
        const engine=new DeterministicSessionEngine({now:()=>time},{at:()=>()=>{}},audio);
        const config:PracticeConfig={kind:'meditation',presetId:'meditation',durationSeconds:180,audioPolicy:'custom',directStart:true,
            sound:developedRecipe({...prefs,meditation:{...prefs.meditation,acousticScene:'r21-12'}})};
        const snapshot=createSnapshot(config,undefined,'2026-12-05T00:00:00Z',{...freezeSound(prefs),environment:resolveEnvironment(config,prefs)});
        engine.start(snapshot);
        time=2000;engine.pauseMeditation();
        expect(audio.pauseMeditation).toHaveBeenCalledOnce();
        time=10000;engine.reconcile();
        expect(engine.getState()).toMatchObject({remainingMs:178000,meditationPaused:true});
        engine.resumeMeditation();
        expect(audio.resumeMeditation).toHaveBeenCalledWith(8000);
        expect(engine.getState().deadline).toBe(188000);
        time=12000;engine.pauseMeditation();
        time=17000;engine.stop('ended-early');
        expect(engine.getState().result).toMatchObject({endedAt:'2026-12-05T00:00:17.000Z',actualDurationSeconds:4,
            meditation:{plannedDurationSeconds:180,actualDurationSeconds:4}});
    });
});
