import type { AuthoredRequest } from '../../audio/acoustic/r21/authored/protocol';
import { independentMix } from '../../audio/acoustic/r21/authored/mix-config';
import { canonicalJson } from '../../audio/acoustic/r21/authored/contract';
import type { Breath, TimingOptions } from '../../audio/acoustic/r21/authored/contract';
import { integratedPreviewAvailable, integratedPreviewBuild } from '../../audio/acoustic/r21/feature';
import { getProgram } from '../../audio/acoustic/r21/registry';
import catalog from 'virtual:focus-catalog-data';

export const focusRelease = '3.0.0';
type Gate = 'core' | 'reflection' | 'imagery' | 'symbolic';
export type FocusFlags = Readonly<Record<Gate, boolean>>;
export interface FocusSetup {
    readonly priorComfort: boolean;
    readonly consent: boolean;
    readonly breathHoldOptIn: boolean;
    readonly observation: 'room' | 'imagery';
    readonly sharedPreparationVoice: boolean;
}
export interface FocusEntry {
    readonly id: string;
    readonly version: string;
    readonly title: string;
    readonly purpose: string;
    readonly durationMs: number;
    readonly route: readonly number[];
    readonly audience: string;
    readonly sourceClaimIds: readonly string[];
    readonly gate: Gate;
    readonly consent: { readonly required_on_each_launch: boolean; readonly text: string | null };
    readonly prerequisites: readonly string[];
    readonly defaultBreath: Breath;
    readonly defaultGuidance: TimingOptions['guidance'];
    readonly breathModes: readonly Breath[];
    readonly guidance: readonly TimingOptions['guidance'][];
}
function freezeEntries(entries: FocusEntry[]): readonly FocusEntry[] {
    return Object.freeze(entries.map(entry => Object.freeze({
        ...entry, route: Object.freeze(entry.route), sourceClaimIds: Object.freeze(entry.sourceClaimIds),
        prerequisites: Object.freeze(entry.prerequisites), breathModes: Object.freeze(entry.breathModes),
        guidance: Object.freeze(entry.guidance), consent: Object.freeze(entry.consent),
    })));
}
export const focusEntries = /* @__PURE__ */ freezeEntries(catalog.entries as FocusEntry[]);

export function focusFlags(enabledBuild: boolean, tracks = ''): FocusFlags {
    const requested = tracks.split(',').map(track => track.trim());
    return {
        core: enabledBuild && requested.includes('core'),
        reflection: enabledBuild && requested.includes('reflection'),
        imagery: enabledBuild && requested.includes('imagery'),
        symbolic: enabledBuild && requested.includes('symbolic'),
    };
}
export const localFocusFlags = /* @__PURE__ */ focusFlags(integratedPreviewAvailable,
    integratedPreviewBuild ? (import.meta.env.VITE_FOCUS_TRACKS ?? 'core') : '');
export function discoverFocus(flags: FocusFlags) { return focusEntries.filter(entry => flags[entry.gate]); }
export const usesBreathHold = (breath: Breath) => breath === '4-4-6' || breath === '4-7-8';

export function permitFocus(request: AuthoredRequest, flags = localFocusFlags) {
    const entry = focusEntries.find(item => item.id === request.templateId);
    const program = getProgram(request.templateId);
    const setup = request.focus;
    if (!entry || !flags[entry.gate] || !program || program.collection !== 'focus-practice' ||
        program.templateVersion !== entry.version || program.title !== entry.title || program.durationMs !== entry.durationMs)
        throw new Error('This Focus Practice journey is unavailable in this preview.');
    if (!setup || (entry.consent.required_on_each_launch && (setup.consent !== true || setup.priorComfort !== true)))
        throw new Error('Confirm the introduction and consent for this launch before starting.');
    if (!entry.breathModes.includes(request.options.breath) || !entry.guidance.includes(request.options.guidance) ||
        (usesBreathHold(request.options.breath) && setup.breathHoldOptIn !== true))
        throw new Error('Choose the preparation rhythm and confirm any breath hold before starting.');
    if (request.independent !== undefined) {
        if (!['room', 'imagery'].includes(setup.observation) || setup.sharedPreparationVoice !== false ||
            !request.mix || canonicalJson(request.mix) !== canonicalJson(independentMix(request.independent, request.mix.levels)) || request.recordEvaluation)
            throw new Error('Invalid independent Focus Practice selection.');
        return entry;
    }
    if (!['room', 'imagery'].includes(setup.observation) || typeof setup.sharedPreparationVoice !== 'boolean' ||
        request.mix?.mode !== 'preparation' || request.mix.playbackProfile !== undefined ||
        request.mix.sharedPreparationVoice !== setup.sharedPreparationVoice || request.recordEvaluation)
        throw new Error('Invalid Focus Practice preparation selection.');
    return entry;
}
