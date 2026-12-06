import identities from './registry/identities.json';
import coefficients from './registry/timer-coefficients.json';
import type { R21SceneId } from '../../../meditation/acoustic-scenes';
import { identityId, progressionIssue, progressionSeconds, transitionBetween, type FocusProgression } from '../../../meditation/progression';

/** The seven frozen stable identities, not a truncated authored journey.
 * Coefficients are the non-timeline fields of the pinned Focus 21 programs.
 * An independent timer always has a fixed plateau and a different envelope.
 */
export const timerRates = [44100, 48000] as const;
type TimerRate = typeof timerRates[number];
export const timerProcessor = 'breathward-timer-r21';
export const timerRateSupported = (rate: number): rate is TimerRate => timerRates.some(r=>r===rate);
export function timerProgram(selection: R21SceneId | FocusProgression, rate: number, seconds: number) {
    if (!timerRateSupported(rate) || !Number.isInteger(seconds) || seconds < 60 || seconds > 3618)
        throw new RangeError('Unsupported timer sound clock.');
    const progression = typeof selection === 'string' ? undefined : selection;
    if (progression && (progressionIssue(progression) || progressionSeconds(progression) !== seconds))
        throw new RangeError('Invalid Focus progression or timer duration.');
    const scene = typeof selection === 'string' ? selection : selection?.stages?.[0]?.scene;
    const identity = scene && identities.identities[identityId(scene)];
    if (!identity || scene !== `r21-${identity.level}`) throw new RangeError('Unknown timer soundscape.');
    const curves = Object.fromEntries(Object.entries(identity.values).map(([field, value]) =>
        [field, { initial: value, final: value, curves_frames: [] as number[][] }]));
    if (progression) {
        let at = progression.stages[0].dwellSeconds * rate;
        for (let i = 1; i < progression.stages.length; ++i) {
            const stage = progression.stages[i], edge = transitionBetween(progression.stages[i - 1].scene, stage.scene)!;
            const transitionFrames = stage.incoming!.seconds * rate;
            for (const point of edge.automation) {
                const field = curves[point.parameter_path];
                if (!field || Math.abs(field.final - point.from_value) > 1e-12 ||
                    !['constant', 'smoothstep'].includes(point.trajectory))
                    throw new RangeError('The Focus trajectory does not match the frozen identity.');
                if (point.from_value === point.to_value) continue;
                if (point.trajectory !== 'smoothstep') throw new RangeError('Unsupported Focus trajectory.');
                field.curves_frames.push([
                    at + Math.round(point.start_fraction * transitionFrames),
                    at + Math.round(point.end_fraction * transitionFrames),
                    point.to_value - point.from_value,
                ]);
                field.final = point.to_value;
            }
            at += transitionFrames + stage.dwellSeconds * rate;
        }
        if (at !== seconds * rate) throw new RangeError('Invalid Focus sample-frame budget.');
    }
    return { ...coefficients[rate], fs: rate, frames: rate * seconds, curves };
}

type Program = ReturnType<typeof timerProgram>;
type FilterState = [number, number][][][];
export function timerCheckpoint(program: Program, frame: number) {
    const lengths = [...program.tilt.map(()=>1),program.hp.length,
        ...program.room.sos_by_cutoff.map(rows=>rows.length),...program.body.sos_by_cutoff.map(rows=>rows.length),
        program.uncoupled_lp.length];
    return { frame, blend_mode: 'integrated' as const,
        filter_state: lengths.map(length=>Array.from({length},()=>[[0,0],[0,0]])) as FilterState };
}
