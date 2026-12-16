import { supportedRate, verifySealedLaunch } from '../launch';
import { validateCheckpoint, type VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';
import { authoredProcessor, canonicalJson, rendererVersion, transportVersion, verifyAuthoredScore, type AuthoredLaunch } from './contract';
import type { AuthoredCheckpoint, ClockPosition, Outcome, Trace } from './clock';
import type { AuthoredCommand, AuthoredCommandName, AuthoredEvent, AuthoredRequest, AuthoredStatus } from './protocol';
import { authoredResult, saveAuthoredEvaluation, type AuthoredResult, type EvaluationMix } from './result';
import { independentMix, type MixLevels } from './mix-config';
import { bindIndependent, independentBase, validateIndependent, type IndependentLaunch } from './independent';
import { integratedApplicationBuild, integratedPreviewAvailable } from '../feature';
import { bundledElder, holdElderCollection } from './offline-resources';
import { getProgram } from '../registry';
import { focusEntries, permitFocus } from '../../../../features/focus-practice/catalog';
import type { FocusResult } from '../../../../features/focus-practice/history';
import { elderEdition, elderPreviewAvailable } from './elder-pack';
import { arrivalPreflight, bindRevised, crossfadeSeconds, type RevisedLaunch } from './revised';
import { permitLivingSubstrate } from '../../../../features/living-substrate/catalog';

export interface IntegratedOutput {
    context: AudioContext;
    master: GainNode;
    claim(): () => void;
}
interface Session {
    request: AuthoredRequest;
    output?: IntegratedOutput;
    release?: () => void;
    node?: AudioWorkletNode;
    bed?: GainNode;
    verified?: VerifiedLaunch;
    launch?: AuthoredLaunch;
    deadline?: ReturnType<typeof setTimeout>;
    checkpoint?: AuthoredCheckpoint;
    suspend?: Promise<void>;
    manualSuspend?: boolean;
    id?: string;
    startedAt?: string;
    eligible: number;
    cancelled: number;
    preload?: AbortController;
    releaseResources?: () => void;
    orchestration?: EvaluationMix;
    independent?: IndependentLaunch;
    revised?: RevisedLaunch;
}

const idle: AuthoredStatus = { status: 'idle', eligibleEvents: 0, cancelledEvents: 0 };
export class AuthoredPlayer {
    state: AuthoredStatus = idle;
    private session?: Session;
    private pending?: AuthoredResult | FocusResult;
    private modules = new WeakMap<AudioContext, Promise<void>>();
    constructor(private readonly changed: () => void,
        private readonly persist = saveAuthoredEvaluation, private readonly diagnostic: (entry: Trace) => void = () => {}) {}

    private update(next: Partial<AuthoredStatus>) {
        this.state = { ...this.state, ...next };
        this.changed();
    }
    private send(session: Session, type: AuthoredCommandName) {
        session.node?.port.postMessage({ type } satisfies AuthoredCommand);
    }
    private release(session: Session) {
        if (this.session !== session) return false;
        this.session = undefined;
        clearTimeout(session.deadline);
        session.preload?.abort();
        session.releaseResources?.();
        if (session.node) {
            this.send(session, 'dispose');
            session.node.port.onmessage = null;
            session.node.port.close();
            session.node.onprocessorerror = null;
            session.node.disconnect();
        }
        session.bed?.disconnect();
        session.release?.();
        session.checkpoint = undefined;
        return true;
    }
    private failed(session: Session, error: unknown) {
        if (!this.release(session)) return;
        this.update({ status: 'failed', resumeAvailable: false, recovering: false,
            problem: error instanceof Error ? error.message : 'Authored playback is unavailable.' });
        this.recordInterruptedFocus(session);
    }
    private position(session: Session, position: ClockPosition) {
        if (!session.launch || !Number.isSafeInteger(position.frame) ||
            position.frame < (this.state.position?.frame ?? 0) || position.frame > (session.revised?.totalFrames ?? session.launch.frames))
            throw new Error('The authored renderer acknowledgement is invalid.');
        return { position, eligibleEvents: session.eligible, cancelledEvents: session.cancelled };
    }
    private checkpoint(session: Session, checkpoint: AuthoredCheckpoint, position: ClockPosition) {
        const offset=session.revised?.offset ?? 0;
        const introduction=offset>0 && position.frame<offset+crossfadeSeconds*(session.launch?.rate ?? 0);
        if (!session.verified || !session.launch || checkpoint.schema !== 'bbw.authored-active-checkpoint/1.0.0' ||
            checkpoint.rendererVersion !== rendererVersion || checkpoint.clockVersion !== transportVersion ||
            checkpoint.transportSha256 !== (session.revised?.transportSha256 ?? session.independent?.supplementalSha256 ?? session.launch.transportSha256) ||
            checkpoint.renderer.frame !== Math.max(0,position.frame-offset) || introduction!==!!checkpoint.introduction ||
            (checkpoint.introduction && checkpoint.introduction.frame!==position.frame) ||
            checkpoint.naturalAt !== position.naturalAt || !Number.isSafeInteger(checkpoint.nextReservation) ||
            checkpoint.nextReservation < 0 || checkpoint.nextReservation > 160 ||
            !Array.isArray(checkpoint.emitted) || checkpoint.emitted.length > checkpoint.nextReservation)
            throw new Error('The authored checkpoint cannot be verified.');
        validateCheckpoint(session.verified, 'integrated', checkpoint.renderer);
        if (checkpoint.introduction) validateCheckpoint(session.verified,'integrated',checkpoint.introduction);
        return checkpoint;
    }
    async start(request: AuthoredRequest, masterLevel: number, unlock: () => Promise<IntegratedOutput | undefined>) {
        if (this.session || this.state.savePending || this.pending) return;
        const session: Session = { request: structuredClone(request), eligible: 0, cancelled: 0 };
        this.session = session;
        this.state = idle;
        this.update({ status: 'preparing', mixMode: request.mix?.mode, ...(request.focus ? { scope: request.collection ?? 'focus-practice' } : {}) });
        session.deadline = setTimeout(() => this.failed(session, new Error('Authored audio preparation timed out.')), 10000);
        try {
            if (request.collection === 'living-substrate') permitLivingSubstrate(session.request);
            else if (request.focus) permitFocus(session.request);
            const candidate = session.request.independent;
            if (session.request.revised && (!arrivalPreflight || !candidate || !request.focus || request.recordEvaluation))
                throw new Error('Revised preparation is available only for private collection sessions.');
            if (request.elderPreview && (!elderPreviewAvailable || !candidate || !request.focus || request.recordEvaluation))
                throw new Error('Choose a valid private collection narration edition.');
            if (candidate !== undefined || session.request.mix?.mode === 'independent') {
                const collection = getProgram(request.templateId)?.collection;
                if (!integratedPreviewAvailable || (collection !== 'focus-practice' && collection !== 'living-substrate') ||
                    !candidate || !session.request.mix || session.request.recordEvaluation ||
                    ![session.request.mix.levels?.bed, session.request.mix.levels?.voice, session.request.mix.levels?.note,
                        session.request.mix.levels?.signal].every(level => typeof level === 'number' && level >= 0 && level <= 1) ||
                    ((candidate.breath === '4-4-6' || candidate.breath === '4-7-8') &&
                        (session.request.focus?.breathHoldOptIn ?? session.request.independentHoldOptIn) !== true) ||
                    canonicalJson(independentBase(validateIndependent(candidate, collection))) !== canonicalJson(session.request.options) ||
                    canonicalJson(independentMix(candidate, session.request.mix.levels)) !== canonicalJson(session.request.mix))
                    throw new Error('Invalid independent launch request.');
                const pilot = focusEntries.find(entry => entry.id === request.templateId)?.consent.required_on_each_launch;
                const confirmation = session.request.focus ?? session.request.independentPilot;
                if (pilot && (confirmation?.priorComfort !== true || confirmation.consent !== true))
                    throw new Error('Confirm the introduction and consent for this launch before starting.');
            }
            const output = await unlock();
            if (this.session !== session) return;
            if (output?.context.state !== 'running') throw new Error('Unlock audio to start the authored evaluation.');
            const context = output.context;
            const rate = context.sampleRate;
            if (!supportedRate(rate)) throw new Error('This authored journey requires a 44.1 or 48 kHz audio output.');
            session.output = output;
            const { loadSealedAsset, loadAuthoredAssets } = await import('virtual:r21-preview-assets');
            const { authoredWorkletUrl, compileAuthored, preloadAuthoredMix } = await loadAuthoredAssets();
            if (this.session !== session) return;
            const { templateId, options, bed } = session.request;
            const { launch, scoreText } = compileAuthored(templateId, rate, options, bed, masterLevel);
            const program = await loadSealedAsset(templateId, rate);
            if (this.session !== session) return;
            const [verified, { score }] = await Promise.all([
                verifySealedLaunch(program, rate, undefined, templateId),
                verifyAuthoredScore(launch, scoreText, rate),
            ]);
            if (this.session !== session) return;
            const independent = candidate ? await bindIndependent(launch, score, candidate) : undefined;
            const revised = independent && session.request.revised ? await bindRevised(launch,independent.score,independent.descriptor,session.request.revised) : undefined;
            if (this.session !== session) return;
            session.launch = launch;
            session.verified = verified;
            session.independent = independent?.descriptor;
            session.revised = revised?.descriptor;
            let module = this.modules.get(context);
            if (!module) {
                module = context.audioWorklet.addModule(authoredWorkletUrl);
                this.modules.set(context, module);
            }
            try { await module; }
            catch (error) { this.modules.delete(context); throw error; }
            if (this.session !== session) return;
            let preloaded;
            if (session.request.mix) {
                session.preload = new AbortController();
                const elder = session.request.elderPreview && independent ? {
                    launch, independent: independent.descriptor, ...(revised ? { revised } : {}),
                } : undefined;
                if (integratedApplicationBuild && elder &&
                    (revised?.score ?? independent?.score ?? score).reservations.some(slot => slot.bus === 'voice')) {
                    const release = await holdElderCollection(launch.collection, session.preload.signal);
                    if (this.session !== session) { release(); return; }
                    session.releaseResources = release;
                }
                preloaded = await preloadAuthoredMix(context, revised?.score ?? independent?.score ?? score, session.request.mix, session.preload.signal, elder, revised?.retained);
                if (this.session !== session) return;
                session.preload = undefined;
                if (integratedApplicationBuild && preloaded.missing.some(id => id === 'elder-manifest' || id.startsWith('bbw.elder.')))
                    throw new Error(bundledElder ? 'Some narration could not be prepared. Reopen Breathward and try again.'
                        : 'Some narration could not be prepared. Check the collection download and try again.');
                session.orchestration = { version: preloaded.mix.version, selection: preloaded.mix.selection,
                    loadedAssets: [...new Set([...preloaded.mix.assets.map(asset => asset.id), ...preloaded.loadedElder.sort()])] };
                this.update({ missingAssets: preloaded.missing, ...(revised ? {totalFrames:revised.descriptor.totalFrames,
                    audiblePacing:!!candidate?.softFelt && !preloaded.missing.some(id=>id.startsWith('felt.'))} : {}), ...(request.focus ? {
                    preparationVoice: elder ? (preloaded.missing.includes('elder-manifest') ? 'elder-unavailable' : 'elder-preview') :
                        session.orchestration.loadedAssets.some(id => id.startsWith('suite.body.')) ? 'shared-partial' : 'acoustic-only',
                } : {}) });
            }
            const node = new AudioWorkletNode(context, authoredProcessor, { numberOfInputs: 0, outputChannelCount: [2] });
            session.node = node;
            node.onprocessorerror = () => this.failed(session, new Error('The authored audio processor failed. Start again.'));
            node.port.onmessage = ({ data }: MessageEvent<AuthoredEvent>) => {
                if (this.session !== session) return;
                try { this.receive(session, data); }
                catch (error) { this.failed(session, error); }
            };
            node.port.postMessage({ type: 'prepare', launch, scoreText, program, mix: preloaded?.mix,
                ...(independent ? { independent: independent.descriptor } : {}), ...(revised ? {revised:revised.descriptor} : {}) } satisfies AuthoredCommand,
                [...(preloaded?.mix.assets.flatMap(asset => asset.right ? [asset.left.buffer, asset.right.buffer] : [asset.left.buffer]) ?? []),
                    ...(preloaded?.mix.elder?.assets.map(asset => asset.left.buffer) ?? [])]);
        } catch (error) { this.failed(session, error); }
    }
    private receive(session: Session, data: AuthoredEvent) {
        if (data.type === 'fault') { this.failed(session, new Error(data.error)); return; }
        if (data.type === 'trace') {
            const entry = data.entry;
            if (entry.type === 'cue') {
                if (entry.disposition === 'eligible') session.eligible++;
                else session.cancelled++;
            }
            this.diagnostic(entry);
            return;
        }
        const next = this.position(session, data.position);
        if (data.type === 'state' && data.status === 'ready') {
            if (this.state.status !== 'preparing' || session.output?.context.state !== 'running')
                throw new Error('Authored audio stopped during preparation.');
            const { context, master, claim } = session.output;
            const bed = context.createGain();
            bed.gain.value = session.orchestration ? 1 : session.launch!.bed;
            session.bed = bed;
            session.release = claim();
            session.node!.connect(bed);
            bed.connect(master);
            session.id = crypto.randomUUID();
            session.startedAt = new Date().toISOString();
            clearTimeout(session.deadline);
            this.update({ ...next, launch: session.launch, status: 'ready' });
            this.send(session, 'start');
        } else if (data.type === 'frozen') {
            if (this.state.status === 'stopping') return;
            if (data.reason === 'interruption') {
                if (!this.state.recovering || session.output?.context.state !== 'suspended') {
                    this.loseInterruption(session);
                    return;
                }
                session.checkpoint = this.checkpoint(session, data.checkpoint, data.position);
                clearTimeout(session.deadline);
                this.update({ ...next, status: 'interrupted', resumeAvailable: true, recovering: false,
                    problem: 'Playback was interrupted. Resume when ready.' });
                return;
            }
            if (this.state.status !== 'pausing') return;
            session.checkpoint = this.checkpoint(session, data.checkpoint, data.position);
            session.manualSuspend = true;
            session.suspend = session.output!.context.suspend().catch(() => {});
            this.update({ ...next, status: 'paused', resumeAvailable: true });
        } else if (data.type === 'terminal') {
            if (this.state.status !== 'ready' && !session.startedAt) throw new Error('The authored journey never started.');
            this.release(session);
            this.update({ ...next, status: data.outcome, resumeAvailable: false });
            if (session.request.focus) {
                this.recordFocus(session, data.position, data.outcome, 'usedAssets' in data ? data.usedAssets : undefined);
            } else if (session.request.recordEvaluation && session.request.mix?.mode !== 'fixture') {
                this.pending = authoredResult(session.id!, session.startedAt!, session.launch!, data.position, data.outcome, session.orchestration);
                void this.retrySave();
            }
        } else if (data.type === 'state') {
            if (this.state.recovering || (this.state.status === 'stopping' && data.status !== 'stopping')) return;
            this.update({ ...next, status: data.status, resumeAvailable: data.status === 'interrupted',
                ...(data.status === 'playing' ? { problem: undefined } : {}) });
        } else {
            this.update(next);
        }
    }
    pause() {
        const session = this.session;
        if (!session || this.state.status !== 'playing') return;
        this.update({ status: 'pausing' });
        this.send(session, 'pause');
    }
    async resume() {
        const session = this.session;
        if (!session?.checkpoint || !session.output || !this.state.resumeAvailable) return;
        try {
            this.checkpoint(session, session.checkpoint, this.state.position!);
            this.update({ status: 'resuming', resumeAvailable: false, problem: undefined });
            await session.suspend;
            if (this.session !== session || this.state.status !== 'resuming') return;
            await session.output.context.resume();
            if (this.session !== session || this.state.status !== 'resuming') return;
            session.manualSuspend = false;
            session.checkpoint = undefined;
            if (session.bed) session.bed.gain.value = session.orchestration ? 1 : session.launch!.bed;
            this.send(session, 'resume');
        } catch (error) { this.failed(session, error); }
    }
    stop() {
        const session = this.session;
        if (!session) {
            if (this.state.status === 'interrupted') this.update({ status: 'idle', problem: undefined });
            return;
        }
        if (this.state.status === 'preparing' || this.state.recovering ||
            (this.state.status === 'ready' && !this.state.position?.frame)) {
            if (session.request.focus && this.state.recovering) {
                this.loseInterruption(session);
                return;
            }
            this.leave();
            return;
        }
        if (this.state.status === 'stopping') return;
        this.update({ status: 'stopping', resumeAvailable: false });
        this.send(session, 'stop');
        if (session.manualSuspend || session.output?.context.state === 'suspended') {
            void Promise.resolve(session.suspend).then(async () => {
                if (this.session === session && session.output?.context.state === 'suspended')
                    await session.output.context.resume();
            }).catch(error => this.failed(session, error));
        }
    }
    natural() {
        const session = this.session;
        if (session && this.state.status === 'playing') this.send(session, 'natural');
    }
    levels(levels: MixLevels) {
        const session = this.session;
        if (session?.orchestration) session.node?.port.postMessage({ type: 'levels', levels } satisfies AuthoredCommand);
    }
    interrupt() {
        const session = this.session;
        if (!session?.output) return;
        const context = session.output.context;
        if (session.manualSuspend && context.state !== 'closed') return;
        if (context.state === 'closed' || !['playing', 'pausing', 'paused', 'resuming', 'interrupted'].includes(this.state.status)) {
            this.loseInterruption(session);
        } else if (context.state === 'suspended' && !this.state.recovering && !session.checkpoint && session.bed) {
            session.bed.gain.value = 0;
            this.update({ status: 'interrupted', recovering: true, resumeAvailable: false,
                problem: 'Playback was interrupted. Checking the frozen audio position.' });
            session.deadline = setTimeout(() => this.loseInterruption(session), 750);
            this.send(session, 'interrupt');
        } else if (!this.state.recovering && !session.checkpoint) this.loseInterruption(session);
    }
    runningAgain() {
        const session = this.session;
        if (session && this.state.recovering) this.loseInterruption(session);
    }
    private loseInterruption(session: Session) {
        if (!this.release(session)) return;
        this.update({ status: 'interrupted', recovering: false, resumeAvailable: false,
            problem: 'Exact audio state could not be recovered. Start again when ready or end this session.' });
        this.recordInterruptedFocus(session);
    }
    leave() {
        const session = this.session;
        if (!session || !this.release(session)) return;
        this.recordInterruptedFocus(session);
        this.update({ ...idle, launch: undefined, position: undefined, problem: undefined, scope: undefined,
            mixMode: undefined, totalFrames: undefined, audiblePacing: undefined, missingAssets: undefined, preparationVoice: undefined, resumeAvailable: false, recovering: false });
    }
    private recordInterruptedFocus(session: Session) {
        if (session.request.focus && this.state.position?.frame)
            this.recordFocus(session, this.state.position, 'ended-early');
    }
    private recordFocus(session: Session, position: ClockPosition, outcome: Outcome, usedAssets?: string[]) {
        if (!session.id || !session.startedAt || !session.launch || !session.orchestration || !session.request.focus) return;
        this.update({ savePending: true });
        void import('../../../../features/focus-practice/history').then(({ focusResult }) => {
            this.pending = focusResult(session.id!, session.startedAt!, session.launch!, position, outcome, session.orchestration!, session.request.focus!, session.independent, usedAssets,
                session.request.elderPreview ? elderEdition : undefined, session.revised);
            this.update({ savePending: false });
            return this.retrySave();
        }).catch(() => this.update({ savePending: false, saved: false, problem: 'The authored practice session could not be recorded.' }));
    }
    async retrySave() {
        const result = this.pending;
        if (!result || this.state.savePending) return;
        this.update({ savePending: true, problem: undefined });
        try {
            if (result.scope === 'engineering-evaluation') await this.persist(result);
            else await (await import('../../../../features/focus-practice/history')).saveFocusResult(result);
            this.pending = undefined;
            this.update({ savePending: false, saved: true, ...(integratedApplicationBuild && result.scope !== 'engineering-evaluation'
                ? { savedSessionId: result.id } : {}) });
        } catch {
            this.update({ savePending: false, saved: false, problem: 'The session record was not saved. Retry when ready.' });
        }
    }
}
