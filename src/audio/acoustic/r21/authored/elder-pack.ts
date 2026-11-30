import { narrationManifestByteLimit } from '../sha256';
import { fitsReservation, sampleFrame, type AuthoredLaunch, type AuthoredScore, type Reservation } from './contract';
import { voiceRole, supplementalScoreVersion, type IndependentLaunch } from './independent';
import { elderRevisedPreview, finalRevisedBinding, revisedVoiceSlots, type RevisedLaunch } from './revised';

declare const __ELDER_PREVIEW_PIN__: string;
declare const __ELDER_COMBINED_PREVIEW__: boolean;
export const elderCombinedPreview = typeof __ELDER_COMBINED_PREVIEW__ === 'boolean' && __ELDER_COMBINED_PREVIEW__;
const pin = typeof __ELDER_PREVIEW_PIN__ === 'string' ? __ELDER_PREVIEW_PIN__ : '';
const hex = /^[a-f0-9]{64}$/;
export const elderPreviewAvailable = hex.test(pin);
const focusPack = { schema: 'bbw.authored-narration-pack/2.1.0', collection: 'focus-practice',
    packId: 'bbw.focus-practice.elder.preview', packVersion: '1.0.0', recordings: 66 } as const;
const combinedPack = { schema: 'bbw.authored-narration-pack/2.2.0', collection: 'combined',
    packId: 'bbw.authored-collections.elder.preview', packVersion: '2.0.0', recordings: 120 } as const;
const revisedPack = { schema: 'bbw.authored-narration-pack/2.3.0', collection: 'combined',
    packId: 'bbw.authored-collections.elder.preview', packVersion: '3.0.0', recordings: 139 } as const;
const activePack = elderRevisedPreview ? revisedPack : elderCombinedPreview ? combinedPack : focusPack;
export const elderEdition = {
    packId: activePack.packId,
    packVersion: activePack.packVersion,
    narratorIdentity: 'bbw.narrator.journey-narrator/1.0.0',
    voiceId: 'GDQwflxdRMKzuYNo6jQB',
    masteringVersion: 'bbw.elder-master.quiet-dynamics/1.0.0',
    playbackProfile: 'bbw.elder-preview.duck-intervals/1.0.0',
    manifestSha256: pin,
} as const;
export const elderVoiceDefault = elderCombinedPreview ? .40 : .38;

type NativeSpan = readonly [number, number];
interface ElderNative {
    decodedFrames: number;
    channels: number;
    audibleStart: number;
    audibleEnd: number;
    speechIntervals: NativeSpan[];
    effectTailFrames: number;
    duckRecoveryFrames: number;
}
interface Asset {
    file: string;
    sha256: string;
    encodedBytes: number;
    sourceTake: string;
    originalSha256?: string;
    providerPromptSha256?: string;
    native: Record<44100 | 48000, ElderNative>;
}
interface Binding {
    recordingKey: string;
    role: string;
    form: string;
    native: Record<44100 | 48000, NativeSpan>;
}
interface Pack {
    schema: string;
    collection: string;
    id: string;
    version: string;
    narratorIdentity: string;
    voiceId: string;
    model: string;
    masteringVersion: string;
    playbackProfile: string;
    permission: string;
    distributionApproved: boolean;
    assets: Record<string, Asset>;
    bindings: Record<string, Binding>;
    supplemental?: { version: typeof finalRevisedBinding; bindings: Record<string, Binding> };
    supplementalSourceIndexSha256?: string;
}
export interface ElderRequest {
    launch: AuthoredLaunch;
    independent: IndependentLaunch;
    revised?: { score: AuthoredScore; descriptor: RevisedLaunch };
}
export interface ElderTransfer {
    reservationId: string;
    recordingKey: string;
    left: Float32Array;
}
export interface ElderPayload {
    manifest: string;
    assets: ElderTransfer[];
}
export interface ElderClip extends ElderTransfer {
    reservation: Reservation;
    speechIntervals: NativeSpan[];
}

