import { describe, expect, it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { neutralTiming } from '../audio/acoustic/r21/authored/contract';
import { entranceContexts, entranceTemplate, mixDefaults, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { audibleEntry, auditionKey, gentleMargins, shapeAuditionEntry } from '../audio/acoustic/r21/authored/narration';
import { AuthoredMix, availableMixSlots } from '../audio/acoustic/r21/authored/orchestration';

const options = { ...neutralTiming, guidance: 'familiar', chime: true, note: true };
const candidate = { mode: 'fixture', playbackProfile: audibleEntry.id, notes: false, chimes: false,
    preparation: { tuning: 'quiet', space: 'room' }, levels: { ...mixDefaults, voice: .38 } };
const compile = (rate, timing = options) => JSON.parse(compileAuthored(entranceTemplate, rate, timing, 1, 1).scoreText);

describe.each([44100, 48000])('audible-entry audition at %i Hz', rate => {
    const n = ms => Math.round(ms * rate / 1000);
    const sample = (channel, at) => channel[n(at)];
    const { leading, trailing } = gentleMargins(rate);
    const sourceFrames = n(5440);

    it('attenuates audible edge samples smoothly with a floor and preserves the exact phrase body', () => {
        const source = new Float32Array(sourceFrames).fill(.125);
        const shaped = source.slice();
        shapeAuditionEntry(shaped, rate);
        expect(sample(shaped, 45)).toBeCloseTo(.085, 7);
        expect(sample(shaped, 60)).toBeGreaterThan(.085);
        expect(sample(shaped, 100)).toBeLessThan(.125);
        expect(shaped[n(135) - 1]).toBeCloseTo(.125, 7);
        expect(shaped.slice(n(135), n(5240) + 1)).toEqual(source.slice(n(135), n(5240) + 1));
        expect(sample(shaped, 5350)).toBeLessThan(.125);
        expect(shaped.at(-1)).toBeCloseTo(.085, 7);
        expect(shaped.every(x => x >= .08499999 && x <= .125)).toBe(true);
        expect(auditionKey(rate)).toEqual({ start: n(50), end: n(5240) });
    });

    it('uses only the pinned recording and sealed voice windows, preserves quiet scores and accounts for the complete tail', () => {
        const score = compile(rate);
        for (const [entranceContext, context] of Object.entries(entranceContexts)) {
            const selection = { ...candidate, entranceContext };
            const slots = availableMixSlots(score, selection);
            expect(slots).toHaveLength(1);
            const { reservation, asset } = slots[0];
            expect(asset.id).toBe(audibleEntry.assetId);
            expect(asset.sha256).toBe('6e357c760af2cc9d3efe4380988e8a95a794907a485f928cf0f8e9f4816fa247');
            expect(asset.decodedFrames[rate]).toBe(sourceFrames);
            expect(reservation.start_frame).toBe(context.startSeconds * rate);
            expect(sourceFrames + leading + trailing + n(asset.duckTailMs)).toBeLessThanOrEqual(reservation.end_frame - reservation.start_frame);
            if (context.reservation) {
                expect(reservation).toBe(score.reservations.find(slot => slot.id === context.reservation));
                expect(new AuthoredMix(score, { version: orchestrationVersion, selection, assets: [] }).evaluationEnd).toBeUndefined();
                expect(() => new AuthoredMix(score, { version: orchestrationVersion, selection, assets: [] }, undefined, rate))
                    .toThrow(/frame zero/);
            }
        }
        const choice = { ...candidate, entranceContext: 'quiet' };
        const shorter = { ...score, reservations: score.reservations.map(slot =>
            slot.id === 'body-cue-1' ? { ...slot, end_frame: slot.start_frame + 5 * rate } : slot) };
        expect(availableMixSlots(shorter, choice)).toHaveLength(0);
        expect(availableMixSlots(compile(rate, neutralTiming), choice)).toHaveLength(0);
        expect(() => availableMixSlots(score, { ...choice, mode: 'preparation' })).toThrow(/Invalid/);
        expect(() => availableMixSlots({ ...score, id: 'unrelated' }, choice)).toThrow(/Invalid/);
        const quietStage = score.stages.find(x => x.start_frame <= 145 * rate && x.end_frame > 145 * rate);
        expect(availableMixSlots({ ...score, stages: [{ ...quietStage, quiet: true }] }, choice)).toHaveLength(0);
    });

    it('keys only audible speech and renders exact bed alone for missing or muted audio', () => {
        const score = compile(rate), padded = new Float32Array(sourceFrames + leading + trailing);
        padded.fill(.1, leading, leading + sourceFrames);
        const render = (voice, hasAsset) => {
            let firstDuck = -1, lastDuck = -1, maxVoice = 0;
            const mixer = new AuthoredMix(score, { version: orchestrationVersion,
                selection: { ...candidate, levels: { ...mixDefaults, voice } },
                assets: hasAsset ? [{ id: audibleEntry.assetId, left: padded }] : [] },
            (frame, speech, _voiceR, _noteL, _noteR, _signalL, _signalR, _bedL, _bedR, gain) => {
                maxVoice = Math.max(speech, maxVoice);
                if (gain < 1) {
                    if (firstDuck < 0) firstDuck = frame;
                    lastDuck = frame;
                }
            });
            const onset = 4 * rate + leading;
            const left = new Float32Array(128), right = new Float32Array(128);
            for (let frame = 4 * rate; frame < 11 * rate; frame += left.length) {
                left.fill(.06); right.fill(-.03);
                mixer.render(left, right, frame, left.length);
                if (!hasAsset || !voice) expect(left[0]).toBe(Math.fround(.06));
            }
            return { firstDuck, lastDuck, maxVoice, onset };
        };
        const active = render(.38, true);
        expect(active.maxVoice).toBeCloseTo(.038);
        expect(active.firstDuck).toBe(active.onset + n(50));
        expect(active.lastDuck).toBeLessThanOrEqual(active.onset + n(5240) + n(650));
        for (const silent of [render(0, true), render(.38, false)])
            expect(silent).toMatchObject({ firstDuck: -1, lastDuck: -1, maxVoice: 0 });
    });
});
