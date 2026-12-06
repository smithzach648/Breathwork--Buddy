import {focusLabel,LEGACY_ACOUSTIC_SCENES,R21_ACOUSTIC_SCENES,type MeditationChoice} from './acoustic-scenes';
import {customScene} from './progression';
import {changeMix,type ListenerMix} from '../meditation-suite/mix';
export function AcousticScenePicker({id,value,onChange,disabled=false,seconds=600,progression=false,label='Sound environment'}:{id:string;value:MeditationChoice;onChange:(value:MeditationChoice)=>void;disabled?:boolean;seconds?:number;progression?:boolean;label?:string}){
 return <><label htmlFor={id}>{label}</label><select id={id} value={value} disabled={disabled} onChange={e=>onChange(e.target.value as MeditationChoice)}><AcousticSceneOptions seconds={seconds} progression={progression}/><option value="off">Silence</option><option value="legacy">Legacy masking / binaural</option></select></>;
}
export function AcousticSceneOptions({seconds,progression=false}:{seconds:number;progression?:boolean}){
 return <><option value="flow" disabled={seconds<180}>Beyond · Sound Journey</option>
 <optgroup label="Focus soundscapes">{R21_ACOUSTIC_SCENES.map(scene=><option value={scene.id} key={scene.id}>{focusLabel(scene)}</option>)}</optgroup>
 {progression&&<option value={customScene}>Custom Focus progression</option>}
 <optgroup label="Original environments">{LEGACY_ACOUSTIC_SCENES.filter(scene=>scene.id!=='flow').map(scene=><option value={scene.id} key={scene.id}>{scene.id==='threshold'?'Threshold · original':scene.name}</option>)}</optgroup></>;
}
export function AcousticLevels({mix,onChange,id='Environment'}:{mix:ListenerMix;onChange:(mix:ListenerMix)=>void;id?:string}){
 return <>{(['warm','binaural'] as const).map(key=><label key={key} className="volume-control"><span>{key==='warm'?'Warm sound':'Binaural tones'} <output>{Math.round(mix.levels[key]*100)}%</output></span><input aria-label={`${id} ${key} level`} type="range" min="0" max="1" step=".01" value={mix.levels[key]} onChange={e=>onChange(changeMix(mix,key,Number(e.target.value)))}/></label>)}</>;
}
