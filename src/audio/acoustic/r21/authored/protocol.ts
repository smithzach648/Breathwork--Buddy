import type { TimingOptions, AuthoredLaunch } from './contract';
import type { AuthoredCheckpoint, ClockNotice, ClockPosition, Trace } from './clock';

export interface AuthoredRequest {
    templateId: string;
    options: TimingOptions;
    bed: number;
    recordEvaluation: boolean;
}
export interface DiagnosticCapture {
    length: number;
    checkpoint?: unknown;
    timingClock?: SharedArrayBuffer;
}
export type AuthoredCommandName = 'start' | 'pause' | 'resume' | 'stop' | 'natural' | 'interrupt' | 'dispose';
export type AuthoredCommand = { type: AuthoredCommandName } |
    { type: 'prepare'; launch: AuthoredLaunch; scoreText: string; program: unknown; capture?: DiagnosticCapture };
export type AuthoredEvent = ClockNotice |
    { type: 'frozen'; reason: 'pause' | 'interruption'; position: ClockPosition; checkpoint: AuthoredCheckpoint } |
    { type: 'trace'; entry: Trace } |
    { type: 'fault'; error: string };
export interface AuthoredStatus {
    status: 'idle' | 'preparing' | 'ready' | 'playing' | 'pausing' | 'paused' | 'resuming' |
        'interrupted' | 'stopping' | 'completed' | 'ended-early' | 'failed';
    launch?: AuthoredLaunch;
    position?: ClockPosition;
    resumeAvailable?: boolean;
    recovering?: boolean;
    eligibleEvents: number;
    cancelledEvents: number;
    problem?: string;
    saved?: boolean;
    savePending?: boolean;
}

export function authoredActive(state?: AuthoredStatus) {
    return !!state && (state.status === 'interrupted' ? !!(state.resumeAvailable || state.recovering) :
        ['preparing', 'ready', 'playing', 'pausing', 'paused', 'resuming', 'stopping'].includes(state.status));
}
