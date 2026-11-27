import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AuthoredClock } from '../audio/acoustic/r21/authored/clock';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { bindLaunch, fitsReservation, neutralTiming, sampleFrame, verifyAuthoredScore } from '../audio/acoustic/r21/authored/contract';
import { authoredActive } from '../audio/acoustic/r21/authored/protocol';
import { authoredResult, AuthoredEvaluationDatabase } from '../audio/acoustic/r21/authored/result';
import timing from '../audio/acoustic/r21/authored/timing-data.json';
import { getProgramRate, journeyProgramRegistry } from '../audio/acoustic/r21/registry';
import { verifySealedLaunch } from '../audio/acoustic/r21/launch';
import { sha256Ascii } from '../audio/acoustic/r21/sha256';
import { createCheckedRenderer, validateCheckpoint } from '../audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import launch44 from '../audio/acoustic/r21/vendor/runtime/focus-21-44100.launch.json';
import launch48 from '../audio/acoustic/r21/vendor/runtime/focus-21-48000.launch.json';
import references from './fixtures/phase-5b-r21-reference.json';
import { BuddyDatabase } from '../storage/database';
import { defaultPreferences } from '../settings/preferences';

const rates = [44100, 48000];
const nodeSha = text => createHash('sha256').update(text).digest('hex');
const scoreFor = (id, rate) => compileAuthored(id, rate, {
    ...neutralTiming, ...(id.startsWith('living-substrate.') ? { register: 'plain' } : {}),
}, .75, .8);

function fakeRender(frame = 0) {
    const render = (left, right) => { frame += left.length; left.fill(.25); right.fill(-.125); };
    render.checkpoint = () => ({ frame });
    return render;
}
function rig(score, frame = 0) {
    const notices = [], traces = [];
    const clock = new AuthoredClock(score, 'test-pin', fakeRender(frame), state => fakeRender(state.frame),
        event => notices.push(event), trace => traces.push(trace), frame);
    return { clock, notices, traces };
}
function synthetic(rate, frames = rate * 30) {
    const phase = (id, start_frame, end_frame) => ({ id, role: id, start_frame, end_frame, quiet: false });
    return { rate, frames, program_sha256: 'test-program', variant: { breath_mode: '5-5' },
        acoustic: [phase('preparation', 0, frames - rate), phase('terminal_fade', frames - rate, frames)],
        stages: [phase('prepare', 0, 100), phase('dwell', 100, frames - rate), phase('return', frames - rate, frames)],
        reservations: [
            { id: 'intro', bus: 'voice', start_frame: 0, end_frame: 10 },
            { id: 'breath', bus: 'breath_clock', start_frame: 25, end_frame: 45 },
            { id: 'note', bus: 'note', start_frame: 30, end_frame: 45 },
            { id: 'voice-in-pause-ramp', bus: 'voice', start_frame: 130, end_frame: 150 },
            { id: 'later-voice', bus: 'voice', start_frame: 4000, end_frame: 4050 },
        ] };
}
const stereo = length => [new Float32Array(length), new Float32Array(length)];
function fill(clock, count, quantum = 257, tap) {
    const sizes = [];
    for (let offset = 0; offset < count; offset += quantum) sizes.push(clock.render(...stereo(Math.min(quantum, count - offset)), tap));
    return sizes.reduce((sum, size) => sum + size, 0);
}

