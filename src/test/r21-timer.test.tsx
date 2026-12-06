import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { Meditation } from '../features/meditation/Meditation';
import { Practice } from '../features/practice/Practice';
import { acousticSelection, R21_ACOUSTIC_SCENES, validAcousticSelection } from '../meditation/acoustic-scenes';
import { developedRecipe, resolveEnvironment } from '../meditation/environment';
import { freezeSound } from '../meditation/profile';
import { cyclePattern, createSnapshot, type PracticeConfig } from '../session/config';
import { withMeditation } from '../session/practice-followup';
import { defaultPreferences, normalizePreferences, validPreferences } from '../settings/preferences';
import { PracticeRuntime, type RuntimeState } from '../session/runtime';
import { parseRoutine, serializeRoutine } from '../routines/portable';
import { createRenderer } from '../audio/acoustic/r21/kernel.mjs';
import { timerCheckpoint, timerProgram } from '../audio/acoustic/r21/timer-program';
import { acousticIdentities } from '../audio/acoustic/r21/registry';
import fixed44 from '../audio/acoustic/r21/vendor/runtime/focus-21-44100.launch.json';
import fixed48 from '../audio/acoustic/r21/vendor/runtime/focus-21-48000.launch.json';

describe('independent R2.1 soundscapes', () => {
    it.each(R21_ACOUSTIC_SCENES)('$name uses the exact stable identity and fixed coefficients at both rates', ({ id, level }) => {
        const identity = acousticIdentities.identities[`f${level}.design.stable`];
        for (const fixed of [fixed44,fixed48]) {
            const program = timerProgram(id, fixed.fs, 60);
            expect(program.frames).toBe(fixed.fs * 60);
            const { fs, frames, curves, ...staticFields }=JSON.parse(fixed.program_json);
            const { fs: _rate, frames: _frames, curves: _timerCurves, ...timerStatic }=program;
            expect(timerStatic).toEqual(staticFields);
            for(const [field,value] of Object.entries(identity.values))
                expect(program.curves[field]).toEqual({ initial:value,final:value,curves_frames:[] });
            const frame = fixed.fs*12;
            const checkpoint=timerCheckpoint(program,frame), merged=createRenderer(program,'integrated',checkpoint),
                tone=createRenderer(program,'integrated',checkpoint);
            const left = new Float32Array(128), right = new Float32Array(128), tl=new Float32Array(128),tr=new Float32Array(128);
            merged(left,right);tone(tl,tr,true);
            expect([...left,...right].every(x=>Number.isFinite(x)&&Math.abs(x)<1)).toBe(true);
            expect(left.some((x,i)=>x!==right[i]&&x!==tl[i])).toBe(true);
            expect(tl.some((x,i)=>x!==tr[i])).toBe(true);
        }
    });
    it('does not accept unknown anchors, rates, duration or arbitrary embedded presets', () => {
        expect(() => timerProgram('r21-10',96000,60)).toThrow();
        expect(() => timerProgram('r21-10',48000,59)).toThrow();
        expect(() => timerProgram('r21-11' as never,48000,60)).toThrow();
        expect(validAcousticSelection({...acousticSelection('r21-10'),recipes:acousticSelection('threshold').recipes})).toBe(false);
        expect(validAcousticSelection({...acousticSelection('r21-10'),scene:'threshold'})).toBe(false);
        expect(validAcousticSelection(acousticSelection('threshold'))).toBe(true);
    });
    it('persists the new selection, freezes only the bed for the meditation, and round-trips routine export', () => {
        const prefs=defaultPreferences();prefs.meditation.acousticScene='r21-25';
        expect(validPreferences(prefs)).toBe(true);
        expect(normalizePreferences(prefs).meditation.acousticScene).toBe('r21-25');
        const config=withMeditation(cyclePattern('coherent',1),5,'r21-25',prefs);
        if(config.kind!=='routine')throw Error('Expected routine');
        const imported=parseRoutine(serializeRoutine(config.routine));
        expect(imported.stages[1]).toMatchObject({sound:{acoustic:{version:'acoustic-environment.2',scene:'r21-25'}}});
        const snapshot=createSnapshot(config,undefined,undefined,{...freezeSound(prefs),environment:resolveEnvironment(config,prefs)});
        expect(snapshot.stages.filter(s=>s.soundRecipe?.acoustic).map(s=>s.phase)).toEqual(['meditation']);
        expect(snapshot.stages.at(-1)).toMatchObject({phase:'meditation',durationMs:300000,soundRecipe:{acoustic:{scene:'r21-25'}}});
    });
    it('offers all seven in the one-minute timer and starts without added preparation', () => {
        const start=vi.fn(),runtime={stopNoisePreview:vi.fn()} as unknown as PracticeRuntime;
        function Setup(){const [p,set]=useState(()=>{const p=defaultPreferences();p.meditation.durationMinutes=1;return p;});
            return <Meditation preferences={p} onChange={set} runtime={runtime} onStart={start}/>;}
        render(<Setup/>);
        const selector=screen.getByLabelText('Sound environment'), group=within(selector).getByRole('group',{name:'Focus soundscapes'});
        expect(within(group).getAllByRole('option')).toHaveLength(7);
        fireEvent.change(selector,{target:{value:'r21-27'}});
        fireEvent.click(screen.getByRole('button',{name:'Start meditation'}));
        expect(start.mock.calls[0][0]).toMatchObject({directStart:true,durationSeconds:60,sound:{
            acoustic:{version:'acoustic-environment.2',scene:'r21-27'},opening:'bowl',closing:'bowl',mode:'off',texture:'off'}});
    });
    it('chooses an upgraded soundscape in the Breathwork → Add meditation entry point', () => {
        const calls: PracticeConfig[]=[];
        const runtime={stopNoisePreview:vi.fn(),start:async (value:PracticeConfig)=>{calls.push(value);}} as unknown as PracticeRuntime;
        const state={session:{status:'idle'},audio:{},starting:false} as RuntimeState;
        render(<Practice runtime={runtime} state={state} onDone={()=>{}} preferences={defaultPreferences()}/>);
        fireEvent.click(screen.getByLabelText('Add meditation afterward'));
        fireEvent.change(screen.getByLabelText('Sound environment'),{target:{value:'r21-15'}});
        fireEvent.click(screen.getByRole('button',{name:/start practice/i}));
        expect(calls[0]).toMatchObject({kind:'routine',routine:{stages:[{kind:'patterned'},
            {kind:'meditation',durationSeconds:300,sound:{acoustic:{scene:'r21-15'}}}]}});
    });
    it('continues to use the original defaults and preserve Silence',()=>{
        const prefs=defaultPreferences();
        expect(developedRecipe(prefs).acoustic?.version).toBe('acoustic-environment.1');
        prefs.meditation.acousticScene='off';
        expect(developedRecipe(prefs)).toMatchObject({opening:'off',closing:'off',mode:'off',texture:'off'});
        expect(developedRecipe(prefs).acoustic).toBeUndefined();
    });
});
