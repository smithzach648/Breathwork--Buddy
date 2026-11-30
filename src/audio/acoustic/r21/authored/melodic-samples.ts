import { melodicAssets, melodicPacingProfile } from './melodic-pacing';

interface Sample { sha256: string; bytes: number }
interface Bank {
    profile: typeof melodicPacingProfile;
    referenceZipSha256: string;
    samples: Record<string, Sample>;
}

const manifests = import.meta.glob('./pacing-samples/manifest.json', { eager: true, import: 'default' });
const files = import.meta.glob('./pacing-samples/felt.melodic.*.wav', { eager: true, import: 'default', query: '?url' }) as Record<string, string>;
const bank = manifests['./pacing-samples/manifest.json'] as Bank | undefined;
const sha256 = /^[a-f0-9]{64}$/;
const path = (id: string) => './pacing-samples/' + id + '.wav';
export const melodicSamplesAvailable = bank?.profile === melodicPacingProfile && sha256.test(bank.referenceZipSha256) &&
    !!bank.samples && Object.keys(bank.samples).length === melodicAssets.length &&
    melodicAssets.every(({ id }) => {
        const sample = bank.samples[id];
        return !!files[path(id)] && !!sample && sha256.test(sample.sha256) &&
            Number.isSafeInteger(sample.bytes) && sample.bytes > 0 && sample.bytes < 256 * 1024;
    });

export async function readMelodicSample(context: BaseAudioContext, id: string, signal: AbortSignal) {
    if (!melodicSamplesAvailable) return;
    const sample = bank!.samples[id];
    const response = await fetch(files[path(id)], { signal });
    if (!response.ok) return;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== sample.bytes || signal.aborted) return;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== sample.sha256 || signal.aborted) return;
    const buffer = await context.decodeAudioData(bytes);
    return buffer.numberOfChannels === 1 ? buffer : undefined;
}
