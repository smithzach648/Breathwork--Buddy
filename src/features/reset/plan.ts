import { sceneRecipe, silentRecipe } from '../../meditation/environment';
import { compileStages } from '../../session/config';
import { defaultPracticeAudio } from '../../session/practice-audio';
import type { Preferences } from '../../settings/preferences';
import type { Routine } from '../../types/domain';

export const resetFeelings = [
    ['anxious', 'Anxious'], ['angry', 'Angry'], ['overwhelmed', 'Overwhelmed'],
    ['craving', 'Craving or urge'], ['sad', 'Sad'], ['restless', 'Restless'],
] as const;
export type ResetFeeling = typeof resetFeelings[number][0];

export function resetPlan(feelings: readonly ResetFeeling[], intensity?: number) {
    const intense = intensity === undefined || intensity >= 7;
    if (intense || feelings.includes('overwhelmed')) return {
        cue: 'Feel your feet or the seat under you. Notice where each exhale ends.',
        focus: 'r21-10', soundName: 'Focus 10 · Settle', breath: 'natural',
    } as const;
    if (feelings.includes('anxious') || feelings.includes('angry')) return {
        cue: 'Let your hands rest. Give yourself one breath before responding.',
        focus: 'r21-10', soundName: 'Focus 10 · Settle', breath: 'easy-exhale',
    } as const;
    if (feelings.includes('craving') || feelings.includes('restless')) return {
        cue: 'Pick one thing you can see. Give yourself a moment before deciding what to do next.',
        focus: 'r21-12', soundName: 'Focus 12 · Widen', breath: 'even',
    } as const;
    return {
        cue: 'Notice one thing you can see and one place where your body feels supported.',
        focus: 'r21-10', soundName: 'Focus 10 · Settle', breath: 'natural',
    } as const;
}

export type ResetRhythm = ReturnType<typeof resetPlan>['breath'] | 'short';
export const rhythms = {
    short: [3, 3], even: [4, 4], 'easy-exhale': [3, 4],
} as const;

export function resetPractice(plan: ReturnType<typeof resetPlan>, prefs: Preferences, rhythm: ResetRhythm, useSoundscape: boolean) {
    // 168 seconds accommodates complete cycles of 6, 7 or 8 seconds.
    const practice: Routine['stages'][number] = rhythm === 'natural'
        ? { id: 'count', kind: 'settling', presetId: 'settling', durationSeconds: 168 }
        : { id: 'breathing', kind: 'custom-pattern', presetId: 'custom-pattern',
            inhaleSeconds: rhythms[rhythm][0], exhaleSeconds: rhythms[rhythm][1],
            holdInSeconds: 0, holdOutSeconds: 0, cycles: 168 / (rhythms[rhythm][0] + rhythms[rhythm][1]) };
    const meditationPreferences = { ...prefs, meditation: { ...prefs.meditation, soundscapeLevels: { warm: .4, binaural: .15 } } };
    const sound = sceneRecipe(silentRecipe(meditationPreferences), plan.focus, meditationPreferences);
    const time = new Date().toISOString();
    const routine: Routine = {
        id: 'quick-reset', name: 'Quick reset', createdAt: time, updatedAt: time,
        practiceAudio: defaultPracticeAudio(),
        stages: [
            // The compiler adds three 3-second transitions.
            { id: 'notice', kind: 'settling', presetId: 'settling', durationSeconds: 30 },
            practice,
            { id: 'carry', kind: 'settling', presetId: 'settling', durationSeconds: 33 },
            useSoundscape ? { id: 'rest', kind: 'meditation', presetId: 'meditation', durationSeconds: 60, audioPolicy: 'custom', sound } :
                { id: 'rest', kind: 'meditation', presetId: 'meditation', durationSeconds: 60, audioPolicy: 'silent' },
        ],
    };
    return {
        kind: 'routine', routine, guidanceProfile: 'soft-felt-marshall.1',
        practiceNarration: { version: 'concise.1', mode: 'off' },
    } as const;
}

export function resetDuration(config: ReturnType<typeof resetPractice>) {
    return compileStages(config).reduce((seconds, stage) => seconds + stage.durationMs / 1000, 0);
}

export function resetCue(stage: ReturnType<typeof compileStages>[number], remainingMs: number, nextId?: string) {
    if (stage.phase === 'block-transition') {
        if (nextId === 'breathing') return 'Follow the next cue';
        if (nextId === 'count') return 'Count each exhale';
        if (nextId === 'carry') return 'Let the counting go';
        return 'Rest your attention on the breath';
    }
    if (stage.blockId === 'notice') return 'Notice where each exhale ends';
    if (stage.blockId === 'count') return 'Count five exhales, then begin again';
    if (stage.blockId === 'carry') return 'Feel the next breath without counting';
    if (stage.phase === 'meditation') return remainingMs > 15000
        ? 'Notice where each exhale ends' : 'Look around. Choose your next step.';
    return stage.label;
}
