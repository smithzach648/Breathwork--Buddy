import { verifySealedLaunch } from '../launch';
import { sha256Ascii } from '../sha256';
import { createCheckedRenderer, validateCheckpoint, type VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';
import { authoredProcessor, verifyAuthoredScore } from './contract';
import { AuthoredClock, type ClockNotice } from './clock';
import type { AuthoredCommand, AuthoredEvent, DiagnosticCapture } from './protocol';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
const qa = import.meta.env.MODE === 'r21-qa';

class AuthoredCapture {
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly outLeft: Float32Array;
    readonly outRight: Float32Array;
    readonly timings: Float64Array;
    private readonly timer?: BigInt64Array;
    private offset = 0;
    private blocks = 0;
    private previous?: number;
    private gaps = 0;
    private quantum = 0;
    constructor(length: number, readonly startFrame: number, clock?: SharedArrayBuffer) {
        if (!Number.isInteger(length) || length < 1 || length > sampleRate * 12)
            throw new Error('Invalid authored capture size.');
        this.left = new Float32Array(length);
        this.right = new Float32Array(length);
        this.outLeft = new Float32Array(length);
        this.outRight = new Float32Array(length);
        this.timings = new Float64Array(length);
        if (clock) this.timer = new BigInt64Array(clock);
    }
    now() {
        if (globalThis.performance) return globalThis.performance.now();
        return this.timer ? Number(Atomics.load(this.timer, 0)) / 1000 : Date.now();
    }
    tap = (left: Float32Array, right: Float32Array, stage: 'raw' | 'output', count: number) => {
        const length = Math.min(count, this.left.length - this.offset);
        const [l, r] = stage === 'raw' ? [this.left, this.right] : [this.outLeft, this.outRight];
        l.set(left.subarray(0, length), this.offset);
        r.set(right.subarray(0, length), this.offset);
        if (stage === 'output') this.offset += length;
    };
    measure(count: number, quantum: number, began: number) {
        if (!count) { this.previous = undefined; return; }
        if (this.previous !== undefined && this.previous !== currentFrame) this.gaps++;
        this.previous = currentFrame + quantum;
        this.quantum = quantum;
        if (this.blocks < this.timings.length) this.timings[this.blocks++] = this.now() - began;
    }
    send(port: MessagePort) {
        const ears = [this.left, this.right, this.outLeft, this.outRight];
        port.postMessage({
            type: 'capture', raw: ears.slice(0, 2).map(ear => ear.subarray(0, this.offset)),
            output: ears.slice(2).map(ear => ear.subarray(0, this.offset)),
            timings: this.timings.subarray(0, this.blocks), startFrame: this.startFrame,
            frames: this.offset, gaps: this.gaps, rate: sampleRate, quantum: this.quantum,
        }, [...ears.map(ear => ear.buffer), this.timings.buffer]);
    }
}

class AuthoredProcessor extends AudioWorkletProcessor {
    private clock?: AuthoredClock;
    private verified?: VerifiedLaunch;
    private capture?: AuthoredCapture;
    private initial: 'new' | 'verifying' | 'ready' | 'disposed' = 'new';
    constructor() {
        super();
        this.port.onmessage = ({ data }: MessageEvent<AuthoredCommand>) => {
            try {
                if (data.type === 'prepare' && this.initial === 'new') void this.prepare(data);
                if (data.type === 'dispose') {
                    this.initial = 'disposed';
                    this.clock = undefined;
                    this.verified = undefined;
                    this.capture = undefined;
                    this.port.close();
                } else if (data.type === 'start' || data.type === 'pause' || data.type === 'resume' ||
                    data.type === 'stop' || data.type === 'natural' || data.type === 'interrupt') {
                    this.clock?.[data.type]();
                }
            } catch (error) { this.fault(error); }
        };
    }
    private send(event: AuthoredEvent) { this.port.postMessage(event); }
    private async prepare(message: Extract<AuthoredCommand, { type: 'prepare' }>) {
        this.initial = 'verifying';
        try {
            if (message.capture !== undefined && !qa) throw new Error('Checkpoint injection is unavailable.');
            const verified = await verifySealedLaunch(message.program, sampleRate, sha256Ascii, message.launch.templateId);
            const timing = await verifyAuthoredScore(message.launch, message.scoreText, sampleRate, sha256Ascii);
            if (this.initial !== 'verifying') return;
            const capture: DiagnosticCapture | undefined = qa ? message.capture : undefined;
            const renderer = createCheckedRenderer(verified, 'integrated', capture?.checkpoint);
            this.verified = verified;
            const start = (capture?.checkpoint as { frame?: number } | undefined)?.frame ?? 0;
            if (capture) this.capture = new AuthoredCapture(capture.length, start, capture.timingClock);
            this.clock = new AuthoredClock(timing.score, timing.launch.transportSha256, renderer,
                state => createCheckedRenderer(verified, 'integrated', state),
                notice => this.onNotice(notice), entry => this.send({ type: 'trace', entry }), start);
            this.initial = 'ready';
            this.send({ type: 'state', status: 'ready', position: this.clock.position() });
        } catch (error) {
            if (this.initial === 'verifying') this.fault(error);
        }
    }
    private onNotice(notice: ClockNotice) {
        if (notice.type === 'state' && (notice.status === 'paused' || notice.status === 'interrupted')) {
            const clock = this.clock!, verified = this.verified!;
            const frozen = notice.status;
            // Freeze in process() and export the bounded warm state in a separate microtask.
            void Promise.resolve().then(() => {
                if (this.clock !== clock || clock.status !== frozen) return;
                try {
                    const checkpoint = clock.checkpoint();
                    validateCheckpoint(verified, 'integrated', checkpoint.renderer);
                    this.send({ type: 'frozen', reason: frozen === 'paused' ? 'pause' : 'interruption',
                        position: notice.position, checkpoint });
                } catch (error) { this.fault(error); }
            });
        } else {
            this.send(notice);
        }
    }
    private fault(error: unknown) {
        this.initial = 'disposed';
        this.clock = undefined;
        this.verified = undefined;
        this.capture = undefined;
        this.send({ type: 'fault', error: error instanceof Error ? error.message : 'Authored playback failed.' });
    }
    process(_input: Float32Array[][], outputs: Float32Array[][]) {
        if (!this.clock) return this.initial !== 'disposed';
        const [left, right] = outputs[0];
        const began = this.capture?.now() ?? 0;
        const length = this.clock.render(left, right, this.capture?.tap);
        this.capture?.measure(length, left.length, began);
        if (this.clock.status === 'completed' || this.clock.status === 'ended-early') {
            this.capture?.send(this.port);
            this.capture = undefined;
            this.clock = undefined;
            this.verified = undefined;
            return false;
        }
        return true;
    }
}
registerProcessor(authoredProcessor, AuthoredProcessor);
