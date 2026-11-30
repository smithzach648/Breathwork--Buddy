import { fitsReservation, sampleFrame, type Interval } from './contract';
import type { AcousticRate } from '../registry';
import type { Collection } from './independent';

export const independentPackVersion = 'bbw.authored-narration-pack/2.0.0';
type Role = 'preparation' | 'affirmation' | 'journey';
type Form = 'guided' | 'familiar' | 'collection' | 'poetic';
interface NativeRecording {
    readonly decodedFrames: number;
    readonly audibleStart: number;
    readonly audibleEnd: number;
    readonly channels: 1 | 2;
    readonly effectTailFrames: number;
    readonly duckTailFrames: number;
}
interface RecordingPlacement {
    readonly templateId: string;
    readonly templateVersion: string;
    readonly supplementalSha256: string;
    readonly rate: AcousticRate;
    readonly reservationId: string;
    readonly interval: Interval;
}
interface IndependentRecording {
    readonly recordingKey: string;
    readonly recordingVersion: string;
    readonly scriptVersion: string;
    readonly role: Role;
    readonly language: string;
    readonly forms: readonly Form[];
    readonly file: string;
    readonly encodedBytes: number;
    readonly sha256: string;
    readonly permission: 'approved-for-local-delivery';
    readonly approval: 'approved';
    readonly native: Readonly<Record<AcousticRate, NativeRecording>>;
    readonly placements: readonly RecordingPlacement[];
}
interface IndependentPack {
    readonly schema: typeof independentPackVersion;
    readonly collection: Collection;
    readonly id: string;
    readonly version: string;
    readonly narratorIdentity: string;
    readonly voiceId: string;
    readonly masteringVersion: string;
    readonly playbackProfile: string;
    readonly recordings: readonly IndependentRecording[];
}

export interface SelectedEdition {
    readonly collection: Collection;
    readonly packId: string;
    readonly packVersion: string;
    readonly narratorIdentity: string;
}
export interface IndependentPackTrust extends SelectedEdition {
    readonly manifestSha256: string;
    readonly voiceId: string;
    readonly masteringVersion: string;
    readonly playbackProfile: string;
}

export interface IndependentRecordingQuery extends RecordingPlacement {
    readonly collection: Collection;
    readonly role: Role;
    readonly form: Form;
    readonly recordingKey: string;
    readonly recordingVersion: string;
    readonly scriptVersion: string;
    readonly language: string;
}
type ByteDigest = (data: Uint8Array) => Promise<string> | string;
const hex = /^[a-f0-9]{64}$/;
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
const maxBytes = 5 * 1024 * 1024;

export async function selectIndependentRecording(manifest: Uint8Array, selected: SelectedEdition | undefined,
    trusted: IndependentPackTrust | undefined, query: IndependentRecordingQuery, digest: ByteDigest) {
    if (!selected || !trusted || !manifest || manifest.byteLength < 1 || manifest.byteLength > maxBytes ||
        trusted.collection !== selected.collection || trusted.collection !== query.collection || trusted.packId !== selected.packId ||
        trusted.packVersion !== selected.packVersion || trusted.narratorIdentity !== selected.narratorIdentity ||
        !trusted.voiceId || !trusted.masteringVersion || !trusted.playbackProfile || !hex.test(trusted.manifestSha256) ||
        await digest(manifest) !== trusted.manifestSha256) return;
    let pack: IndependentPack;
    try { pack = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest)); }
    catch { return; }
    if (!pack || pack.schema !== independentPackVersion || pack.collection !== trusted.collection ||
        pack.id !== trusted.packId || pack.version !== trusted.packVersion || pack.narratorIdentity !== trusted.narratorIdentity ||
        pack.voiceId !== trusted.voiceId || pack.masteringVersion !== trusted.masteringVersion ||
        pack.playbackProfile !== trusted.playbackProfile || !Array.isArray(pack.recordings)) return;
    const matching = pack.recordings.filter(r => r?.recordingKey === query.recordingKey);
    if (matching.length !== 1) return;
    const [recording] = matching;
    if (recording.scriptVersion !== query.scriptVersion || recording.recordingVersion !== query.recordingVersion ||
        recording.role !== query.role || recording.language !== query.language || !Array.isArray(recording.forms) ||
        !recording.forms.includes(query.form) || recording.permission !== 'approved-for-local-delivery' ||
        recording.approval !== 'approved' || !integer(recording.encodedBytes) || recording.encodedBytes < 1 ||
        recording.encodedBytes > maxBytes || !hex.test(recording.sha256) || typeof recording.file !== 'string' ||
        !/^[\w.-]+\.(mp3|wav)$/.test(recording.file) || recording.file.includes('..') || !Array.isArray(recording.placements) ||
        (query.rate !== 44100 && query.rate !== 48000)) return;
    const native = recording.native?.[query.rate];
    if (!native || ![1, 2].includes(native.channels) ||
        ![native.decodedFrames, native.audibleStart, native.audibleEnd, native.effectTailFrames, native.duckTailFrames].every(integer) ||
        native.audibleStart >= native.audibleEnd || native.audibleEnd > native.decodedFrames ||
        native.duckTailFrames > sampleFrame(650, query.rate) ||
        !fitsReservation(query.interval, query.interval.start_frame, native.decodedFrames,
            Math.max(native.effectTailFrames, native.duckTailFrames))) return;
    if (recording.placements.filter((p: RecordingPlacement) => p?.templateId === query.templateId && p.templateVersion === query.templateVersion &&
        p.supplementalSha256 === query.supplementalSha256 && p.rate === query.rate && p.reservationId === query.reservationId &&
        p.interval?.start_frame === query.interval.start_frame && p.interval.end_frame === query.interval.end_frame).length !== 1) return;
    return { recording, native };
}

export async function verifyIndependentRecordingBytes(recording: IndependentRecording, native: NativeRecording,
    encoded: Uint8Array, rate: AcousticRate, decoded: { sampleRate: number; channels: readonly Float32Array[] }, digest: ByteDigest) {
    if (encoded.byteLength !== recording.encodedBytes || await digest(encoded) !== recording.sha256 ||
        decoded.sampleRate !== rate || decoded.channels.length !== native.channels) return false;
    return decoded.channels.every(ch => ch instanceof Float32Array && ch.length === native.decodedFrames &&
        ch.every(value => Number.isFinite(value) && Math.abs(value) <= .1800001));
}
