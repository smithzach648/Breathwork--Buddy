import { assetUrl, resolveAsset } from '../../../catalog';
import { scheduleSoftNote } from '../../../../meditation-suite/instrument';
import { softNoteHz } from '../../../../meditation-suite/tones';
import { APPROVED_NARRATION } from '../../../../meditation-suite/voice-assets';
import { type AuthoredScore } from './contract';
import { availableMixSlots, limitAsset, validDecodedAsset, type DecodedAsset, type PreparedMix } from './orchestration';
import { orchestrationVersion, type MixSelection } from './mix-config';
import { audibleEntry, envelopeNarration, gentleMargins, shapeAuditionEntry } from './narration';

export async function preloadAuthoredMix(context: AudioContext, score: AuthoredScore, selection: MixSelection, signal?: AbortSignal) {
    const entries = [...new Map(availableMixSlots(score, selection).map(({ asset }) => [asset.id, asset])).values()];
    const available = new Map<string, DecodedAsset>();
    const loading = new AbortController();
    let finishWaiting: () => void;
    const cutoff = new Promise<void>(resolve => { finishWaiting = resolve; });
    const abort = () => {
        loading.abort();
        finishWaiting();
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 3000);
    const tasks = entries.map(async entry => {
        try {
            if (loading.signal.aborted) return;
            let buffer: AudioBuffer;
            if (entry.bus === 'note') {
                const phase = entry.id === 'felt.hold-in' ? 'hold-in' : entry.id === 'felt.exhale' ? 'exhale' : 'inhale';
                const offline = new OfflineAudioContext(1, entry.decodedFrames[score.rate], score.rate);
                scheduleSoftNote(offline, offline.destination, softNoteHz(phase, 0, 4), 0, phase === 'hold-in', 'felt', .42);
                buffer = await offline.startRendering();
            } else {
                const asset = resolveAsset(entry.id);
                if (!asset || !entry.approved || (entry.bus === 'voice' && APPROVED_NARRATION[entry.id]?.sha256 !== entry.sha256))
                    return;
                const response = await fetch(assetUrl(asset), { signal: loading.signal });
                if (!response.ok || loading.signal.aborted) return;
                const data = await response.arrayBuffer();
                if (data.byteLength > 4 * 1024 * 1024) return;
                const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
                if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== entry.sha256 ||
                    loading.signal.aborted) return;
                buffer = await context.decodeAudioData(data);
            }
            if (loading.signal.aborted || buffer.sampleRate !== score.rate || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 2) return;
            const prepared = limitAsset(entry.id, buffer.getChannelData(0).slice(),
                buffer.numberOfChannels === 2 ? buffer.getChannelData(1).slice() : undefined);
            if (!validDecodedAsset(prepared, score.rate)) return;
            if (!selection.playbackProfile) {
                available.set(entry.id, prepared);
                return;
            }
            const { leading, trailing } = gentleMargins(score.rate);
            const withMargins = (channel: Float32Array) => {
                const padded = new Float32Array(leading + channel.length + trailing);
                if (selection.playbackProfile === audibleEntry.id) {
                    if (entry.id !== audibleEntry.assetId) throw new Error('Unexpected narration reference.');
                    shapeAuditionEntry(channel, score.rate);
                }
                padded.set(channel, leading);
                envelopeNarration(padded, leading, trailing);
                return padded;
            };
            available.set(entry.id, { id: entry.id, left: withMargins(prepared.left),
                ...(prepared.right ? { right: withMargins(prepared.right) } : {}) });
        } catch {
            // An optional sound can disappear or fail to decode. Keep the scored reservation quiet.
        }
    });
    await Promise.race([Promise.all(tasks), cutoff]);
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    const assets = entries.flatMap(entry => available.get(entry.id) ?? []);
    const missing = entries.filter(entry => !available.has(entry.id)).map(entry => entry.id);
    return { mix: { version: orchestrationVersion, selection, assets } satisfies PreparedMix, missing };
}
