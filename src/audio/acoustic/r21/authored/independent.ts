import { canonicalJson, digestText, optionKey, sampleFrame, type AuthoredLaunch, type AuthoredScore,
    type Breath, type Reservation, type TimingOptions } from './contract';
import type { DigestProgram } from '../vendor/runtime/checked_renderer.mjs';

export const independentLaunchVersion = 'bbw.authored-independent-launch/1.0.0';
export const priorSupplementalScoreVersion = 'bbw.authored-supplemental-score/1.0.0';
export const supplementalScoreVersion = 'bbw.authored-supplemental-score/1.1.0';
type SupplementalVersion = typeof supplementalScoreVersion | typeof priorSupplementalScoreVersion;
export const markerProfile = 'bbw.phase-markers.six-bowls/1.0.0';
export const phaseBowlAssetId = 'signals.bowl-short.1';
export const phaseMarkers = [0, 120000, 420000, 570000, 720000, 840000] as const;
export const prepGuidance = ['guided', 'familiar', 'independent'] as const;
export const journeyGuidance = ['guided', 'familiar', 'off'] as const;
export const affirmationModes = ['collection', 'silent', 'personal'] as const;

export interface IndependentOptions {
    readonly breath: Breath;
    readonly prepGuidance: typeof prepGuidance[number];
    readonly journeyGuidance: typeof journeyGuidance[number];
    readonly affirmationMode: typeof affirmationModes[number];
    readonly register?: 'plain' | 'poetic';
    readonly prepSignals: boolean;
    readonly softFelt: boolean;
    readonly privateHum: boolean;
}
export type Collection = AuthoredLaunch['collection'];
const priorBlockedCueIds: ReadonlySet<string> = new Set(['ls.warmth-returns.10.0', 'ls.warmth-returns.10.134']);
const markerIds = ['ecb', 'breathing', 'tuning', 'rebal', 'affirmation', 'entry'] as const;
const shiftedOnsets: Readonly<Record<string, number>> = {
    'ecb-guide': 6000, 'space-guide': 576000, 'entry-guide-reservation': 846000,
};
export const affirmationIds = {
    'focus-practice': 'bbw.affirmation.focus-practice/1.0.0',
    'living-substrate': 'bbw.affirmation.living-substrate/1.0.0',
} as const;

export function independentDefaults(breath: Breath, collection: Collection): IndependentOptions {
    return { breath, prepGuidance: 'independent', journeyGuidance: 'off', affirmationMode: 'silent',
        prepSignals: false, softFelt: false, privateHum: false, ...(collection === 'living-substrate' ? { register: 'plain' } : {}) };
}

export function validateIndependent(options: IndependentOptions, collection: Collection) {
    if (!options || typeof options !== 'object' ||
        !['natural', '5-5', '4-4-6', '4-7-8'].includes(options.breath) ||
        !prepGuidance.includes(options.prepGuidance) || !journeyGuidance.includes(options.journeyGuidance) ||
        !affirmationModes.includes(options.affirmationMode) ||
        typeof options.prepSignals !== 'boolean' || typeof options.softFelt !== 'boolean' || typeof options.privateHum !== 'boolean' ||
        (options.breath === 'natural' && options.softFelt) ||
        (collection === 'focus-practice' ? options.register !== undefined : !options.register || !['plain', 'poetic'].includes(options.register)))
        throw new Error('Invalid independent preparation selection.');
    const { breath, prepGuidance: prep, journeyGuidance: journey, affirmationMode, register, prepSignals, softFelt, privateHum } = options;
    const checked: IndependentOptions = { breath, prepGuidance: prep, journeyGuidance: journey, affirmationMode, prepSignals, softFelt, privateHum,
        ...(register ? { register } : {}) };
    if (canonicalJson(checked) !== canonicalJson(options)) throw new Error('Unknown independent preparation field.');
    return checked;
}

// This signed legacy variant supplies the complete reservation vocabulary. It never determines the new voice or marker selection.
export function independentBase(options: IndependentOptions): TimingOptions {
    return { breath: options.breath, guidance: 'guided', intent: 'neutral', chime: true, note: true,
        ...(options.register ? { register: options.register } : {}) };
}

