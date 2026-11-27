export interface VerifiedLaunch {
    readonly program_sha256: string;
    readonly fs: number;
    readonly frames: number;
    readonly program: { readonly seed_u32: number; readonly schema: string };
}
export type DigestProgram = (programJson: string) => string | Promise<string>;
export interface RendererCheckpoint {
    schema: 'bbw.dsp.checkpoint/1.1.0';
    program_sha256: string;
    fs: number;
    program_frames: number;
    blend_mode: 'integrated' | 'uncoupled';
    frame: number;
    filter_state: number[][][][];
}
export interface RenderStereo {
    (left: Float32Array, right: Float32Array, toneOnly?: boolean): void;
    checkpoint(programSha256: string): RendererCheckpoint;
}
export function verifyLaunch(raw: unknown, expected?: string | null, digestProgram?: DigestProgram): Promise<VerifiedLaunch>;
export function validateCheckpoint(verified: VerifiedLaunch, mode: 'integrated' | 'uncoupled', checkpoint: unknown): void;
export function createCheckedRenderer(verified: VerifiedLaunch, mode?: 'integrated' | 'uncoupled', checkpoint?: unknown): RenderStereo;