const frames = (value: number) => Number.isSafeInteger(value) && value >= 0;
const maximumBytes = 5 * 1024 * 1024;
type HashText = (text: string) => string | Promise<string>;
export async function authorizeElderManifest(raw: string, expectedSha256: string, digest: HashText) {
    if (!hex.test(expectedSha256) || typeof raw !== 'string' || !raw.length || raw.length > narrationManifestByteLimit ||
        /[^\x09\x0a\x0d\x20-\x7e]/.test(raw) || await digest(raw) !== expectedSha256) return;
    let p: Pack;
    try { p = JSON.parse(raw); } catch { return; }
    const edition = p?.schema === revisedPack.schema ? revisedPack : p?.schema === combinedPack.schema ? combinedPack : focusPack;
    if (!p || p.schema !== edition.schema || p.collection !== edition.collection ||
        p.id !== edition.packId || p.version !== edition.packVersion || p.narratorIdentity !== elderEdition.narratorIdentity ||
        p.voiceId !== elderEdition.voiceId || p.model !== 'eleven_v4' || p.masteringVersion !== elderEdition.masteringVersion ||
        p.playbackProfile !== elderEdition.playbackProfile || p.permission !== 'approved-for-local-delivery' || p.distributionApproved !== false ||
        !p.assets || !p.bindings || Object.keys(p.assets).length !== edition.recordings) return;
    if (edition === revisedPack && (p.supplemental?.version !== finalRevisedBinding ||
        !p.supplemental.bindings || Object.keys(p.supplemental.bindings).length !== 19 ||
        !hex.test(p.supplementalSourceIndexSha256 ?? ''))) return;
    return p;
}

export function resolveElderSlots(pack: Pack, score: AuthoredScore, { launch, independent, revised }: ElderRequest) {
    const isCombined = pack.collection === 'combined';
    if (!isCombined && launch.collection !== focusPack.collection) throw new Error('Elder playback requires the verified Focus score.');
    if (independent.scoreVersion !== supplementalScoreVersion || launch.templateId !== score.id || launch.rate !== score.rate)
        throw new Error('Elder playback requires the verified collection score.');
    const options = independent.options;
    function resolve(reservation: Reservation, binding: Binding | undefined, role: string, form: string, offset = 0) {
        const asset = binding && pack.assets[binding.recordingKey];
        const native = asset?.native?.[score.rate];
        const endpoints = binding?.native?.[score.rate];
        const keyPattern = Object.values(revisedVoiceSlots).some(slot => slot === role)
            ? /^bbw\.elder\.preparation\.v1\.[a-f0-9]{24}$/ : /^bbw\.elder\.authorship\.v[23]\.[a-f0-9]{20}$/;
        if (!binding || !asset || !native || !endpoints || binding.role !== role || binding.form !== form ||
            endpoints[0] + offset !== reservation.start_frame || endpoints[1] + offset !== reservation.end_frame ||
            !keyPattern.test(binding.recordingKey) ||
            asset.file !== binding.recordingKey + '.flac' || !hex.test(asset.sha256) || !frames(asset.encodedBytes) ||
            (isCombined && (!asset.sourceTake || !hex.test(asset.originalSha256 ?? '') || !hex.test(asset.providerPromptSha256 ?? ''))) ||
            !asset.encodedBytes || asset.encodedBytes > maximumBytes || native.channels !== 1 ||
            ![native.decodedFrames, native.audibleStart, native.audibleEnd].every(frames) || native.effectTailFrames !== 0 ||
            native.duckRecoveryFrames !== sampleFrame(650, score.rate) || !Array.isArray(native.speechIntervals) ||
            native.speechIntervals.length !== (role === 'affirmation' ? 6 : 1) ||
            native.audibleStart !== native.speechIntervals[0]?.[0] || native.audibleEnd !== native.speechIntervals.at(-1)?.[1] ||
            native.speechIntervals.some(([a, b], i, spans) => !frames(a) || !frames(b) || a >= b || b > native.decodedFrames ||
                (i > 0 && spans[i - 1][1] >= a)) ||
            !fitsReservation(reservation, reservation.start_frame, Math.max(native.decodedFrames, native.audibleEnd + native.duckRecoveryFrames), 0))
            throw new Error('Invalid Elder reservation or asset identity.');
        return { reservation, recordingKey: binding.recordingKey, asset, native };
    }
    const slots = score.reservations.flatMap(reservation => {
        if (reservation.bus !== 'voice') return [];
        const role = voiceRole(reservation, score.rate);
        const breath = role === 'preparation' ? options.breath : '*';
        const form = role === 'preparation' ? options.prepGuidance : role === 'affirmation' ? 'collection' :
            options.journeyGuidance === 'guided' && options.register === 'poetic' ? 'poetic' : options.journeyGuidance;
        return [resolve(reservation, pack.bindings[[score.id, breath, form, reservation.id].join('|')], role, form)];
    });
    if (!revised || pack.schema !== revisedPack.schema) return slots;
    if (!pack.supplemental || revised.descriptor.bindings !== finalRevisedBinding ||
        revised.score.id !== score.id || revised.score.rate !== score.rate)
        throw new Error('Supplemental Elder playback requires the verified revised score.');
    for (const reservation of revised.score.reservations) {
        if (reservation.bus !== 'voice') continue;
        const id = reservation.id;
        const form = id === revisedVoiceSlots.welcome ? score.id : id === revisedVoiceSlots.overview ? '*' :
            id === revisedVoiceSlots.release ? options.prepGuidance : id === revisedVoiceSlots.breath ? options.breath : undefined;
        if (form) {
            const offset = id === revisedVoiceSlots.welcome || id === revisedVoiceSlots.overview ? 0 : revised.descriptor.offset;
            slots.push(resolve(reservation, pack.supplemental.bindings[id+'|'+form], id, form, offset));
        }
    }
    return slots;
}

