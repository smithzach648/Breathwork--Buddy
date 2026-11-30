import { beforeEach, describe, expect, it } from 'vitest';
import { independentDefaults } from '../audio/acoustic/r21/authored/independent';
import { readAuthoredSetup, rememberAuthoredSetup } from '../features/focus-practice/setup-preference';
import { readLibrary, saveLibrary } from '../features/library/catalog';

describe('integrated journey preferences', () => {
    beforeEach(() => localStorage.clear());

    it('keeps setup choices separate by journey and leaves the explicit Arrival key independent', () => {
        const options = { ...independentDefaults('5-5', 'living-substrate'), register: 'poetic' as const,
            prepGuidance: 'familiar' as const, affirmationMode: 'personal' as const };
        const setup = { options, revised: true, elder: false, arrival: 'silent' as const };
        rememberAuthoredSetup(localStorage, 'living-substrate.warmth-returns', setup);
        expect(readAuthoredSetup(localStorage, 'living-substrate.warmth-returns', 'living-substrate')).toEqual({
            options, revised: true, elder: false,
        });
        expect(readAuthoredSetup(localStorage, 'living-substrate.stillpoint', 'living-substrate')).toBeUndefined();
        expect(readAuthoredSetup(localStorage, 'living-substrate.warmth-returns', 'focus-practice')).toBeUndefined();
    });

    it('rejects unrecognized fields in a restored setup including private text', () => {
        const options = { ...independentDefaults('natural', 'focus-practice'), personalText: 'private fixture' };
        localStorage.setItem('breathward.authored-setup/1/settle-into-support', JSON.stringify({ options, revised: true, elder: true }));
        expect(readAuthoredSetup(localStorage, 'settle-into-support', 'focus-practice')).toBeUndefined();
    });

    it('keeps ordinary and authored favorites on the original key', () => {
        const saved = { favorites: ['box', 'journey-foundation', 'authored:living-substrate.warmth-returns'], last: 'box' };
        saveLibrary(saved);
        expect(readLibrary()).toEqual(saved);
    });
});
