import {PRESETS,validateRecipe,type Recipe} from '../audio/acoustic/model';
import {stageFrom,validateJourney,type Journey} from '../audio/acoustic/journey';
import {normalizeMix,validMix,type ListenerMix} from '../meditation-suite/mix';
import {customScene, progressionSeconds, validProgression, type FocusProgression} from './progression';
export const LEGACY_ACOUSTIC_SCENES=[{id:'threshold',name:'Threshold',description:'A steady, grounded place to rest.'},{id:'expansion',name:'Expansion',description:'A little more room for attention.'},{id:'timeless',name:'Timeless',description:'Quiet space without a task.'},{id:'open',name:'Open',description:'A gentle, open sound field.'},{id:'flow',name:'Beyond · sound journey',description:'Threshold, Expansion and Timeless, with no preparation or narration.'}] as const;
export const R21_ACOUSTIC_SCENES=[
 {id:'r21-10',level:10,name:'Settle',description:'Let effort drop while attention stays available. Use one simple anchor.'},
 {id:'r21-12',level:12,name:'Widen',description:'Keep the anchor and let more of the experience into view.'},
 {id:'r21-15',level:15,name:'Open Time',description:'Put down the need to measure or finish. Let a question, memory or seed rest without an answer.'},
 {id:'r21-21',level:21,name:'Threshold',description:'Loosen your usual point of view. Notice what changes without forcing an encounter.'},
 {id:'r21-23',level:23,name:'Unbind',description:'Notice an attachment and imagine allowing its hold to soften.'},
 {id:'r21-25',level:25,name:'Reframe',description:'Treat one assumption as a frame. Try another and notice what changes.'},
 {id:'r21-27',level:27,name:'Renew',description:'Rest in a place you shape inwardly, then bring one possibility back into daily life.'},
] as const;
export const ACOUSTIC_SCENES=[...LEGACY_ACOUSTIC_SCENES,...R21_ACOUSTIC_SCENES] as const;
export type R21SceneId=typeof R21_ACOUSTIC_SCENES[number]['id'];
export const isR21Scene=(id:unknown):id is R21SceneId=>R21_ACOUSTIC_SCENES.some(s=>s.id===id);
export const isAcousticScene=(id:unknown):id is AcousticSceneId=>ACOUSTIC_SCENES.some(s=>s.id===id);
export type AcousticSceneId=typeof ACOUSTIC_SCENES[number]['id'];
export type MeditationChoice = AcousticSceneId | typeof customScene | 'off' | 'legacy';
export type AcousticSelection =
 | {version:'acoustic-environment.1';scene:typeof LEGACY_ACOUSTIC_SCENES[number]['id'];recipes:Recipe[];mix:ListenerMix}
 | {version:'acoustic-environment.2';scene:R21SceneId;recipes:[];mix:ListenerMix}
 | {version:'acoustic-environment.3';scene:typeof customScene;recipes:[];mix:ListenerMix;progression:FocusProgression};
export const focusLabel = (scene: typeof R21_ACOUSTIC_SCENES[number]) => `Focus ${scene.level} · ${scene.name}`;
export function acousticDescription(scene: MeditationChoice) {
 return scene===customScene ? 'Move through your chosen Focus soundscapes on one continuous timeline.' :
    ACOUSTIC_SCENES.find(entry=>entry.id===scene)?.description;
}
export function progressionSelection(progression:FocusProgression,mix:ListenerMix):Extract<AcousticSelection,{version:'acoustic-environment.3'}>{
 return {version:'acoustic-environment.3',scene:customScene,recipes:[],mix,progression};
}
export function acousticSelection(scene:AcousticSceneId,mix?:ListenerMix):AcousticSelection{
 if(!isAcousticScene(scene))throw new Error('Choose a supported sound environment.');
 if(isR21Scene(scene))return {version:'acoustic-environment.2',scene,recipes:[],mix:normalizeMix(mix)};
 const ids=scene==='flow'?['threshold','expansion','timeless']:[scene];
 return {version:'acoustic-environment.1',scene,recipes:ids.map(id=>validateRecipe(PRESETS.find(p=>p.id===id)!)),mix:normalizeMix(mix)};
}
export function validAcousticSelection(value:unknown):value is AcousticSelection{
 try{const a=value as AcousticSelection;if(!a||!Array.isArray(a.recipes)||!validMix(a.mix))return false;
 if(a.version==='acoustic-environment.3')return a.scene===customScene&&a.recipes.length===0&&validProgression(a.progression);
 if(a.version==='acoustic-environment.2')return isR21Scene(a.scene)&&a.recipes.length===0;
 if(a.version!=='acoustic-environment.1'||!LEGACY_ACOUSTIC_SCENES.some(s=>s.id===a.scene)||a.recipes.length!==(a.scene==='flow'?3:1))return false;
 const ids=a.scene==='flow'?['threshold','expansion','timeless']:[a.scene];return a.recipes.every((r,i)=>validateRecipe(r).id===ids[i]);}catch{return false;}
}
/** Freeze source recipes, then adapt only stage lengths to the chosen timer. There is no ritual preparation. */
export function acousticProgram(a:AcousticSelection,seconds:number):Journey{
 if(!validAcousticSelection(a)||a.version!=='acoustic-environment.1'||!Number.isInteger(seconds)||seconds<60||seconds>3600)throw new Error('Choose a 1–60 minute sound environment.');
 if(a.scene==='flow'&&seconds<180)throw new Error('The sound journey needs at least 3 minutes. Choose an individual environment for a shorter meditation.');
 const durations=a.scene==='flow'?[Math.floor(seconds/3),Math.floor(seconds*.4),seconds-Math.floor(seconds/3)-Math.floor(seconds*.4)]:[seconds];
 const stages=a.recipes.map((r,i)=>stageFrom(r,durations[i],`acoustic-${i}`,104729));
 return validateJourney({kind:'journey',schemaVersion:1,engineVersion:'journey.1.0',id:`acoustic-${a.scene}`,name:ACOUSTIC_SCENES.find(s=>s.id===a.scene)!.name,sampleSeed:104729,transitionSeconds:Math.min(20,Math.floor(Math.min(...durations)/2)),transitionShape:'smoothstep',layerEnvelope:'steady',sourcePolicy:'shared-warm',stages,timeline:{durationSeconds:seconds},output:{level:1,fadeSeconds:1}});
}

/** Validate timing and selection before a routine or timer can be saved or launched. */
export function validateAcousticDuration(selection:AcousticSelection,seconds:number){
 if(!validAcousticSelection(selection)||!Number.isInteger(seconds)||seconds<60||seconds>3600)throw new Error('Choose a 1–60 minute sound environment.');
 if(selection.version==='acoustic-environment.1')acousticProgram(selection,seconds);
 if(selection.version==='acoustic-environment.3'&&seconds!==progressionSeconds(selection.progression))
     throw new Error('Meditation duration must equal the dwell and transition total.');
}