describe('Phase 5D.1 exact authored bindings', () => {
    for (const program of journeyProgramRegistry.programs) {
        for (const rate of rates) {
            it(`checks ${program.id} at ${rate} Hz`, async () => {
                const { launch, scoreText } = scoreFor(program.id, rate);
                const verified = await verifyAuthoredScore(launch, scoreText, rate, nodeSha);
                expect(nodeSha(scoreText)).toBe(getProgramRate(program.id, rate).transportSha256);
                expect(launch.frames).toBe(sampleFrame(program.durationMs, rate));
                expect(verified.score.acoustic.find(p => p.role === 'reorientation').start_frame).toBe(launch.frames - 180 * rate);
                expect(verified.score.protected).toEqual([rate * 465, rate * 555]);
                expect(verified.score.acoustic.at(-1).end_frame).toBe(launch.frames);
                expect(Object.isFrozen(launch.options)).toBe(true);
            });
        }
    }
    it('reconstructs all 2,604 approved template/rate selections using independent timing pins', async () => {
        let accepted = 0;
        for (const [id, template] of Object.entries(timing.templates)) {
            for (const key of Object.keys(template.variants)) {
                const [breath, guidance, intent, register, chime, note] = key.split('/');
                const options = { breath, guidance, intent, ...(register === '-' ? {} : { register }),
                    chime: chime === '1', note: note === '1' };
                for (const rate of rates) {
                    const compiled = compileAuthored(id, rate, options, 1, 1);
                    await verifyAuthoredScore(compiled.launch, compiled.scoreText, rate, nodeSha);
                    accepted++;
                }
            }
        }
        expect(accepted).toBe(2604);
    }, 15000);
    it('keeps shared bed bytes and authored identities independent, and rejects wrong bindings', async () => {
        const focus = scoreFor('settle-into-support', 44100);
        const living = scoreFor('living-substrate.stillpoint', 44100);
        expect(focus.launch.programSha256).toBe(living.launch.programSha256);
        expect(focus.launch.transportSha256).not.toBe(living.launch.transportSha256);
        await expect(verifyAuthoredScore(living.launch, focus.scoreText, 44100, nodeSha)).rejects.toThrow(/binding/);
        await expect(verifyAuthoredScore(focus.launch, focus.scoreText + ' ', 44100, nodeSha)).rejects.toThrow(/binding/);
        await expect(verifyAuthoredScore({ ...focus.launch, transportSha256: nodeSha(focus.scoreText + ' ') },
            focus.scoreText + ' ', 44100, nodeSha)).rejects.toThrow(/binding/);
        await expect(verifyAuthoredScore(focus.launch, focus.scoreText, 48000, nodeSha)).rejects.toThrow(/rate/);
        expect(() => bindLaunch('settle-into-support', 96000, neutralTiming, 1, 1)).toThrow();
        expect(() => bindLaunch('settle-into-support', 44100, { ...neutralTiming, register: 'poetic' }, 1, 1)).toThrow();
        expect(sampleFrame(15, 44100)).toBe(662);
        expect(sampleFrame(15, 48000)).toBe(720);
    });
});

