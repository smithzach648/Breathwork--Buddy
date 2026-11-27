import workletUrl from './worklet.ts?worker&url';
import launch44 from './vendor/runtime/focus-21-44100.launch.json';
import launch48 from './vendor/runtime/focus-21-48000.launch.json';
import transport44 from './vendor/runtime/focus-21-44100.transport.json';
import transport48 from './vendor/runtime/focus-21-48000.transport.json';
import { defaultPreviewProgram, getProgramRate, type AcousticRate } from './registry';

export { workletUrl };
export const loadAuthoredAssets = () => import('./authored/assets');
const reference = {
    44100: { launch: launch44, transport: transport44 },
    48000: { launch: launch48, transport: transport48 },
};

export async function loadSealedAsset(id: string, rate: AcousticRate) {
    const record = getProgramRate(id, rate);
    if (!record) throw new Error('This acoustic program is unavailable.');
    if (id === defaultPreviewProgram) {
        const { launch, transport } = reference[rate];
        if (transport.fs !== rate || transport.total_frames !== record.frames || transport.schema !== record.transportSchema)
            throw new Error('The sealed transport does not match the playback clock.');
        return launch;
    }
    const { default: launches } = rate === 44100
        ? await import('./registry/launches-44100.json')
        : await import('./registry/launches-48000.json');
    const launch = (launches as Record<string, unknown>)[record.programSha256];
    if (!launch) throw new Error('The sealed acoustic asset is missing.');
    return launch;
}
