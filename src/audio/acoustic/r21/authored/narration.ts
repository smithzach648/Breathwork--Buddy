import { fitsReservation, type Interval, type TimingOptions } from './contract';
import type { AcousticRate } from '../registry';

export const narrator = /* @__PURE__ */ Object.freeze({
    identity: 'bbw.narrator.journey-narrator/1.0.0', provider: 'elevenlabs', displayName: 'Journey Narrator',
    voiceId: null, binding: 'unresolved',
} as const);
export const gentleProfile = /* @__PURE__ */ Object.freeze({
    id: 'bbw.narration-playback.gentle/1.0.0', onsetMs: 200, releaseMs: 350, duckReleaseMs: 650, suggestedLevel: .55,
} as const);

// Measured boundaries in the approved Marshall face cue. This treatment is for that fixture only.
export const audibleEntry = /* @__PURE__ */ Object.freeze({
    id: 'bbw.narration-playback.audible-entry/1.0.0', assetId: 'suite.body.face.v2', floor: .68,
    entranceStartMs: 45, entranceEndMs: 135, keyStartMs: 50, releaseStartMs: 5240,
} as const);
export type AuditionProfile = typeof gentleProfile.id | typeof audibleEntry.id;

export function shapeAuditionEntry(channel: Float32Array, rate: AcousticRate) {
    const first = frames(audibleEntry.entranceStartMs, rate);
    const unity = frames(audibleEntry.entranceEndMs, rate);
    const release = frames(audibleEntry.releaseStartMs, rate);
    const tail = channel.length - 1 - release;
    if (tail < 1) throw new Error('The reference release is unavailable.');
    const floor = audibleEntry.floor;
    for (let i = 0; i < unity; i++) {
        const t = i <= first ? 0 : (i - first) / (unity - first);
        channel[i] *= floor + (1 - floor) * (.5 - .5 * Math.cos(Math.PI * t));
    }
    for (let i = release + 1; i < channel.length; i++) {
        channel[i] *= floor + (1 - floor) * (.5 + .5 * Math.cos(Math.PI * (i - release) / tail));
    }
}

export function auditionKey(rate: AcousticRate) {
    return { start: frames(audibleEntry.keyStartMs, rate), end: frames(audibleEntry.releaseStartMs, rate) };
}

export interface NarrationRecording {
    readonly recordingId: string;
    readonly cueId: string;
    readonly scriptVersion: string;
    readonly approvedSpokenText: string;
    readonly guidance: Exclude<TimingOptions['guidance'], 'off'>;
    readonly register?: TimingOptions['register'];
    readonly language: string;
    readonly file: string;
    readonly encodedBytes: number;
    readonly sha256: string;
    readonly native: Readonly<Record<AcousticRate, {
        decodedFrames: number; leadingFrames: number; trailingFrames: number; spokenFrames: number;
        postEffectFrames: number; duckReleaseFrames: number;
    }>>;
    readonly reservations: readonly { templateId: string; templateVersion: string; reservationId: string;
        transportSha256: string; rate: AcousticRate; interval: Interval }[];
    readonly approval: 'approved';
    readonly permission: 'approved-for-local-delivery';
    readonly fallback: { kind: 'quiet' } | { kind: 'approved-text'; text: string };
}

export interface NarrationPack {
    readonly schema: 'bbw.authored-narration-pack/1.0.0';
    readonly id: string;
    readonly version: string;
    readonly narratorIdentity: typeof narrator.identity;
    readonly voiceId: string;
    readonly synthesisModel: string;
    readonly generationSettings: Readonly<Record<string, string | number | boolean>>;
    readonly language: string;
    readonly sourceProvenance: string;
    readonly masteringVersion: string;
    readonly playbackProfile: typeof gentleProfile.id;
    readonly recordings: readonly NarrationRecording[];
}

