import { verifyLaunch, type DigestProgram } from './vendor/runtime/checked_renderer.mjs';

export const previewSeconds = 54 * 60;
export const processorName = 'breathward-integrated-acoustic-r21';
const pins = {
    44100: '4426b0503ac36d51b95b41157c10f9e5c324773910c330f06fd78a5bd4bb26d9',
    48000: '15a3c7bdcb1777c060cede13c5d6e084ae639fa688a210474d6612c39d7a6fba',
} as const;

export function supportedRate(rate: number): rate is keyof typeof pins {
    return rate === 44100 || rate === 48000;
}

export async function verifySealedLaunch(raw: unknown, rate: number, digest?: DigestProgram) {
    if (!supportedRate(rate))
        throw new Error('This preview requires a 44.1 or 48 kHz audio output.');
    const verified = await verifyLaunch(raw, pins[rate], digest);
    if (verified.fs !== rate || verified.frames !== rate * previewSeconds)
        throw new Error('The sealed playback clock does not match the audio output.');
    return verified;
}
