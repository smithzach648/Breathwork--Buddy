export interface VerifiedLaunch {
    readonly program_sha256: string;
    readonly fs: number;
    readonly frames: number;
    readonly program: { readonly seed_u32: number; readonly schema: string };
}
export type DigestProgram = (programJson: string) => string | Promise<string>;
export type RenderStereo = (left: Float32Array, right: Float32Array, toneOnly?: boolean) => void;
export function verifyLaunch(raw: unknown, expected?: string | null, digestProgram?: DigestProgram): Promise<VerifiedLaunch>;
export function createCheckedRenderer(verified: VerifiedLaunch, mode?: 'integrated' | 'uncoupled', checkpoint?: unknown): RenderStereo;
