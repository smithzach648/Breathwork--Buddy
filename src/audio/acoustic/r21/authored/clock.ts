import type { RendererCheckpoint, RenderStereo } from '../vendor/runtime/checked_renderer.mjs';
import { rendererVersion, transportVersion, type AuthoredScore, type CueBus, type Stage } from './contract';
import type { AuthoredMix } from './orchestration';
import { pacingVoiceReservation } from './mix-config';
import { requiresAudibleNotes, revisedVoiceSlots } from './revised';
import type { ArrivalPresentation } from './arrival-presentation';

export type ClockStatus = 'ready' | 'playing' | 'pausing' | 'paused' | 'resuming' | 'interrupted' | 'stopping' | 'completed' | 'ended-early';
export type Outcome = 'completed' | 'ended-early';
export type Trace =
    | { type: 'stage'; id: string; frame: number; quiet: boolean }
    | { type: 'cue'; id: string; bus: CueBus; frame: number; expires: number; disposition: 'eligible' | 'cancelled' }
    | { type: 'cancel-bus'; frame: number; scope: 'pacing' | 'supplemental'; reason: 'natural' | 'pause' | 'stop' | 'interrupt' };
export interface ClockPosition {
    readonly frame: number;
    readonly stage: { id: string; role: string; quiet: boolean };
    readonly naturalAt: number | null;
    readonly canOverride: boolean;
    readonly pacingPhase?: 'inhale' | 'hold' | 'exhale';
}
export interface AuthoredCheckpoint {
    readonly schema: 'bbw.authored-active-checkpoint/1.0.0';
    readonly rendererVersion: typeof rendererVersion;
    readonly clockVersion: typeof transportVersion;
    readonly transportSha256: string;
    readonly renderer: RendererCheckpoint;
    readonly introduction?: RendererCheckpoint;
    readonly nextReservation: number;
    readonly emitted: readonly string[];
    readonly naturalAt: number | null;
}
type Capture = (left: Float32Array, right: Float32Array, stage: 'raw' | 'output', length: number) => void;
export type ClockNotice = { type: 'state'; status: ClockStatus; position: ClockPosition } |
    { type: 'progress'; position: ClockPosition } |
    { type: 'terminal'; outcome: Outcome; position: ClockPosition };
interface Ramp { length: number; offset: number; from: number; to: number; cosine: boolean }

export class AuthoredClock {
    status: ClockStatus = 'ready';
    private frame: number;
    private stageIndex: number;
    private nextReservation: number;
    private naturalAt: number | null = null;
    private emitted: string[] = [];
    private ramp?: Ramp;
    private gain = 1;
    private nextProgress: number;
    private held?: AuthoredCheckpoint;
    private readonly reservations;
    private readonly pacing;
    private readonly lastPacingFrame: number;
    private readonly terminalStart: number;
    private readonly pauseFrames: number;
    private readonly progressFrames: number;
    private readonly endFrame: number;
    private readonly fixtureFade: number;