describe('Phase 5D.1 sample-clock controls', () => {
    it('stays idle before Start and emits stage/cue boundaries once across variable half-open quanta', () => {
        const { clock, traces } = rig(synthetic(44100));
        expect(fill(clock, 600)).toBe(0);
        clock.pause(); clock.resume(); clock.stop();
        expect(clock.status).toBe('ready');
        clock.start(); clock.start();
        fill(clock, 100, 25);
        expect(traces.filter(x => x.type === 'stage').map(x => x.frame)).toEqual([0]);
        fill(clock, 31, 17);
        expect(traces.filter(x => x.type === 'stage').map(x => x.frame)).toEqual([0, 100]);
        expect(traces.filter(x => x.type === 'cue').map(x => x.frame)).toEqual([0, 25, 30, 130]);
        expect(clock.position().frame).toBe(131);
        expect(fitsReservation({ start_frame: 130, end_frame: 150 }, 130, 13, 7)).toBe(true);
        expect(fitsReservation({ start_frame: 130, end_frame: 150 }, 131, 12, 7)).toBe(false);
        expect(fitsReservation({ start_frame: 130, end_frame: 150 }, 130, 14, 7)).toBe(false);
    });
    it('latches natural override, freezes on a warm pause, and never replays cancelled or expired reservations', () => {
        const { clock, traces } = rig(synthetic(44100));
        clock.start();
        fill(clock, 17, 17);
        clock.natural(); clock.natural();
        fill(clock, 100);
        clock.pause();
        expect(fill(clock, 4000)).toBe(3528);
        const held = clock.checkpoint();
        expect(held.renderer.frame).toBe(3645);
        expect(held.naturalAt).toBe(17);
        expect(held.emitted).toEqual(['intro']);
        clock.interrupt();
        expect(fill(clock, 6000)).toBe(0);
        expect(clock.status).toBe('interrupted');
        clock.resume();
        expect(fill(clock, 4000)).toBe(4000);
        expect(clock.status).toBe('playing');
        expect(traces.filter(x => x.type === 'cue').map(x => [x.id, x.disposition])).toEqual([
            ['intro', 'eligible'], ['breath', 'cancelled'], ['note', 'cancelled'],
            ['voice-in-pause-ramp', 'cancelled'], ['later-voice', 'eligible'],
        ]);
        expect(traces.filter(x => x.type === 'cancel-bus').map(x => x.reason)).toEqual(['natural', 'pause', 'interrupt']);
    });
    for (const rate of rates) {
        it(`ends after a four-second common Stop fade at ${rate} Hz`, () => {
            const { clock, notices, traces } = rig(synthetic(rate));
            clock.start();
            fill(clock, 50, 17);
            clock.stop(); clock.stop(); clock.pause();
            let first, last;
            const actual = fill(clock, rate * 4 + 300, 511, (l, r, stage) => {
                if (stage === 'output') { first ??= l[0]; last = l.at(-1); }
            });
            expect(first).toBe(.25);
            expect(last).toBe(0);
            expect(actual).toBe(rate * 4);
            expect(clock.position().frame).toBe(50 + rate * 4);
            expect(notices.filter(x => x.type === 'terminal').map(x => x.outcome)).toEqual(['ended-early']);
            expect(traces.some(x => x.type === 'stage' && x.id === 'return')).toBe(false);
        });
        it(`completes the 65-minute frame counter with a partial last quantum at ${rate} Hz`, () => {
            const frames = getProgramRate('room-to-begin-again', rate).frames;
            const { clock, notices } = rig(synthetic(rate, frames));
            clock.start();
            const [left, right] = stereo(8191);
            while (clock.position().frame < frames) clock.render(left, right);
            expect(clock.position().frame).toBe(3900 * rate);
            expect(notices.filter(x => x.type === 'terminal').map(x => x.outcome)).toEqual(['completed']);
            expect(left.at(-1)).toBe(0);
            expect(fill(clock, 500)).toBe(0);
        });
        it(`defers to the scored ending if Stop arrives during the terminal fade at ${rate} Hz`, () => {
            const score = synthetic(rate);
            const { clock } = rig(score, score.frames - 31);
            clock.start(); clock.stop();
            const [l, r] = stereo(64);
            expect(clock.render(l, r)).toBe(31);
            expect(l[30]).toBe(.25); // The synthetic DSP deliberately has no authored trim.
            expect(l[31]).toBe(0);
            expect(clock.status).toBe('completed');
        });
    }
    it('protects update activation while the authored owner is held', () => {
        for (const status of ['preparing', 'ready', 'playing', 'pausing', 'paused', 'resuming', 'stopping'])
            expect(authoredActive({ status })).toBe(true);
        expect(authoredActive({ status: 'interrupted', resumeAvailable: true })).toBe(true);
        expect(authoredActive({ status: 'interrupted', recovering: true })).toBe(true);
        expect(authoredActive({ status: 'interrupted', resumeAvailable: false })).toBe(false);
        expect(authoredActive({ status: 'completed' })).toBe(false);
    });
    it('recovers only from an acknowledged forced freeze, with an exact explicit ramp', () => {
        const { clock } = rig(synthetic(48000));
        clock.start();
        fill(clock, 129);
        clock.interrupt();
        expect(fill(clock, 333)).toBe(0);
        expect(() => clock.resume()).toThrow(/checkpoint/);
        const saved = clock.checkpoint();
        expect(saved.renderer.frame).toBe(129);
        clock.resume();
        const onset = stereo(313);
        clock.render(...onset);
        expect(onset[0][0]).toBe(0);
        expect(clock.position().frame).toBe(442);
    });
});

