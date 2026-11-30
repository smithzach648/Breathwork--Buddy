import { describe, expect, it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { AuthoredClock } from '../audio/acoustic/r21/authored/clock';
import { neutralTiming, sampleFrame } from '../audio/acoustic/r21/authored/contract';
import { bindIndependent, independentBase, independentDefaults, phaseMarkers, priorSupplementalScoreVersion, projectIndependent, verifyIndependent,
    voiceRole } from '../audio/acoustic/r21/authored/independent';
import { independentMix, mixDefaults, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { AuthoredMix, availableMixSlots } from '../audio/acoustic/r21/authored/orchestration';
import { focusResult, FocusHistoryDatabase } from '../features/focus-practice/history';
import { deletePersonalAffirmation, readPersonalAffirmation, savePersonalAffirmation } from '../features/focus-practice/IndependentPreparation';

const fixtureId = 'signals.bowl-short.1';
const focus = 'settle-into-support';
const warmth = 'living-substrate.warmth-returns';
const verified = async (id, rate, choices) => {
    const { launch, scoreText } = compileAuthored(id, rate, independentBase(choices), 1, 1);
    const old = JSON.parse(scoreText);
    return { launch, old, ...await bindIndependent(launch, old, choices) };
};

describe.each([44100, 48000])('independent preparation at %i Hz', rate => {
    it('fixes all marker windows and shifted voice slots, including turning markers off', async () => {
        const options = { ...independentDefaults('4-4-6', 'focus-practice'), prepGuidance: 'guided', journeyGuidance: 'guided',
            affirmationMode: 'collection', prepSignals: true, softFelt: true };
        const { launch, old, score, descriptor } = await verified(focus, rate, options);
        expect(score.acoustic).toBe(old.acoustic);
        expect(score.stages).toBe(old.stages);
        expect(score.protected).toEqual([rate * 465, rate * 555]);
        expect(launch.frames).toBe(rate * 1620);
        const markers = score.reservations.filter(x => x.bus === 'bowl');
        expect(markers.map(x => [x.start_frame, x.end_frame])).toEqual(phaseMarkers.map(x =>
            [sampleFrame(x, rate), sampleFrame(x + 6000, rate)]));
        expect(markers).toHaveLength(6);
        expect(score.reservations.filter(x => x.bus === 'note').some(x => x.start_frame === 153 * rate)).toBe(true);
        for (const [id, at] of [['ecb-guide', 6], ['space-guide', 576], ['entry-guide-reservation', 846], ['affirmation-guide', 732]])
            expect(score.reservations.find(x => x.id === id).start_frame).toBe(at * rate);
        const off = await bindIndependent(launch, old, { ...options, prepSignals: false });
        expect(off.score.reservations).toEqual(score.reservations.filter(x => x.bus !== 'bowl'));
        expect(off.descriptor.supplementalSha256).not.toBe(descriptor.supplementalSha256);
        expect(launch.transportSha256).toBe(descriptor.baseTransportSha256);
        expect(old.reservations.find(x => x.id === 'ecb-guide').start_frame).toBe(0);
        expect((await verifyIndependent(launch, old, descriptor)).reservations).toEqual(score.reservations);
        await expect(verifyIndependent(launch, old, { ...descriptor, supplementalSha256: '0'.repeat(64) })).rejects.toThrow(/Unverified/);
    });

    it('keeps guidance independent of both affirmations, the journey clock and the register', async () => {
        const opts = independentDefaults('natural', 'living-substrate');
        const dry = await verified(warmth, rate, opts);
        expect(dry.score.reservations).toEqual([]);
        const independent = await verified(warmth, rate, { ...opts, affirmationMode: 'collection', register: 'poetic' });
        expect(independent.score.reservations.map(x => [x.id, x.start_frame])).toEqual([['affirmation-guide', 732 * rate]]);
        const guided = await verified(warmth, rate, { ...opts, prepGuidance: 'familiar', journeyGuidance: 'guided', register: 'poetic' });
        const voices = guided.score.reservations.filter(x => x.bus === 'voice');
        const journey = voices.filter(x => voiceRole(x, rate) === 'journey');
        expect(journey.map(x => [x.id, x.start_frame, x.end_frame])).toEqual([
            ['ls.warmth-returns.10.0', 947 * rate, 987 * rate],
            ['ls.warmth-returns.10.134', 1081 * rate, 1120 * rate],
            ['ls.return', 1321 * rate, 1339 * rate],
        ]);
        const prior = await bindIndependent(guided.launch, guided.old, guided.descriptor.options, undefined, priorSupplementalScoreVersion);
        expect(prior.score.reservations.filter(x => voiceRole(x, rate) === 'journey').map(x => x.id)).toEqual(['ls.return']);
        expect(prior.descriptor.supplementalSha256).not.toBe(guided.descriptor.supplementalSha256);
        expect(await verifyIndependent(guided.launch, guided.old, prior.descriptor)).toEqual(prior.score);
        await expect(verifyIndependent(guided.launch, guided.old, { ...prior.descriptor, scoreVersion: 'unknown' }))
            .rejects.toThrow(/Unsupported/);
        expect(voices.some(x => x.id === 'affirmation-guide')).toBe(false);
        expect(voices.some(x => x.id === 'body-cue-5')).toBe(true);
        expect(availableMixSlots(guided.score, independentMix(guided.descriptor.options, mixDefaults))).toEqual([]);
        expect(() => projectIndependent(dry.launch, dry.old, { ...opts, personalText: 'never a launch field' })).toThrow(/Unknown/);
    });

    it('uses only the pinned short signal, starts at exact frames and expires muted strikes', async () => {
        const opts = { ...independentDefaults('natural', 'focus-practice'), prepSignals: true };
        const { score } = await verified(focus, rate, opts);
        const asset = { id: fixtureId, left: new Float32Array(4.5 * rate).fill(.06) };
        const selection = independentMix(opts, mixDefaults);
        expect(availableMixSlots(score, selection).map(x => x.asset.id)).toEqual(Array(6).fill(fixtureId));
        const block = new Float32Array(128);
        const quiet = new AuthoredMix(score, { version: orchestrationVersion, selection, assets: [] });
        quiet.render(block, block.slice(), 0, block.length);
        expect(block.every(x => x === 0)).toBe(true);
        expect(() => new AuthoredMix(score, { version: orchestrationVersion, selection,
            assets: [{ id: 'signals.bowl', left: asset.left }] })).toThrow(/Invalid preloaded/);
        const mix = new AuthoredMix(score, { version: orchestrationVersion, selection, assets: [asset] });
        const at = frame => {
            const l = new Float32Array(128), r = l.slice();
            mix.render(l, r, frame, 128);
            return l;
        };
        expect(at(0)[0]).toBeCloseTo(.045);
        mix.levels({ ...mixDefaults, signal: 0 });
        for (let q = 128; q < rate; q += 128) at(q);
        mix.levels(mixDefaults);
        expect(at(rate).every(x => x === 0)).toBe(true);
        mix.levels({ ...mixDefaults, signal: 0 });
        expect(at(rate * 120).every(x => x === 0)).toBe(true);
        mix.levels(mixDefaults);
        expect(at(rate * 120 + 128).every(x => x === 0)).toBe(true);
        expect(at(rate * 420)[0]).toBeGreaterThan(0);
        expect(mix.usedAssets()).toEqual([fixtureId]);
    });

    it('qualifies exact sample boundaries and prevents catch-up after a muted marker', async () => {
        const options = { ...independentDefaults('natural', 'focus-practice'), prepSignals: true };
        const { score } = await verified(focus, rate, options);
        const levels = { bed: 1, voice: 1, note: 1, signal: 1 };
        const bowl = new Float32Array(Math.round(4.5 * rate)).fill(.08);
        const markerStart = 120 * rate;
        const markerEnd = 126 * rate;
        const make = () => new AuthoredMix(score, { version: orchestrationVersion,
            selection: independentMix(options, levels), assets: [{ id: fixtureId, left: bowl }] });
        const sample = (mix, frame) => {
            const l = new Float32Array(1);
            mix.render(l, l.slice(), frame, 1);
            return l[0];
        };
        const live = make();
        expect(sample(live, markerStart - 1)).toBe(0);
        expect(sample(live, markerStart)).toBeGreaterThan(0);
        expect(sample(live, markerStart + 1)).toBeGreaterThan(0);
        expect(sample(live, markerStart + bowl.length - 1)).toBeGreaterThan(0);
        expect(sample(live, markerStart + bowl.length)).toBe(0);
        for (const at of [markerEnd - 1, markerEnd, markerEnd + 1]) expect(sample(live, at)).toBe(0);

        for (const offset of [-1, 0, 1]) {
            const mix = make(), mute = markerStart + offset;
            for (let frame = markerStart - 2; frame < mute; frame++) sample(mix, frame);
            mix.levels({ ...levels, signal: 0 });
            if (offset <= 0) expect(sample(mix, markerStart)).toBe(0);
            else expect(sample(mix, mute)).toBeGreaterThan(0);
            for (let frame = Math.max(mute + (offset <= 0 ? 1 : 0), markerStart + 1);
                frame <= markerStart + Math.ceil(.02 * rate) + 2; frame++) sample(mix, frame);
            mix.levels(levels);
            expect(sample(mix, markerStart + Math.ceil(.02 * rate) + 3)).toBe(0);
            expect(sample(mix, markerEnd)).toBe(0);
        }
    });

    it('binds Pause, Resume and Stop to the supplemental clock without replaying a bowl', async () => {
        const opts = { ...independentDefaults('natural', 'focus-practice'), prepSignals: true };
        const { score, descriptor } = await verified(focus, rate, opts);
        let rendererFrame = 0;
        const renderer = Object.assign((l, r) => { rendererFrame += l.length; l.fill(0); r.fill(0); },
            { checkpoint: () => ({ frame: rendererFrame }) });
        const asset = { id: fixtureId, left: new Float32Array(4.5 * rate).fill(.04) };
        const mix = new AuthoredMix(score, { version: orchestrationVersion, selection: independentMix(opts, mixDefaults), assets: [asset] });
        const clock = new AuthoredClock(score, descriptor.supplementalSha256, renderer, () => renderer, () => {}, () => {}, 0, mix);
        const l = new Float32Array(128), r = l.slice();
        clock.start(); clock.render(l, r);
        expect(l[0]).toBeGreaterThan(0);
        clock.pause();
        while (clock.status === 'pausing') clock.render(l, r);
        const held = clock.checkpoint();
        expect(held.transportSha256).toBe(descriptor.supplementalSha256);
        expect(held.renderer.frame).toBe(clock.framePosition);
        clock.resume(); clock.render(l, r);
        expect(l.every(x => x === 0)).toBe(true);
        clock.stop();
        const stop = clock.framePosition;
        while (clock.status === 'stopping') clock.render(l, r);
        expect(clock.status).toBe('ended-early');
        expect(clock.framePosition).toBe(stop + 4 * rate);
    });
});

it('stores personal words only via explicit local preference action', () => {
    const state = new Map();
    const storage = { getItem: key => state.get(key), setItem: (key, value) => state.set(key, value), removeItem: key => state.delete(key) };
    expect(readPersonalAffirmation(storage)).toBe('');
    state.set('breathwork-buddy.private-affirmation/1', '{"schema":"unknown","text":"do not migrate"}');
    expect(readPersonalAffirmation(storage)).toBe('');
    savePersonalAffirmation(storage, 'A private intention.');
    expect(readPersonalAffirmation(storage)).toBe('A private intention.');
    deletePersonalAffirmation(storage);
    expect(readPersonalAffirmation(storage)).toBe('');
});

it('stores independent choices and known played assets alongside readable legacy history', async () => {
    const opts = { ...independentDefaults('natural', 'focus-practice'), affirmationMode: 'personal', prepSignals: true };
    const { launch, descriptor } = await verified(focus, 48000, opts);
    const old = compileAuthored(focus, 48000, neutralTiming, 1, 1).launch;
    const now = '2026-11-28T12:00:00Z';
    const position = { frame: 128, naturalAt: null };
    const setup = { sharedPreparationVoice: false, observation: 'room', privateText: 'never in history' };
    const current = focusResult('current', now, launch, position, 'ended-early',
        { version: orchestrationVersion, selection: independentMix(opts, mixDefaults), loadedAssets: [fixtureId] }, setup, descriptor, [fixtureId]);
    const prior = focusResult('old', now, old, position, 'ended-early',
        { version: orchestrationVersion, selection: { ...independentMix(opts, mixDefaults), mode: 'preparation' }, loadedAssets: [] }, setup);
    expect(current.schema).toBe('bbw.authored-practice-result/2.0.0');
    expect(current.usedAssets).toEqual([fixtureId]);
    expect(prior.schema).toBe('bbw.authored-practice-result/1.0.0');
    expect(JSON.stringify(current)).not.toContain('never in history');
    const db = new FocusHistoryDatabase('independent-phase5e2b4-test');
    try {
        await db.save(prior); await db.save(current); await db.save(current);
        expect((await db.sessions.toArray()).map(x => x.schema).sort()).toEqual([prior.schema, current.schema]);
        await expect(db.save({ ...current, usedAssets: [] })).rejects.toThrow(/different session/);
    } finally { await db.delete(); }
});
it('gates future alternative narrator editions by explicit selection, private trust, version, exact slots and actual bytes', async () => {
    const { createHash } = await import('node:crypto');
    const { independentPackVersion, selectIndependentRecording, verifyIndependentRecordingBytes } =
        await import('../audio/acoustic/r21/authored/independent-narration');
    const sha = value => createHash('sha256').update(value).digest('hex');
    const bytes = new Uint8Array([17, 2, 3]);
    const selection = { collection: 'focus-practice', packId: 'fixture-edition', packVersion: 'test', narratorIdentity: 'fictional-alt-fixture' };
    const query = { collection: 'focus-practice', templateId: 'settle-into-support', templateVersion: '1.0.0',
        rate: 48000, supplementalSha256: 'a'.repeat(64), reservationId: 'ecb-guide',
        interval: { start_frame: 288000, end_frame: 2640000 }, role: 'preparation', form: 'guided',
        recordingKey: 'fixture-a', recordingVersion: '1', scriptVersion: 'fixture-wording', language: 'en' };
    const native = { decodedFrames: 2000, audibleStart: 10, audibleEnd: 1970, channels: 1, effectTailFrames: 0, duckTailFrames: 100 };
    const row = { recordingKey: query.recordingKey, recordingVersion: query.recordingVersion, scriptVersion: query.scriptVersion,
        role: query.role, language: query.language, forms: [query.form], file: 'fixture.wav', encodedBytes: bytes.length,
        sha256: sha(bytes), permission: 'approved-for-local-delivery', approval: 'approved', native: { 48000: native }, placements: [query] };
    const edition = { schema: independentPackVersion, collection: selection.collection, id: selection.packId, version: selection.packVersion,
        narratorIdentity: selection.narratorIdentity, voiceId: 'fixture-voice-id', masteringVersion: 'fixture-master',
        playbackProfile: 'fixture-profile', recordings: [row] };
    const pack = chapter => new TextEncoder().encode(JSON.stringify(chapter));
    const raw = pack(edition);
    const trusted = { ...selection, voiceId: edition.voiceId, masteringVersion: edition.masteringVersion,
        playbackProfile: edition.playbackProfile, manifestSha256: sha(raw) };
    const selected = await selectIndependentRecording(raw, selection, trusted, query, sha);
    expect(selected.native).toEqual(native);
    await expect(selectIndependentRecording(raw, selection, undefined, query, sha)).resolves.toBeUndefined();
    await expect(selectIndependentRecording(raw, undefined, trusted, query, sha)).resolves.toBeUndefined();
    await expect(selectIndependentRecording(raw, selection, trusted, { ...query, collection: 'living-substrate' }, sha)).resolves.toBeUndefined();
    await expect(selectIndependentRecording(raw, selection, trusted, { ...query, supplementalSha256: 'b'.repeat(64) }, sha)).resolves.toBeUndefined();
    const tampered = pack({ ...edition, recordings: [{ ...row, file: '../fixture.wav' }] });
    await expect(selectIndependentRecording(tampered, selection, trusted, query, sha)).resolves.toBeUndefined();
    await expect(selectIndependentRecording(tampered, selection, { ...trusted, manifestSha256: sha(tampered) }, query, sha)).resolves.toBeUndefined();
    const decoded = { sampleRate: 48000, channels: [new Float32Array(2000)] };
    await expect(verifyIndependentRecordingBytes(selected.recording, selected.native, bytes, 48000, decoded, sha)).resolves.toBe(true);
    decoded.channels[0][0] = Infinity;
    await expect(verifyIndependentRecordingBytes(selected.recording, selected.native, bytes, 48000, decoded, sha)).resolves.toBe(false);
});

