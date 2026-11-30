export const orchestrationVersion = 'bbw.authored-orchestration/1.0.0';
export const mixFixtureSeconds = 21;
export const entranceContexts = {
    quick: { label: 'Quick check (speech at 0:04)', reservation: null, startSeconds: 4 },
    stable: { label: 'Stable Threshold (15:47)', reservation: 'r3.maps-and-margins.waypoint-10', startSeconds: 947 },
    quiet: { label: 'Extended preparation without speech (2:25)', reservation: 'body-cue-1', startSeconds: 145 },
    destination: { label: 'Focus 21 after a quiet dwell (42:39)', reservation: 'r3.maps-and-margins.427', startSeconds: 2559 },
    return: { label: 'Reorientation (51:01)', reservation: 'r3.return.orient', startSeconds: 3061 },
} as const;
export type EntranceContext = keyof typeof entranceContexts;
export const entranceTemplate = 'maps-and-margins';
export const pacingVoiceReservation = 'technique-intro';
export type SupplementalBus = 'voice' | 'note' | 'signal';
export type MixLevels = Record<'bed' | SupplementalBus, number>;
export type PreparationChoices = { tuning: 'quiet' | 'hum'; space: 'room' | 'rebal' };
export interface MixSelection {
    mode: 'preparation' | 'fixture' | 'independent';
    sharedPreparationVoice?: boolean;
    playbackProfile?: import('./narration').AuditionProfile;
    entranceContext?: EntranceContext;
    notes: boolean;
    chimes: boolean;
    preparation: PreparationChoices;
    levels: MixLevels;
}
export function independentMix(options: import('./independent').IndependentOptions, levels: MixLevels): MixSelection {
    return { mode: 'independent', notes: options.softFelt, chimes: options.prepSignals,
        preparation: { tuning: options.privateHum ? 'hum' : 'quiet', space: 'rebal' }, levels };
}
export const mixDefaults: MixLevels = { bed: 1, voice: .85, note: .8, signal: .75 };
