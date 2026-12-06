import { changeMix, presetMix, type ListenerMix } from '../meditation-suite/mix';
import type { Preferences } from '../settings/preferences';

export type SoundscapeLevels = Pick<ListenerMix['levels'], 'warm' | 'binaural'>;
export const defaultSoundscapeLevels = (): SoundscapeLevels => ({ warm: .7, binaural: .6 });
export function validSoundscapeLevels(value: unknown): value is SoundscapeLevels {
    const levels = value as SoundscapeLevels;
    return !!levels && typeof levels === 'object' && Object.keys(levels).length === 2 &&
        [levels.warm, levels.binaural].every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}
export function soundscapeLevels(mix: ListenerMix): SoundscapeLevels {
    return { warm: mix.levels.warm, binaural: mix.levels.binaural };
}
export function meditationMix(preferences: Preferences): ListenerMix {
    const levels = preferences.meditation.soundscapeLevels ?? defaultSoundscapeLevels();
    return changeMix(changeMix(presetMix(), 'warm', levels.warm), 'binaural', levels.binaural);
}
