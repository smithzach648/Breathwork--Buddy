import type { Preferences } from '../settings/preferences';
import type { RoutineStage } from '../types/domain';
import type { MeditationChoice } from './acoustic-scenes';
import { customMeditation, progressionRecipe, recipeFromPreferences, sceneRecipe } from './environment';
import { customScene, defaultProgression, progressionSeconds, type FocusProgression } from './progression';

type Block = Extract<RoutineStage,{kind:'meditation'}>;
export function setBlockProgression(block:Block,value:FocusProgression,preferences:Preferences):Block {
    return {...block,audioPolicy:'custom',durationSeconds:progressionSeconds(value),
        sound:progressionRecipe(block.sound??customMeditation(preferences),value,preferences)};
}
export function chooseBlockSound(block:Block,scene:MeditationChoice|'defaults',preferences:Preferences):Block {
    if(scene===customScene)return setBlockProgression(block,defaultProgression(),preferences);
    const prior=block.sound?.acoustic;
    const durationSeconds=prior?.version==='acoustic-environment.3'&&(!Number.isFinite(block.durationSeconds)||block.durationSeconds%60)
        ? preferences.meditation.durationMinutes*60 : block.durationSeconds;
    if(scene==='legacy')return {...block,durationSeconds,audioPolicy:'custom',sound:block.sound&&!block.sound.acoustic?block.sound:
        recipeFromPreferences({...preferences,meditation:{...preferences.meditation,acousticScene:'legacy'}})};
    if(scene==='defaults'||scene==='off')return {...block,durationSeconds,audioPolicy:scene==='off'?'silent':'defaults',
        sound:prior?.version==='acoustic-environment.3'?undefined:block.sound};
    return {...block,durationSeconds,audioPolicy:'custom',sound:sceneRecipe(block.sound??customMeditation(preferences),scene,preferences)};
}
