export const orchestrationVersion = 'bbw.authored-orchestration/1.0.0';
export const mixFixtureSeconds = 21;
export const pacingVoiceReservation = 'technique-intro';
export type SupplementalBus = 'voice' | 'note' | 'signal';
export type MixLevels = Record<'bed' | SupplementalBus, number>;
export type PreparationChoices = { tuning: 'quiet' | 'hum'; space: 'room' | 'rebal' };
export interface MixSelection {
    mode: 'preparation' | 'fixture';
    sharedPreparationVoice?: boolean;
    playbackProfile?: typeof import('./narration').gentleProfile.id;
    notes: boolean;
    chimes: boolean;
    preparation: PreparationChoices;
    levels: MixLevels;
}
export const mixDefaults: MixLevels = { bed: 1, voice: .85, note: .8, signal: .75 };
