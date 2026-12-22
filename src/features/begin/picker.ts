import { cyclePattern, patterns, type PatternId, type PracticeConfig } from '../../session/config';
import { developedRecipe } from '../../meditation/environment';
import type { AcousticSceneId } from '../../meditation/acoustic-scenes';
import { practiceAudioFor } from '../../session/practice-audio';
import type { Preferences } from '../../settings/preferences';
import type { ExerciseConfig } from '../../session/config';
import type { Routine } from '../../types/domain';

/**
 * Begin deals one breathwork + meditation practice and the user jumps in.
 * There is deliberately no reshuffle: surrender is the point. Saved routines
 * remain the escape hatch for days a specific practice is wanted.
 *
 * Journeys (Focus Practice / Living Substrate) are never dealt — they stay
 * chosen. Hormesis / power breathing is never dealt either: those practices
 * carry safety framing and consent that a dealt card must not bypass.
 */

export const beginIntentions = [
    ['settle', 'Settle'],
    ['wake', 'Wake'],
    ['let-go', 'Let go'],
    ['focus', 'Focus'],
] as const;
export type BeginIntention = typeof beginIntentions[number][0];
export const beginDurations = [5, 10, 20] as const;
export type BeginMinutes = typeof beginDurations[number];

export type DayPart = 'dawn' | 'morning' | 'afternoon' | 'evening' | 'night';

export function dayPart(at: Date): DayPart {
    const minutes = at.getHours() * 60 + at.getMinutes();
    if (minutes >= 3 * 60 + 30 && minutes < 7 * 60) return 'dawn';
    if (minutes >= 7 * 60 && minutes < 12 * 60) return 'morning';
    if (minutes >= 12 * 60 && minutes < 17 * 60) return 'afternoon';
    if (minutes >= 17 * 60 && minutes < 22 * 60) return 'evening';
    return 'night';
}

/** Intention assumed when Begin is pressed cold, with no chip chosen. */
export function defaultIntention(part: DayPart): BeginIntention {
    switch (part) {
        case 'dawn': return 'wake';
        case 'morning': return 'focus';
        case 'afternoon': return 'settle';
        case 'evening': return 'settle';
        case 'night': return 'let-go';
    }
}

interface Candidate {
    id: string;
    pattern: PatternId;
    scene: AcousticSceneId;
    sceneName: string;
    intentions: readonly BeginIntention[];
}

const sceneNames: Partial<Record<AcousticSceneId, string>> = {
    threshold: 'Threshold', expansion: 'Expansion', timeless: 'Timeless', open: 'Open', flow: 'Beyond',
};

function candidate(pattern: PatternId, scene: AcousticSceneId, intentions: readonly BeginIntention[]): Candidate {
    return { id: `${pattern}-${scene}`, pattern, scene, sceneName: sceneNames[scene] ?? scene, intentions };
}

export const beginCandidates: readonly Candidate[] = [
    candidate('box', 'threshold', ['focus', 'wake']),
    candidate('box', 'expansion', ['focus', 'wake']),
    candidate('box', 'open', ['focus']),
    candidate('coherent', 'threshold', ['settle', 'focus', 'wake']),
    candidate('coherent', 'open', ['settle', 'focus']),
    candidate('coherent', 'expansion', ['wake', 'focus']),
    candidate('coherent', 'timeless', ['settle', 'let-go']),
    candidate('calm', 'threshold', ['settle', 'let-go']),
    candidate('calm', 'open', ['settle', 'let-go', 'focus']),
    candidate('calm', 'timeless', ['let-go', 'settle']),
    candidate('calm', 'flow', ['let-go']),
    candidate('478', 'threshold', ['let-go', 'settle']),
    candidate('478', 'timeless', ['let-go']),
    candidate('478', 'flow', ['let-go', 'settle']),
];

/**
 * Patterns allowed for a day part + intention. Dawn is gentle/waking only:
 * no sedating 4-7-8 before a shift, and (as everywhere in Begin) no
 * hormesis or power breathing. Evening/night settle unless the user
 * explicitly asks to wake or focus.
 */
