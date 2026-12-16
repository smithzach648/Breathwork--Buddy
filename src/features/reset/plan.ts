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
        cue: 'Feel your feet or the seat under you. Let your breath move on its own.',
        focus: 'r21-10', soundName: 'Focus 10 · Settle', breath: 'natural',
    } as const;
    if (feelings.includes('anxious') || feelings.includes('angry')) return {
        cue: 'Let your hands rest. If it feels easy, let the breath out last a little longer.',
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

export function resetPractice(plan: ReturnType<typeof resetPlan>, prefs: Preferences, usePacing: boolean, useSoundscape: boolean) {
    const natural = plan.breath === 'natural' || !usePacing;
    const meditationPreferences = { ...prefs, meditation: { ...prefs.meditation, soundscapeLevels: { warm: .4, binaural: .15 } } };
    const sound = sceneRecipe(silentRecipe(meditationPreferences), plan.focus, meditationPreferences);
    const time = new Date().toISOString();
    const routine: Routine = {
        id: 'quick-reset', name: 'Quick reset', createdAt: time, updatedAt: time,
        practiceAudio: defaultPracticeAudio(),
        stages: [
            natural ? { id: 'breathing', kind: 'settling', presetId: 'settling', durationSeconds: 35 } :
                { id: 'breathing', kind: 'custom-pattern', presetId: 'custom-pattern', inhaleSeconds: plan.breath === 'even' ? 4 : 3,
                    exhaleSeconds: 4, holdInSeconds: 0, holdOutSeconds: 0, cycles: 5 },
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
