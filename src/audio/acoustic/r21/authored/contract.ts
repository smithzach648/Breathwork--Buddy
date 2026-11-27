import { getProgram, getProgramRate, type AcousticRate } from '../registry';
import type { DigestProgram } from '../vendor/runtime/checked_renderer.mjs';
import timingPins from './timing-pins.json';

export const authoredProcessor = 'breathward-authored-r21-v1';
export const launchSchema = 'bbw.authored-launch/1.0.0';
export const rendererVersion = 'r21-browser-warm/1.0.0';
export const transportVersion = 'bbw.authored-clock/1.0.0';
export type Breath = 'natural' | '5-5' | '4-4-6' | '4-7-8';
export type CueBus = 'voice' | 'breath_clock' | 'note' | 'bowl' | 'chime';
export interface TimingOptions {
    readonly breath: Breath;
    readonly guidance: 'guided' | 'familiar' | 'off';
    readonly intent: 'neutral' | 'spiritual';
    readonly register?: 'plain' | 'poetic';
    readonly chime: boolean;
    readonly note: boolean;
}
export const neutralTiming: TimingOptions = /* @__PURE__ */ Object.freeze({
    breath: 'natural', guidance: 'off', intent: 'neutral', chime: false, note: false,
});
export interface AuthoredLaunch {
    readonly schema: typeof launchSchema;
    readonly engine: 'r21';
    readonly renderer: typeof rendererVersion;
    readonly clock: typeof transportVersion;
    readonly collection: 'focus-practice' | 'living-substrate';
    readonly templateId: string;
    readonly templateVersion: string;
    readonly title: string;
    readonly rate: AcousticRate;
    readonly frames: number;
    readonly seed: number;
    readonly programSchema: string;
    readonly programSha256: string;
    readonly transportSchema: string;
    readonly transportSha256: string;
    readonly preparation: 'warm-first';
    readonly options: TimingOptions;
    readonly supplemental: 'reservation-trace-only';
    readonly bed: number;
    readonly master: number;
}
export interface Interval { start_frame: number; end_frame: number }
export interface Phase extends Interval {
    id: string;
    role: string;
    anchor_id: string | null;
    edge_id: string | null;
}
export interface Stage extends Phase { phase_id: string; quiet: boolean }
export interface Reservation extends Interval { id: string; bus: CueBus }
export interface AuthoredScore {
    schema: string;
    id: string;
    template_version: string;
    rate: AcousticRate;
    frames: number;
    program_sha256: string;
    protected: [number, number];
    acoustic: Phase[];
    stages: Stage[];
    reservations: Reservation[];
    variant: {
        breath_mode: Breath; guidance: TimingOptions['guidance']; intent: TimingOptions['intent'];
        register?: TimingOptions['register'];
    };
}

type RatePins = Record<AcousticRate, string>;
const pinTable: Record<string, Record<string, RatePins>> = timingPins.templates;
export function optionKey(o: TimingOptions) {
    if (!['natural', '5-5', '4-4-6', '4-7-8'].includes(o.breath) ||
        !['guided', 'familiar', 'off'].includes(o.guidance) || !['neutral', 'spiritual'].includes(o.intent) ||
        (o.register !== undefined && !['plain', 'poetic'].includes(o.register)) ||
        typeof o.chime !== 'boolean' || typeof o.note !== 'boolean')
        throw new Error('Invalid authored preparation or guidance selection.');
    return [o.breath, o.guidance, o.intent, o.register ?? '-', Number(o.chime), Number(o.note)].join('/');
}
export function sampleFrame(ms: number, rate: AcousticRate) {
    if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isSafeInteger(ms * rate + 500))
        throw new RangeError('Invalid authored timestamp.');
    return Math.floor((ms * rate + 500) / 1000);
}
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (value !== null && typeof value === 'object') {
        const object = value as Record<string, unknown>;
        return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(object[key])).join(',') + '}';
    }
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error('Unserializable authored field.');
    return serialized;
}
function trusted(id: string, rate: AcousticRate, options: TimingOptions) {
    const key = optionKey(options);
    return Object.hasOwn(pinTable, id) ? pinTable[id][key]?.[rate] : undefined;
}
const unit = (n: number) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
export function bindLaunch(id: string, rate: AcousticRate, options: TimingOptions, bed: number, master: number): AuthoredLaunch {
    const program = getProgram(id), pin = getProgramRate(id, rate);
    const transportSha256 = trusted(id, rate, options);
    if (!program || !pin || !transportSha256 ||
        (program.collection !== 'living-substrate' && program.collection !== 'focus-practice'))
        throw new Error('The authored journey, audio rate or timing selection is unavailable.');
    if (!unit(bed) || !unit(master)) throw new Error('Invalid initial listening levels.');
    const { breath, guidance, intent, register, chime, note } = options;
    return Object.freeze({
        schema: launchSchema, engine: 'r21', renderer: rendererVersion, clock: transportVersion,
        collection: program.collection, templateId: id, templateVersion: program.templateVersion, title: program.title,
        rate, frames: pin.frames, seed: pin.seed, programSchema: pin.programSchema, programSha256: pin.programSha256,
        transportSchema: pin.transportSchema, transportSha256, preparation: 'warm-first',
        options: Object.freeze({ breath, guidance, intent, ...(register ? { register } : {}), chime, note }),
        supplemental: 'reservation-trace-only', bed, master,
    });
}

