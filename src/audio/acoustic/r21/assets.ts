import workletUrl from './worklet.ts?worker&url';
import launch44 from './vendor/runtime/focus-21-44100.launch.json';
import launch48 from './vendor/runtime/focus-21-48000.launch.json';
import transport44 from './vendor/runtime/focus-21-44100.transport.json';
import transport48 from './vendor/runtime/focus-21-48000.transport.json';

export { workletUrl };
export const sealedAssets = {
    44100: { launch: launch44, transport: transport44 },
    48000: { launch: launch48, transport: transport48 },
};
