import { carrierTrim } from '../../carrier-trim';
import { createRenderer } from '../kernel.mjs';
import { validateCheckpoint, type RendererCheckpoint, type VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';

// Same verification and filter history as the reference renderer, with a playback-only trim.
export function journeyRenderer(verified: VerifiedLaunch, state?: RendererCheckpoint) {
    validateCheckpoint(verified, 'integrated', state);
    return createRenderer(verified.program, 'integrated', state, carrierTrim);
}
