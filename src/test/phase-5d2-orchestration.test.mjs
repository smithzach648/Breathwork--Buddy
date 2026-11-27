import { describe, expect, it } from 'vitest';
import { AuthoredClock } from '../audio/acoustic/r21/authored/clock';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { neutralTiming } from '../audio/acoustic/r21/authored/contract';
import { orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { AuthoredMix, availableMixSlots, limitAsset } from '../audio/acoustic/r21/authored/orchestration';
import { authoredResult } from '../audio/acoustic/r21/authored/result';
import inventory from '../audio/acoustic/r21/authored/orchestration-inventory.json';

const selection = { mode: 'preparation', chimes: true, notes: true, preparation: { tuning: 'quiet', space: 'room' },
    levels: { bed: 1, voice: 1, note: 1, signal: 1 } };
const selected = (mode, guidance = 'guided') => ({
    ...neutralTiming, breath: mode, guidance, chime: true, note: true,
});
const at = (rate, seconds) => Math.round(rate * seconds);
function load(id, rate, options) {
    const { launch, scoreText } = compileAuthored(id, rate, options, 1, 1);
    return { launch, score: JSON.parse(scoreText) };
}
function asset(id, rate, stereo = false) {
    const count = inventory.assets.find(entry => entry.id === id).decodedFrames[rate];
    return limitAsset(id, new Float32Array(count).fill(.1), stereo ? new Float32Array(count).fill(-.05) : undefined);
}
function rig(score, choices, assets, start = 0) {
    const buses = new Map();
    const notices = [];
    const mix = new AuthoredMix(score, { version: orchestrationVersion, selection: choices, assets },
        (frame, voice, voiceRight, note, _noteRight, signal, signalRight, _bedL, _bedR, bedGain) =>
            buses.set(frame, { voice, voiceRight, note, signal, signalRight, bedGain }));
    const renderer = (frame = 0) => Object.assign((left, right) => {
        frame += left.length;
        left.fill(.08); right.fill(-.04);
    }, { checkpoint: () => ({ frame }) });
    const clock = new AuthoredClock(score, 'verified-test', renderer(start), state => renderer(state.frame),
        notice => notices.push(notice), () => {}, start, mix);
    function render(count) {
        const left = new Float32Array(count), right = new Float32Array(count);
        clock.render(left, right);
        return { left, right };
    }
    return { mix, clock, buses, notices, render };
}

describe.each([44100, 48000])('combined authored audio at %i Hz', rate => {
    it('keeps original program and frame grid and derives only complete paced phases', () => {
        for (const [breath, notes] of [['natural', 0], ['5-5', 40], ['4-4-6', 45], ['4-7-8', 12]]) {
            const { score, launch } = load('settle-into-support', rate, selected(breath));
            const slots = availableMixSlots(score, selection);
            expect(slots.filter(({ asset }) => asset.bus === 'note')).toHaveLength(notes);
            expect(slots.every(({ reservation }) =>
                reservation.end_frame <= score.protected[0] || reservation.start_frame >= score.protected[1])).toBe(true);
            expect(score.acoustic[1].end_frame).toBe(900 * rate);
            expect(score.acoustic.find(item => item.role === 'reorientation').start_frame).toBe(launch.frames - rate * 180);
            expect(slots.filter(({ asset }) => asset.bus === 'signal').map(slot => slot.asset.id))
                .toEqual(['signals.bowl-short.1', 'signals.bowl-short.1']);
            expect(availableMixSlots(score, { ...selection, chimes: false, notes: false })
                .every(({ asset }) => asset.bus === 'voice')).toBe(true);
        }
    });

    it('keeps a body reservation when its real dry span plus 650ms cannot fit', () => {
        const { score } = load('settle-into-support', rate, selected('4-4-6'));
        expect(score.reservations.some(item => item.id === 'body-cue-3')).toBe(true);
        const slots = availableMixSlots(score, selection);
        expect(slots.some(item => item.reservation.id === 'body-cue-3')).toBe(false);
        expect(slots.some(item => item.reservation.id === 'body-cue-4')).toBe(true);
    });

    it('starts on the exact frame, preserves stereo, and recovers the bed within the voice reservation', () => {
        const { score } = load('settle-into-support', rate, selected('5-5'));
        const start = rate * 145;
        const voice = asset('suite.body.face.v2', rate);
        const { clock, render, buses } = rig(score, selection, [voice], start - 2);
        clock.start();
        const { left, right } = render(5);
        expect(buses.get(start - 1).voice).toBe(0);
        expect(buses.get(start - 1).bedGain).toBe(1);
        expect(buses.get(start).voice).toBeCloseTo(.1);
        expect(buses.get(start).voiceRight).toBeCloseTo(.1);
        expect(left[2] - right[2]).toBeCloseTo(.12);
        render(voice.left.length + at(rate, .65));
        const dryEnd = start + voice.left.length;
        expect(buses.get(dryEnd - 1).bedGain).toBeCloseTo(10 ** (-3 / 20), 6);
        expect(buses.get(dryEnd).voice).toBe(0);
        expect(buses.get(dryEnd + at(rate, .65) - 1).bedGain).toBeCloseTo(1, 8);
    });

    it('drops an expired start and renders absent or muted speech without duck', () => {
        const { score } = load('settle-into-support', rate, selected('5-5'));
        const voice = asset('suite.body.face.v2', rate);
        for (const [delay, assets, voiceLevel] of [[1, [voice], 1], [0, [], 1], [0, [voice], 0]]) {
            const setup = { ...selection, levels: { ...selection.levels, voice: voiceLevel } };
            const start = rate * 145 + delay;
            const { clock, render, buses } = rig(score, setup, assets, start);
            clock.start();
            render(500);
            expect([...buses.values()].every(bus => bus.voice === 0 && bus.bedGain === 1)).toBe(true);
        }
    });

    it('requires finite, correctly sized, approved data and respects protected silence', () => {
        const { score } = load('settle-into-support', rate, selected('5-5'));
        const signal = asset('signals.bowl-short.1', rate, true);
        const { clock, render, buses } = rig(score, selection, [signal], rate * 465 - 1);
        clock.start();
        render(640);
        expect([...buses.values()].every(bus => bus.voice === 0 && bus.note === 0 && bus.signal === 0 && bus.bedGain === 1)).toBe(true);
        expect(() => rig(score, selection, [asset('signals.bowl', rate)])).toThrow(/Invalid preloaded/);
        signal.left[0] = Infinity;
        expect(() => rig(score, selection, [signal])).toThrow(/Invalid preloaded/);
        expect(() => rig(score, selection, [{ id: 'signals.bowl-short.1', left: new Float32Array(2) }])).toThrow(/Invalid preloaded/);
    });

    it('latches Natural, releases a current note, and preserves subsequent relaxation', () => {
        const { score } = load('settle-into-support', rate, selected('5-5'));
        const start = rate * 155, nextVoice = rate * 195;
        const { clock, buses, render } = rig(score, selection, [
            asset('felt.inhale', rate), asset('felt.exhale', rate), asset('suite.body.shoulders.v2', rate),
        ], start);
        clock.start();
        render(11);
        clock.natural();
        render(at(rate, .026));
        expect(buses.get(start).note).toBeGreaterThan(0);
        expect(buses.get(start + 11 + at(rate, .025)).note).toBe(0);
        // Jump only the test mixer forward using clock-sized blocks, retaining its Natural latch and bus cursors.
        buses.clear();
        while (clock.framePosition < nextVoice) {
            render(Math.min(rate, nextVoice - clock.framePosition));
            expect([...buses.values()].every(bus => bus.note === 0)).toBe(true);
            buses.clear();
        }
        render(1);
        expect(buses.get(nextVoice).voice).toBeGreaterThan(0);
        expect(clock.position().naturalAt).toBe(start + 11);
    });

    it('uses a common cosine Stop and keeps the scored endpoint and incomplete outcome during terminal fade', () => {
        const { launch, score } = load('settle-into-support', rate, selected('natural'));
        const start = score.frames - 129;
        const { clock, render, notices } = rig(score, selection, [], start);
        clock.start();
        clock.stop();
        const { left } = render(256);
        expect(left[0]).toBeCloseTo(.08, 6);
        expect(left[32]).toBeCloseTo(.08 * (.5 + .5 * Math.cos(Math.PI / 4)), 7);
        expect(left[128]).toBe(0);
        expect(left[129]).toBe(0);
        expect(notices.at(-1)).toMatchObject({ type: 'terminal', outcome: 'ended-early', position: { frame: launch.frames } });
        expect(authoredResult('terminal-stop', '2026-11-26T00:00:00Z', launch, clock.position(), 'ended-early',
            { version: orchestrationVersion, selection, loadedAssets: [] }).schema).toBe('bbw.authored-result/2.0.0');
    });
});