export async function digestText(text: string) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
const overlaps = (a: Interval, b: Interval) => a.start_frame < b.end_frame && b.start_frame < a.end_frame;
export function fitsReservation(reservation: Interval, frame: number, clip: number, tail: number) {
    return Number.isSafeInteger(clip) && clip > 0 && Number.isSafeInteger(tail) && tail >= 0 &&
        frame === reservation.start_frame && frame + clip + tail <= reservation.end_frame;
}
function validCover(records: Phase[], frames: number) {
    let cursor = 0;
    const ids = new Set<string>();
    if (!Array.isArray(records) || !records.length || records.length > 100) return false;
    for (const record of records) {
        if (typeof record.id !== 'string' || typeof record.role !== 'string' || ids.has(record.id) ||
            record.start_frame !== cursor || !Number.isSafeInteger(record.end_frame) || record.end_frame <= cursor) return false;
        cursor = record.end_frame;
        ids.add(record.id);
    }
    return cursor === frames;
}
export async function verifyAuthoredScore(launch: AuthoredLaunch, scoreText: string, actualRate: number, digest: DigestProgram = digestText) {
    if (!launch || (actualRate !== 44100 && actualRate !== 48000) || launch.rate !== actualRate)
        throw new Error('The authored launch does not match the audio device rate.');
    const expected = bindLaunch(launch.templateId, actualRate, launch.options, launch.bed, launch.master);
    if (canonicalJson(expected) !== canonicalJson(launch) || typeof scoreText !== 'string' ||
        scoreText.length > 131072 || await digest(scoreText) !== expected.transportSha256)
        throw new Error('The authored timing pack failed its trusted binding check.');
    const score = JSON.parse(scoreText) as AuthoredScore;
    const [start, finish] = [465 * actualRate, 555 * actualRate];
    if (score.id !== expected.templateId || score.template_version !== expected.templateVersion ||
        score.schema !== expected.transportSchema || score.rate !== actualRate || score.frames !== expected.frames ||
        score.program_sha256 !== expected.programSha256 || score.protected[0] !== start || score.protected[1] !== finish ||
        !validCover(score.acoustic, score.frames) || !validCover(score.stages, score.frames) ||
        score.acoustic[1]?.end_frame !== 900 * actualRate ||
        !score.acoustic.some(p => p.role === 'reorientation' && p.start_frame === score.frames - 180 * actualRate) ||
        score.acoustic.at(-1)?.role !== 'terminal_fade' ||
        !score.stages.some(s => s.quiet && s.start_frame === start && s.end_frame === finish))
        throw new Error('The authored timing pack has invalid stage boundaries.');
    const protectedInterval = { start_frame: start, end_frame: finish };
    if (score.acoustic.some(p => p.edge_id && overlaps(p, protectedInterval))) throw new Error('An edge enters protected tuning.');
    const reservationIds = new Set<string>();
    if (!Array.isArray(score.reservations) || score.reservations.length > 160) throw new Error('Too many authored reservations.');
    for (const event of score.reservations) {
        if (reservationIds.has(event.id) || typeof event.id !== 'string' ||
            !['voice', 'breath_clock', 'note', 'bowl', 'chime'].includes(event.bus) ||
            !Number.isSafeInteger(event.start_frame) || !Number.isSafeInteger(event.end_frame) ||
            event.start_frame < 0 || event.start_frame >= event.end_frame || event.end_frame > score.frames ||
            overlaps(event, protectedInterval) || (event.bus !== 'breath_clock' && score.stages.some(s => s.quiet && overlaps(s, event))))
            throw new Error('Invalid authored reservation or protected silence.');
        reservationIds.add(event.id);
    }
    return { launch: expected, score };
}