export interface NarrationBinding {
    collection: 'focus-practice' | 'living-substrate';
    templateId: string;
    templateVersion: string;
    transportSha256: string;
    cueId: string;
    reservationId: string;
    rate: AcousticRate;
    interval: Interval;
    scriptVersion: string;
    guidance: TimingOptions['guidance'];
    register?: TimingOptions['register'];
    language: string;
}
export interface TrustedNarrationEdition {
    readonly collection: NarrationBinding['collection'];
    readonly packId: string;
    readonly packVersion: string;
    readonly manifestSha256: string;
    readonly approvedVoiceId: string;
    readonly masteringVersion: string;
}
const hex = /^[0-9a-f]{64}$/;
const frames = (ms: number, rate: number) => Math.round(ms * rate / 1000);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const nonnegative = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function eligibleNarration(pack: NarrationPack, verifiedManifestSha256: string, trust: TrustedNarrationEdition | undefined,
    query: NarrationBinding) {
    if (!pack || !Array.isArray(pack.recordings) || !trust || query.guidance === 'off' || trust.collection !== query.collection ||
        !hex.test(trust.manifestSha256) || verifiedManifestSha256 !== trust.manifestSha256 ||
        pack.schema !== 'bbw.authored-narration-pack/1.0.0' || pack.id !== trust.packId ||
        pack.version !== trust.packVersion || pack.narratorIdentity !== narrator.identity ||
        !trust.approvedVoiceId || pack.voiceId !== trust.approvedVoiceId || pack.masteringVersion !== trust.masteringVersion ||
        !pack.synthesisModel || !pack.generationSettings || !pack.sourceProvenance || pack.language !== query.language ||
        pack.playbackProfile !== gentleProfile.id) return;
    const recordings: readonly NarrationRecording[] = pack.recordings;
    const records = recordings.filter(item => item?.cueId === query.cueId &&
        item.guidance === query.guidance && item.register === query.register && item.language === query.language &&
        item.scriptVersion === query.scriptVersion);
    if (records.length !== 1) return;
    const record = records[0];
    if (!record.recordingId || typeof record.approvedSpokenText !== 'string' || !record.approvedSpokenText.trim() ||
        !hex.test(record.sha256) || !positive(record.encodedBytes) || record.encodedBytes > 5 * 1024 * 1024 ||
        !Array.isArray(record.reservations) || !['quiet', 'approved-text'].includes(record.fallback?.kind) ||
        (record.fallback.kind === 'approved-text' && !record.fallback.text?.trim()) ||
        !/^[\w.-]+\.(mp3|wav)$/.test(record.file) || record.file.includes('..') ||
        record.approval !== 'approved' || record.permission !== 'approved-for-local-delivery') return;
    const span = record.native?.[query.rate];
    if (!span || !positive(span.decodedFrames) || !positive(span.spokenFrames) ||
        !nonnegative(span.postEffectFrames) || !nonnegative(span.duckReleaseFrames) ||
        span.leadingFrames < frames(gentleProfile.onsetMs, query.rate) ||
        span.trailingFrames < frames(gentleProfile.releaseMs, query.rate) ||
        span.duckReleaseFrames > frames(gentleProfile.duckReleaseMs, query.rate) ||
        !Number.isSafeInteger(span.leadingFrames) || !Number.isSafeInteger(span.trailingFrames) ||
        span.leadingFrames + span.spokenFrames + span.trailingFrames !== span.decodedFrames ||
        !fitsReservation(query.interval, query.interval.start_frame, span.decodedFrames,
            Math.max(span.duckReleaseFrames, span.postEffectFrames))) return;
    const reservations: NarrationRecording['reservations'] = record.reservations;
    if (reservations.some(slot => slot?.templateId === query.templateId && slot.templateVersion === query.templateVersion &&
        slot.reservationId === query.reservationId && slot.rate === query.rate && slot.transportSha256 === query.transportSha256 &&
        slot.interval?.start_frame === query.interval.start_frame && slot.interval.end_frame === query.interval.end_frame)) return record;
}

export function gentleMargins(rate: AcousticRate) {
    return { leading: frames(gentleProfile.onsetMs, rate), trailing: frames(gentleProfile.releaseMs, rate) };
}

export function envelopeNarration(channel: Float32Array, leading: number, trailing: number) {
    if (!positive(leading) || !positive(trailing) || leading + trailing >= channel.length) throw new Error('Insufficient speech margins.');
    const last = channel.length - 1;
    for (let i = 0; i < leading; i++) channel[i] *= .5 - .5 * Math.cos(Math.PI * i / leading);
    for (let i = 0; i < trailing; i++) channel[last - i] *= .5 - .5 * Math.cos(Math.PI * i / trailing);
}
