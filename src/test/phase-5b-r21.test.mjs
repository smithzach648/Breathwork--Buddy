import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifySealedLaunch } from '../audio/acoustic/r21/launch';
import { sha256Ascii } from '../audio/acoustic/r21/sha256';
import { createRenderer } from '../audio/acoustic/r21/kernel.mjs';
import { createCheckedRenderer } from '../audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';
import { createRenderer as createFrozenRenderer } from '../audio/acoustic/r21/vendor/engine/r2/validation/r2_core.mjs';
import launch44 from '../audio/acoustic/r21/vendor/runtime/focus-21-44100.launch.json';
import launch48 from '../audio/acoustic/r21/vendor/runtime/focus-21-48000.launch.json';
import references from './fixtures/phase-5b-r21-reference.json';

const tolerance = 3e-7;
const hash = content => createHash('sha256').update(content).digest('hex');
const vendor = 'src/audio/acoustic/r21/vendor/';
const stereo = frames => [new Float32Array(frames), new Float32Array(frames)];
const inputs = [
    [44100, launch44, references['44100']],
    [48000, launch48, references['48000']],
];

describe('Phase 5B sealed acoustic runtime', () => {
    beforeEach(() => vi.stubGlobal('crypto', webcrypto));
    afterEach(() => vi.unstubAllGlobals());
    it('keeps the reference DSP, original launch envelopes and transports byte-for-byte', () => {
        const pins = {
            'engine/r2/validation/r2_core.mjs': '1c899ac5c05d46e3fac07b031c18a866c04c976440395148750c952eedd0d680',
            'runtime/focus-21-44100.launch.json': 'b26e16284ee4319001e89cb06f5a9ed79b22310c1a6c9739a78aba9681bbf7eb',
            'runtime/focus-21-48000.launch.json': '02dd8593b2be6ecab14f7fa1f47a02a6763864d886665acb73df6d49b228109f',
            'runtime/focus-21-44100.transport.json': '4bd6547f6c02f83ec6a229ab116707bd05f992ca98880f25ebb1ba67962fc6db',
            'runtime/focus-21-48000.transport.json': '3457e4c9e7b56d1b19a6440a5286745bb6bd5b803c24b5263a4c9bd21d780595',
        };
        for (const [path, expected] of Object.entries(pins))
            expect(hash(readFileSync(vendor + path))).toBe(expected);
    });

    it('matches independent SHA-256 padding vectors and rejects unsupported encodings', () => {
        for (const input of ['', 'abc', ...[55, 56, 63, 64, 65, 121, 512].map(n => 'a'.repeat(n))])
            expect(sha256Ascii(input)).toBe(hash(input));
        expect(() => sha256Ascii('é')).toThrow();
        expect(() => sha256Ascii('a'.repeat(262145))).toThrow();
    });

    for (const [rate, launch, reference] of inputs) {
        describe(`${rate} Hz`, () => {
            it('independently hashes the exact inner string in each realm and rejects modified or unauthorized data', async () => {
                expect(hash(launch.program_json)).toBe(reference.programSha256);
                expect((await verifySealedLaunch(launch, rate)).program_sha256).toBe(reference.programSha256);
                expect((await verifySealedLaunch(launch, rate, sha256Ascii)).program_sha256).toBe(reference.programSha256);
                const text = launch.program_json + ' ';
                for (const invalid of [
                    null, { ...launch, schema: 'unknown' },
                    { ...launch, fs: 96000 }, { ...launch, frames: launch.frames - 1 },
                    { ...launch, program_json: launch.program_json.slice(0, -1) },
                    { ...launch, program_json: text }, { ...launch, program_json: text, program_sha256: hash(text) },
                ])
                    await expect(verifySealedLaunch(invalid, rate, sha256Ascii)).rejects.toThrow();
                await expect(verifySealedLaunch(launch, rate === 48000 ? 44100 : 48000)).rejects.toThrow();
                await expect(verifySealedLaunch(launch, 96000)).rejects.toThrow();
            });

            it('rejects cloned verifications and incompatible filter histories', async () => {
                const verified = await verifySealedLaunch(launch, rate);
                const cp = reference.cases.find(value => value.checkpoint)?.checkpoint;
                if (!cp) throw new Error('Missing reference checkpoint');
                expect(() => createCheckedRenderer(structuredClone(verified))).toThrow(/verified in this runtime/);
                for (const invalid of [
                    { ...cp, schema: 'unknown' }, { ...cp, frame: launch.frames + 1 }, { ...cp, fs: 1 },
                    { ...cp, program_frames: launch.frames - 1 }, { ...cp, program_sha256: '0'.repeat(64) },
                    { ...cp, blend_mode: 'uncoupled' }, { ...cp, filter_state: [] },
                    { ...cp, filter_state: cp.filter_state.map((group, i) => i ? group : [[[Infinity, 0], [0, 0]]]) },
                ])
                    expect(() => createCheckedRenderer(verified, 'integrated', invalid)).toThrow();
            });

            it('preserves ear assignment and integrated phase through a signed beat crossing', () => {
                // Isolated numerical diagnostic. A mutable synthetic program never enters the checked loader.
                const program = JSON.parse(launch.program_json);
                const field = (initial, delta = 0) => ({
                    initial, final: initial + delta, curves_frames: delta ? [[100, 1300, delta]] : [],
                });
                program.oscillators = { base: [[1, 1]] };
                program.curves['tones.base.left_hz'] = field(200);
                program.curves['tones.base.signed_delta_hz'] = field(-3, 7);
                program.curves['tones.base.peak_gain'] = field(0.1);
                program.curves['motion.common_am_db_pp'] = field(0);
                program.curves['output.trim'] = field(1);
                const [left, right] = stereo(3001);
                const render = createRenderer(program);
                render(left.subarray(0, 701), right.subarray(0, 701), true);
                render(left.subarray(701), right.subarray(701), true);
                let maximum = 0;
                for (let frame = 0; frame < left.length; frame++) {
                    const p = Math.min(1, Math.max(0, (frame - 100) / 1200));
                    const integral = -3 * frame + 7 * (1200 * (p ** 3 - p ** 4 / 2) + Math.max(0, frame - 1300));
                    const expectedLeft = 0.1 * Math.sin(2 * Math.PI * 200 * frame / rate);
                    const expectedRight = 0.1 * Math.sin(2 * Math.PI * (200 * frame + integral) / rate);
                    maximum = Math.max(maximum, Math.abs(left[frame] - expectedLeft), Math.abs(right[frame] - expectedRight));
                }
                expect(maximum).toBeLessThan(tolerance);
            });

            for (const fixture of reference.cases) {
                it(`matches ${fixture.label} independently and across render partitions`, async () => {
                    const verified = await verifySealedLaunch(launch, rate, sha256Ascii);
                    const pcm = Buffer.from(fixture.pcm24, 'base64');
                    const size = pcm.length / 6;
                    const first = stereo(size);
                    createCheckedRenderer(verified, 'integrated', fixture.checkpoint)(...first);
                    const frozen = createFrozenRenderer(JSON.parse(launch.program_json), 'integrated', fixture.checkpoint);
                    const original = stereo(size);
                    frozen(...original);
                    expect(first).toEqual(original);
                    const toneOnly = stereo(size), frozenTones = stereo(size);
                    createCheckedRenderer(verified, 'integrated', fixture.checkpoint)(...toneOnly, true);
                    createFrozenRenderer(JSON.parse(launch.program_json), 'integrated', fixture.checkpoint)(...frozenTones, true);
                    expect(toneOnly).toEqual(frozenTones);
                    for (const quantum of [1, 128, 257, 511]) {
                        const reader = createCheckedRenderer(verified, 'integrated', fixture.checkpoint);
                        const [left, right] = stereo(size);
                        for (let offset = 0; offset < size; offset += quantum)
                            reader(left.subarray(offset, offset + quantum), right.subarray(offset, offset + quantum));
                        expect(left).toEqual(first[0]);
                        expect(right).toEqual(first[1]);
                    }
                    let maximum = 0;
                    for (const [ear, samples] of first.entries()) {
                        for (let i = 0; i < size; i++)
                            maximum = Math.max(maximum, Math.abs(samples[i] - pcm.readIntLE(i * 6 + ear * 3, 3) / 2 ** 23));
                    }
                    expect(Number.isFinite(maximum)).toBe(true);
                    expect(maximum).toBeLessThan(tolerance);
                    if (fixture.frame + size === launch.frames) {
                        expect(first.every(ear => ear.at(-1) === 0)).toBe(true);
                        const reader = createCheckedRenderer(verified, 'integrated', fixture.checkpoint);
                        reader(...stereo(size));
                        expect(() => reader(...stereo(1))).toThrow();
                    }
                });
            }
        });
    }
});
