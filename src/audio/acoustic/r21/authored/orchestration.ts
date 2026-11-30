import { fitsReservation, type AuthoredScore, type Reservation } from './contract';
import { phaseBowlAssetId } from './independent';
import { requiresAudibleNotes, revisedScoreVersion, revisedVoiceSlots, type RevisedLaunch } from './revised';
import { melodicAssets, melodicNote } from './melodic-pacing';
import inventory from './orchestration-inventory.json';
import { entranceContexts, entranceTemplate, mixFixtureSeconds, orchestrationVersion, pacingVoiceReservation,
    type MixLevels, type MixSelection, type SupplementalBus } from './mix-config';
import { audibleEntry, auditionKey, gentleMargins, gentleProfile } from './narration';
import type { ElderClip, ElderPayload } from './elder-pack';
export interface DecodedAsset {
    id: string;
    left: Float32Array;
    right?: Float32Array;
}
export interface PreparedMix {
    version: typeof orchestrationVersion;
    selection: MixSelection;
    assets: DecodedAsset[];
    elder?: ElderPayload;
}
type InventoryEntry = typeof inventory.assets[number];
type SlotAsset = InventoryEntry | typeof melodicAssets[number];
const known = new Map(inventory.assets.map(asset => [asset.id, asset]));
const melodic = new Map(melodicAssets.map(asset => [asset.id, asset]));
const fixture = [
    ['fixture-voice', 'voice', 0, 13, 'suite.ecb.familiar.v2'],
    ['fixture-note', 'note', 0, 1.2, 'felt.inhale'],
    ['fixture-chime', 'chime', 0, 4.5, 'signals.bowl-short.1'],
    ['fixture-bowl', 'bowl', 5, 20, 'signals.bowl'],
    ['fixture-note-bowl', 'note', 5, 6.2, 'felt.inhale'],
] as const;
const gentleFixture = [['fixture-gentle-voice', 'voice', 4, 11, audibleEntry.assetId]] as const;
const peakLimit: Record<SupplementalBus, number> = { voice: .18, note: .105, signal: .115 };
const duckDepth = 1 - 10 ** (-3 / 20);
const tailFrames = (asset: SlotAsset, rate: AuthoredScore['rate']) =>
    Math.round(Math.max(asset.effectTailMs, asset.duckTailMs) * rate / 1000);

export function validMixLevels(levels: MixLevels) {
    return !!levels && [levels.bed, levels.voice, levels.note, levels.signal]
        .every(level => typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 1);
}

