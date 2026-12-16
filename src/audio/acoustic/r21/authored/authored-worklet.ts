import { verifySealedLaunch } from '../launch';
import { sha256Ascii, sha256NarrationManifest } from '../sha256';
import { journeyRenderer } from './journey-renderer';
import { validateCheckpoint, type VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';
import { authoredProcessor, verifyAuthoredScore } from './contract';
import { AuthoredClock, type ClockNotice } from './clock';
import type { AuthoredCommand, AuthoredEvent, DiagnosticCapture } from './protocol';
import { verifyIndependent } from './independent';
import { canonicalJson } from './contract';
import { independentMix } from './mix-config';
import { AuthoredMix } from './orchestration';
import { verifyElderTransfer } from './elder-pack';
import { arrivalPreflight, continuousEcbPresentation, crossfadeSeconds, verifyRevised } from './revised';
import { ArrivalPresentation, assertEcbEnvelope } from './arrival-presentation';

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
    private markers: { id: string; start: number; end: number; first: number | null; last: number | null; peak: number }[] = [];
    private straySignalFrames = 0;
    private voiceNoteOverlap = 0;
    private maximumDuckWhilePacing=0;
    private quietStages: { start: number; end: number; frames: number; supplementalPeak: number; duckDeviation: number }[] = [];
    private quietIndex = 0;
    private appliedLevelFrames: number[] = [];
    private auditBed=1;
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
    levelsApplied(frame: number) { this.appliedLevelFrames.push(frame); }
    enableBuses() {
        this.buses = Array.from({ length: 9 }, () => new Float32Array(this.left.length));
    }
    enableAudit(protectedInterval: readonly [number, number], score?: import('./contract').AuthoredScore, bed=1) {
        this.protected = protectedInterval;
        this.auditBed=bed;
        this.quietStages = (score?.stages ?? []).filter(stage => stage.quiet).map(stage => ({
            start: stage.start_frame, end: stage.end_frame, frames: 0, supplementalPeak: 0, duckDeviation: 0,
        }));
        this.markers = (score?.reservations ?? []).filter(r => r.id.startsWith('prep-phase-bowl.')).map(r =>
            ({ id: r.id, start: r.start_frame, end: r.end_frame, first: null, last: null, peak: 0 }));
    }
    get busTap() { return this.buses ? this.collectBusSample : this.protected ? this.auditBusSample : undefined; }
    private auditBusSample = (frame: number, voiceL: number, voiceR: number, noteL: number, noteR: number,
        signalL: number, signalR: number, _bedL: number, _bedR: number, gain: number) => {
        if (noteL || noteR) {
            if (voiceL || voiceR) this.voiceNoteOverlap++;
            this.maximumDuckWhilePacing=Math.max(this.maximumDuckWhilePacing,Math.max(0,this.auditBed-gain));
        }
        if (this.markers.length && (signalL || signalR)) {
            let owner;
            for (const marker of this.markers) if (frame >= marker.start && frame < marker.end) { owner = marker; break; }
            if (owner) {
                owner.first ??= frame;
                owner.last = frame;
                owner.peak = Math.max(owner.peak, Math.abs(signalL), Math.abs(signalR));
            } else this.straySignalFrames++;
        }
        let stage = this.quietStages[this.quietIndex];
        while (stage && frame >= stage.end) stage = this.quietStages[++this.quietIndex];
        if (stage && frame >= stage.start) {
            stage.frames++;
            stage.supplementalPeak = Math.max(stage.supplementalPeak, Math.abs(voiceL), Math.abs(voiceR),
                Math.abs(noteL), Math.abs(noteR), Math.abs(signalL), Math.abs(signalR));
            stage.duckDeviation = Math.max(stage.duckDeviation, Math.abs(1 - gain));
        }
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
            ...(this.appliedLevelFrames.length ? {appliedLevelFrames:this.appliedLevelFrames} : {}),
            ...(this.buses ? { buses: this.buses.map(bus => bus.subarray(0, this.offset)) } : {}),
            ...(this.protected ? { audit: { peak: this.peak, nonfinite: this.nonfinite, protectedFrames: this.protectedFrames,
                protectedSupplementalPeak: this.protectedSupplementalPeak, protectedGainDeviation: this.protectedGainDeviation,
                quietStages: this.quietStages,voiceNoteOverlap:this.voiceNoteOverlap,maximumDuckWhilePacing:this.maximumDuckWhilePacing,
                ...(this.markers.length ? { markers: this.markers, straySignalFrames: this.straySignalFrames } : {}) } } : {}),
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
                    if (this.capture && this.clock) this.capture.levelsApplied(this.clock.framePosition);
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
            const independent = message.independent;
            if (independent ? (!message.mix || canonicalJson(independentMix(independent.options, message.mix.selection.levels)) !==
                    canonicalJson(message.mix.selection)) : message.mix?.selection.mode === 'independent')
                throw new Error('Independent mix does not match its verified descriptor.');
            const historical = independent ? await verifyIndependent(timing.launch, timing.score, independent, sha256Ascii) : timing.score;
            if (message.revised && (!arrivalPreflight || !independent)) throw new Error('Revised preparation is private and requires independent setup.');
            const revised = message.revised && independent ? await verifyRevised(timing.launch,historical,independent,message.revised,sha256Ascii) : undefined;
            const score = revised?.score ?? historical;
            if (message.mix?.elder && (!independent || message.mix.selection.mode !== 'independent'))
                throw new Error('Elder narration cannot be attached to this launch.');
            const elder = message.mix?.elder && independent ? await verifyElderTransfer(message.mix.elder, revised?.retained ?? score,
                { launch: timing.launch, independent, ...(revised ? { revised } : {}) }, sha256NarrationManifest) : undefined;
            if (this.initial !== 'verifying') return;
            const capture: DiagnosticCapture | undefined = qa ? message.capture : undefined;
            const restore = (state?: import('../vendor/runtime/checked_renderer.mjs').RendererCheckpoint)=>journeyRenderer(verified,state);
            const renderer = restore(capture?.checkpoint as Parameters<typeof restore>[0]);
            this.verified = verified;
            const baseStart = (capture?.checkpoint as {frame?:number}|undefined)?.frame ?? 0;
            const start = capture?.sessionStart ?? baseStart;
            const offset = revised?.descriptor.offset ?? 0;
            const introState = capture?.introductionCheckpoint as Parameters<typeof restore>[0];
            if (!Number.isSafeInteger(start) || start<0 || start>=score.frames || baseStart!==Math.max(0,start-offset) ||
                (!!introState !== (offset>0 && start>0 && start<offset+crossfadeSeconds*score.rate)) || (introState && introState.frame!==start))
                throw new Error('Invalid authored presentation checkpoint.');
            const profile = revised?.descriptor.presentation;
            if (profile === continuousEcbPresentation) assertEcbEnvelope(verified);
            const presentation = offset || profile === continuousEcbPresentation ?
                new ArrivalPresentation(restore, offset, score.rate, start, introState, profile) : undefined;
            if (capture) this.capture = new AuthoredCapture(capture.length, start, capture.timingClock, capture.timingOnly, capture.profileKernel);
            if (capture?.buses) this.capture!.enableBuses();
            if (capture?.audit) this.capture!.enableAudit(score.protected, independent ? score : undefined,message.mix?.selection.levels.bed);
            if (capture?.stopFrame !== undefined) {
                if (!Number.isSafeInteger(capture.stopFrame) || capture.stopFrame < start || capture.stopFrame >= score.frames)
                    throw new Error('Invalid diagnostic Stop position.');
                this.stopFrame = capture.stopFrame;
            }
            if (capture?.auditionFromCheckpoint && (!capture.checkpoint || !message.mix?.selection.playbackProfile))
                throw new Error('A narration audition needs a verified warm checkpoint and playback profile.');
            const voiced = revised ? elder?.map(clip=>({ ...clip, reservation:score.reservations.find(r=>r.id===clip.reservation.id)! })) : elder;
            if (message.mix) this.mix = new AuthoredMix(score, message.mix, this.capture?.busTap,
                capture?.auditionFromCheckpoint ? start : 0, capture?.independentVoiceFixture, voiced, revised?.descriptor,capture?.revisedFixture);
            if (this.mix?.evaluationEnd && start >= this.mix.evaluationEnd) throw new Error('Invalid fixture position.');
            this.clock = new AuthoredClock(score, revised?.descriptor.transportSha256 ?? independent?.supplementalSha256 ?? timing.launch.transportSha256,
                renderer, restore, notice => this.onNotice(notice), entry => this.send({ type: 'trace', entry }), start, this.mix, presentation);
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
                    if (checkpoint.introduction) validateCheckpoint(verified,'integrated',checkpoint.introduction);
                    this.send({ type: 'frozen', reason: frozen === 'paused' ? 'pause' : 'interruption',
                        position: notice.position, checkpoint });
                } catch (error) { this.fault(error); }
            });
        } else if (notice.type === 'terminal' && this.mix?.independent) {
            this.send({ ...notice, usedAssets: this.mix.usedAssets() });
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
