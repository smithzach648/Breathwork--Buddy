import {useState} from 'react';
import type {Preferences} from '../../settings/preferences';
import {PRACTICE_CARDS} from '../library/catalog';
import {cyclePattern,createSnapshot,type PatternId,type ExerciseConfig} from '../../session/config';
import {hormesisConfig} from '../../session/hormesis';
import {withMeditation} from '../../session/practice-followup';
import {routineRepository} from '../../routines/repository';
import {ProgressionEditor} from '../../meditation/ProgressionEditor';
import {customScene,defaultProgression,progressionIssue} from '../../meditation/progression';
import {AcousticScenePicker} from '../../meditation/AcousticControls';
import type {AcousticSceneId} from '../../meditation/acoustic-scenes';
import {formatDuration} from '../../shared/format';
import {HormesisDetails} from '../practice/HormesisDetails';
import {Icon} from '../../components/Icon';
export function SimpleRoutineBuilder({preferences,onSaved,onBack}:{preferences:Preferences;onSaved:()=>void;onBack:()=>void}){
 const [id]=useState(()=>crypto.randomUUID()),[name,setName]=useState(''),[preset,setPreset]=useState('box'),[cycles,setCycles]=useState(10),[minutes,setMinutes]=useState(5),[scene,setScene]=useState<AcousticSceneId|'off'|'legacy'|typeof customScene>('threshold'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const practice:ExerciseConfig=preset.startsWith('hormesis')?hormesisConfig(preset==='hormesis-foundation'?'foundation':'advanced'):cyclePattern(preset as PatternId,cycles);
 const [progression,setProgression]=useState(defaultProgression);
 const issue=scene===customScene?progressionIssue(progression):undefined;
 const config=issue?undefined:withMeditation(practice,minutes,scene,preferences,progression);
 const seconds=config?createSnapshot(config).plannedDurationSeconds:undefined;
 async function save(){if(!name.trim()){setError('Give this routine a name.');return;}if(config?.kind!=='routine')return;setBusy(true);setError('');try{await routineRepository.save({...config.routine,id,name:name.trim()});onSaved();}catch(e){setError(e instanceof Error?e.message:'Your routine could not be saved. Your choices are still here.');}finally{setBusy(false);}}
 return <div className="detail-layout"><button className="back" disabled={busy} onClick={onBack}><Icon name="back" size={16}/>Saved practices</button><p className="eyebrow">YOUR OWN SEQUENCE</p><h1>A rhythm of your own.</h1><p className="intro">Start with breath, then make space to rest.</p>{error&&<p className="notice" role="alert">{error}</p>}<form onSubmit={e=>{e.preventDefault();void save();}}><label className="field"><span>Routine name</span><input aria-label="Routine name" required maxLength={80} placeholder="My evening practice" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label><section className="builder-block"><p className="eyebrow">01 · BREATHE</p><label className="field"><span>Breathing practice</span><select aria-label="Breathing practice" value={preset} disabled={busy} onChange={e=>setPreset(e.target.value)}>{PRACTICE_CARDS.filter(p=>p.preset).map(p=><option key={p.id} value={p.preset}>{p.name} · {p.technique}</option>)}</select></label>{practice.kind==='hormesis'?<HormesisDetails config={practice}/>:<label className="field"><span>Complete breathing cycles</span><select aria-label="Complete breathing cycles" value={cycles} disabled={busy} onChange={e=>setCycles(Number(e.target.value))}>{[5,10,20].map(n=><option key={n} value={n}>{n} cycles</option>)}</select></label>}</section><section className="builder-block"><p className="eyebrow">02 · MEDITATE</p>{scene!==customScene&&<label className="field"><span>Meditation time</span><select aria-label="Meditation time" value={minutes} disabled={busy} onChange={e=>setMinutes(Number(e.target.value))}>{[5,10,15,20,30].map(n=><option value={n} key={n}>{n} minutes</option>)}</select></label>}<AcousticScenePicker id="builder-scene" value={scene} seconds={minutes*60} disabled={busy} progression onChange={setScene}/>{scene===customScene&&<ProgressionEditor value={progression} onChange={setProgression} disabled={busy}/>}<p className="subtext">Meditation begins after recovery and a short transition. No preparation repeats.</p></section>{seconds!==undefined&&<p className="saved-summary" role="status">{formatDuration(seconds)} total · includes introduction, recovery and transition.</p>}<button className="button primary wide" disabled={busy||!!issue} type="submit">{busy?'Saving…':'Save this routine'}</button></form><p className="footer-note">For additional blocks and detailed options, open My Routines from Saved.</p></div>;
}
