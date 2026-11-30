import type { RenderStereo, RendererCheckpoint, VerifiedLaunch } from '../vendor/runtime/checked_renderer.mjs';
import { arrivalSeconds, continuousEcbPresentation, crossfadeSeconds, emergenceSeconds, type RevisedLaunch } from './revised';
export { continuousEcbPresentation } from './revised';

type StereoTap = (left: Float32Array,right: Float32Array) => void;
const preparationRiseSeconds = 16;
const bowlTailSeconds = 4.5;
const skipRiseSeconds = .35;
const settledMasker = .065;
const arrivalMasker = .065 + .0806;
const smooth = (u: number) => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);

export function assertEcbEnvelope({ program, fs }: VerifiedLaunch) {
    type Curve = { initial: number; curves_frames: readonly (readonly [number, number, number])[] };
    const { curves } = program as VerifiedLaunch['program'] & { curves: Record<string, Curve> };
    const masker = curves['masker.gain'];
    const handoff = (arrivalSeconds + crossfadeSeconds) * fs;
    const constantUntilHandoff = (curve: Curve) => curve.curves_frames.every(([start, , delta]) => start >= handoff || delta === 0);
    const [rise, approach, next] = masker.curves_frames;
    if (masker.initial !== 0 || rise[0] !== 0 || rise[1] !== preparationRiseSeconds * fs || rise[2] !== settledMasker ||
        approach[0] !== 18 * fs || approach[1] !== 108 * fs || approach[2] !== .0806 || (next && next[0] < handoff) ||
        !constantUntilHandoff(curves['output.trim']) ||
        !Object.entries(curves).filter(([key]) => /^tones\..+(?:peak_gain|fifth_gain|octave_gain)$/.test(key))
            .every(([, curve]) => curve.initial === 0 && constantUntilHandoff(curve)))
        throw new Error('The ECB continuity profile requires the qualified acoustic entry envelope.');
}

export class ArrivalPresentation {
    private introduction?: RenderStereo;
    private buffer = [new Float32Array(128),new Float32Array(128)] as const;
    readonly handoffFrames: number;
    private readonly fadeInFrames: number;
    private readonly continuity: boolean;
    constructor(private readonly create: (state?: RendererCheckpoint) => RenderStereo, readonly offset: number, private readonly rate: number,
        frame = 0, introduction?: RendererCheckpoint, profile?: RevisedLaunch['presentation']) {
        this.handoffFrames = crossfadeSeconds*rate;
        this.fadeInFrames = emergenceSeconds*rate;
        this.continuity = profile === continuousEcbPresentation;
        if (this.needsIntroduction(frame)) this.introduction = create(introduction);
    }
    needsIntroduction(frame: number) { return this.offset > 0 && frame < this.offset+this.handoffFrames; }
    baseFrame(frame: number) { return Math.max(0,frame-this.offset); }
    checkpoint(pin: string) { return this.introduction?.checkpoint(pin); }
    restore(frame: number, state?: RendererCheckpoint) {
        if (this.needsIntroduction(frame) !== !!state || (state && state.frame !== frame))
            throw new Error('The Arrival checkpoint is mismatched.');
        this.introduction=state ? this.create(state) : undefined;
    }
    private presentPreparation(left: Float32Array, right: Float32Array, frame: number, start: number) {
        if (!this.continuity) return;
        // The checked versions start with only a masker. Its frozen rise is smoothstep from 0 to .065 in 16 s.
        // Undo that envelope for presentation only. Keep the warm Arrival level through the bowl decay, then
        // converge exactly to native gain. In Skip, start from silence over 350 ms without advancing either clock.
        const count = Math.min(left.length, this.offset + preparationRiseSeconds * this.rate - frame);
        for (let i = start; i < count; i++) {
            const seconds = (frame + i - this.offset) / this.rate;
            if (seconds === 0) continue; // The exact incoming source sample is already zero.
            const original = settledMasker * smooth(seconds / preparationRiseSeconds);
            const settling = smooth((seconds - bowlTailSeconds) / (preparationRiseSeconds - bowlTailSeconds));
            const edge = this.offset ? 1 : smooth(seconds / skipRiseSeconds);
            const gain = edge * (arrivalMasker + settling * (settledMasker - arrivalMasker)) / original;
            left[i] *= gain;
            right[i] *= gain;
        }
    }
    render(base: RenderStereo, frame: number, left: Float32Array, right: Float32Array, raw?: StereoTap) {
        const intro = this.introduction;
        if (!intro) {
            base(left,right); raw?.(left,right);
            this.presentPreparation(left, right, frame, 0);
            return;
        }
        const prefix = Math.min(left.length,Math.max(0,this.offset-frame));
        if (prefix) intro(left.subarray(0,prefix),right.subarray(0,prefix));
        const body = left.length-prefix;
        if (body) base(left.subarray(prefix),right.subarray(prefix));
        raw?.(left,right);
        this.presentPreparation(left, right, frame, prefix);
        for (let i=0;i<prefix && frame+i<this.fadeInFrames;i++) {
            const gain=.5-.5*Math.cos(Math.PI*(frame+i)/(this.fadeInFrames-1));
            left[i]*=gain; right[i]*=gain;
        }
        const overlap=Math.min(body,Math.max(0,this.offset+this.handoffFrames-frame-prefix));
        if (overlap) {
            if (this.buffer[0].length<overlap) this.buffer=[new Float32Array(overlap),new Float32Array(overlap)];
            const [l,r]=this.buffer.map(channel=>channel.subarray(0,overlap));
            intro(l,r);
            for (let i=0;i<overlap;i++) {
                const position=frame+prefix+i-this.offset;
                const progress=.5-.5*Math.cos(Math.PI*position/(this.handoffFrames-1));
                const outgoing = this.continuity ? Math.cos(progress * Math.PI / 2) : 1 - progress;
                const incoming = this.continuity ? Math.sin(progress * Math.PI / 2) : progress;
                left[prefix+i]=l[i]*outgoing+left[prefix+i]*incoming;
                right[prefix+i]=r[i]*outgoing+right[prefix+i]*incoming;
            }
        }
        if (!this.needsIntroduction(frame+left.length)) this.introduction=undefined;
    }
}
