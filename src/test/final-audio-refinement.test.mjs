import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { bindIndependent, independentBase, independentDefaults } from '../audio/acoustic/r21/authored/independent';
import { bindRevised, continuousEcbPresentation, revisedPresentation, verifyRevised } from '../audio/acoustic/r21/authored/revised';
import { melodicNote, melodicPacingProfile } from '../audio/acoustic/r21/authored/melodic-pacing';
import { ArrivalPresentation } from '../audio/acoustic/r21/authored/arrival-presentation';

const sha = value => createHash('sha256').update(value).digest('hex');
async function prepare(rate, breath, softFelt = breath !== 'natural') {
    const options = { ...independentDefaults(breath, 'focus-practice'), softFelt, prepSignals: true,
        prepGuidance: 'guided', journeyGuidance: 'guided', affirmationMode: 'collection' };
    const { launch, scoreText } = compileAuthored('settle-into-support', rate, independentBase(options), 1, 1);
    const independent = await bindIndependent(launch, JSON.parse(scoreText), options, sha);
    return {
        launch, independent,
        bind: (arrival, extra = {}) => bindRevised(launch, independent.score, independent.descriptor, { arrival, bowlDb: 4, ...extra }, sha),
    };
}

it.each([44100, 48000])('versions the ECB treatment without moving historical reservations at %i Hz', async rate => {
    const configured = await prepare(rate, 'natural');
    for (const arrival of ['guided', 'silent', 'skip']) {
        const before = await configured.bind(arrival);
        const after = await configured.bind(arrival, { ecbPresentation: continuousEcbPresentation });
        expect(before.score).toEqual(after.score);
        expect(before.descriptor.presentation).toBe(revisedPresentation);
        expect(after.descriptor.presentation).toBe(continuousEcbPresentation);
        expect(before.descriptor.transportSha256).not.toBe(after.descriptor.transportSha256);
        const verify = descriptor => verifyRevised(configured.launch, configured.independent.score, configured.independent.descriptor, descriptor, sha);
        await expect(verify(before.descriptor)).resolves.toEqual(before);
        await expect(verify(after.descriptor)).resolves.toEqual(after);
        await expect(verify({ ...after.descriptor, presentation: revisedPresentation })).rejects.toThrow(/Unverified/);
    }
});

const cases = [['5-5', 20, 10, 2], ['4-4-6', 15, 14, 3], ['4-7-8', 4, 19, 3]];
it.each(cases)('compiles each %s strike against the native frame clock', async (breath, cycles, seconds, phases) => {
    for (const rate of [44100,48000]) {
        const configured = await prepare(rate, breath);
        const before = await configured.bind('guided');
        const after = await configured.bind('guided', { pacingProfile: melodicPacingProfile });
        const withoutNotes = score => score.reservations.filter(slot => slot.bus !== 'note');
        expect(withoutNotes(after.score)).toEqual(withoutNotes(before.score));
        expect(after.score.stages).toEqual(before.score.stages);
        expect(after.score.protected).toEqual(before.score.protected);
        expect(before.score.reservations.filter(slot => slot.bus === 'note')).toHaveLength(cycles * phases);
        const notes = after.score.reservations.filter(slot => slot.bus === 'note');
        expect(notes).toHaveLength(cycles * seconds);
        const clocks = new Map(after.score.reservations.filter(slot => slot.bus === 'breath_clock').map(slot => [slot.id, slot]));
        for (const [i, slot] of notes.entries()) {
            expect(slot.start_frame).toBe((310 + i) * rate);
            expect(slot.end_frame).toBe((311 + i) * rate);
            const note = melodicNote(slot.id, breath);
            const clock = clocks.get(note.phaseId);
            expect(slot.start_frame).toBe(clock.start_frame + note.index * rate);
            expect(slot.end_frame).toBeLessThanOrEqual(clock.end_frame);
            expect(note.assetId.endsWith('.onset')).toBe(note.index === 0);
        }
        expect(melodicNote(notes[0].id, breath).assetId).toBe('felt.melodic.d.onset');
        expect(melodicNote(notes.at(-1).id, breath).assetId).toBe('felt.melodic.d.count');
    }
});

it('reserves no notes for Natural or disabled audible pacing', async () => {
    for (const breath of ['natural','4-4-6']) {
        const configured = await prepare(44100, breath, false);
        const plan = await configured.bind('skip', { pacingProfile: melodicPacingProfile });
        expect(plan.score.reservations.some(slot => slot.bus === 'note')).toBe(false);
        expect(plan.score.reservations.some(slot => slot.bus === 'breath_clock')).toBe(breath !== 'natural');
    }
});

it.each([44100,48000])('returns exactly to the frozen bed at 16 seconds in Skip at %i Hz', rate => {
    const part = new ArrivalPresentation(() => { throw new Error('Skip must not allocate an Arrival renderer'); },
        0, rate, 0, undefined, continuousEcbPresentation);
    const base = (l,r) => { l.fill(.01); r.fill(-.01); };
    const length = 8;
    const left = new Float32Array(length);
    const right = left.slice();
    let raw;
    part.render(base, 16 * rate - 4, left, right, (l,r) => { raw = [l.slice(),r.slice()]; });
    expect(part.checkpoint('unused')).toBeUndefined();
    expect(part.baseFrame(16 * rate)).toBe(16 * rate);
    expect(left.slice(-4)).toEqual(raw[0].slice(-4));
    expect(right.slice(-4)).toEqual(raw[1].slice(-4));
});
