import {isAcousticScene} from '../meditation/acoustic-scenes';
import {defaultSoundscapeLevels,soundscapeLevels,validSoundscapeLevels,type SoundscapeLevels} from '../meditation/soundscape-mix';
import {validRecoverySound,type RecoveryHoldSound} from '../session/recovery-sound';
import {validNarrationMode,type PracticeNarrationMode} from '../session/practice-narration';
import {validPracticeAudio,type PracticeAudio} from '../session/practice-audio';
import type { AudioBus } from '../audio/catalog';
import { normalizeMix, presetMix, validMix, type ListenerMix } from '../meditation-suite/mix';
export type Theme = 'system' | 'light' | 'dark';
export type BackgroundMode = 'off' | 'entire' | 'retention' | 'after';
export type NoiseColor = 'white' | 'pink' | 'brown';
export type BinauralMode = 'off' | 'baseline' | 'layered' | 'modulated';
export interface BinauralPreferences { mode:BinauralMode; level:number }
export interface MeditationPreferences {
    soundscapeLevels?: SoundscapeLevels;
    acousticScene?:import('../meditation/acoustic-scenes').AcousticSceneId|'legacy'|'off';
    durationMinutes: number;
    music: boolean;
    noise: NoiseColor | 'off';
    noiseVolume: number;
    openingSignal: boolean;
    completionSignal: boolean;
    showTimer: boolean;
    signalKind?: 'legacy' | 'bowl';
    signalDefaults?:'bowl.1';
    signalLevel?: number;
    binaural: BinauralPreferences;
}
export const meditationDefaults = (): MeditationPreferences => ({ durationMinutes: 10, music: false, noise: 'brown', noiseVolume: .1, openingSignal: true, completionSignal: true, showTimer: true, signalKind:'bowl',signalLevel:.35,signalDefaults:'bowl.1', binaural:{mode:'off',level:.08},soundscapeLevels:defaultSoundscapeLevels() });
function validMeditationBase(value: unknown): value is MeditationPreferences {
    if (!value || typeof value !== 'object') return false;
    const m = value as MeditationPreferences;
    return Number.isInteger(m.durationMinutes) && m.durationMinutes >= 1 && m.durationMinutes <= 60 && ['off','white','pink','brown'].includes(m.noise) && Number.isFinite(m.noiseVolume) && m.noiseVolume >= 0 && m.noiseVolume <= .35 && ['music','openingSignal','completionSignal','showTimer'].every(key => typeof m[key as keyof MeditationPreferences] === 'boolean');
}
export function validBinaural(value:unknown):value is BinauralPreferences {const b=value as BinauralPreferences;return !!b && ['off','baseline','layered','modulated'].includes(b.mode) && Number.isFinite(b.level) && b.level>=0 && b.level<=.3;}
export function validMeditation(value:unknown):value is MeditationPreferences{return validMeditationBase(value)&&validBinaural(value.binaural)&&(value.soundscapeLevels===undefined||validSoundscapeLevels(value.soundscapeLevels))&&(value.acousticScene===undefined||(value.acousticScene==='legacy'||value.acousticScene==='off'||isAcousticScene(value.acousticScene)))&&(value.signalKind===undefined||['legacy','bowl'].includes(value.signalKind))&&(value.signalLevel===undefined||Number.isFinite(value.signalLevel)&&value.signalLevel>=0&&value.signalLevel<=1);}
export interface Preferences {
    recoveryHoldSound?:RecoveryHoldSound;
    practiceNarration?:PracticeNarrationMode;
    practiceAudio?:PracticeAudio;
    journeyMix?: ListenerMix;
    journeyPreparation?:{affirmation:'neutral'|'spiritual'|'personal';personalAffirmation:string};
    id: 'preferences';
    theme: Theme;
    volumes: Record<AudioBus, number>;
    guidance: { breathSounds: boolean; spokenBreath: boolean; generalVoice: boolean; ducking: boolean };
    background: { source: string; mode: BackgroundMode; loop: boolean };
    meditation: MeditationPreferences;
}
export function defaultPreferences(): Preferences { return { id: 'preferences', practiceNarration:'full', recoveryHoldSound:'chords', theme: 'system', volumes: { master: 0.8, voice: 1, breath: 0.6, ambience: 0.4, signals: 0.7 }, guidance: { breathSounds: true, spokenBreath: true, generalVoice: true, ducking: true }, background: { source: 'none', mode: 'off', loop: true }, meditation: meditationDefaults(), journeyMix:presetMix() }; }
/** Extend older valid rows without losing their existing theme or volumes. */
export function normalizePreferences(value: unknown): Preferences {
    const defaults = defaultPreferences();
    if (!validBase(value)) return defaults;
    const p = value as Partial<Preferences>;
    defaults.journeyMix=normalizeMix(p.journeyMix);
    if(validRecoverySound(p.recoveryHoldSound))defaults.recoveryHoldSound=p.recoveryHoldSound;
    if(validNarrationMode(p.practiceNarration))defaults.practiceNarration=p.practiceNarration;
    if(validPracticeAudio(p.practiceAudio))defaults.practiceAudio=structuredClone(p.practiceAudio);
    if(validJourneyPreparation(p.journeyPreparation))defaults.journeyPreparation=structuredClone(p.journeyPreparation);
    for (const key of ['breathSounds', 'spokenBreath', 'generalVoice', 'ducking'] as const) if (typeof p.guidance?.[key] === 'boolean') defaults.guidance[key] = p.guidance[key];
    if (typeof p.background?.source === 'string') defaults.background.source = p.background.source;
    if (['off', 'entire', 'retention', 'after'].includes(p.background?.mode || '')) defaults.background.mode = p.background!.mode;
    if (typeof p.background?.loop === 'boolean') defaults.background.loop = p.background.loop;
    if (validMeditationBase(p.meditation)) defaults.meditation = {...structuredClone(p.meditation),binaural:validBinaural(p.meditation.binaural)?structuredClone(p.meditation.binaural):{mode:'off',level:.08}};
    defaults.meditation.soundscapeLevels=validSoundscapeLevels(p.meditation?.soundscapeLevels)
        ? structuredClone(p.meditation.soundscapeLevels) : soundscapeLevels(defaults.journeyMix);
    if(defaults.meditation.signalDefaults!=='bowl.1'){defaults.meditation.signalKind='bowl';defaults.meditation.signalLevel=Math.min(defaults.meditation.signalLevel??.35,.35);defaults.meditation.signalDefaults='bowl.1';}
    if(defaults.meditation.acousticScene!==undefined&&defaults.meditation.acousticScene!=='legacy'&&defaults.meditation.acousticScene!=='off'&&!isAcousticScene(defaults.meditation.acousticScene))delete defaults.meditation.acousticScene;
    return { ...defaults, theme: p.theme!, volumes: { ...p.volumes! } };
}
function validBase(value: unknown): boolean { if (!value || typeof value !== 'object')
    return false; const p = value as Preferences; return p.id === 'preferences' && ['system', 'light', 'dark'].includes(p.theme) && !!p.volumes && ['master', 'voice', 'breath', 'ambience', 'signals'].every(bus => Number.isFinite(p.volumes[bus as AudioBus]) && p.volumes[bus as AudioBus] >= 0 && p.volumes[bus as AudioBus] <= 1); }
export function validPreferences(value: unknown): value is Preferences {
    if (!validBase(value)) return false;
    const p = value as Preferences;
    return (p.recoveryHoldSound===undefined||validRecoverySound(p.recoveryHoldSound))&&(p.practiceNarration===undefined||validNarrationMode(p.practiceNarration))&&(p.practiceAudio===undefined||validPracticeAudio(p.practiceAudio))&&(p.journeyPreparation===undefined||validJourneyPreparation(p.journeyPreparation))&&(p.journeyMix===undefined||validMix(p.journeyMix)) && validMeditation(p.meditation) && !!p.guidance && ['breathSounds', 'spokenBreath', 'generalVoice', 'ducking'].every(key => typeof p.guidance[key as keyof Preferences['guidance']] === 'boolean') && !!p.background && typeof p.background.source === 'string' && ['off', 'entire', 'retention', 'after'].includes(p.background.mode) && typeof p.background.loop === 'boolean';
}
function validJourneyPreparation(value:unknown):value is NonNullable<Preferences['journeyPreparation']>{const v=value as Preferences['journeyPreparation'];return !!v&&['neutral','spiritual','personal'].includes(v.affirmation)&&typeof v.personalAffirmation==='string'&&v.personalAffirmation.length<=2000;}
