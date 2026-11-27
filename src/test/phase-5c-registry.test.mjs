import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderer as optimized } from '../audio/acoustic/r21/kernel.mjs';
import { createRenderer as frozen } from '../audio/acoustic/r21/vendor/engine/r2/validation/r2_core.mjs';
import { createCheckedRenderer } from '../audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import { verifySealedLaunch } from '../audio/acoustic/r21/launch';
import { sha256Ascii } from '../audio/acoustic/r21/sha256';
import {
    acousticIdentities, directedGraph, journeyProgramRegistry, getProgram, getProgramRate, previewPrograms,
    defaultPreviewProgram,
} from '../audio/acoustic/r21/registry';
import launches44 from '../audio/acoustic/r21/registry/launches-44100.json';
import launches48 from '../audio/acoustic/r21/registry/launches-48000.json';
import reference from './fixtures/phase-5c-r21-reference.json';

const rates = [44100, 48000];
const launches = { 44100: launches44, 48000: launches48 };
const lookup = (id, rate) => launches[rate][getProgramRate(id, rate).programSha256];
const hash = s => createHash('sha256').update(s).digest('hex');
const tolerance = 3e-7;

function compareReference(reader, reference, quantum) {
    const pcm = Buffer.from(reference, 'base64');
    const frames = pcm.length / 8;
    const left = new Float32Array(frames), right = new Float32Array(frames);
    for (let start = 0; start < frames; start += quantum)
        reader(left.subarray(start, start + quantum), right.subarray(start, start + quantum));
    let error = 0;
    for (let i = 0; i < frames; i++) {
        error = Math.max(error, Math.abs(left[i] - pcm.readFloatLE(i * 8)), Math.abs(right[i] - pcm.readFloatLE(i * 8 + 4)));
    }
    expect(Number.isFinite(error)).toBe(true);
    expect(error).toBeLessThan(tolerance);
    return [left, right];
}

