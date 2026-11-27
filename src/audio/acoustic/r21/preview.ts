import { previewSeconds, processorName, supportedRate, verifySealedLaunch } from './launch';
import { previewActive, type PreviewState, type WorkletCommand, type WorkletEvent } from './protocol';

interface Output {
    context: AudioContext;
    master: GainNode;
    claim(): () => void;
}
interface Playback {
    context?: AudioContext;
    node?: AudioWorkletNode;
    bed?: GainNode;
    release?: () => void;
    deadline?: ReturnType<typeof setTimeout>;
}

export class IntegratedPreview {
    state: PreviewState = { status: 'idle', elapsed: 0, level: 1 };
    private session?: Playback;
    private modules = new WeakMap<AudioContext, Promise<void>>();
    constructor(private changed: () => void) {}

    private update(patch: Partial<PreviewState>) {
        this.state = { ...this.state, ...patch };
        this.changed();
    }
    private dispose(session: Playback, status: PreviewState['status'], error?: string) {
        if (this.session !== session) return;
        this.session = undefined;
        clearTimeout(session.deadline);
        if (session.node) {
            session.node.port.postMessage({ type: 'dispose' } satisfies WorkletCommand);
            session.node.port.onmessage = null;
            session.node.port.close();
            session.node.onprocessorerror = null;
            session.node.disconnect();
        }
        session.bed?.disconnect();
        session.release?.();
        this.update({ status, error });
    }
    private fail(session: Playback, error: unknown) {
        this.dispose(session, 'unavailable', error instanceof Error ? error.message : 'Integrated audio could not start.');
    }
    async start(unlock: () => Promise<Output | undefined>) {
        if (this.session) return;
        const session: Playback = {};
        this.session = session;
        session.deadline = setTimeout(() => this.fail(session, new Error('Integrated audio preparation timed out. Try Start again.')), 8000);
        this.update({ status: 'preparing', elapsed: 0, error: undefined });
        try {
            const output = await unlock();
            if (this.session !== session) return;
            if (!output || output.context.state !== 'running')
                throw new Error('The audio output is unavailable. Try Start again.');
            const { context, master } = output;
            session.context = context;
            const rate = context.sampleRate;
            if (!supportedRate(rate))
                throw new Error(`The audio output is ${rate} Hz. The sealed preview supports 44.1 and 48 kHz.`);
            if (!context.audioWorklet) throw new Error('This browser does not support the integrated audio processor.');
            const { sealedAssets, workletUrl } = await import('virtual:r21-preview-assets');
            if (this.session !== session) return;
            const { launch, transport } = sealedAssets[rate];
            const verified = await verifySealedLaunch(launch, rate);
            if (transport.fs !== rate || transport.total_frames !== verified.frames)
                throw new Error('The sealed transport does not match the playback clock.');
            if (this.session !== session) return;
            let loading = this.modules.get(context);
            if (!loading) {
                loading = context.audioWorklet.addModule(workletUrl);
                this.modules.set(context, loading);
            }
            try { await loading; }
            catch (error) { this.modules.delete(context); throw error; }
            if (this.session !== session) return;
            const node = new AudioWorkletNode(context, processorName, {
                numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
            });
            session.node = node;
            node.onprocessorerror = () => this.fail(session, new Error('The audio processor stopped. Try Start again.'));
            node.port.onmessage = ({ data }: MessageEvent<WorkletEvent>) => {
                if (this.session !== session) return;
                try {
                    switch (data.type) {
                        case 'ready': {
                            if (this.state.status !== 'preparing') break;
                            if (context.state !== 'running') { this.interrupt(); break; }
                            const bed = context.createGain();
                            session.bed = bed;
                            bed.gain.value = this.state.level;
                            session.release = output.claim();
                            bed.connect(master);
                            node.connect(bed);
                            node.port.postMessage({ type: 'start' } satisfies WorkletCommand);
                            clearTimeout(session.deadline);
                            this.update({ status: 'playing' });
                            break;
                        }
                        case 'progress':
                            this.update({ elapsed: data.rendered / rate });
                            break;
                        case 'ended':
                            this.state = { ...this.state, elapsed: data.complete ? previewSeconds : data.rendered / rate };
                            this.dispose(session, data.complete ? 'complete' : 'idle');
                            break;
                        case 'error':
                            this.fail(session, new Error(`Integrated audio unavailable: ${data.reason}`));
                            break;
                    }
                } catch (error) { this.fail(session, error); }
            };
            node.port.postMessage({ type: 'prepare', launch } satisfies WorkletCommand);
        } catch (error) { this.fail(session, error); }
    }
    stop(immediate = false) {
        const session = this.session;
        if (!session) return;
        if (!immediate && this.state.status === 'stopping') return;
        if (!immediate && this.state.status === 'playing' && session.node) {
            session.node.port.postMessage({ type: 'stop' } satisfies WorkletCommand);
            session.deadline = setTimeout(() => this.dispose(session, 'idle'), 500);
            this.update({ status: 'stopping' });
        } else {
            this.dispose(session, 'idle');
        }
    }
    interrupt() {
        const session = this.session;
        if (session?.context && previewActive(this.state))
            this.fail(session, new Error('Playback was interrupted. Select Start to restart from the beginning.'));
    }
    setLevel(level: number) {
        if (!Number.isFinite(level)) return;
        level = Math.max(0, Math.min(1, level));
        const session = this.session;
        if (session?.bed && session.context)
            session.bed.gain.setTargetAtTime(level, session.context.currentTime, 0.015);
        this.update({ level });
    }
}
