import { verifyLaunch, type DigestProgram } from './vendor/runtime/checked_renderer.mjs';
import { defaultPreviewProgram, focus21Seconds, getProgramRate, type AcousticRate } from './registry';

export const previewSeconds = focus21Seconds;
export const processorName = 'breathward-integrated-acoustic-r21';

export function supportedRate(rate: number): rate is AcousticRate {
    return rate === 44100 || rate === 48000;
}

export async function verifySealedLaunch(raw: unknown, rate: number, digest?: DigestProgram, id = defaultPreviewProgram) {
    if (!supportedRate(rate))
        throw new Error('This preview requires a 44.1 or 48 kHz audio output.');
    const pin = getProgramRate(id, rate);
    if (!pin) throw new Error('This acoustic program is unavailable.');
    const verified = await verifyLaunch(raw, pin.programSha256, digest);
    if (verified.fs !== rate || verified.frames !== pin.frames)
        throw new Error('The sealed playback clock does not match the audio output.');
    if (verified.program.schema !== pin.programSchema || verified.program.seed_u32 !== pin.seed)
        throw new Error('The sealed synthesis identity does not match the program registry.');
    return verified;
}
