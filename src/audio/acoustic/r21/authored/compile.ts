import type { AcousticRate } from '../registry';
import { bindLaunch, canonicalJson, optionKey, sampleFrame, type AuthoredScore, type CueBus, type TimingOptions } from './contract';
import timingData from './timing-data.json';

type PackedPhase = [id: string, role: string, a: number, b: number, anchor: string | null, edge: string | null];
type PackedStage = [...PackedPhase, phase: string, quiet: boolean];
type PackedEvent = [id: string, bus: CueBus, a: number, b: number];
const templates = timingData.templates as unknown as Record<string, {
    acoustic: PackedPhase[]; stages: PackedStage[]; variants: Record<string, number>;
}>;
const events = timingData.events as unknown as PackedEvent[];

export function compileAuthored(id: string, rate: AcousticRate, options: TimingOptions, bed: number, master: number) {
    const launch = bindLaunch(id, rate, options, bed, master);
    const template = templates[id];
    const set = timingData.reservations[template.variants[optionKey(options)]];
    if (!set) throw new Error('The verified authored timing data is missing.');
    const at = (ms: number) => sampleFrame(ms, rate);
    const phase = ([id, role, a, b, anchor_id, edge_id]: PackedPhase) => ({
        id, role, start_frame: at(a), end_frame: at(b), anchor_id, edge_id,
    });
    const score: AuthoredScore = {
        schema: launch.transportSchema, id: launch.templateId, template_version: launch.templateVersion,
        program_sha256: launch.programSha256, rate, frames: launch.frames,
        protected: [at(465000), at(555000)],
        acoustic: template.acoustic.map(phase),
        stages: template.stages.map(([id, role, a, b, anchor, edge, phase_id, quiet]) => ({
            ...phase([id, role, a, b, anchor, edge]), phase_id, quiet,
        })),
        reservations: set.map(index => {
            const [id, bus, a, b] = events[index];
            return { id, bus, start_frame: at(a), end_frame: at(b) };
        }),
        variant: { breath_mode: options.breath, guidance: options.guidance, intent: options.intent,
            ...(options.register ? { register: options.register } : {}) },
    };
    return { launch, scoreText: canonicalJson(score) };
}
