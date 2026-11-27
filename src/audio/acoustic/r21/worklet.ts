import { processorName, verifySealedLaunch } from './launch';
import type { CaptureRequest, WorkletCommand, WorkletEvent } from './protocol';
import { sha256Ascii } from './sha256';
import { createCheckedRenderer, type RenderStereo } from './vendor/runtime/checked_renderer.mjs';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

const qaBuild = import.meta.env.MODE === 'r21-qa';
const fadeSeconds = 0.1;
class Capture {
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly timings: Float64Array;
    readonly startFrame: number;
    private timer?: BigInt64Array;
    private previousEnd?: number;
    private offset = 0;
    private blocks = 0;
    private gaps = 0;
    private quantum = 0;
    constructor(request: CaptureRequest) {
        if (!Number.isSafeInteger(request.length) || request.length < 1 || request.length > sampleRate * 12)
            throw new RangeError('Invalid capture length');
        this.startFrame = (request.checkpoint as { frame: number } | undefined)?.frame ?? 0;
        this.left = new Float32Array(request.length);
        this.right = new Float32Array(request.length);
        this.timings = new Float64Array(request.length);
        if (request.timingClock) this.timer = new BigInt64Array(request.timingClock);
    }
    now() {
        if (globalThis.performance) return globalThis.performance.now();
        if (this.timer) return Number(Atomics.load(this.timer, 0)) / 1000;
        return Date.now();
    }
    remaining() { return this.left.length - this.offset; }
    write(left: Float32Array, right: Float32Array, quantum: number, start: number) {
        if (this.previousEnd !== undefined && currentFrame !== this.previousEnd) this.gaps++;
        this.previousEnd = currentFrame + quantum;
        this.quantum = quantum;
        this.left.set(left, this.offset);
        this.right.set(right, this.offset);
        this.offset += left.length;
        this.timings[this.blocks++] = this.now() - start;
    }
    finish(port: MessagePort) {
        port.postMessage({
            type: 'capture', left: this.left.subarray(0, this.offset), right: this.right.subarray(0, this.offset),
            timings: this.timings.subarray(0, this.blocks), startFrame: this.startFrame,
            rendered: this.offset, gaps: this.gaps, quantum: this.quantum, rate: sampleRate,
            clock: globalThis.performance ? 'worklet performance.now' : this.timer ? 'shared worker clock' : 'Date.now',
        } satisfies WorkletEvent, [this.left.buffer, this.right.buffer, this.timings.buffer]);
    }
}

class IntegratedAcousticR21 extends AudioWorkletProcessor {
    private renderer?: RenderStereo;
    private state: 'new' | 'verifying' | 'ready' | 'playing' | 'done' = 'new';
    private frame = 0;
    private total = 0;
    private progress = 0;
    private fadeLength = Math.round(sampleRate * fadeSeconds);
    private fadeRemaining?: number;
    private capture?: Capture;
    constructor() {
        super();
        this.port.onmessage = (event: MessageEvent<WorkletCommand>) => {
            const message = event.data;
            if (message?.type === 'prepare' && this.state === 'new') {
                void this.prepare(message);
            } else if (message?.type === 'start' && this.state === 'ready') {
                this.state = 'playing';
            } else if (message?.type === 'stop') {
                if (this.state !== 'playing') this.end(false);
                else this.fadeRemaining ??= this.fadeLength;
            } else if (message?.type === 'dispose') {
                this.state = 'done';
                this.renderer = undefined;
                this.capture = undefined;
                this.port.close();
            }
        };
    }
    private send(event: WorkletEvent) { this.port.postMessage(event); }
    private async prepare(message: Extract<WorkletCommand, { type: 'prepare' }>) {
        this.state = 'verifying';
        try {
            if (message.capture !== undefined && !qaBuild) throw new Error('Capture initialization is unavailable.');
            const verified = await verifySealedLaunch(message.launch, sampleRate, sha256Ascii, message.programId);
            if (this.state !== 'verifying') return;
            const request = qaBuild ? message.capture : undefined;
            this.renderer = createCheckedRenderer(verified, 'integrated', request?.checkpoint);
            if (request) this.capture = new Capture(request);
            this.frame = this.capture?.startFrame ?? 0;
            this.total = verified.frames;
            this.state = 'ready';
            this.send({ type: 'ready' });
        } catch (error) {
            if (this.state === 'verifying')
                this.fail(error instanceof Error ? error.message : 'Audio verification failed.');
        }
    }
    private end(complete: boolean) {
        if (this.state === 'done') return;
        this.state = 'done';
        this.renderer = undefined;
        this.capture?.finish(this.port);
        this.capture = undefined;
        this.send({ type: 'ended', complete, rendered: this.frame });
    }
    private fail(reason: string) {
        this.state = 'done';
        this.renderer = undefined;
        this.capture = undefined;
        this.send({ type: 'error', reason });
    }
    process(_input: Float32Array[][], outputs: Float32Array[][]) {
        if (this.state !== 'playing' || !this.renderer) return this.state !== 'done';
        const [left, right] = outputs[0] ?? [];
        if (!left || !right || left.length !== right.length || !left.length) {
            this.fail('Stereo output is unavailable.');
            return false;
        }
        const started = this.capture?.now() ?? 0;
        const length = Math.min(left.length, this.total - this.frame,
            this.fadeRemaining ?? Infinity, this.capture?.remaining() ?? Infinity);
        const l = length === left.length ? left : left.subarray(0, length);
        const r = length === right.length ? right : right.subarray(0, length);
        this.renderer(l, r);
        if (this.fadeRemaining !== undefined) {
            for (let i = 0; i < length; ++i) {
                const gain = 0.5 - 0.5 * Math.cos(Math.PI * (this.fadeRemaining - i - 1) / this.fadeLength);
                l[i] *= gain;
                r[i] *= gain;
            }
            this.fadeRemaining -= length;
        }
        if (length < left.length) {
            left.fill(0, length);
            right.fill(0, length);
        }
        this.capture?.write(l, r, left.length, started);
        this.frame += length;
        if (this.frame === this.total || this.fadeRemaining === 0 || this.capture?.remaining() === 0) {
            this.end(this.frame === this.total);
            return false;
        }
        this.progress += length;
        if (this.progress >= sampleRate / 4) {
            this.progress = 0;
            this.send({ type: 'progress', rendered: this.frame });
        }
        return true;
    }
}

registerProcessor(processorName, IntegratedAcousticR21);
