import { validateIndependent, type Collection, type IndependentOptions } from '../../audio/acoustic/r21/authored/independent';
import type { FocusResult } from './history';
import type { ArrivalMode } from '../../audio/acoustic/r21/authored/revised';

const prefix = 'breathward.authored-setup/1/';
export interface AuthoredSetupPreference {
    options: IndependentOptions;
    revised: boolean;
    elder: boolean;
    arrival?: ArrivalMode;
}

export function readAuthoredSetup(storage: Storage, id: string, collection: Collection): AuthoredSetupPreference | undefined {
    try {
        const value = JSON.parse(storage.getItem(prefix + id) ?? 'null');
        if (!value || typeof value.revised !== 'boolean' || typeof value.elder !== 'boolean') return;
        return { options: validateIndependent(value.options, collection), revised: value.revised, elder: value.elder };
    } catch { return; }
}

export function rememberAuthoredSetup(storage: Storage, id: string, value: AuthoredSetupPreference) {
    const { options, revised, elder } = value;
    storage.setItem(prefix + id, JSON.stringify({ options, revised, elder }));
}

export function setupFromHistory(result: FocusResult): AuthoredSetupPreference | undefined {
    if (!('independent' in result)) return;
    const revised = 'revised' in result;
    return { options: result.independent.options, revised, elder: 'elder' in result && !!result.elder,
        ...(revised ? { arrival: result.revised.options.arrival } : {}) };
}