    constructor(
        private readonly score: AuthoredScore,
        private readonly transportSha256: string,
        private renderer: RenderStereo,
        private readonly restore: (snapshot: RendererCheckpoint) => RenderStereo,
        private readonly notify: (notice: ClockNotice) => void,
        private readonly trace: (entry: Trace) => void,
        startFrame = 0,
        private readonly mix?: AuthoredMix,
        private readonly arrival?: ArrivalPresentation,
    ) {
        this.frame = startFrame;
        this.endFrame = mix?.evaluationEnd ?? score.frames;
        this.fixtureFade = mix?.evaluationEnd ? this.endFrame - score.rate : Infinity;
        this.reservations = [...score.reservations].sort((a, b) => a.start_frame - b.start_frame);
        this.pacing = this.reservations.filter(event => event.bus === 'breath_clock');
        const lastPacing = this.pacing.at(-1);
        this.lastPacingFrame = lastPacing ? mix ? lastPacing.end_frame - 1 : lastPacing.start_frame : -1;
        this.terminalStart = score.acoustic.at(-1)!.start_frame;
        this.pauseFrames = Math.round(.08 * score.rate);
        this.progressFrames = Math.floor(score.rate / 4);
        this.nextProgress = startFrame + this.progressFrames;
        this.stageIndex = this.stageAt(startFrame);
        this.nextReservation = this.cursorAt(startFrame);
    }
    private stageAt(frame: number) {
        return this.score.stages.findIndex(stage => stage.end_frame > Math.min(frame, this.score.frames - 1));
    }
    private cursorAt(frame: number) {
        const next = this.reservations.findIndex(e => e.start_frame >= frame);
        return next < 0 ? this.reservations.length : next;
    }
    get framePosition() { return this.frame; }
    position(): ClockPosition {
        const stage = this.score.stages[this.stageAt(this.frame)];
        const pacing = this.mix && !this.mix.evaluationEnd && this.naturalAt === null ?
            this.pacing.find(event => event.start_frame <= this.frame && this.frame < event.end_frame) : undefined;
        const pacingPhase = pacing?.id.endsWith('-inhale') ? 'inhale' : pacing?.id.endsWith('-exhale') ? 'exhale' :
            pacing ? 'hold' : undefined;
        return { frame: this.frame, stage: { id: stage.id, role: stage.role, quiet: stage.quiet }, naturalAt: this.naturalAt,
            canOverride: this.naturalAt === null && this.frame <= this.lastPacingFrame, ...(pacingPhase ? { pacingPhase } : {}) };
    }
    private state(status: ClockStatus) {
        this.status = status;
        this.notify({ type: 'state', status, position: this.position() });
    }
    start() {
        if (this.status !== 'ready') return;
        this.state('playing');
    }
    private cancel(scope: 'pacing' | 'supplemental', reason: 'natural' | 'pause' | 'stop' | 'interrupt') {
        this.mix?.cancel(this.frame, reason);
        this.trace({ type: 'cancel-bus', frame: this.frame, scope, reason });
    }
    private setRamp(to: number, limit: number, cosine = false) {
        this.ramp = { length: Math.min(limit, this.endFrame - this.frame), offset: 0, from: this.gain, to, cosine };
    }
    pause() {
        if (this.status !== 'playing' && this.status !== 'resuming') return;
        this.cancel('supplemental', 'pause');
        this.setRamp(0, this.pauseFrames);
        this.state('pausing');
    }
    // Called by the processor after the final paused render block, outside process().
    checkpoint(): AuthoredCheckpoint {
        if (this.status !== 'paused' && this.status !== 'interrupted') throw new Error('Playback has not frozen.');
        const renderer = this.renderer.checkpoint(this.score.program_sha256);
        const introduction = this.arrival?.checkpoint(this.score.program_sha256);
        if (renderer.frame !== (this.arrival?.baseFrame(this.frame) ?? this.frame) || (introduction && introduction.frame !== this.frame))
            throw new Error('Renderer and authored clock disagree.');
        return this.held = {
            schema: 'bbw.authored-active-checkpoint/1.0.0',
            rendererVersion, clockVersion: transportVersion, transportSha256: this.transportSha256,
            renderer, ...(introduction ? {introduction} : {}), nextReservation: this.nextReservation, emitted: this.emitted.slice(), naturalAt: this.naturalAt,
        };
    }
    interrupt() {
        if (!['playing', 'pausing', 'paused', 'resuming'].includes(this.status)) return;
        this.cancel('supplemental', 'interrupt');
        this.ramp = undefined;
        this.gain = 0;
        this.state('interrupted');
    }
    resume() {
        if (this.status !== 'paused' && this.status !== 'interrupted') return;
        const held = this.held;
        if (!held || held.renderer.frame !== (this.arrival?.baseFrame(this.frame) ?? this.frame) || held.transportSha256 !== this.transportSha256 ||
            held.rendererVersion !== rendererVersion || held.clockVersion !== transportVersion ||
            held.nextReservation !== this.cursorAt(this.frame) || held.nextReservation !== this.nextReservation ||
            held.naturalAt !== this.naturalAt || held.emitted.length !== this.emitted.length ||
            held.emitted.some((id, i) => id !== this.emitted[i]))
            throw new Error('The active checkpoint is stale or mismatched.');
        this.renderer = this.restore(held.renderer);
        this.arrival?.restore(this.frame,held.introduction);
        this.held = undefined;
        this.mix?.resume();
        if (this.endFrame - this.frame < this.pauseFrames) {
            this.gain = 1;
            this.state('playing');
        } else {
            this.setRamp(1, this.pauseFrames);
            this.state('resuming');
        }
    }
    natural() {
        if (this.score.variant.breath_mode === 'natural' || this.naturalAt !== null ||
            (this.status !== 'playing' && this.status !== 'resuming')) return;
        if (this.frame > this.lastPacingFrame) return;
        this.naturalAt = this.frame;
        this.cancel('pacing', 'natural');
        this.notify({ type: 'progress', position: this.position() });
    }
    stop() {
        if (this.status === 'completed' || this.status === 'ended-early' || this.status === 'stopping' || this.status === 'ready') return;
        this.cancel('supplemental', 'stop');
        if (this.status === 'paused' || this.status === 'interrupted') {
            this.end('ended-early');
            return;
        }
        if (this.mix) {
            this.setRamp(0, this.score.rate * 4, true);
        } else if (this.frame >= this.terminalStart) {
            // The authored finish is already under its own envelope.
            if (this.gain < 1) this.setRamp(1, this.pauseFrames);
            else this.ramp = undefined;
        } else {
            this.setRamp(0, this.score.rate * 4);
        }
        this.state('stopping');
    }
    private end(outcome: Outcome) {
        this.status = outcome;
        this.held = undefined;
        this.notify({ type: 'terminal', outcome, position: this.position() });
    }
    private stageTrace(stage: Stage) {
        this.trace({ type: 'stage', id: stage.id, frame: stage.start_frame, quiet: stage.quiet });
    }
    private dispatch(to: number) {
        const stages = this.score.stages;
        if (stages[this.stageIndex + 1]?.start_frame === this.frame) this.stageIndex++;
        if (stages[this.stageIndex].start_frame === this.frame) this.stageTrace(stages[this.stageIndex]);
        while (stages[this.stageIndex + 1]?.start_frame < to) this.stageTrace(stages[++this.stageIndex]);
        const commandCancels = this.status === 'stopping' || this.status === 'pausing';
        while (this.nextReservation < this.reservations.length) {
            const event = this.reservations[this.nextReservation];
            if (event.start_frame >= to) break;
            this.nextReservation++;
            if (event.start_frame < this.frame) continue; // Slot belongs to an earlier exact render interval.
            const pacedInstruction = event.id === revisedVoiceSlots.breath && this.score.variant.breath_mode !== 'natural';
            const cancelled = commandCancels || (pacedInstruction && requiresAudibleNotes(this.score.variant.breath_mode) && !this.mix?.canSpeakPacing()) ||
                (this.naturalAt !== null && (event.bus === 'breath_clock' || event.bus === 'note' ||
                    (!!this.mix && (event.id === pacingVoiceReservation || pacedInstruction))));
            if (!cancelled) this.emitted.push(event.id);
            this.trace({ type: 'cue', id: event.id, bus: event.bus, frame: event.start_frame,
                expires: event.end_frame, disposition: cancelled ? 'cancelled' : 'eligible' });
        }
    }
    private applyGain(left: Float32Array, right: Float32Array, count: number) {
        let ramp = this.ramp;
        if (!ramp && this.gain === 1 && this.frame + count <= this.fixtureFade) return;
        for (let i = 0; i < count; i++) {
            if (ramp) {
                let fraction = ramp.length > 1 ? ramp.offset / (ramp.length - 1) : 1;
                if (ramp.cosine) fraction = .5 - .5 * Math.cos(Math.PI * fraction);
                this.gain = ramp.from + (ramp.to - ramp.from) * fraction;
                if (++ramp.offset === ramp.length) this.ramp = ramp = undefined;
            }
            const frame = this.frame + i;
            const fixtureGain = frame < this.fixtureFade ? 1 :
                .5 + .5 * Math.cos(Math.PI * (frame - this.fixtureFade) / (this.endFrame - this.fixtureFade - 1));
            left[i] *= this.gain * fixtureGain;
            right[i] *= this.gain * fixtureGain;
        }
    }
    render(left: Float32Array, right: Float32Array, capture?: Capture, kernelTiming?: (inside: boolean) => void) {
        if (left.length !== right.length || !left.length) throw new RangeError('Authored playback requires stereo quanta.');
        const running = this.status === 'playing' || this.status === 'pausing' || this.status === 'resuming' || this.status === 'stopping';
        if (!running) {
            left.fill(0); right.fill(0);
            return 0;
        }
        const rampEndsClock = this.status === 'pausing' || (this.status === 'stopping' && this.ramp?.to === 0);
        const length = Math.min(left.length, this.endFrame - this.frame,
            rampEndsClock && this.ramp ? this.ramp.length - this.ramp.offset : Infinity);
        const l = length === left.length ? left : left.subarray(0, length);
        const r = length === right.length ? right : right.subarray(0, length);
        this.dispatch(this.frame + length);
        kernelTiming?.(true);
        if (this.arrival) this.arrival.render(this.renderer,this.frame,l,r,capture ? (a,b)=>capture(a,b,'raw',length) : undefined);
        else this.renderer(l, r);
        kernelTiming?.(false);
        if (!this.arrival) capture?.(l, r, 'raw', length);
        this.mix?.render(l, r, this.frame, length);
        this.applyGain(l, r, length);
        capture?.(l, r, 'output', length);
        if (length < left.length) {
            left.fill(0, length);
            right.fill(0, length);
        }
        this.frame += length;
        if (this.frame === this.endFrame) this.end(this.mix && this.status === 'stopping' ? 'ended-early' : 'completed');
        else if (!this.ramp && this.status === 'pausing') {
            this.mix?.paused();
            this.state('paused');
        }
        else if (!this.ramp && this.status === 'resuming') this.state('playing');
        else if (!this.ramp && this.status === 'stopping' && this.gain === 0) this.end('ended-early');
        else if (this.frame >= this.nextProgress) {
            this.nextProgress = this.frame + this.progressFrames;
            this.notify({ type: 'progress', position: this.position() });
        }
        return length;
    }
}
