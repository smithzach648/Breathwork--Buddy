import {useEffect, useState, useSyncExternalStore} from 'react';
import {MediaSettings} from '../../media/MediaSettings';
import {AcousticLevels, AcousticScenePicker} from '../../meditation/AcousticControls';
import {acousticDescription, type MeditationChoice} from '../../meditation/acoustic-scenes';
import {activeRecipe, developedRecipe, developedScene, recipeSummary} from '../../meditation/environment';
import {ProgressionEditor} from '../../meditation/ProgressionEditor';
import {customScene, defaultProgression, progressionIssue, progressionSeconds, type FocusProgression} from '../../meditation/progression';
import {defaultSoundscapeLevels, meditationMix, soundscapeLevels} from '../../meditation/soundscape-mix';
import type {PracticeConfig} from '../../session/config';
import type {PracticeRuntime} from '../../session/runtime';
import type {Preferences} from '../../settings/preferences';

interface AudioProps {
    preferences: Preferences;
    onChange: (preferences: Preferences) => void;
    runtime?: PracticeRuntime;
    running?: boolean;
    busy?: boolean;
    settings?: boolean;
    progression?: FocusProgression;
    onSceneChange?: (scene: MeditationChoice) => void;
    seconds?: number;
    onChooseTrack?: () => void;
}

export function MeditationAudio({preferences:p,onChange,runtime,running=false,busy=false,settings=false,
    progression,onSceneChange,seconds=p.meditation.durationMinutes*60}:AudioProps) {
    const state=runtime?.getState?.();
    const recipe=running?(state?.session.stage?.soundRecipe??activeRecipe(state?.session)):undefined;
    const scene=running?recipe?.acoustic?.scene??(recipe?.texture==='off'&&recipe.mode==='off'&&recipe.source==='none'?'off':'legacy'):
        progression?customScene:developedScene(p);
    const audio=state?.audio.acoustic, mix=audio?.liveMix??recipe?.acoustic?.mix??meditationMix(p);
    const set=(change:Partial<Preferences['meditation']>)=>onChange({...p,meditation:{...p.meditation,...change}});
    const previewRecipe=developedRecipe(p,progression);
    const muted=scene==='off', legacy=scene==='legacy';
    const music=running?!!recipe&&recipe.source!=='none':p.meditation.music;
    const choose=(value:MeditationChoice)=>{
        runtime?.stopNoisePreview();
        if(onSceneChange)onSceneChange(value);
        else if(value!==customScene)set({acousticScene:value});
    };
    const saveMix=(next:typeof mix)=>{
        runtime?.setMeditationMix(next);
        set({soundscapeLevels:soundscapeLevels(next)});
    };
    const levels=(!muted&&!legacy)&&<AcousticLevels mix={mix} onChange={saveMix}/>;
    return <div className="meditation-audio">
        {!settings&&<h2>Sound environment</h2>}
        {(!settings||!running)&&<AcousticScenePicker id={settings?'settings-acoustic':'meditation-acoustic'} value={scene}
            onChange={choose} disabled={running} seconds={seconds} progression={!!onSceneChange}
            label={settings?'Default meditation environment':'Sound environment'}/>}
        {settings&&running&&recipe&&<p className="muted">{recipeSummary(recipe)}</p>}
        {!settings&&<p className="muted">{muted?'A silent timer, including no opening or closing signal.':legacy?
            'This session uses your previously saved environment.':acousticDescription(scene)}
            {!running&&!muted?' No preparation or spoken guidance is added.':''}</p>}
        {!running&&runtime&&<div className="practice-actions">
            <button type="button" disabled={busy||muted||!!(progression&&progressionIssue(progression))}
                onClick={()=>void runtime.previewNoise(previewRecipe)}>Preview environment</button>
            <button type="button" onClick={()=>runtime.stopNoisePreview()}>Stop preview</button>
        </div>}
        {levels&&(settings?levels:<details><summary>Sound balance</summary>{levels}</details>)}
        {settings&&levels&&<button type="button" onClick={()=>{
            const soundscapeLevels=defaultSoundscapeLevels();
            runtime?.setMeditationMix(meditationMix({...p,meditation:{...p.meditation,soundscapeLevels}}));
            set({soundscapeLevels});
        }}>Restore sound balance</button>}
        {!settings&&!muted&&<details><summary>Companion audio</summary>
            {!running&&<><label className="theme"><input type="checkbox" checked={p.meditation.music}
                onChange={e=>{runtime?.stopNoisePreview();set({music:e.target.checked});}}/>Add selected audio</label>
            {p.meditation.music&&<MediaSettings preferences={p} onChange={onChange} controller={runtime?.background} running={false} libraryOnly/>}</>}
            {music&&<label className="volume-control"><span>Companion level</span><input aria-label="Meditation music level" type="range"
                min="0" max="1" step=".01" value={p.volumes.ambience}
                onChange={e=>onChange({...p,volumes:{...p.volumes,ambience:Number(e.target.value)}})}/></label>}
            <p className="muted">Imported audio stays on this device. Built-in companion tracks need a saved offline copy.</p>
        </details>}
        {!running&&!muted&&<details><summary>Opening and closing signals</summary>
            <fieldset><legend className="sr-only">Soft signals</legend>
                <label className="theme"><input type="checkbox" checked={p.meditation.openingSignal}
                    onChange={e=>set({openingSignal:e.target.checked})}/>Opening signal</label>
                <label className="theme"><input type="checkbox" checked={p.meditation.completionSignal}
                    onChange={e=>set({completionSignal:e.target.checked})}/>Completion signal</label>
                <label htmlFor="signal-kind">Signal sound</label><select id="signal-kind" value={p.meditation.signalKind||'bowl'}
                    onChange={e=>set({signalKind:e.target.value as 'legacy'|'bowl'})}><option value="bowl">Recorded singing bowl</option>
                    <option value="legacy">Previous soft chime</option></select>
                <label className="volume-control"><span>Signal level</span><input aria-label="Signal level" type="range" min="0" max="1" step=".01"
                    value={p.meditation.signalLevel??p.volumes.signals} onChange={e=>set({signalLevel:Number(e.target.value)})}/></label>
                <button type="button" disabled={busy||!runtime||(!p.meditation.openingSignal&&!p.meditation.completionSignal)}
                    onClick={()=>void runtime?.previewSignal(previewRecipe)}>Preview signal</button>
            </fieldset>
        </details>}
        {!settings&&running&&recipe&&<p className="muted">{recipeSummary(recipe)}</p>}
        {audio?.error&&<p role="status" className="notice">{audio.error}</p>}
    </div>;
}