function validVoicePcm(pcm: Float32Array, native: ElderNative) {
    return pcm instanceof Float32Array && pcm.length === native.decodedFrames &&
        pcm.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .1800001);
}

export async function verifyElderTransfer(payload: ElderPayload, score: AuthoredScore, request: ElderRequest, digest: HashText): Promise<ElderClip[]> {
    const pack = await authorizeElderManifest(payload.manifest, pin, digest);
    if (pack?.schema !== activePack.schema || !Array.isArray(payload.assets)) throw new Error('Untrusted Elder playback pack.');
    const slots = resolveElderSlots(pack, score, request);
    if (payload.assets.length > slots.length) throw new Error('Unexpected Elder transfer count.');
    const received = new Set<string>();
    return payload.assets.map(clip => {
        const slot = slots.find(s => s.reservation.id === clip.reservationId);
        if (!slot || received.has(clip.reservationId) || clip.recordingKey !== slot.recordingKey || !validVoicePcm(clip.left, slot.native))
            throw new Error('Invalid Elder audio transfer.');
        received.add(clip.reservationId);
        return { ...clip, reservation: slot.reservation, speechIntervals: slot.native.speechIntervals };
    });
}

export async function preloadElder(context: BaseAudioContext, score: AuthoredScore, request: ElderRequest, signal: AbortSignal,
    progress: (payload: ElderPayload, expected: string[]) => void, installed?: {
        read: (file: string) => Promise<Response | undefined>;
        unavailable: (file: string, corrupt: boolean) => Promise<void>;
    }) {
    const folder = new URL(import.meta.env.BASE_URL + 'elder-preview/' + activePack.packVersion + '/', globalThis.location.origin);
    const hash = async (data: BufferSource) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
        .map(byte => byte.toString(16).padStart(2, '0')).join('');
    const textHash: HashText = text => hash(new TextEncoder().encode(text));
    const get = (file: string) => installed ? installed.read(file) : fetch(new URL(file, folder), { signal });
    const recordUnavailable = (file: string, corrupt: boolean) =>
        !signal.aborted ? installed?.unavailable(file, corrupt) : undefined;
    const response = await get('manifest.json');
    if (!response?.ok) {
        await recordUnavailable('manifest.json', false);
        throw new Error('Elder manifest is unavailable.');
    }
    const manifest = await response.text();
    const pack = await authorizeElderManifest(manifest, pin, textHash);
    if (pack?.schema !== activePack.schema) {
        await recordUnavailable('manifest.json', true);
        throw new Error('Untrusted Elder playback pack.');
    }
    const slots = resolveElderSlots(pack, score, request);
    const loading = new Map<string, Promise<Float32Array>>();
    function fetchAsset(asset: Asset, native: ElderNative) {
        const old = loading.get(asset.file);
        if (old) return old;
        const task = (async () => {
            const r = await get(asset.file);
            if (!r?.ok) {
                await recordUnavailable(asset.file, false);
                throw new Error('Elder audio is unavailable.');
            }
            const encoded = await r.arrayBuffer();
            signal.throwIfAborted();
            if (encoded.byteLength !== asset.encodedBytes || await hash(encoded) !== asset.sha256) {
                await recordUnavailable(asset.file, true);
                throw new Error('Corrupt Elder audio.');
            }
            const decoded = await context.decodeAudioData(encoded);
            if (signal.aborted || decoded.sampleRate !== score.rate || decoded.numberOfChannels !== native.channels ||
                !validVoicePcm(decoded.getChannelData(0), native)) throw new Error('Unexpected Elder decode.');
            return decoded.getChannelData(0);
        })();
        loading.set(asset.file, task);
        return task;
    }
    const payload: ElderPayload = { manifest, assets: [] };
    if (signal.aborted) return;
    progress(payload, slots.map(slot => slot.recordingKey));
    await Promise.allSettled(slots.map(async ({ reservation, recordingKey, asset, native }) => {
        const left = await fetchAsset(asset, native);
        if (!signal.aborted) payload.assets.push({ reservationId: reservation.id, recordingKey, left: left.slice() });
    }));
}
