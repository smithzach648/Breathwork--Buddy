/** Type binding for the unchanged renderer. Validation for externally supplied
 * programs remains in checked_renderer. Internal timer programs are built
 * exclusively from static, vetted inputs in timer-program.ts. */
import type { timerProgram, timerCheckpoint } from './timer-program';
export function createRenderer(program: ReturnType<typeof timerProgram>, mode: 'integrated',
    checkpoint?: ReturnType<typeof timerCheckpoint>): (left: Float32Array, right: Float32Array, toneOnly?: boolean) => void;
