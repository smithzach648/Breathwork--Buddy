import { describe, expect, it } from 'vitest';
import { getProgram, getProgramRate } from '../audio/acoustic/r21/registry';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { neutralTiming } from '../audio/acoustic/r21/authored/contract';
import { mixDefaults, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { AuthoredMix, availableMixSlots } from '../audio/acoustic/r21/authored/orchestration';
import { envelopeNarration, gentleMargins, gentleProfile, narrator, eligibleNarration } from '../audio/acoustic/r21/authored/narration';
import { discoverFocus, focusEntries, focusFlags, permitFocus } from '../features/focus-practice/catalog';
import { focusResult, FocusHistoryDatabase } from '../features/focus-practice/history';
import { AuthoredEvaluationDatabase } from '../audio/acoustic/r21/authored/result';
import { BuddyDatabase } from '../storage/database';

const enabled = focusFlags(true, 'core,reflection,imagery,symbolic');
const setup = { consent: false, priorComfort: false, breathHoldOptIn: false, observation: 'room', sharedPreparationVoice: false };
const mix = { mode: 'preparation', levels: mixDefaults, preparation: { space: 'room', tuning: 'quiet' }, notes: false,
    chimes: false, sharedPreparationVoice: false };
const launchRequest = (templateId, options = neutralTiming, focus = setup) =>
    ({ templateId, options, focus, mix, bed: 1, recordEvaluation: false });

describe('Focus Practice local collection', () => {
    it('has exactly six immutable source entries with original routes, lengths and defaults', () => {
        expect(focusEntries.map(e => [e.id, e.durationMs / 60000, e.route, e.defaultBreath])).toEqual([
            ['settle-into-support', 27, [10], 'natural'],
            ['room-to-notice', 34, [10, 12], 'natural'],
            ['a-question-to-carry', 36, [10, 12], '5-5'],
            ['a-moment-revisited', 42, [10, 12, 15], 'natural'],
            ['maps-and-margins', 54, [10, 12, 15, 21], 'natural'],
            ['room-to-begin-again', 65, [10, 12, 15, 21, 23, 25, 27], 'natural'],
        ]);
        expect(Object.isFrozen(focusEntries)).toBe(true);
        expect(focusEntries.every(e => Object.isFrozen(e.route) && Object.isFrozen(e.consent))).toBe(true);
    });

    it('keeps every release gate independent and permanently off for a standard build', () => {
        expect(discoverFocus(focusFlags(false, 'core,reflection,imagery,symbolic'))).toHaveLength(0);
        expect(discoverFocus(focusFlags(true, 'core'))).toHaveLength(3);
        expect(discoverFocus(focusFlags(true, 'reflection')).map(e => e.id)).toEqual(['a-moment-revisited']);
        expect(discoverFocus(focusFlags(true, 'imagery')).map(e => e.id)).toEqual(['maps-and-margins']);
        expect(discoverFocus(focusFlags(true, 'symbolic')).map(e => e.id)).toEqual(['room-to-begin-again']);
    });

    it('checks both pilot launch acknowledgements and separate breath-hold consent before playback', () => {
        for (const id of ['maps-and-margins', 'room-to-begin-again']) {
            expect(() => permitFocus(launchRequest(id), enabled)).toThrow(/consent/);
            expect(() => permitFocus(launchRequest(id, neutralTiming, { ...setup, consent: true }), enabled)).toThrow(/introduction/);
            expect(permitFocus(launchRequest(id, neutralTiming, { ...setup, consent: true, priorComfort: true }), enabled).id).toBe(id);
            expect(() => permitFocus(launchRequest(id), focusFlags(true, 'core'))).toThrow(/unavailable/);
        }
        const paced = { ...neutralTiming, breath: '4-4-6', chime: true, note: true };
        expect(() => permitFocus(launchRequest('room-to-notice', paced), enabled)).toThrow(/breath hold/);
        expect(permitFocus(launchRequest('room-to-notice', paced, { ...setup, breathHoldOptIn: true }), enabled).id).toBe('room-to-notice');
    });

    it.each([44100, 48000])('binds all six exact frozen acoustics and scores at %i Hz', rate => {
        for (const entry of focusEntries) {
            const options = { ...neutralTiming, breath: entry.defaultBreath, guidance: entry.defaultGuidance, chime: true, note: true };
            const { launch, scoreText } = compileAuthored(entry.id, rate, options, 1, 1);
            const score = JSON.parse(scoreText), pin = getProgramRate(entry.id, rate);
            expect(launch.programSha256).toBe(pin.programSha256);
            expect(getProgram(entry.id).route).toEqual(entry.route);
            expect(launch.frames).toBe(entry.durationMs * rate / 1000);
            expect(score.protected).toEqual([rate * 465, rate * 555]);
            expect(score.acoustic[1].end_frame).toBe(rate * 900);
            expect(score.acoustic.some(p => p.role === 'reorientation' && p.start_frame === launch.frames - rate * 180)).toBe(true);
            expect(availableMixSlots(score, mix)).toHaveLength(0);
        }
    });
});

describe('versioned narrator and gentle margins', () => {
    it('reserves one unresolved designated narrator across both collections and checks pin, identity, fit and permissions', () => {
        expect(narrator).toMatchObject({ displayName: 'Journey Narrator', binding: 'unresolved', voiceId: null });
        const interval = { start_frame: 100, end_frame: 441100 };
        const query = { collection: 'focus-practice', templateId: 'room-to-notice', templateVersion: '1.0.0',
            reservationId: 'body-cue-1', cueId: 'cue.fixture', language: 'en', guidance: 'guided', scriptVersion: 'fixture-approved.1',
            rate: 44100, transportSha256: 'c'.repeat(64), interval };
        const span = { leadingFrames: 8820, trailingFrames: 15435, decodedFrames: 44100, spokenFrames: 19845,
            postEffectFrames: 0, duckReleaseFrames: 28665 };
        const manifestHash = 'b'.repeat(64);
        const recording = { recordingId: 'fixture-recording', ...query, file: 'synthetic-fixture.wav', encodedBytes: 48000, sha256: 'a'.repeat(64),
            approvedSpokenText: 'Fixture only.', approval: 'approved', permission: 'approved-for-local-delivery',
            native: { 44100: span }, reservations: [{ ...query }], fallback: { kind: 'quiet' } };
        const pack = { schema: 'bbw.authored-narration-pack/1.0.0', id: 'test-only', version: '1', narratorIdentity: narrator.identity,
            voiceId: 'test-only-account-fixture', synthesisModel: 'test', generationSettings: {}, sourceProvenance: 'Test only',
            language: 'en', masteringVersion: 'test.1', playbackProfile: gentleProfile.id, recordings: [recording] };
        const trust = { collection: query.collection, packId: pack.id, packVersion: pack.version, approvedVoiceId: pack.voiceId,
            manifestSha256: manifestHash, masteringVersion: pack.masteringVersion };
        expect(eligibleNarration(pack, manifestHash, undefined, query)).toBeUndefined();
        expect(eligibleNarration(pack, manifestHash, trust, query)).toBe(recording);
        expect(eligibleNarration({ ...pack, voiceId: 'wrong' }, manifestHash, trust, query)).toBeUndefined();
        expect(eligibleNarration(pack, 'e'.repeat(64), trust, query)).toBeUndefined();
        expect(eligibleNarration(pack, manifestHash, trust, { ...query, guidance: 'off' })).toBeUndefined();
        expect(eligibleNarration(pack, manifestHash, trust, { ...query, register: 'poetic' })).toBeUndefined();
        expect(eligibleNarration(pack, manifestHash, trust, { ...query, interval: { ...interval, end_frame: 50000 } })).toBeUndefined();
        expect(eligibleNarration({ ...pack, recordings: [{ ...recording, permission: 'unknown' }] }, manifestHash, trust, query)).toBeUndefined();
    });

    it.each([44100, 48000])('shapes the margin without attenuating the first or final sample of speech at %i Hz', rate => {
        const { leading, trailing } = gentleMargins(rate);
        const fixture = new Float32Array(leading + trailing + 19).fill(.125);
        const copy = fixture.slice();
        envelopeNarration(fixture, leading, trailing);
        expect(fixture[0]).toBe(0);
        expect(fixture.at(-1)).toBe(0);
        expect(fixture.slice(leading, leading + 19)).toEqual(copy.slice(leading, leading + 19));
        expect(fixture[Math.floor(leading / 2)]).toBeCloseTo(.0625);
    });

    it('keeps padded fixture voice off on an authored preparation or in the protected tuning window', () => {
        const options = { ...neutralTiming, guidance: 'guided', chime: true, note: true };
        const { scoreText } = compileAuthored('settle-into-support', 44100, options, 1, 1);
        const score = JSON.parse(scoreText), selection = { ...mix, playbackProfile: gentleProfile.id, mode: 'fixture' };
        expect(() => availableMixSlots(score, { ...selection, mode: 'preparation' })).toThrow(/Invalid/);
        const padded = new Float32Array(239904 + 8820 + 15435);
        const overlay = new AuthoredMix(score, { version: orchestrationVersion, selection,
            assets: [{ id: 'suite.body.face.v2', left: padded }] }, undefined, score.protected[0]);
        const left = new Float32Array(128).fill(.03), right = new Float32Array(128).fill(-.04);
        overlay.render(left, right, score.protected[0] + 44100 * 5, 128);
        expect(left.every(s => Math.abs(s - .03) < 1e-8)).toBe(true);
    });

    it('skips idle mixing without changing scores, stereo, cancellation, or a live attenuation', () => {
        const options = { ...neutralTiming, guidance: 'guided', chime: true, note: true };
        const { scoreText } = compileAuthored('settle-into-support', 44100, options, 1, 1);
        const score = JSON.parse(scoreText), { leading, trailing } = gentleMargins(score.rate);
        const pcm = new Float32Array(leading + 239904 + trailing);
        pcm.fill(.1, leading, leading + 239904);
        const request = { version: orchestrationVersion, selection: { ...mix, mode: 'fixture', playbackProfile: gentleProfile.id },
            assets: [{ id: 'suite.body.face.v2', left: pcm }] };
        const native = new AuthoredMix(score, request), observed = new AuthoredMix(score, request, () => {});
        const render = (mix, frame) => {
            const l = new Float32Array(128).fill(.07), r = new Float32Array(128).fill(-.03);
            mix.render(l, r, frame, 128);
            return [l, r];
        };
        const onset = 4 * score.rate + leading;
        expect(render(native, 0)).toEqual(render(observed, 0));
        expect(render(native, 4 * score.rate)).toEqual(render(observed, 4 * score.rate));
        expect(render(native, onset)).toEqual(render(observed, onset));
        for (const mix of [native, observed]) mix.levels({ ...mixDefaults, bed: .45, voice: .25 });
        expect(render(native, onset + 128)).toEqual(render(observed, onset + 128));
        for (const mix of [native, observed]) mix.cancel(onset + 256, 'interrupt');
        expect(render(native, onset + 256)).toEqual(render(observed, onset + 256));
    });
});

it('stores an intentional terminal Stop once, alongside readable V1/V2 evaluation and unchanged Buddy records', async () => {
    const focus = new FocusHistoryDatabase('e1-focus-test'), old = new BuddyDatabase('e1-legacy-test');
    const evaluation = new AuthoredEvaluationDatabase('e1-evaluation-test');
    const { launch } = compileAuthored('room-to-notice', 48000, neutralTiming, 1, 1);
    const position = { frame: launch.frames, naturalAt: null };
    const record = focusResult('focus-record', '2026-11-27T00:00:00Z', launch, position, 'ended-early',
        { selection: mix, version: orchestrationVersion, loadedAssets: [] }, { ...setup, personalIntention: 'private' });
    try {
        await Promise.all([focus.save(record), focus.save(record)]);
        expect(await focus.sessions.toArray()).toHaveLength(1);
        expect(record).toMatchObject({ outcome: 'ended-early', plannedFrames: launch.frames, actualFrames: launch.frames,
            narration: { recordingPackVersion: null, availability: 'acoustic-only' } });
        expect(JSON.stringify(record)).not.toContain('private');
        await expect(focus.save({ ...record, outcome: 'completed' })).rejects.toThrow(/different/);
        expect(await old.history.count()).toBe(0);
        expect(await evaluation.results.count()).toBe(0);
    } finally {
        await Promise.all([focus.delete(), old.delete(), evaluation.delete()]);
    }
});
