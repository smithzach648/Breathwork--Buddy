import type {ExerciseConfig,PracticeConfig} from './config';
import type {Preferences} from '../settings/preferences';
import type {AcousticSceneId} from '../meditation/acoustic-scenes';
import {customScene,progressionIssue,progressionSeconds,type FocusProgression} from '../meditation/progression';
import {developedRecipe} from '../meditation/environment';
import {blockName} from '../routines/model';
/** One parent session, one result, with the scene pinned before the breathing begins. */
export function withMeditation(practice:ExerciseConfig,minutes:number,scene:AcousticSceneId|'off'|'legacy'|typeof customScene,preferences:Preferences,progression?:FocusProgression):PracticeConfig{
 const issue=scene===customScene?progressionIssue(progression):undefined;
 if(issue)throw new Error(issue);
 const at=new Date().toISOString();
 const sound=scene===customScene?developedRecipe(preferences,progression):developedRecipe({...preferences,meditation:{...preferences.meditation,acousticScene:scene}});
 const durationSeconds=scene===customScene?progressionSeconds(progression!):minutes*60;
 return {kind:'routine',guidanceProfile:'soft-felt-marshall.1',routine:{id:'practice-with-meditation',name:`${blockName(practice)} + meditation`,createdAt:at,updatedAt:at,stages:[{...practice,id:'breathing'},{id:'meditation',kind:'meditation',presetId:'meditation',durationSeconds,audioPolicy:scene==='off'?'silent':'custom',...(scene==='off'?{}:{sound})}]}};
}