export function voiceRole(reservation: Reservation, rate: AuthoredScore['rate']) {
    if (reservation.id === 'affirmation-guide') return 'affirmation';
    return reservation.start_frame < 900 * rate ? 'preparation' : 'journey';
}

export function projectIndependent(launch: AuthoredLaunch, score: AuthoredScore, input: IndependentOptions,
    version: SupplementalVersion = supplementalScoreVersion): AuthoredScore {
    const options = validateIndependent(input, launch.collection);
    if (optionKey(launch.options) !== optionKey(independentBase(options)) || score.rate !== launch.rate ||
        score.id !== launch.templateId || score.program_sha256 !== launch.programSha256)
        throw new Error('Independent preparation does not match its signed base.');
    const at = (ms: number) => sampleFrame(ms, score.rate);
    const markers = phaseMarkers.map((ms, i): Reservation => ({
        id: 'prep-phase-bowl.' + markerIds[i], bus: 'bowl', start_frame: at(ms), end_frame: at(ms + 6000),
    }));
    const reservations = score.reservations.flatMap(reservation => {
        if (reservation.bus === 'breath_clock') return [reservation];
        if (reservation.bus === 'note') return options.softFelt ? [reservation] : [];
        if (reservation.bus !== 'voice') return [];
        const role = voiceRole(reservation, score.rate);
        if (role === 'affirmation' && options.affirmationMode !== 'collection') return [];
        if (role === 'preparation' && options.prepGuidance === 'independent') return [];
        if (role === 'journey' && (options.journeyGuidance === 'off' ||
            (version === priorSupplementalScoreVersion && priorBlockedCueIds.has(reservation.id)))) return [];
        const shift = shiftedOnsets[reservation.id];
        return [shift === undefined ? reservation : { ...reservation, start_frame: at(shift) }];
    });
    const audio = [...reservations.filter(r => r.bus !== 'breath_clock'), ...markers]
        .sort((a, b) => a.start_frame - b.start_frame);
    for (const [i, r] of audio.entries()) {
        if (r.start_frame >= r.end_frame || (i > 0 && r.start_frame < audio[i - 1].end_frame) ||
            !score.stages.some(stage => !stage.quiet && stage.start_frame <= r.start_frame && r.end_frame <= stage.end_frame))
            throw new Error('Independent reservation conflict: ' + r.id);
    }
    const result = options.prepSignals ? [...reservations, ...markers] : reservations;
    if (result.length > 160) throw new Error('Independent reservation budget exceeded.');
    return { ...score, reservations: result.sort((a, b) => a.start_frame - b.start_frame || (a.id < b.id ? -1 : Number(a.id > b.id))) };
}

export interface IndependentLaunch {
    readonly schema: typeof independentLaunchVersion;
    readonly scoreVersion: SupplementalVersion;
    readonly markerProfile: typeof markerProfile;
    readonly baseTransportSha256: string;
    readonly supplementalSha256: string;
    readonly options: IndependentOptions;
}

export async function bindIndependent(launch: AuthoredLaunch, score: AuthoredScore, input: IndependentOptions,
    digest: DigestProgram = digestText, version: SupplementalVersion = supplementalScoreVersion) {
    const options = validateIndependent(input, launch.collection);
    const projected = projectIndependent(launch, score, options, version);
    const identity = {
        schema: independentLaunchVersion, scoreVersion: version, markerProfile,
        baseTransportSha256: launch.transportSha256, options,
    } as const;
    const descriptor: IndependentLaunch = { ...identity, supplementalSha256: await digest(canonicalJson({
        ...identity, programSha256: launch.programSha256, rate: launch.rate, reservations: projected.reservations,
    })) };
    return { descriptor, score: projected };
}

export async function verifyIndependent(launch: AuthoredLaunch, score: AuthoredScore, provided: IndependentLaunch, digest: DigestProgram = digestText) {
    if (provided.scoreVersion !== supplementalScoreVersion && provided.scoreVersion !== priorSupplementalScoreVersion)
        throw new Error('Unsupported independent supplemental score version.');
    const accepted = await bindIndependent(launch, score, provided.options, digest, provided.scoreVersion);
    if (canonicalJson(provided) !== canonicalJson(accepted.descriptor)) throw new Error('Unverified independent supplemental score.');
    return accepted.score;
}
