import {hormesisDetails} from './hormesis';
import type { Clock, Scheduler } from './clock';
import { createSnapshot, deepFreeze, type PracticeSnapshot, type PlannedStage } from './config';
import type { SessionAudio } from './audio-port';
import type { SessionResult } from '../types/domain';
export interface SessionState {
    readonly status: 'idle' | 'running' | 'completed' | 'cancelled';
    readonly sessionId?: string;
    readonly snapshot?: PracticeSnapshot;
    readonly stageId?: string;
    readonly stage?: PlannedStage;
    readonly stageStart?: number;
    readonly deadline?: number;
    readonly remainingMs: number;
    readonly elapsedMs: number;
    readonly stagesCompleted: number;
    readonly roundsCompleted: number;
    readonly releaseAvailable: boolean;
    readonly meditationPaused?: boolean;
    readonly result?: SessionResult;
}
const idle: SessionState = Object.freeze({ status: 'idle', remainingMs: 0, elapsedMs: 0, stagesCompleted: 0, roundsCompleted: 0, releaseAvailable: false });
const silent: SessionAudio = { enter() { }, cancelStage() { }, cancelSession() { } };
/** Deadlines advance from the previous deadline, never from callback arrival time. */
export class DeterministicSessionEngine {
    private state: SessionState = idle;
    private listeners = new Set<() => void>();
    private cancelWakeup: (() => void) | undefined;
    private generation = 0;
    private index = 0;
    private startTime = 0;
    private stageStart = 0;
    private deadline = 0;
    private stagesCompleted = 0;
    private roundsCompleted = 0;
    private retentions: NonNullable<SessionResult['retentions']> = [];
    private blockTimes = new Map<string, number>();
    private completedBlocks = new Set<string>();
    private completedCycles = new Map<string, number>();
    private meditationSeconds = 0;
    private pausedAt?: number;
    private pausedDurationMs = 0;
    private endReason?: 'ended-early';
    private audioEnabled = true;
    constructor(private clock: Clock, private scheduler: Scheduler, private audio: SessionAudio = silent) { }
    getState = () => this.state;
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    private notify() { this.listeners.forEach(listener => listener()); }
    private sound(action: () => void) {
        try {
            action();
        }
        catch { /* Audio cannot affect session truth. */ }
    }
    private stageToken() { return `${this.state.sessionId}/stage-${this.index}`; }
    start(input: PracticeSnapshot) {
        if (this.state.status === 'running')
            throw new Error('Stop the active practice before starting another.');
        const snapshot = createSnapshot(input.config, input.id, input.startedAt,input.meditationSound);
        this.generation++;
        this.index = 0;
        this.stagesCompleted = 0;
        this.roundsCompleted = 0;
        this.retentions = [];
        this.blockTimes.clear(); this.completedBlocks.clear(); this.completedCycles.clear();
        this.meditationSeconds = 0; this.endReason = undefined;
        this.pausedAt=undefined;this.pausedDurationMs=0;
        this.startTime = this.clock.now();
        this.stageStart = this.startTime;
        this.deadline = this.stageStart + snapshot.stages[0].durationMs;
        this.state = { ...idle, status: 'running', sessionId: `${snapshot.id}/${this.generation}`, snapshot };
        this.sound(() => this.audio.beginSession?.(snapshot, this.startTime, this.state.sessionId!));
        this.publish(this.startTime);
        this.enterAudio();
        this.arm();
    }
    private publish(now: number) {
        const stage = this.state.snapshot!.stages[this.index];
        this.state = Object.freeze({ ...this.state, stageId: this.stageToken(), stage, stageStart: this.stageStart, deadline: this.deadline, remainingMs: Math.max(0, this.deadline - now), elapsedMs: Math.max(0, now - this.startTime), stagesCompleted: this.stagesCompleted, roundsCompleted: this.roundsCompleted, releaseAvailable: stage.phase === 'retention' || stage.phase === 'recovery-hold' && stage.blockKind==='hormesis-round' });
        this.notify();
    }
    private enterAudio(resuming = false) {
        if (this.audioEnabled && this.pausedAt===undefined) {
            const { sessionId, stageId, stage } = this.state;
            this.sound(() => this.audio.enter({ sessionId: sessionId!, stageId: stageId!, stage: stage!, start: this.stageStart, deadline: this.deadline, resuming }));
        }
    }
    private arm() {
        this.cancelWakeup?.();
        if (this.state.status !== 'running'||this.pausedAt!==undefined)
            return;
        const generation = this.generation;
        const stageId = this.state.stageId;
        this.cancelWakeup = this.scheduler.at(Math.min(this.deadline, this.clock.now() + 100), () => {
            if (generation !== this.generation || stageId !== this.state.stageId || this.state.status !== 'running')
                return;
            this.reconcile();
        });
    }
    private finishStage(end: number, outcome: 'completed' | 'released' | 'cancelled' = 'completed') {
        const stage = this.state.snapshot!.stages[this.index];
        if (stage.phase === 'meditation') {
            this.meditationSeconds += Math.max(0, end - this.stageStart) / 1000;
            if (outcome === 'completed' && this.audioEnabled) this.sound(() => this.audio.completeStage?.({ sessionId: this.state.sessionId!, stageId: this.stageToken(), stage, start: this.stageStart, deadline: end }));
        }
        const following=this.state.snapshot!.stages[this.index+1],config=this.state.snapshot!.config;
        const prescription=config.kind==='routine'?config.routine.stages.find(b=>b.id===stage.blockId):config;
        if(prescription?.kind==='patterned'&&prescription.cycles&&stage.cycle>0&&outcome==='completed'&&(following?.blockId!==stage.blockId||following?.cycle!==stage.cycle)){
            const key=stage.blockId??'standalone';this.completedCycles.set(key,(this.completedCycles.get(key)??0)+1);
        }
        if (stage.blockId) {
            this.blockTimes.set(stage.blockId, (this.blockTimes.get(stage.blockId) || 0) + Math.max(0, end - this.stageStart) / 1000);
            const next = this.state.snapshot!.stages[this.index + 1];
            if (stage.blockKind === 'custom-pattern' && outcome === 'completed' && (next?.blockId !== stage.blockId || next.cycle !== stage.cycle)) this.completedCycles.set(stage.blockId, (this.completedCycles.get(stage.blockId) || 0) + 1);
            if (outcome !== 'cancelled' && this.state.snapshot!.stages[this.index + 1]?.blockId !== stage.blockId) this.completedBlocks.add(stage.blockId);
        }
        if (stage.phase === 'retention')
            this.retentions.push({ stageId: this.stageToken(), ...(stage.blockId ? { blockId: stage.blockId } : {}), round: stage.round, durationSeconds: Math.max(0, end - this.stageStart) / 1000, outcome });
        if (outcome !== 'cancelled') {
            this.stagesCompleted++;
            if (stage.phase === 'round-settle')
                this.roundsCompleted++;
        }
    }
    reconcile() {
        if (this.state.status !== 'running'||this.pausedAt!==undefined)
            return;
        this.cancelWakeup?.();
        this.cancelWakeup = undefined;
        const now = this.clock.now();
        const stages = this.state.snapshot!.stages;
        let changed = false;
        while (now >= this.deadline) {
            this.sound(() => this.audio.cancelStage(this.stageToken()));
            this.finishStage(this.deadline);
            this.index++;
            changed = true;
            if (this.index === stages.length) {
                this.finish('completed', this.deadline);
                return;
            }
            this.stageStart = this.deadline;
            this.deadline += stages[this.index].durationMs;
        }
        this.publish(now);
        if (changed)
            this.enterAudio();
        this.arm();
    }
    releaseRetention() {
        this.reconcile();
        if (!this.state.releaseAvailable || this.state.status !== 'running')
            return;
        const now = this.clock.now();
        this.cancelWakeup?.();
        this.sound(() => this.audio.cancelStage(this.stageToken()));
        this.finishStage(now, 'released');
        this.index++;
        this.stageStart = now;
        this.deadline = now + this.state.snapshot!.stages[this.index].durationMs;
        this.publish(now);
        this.enterAudio();
        this.arm();
    }
    pauseMeditation() {
        this.reconcile();
        const {sessionId,stageId,stage}=this.state;
        const config=this.state.snapshot?.config;
        const reset=config?.kind==='routine' && config.routine.id==='quick-reset';
        if(this.state.status!=='running'||!stage||(!reset && stage.phase!=='meditation')||this.pausedAt!==undefined)return;
        const now=this.clock.now();
        this.pausedAt=now;
        this.cancelWakeup?.();this.cancelWakeup=undefined;
        if(stage.phase!=='meditation') this.sound(()=>this.audio.cancelStage(stageId!));
        else this.sound(()=>this.audio.pauseMeditation?.({sessionId:sessionId!,stageId:stageId!,stage,start:this.stageStart,deadline:this.deadline}));
        this.state={...this.state,meditationPaused:true};
        this.publish(now);
    }
    resumeMeditation() {
        if(this.pausedAt===undefined)return;
        const now=this.clock.now(),delay=now-this.pausedAt;
        this.pausedAt=undefined;this.pausedDurationMs+=delay;
        this.startTime+=delay;this.stageStart+=delay;this.deadline+=delay;
        if(this.state.stage?.phase==='meditation') this.sound(()=>this.audio.resumeMeditation?.(delay));
        this.state={...this.state,meditationPaused:false};
        this.publish(now);
        this.enterAudio(true);this.arm();
    }
    stop(reason?: 'ended-early') {
        this.reconcile();
        if (this.state.status !== 'running')
            return;
        const now = this.pausedAt??this.clock.now();
        this.endReason = reason;
        this.finishStage(now, 'cancelled');
        this.finish('cancelled', now);
    }
    private finish(outcome: 'completed' | 'cancelled', end: number) {
        const sessionId = this.state.sessionId!;
        const snapshot = this.state.snapshot!;
        this.cancelWakeup?.();
        this.cancelWakeup = undefined;
        this.sound(() => { if (this.audio.finishSession) this.audio.finishSession(sessionId,outcome); else this.audio.cancelSession(sessionId); });
        const wallElapsed=end-this.startTime+this.pausedDurationMs+(this.pausedAt===undefined?0:this.clock.now()-this.pausedAt);
        this.pausedAt=undefined;
        const result: SessionResult = { id: sessionId, routineId: snapshot.config.kind === 'routine' ? snapshot.config.routine.id : snapshot.config.presetId, practiceName: snapshot.name, startedAt: snapshot.startedAt, endedAt: new Date(Date.parse(snapshot.startedAt) + Math.max(0,wallElapsed)).toISOString(), plannedDurationSeconds: snapshot.plannedDurationSeconds, actualDurationSeconds: Math.max(0, end - this.startTime) / 1000, outcome, stagesCompleted: this.stagesCompleted, roundsCompleted: snapshot.config.kind === 'hormesis' ? this.roundsCompleted : undefined, retentions: this.retentions.length ? structuredClone(this.retentions) : undefined };
        if(snapshot.config.kind==='patterned'&&snapshot.config.cycles)result.patternedBreathing={presetId:snapshot.config.presetId,requestedCycles:snapshot.config.cycles,completedCycles:this.completedCycles.get('standalone')??0};
        if(snapshot.config.kind==='hormesis'&&hormesisDetails(snapshot.config))result.hormesisPractice=hormesisDetails(snapshot.config);
        if (this.endReason) result.endReason = this.endReason;
        if (snapshot.config.kind === 'meditation-journey') result.journey = { snapshot: structuredClone(snapshot.config) };
        if('guidanceProfile' in snapshot.config&&snapshot.config.guidanceProfile)result.guidanceProfile=snapshot.config.guidanceProfile;
        if('recoveryHoldSound' in snapshot.config&&snapshot.config.recoveryHoldSound)result.recoveryHoldSound=snapshot.config.recoveryHoldSound;
        if('practiceNarration' in snapshot.config&&snapshot.config.practiceNarration)result.practiceNarration=structuredClone(snapshot.config.practiceNarration);
        if(snapshot.meditationSound)result.soundProfile=structuredClone(snapshot.meditationSound);
        if (snapshot.config.kind === 'meditation') result.meditation = { plannedDurationSeconds: snapshot.config.durationSeconds, actualDurationSeconds: this.meditationSeconds };
        if (snapshot.config.kind === 'routine') {
            result.routineName = snapshot.name;
            result.totalBlocks = snapshot.config.routine.stages.length;
            result.blocksCompleted = this.completedBlocks.size;
            result.blocks = snapshot.config.routine.stages.map(block => ({
                id: block.id, name: snapshot.stages.find(stage => stage.blockId === block.id)!.blockName!, kind: block.kind,
                outcome: this.completedBlocks.has(block.id) ? 'completed' : this.blockTimes.has(block.id) ? 'cancelled' : 'not-started',
                plannedDurationSeconds: snapshot.stages.filter(stage => stage.blockId === block.id).reduce((sum, stage) => sum + stage.durationMs, 0) / 1000,
                actualDurationSeconds: this.blockTimes.get(block.id) || 0,
                retentions: structuredClone(this.retentions.filter(retention => retention.blockId === block.id)),
                ...(block.kind==='meditation'&&snapshot.meditationSound?.environment?.blocks[block.id]?{soundRecipe:structuredClone(snapshot.meditationSound.environment.blocks[block.id])}:{}),
                ...(block.kind==='patterned'&&block.cycles?{patternedBreathing:{presetId:block.presetId,requestedCycles:block.cycles,completedCycles:this.completedCycles.get(block.id)??0}}:{}),
                ...(block.kind === 'custom-pattern' ? { customPattern: { inhaleSeconds: block.inhaleSeconds, holdInSeconds: block.holdInSeconds, exhaleSeconds: block.exhaleSeconds, holdOutSeconds: block.holdOutSeconds, requestedCycles: block.cycles, completedCycles: this.completedCycles.get(block.id) || 0 } } : {}),
                ...(block.kind==='hormesis'&&hormesisDetails(block)?{hormesisPractice:hormesisDetails(block)}:{}),
                ...(block.kind === 'hormesis-round' ? { hormesisRound: { preparationBreaths: block.cycles, intervalSeconds: block.intervalSeconds, retentionTargetSeconds: block.retentionSeconds, recoveryCompleted: this.completedBlocks.has(block.id) } } : {}),
            }));
        }
        this.state = deepFreeze({ ...this.state, ...(this.state.meditationPaused?{meditationPaused:false}:{}), status: outcome, remainingMs: 0, elapsedMs: Math.max(0, end - this.startTime), stagesCompleted: this.stagesCompleted, roundsCompleted: this.roundsCompleted, releaseAvailable: false, result });
        this.notify();
    }
    setVisible(visible: boolean) {
        const wasVisible = this.audioEnabled;
        this.audioEnabled = visible;
        if (!visible && this.state.sessionId)
            this.sound(() => this.audio.cancelSession(this.state.sessionId!));
        this.reconcile();
        if (visible && !wasVisible && this.state.status === 'running')
            this.enterAudio(true);
    }
    reset() {
        if (this.state.status === 'running')
            throw new Error('Cannot reset active practice.');
        this.state = idle;
        this.notify();
    }
}