describe('Phase 5C sealed acoustic registry', () => {
    beforeEach(() => vi.stubGlobal('crypto', webcrypto));
    afterEach(() => vi.unstubAllGlobals());

    it('freezes seven canonical identities and exact linked controls', () => {
        const identities = Object.values(acousticIdentities.identities);
        expect(identities.map(x => x.level)).toEqual([10, 12, 15, 21, 23, 25, 27]);
        expect(acousticIdentities.preparation).toBe('warm-first');
        expect(Object.isFrozen(acousticIdentities.identities)).toBe(true);
        for (const identity of identities) {
            expect(Object.isFrozen(identity.values)).toBe(true);
            expect(identity.classification).toBe('design_proposal');
            expect(identity.values['tones.octave.left_hz']).toBeCloseTo(identity.values['tones.base.left_hz'] * 2, 9);
            expect(identity.values['masker.local_center_hz']).toBeCloseTo(identity.values['tones.base.left_hz'] * 1.29, 9);
            expect(identity.source_sha256).toMatch(/^[a-f0-9]{64}$/);
        }
    });

    it('keeps 18 directed edges and an independent stabilization, dwell and quiet return', () => {
        expect(Object.keys(directedGraph.edges)).toHaveLength(18);
        expect(directedGraph.edges['10-to-15-direct'].from).toBe('f10.design.stable');
        expect(directedGraph.edges['10-to-15-direct'].to).toBe('f15.design.stable');
        expect(directedGraph.edges['15-to-10-direct']).toBeUndefined();
        expect(directedGraph.edges['10-to-27']).toBeUndefined();
        for (const edge of Object.values(directedGraph.edges)) {
            expect(directedGraph.nodes[edge.from]).toBeDefined();
            expect(directedGraph.nodes[edge.to]).toBeDefined();
            expect(edge.duration.minimum).toBeLessThanOrEqual(edge.duration.recommended);
            expect(edge.duration.recommended).toBeLessThanOrEqual(edge.duration.maximum);
            expect(Object.isFrozen(edge.automation)).toBe(true);
        }
        expect(directedGraph.nodes['f21.design.stable']).toMatchObject({ minimum_stabilization_seconds: 70, min_sustained_seconds: 240 });
        expect(directedGraph.return_law).toMatchObject({ budget_s: 180, reorientation_s: 20, quiet_min_s: 15, terminal_fade_s: 15 });
    });

    it('keeps the accepted focus preview and limits the local selector to representative journeys', () => {
        expect(previewPrograms[0]).toMatchObject({ id: defaultPreviewProgram, durationMs: 3240000 });
        expect(previewPrograms.map(x => x.id)).toEqual([defaultPreviewProgram, 'room-to-notice', 'room-to-begin-again',
            'living-substrate.warmth-returns', 'living-substrate.space-between']);
        expect(getProgram('room-to-begin-again')).toMatchObject({ durationMs: 3900000, route: [10, 12, 15, 21, 23, 25, 27] });
        expect(journeyProgramRegistry.programs).toHaveLength(12);
        for (const rate of rates) {
            expect(getProgramRate('room-to-begin-again', rate).frames).toBe(3900 * rate);
            expect(getProgramRate('maps-and-margins', rate).programSha256).toBe(getProgramRate(defaultPreviewProgram, rate).programSha256);
            expect(getProgramRate('settle-into-support', rate).programSha256).toBe(getProgramRate('living-substrate.stillpoint', rate).programSha256);
            expect(getProgramRate('settle-into-support', rate).transportSha256).not.toBe(getProgramRate('living-substrate.stillpoint', rate).transportSha256);
        }
    });

    for (const item of journeyProgramRegistry.programs) {
        for (const rate of rates) {
            it(`verifies exact bytes, protected tuning, checkpoint and last sample for ${item.id} at ${rate}`, async () => {
                const record = getProgramRate(item.id, rate);
                const launch = lookup(item.id, rate);
                expect(Object.isFrozen(record)).toBe(true);
                expect(hash(launch.program_json)).toBe(record.programSha256);
                expect(record.transportSha256).toMatch(/^[a-f0-9]{64}$/);
                const window = await verifySealedLaunch(launch, rate, undefined, item.id);
                const verified = await verifySealedLaunch(launch, rate, sha256Ascii, item.id);
                expect(window).toEqual(verified);
                const program = JSON.parse(launch.program_json);
                expect(verified.frames).toBe(item.durationMs * rate / 1000);
                expect(program.seed_u32).toBe(record.seed);
                for (const [name, lane] of Object.entries(program.curves)) {
                    if (!name.startsWith('tones.') || !name.endsWith('gain')) continue;
                    let value = lane.initial;
                    for (const [a, b, delta] of lane.curves_frames) {
                        expect(b <= 465 * rate || a >= 555 * rate).toBe(true);
                        if (b <= 465 * rate) value += delta;
                    }
                    expect(value).toBeCloseTo(0, 12);
                }
                const row = reference.terminal.find(x => x.id === item.id && x.rate === rate);
                expect(row.checkpoint.frame + 513).toBe(verified.frames);
                const reader = createCheckedRenderer(verified, 'integrated', row.checkpoint);
                const pcm = compareReference(reader, row.pcm, 128);
                expect(pcm.every(ear => ear.at(-1) === 0)).toBe(true);
                expect(pcm).toEqual(compareReference(frozen(program, 'integrated', row.checkpoint), row.pcm, 257));
                expect(() => reader(new Float32Array(1), new Float32Array(1))).toThrow();
                expect(() => createCheckedRenderer(verified, 'integrated', { ...row.checkpoint, fs: 0 })).toThrow();
            });
        }
    }

    for (const row of reference.probes) {
        it(`retains split and reference parity for ${row.id} at ${row.rate}`, () => {
            const first = compareReference(optimized(row.program, 'integrated', row.checkpoint), row.pcm, 128);
            const original = compareReference(frozen(row.program, 'integrated', row.checkpoint), row.pcm, 257);
            expect(first).toEqual(original);
        });
    }

    it('accounts for every identity and directed edge at both rates', () => {
        const expected = [...Object.keys(acousticIdentities.identities), ...Object.keys(directedGraph.edges)]
            .flatMap(id => rates.map(rate => `${id}/${rate}`)).sort();
        expect(reference.probes.map(x => `${x.id}/${x.rate}`).sort()).toEqual(expected);
        expect(reference.terminal).toHaveLength(24);
    });

    it('rejects a valid launch for the wrong journey, wrong rate and unauthorized selection', async () => {
        const launch = lookup('room-to-begin-again', 48000);
        await expect(verifySealedLaunch(launch, 44100, sha256Ascii, 'room-to-begin-again')).rejects.toThrow();
        await expect(verifySealedLaunch(launch, 48000, sha256Ascii, 'room-to-notice')).rejects.toThrow();
        await expect(verifySealedLaunch(launch, 48000, sha256Ascii, 'constructor')).rejects.toThrow();
        const diagnostic = reference.probes.find(x => x.rate === 48000);
        const program_json = JSON.stringify(diagnostic.program);
        const selfConsistent = { ...launch, frames: diagnostic.program.frames, program_json, program_sha256: hash(program_json) };
        await expect(verifySealedLaunch(selfConsistent, 48000, sha256Ascii, 'room-to-begin-again')).rejects.toThrow();
    });
});