export function mixSlots(score: AuthoredScore, selection: MixSelection) {
    if (!selection || !['preparation', 'fixture', 'independent'].includes(selection.mode) ||
        typeof selection.notes !== 'boolean' || typeof selection.chimes !== 'boolean' ||
        !['quiet', 'hum'].includes(selection.preparation?.tuning) ||
        !['room', 'rebal'].includes(selection.preparation?.space) || !validMixLevels(selection.levels) ||
        (selection.sharedPreparationVoice !== undefined && typeof selection.sharedPreparationVoice !== 'boolean') ||
        (selection.playbackProfile !== undefined &&
            (selection.mode !== 'fixture' || ![gentleProfile.id, audibleEntry.id].includes(selection.playbackProfile))) ||
        (selection.entranceContext !== undefined &&
            (!selection.playbackProfile || !Object.hasOwn(entranceContexts, selection.entranceContext) ||
                (selection.entranceContext !== 'quick' && score.id !== entranceTemplate))))
        throw new Error('Invalid authored audio selection.');
    const slots: { reservation: Reservation; asset: SlotAsset }[] = [];
    if (selection.mode === 'fixture') {
        const context = selection.entranceContext && entranceContexts[selection.entranceContext];
        if (context && context.reservation) {
            const reservation = score.reservations.find(slot => slot.id === context.reservation && slot.bus === 'voice' &&
                slot.start_frame === context.startSeconds * score.rate);
            const stage = reservation && score.stages.find(stage => !stage.quiet &&
                stage.start_frame <= reservation.start_frame && stage.end_frame >= reservation.end_frame);
            if (reservation && stage) slots.push({ reservation, asset: known.get(audibleEntry.assetId)! });
            return slots;
        }
        for (const [id, bus, a, b, assetId] of selection.playbackProfile ? gentleFixture : fixture) {
            if (bus === 'voice' && score.variant.guidance === 'off') continue;
            if (bus === 'note' && !selection.notes) continue;
            if ((bus === 'bowl' || bus === 'chime') && !selection.chimes) continue;
            slots.push({ reservation: { id, bus, start_frame: Math.round(a * score.rate), end_frame: Math.round(b * score.rate) },
                asset: known.get(assetId)! });
        }
        return slots;
    }
    const phases = new Map(score.reservations.filter(slot => slot.bus === 'breath_clock').map(slot => [slot.id, slot]));
    for (const reservation of score.reservations) {
        const { id, bus, start_frame, end_frame } = reservation;
        if (start_frame < score.protected[1] && end_frame > score.protected[0]) continue;
        if (bus === 'voice' && (selection.mode === 'independent' || score.variant.guidance === 'off' || selection.sharedPreparationVoice === false)) continue;
        if ((bus === 'bowl' || bus === 'chime') && !selection.chimes) continue;
        if (bus === 'note' && (!selection.notes || score.variant.breath_mode === 'natural')) continue;
        const strike = bus === 'note' && score.schema === revisedScoreVersion ? melodicNote(id, score.variant.breath_mode) : undefined;
        if (strike) {
            const clock = phases.get(strike.phaseId);
            const asset = melodic.get(strike.assetId);
            if (asset && clock && start_frame === clock.start_frame + strike.index * score.rate &&
                end_frame === start_frame + score.rate && end_frame <= clock.end_frame) slots.push({ reservation, asset });
            continue;
        }
        const phase = bus === 'note' ? /^group-\d+-cycle-\d+-(inhale|hold|exhale)\.note$/.exec(id)?.[1] : undefined;
        if (bus === 'note') {
            const clock = phases.get(id.slice(0, -5));
            if (!phase || !clock || clock.start_frame !== start_frame || clock.end_frame < end_frame) continue;
        }
        const asset = phase ? known.get('felt.' + (phase === 'hold' ? 'hold-in' : phase)) :
            selection.mode === 'independent' ? (bus === 'bowl' && id.startsWith('prep-phase-bowl.') ? known.get(phaseBowlAssetId) : undefined) :
                inventory.assets.find(entry => entry.reservations.includes(id));
        if (asset && (bus === asset.bus || (asset.bus === 'signal' && (bus === 'bowl' || bus === 'chime'))))
            slots.push({ reservation, asset });
    }
    return slots;
}

export function availableMixSlots(score: AuthoredScore, selection: MixSelection) {
    const padding = selection.playbackProfile ? gentleMargins(score.rate) : { leading: 0, trailing: 0 };
    return mixSlots(score, selection).filter(({ reservation, asset }) =>
        fitsReservation(reservation, reservation.start_frame, asset.decodedFrames[score.rate] + padding.leading + padding.trailing,
            tailFrames(asset, score.rate)));
}

export function validDecodedAsset(asset: DecodedAsset, rate: AuthoredScore['rate'], extraFrames = 0) {
    const entry = known.get(asset?.id) ?? melodic.get(asset?.id);
    if (!entry || !(asset.left instanceof Float32Array) ||
        Math.abs(asset.left.length - entry.decodedFrames[rate] - extraFrames) > 1 ||
        (asset.right !== undefined && ('kind' in entry || !(asset.right instanceof Float32Array) || asset.right.length !== asset.left.length)))
        return false;
    for (const channel of asset.right ? [asset.left, asset.right] : [asset.left]) {
        for (const value of channel) if (!Number.isFinite(value) || Math.abs(value) > peakLimit[entry.bus as SupplementalBus] + 1e-7) return false;
    }
    return true;
}

