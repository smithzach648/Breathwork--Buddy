import { useState } from 'react';
import { independentDefaults, type Collection, type IndependentOptions } from '../../audio/acoustic/r21/authored/independent';
import type { Breath } from '../../audio/acoustic/r21/authored/contract';

const preferenceKey = 'breathwork-buddy.private-affirmation/1';
const preferenceSchema = 'bbw.private-affirmation/1.0.0';
export const maxPersonalWordsLength = 2000;

export function readPersonalAffirmation(storage: Storage) {
    try {
        const value: unknown = JSON.parse(storage.getItem(preferenceKey) ?? 'null');
        if (!value || typeof value !== 'object' || !('schema' in value) || value.schema !== preferenceSchema ||
            !('text' in value) || typeof value.text !== 'string' || value.text.length > maxPersonalWordsLength) return '';
        return value.text;
    } catch { return ''; }
}
export function savePersonalAffirmation(storage: Storage, text: string) {
    if (typeof text !== 'string' || text.length > maxPersonalWordsLength) throw new Error('Personal affirmation is too long.');
    storage.setItem(preferenceKey, JSON.stringify({ schema: preferenceSchema, text }));
}
export function deletePersonalAffirmation(storage: Storage) { storage.removeItem(preferenceKey); }

type Overrides = Omit<IndependentOptions, 'breath' | 'register' | 'affirmationMode' | 'prepSignals'> &
    Partial<Pick<IndependentOptions, 'affirmationMode' | 'prepSignals'>>;

export function useIndependentSetup(breath: Breath, collection: Collection, register = 'plain' as 'plain' | 'poetic',
    initial?: IndependentOptions, guidedDefaults = false) {
    const [enabled, setEnabled] = useState(false);
    const defaults: Overrides = guidedDefaults
        ? { prepGuidance: 'guided', journeyGuidance: 'guided', softFelt: true, privateHum: false }
        : { prepGuidance: 'independent', journeyGuidance: 'off', softFelt: false, privateHum: false };
    const [draft, setDraft] = useState<Overrides>(() => {
        if (!initial) return defaults;
        const { breath: _breath, register: _register, ...overrides } = initial;
        return overrides;
    });
    const guidedPrep = draft.prepGuidance !== 'independent';
    const options: IndependentOptions = {
        ...independentDefaults(breath, collection), ...draft,
        ...(collection === 'living-substrate' ? { register } : {}),
        affirmationMode: draft.affirmationMode ?? (guidedPrep ? 'collection' : 'silent'),
        prepSignals: draft.prepSignals ?? guidedPrep,
        softFelt: breath !== 'natural' && draft.softFelt,
    };
    function change(next: Partial<Overrides>) { setDraft(old => ({ ...old, ...next })); }
    return { enabled, setEnabled, options, change, reset: () => setDraft(defaults) };
}

export function IndependentPreparation({ settings, recordedNarration = false, register, onRegisterChange }: {
    settings: ReturnType<typeof useIndependentSetup>; recordedNarration?: boolean;
    register?: 'plain' | 'poetic'; onRegisterChange?: (next: 'plain' | 'poetic') => void;
}) {
    const { options, change, reset } = settings;
    const [personal, setPersonal] = useState(() => {
        try { return readPersonalAffirmation(window.localStorage); } catch { return ''; }
    });
    const [feedback, setFeedback] = useState('');
    function retain() {
        try { savePersonalAffirmation(window.localStorage, personal); setFeedback('Saved on this device.'); }
        catch { setFeedback('This device could not save your affirmation.'); }
    }
    function remove() {
        setPersonal('');
        try { deletePersonalAffirmation(window.localStorage); setFeedback('Saved affirmation removed.'); }
        catch { setFeedback('This device could not remove the saved affirmation.'); }
    }
    const planned = [options.prepGuidance !== 'independent' && 'preparation', options.journeyGuidance !== 'off' && 'journey and return',
        options.affirmationMode === 'collection' && 'collection affirmation'].filter(Boolean);
    return <fieldset>
        <legend>Independent preparation and narration</legend>
        <p>For the Resonant Field, you can imagine a circulating field or use feeling or intention to give it a form of your choosing.</p>
        <label>Preparation guidance <select value={options.prepGuidance}
            onChange={e => change({ prepGuidance: e.currentTarget.value as IndependentOptions['prepGuidance'] })}>
            <option value="guided">Guided teaching</option><option value="familiar">Familiar reminders</option>
            <option value="independent">Independent</option>
        </select></label>
        <label>Journey and return guidance <select value={options.journeyGuidance}
            onChange={e => change({ journeyGuidance: e.currentTarget.value as IndependentOptions['journeyGuidance'] })}>
            <option value="guided">Guided</option><option value="familiar">Familiar</option><option value="off">{onRegisterChange ? 'Independent' : 'Off'}</option>
        </select></label>
        {onRegisterChange && options.journeyGuidance === 'guided' && <label>Narrative register <select value={register}
            onChange={e => onRegisterChange(e.currentTarget.value as 'plain' | 'poetic')}>
            <option value="plain">Plain</option><option value="poetic">Poetic</option>
        </select><span className="muted">Plain and Poetic share the same acoustic score.</span></label>}
        <label>Affirmation <select value={options.affirmationMode}
            onChange={e => change({ affirmationMode: e.currentTarget.value as IndependentOptions['affirmationMode'] })}>
            <option value="collection">Collection recording</option><option value="silent">Silent reflection</option>
            <option value="personal">Personal words in silence</option>
        </select></label>
        {options.affirmationMode === 'personal' && <div>
            <label>Private affirmation <textarea maxLength={maxPersonalWordsLength} value={personal}
                onChange={e => { setPersonal(e.currentTarget.value); setFeedback(''); }} /></label>
            <p>Keep your words in mind before you start. Use the save button to keep them on this device.</p>
            <button type="button" disabled={!personal.trim()} onClick={retain}>Save on this device</button>{' '}
            <button type="button" onClick={remove}>Clear and delete saved words</button>
            {feedback && <p role="status">{feedback}</p>}
        </div>}
        <label><input type="checkbox" checked={options.prepSignals} onChange={e => change({ prepSignals: e.currentTarget.checked })} />
            Six preparation bowl markers</label>
        <label><input type="checkbox" checked={options.softFelt} disabled={options.breath === 'natural'}
            onChange={e => change({ softFelt: e.currentTarget.checked })} /> Soft Felt pacing notes</label>
        <label><input type="checkbox" checked={options.privateHum} onChange={e => change({ privateHum: e.currentTarget.checked })} />
            Optional private humming</label>
        <p>{planned.length ? 'Selected voice sections: ' + planned.join(', ') + (recordedNarration ? '. Missing recordings leave their reserved time quiet.' :
            '. These sections stay quiet in this setup.') :
            'No spoken sections selected.'} The marker schedule keeps the same timing with the bowls off.</p>
        <button type="button" onClick={reset}>Reset independent choices</button>
    </fieldset>;
}