export function Meditation({preferences:p,onChange,runtime,onStart}:{preferences:Preferences;onChange:(p:Preferences)=>void;
    runtime:PracticeRuntime;onStart:(config:PracticeConfig)=>void;onChooseTrack?:()=>void}) {
    const presets=[5,10,15,20,30,45,60];
    const [custom,setCustom]=useState(()=>!presets.includes(p.meditation.durationMinutes));
    const [minutes,setMinutes]=useState(String(p.meditation.durationMinutes)), [error,setError]=useState('');
    const [useProgression,setUseProgression]=useState(false), [progression,setProgression]=useState(defaultProgression);
    const state=useSyncExternalStore(runtime.subscribe||(()=>()=>{}),runtime.getState||(()=>undefined));
    const busy=state?.starting||state?.session.status==='running';
    useEffect(()=>()=>runtime.stopNoisePreview(),[runtime]);
    function duration(value:string) {
        setMinutes(value);
        const n=Number(value);
        if(Number.isInteger(n)&&n>=1&&n<=60)onChange({...p,meditation:{...p.meditation,durationMinutes:n}});
    }
    function choose(scene:MeditationChoice) {
        setError('');
        setUseProgression(scene===customScene);
        if(scene!==customScene)onChange({...p,meditation:{...p.meditation,acousticScene:scene}});
    }
    function start() {
        const n=Number(minutes);
        const issue=useProgression?progressionIssue(progression):
            !Number.isInteger(n)||n<1||n>60?'Choose 1–60 whole minutes.':
            developedScene(p)==='flow'&&n<3?'Choose at least 3 minutes for Beyond, or select an individual environment.':undefined;
        if(issue){setError(issue);return;}
        setError('');
        onStart({kind:'meditation',presetId:'meditation',durationSeconds:useProgression?progressionSeconds(progression):n*60,
            audioPolicy:'custom',directStart:true,sound:developedRecipe(p,useProgression?progression:undefined)});
    }
    return <><p className="eyebrow">A QUIET MOMENT</p><h1>Meditation</h1>
        {error&&<p className="notice" role="alert">{error}</p>}
        <section className="panel meditation-setup">
            {!useProgression&&<><label htmlFor="meditation-duration">Meditation duration</label>
                <select id="meditation-duration" disabled={busy} value={custom?'custom':minutes}
                    onChange={e=>{if(e.target.value==='custom')setCustom(true);else{setCustom(false);duration(e.target.value);}}}>
                    {presets.map(n=><option key={n} value={n}>{n} minutes</option>)}<option value="custom">Custom · 1–60 minutes</option>
                </select>
                {custom&&<><label htmlFor="custom-meditation-minutes">Custom minutes</label>
                    <input id="custom-meditation-minutes" disabled={busy} type="number" min="1" max="60" step="1"
                        value={minutes} onChange={e=>duration(e.target.value)}/></>}
            </>}
            <MeditationAudio preferences={p} onChange={onChange} runtime={runtime} busy={!!busy}
                progression={useProgression?progression:undefined} onSceneChange={choose} seconds={Number(minutes)*60}/>
            {useProgression&&<ProgressionEditor value={progression} disabled={!!busy}
                onChange={next=>{runtime.stopNoisePreview();setProgression(next);setError('');}}/>}
            <button className="primary" disabled={busy||!!(useProgression&&progressionIssue(progression))} onClick={start}>Start meditation</button>
            {busy&&<p role="status">A practice is in progress. Open Practice to return to it.</p>}
        </section>
    </>;
}
