import type { Breath } from './contract';

export const melodicPacingProfile = 'bbw.preparation-felt-pentatonic/1.0.0';
type Degree = 'd' | 'e' | 'fs' | 'a' | 'b';
export type PulsePhase = 'inhale' | 'hold' | 'exhale';
const sampleId = (degree: Degree, accent: boolean) => 'felt.melodic.' + degree + (accent ? '.onset' : '.count');
export const melodicAssets = (['d','e','fs','a','b'] as const).flatMap(degree => [true, false].map(accent => ({
    id: sampleId(degree, accent), bus: 'note' as const, kind: 'melodic' as const,
    decodedFrames: accent ? { 44100: 30870, 48000: 33600 } : { 44100: 25622, 48000: 27888 },
    effectTailMs: 0, duckTailMs: 0,
})));

export const melodicPatterns = {
    '5-5': { inhale: ['d','e','fs','a','b'], hold: [], exhale: ['b','a','fs','e','d'] },
    '4-4-6': { inhale: ['d','e','fs','a'], hold: ['b','b','b','b'], exhale: ['b','a','fs','e','d','d'] },
    '4-7-8': { inhale: ['d','e','fs','a'], hold: ['b','b','b','b','b','b','b'], exhale: ['b','a','a','fs','fs','e','e','d'] },
} as const satisfies Record<Exclude<Breath, 'natural'>, Record<PulsePhase, readonly Degree[]>>;

export function melodicNote(id: string, breath: Breath) {
    if (breath === 'natural') return;
    const match = /^(group-1-cycle-\d+-(inhale|hold|exhale))\.strike\.(\d+)$/.exec(id);
    if (!match) return;
    const index = Number(match[3]);
    const degree = (melodicPatterns[breath][match[2] as PulsePhase] as readonly Degree[])[index];
    if (degree) return { phaseId: match[1], index, assetId: sampleId(degree, index === 0) };
}
