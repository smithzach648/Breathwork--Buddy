import graph from '../audio/acoustic/r21/registry/graph.json';
import identities from '../audio/acoustic/r21/registry/identities.json';
import type { R21SceneId } from './acoustic-scenes';

export const customScene = 'r21-custom';
export const maxProgressionStages = 12;
export const maxMeditationSeconds = 3600;
export interface FocusStage {
    scene: R21SceneId;
    dwellSeconds: number;
    incoming?: { edgeId: string; seconds: number };
}
export interface FocusProgression {
    version: 'focus-progression.1';
    stages: FocusStage[];
}

export const identityId = (scene: R21SceneId) => `f${scene.slice(4)}.design.stable` as keyof typeof identities.identities;
const stableScene = /^r21-(10|12|15|21|23|25|27)$/;

const transitions = Object.entries(graph.edges).flatMap(([id, edge]) => {
    if (!edge.from.endsWith('.stable') || !edge.to.endsWith('.stable')) return [];
    const from = ('r21-' + edge.from.split('.')[0].slice(1)) as R21SceneId;
    const to = ('r21-' + edge.to.split('.')[0].slice(1)) as R21SceneId;
    return [{ ...edge, id, from, to }];
});

export const transitionsFrom = (scene: R21SceneId) => transitions.filter(edge => edge.from === scene);
export const transitionBetween = (from: R21SceneId, to: R21SceneId) =>
    transitions.find(edge => edge.from === from && edge.to === to);

export const progressionSeconds = (progression: FocusProgression) =>
    progression.stages.reduce((total, stage) => total + stage.dwellSeconds + (stage.incoming?.seconds ?? 0), 0);

export function progressionIssue(value: unknown): string | undefined {
    const p = value as FocusProgression;
    if (!p || p.version !== 'focus-progression.1' || !Array.isArray(p.stages) ||
        p.stages.length < 2 || p.stages.length > maxProgressionStages) return 'Choose 2–12 Focus stages.';
    for (const [index, stage] of p.stages.entries()) {
        if (!stage || typeof stage.scene !== 'string' || !stableScene.test(stage.scene))
            return `Choose a Focus soundscape for stage ${index + 1}.`;
        if (!Number.isInteger(stage.dwellSeconds) || stage.dwellSeconds < 60 || stage.dwellSeconds > maxMeditationSeconds)
            return `Choose a dwell of 1–60 whole minutes for stage ${index + 1}.`;
        if (!index) {
            if (stage.incoming !== undefined) return 'The starting soundscape cannot have an incoming transition.';
            continue;
        }
        const edge = transitionBetween(p.stages[index - 1].scene, stage.scene);
        if (!edge || stage.incoming?.edgeId !== edge.id)
            return `Choose a supported route into stage ${index + 1}. Add an intermediate Focus soundscape for unsupported jumps.`;
        if (!Number.isInteger(stage.incoming.seconds) || stage.incoming.seconds < edge.duration.minimum ||
            stage.incoming.seconds > edge.duration.maximum)
            return `Choose ${edge.duration.minimum}–${edge.duration.maximum} whole seconds for the transition into stage ${index + 1}.`;
    }
    if (progressionSeconds(p) > maxMeditationSeconds) return 'Keep the total meditation, including transitions, within 60 minutes.';
}
export function validProgression(value: unknown): value is FocusProgression {
    return !progressionIssue(value);
}
export function defaultProgression(): FocusProgression {
    return { version: 'focus-progression.1', stages: [
        { scene: 'r21-10', dwellSeconds: 180 },
        { scene: 'r21-12', dwellSeconds: 180, incoming: { edgeId: '10-to-12', seconds: 60 } },
    ] };
}