describe('Phase 5D.1 warm renderer export', () => {
    for (const [rate, raw] of [[44100, launch44], [48000, launch48]]) {
        for (const label of ['initial', 'protected entry', 'stable Threshold', 'directed 15 to 21 transition', 'late Focus 21 dwell', 'terminal fade']) {
            it(`restores exact underlying stereo across Pause and Resume at ${label} on ${rate}`, async () => {
                const row = references[rate].cases.find(x => x.label === label);
                const verified = await verifySealedLaunch(raw, rate, sha256Ascii, 'maps-and-margins');
                const make = checkpoint => createCheckedRenderer(verified, 'integrated', checkpoint);
                const { launch, scoreText } = scoreFor('maps-and-margins', rate);
                const score = JSON.parse(scoreText);
                const clock = new AuthoredClock(score, launch.transportSha256, make(row.checkpoint), make,
                    () => {}, () => {}, row.frame);
                const rawSamples = [[], []];
                const tap = (left, right, stage) => {
                    if (stage === 'raw') { rawSamples[0].push(...left); rawSamples[1].push(...right); }
                };
                clock.start();
                fill(clock, 281, 143, tap);
                clock.pause();
                const paused = fill(clock, rate / 10, 511, tap);
                expect(paused).toBe(rate * .08);
                const checkpoint = clock.checkpoint();
                validateCheckpoint(verified, 'integrated', checkpoint.renderer);
                expect(checkpoint.renderer.frame).toBe(row.frame + 281 + paused);
                expect(fill(clock, 851, 129, tap)).toBe(0);
                clock.resume();
                fill(clock, 4593, 130, tap);
                const continuous = stereo(rawSamples[0].length);
                make(row.checkpoint)(...continuous);
                expect(rawSamples.map(x => Float32Array.from(x))).toEqual(continuous);
                for (const mutation of [
                    { fs: 123 }, { frame: verified.frames + 1 }, { program_sha256: 'bad' }, { blend_mode: 'uncoupled' },
                    { filter_state: [] }, { filter_state: [[[[-Infinity, 0], [0, 0]]]] },
                ]) expect(() => validateCheckpoint(verified, 'integrated', { ...checkpoint.renderer, ...mutation })).toThrow();
            });
        }
    }
});

describe('Phase 5D.1 local outcomes', () => {
    it('keeps authored results idempotent and separate from version-three Buddy data', async () => {
        const old = new BuddyDatabase('phase-5d1-history-compatibility');
        const authored = new AuthoredEvaluationDatabase('phase-5d1-authored-result-test');
        const preferences = defaultPreferences();
        await old.preferences.put(preferences);
        old.close();
        const { launch } = scoreFor('living-substrate.stillpoint', 44100);
        const position = { frame: 1024, naturalAt: 10 };
        const result = authoredResult('same-session', '2026-11-26T00:00:00Z', launch, position, 'ended-early');
        try {
            await Promise.all([authored.save(result), authored.save(result)]);
            expect(await authored.results.count()).toBe(1);
            expect(await authored.results.get(result.id)).toMatchObject({
                scope: 'engineering-evaluation', outcome: 'ended-early', actualFrames: 1024, naturalAt: 10,
                launch: { templateId: 'living-substrate.stillpoint', frames: launch.frames },
            });
            await expect(authored.save({ ...result, actualFrames: 2048 })).rejects.toThrow(/different outcome/);
            expect(() => authoredResult(result.id, result.startedAt, launch, position, 'completed')).toThrow();
            await old.open();
            expect(old.verno).toBe(3);
            expect(await old.preferences.get('preferences')).toEqual(preferences);
            expect(await old.history.count()).toBe(0);
        } finally {
            await old.delete(); await authored.delete();
        }
    });
});