export function allowedPatterns(part: DayPart, intention: BeginIntention): readonly PatternId[] {
    if (intention === 'wake') return ['box', 'coherent'];
    if (part === 'dawn') return intention === 'focus' ? ['box', 'coherent', 'calm'] : ['coherent', 'calm'];
    if ((part === 'evening' || part === 'night') && intention !== 'focus') return ['calm', '478', 'coherent'];
    return ['box', 'coherent', 'calm', '478'];
}

export interface DealtPractice {
    id: string;
    pattern: PatternId;
    patternName: string;
    scene: AcousticSceneId;
    sceneName: string;
    intention: BeginIntention;
    minutes: BeginMinutes;
    breathCycles: number;
    meditationMinutes: number;
    label: string;
}

const split: Record<BeginMinutes, { breathSeconds: number; meditationMinutes: number }> = {
    5: { breathSeconds: 120, meditationMinutes: 3 },
    10: { breathSeconds: 240, meditationMinutes: 6 },
    20: { breathSeconds: 420, meditationMinutes: 13 },
};

export function dealBegin(options: {
    at?: Date;
    intention?: BeginIntention;
    minutes?: BeginMinutes;
    /** Candidate ids dealt/completed most recently; avoided when possible. */
    avoidIds?: readonly string[];
    random?: () => number;
} = {}): DealtPractice {
    const at = options.at ?? new Date();
    const part = dayPart(at);
    const intention = options.intention ?? defaultIntention(part);
    const minutes = options.minutes ?? 10;
    const allowed = allowedPatterns(part, intention);
    let pool = beginCandidates.filter(c => c.intentions.includes(intention) && allowed.includes(c.pattern));
    if (!pool.length) pool = beginCandidates.filter(c => allowed.includes(c.pattern));
    const avoid = new Set(options.avoidIds ?? []);
    const fresh = pool.filter(c => !avoid.has(c.id));
    if (fresh.length) pool = fresh;
    const random = options.random ?? Math.random;
    const picked = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    const cycleSeconds = patterns[picked.pattern].seconds.reduce((a, b) => a + b, 0);
    const breathCycles = Math.max(1, Math.round(split[minutes].breathSeconds / cycleSeconds));
    return {
        id: picked.id,
        pattern: picked.pattern,
        patternName: patterns[picked.pattern].name,
        scene: picked.scene,
        sceneName: picked.sceneName,
        intention,
        minutes,
        breathCycles,
        meditationMinutes: split[minutes].meditationMinutes,
        label: `${patterns[picked.pattern].name} breathing, then ${picked.sceneName} meditation`,
    };
}

/** Candidate id encoded in a Begin routine id, for no-repeat history reads. */
export function beginCandidateId(routineId: string | undefined): string | undefined {
    return routineId?.startsWith('begin-') ? routineId.slice('begin-'.length) : undefined;
}

export function beginConfig(dealt: DealtPractice, prefs: Preferences): PracticeConfig {
    const meditation: ExerciseConfig = {
        kind: 'meditation', presetId: 'meditation',
        durationSeconds: dealt.meditationMinutes * 60,
        audioPolicy: 'custom',
        sound: developedRecipe({ ...prefs, meditation: { ...prefs.meditation, acousticScene: dealt.scene } }),
    };
    const time = new Date().toISOString();
    const routine: Routine = {
        id: `begin-${dealt.id}`,
        name: `Begin · ${dealt.label}`,
        createdAt: time, updatedAt: time,
        flowGuidance: 'flow.1',
        practiceAudio: practiceAudioFor(prefs),
        stages: [
            { ...cyclePattern(dealt.pattern, dealt.breathCycles), id: 'begin-breath' },
            { ...meditation, id: 'begin-meditation' },
        ],
    };
    return { kind: 'routine', routine, guidanceProfile: 'soft-felt-marshall.1' };
}
