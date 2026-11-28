import { verifySealedLaunch } from '../launch';
import { sha256Ascii } from '../sha256';
import { createCheckedRenderer, validateCheckpoint, type VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';
import { authoredProcessor, verifyAuthoredScore } from './contract';
import { AuthoredClock, type ClockNotice } from './clock';
import type { AuthoredCommand, AuthoredEvent, DiagnosticCapture } from './protocol';
import { AuthoredMix } from './orchestration';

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
    private kernelTimings?: Float64Array;
    private kernelBegan = 0;
    private offset = 0;
    private blocks = 0;
    private processed = 0;
    private callbacks = 0;
    private previous?: number;
    private gaps = 0;
    private firstGap?: { expected: number; actual: number; scored: number };
    private quantum = 0;
    private buses?: Float32Array[];
    private protected?: readonly [number, number];
    private protectedFrames = 0;
    private protectedSupplementalPeak = 0;
    private protectedGainDeviation = 0;
    private peak = 0;
    private nonfinite = 0;
    constructor(length: number, readonly startFrame: number, clock?: SharedArrayBuffer, readonly timingOnly = false,
        profileKernel = false) {
        if (!Number.isInteger(length) || length < 1 || length > sampleRate * 16)
            throw new Error('Invalid authored capture size.');
        const pcmLength = timingOnly ? 0 : length;
        this.left = new Float32Array(pcmLength);
        this.right = new Float32Array(pcmLength);
        this.outLeft = new Float32Array(pcmLength);
        this.outRight = new Float32Array(pcmLength);
        this.timings = new Float64Array(timingOnly ? Math.ceil(length / 32) : length);
        if (profileKernel) this.kernelTimings = new Float64Array(Math.ceil(length / 32));
        if (clock) this.timer = new BigInt64Array(clock);
    }
    now() {
        if (globalThis.performance) return globalThis.performance.now();
        return this.timer ? Number(Atomics.load(this.timer, 0)) / 1000 : Date.now();
    }
    get kernelTap() { return this.kernelTimings ? this.measureKernel : undefined; }
    private measureKernel = (inside: boolean) => {
        if (inside) this.kernelBegan = this.now();
        else if (this.blocks < this.kernelTimings!.length) this.kernelTimings![this.blocks] = this.now() - this.kernelBegan;
    };
    tap = (left: Float32Array, right: Float32Array, stage: 'raw' | 'output', count: number) => {
        const length = Math.min(count, this.left.length - this.offset);
        const [l, r] = stage === 'raw' ? [this.left, this.right] : [this.outLeft, this.outRight];
        l.set(left.subarray(0, length), this.offset);
        r.set(right.subarray(0, length), this.offset);
        if (stage === 'output') {
            this.offset += length;
            if (this.protected) for (let i = 0; i < count; i++) {
                if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) this.nonfinite++;
                else this.peak = Math.max(this.peak, Math.abs(left[i]), Math.abs(right[i]));
            }
        }
    };
    measure(count: number, quantum: number, began: number) {
        if (!count) { this.previous = undefined; return; }
        if (this.previous !== undefined && this.previous !== currentFrame) {
            this.gaps++;
            this.firstGap ??= { expected: this.previous, actual: currentFrame, scored: this.startFrame + this.processed };
        }
        this.processed += count;
        this.callbacks++;
        this.previous = currentFrame + quantum;
        this.quantum = quantum;
        if (this.blocks < this.timings.length) this.timings[this.blocks++] = this.now() - began;
    }
    enableBuses() {
        this.buses = Array.from({ length: 9 }, () => new Float32Array(this.left.length));
    }
    enableAudit(protectedInterval: readonly [number, number]) { this.protected = protectedInterval; }
    get busTap() { return this.buses ? this.collectBusSample : this.protected ? this.auditBusSample : undefined; }
    private auditBusSample = (frame: number, voiceL: number, voiceR: number, noteL: number, noteR: number,
        signalL: number, signalR: number, _bedL: number, _bedR: number, gain: number) => {
        if (frame < this.protected![0] || frame >= this.protected![1]) return;
        this.protectedFrames++;
        this.protectedSupplementalPeak = Math.max(this.protectedSupplementalPeak, Math.abs(voiceL), Math.abs(voiceR),
            Math.abs(noteL), Math.abs(noteR), Math.abs(signalL), Math.abs(signalR));
        this.protectedGainDeviation = Math.max(this.protectedGainDeviation, Math.abs(1 - gain));
    };
    private collectBusSample = (frame: number, voiceL: number, voiceR: number, noteL: number, noteR: number,
        signalL: number, signalR: number, bedL: number, bedR: number, gain: number) => {
        const i = frame - this.startFrame;
        const b = this.buses!;
        if (i >= b[0].length) return;
        b[0][i] = voiceL; b[1][i] = voiceR;
        b[2][i] = noteL; b[3][i] = noteR;
        b[4][i] = signalL; b[5][i] = signalR;
        b[6][i] = bedL; b[7][i] = bedR; b[8][i] = gain;
    };
    send(port: MessagePort) {
        const ears = [this.left, this.right, this.outLeft, this.outRight];
        port.postMessage({
            type: 'capture', raw: ears.slice(0, 2).map(ear => ear.subarray(0, this.offset)),
            output: ears.slice(2).map(ear => ear.subarray(0, this.offset)),
            timings: this.timings.subarray(0, this.blocks), kernelTimings: this.kernelTimings?.subarray(0, this.blocks),
            startFrame: this.startFrame,
            frames: this.offset, processed: this.processed, callbacks: this.callbacks,
            gaps: this.gaps, firstGap: this.firstGap, rate: sampleRate, quantum: this.quantum,
            ...(this.buses ? { buses: this.buses.map(bus => bus.subarray(0, this.offset)) } : {}),
            ...(this.protected ? { audit: { peak: this.peak, nonfinite: this.nonfinite, protectedFrames: this.protectedFrames,
                protectedSupplementalPeak: this.protectedSupplementalPeak, protectedGainDeviation: this.protectedGainDeviation } } : {}),
        }, [...ears.map(ear => ear.buffer), this.timings.buffer, ...(this.kernelTimings ? [this.kernelTimings.buffer] : []), ...(this.buses?.map(bus => bus.buffer) ?? [])]);
    }
}