export function limitAsset(id: string, left: Float32Array, right?: Float32Array) {
    const entry = (known.get(id) ?? melodic.get(id))!;
    let peak = 0;
    for (const channel of right ? [left, right] : [left])
        for (const value of channel) peak = Math.max(peak, Math.abs(value));
    const scale = Math.min(1, peakLimit[entry.bus as SupplementalBus] / peak);
    if (scale < 1) {
        for (let i = 0; i < left.length; i++) left[i] *= scale;
        if (right) for (let i = 0; i < right.length; i++) right[i] *= scale;
    }
    return { id, left, ...(right ? { right } : {}) };
}

interface Clip {
    start: number; end: number; asset: DecodedAsset; pacingOnly: boolean; voiceStart: number; voiceEnd: number; used?: boolean;
    speechIntervals?: readonly (readonly [number, number])[];
    speechCursor?: number;
    requiresTones?: boolean;
}
class Bus {
    readonly clips: Clip[] = [];
    private next = 0;
    active?: Clip;
    releaseStart = 0;
    releaseEnd = 0;
    left = 0;
    right = 0;
    level: number;
    target: number;
    constructor(level: number, private readonly expireWhenMuted = false) { this.level = this.target = level; }
    hasWorkBefore(end: number) {
        return !!this.active || !!this.left || !!this.right || this.level !== this.target ||
            (this.clips[this.next]?.start ?? Infinity) < end;
    }
    release(frame: number, duration: number) {
        if (!this.active || frame >= this.active.end) return;
        if (!duration) { this.active = undefined; return; }
        const end = Math.min(this.active.end, frame + duration);
        if (!this.releaseEnd || end < this.releaseEnd) {
            // Preserve the envelope already applied, including a Natural → Pause race.
            if (!this.releaseEnd) this.releaseStart = frame;
            this.releaseEnd = end;
        }
    }
    render(frame: number, blocked: boolean, levelStep: number, natural = false, tones = true) {
        if (this.expireWhenMuted && this.target === 0) this.release(frame, Math.ceil(1 / levelStep));
        while (this.next < this.clips.length && this.clips[this.next].start <= frame) {
            const clip = this.clips[this.next++];
            if (!blocked && clip.start === frame && !(natural && clip.pacingOnly) && (!clip.requiresTones || tones) && (!this.expireWhenMuted || this.target > 0)) {
                this.active = clip;
                this.releaseEnd = 0;
            }
        }
        if (this.level !== this.target) this.level += Math.max(-levelStep, Math.min(levelStep, this.target - this.level));
        const active = this.active;
        if (!active || frame >= active.end || (this.releaseEnd && frame >= this.releaseEnd)) {
            this.active = undefined;
            this.left = this.right = 0;
            return;
        }
        const offset = frame - active.start;
        const release = this.releaseEnd ? (this.releaseEnd - frame) / (this.releaseEnd - this.releaseStart) : 1;
        const gain = this.level * release;
        this.left = active.asset.left[offset] * gain;
        this.right = (active.asset.right ?? active.asset.left)[offset] * gain;
        if (active.used === false && (this.left || this.right)) active.used = true;
    }
}

type BusSample = (frame: number, voiceL: number, voiceR: number, noteL: number, noteR: number,
    signalL: number, signalR: number, bedL: number, bedR: number, bedGain: number) => void;
