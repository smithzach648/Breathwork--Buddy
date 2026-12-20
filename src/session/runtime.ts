import {withPracticeSound,type RecoveryHoldSound} from './recovery-sound';
import {withPracticeNarration} from './practice-narration';
import { BrowserTiming, type Clock, type Scheduler } from './clock';
import { createSnapshot, type PracticeConfig, type PracticeSnapshot } from './config';
import { DeterministicSessionEngine, type SessionState } from './engine';
import { BrowserAudio, type AudioDiagnostics } from '../audio/web-audio';
import { defaultPreferences, type Preferences } from '../settings/preferences';
import { saveSessionResult } from '../storage/repositories';
import { WakeLockController } from './wake-lock';
import type { SessionResult } from '../types/domain';
import type { SessionAudio } from './audio-port';
import { BackgroundController } from '../media/background';
import { NoiseController } from '../audio/noise';
import { freezeSound, type FrozenSound } from '../meditation/profile';
import { BinauralController } from '../audio/binaural';
import {resolveEnvironment,preferencesFromRecipe,recipeFromPreferences,type SoundRecipe} from '../meditation/environment';
import type { JourneyConfig } from '../meditation-suite/model';
import { previewActive } from '../audio/acoustic/r21/protocol';
import { authoredActive, type AuthoredRequest } from '../audio/acoustic/r21/authored/protocol';
export interface RuntimeAudio extends SessionAudio {
    unlock(preload?:boolean): Promise<void>;
    setPreferences(p: Preferences): void;
    setSignalLevel?(level:number):void;
    setJourneyMix?(mix:import('../meditation-suite/mix').ListenerMix):void;
    setMeditationMix?(mix:import('../meditation-suite/mix').ListenerMix):void;
    resynchronize(): void;
    diagnostics(): AudioDiagnostics;
    subscribe(listener: () => void): () => void;
    voiceActive?(): boolean;
    startReady?(): boolean;
    readyForStart?(): Promise<void>;
    prepareJourney?(config?:JourneyConfig): Promise<void>;
    preparePractice?(snapshot:PracticeSnapshot):Promise<void>;
    previewNarration?(id:string):Promise<boolean>;
    stopNarrationPreview?():void;
    previewAcoustic?(selection:import('../meditation/acoustic-scenes').AcousticSelection,valid?:()=>boolean):Promise<void>;
    stopAcousticPreview?():void;
    journeyNaturalBreathing?(): void;
    previewSignal?(recipe:SoundRecipe):Promise<void>;
    stopSignalPreview?():void;
    previewPracticeTones?(config:PracticeConfig,style:RecoveryHoldSound):number;
    stopPracticeTonePreview?():void;
    startIntegratedPreview?(programId: string): Promise<void> | undefined;
    stopIntegratedPreview?(immediate?: boolean): void;
    interruptIntegratedPreview?(): void;
    setIntegratedPreviewLevel?(level: number): void;
    startAuthored?(request: AuthoredRequest): Promise<void> | undefined;
    pauseAuthored?(): void;
    resumeAuthored?(): Promise<void> | undefined;
    stopAuthored?(): void;
    leaveAuthored?(): void;
    naturalAuthored?(): void;
    setAuthoredLevels?(levels: import('../audio/acoustic/r21/authored/mix-config').MixLevels): void;
    retryAuthoredSave?(): Promise<void> | undefined;
}
export interface RuntimeState {
    session: SessionState;
    audio: AudioDiagnostics;
    saveError: string;
    saving: boolean;
    historyVersion: number;
    starting: boolean;
    practiceBackgroundLevel?:number;
}
export function canActivateUpdate(status: SessionState['status']) { return status !== 'running'; }
export class PracticeRuntime {
    readonly engine: DeterministicSessionEngine;
    private listeners = new Set<() => void>();
    private seen = new Set<string>();
    private pending = new Set<string>();
    private unsaved = new Map<string, SessionResult>();
    private state: RuntimeState;
    private startGeneration = 0;
    private previewGeneration = 0;
    private practiceBackgroundLevel?:number;
    private backgroundSession?:string;
    private preferences = defaultPreferences();
    private previewTimer?:ReturnType<typeof setTimeout>;
    private naturalAdaptations = new Map<string,number>();
    private mixChanges = new Map<string,NonNullable<SessionResult['soundMixChanges']>>();
    constructor(clock: Clock, scheduler: Scheduler, readonly audio: RuntimeAudio, private wake: WakeLockController, private persist: (result: SessionResult) => Promise<unknown> = saveSessionResult, readonly background?: BackgroundController, readonly noise?: NoiseController, readonly binaural?:BinauralController) {
        this.engine = new DeterministicSessionEngine(clock, scheduler, audio);
        background?.setNoiseReady?.(()=>!!noise?.getState().playing);
        noise?.setMediaReady?.(source=>background?.getState().source===source&&!!background.getState().playing);
        this.state = { session: this.engine.getState(), audio: audio.diagnostics(), saveError: '', saving: false, historyVersion: 0, starting: false };
        this.engine.subscribe(() => {
            const session = this.engine.getState();
            if(session.sessionId!==this.backgroundSession){this.backgroundSession=session.sessionId;this.practiceBackgroundLevel=undefined;}
            this.wake.setSession(session.status === 'running' ? session.sessionId! : null);
            this.publish();
            if (session.result && !this.seen.has(session.result.id))
                void this.save(session.result);
        });
        audio.subscribe(() => this.publish());
    }
    getState = () => this.state;
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
    private media(action: () => void) { try { action(); } catch { /* Long-media presentation can never interrupt session truth. */ } }
    private publish() { const session = this.engine.getState(); this.media(() => { this.background?.sync(session); this.background?.setDucking(this.audio.voiceActive?.() || false); }); this.media(()=>{this.noise?.sync(session);this.noise?.setDucking(this.audio.voiceActive?.() || false);}); this.media(()=>{this.binaural?.sync(session);this.binaural?.setDucking(this.audio.voiceActive?.() || false);}); this.state = { ...this.state, session, practiceBackgroundLevel:this.practiceBackgroundLevel, audio: this.audio.diagnostics(), saving: this.pending.size > 0 }; this.listeners.forEach(listener => listener()); }
    start(config: PracticeConfig, sound?: FrozenSound) {
        this.audio.leaveAuthored?.();
        this.stopNoisePreview();
        if(!sound)config=withPracticeSound(withPracticeNarration(config,this.preferences),this.preferences);
        if (this.state.starting || this.engine.getState().status === 'running') throw new Error('Finish or stop the current practice first.');
        const containsMeditation = config.kind === 'meditation' || config.kind === 'routine' && config.routine.stages.some(block=>block.kind==='meditation');
        const frozen=sound || (config.kind==='meditation-journey'?undefined:{...freezeSound(this.preferences),environment:resolveEnvironment(config,this.preferences)});
        const snapshot = createSnapshot(config, undefined, undefined, containsMeditation || config.kind==='routine' || 'practiceAudio' in config&&config.practiceAudio ? frozen : undefined);
        const generation = ++this.startGeneration;
        const modern=snapshot.config.kind==='meditation'&&snapshot.config.directStart||'guidanceProfile' in snapshot.config&&!!snapshot.config.guidanceProfile||Object.values(snapshot.meditationSound?.environment?.blocks??{}).some(r=>!!r.acoustic);
        const ready = snapshot.config.kind!=='meditation-journey'&&!modern && (!this.audio.startReady || this.audio.startReady());
        const unlocking = this.audio.unlock(snapshot.config.kind!=='meditation-journey'&&!modern);
        if (ready) { this.engine.start(snapshot); return; }
        this.state = { ...this.state, starting: true }; this.publish();
        return (async () => {
            try {
                await unlocking;
                if(snapshot.config.kind!=='meditation-journey'){if(modern)await this.audio.preparePractice?.(snapshot);else await this.audio.readyForStart?.();}
                if(snapshot.config.kind==='meditation-journey')await this.audio.prepareJourney?.(snapshot.config);
                if (generation !== this.startGeneration) return;
                this.engine.start(createSnapshot(snapshot.config, undefined, undefined, snapshot.meditationSound));
            } finally { if (generation === this.startGeneration) { this.state = { ...this.state, starting: false }; this.publish(); } }
        })();
    }
    cancelStart() { ++this.startGeneration; this.state = { ...this.state, starting: false }; this.publish(); }
    async previewNarration(id:string){if(authoredActive(this.state.audio.authored)||this.state.starting||this.engine.getState().status==='running')return false;this.stopNoisePreview();return await this.audio.previewNarration?.(id)??false;}
    breatheNaturally() { const session=this.engine.getState(); if(session.status!=='running'||session.snapshot?.config.kind!=='meditation-journey'||session.stage?.journeySection!=='breathwork')return;if(!this.naturalAdaptations.has(session.sessionId!))this.naturalAdaptations.set(session.sessionId!,session.elapsedMs/1000);this.audio.journeyNaturalBreathing?.();this.publish(); }
    setJourneyMix(mix:import('../meditation-suite/mix').ListenerMix){this.recordMixChange(mix,'journey');this.audio.setJourneyMix?.(mix);}
    setMeditationMix(mix:import('../meditation-suite/mix').ListenerMix){this.recordMixChange(mix,'timer');this.audio.setMeditationMix?.(mix);}
    async resumeMeditation(){
        const session=this.engine.getState();
        if(!session.meditationPaused)return;
        await this.audio.unlock(false);
        if(this.engine.getState().sessionId===session.sessionId)this.engine.resumeMeditation();
    }
    private recordMixChange(mix:import('../meditation-suite/mix').ListenerMix,scope:'journey'|'timer'){
        const session=this.engine.getState();
        if(session.status==='running'&&(scope==='journey'?session.snapshot?.config.kind==='meditation-journey':!!session.stage?.soundRecipe?.acoustic)){
            const changes=this.mixChanges.get(session.sessionId!)??[],entry={atSeconds:session.elapsedMs/1000,mix:structuredClone(mix),...(session.stage?.blockId?{blockId:session.stage.blockId}:{})};
            if(changes.at(-1)?.atSeconds===entry.atSeconds||changes.length>=1024)changes[changes.length-1]=entry;else changes.push(entry);
            this.mixChanges.set(session.sessionId!,changes);
        }
    }
    preferencesChanged(p: Preferences) {
        if(p.journeyMix&&JSON.stringify(p.journeyMix)!==JSON.stringify(this.preferences.journeyMix))this.recordMixChange(p.journeyMix,'journey');
        const comparable=(prefs:Preferences)=>{const r=recipeFromPreferences(prefs);if(r.acoustic)r.acoustic={...r.acoustic,mix:undefined as never};return JSON.stringify(r);};
        if(comparable(p)!==comparable(this.preferences)||p.background.source!==this.preferences.background.source)this.stopNoisePreview();
        this.preferences=structuredClone(p);this.audio.setPreferences(p);this.media(()=>this.background?.setPreferences(p));this.media(()=>this.noise?.setPreferences(p));this.media(()=>this.binaural?.setPreferences(p));
    }
    interruptForAndroid() {
        this.stopNoisePreview();
        if(this.state.starting)this.cancelStart();
        const authored=this.state.audio.authored?.status;
        if(authored==='preparing'||authored==='ready')this.audio.stopAuthored?.();
        if(authored==='playing'||authored==='resuming')this.audio.pauseAuthored?.();
        const session=this.engine.getState();
        if(session.status!=='running')return;
        if(session.stage?.phase==='meditation')this.engine.pauseMeditation();
        else this.engine.stop();
    }
    visibilityChanged(visible: boolean) {
        if (!visible) {
            this.audio.interruptIntegratedPreview?.();
            this.stopNoisePreview();
            if (this.state.starting) this.cancelStart();
        }
        this.media(() => this.noise?.visibilityChanged(visible));
        this.media(() => this.binaural?.visibilityChanged(visible));
        this.audio.resynchronize();
        this.engine.setVisible(visible);
        // A hidden browser cannot reliably guide the user into or out of an optional hold.
        const session = this.engine.getState();
        if (!visible && session.status === 'running' && session.stage?.phase !== 'meditation' &&
            session.snapshot?.stages.some(stage => stage.optionalHold)) this.engine.stop();
        this.media(() => this.background?.visibilityChanged(visible));
        this.wake.visibilityChanged();
    }
    stopNoisePreview() { this.audio.stopIntegratedPreview?.(true);++this.previewGeneration;this.audio.stopPracticeTonePreview?.();this.audio.stopNarrationPreview?.();this.audio.stopAcousticPreview?.();this.audio.stopSignalPreview?.();if(this.previewTimer)clearTimeout(this.previewTimer);this.previewTimer=undefined;this.media(()=>this.noise?.stopPreview());this.media(()=>this.binaural?.stopPreview());this.media(()=>{if(this.background?.getState().preview)this.background.stop();});this.media(()=>this.noise?.setPreferences(this.preferences));this.media(()=>this.binaural?.setPreferences(this.preferences));this.media(()=>this.background?.setPreferences(this.preferences)); }
    startIntegratedPreview(programId: string) {
        const preview = this.state.audio.integratedPreview;
        if (!preview || previewActive(preview) || authoredActive(this.state.audio.authored) ||
            this.state.starting || this.engine.getState().status === 'running') return;
        this.stopNoisePreview();
        this.media(() => this.background?.stop());
        return this.audio.startIntegratedPreview?.(programId);
    }
    stopIntegratedPreview() { this.audio.stopIntegratedPreview?.(); }
    setIntegratedPreviewLevel(level: number) { this.audio.setIntegratedPreviewLevel?.(level); }
    startAuthored(request: AuthoredRequest) {
        if (!this.state.audio.authored || authoredActive(this.state.audio.authored) || previewActive(this.state.audio.integratedPreview) ||
            this.state.starting || this.engine.getState().status === 'running') return;
        this.stopNoisePreview();
        this.media(() => this.background?.stop());
        return this.audio.startAuthored?.(request);
    }
    setPracticeBackgroundLevel(level:number){if(!Number.isFinite(level)||level<0||level>1)throw new Error('Sound level must be between zero and one.');if(this.engine.getState().status!=='running')return;this.practiceBackgroundLevel=level;this.noise?.setPracticeLevel(level);this.background?.setPracticeLevel(level);this.publish();}
    async previewPracticeTones(config:PracticeConfig){if(authoredActive(this.state.audio.authored)||this.state.starting||this.engine.getState().status==='running')return 0;this.stopNoisePreview();const generation=++this.previewGeneration;await this.audio.unlock(false);if(generation!==this.previewGeneration||this.state.starting||this.engine.getState().status==='running')return 0;const seconds=this.audio.previewPracticeTones?.(config,this.preferences.recoveryHoldSound??'chords')??0;this.previewTimer=setTimeout(()=>this.stopNoisePreview(),seconds*1000+100);return seconds;}
    async previewSignal(recipe:SoundRecipe) {if(authoredActive(this.state.audio.authored)||this.engine.getState().status==='running'||this.state.starting)return;this.stopNoisePreview();const generation=++this.previewGeneration;await this.audio.unlock();await this.audio.readyForStart?.();if(generation===this.previewGeneration&&this.engine.getState().status!=='running')await this.audio.previewSignal?.(recipe);}
    async previewNoise(recipe?:SoundRecipe) { if (authoredActive(this.state.audio.authored) || this.engine.getState().status === 'running' || this.state.starting) return;this.stopNoisePreview(); const generation=++this.previewGeneration; await this.audio.unlock(!recipe?.acoustic);if(recipe?.acoustic){if(generation!==this.previewGeneration||this.engine.getState().status==='running'||this.state.starting)return;await this.audio.previewAcoustic?.(recipe.acoustic,()=>generation===this.previewGeneration&&this.engine.getState().status!=='running'&&!this.state.starting);if(generation!==this.previewGeneration||this.engine.getState().status==='running'||this.state.starting)return;if(recipe.source!=='none'){const companion=preferencesFromRecipe(this.preferences,recipe);this.background?.setPreferences(companion);this.background?.preview(recipe.source);}
        this.previewTimer=setTimeout(()=>this.stopNoisePreview(),20000);return;} if (generation===this.previewGeneration && this.engine.getState().status !== 'running' && !this.state.starting) {const p=recipe?preferencesFromRecipe(this.preferences,recipe):this.preferences;this.noise?.setPreferences(p);this.binaural?.setPreferences(p);this.background?.setPreferences(p);this.noise?.preview();this.binaural?.preview();if(p.meditation.music)this.background?.preview(p.background.source);this.previewTimer=setTimeout(()=>this.stopNoisePreview(),20000);} }
    private async save(result: SessionResult) {
        if (this.pending.has(result.id))
            return;
        this.seen.add(result.id);
        this.pending.add(result.id);
        this.publish();
        try {
            const stored=structuredClone(result);
            if(this.mixChanges.has(result.id))stored.soundMixChanges=structuredClone(this.mixChanges.get(result.id)!);
            if(stored.journey&&this.naturalAdaptations.has(result.id))stored.journey.naturalBreathingAtSeconds=this.naturalAdaptations.get(result.id);
            await this.persist(stored);
            this.unsaved.delete(result.id);
            this.naturalAdaptations.delete(result.id);
            this.mixChanges.delete(result.id);
            this.state = { ...this.state, historyVersion: this.state.historyVersion + 1, saveError: this.unsaved.size ? 'Some session results could not be saved.' : '' };
        }
        catch {
            this.unsaved.set(result.id, result);
            this.state = { ...this.state, saveError: 'Your session result could not be saved on this device.' };
        }
        finally {
            this.pending.delete(result.id);
            this.publish();
        }
    }
    retrySaving() { for (const result of this.unsaved.values())
        void this.save(result); }
}
export function createBrowserRuntime() {
    const timing = new BrowserTiming();
    const audio = new BrowserAudio(timing, defaultPreferences());
    const wake = new WakeLockController(typeof navigator !== 'undefined' && 'wakeLock' in navigator ? () => navigator.wakeLock.request('screen') : undefined, () => document.visibilityState === 'visible');
    return new PracticeRuntime(timing, timing, audio, wake, saveSessionResult, new BackgroundController(undefined, undefined, ()=>audio.environmentPort()), new NoiseController(()=>audio.environmentPort()),new BinauralController(()=>audio.environmentPort(),timing));
}
