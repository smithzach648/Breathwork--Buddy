import type { AuthoredRequest } from '../../audio/acoustic/r21/authored/protocol';
import { canonicalJson } from '../../audio/acoustic/r21/authored/contract';
import { independentMix } from '../../audio/acoustic/r21/authored/mix-config';
import { elderCombinedPreview } from '../../audio/acoustic/r21/authored/elder-pack';
import { getProgram } from '../../audio/acoustic/r21/registry';
import { usesBreathHold, type FocusEntry } from '../focus-practice/catalog';
import content from 'virtual:living-substrate-content';

export const livingCatalogVersion = '3.1.0';
export const livingContent = content;
export interface LivingEntry extends FocusEntry {
    readonly reflection: string;
    readonly explanation: string;
}

export const livingEntries: readonly LivingEntry[] = /* @__PURE__ */ (function readCatalog() {
    return content.journeys.map(journey => ({
        id: journey.id, version: journey.version, title: journey.title, purpose: journey.purpose,
        durationMs: journey.duration_s * 1000, route: journey.focus_route, audience: journey.audience,
        sourceClaimIds: [], gate: 'core', consent: journey.consent, prerequisites: [],
        defaultBreath: 'natural', defaultGuidance: 'off', breathModes: ['natural','5-5','4-4-6','4-7-8'],
        guidance: ['guided','familiar','off'], reflection: journey.reflection, explanation: journey.explanation,
    }));
})();

export function permitLivingSubstrate(request: AuthoredRequest, enabled = elderCombinedPreview) {
    const entry = livingEntries.find(item => item.id === request.templateId);
    const program = getProgram(request.templateId);
    const setup = request.focus;
    if (!enabled || !entry || !program || program.collection !== 'living-substrate' ||
        program.templateVersion !== entry.version || program.title !== entry.title || program.durationMs !== entry.durationMs)
        throw new Error('This Living Substrate journey is unavailable in this preview.');
    if (!setup || (entry.consent.required_on_each_launch && setup.consent !== true))
        throw new Error('Confirm that you choose this exploration before starting.');
    if (!entry.breathModes.includes(request.options.breath) ||
        (usesBreathHold(request.options.breath) && setup.breathHoldOptIn !== true))
        throw new Error('Choose the preparation rhythm and confirm any breath hold before starting.');
    if (!request.independent || !request.mix || setup.sharedPreparationVoice !== false || request.recordEvaluation ||
        !['room', 'imagery'].includes(setup.observation) ||
        canonicalJson(request.mix) !== canonicalJson(independentMix(request.independent, request.mix.levels)))
        throw new Error('Invalid Living Substrate preparation selection.');
    return entry;
}