export class AuthoredMix {
    private readonly voice: Bus;
    private readonly note: Bus;
    private readonly signal: Bus;
    private readonly releaseFrames: number;
    private readonly attackStep: number;
    private readonly recoveryStep: number;
    private readonly levelStep: number;
    private bed: number;
    private bedTarget: number;
    private duck = 0;
    private blocked = false;
    private natural = false;
    readonly evaluationEnd?: number;
    readonly independent: boolean;
    private readonly completePacing: boolean;
    constructor(score: AuthoredScore, mix: PreparedMix, private readonly tap?: BusSample, fixtureOffset = 0,
        independentVoiceFixture?: string, elderClips: readonly ElderClip[] = [],
        revised?: RevisedLaunch, revisedFixture?: 'short' | 'maximum' | 'speech-sample') {
        if (mix.version !== orchestrationVersion || !Array.isArray(mix.assets) || mix.assets.length > inventory.assets.length + melodicAssets.length)
            throw new Error('Invalid authored orchestration version or asset budget.');
        this.independent = mix.selection.mode === 'independent';
        const slots = availableMixSlots(score, mix.selection);
        const padding = mix.selection.playbackProfile ? gentleMargins(score.rate) : { leading: 0, trailing: 0 };
        const allowed = new Set(slots.map(slot => slot.asset.id));
        const assets = new Map<string, DecodedAsset>();
        for (const asset of mix.assets) {
            if (!allowed.has(asset?.id) || assets.has(asset.id) ||
                !validDecodedAsset(asset, score.rate, padding.leading + padding.trailing))
                throw new Error('Invalid preloaded authored asset.');
            if (revised?.options.bowlDb && asset.id === phaseBowlAssetId) {
                const gain = 10 ** (revised.options.bowlDb/20);
                assets.set(asset.id, limitAsset(asset.id,asset.left.map(x=>x*gain),asset.right?.map(x=>x*gain)));
            } else assets.set(asset.id, asset);
        }
        const quick = mix.selection.entranceContext === undefined || mix.selection.entranceContext === 'quick';
        if (mix.selection.mode === 'fixture' && quick) this.evaluationEnd = Math.min(score.frames, fixtureOffset + mixFixtureSeconds * score.rate);
        if (!quick && fixtureOffset) throw new Error('Scored listening contexts start from frame zero.');
        const voiceKey = mix.selection.entranceContext || mix.selection.playbackProfile === audibleEntry.id ? auditionKey(score.rate) : undefined;
        const levels = mix.selection.levels;
        this.voice = new Bus(levels.voice, this.independent);
        this.note = new Bus(levels.note, !!revised);
        const notes = slots.filter(({reservation})=>reservation.bus==='note');
        this.completePacing = notes.length>0 && notes.every(({asset})=>assets.has(asset.id));
        this.signal = new Bus(levels.signal, mix.selection.mode === 'independent');
        this.bed = this.bedTarget = levels.bed;
        this.releaseFrames = Math.round(.025 * score.rate);
        this.attackStep = duckDepth / Math.round(.120 * score.rate);
        this.recoveryStep = duckDepth / Math.round(.650 * score.rate);
        this.levelStep = 1 / Math.round(.020 * score.rate);
        for (const { reservation, asset } of slots) {
            if (revised && reservation.bus==='note' && !this.completePacing) continue;
            const buffer = assets.get(asset.id);
            if (!buffer) continue;
            const start = reservation.start_frame + fixtureOffset;
            const tail = tailFrames(asset, score.rate);
            const end = reservation.end_frame + fixtureOffset;
            if (!fitsReservation({ start_frame: start, end_frame: end }, start, buffer.left.length, tail) || end > score.frames ||
                (start < score.protected[1] && end > score.protected[0]))
                continue;
            this[asset.bus as SupplementalBus].clips.push({ start, end: start + buffer.left.length, asset: buffer,
                pacingOnly: reservation.id === pacingVoiceReservation, used: this.independent ? false : undefined,
                voiceStart: start + padding.leading + (voiceKey?.start ?? 0),
                voiceEnd: voiceKey ? start + padding.leading + voiceKey.end : start + buffer.left.length - padding.trailing });
        }
        for (const clip of elderClips) {
            const start = clip.reservation.start_frame;
            const revisedPacing = !!revised && clip.reservation.id === revisedVoiceSlots.breath && score.variant.breath_mode !== 'natural';
            this.voice.clips.push({ start, end: start + clip.left.length, asset: { id: clip.recordingKey, left: clip.left },
                pacingOnly: clip.reservation.id === pacingVoiceReservation || revisedPacing,
                ...(revisedPacing ? { requiresTones: requiresAudibleNotes(score.variant.breath_mode) } : {}),
                used: false, voiceStart: start, voiceEnd: start + clip.left.length,
                speechIntervals: clip.speechIntervals, speechCursor: 0 });
        }
        if (independentVoiceFixture !== undefined) {
            const slot = this.independent && score.reservations.find(r => r.bus === 'voice' && r.id === independentVoiceFixture);
            const duration = Math.round(score.rate * .6);
            if (!slot || !fitsReservation(slot, slot.start_frame, duration, Math.round(score.rate * .65)))
                throw new Error('Ineligible independent non-speech QA fixture.');
            const edge = Math.round(score.rate * .01);
            const left = Float32Array.from({ length: duration }, (_, i) =>
                .045 * Math.sin(i * 2 * Math.PI * 220 / score.rate) * Math.min(1, i / edge, (duration - 1 - i) / edge));
            this.voice.clips.push({ start: slot.start_frame, end: slot.start_frame + duration,
                asset: { id: 'qa.independent.non-speech', left }, pacingOnly: slot.id === pacingVoiceReservation, used: false,
                voiceStart: slot.start_frame + 1, voiceEnd: slot.start_frame + duration - 1 });
        }
        if (revisedFixture) {
            if (!revised || !['short','maximum','speech-sample'].includes(revisedFixture)) throw new Error('Unverified revised QA fixture.');
            const ids = new Set<string>(Object.values(revisedVoiceSlots));
            for (const r of score.reservations.filter(reservation=>ids.has(reservation.id))) {
                const lead=Math.round(.2*score.rate), tail=Math.round(.35*score.rate), recovery=Math.round(.65*score.rate);
                const speechSample=revisedFixture==='speech-sample' ? elderClips.find(clip=>clip.reservation.id==='ecb-guide') : undefined;
                if (revisedFixture==='speech-sample' && !speechSample) continue;
                const sampleStart=speechSample?.speechIntervals[0]?.[0] ?? 0;
                const dry=revisedFixture==='maximum' ? r.end_frame-r.start_frame-lead-recovery : Math.round((speechSample?1.8:.6)*score.rate);
                const length=lead+dry+tail;
                if (!fitsReservation(r,r.start_frame,Math.max(length,lead+dry+recovery),0)) throw new Error('Revised fixture exceeds its playback allowance.');
                const left=new Float32Array(length), ramp=Math.round(.02*score.rate);
                // A non-speech envelope exercises exact occupancy and ducking without an imitation recording.
                for (let i=0;i<dry;i++) {
                    const pulse=.35+.65*(.5+.5*Math.sin(i*2*Math.PI*4.25/score.rate));
                    const raw=speechSample ? speechSample.left[sampleStart+i] ?? 0 : .032*Math.sin(i*2*Math.PI*213/score.rate)*pulse;
                    left[lead+i]=raw*Math.min(1,i/ramp,(dry-1-i)/ramp);
                }
                const paced=r.id===revisedVoiceSlots.breath && score.variant.breath_mode!=='natural';
                const requiresTones=paced && requiresAudibleNotes(score.variant.breath_mode);
                this.voice.clips.push({start:r.start_frame,end:r.start_frame+length, asset:{id:'qa.'+r.id+'-'+revisedFixture,left},
                    used:false,pacingOnly:paced,requiresTones,voiceStart:r.start_frame,voiceEnd:r.start_frame+length,
                    speechIntervals:[[lead,lead+dry]],speechCursor:0});
            }
        }
        for (const bus of [this.voice, this.note, this.signal]) {
            bus.clips.sort((a, b) => a.start - b.start);
            if (bus.clips.some((clip, i) => i > 0 && clip.start < bus.clips[i - 1].end))
                throw new Error('Authored clips overlap on the same bus.');
        }
    }
    usedAssets() {
        const ids = new Set<string>();
        for (const bus of [this.voice, this.note, this.signal])
            for (const clip of bus.clips) if (clip.used) ids.add(clip.asset.id);
        return [...ids].sort();
    }
    canSpeakPacing() { return this.completePacing && this.note.target>0 && !this.natural; }
    levels(levels: MixLevels) {
        if (!validMixLevels(levels)) return;
        this.bedTarget = levels.bed;
        this.voice.target = levels.voice;
        this.note.target = levels.note;
        this.signal.target = levels.signal;
    }
    cancel(frame: number, reason: 'natural' | 'pause' | 'stop' | 'interrupt') {
        if (reason === 'natural') {
            this.natural = true;
            this.note.release(frame, this.releaseFrames);
            if (this.voice.active?.pacingOnly) this.voice.release(frame, this.releaseFrames);
            return;
        }
        const release = reason === 'interrupt' ? 0 : this.releaseFrames;
        this.blocked = true;
        this.voice.release(frame, release);
        this.note.release(frame, release);
        this.signal.release(frame, release);
        if (reason === 'interrupt') this.duck = 0;
    }
    paused() { this.duck = 0; }
    resume() { this.blocked = false; }
    render(left: Float32Array, right: Float32Array, start: number, length: number) {
        const { voice, note, signal, blocked, levelStep } = this;
        const end = start + length;
        const voiceWork = voice.hasWorkBefore(end), noteWork = note.hasWorkBefore(end), signalWork = signal.hasWorkBefore(end);
        // A settled, unity bed with no active, due or changing supplemental bus is already the mix.
        if (!this.tap && !voiceWork && !noteWork && !signalWork && !this.duck && this.bed === 1 && this.bedTarget === 1) return;
        for (let i = 0; i < length; i++) {
            const frame = start + i;
            if (voiceWork) {
                const tones=this.canSpeakPacing();
                if (!tones && voice.active?.requiresTones) voice.release(frame,this.releaseFrames);
                voice.render(frame, blocked, levelStep, this.natural, tones);
            }
            if (noteWork) note.render(frame, blocked || this.natural, levelStep);
            if (signalWork) signal.render(frame, blocked, levelStep);
            const activeVoice = voice.active;
            let speech = activeVoice && frame >= activeVoice.voiceStart && frame < activeVoice.voiceEnd;
            if (speech && activeVoice?.speechIntervals) {
                const span = activeVoice.speechIntervals[activeVoice.speechCursor!];
                const offset = frame - activeVoice.start;
                if (span && offset >= span[1]) activeVoice.speechCursor!++;
                const current = activeVoice.speechIntervals[activeVoice.speechCursor!];
                speech = !!current && offset >= current[0] && offset < current[1];
            }
            const keyed = speech && voice.level > 0 && !voice.releaseEnd;
            if (keyed) this.duck = Math.min(duckDepth, this.duck + this.attackStep);
            else if (this.duck) this.duck = Math.max(0, this.duck - this.recoveryStep);
            if (this.bed !== this.bedTarget) this.bed += Math.max(-levelStep, Math.min(levelStep, this.bedTarget - this.bed));
            const bedGain = this.bed * (1 - this.duck);
            const bedL = left[i] * bedGain, bedR = right[i] * bedGain;
            left[i] = bedL + voice.left + note.left + signal.left;
            right[i] = bedR + voice.right + note.right + signal.right;
            this.tap?.(frame, voice.left, voice.right, note.left, note.right, signal.left, signal.right, bedL, bedR, bedGain);
        }
    }
}