class AuthoredProcessor extends AudioWorkletProcessor {
    private clock?: AuthoredClock;
    private mix?: AuthoredMix;
    private stopFrame?: number;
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
                    this.mix = undefined;
                    this.verified = undefined;
                    this.capture = undefined;
                    this.port.close();
                } else if (data.type === 'levels') {
                    this.mix?.levels(data.levels);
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
            if (capture) this.capture = new AuthoredCapture(capture.length, start, capture.timingClock, capture.timingOnly, capture.profileKernel);
            if (capture?.buses) this.capture!.enableBuses();
            if (capture?.audit) this.capture!.enableAudit(timing.score.protected);
            if (capture?.stopFrame !== undefined) {
                if (!Number.isSafeInteger(capture.stopFrame) || capture.stopFrame < start || capture.stopFrame >= timing.score.frames)
                    throw new Error('Invalid diagnostic Stop position.');
                this.stopFrame = capture.stopFrame;
            }
            if (capture?.auditionFromCheckpoint && (!capture.checkpoint || !message.mix?.selection.playbackProfile))
                throw new Error('A narration audition needs a verified warm checkpoint and playback profile.');
            if (message.mix) this.mix = new AuthoredMix(timing.score, message.mix, this.capture?.busTap,
                capture?.auditionFromCheckpoint ? start : 0);
            if (this.mix?.evaluationEnd && start >= this.mix.evaluationEnd) throw new Error('Invalid fixture position.');
            this.clock = new AuthoredClock(timing.score, timing.launch.transportSha256, renderer,
                state => createCheckedRenderer(verified, 'integrated', state),
                notice => this.onNotice(notice), entry => this.send({ type: 'trace', entry }), start, this.mix);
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
        this.mix = undefined;
        this.verified = undefined;
        this.capture = undefined;
        this.send({ type: 'fault', error: error instanceof Error ? error.message : 'Authored playback failed.' });
    }
    process(_input: Float32Array[][], outputs: Float32Array[][]) {
        if (!this.clock) return this.initial !== 'disposed';
        const [left, right] = outputs[0];
        if (qa && this.stopFrame !== undefined && this.clock.status === 'playing' && this.clock.framePosition >= this.stopFrame) {
            this.stopFrame = undefined;
            this.clock.stop();
        }
        const began = this.capture?.now() ?? 0;
        const length = this.clock.render(left, right, this.capture?.timingOnly ? undefined : this.capture?.tap, this.capture?.kernelTap);
        this.capture?.measure(length, left.length, began);
        if (this.clock.status === 'completed' || this.clock.status === 'ended-early') {
            this.capture?.send(this.port);
            this.capture = undefined;
            this.clock = undefined;
            this.mix = undefined;
            this.verified = undefined;
            return false;
        }
        return true;
    }
}
registerProcessor(authoredProcessor, AuthoredProcessor);
