import identityData from './identities.json';
import graphData from './graph.json';
import programData from './programs.json';

type Immutable<T> = { readonly [K in keyof T]: Immutable<T[K]> };
function freeze<T>(value: T): Immutable<T> {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
    }
    return value as Immutable<T>;
}

export type AcousticRate = 44100 | 48000;
export const acousticIdentities = /* @__PURE__ */ freeze(identityData);
export const directedGraph = /* @__PURE__ */ freeze(graphData);
export const journeyProgramRegistry = /* @__PURE__ */ freeze(programData);
export const defaultPreviewProgram = 'focus-21-pathway-example';
export const focus21Seconds = 54 * 60;

const focus21 = /* @__PURE__ */ freeze({
    id: defaultPreviewProgram,
    collection: 'r21-reference',
    title: 'R2.1 Focus 21 pathway',
    templateVersion: '1.1.0',
    durationMs: focus21Seconds * 1000,
    route: [10, 12, 15, 21],
    rates: {
        '44100': {
            rate: 44100, frames: 142884000, programSha256: '4426b0503ac36d51b95b41157c10f9e5c324773910c330f06fd78a5bd4bb26d9',
            transportSha256: '4bd6547f6c02f83ec6a229ab116707bd05f992ca98880f25ebb1ba67962fc6db',
            seed: 126012, programSchema: 'bbw.dsp.compiled-program/1.0.0', transportSchema: 'bbw.dsp.journey-transport/1.1.0',
        },
        '48000': {
            rate: 48000, frames: 155520000, programSha256: '15a3c7bdcb1777c060cede13c5d6e084ae639fa688a210474d6612c39d7a6fba',
            transportSha256: '3457e4c9e7b56d1b19a6440a5286745bb6bd5b803c24b5263a4c9bd21d780595',
            seed: 126012, programSchema: 'bbw.dsp.compiled-program/1.0.0', transportSchema: 'bbw.dsp.journey-transport/1.1.0',
        },
    },
});

export function getProgram(id: string) {
    return id === defaultPreviewProgram ? focus21 : journeyProgramRegistry.programs.find(program => program.id === id);
}

export function getProgramRate(id: string, rate: AcousticRate) {
    return getProgram(id)?.rates[`${rate}`];
}

const evaluationIds = [defaultPreviewProgram, 'room-to-notice', 'room-to-begin-again',
    'living-substrate.warmth-returns', 'living-substrate.space-between'];
function makePreviewPrograms() {
    return freeze(evaluationIds.map(id => {
        const program = getProgram(id);
        if (!program) throw new Error(`Missing local acoustic evaluation program: ${id}`);
        return { id, label: program.title, durationMs: program.durationMs };
    }));
}
export const previewPrograms = /* @__PURE__ */ makePreviewPrograms();
