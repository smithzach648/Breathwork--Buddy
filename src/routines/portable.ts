import type { SoundRecipe } from '../meditation/environment';
import type { Routine, RoutineStage } from '../types/domain';
import { validateRoutine } from './model';

const format = 'breathward-routine/1';
export const maxRoutineFileBytes = 512 * 1024;
type PortableRoutine = Pick<Routine, 'name' | 'foundation' | 'flowGuidance' | 'practiceAudio'> & {
    stages: Omit<RoutineStage, 'id'>[];
};
const stageFields = {
    patterned: ['durationSeconds','cycles'],
    'custom-pattern': ['inhaleSeconds','holdInSeconds','exhaleSeconds','holdOutSeconds','cycles'],
    hormesis: ['protocolVersion','intervalSeconds','cycles','retentions','recoveryHoldSeconds'],
    'hormesis-round': ['intervalSeconds','cycles','retentionSeconds'],
    'power-round': ['intervalSeconds','cycles','retentionSeconds'],
    settling: ['durationSeconds'],
    meditation: ['durationSeconds','audioPolicy','directStart'],
} as const;
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function cleanRecipe(recipe: SoundRecipe): SoundRecipe {
    const { version, texture, source, noiseLevel, musicLevel, loop, mode, toneLevel, opening, closing, signalLevel, acoustic } = recipe;
    if (source.startsWith('local:')) throw new Error('Replace imported device audio with a built-in sound before sharing this routine.');
    return { version, texture, source, noiseLevel, musicLevel, loop, mode, toneLevel, opening, closing, signalLevel,
        ...(acoustic ? { acoustic: acoustic.version==='acoustic-environment.3'
            ? {version:acoustic.version,scene:acoustic.scene,recipes:[],mix:acoustic.mix,progression:{
                version:acoustic.progression.version,stages:acoustic.progression.stages.map(({scene,dwellSeconds,incoming})=>
                    ({scene,dwellSeconds,...(incoming ? {incoming:{edgeId:incoming.edgeId,seconds:incoming.seconds}} : {})})),
            }}
            : acoustic.version==='acoustic-environment.2'
            ? {version:acoustic.version,scene:acoustic.scene,recipes:[],mix:acoustic.mix}
            : {version:acoustic.version,scene:acoustic.scene,recipes:acoustic.recipes,mix:acoustic.mix} } : {}) };
}

function portable(routine: Routine): PortableRoutine {
    validateRoutine(routine);
    const practiceAudio = routine.practiceAudio;
    return {
        name: routine.name.trim(),
        ...(routine.flowGuidance ? { flowGuidance: routine.flowGuidance } : {}),
        ...(routine.foundation ? { foundation: cleanRecipe(routine.foundation) } : {}),
        ...(practiceAudio ? { practiceAudio: {
            source: practiceAudio.source, timing: practiceAudio.timing, level: practiceAudio.level, holdGuidance: practiceAudio.holdGuidance,
        } } : {}),
        stages: routine.stages.map(stage => {
            const { kind, presetId } = stage;
            const values = stage as unknown as Record<string, unknown>;
            const fields = Object.fromEntries(stageFields[kind].filter(key => values[key] !== undefined).map(key => [key, values[key]]));
            return { kind, presetId, ...fields,
                ...(kind === 'meditation' && stage.audioPolicy === 'custom' && stage.sound ? { sound: cleanRecipe(stage.sound) } : {}) };
        }),
    };
}

export function serializeRoutine(routine: Routine) {
    return JSON.stringify({ format, routine: portable(routine) }, null, 2) + '\n';
}

export function parseRoutine(text: string): Routine {
    if (new TextEncoder().encode(text).byteLength > maxRoutineFileBytes) throw new Error('This routine file is too large.');
    const value: unknown = JSON.parse(text);
    if (!record(value) || value.format !== format || !record(value.routine) || !Array.isArray(value.routine.stages))
        throw new Error('Choose a supported Breathward routine file.');
    const now = new Date().toISOString();
    const withIds = { ...value.routine, id: crypto.randomUUID(), createdAt: now, updatedAt: now,
        stages: value.routine.stages.map((stage: unknown) => record(stage) ? { ...stage, id: crypto.randomUUID() } : stage) };
    validateRoutine(withIds);
    const clean = portable(withIds);
    const imported = { ...clean, id: withIds.id, createdAt: now, updatedAt: now,
        stages: clean.stages.map((stage, i) => ({ ...stage, id: withIds.stages[i].id })) };
    validateRoutine(imported);
    return imported;
}
