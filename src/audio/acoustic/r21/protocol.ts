export type PreviewStatus = 'idle' | 'preparing' | 'playing' | 'stopping' | 'complete' | 'unavailable';
export interface PreviewState {
    status: PreviewStatus;
    programId?: string;
    elapsed: number;
    level: number;
    error?: string;
}

export function previewActive(preview?: PreviewState) {
    return preview?.status === 'preparing' || preview?.status === 'playing' || preview?.status === 'stopping';
}

// Accepted only by the separately built native-browser test processor.
export interface CaptureRequest {
    checkpoint?: unknown;
    length: number;
    timingClock?: SharedArrayBuffer;
}
export type WorkletCommand =
    | { type: 'prepare'; launch: unknown; programId?: string; capture?: CaptureRequest }
    | { type: 'start' }
    | { type: 'stop' }
    | { type: 'dispose' };
export type WorkletEvent =
    | { type: 'ready' }
    | { type: 'progress'; rendered: number }
    | { type: 'ended'; rendered: number; complete: boolean }
    | { type: 'error'; reason: string }
    | {
        type: 'capture'; left: Float32Array; right: Float32Array; timings: Float64Array;
        gaps: number; startFrame: number; rendered: number; quantum: number; rate: number; clock: string;
    };
