import { fitsReservation, type AuthoredScore, type Reservation } from './contract';
import inventory from './orchestration-inventory.json';
import { entranceContexts, entranceTemplate, mixFixtureSeconds, orchestrationVersion, pacingVoiceReservation,
    type MixLevels, type MixSelection, type SupplementalBus } from './mix-config';
import { audibleEntry, auditionKey, gentleMargins, gentleProfile } from './narration';
export interface DecodedAsset {
    id: string;
    left: Float32Array;
    right?: Float32Array;
}
export interface PreparedMix {
    version: typeof orchestrationVersion;
    selection: MixSelection;
    assets: DecodedAsset[];
}
type InventoryEntry = typeof inventory.assets[number];
const known = new Map(inventory.assets.map(asset => [asset.id, asset]));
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
const tailFrames = (asset: InventoryEntry, rate: AuthoredScore['rate']) =>
    Math.round(Math.max(asset.effectTailMs, asset.duckTailMs) * rate / 1000);

export function validMixLevels(levels: MixLevels) {
    return !!levels && [levels.bed, levels.voice, levels.note, levels.signal]
        .every(level => typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 1);
}

export function mixSlots(score: AuthoredScore, selection: MixSelection) {
    if (!selection || !['preparation', 'fixture'].includes(selection.mode) ||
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
    const slots: { reservation: Reservation; asset: InventoryEntry }[] = [];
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
    for (const reservation of score.reservations) {
        const { id, bus, start_frame, end_frame } = reservation;
        if (start_frame < score.protected[1] && end_frame > score.protected[0]) continue;
        if (bus === 'voice' && (score.variant.guidance === 'off' || selection.sharedPreparationVoice === false)) continue;
        if ((bus === 'bowl' || bus === 'chime') && !selection.chimes) continue;
        if (bus === 'note' && (!selection.notes || score.variant.breath_mode === 'natural')) continue;
        const phase = bus === 'note' ? /^group-\d+-cycle-\d+-(inhale|hold|exhale)\.note$/.exec(id)?.[1] : undefined;
        if (bus === 'note' && (!phase || !score.reservations.some(clock => clock.bus === 'breath_clock' &&
            clock.id === id.slice(0, -5) && clock.start_frame === start_frame && clock.end_frame >= end_frame))) continue;
        const asset = phase ? known.get('felt.' + (phase === 'hold' ? 'hold-in' : phase)) :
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
    const entry = known.get(asset?.id);
    if (!entry || !(asset.left instanceof Float32Array) ||
        Math.abs(asset.left.length - entry.decodedFrames[rate] - extraFrames) > 1 ||
        (asset.right !== undefined && (!(asset.right instanceof Float32Array) || asset.right.length !== asset.left.length)))
        return false;
    for (const channel of asset.right ? [asset.left, asset.right] : [asset.left]) {
        for (const value of channel) if (!Number.isFinite(value) || Math.abs(value) > peakLimit[entry.bus as SupplementalBus] + 1e-7) return false;
    }
    return true;
}

export function limitAsset(id: string, left: Float32Array, right?: Float32Array) {
    const entry = known.get(id)!;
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

interface Clip { start: number; end: number; asset: DecodedAsset; pacingOnly: boolean; voiceStart: number; voiceEnd: number }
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
    constructor(level: number) { this.level = this.target = level; }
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
    render(frame: number, blocked: boolean, levelStep: number, natural = false) {
        while (this.next < this.clips.length && this.clips[this.next].start <= frame) {
            const clip = this.clips[this.next++];
            if (!blocked && clip.start === frame && !(natural && clip.pacingOnly)) {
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
    constructor(score: AuthoredScore, mix: PreparedMix, private readonly tap?: BusSample, fixtureOffset = 0) {
        if (mix.version !== orchestrationVersion || !Array.isArray(mix.assets) || mix.assets.length > inventory.assets.length)
            throw new Error('Invalid authored orchestration version or asset budget.');
        const slots = availableMixSlots(score, mix.selection);
        const padding = mix.selection.playbackProfile ? gentleMargins(score.rate) : { leading: 0, trailing: 0 };
        const allowed = new Set(slots.map(slot => slot.asset.id));
        const assets = new Map<string, DecodedAsset>();
        for (const asset of mix.assets) {
            if (!allowed.has(asset?.id) || assets.has(asset.id) ||
                !validDecodedAsset(asset, score.rate, padding.leading + padding.trailing))
                throw new Error('Invalid preloaded authored asset.');
            assets.set(asset.id, asset);
        }
        const quick = mix.selection.entranceContext === undefined || mix.selection.entranceContext === 'quick';
        if (mix.selection.mode === 'fixture' && quick) this.evaluationEnd = Math.min(score.frames, fixtureOffset + mixFixtureSeconds * score.rate);
        if (!quick && fixtureOffset) throw new Error('Scored listening contexts start from frame zero.');
        const voiceKey = mix.selection.entranceContext || mix.selection.playbackProfile === audibleEntry.id ? auditionKey(score.rate) : undefined;
        const levels = mix.selection.levels;
        this.voice = new Bus(levels.voice);
        this.note = new Bus(levels.note);
        this.signal = new Bus(levels.signal);
        this.bed = this.bedTarget = levels.bed;
        this.releaseFrames = Math.round(.025 * score.rate);
        this.attackStep = duckDepth / Math.round(.120 * score.rate);
        this.recoveryStep = duckDepth / Math.round(.650 * score.rate);
        this.levelStep = 1 / Math.round(.020 * score.rate);
        for (const { reservation, asset } of slots) {
            const buffer = assets.get(asset.id);
            if (!buffer) continue;
            const start = reservation.start_frame + fixtureOffset;
            const tail = tailFrames(asset, score.rate);
            const end = reservation.end_frame + fixtureOffset;
            if (!fitsReservation({ start_frame: start, end_frame: end }, start, buffer.left.length, tail) || end > score.frames ||
                (start < score.protected[1] && end > score.protected[0]))
                continue;
            this[asset.bus as SupplementalBus].clips.push({ start, end: start + buffer.left.length, asset: buffer,
                pacingOnly: reservation.id === pacingVoiceReservation,
                voiceStart: start + padding.leading + (voiceKey?.start ?? 0),
                voiceEnd: voiceKey ? start + padding.leading + voiceKey.end : start + buffer.left.length - padding.trailing });
        }
        for (const bus of [this.voice, this.note, this.signal]) {
            bus.clips.sort((a, b) => a.start - b.start);
            if (bus.clips.some((clip, i) => i > 0 && clip.start < bus.clips[i - 1].end))
                throw new Error('Authored clips overlap on the same bus.');
        }
    }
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
            if (voiceWork) voice.render(frame, blocked, levelStep, this.natural);
            if (noteWork) note.render(frame, blocked || this.natural, levelStep);
            if (signalWork) signal.render(frame, blocked, levelStep);
            const activeVoice = voice.active;
            const keyed = activeVoice && frame >= activeVoice.voiceStart && frame < activeVoice.voiceEnd && voice.level > 0 && !voice.releaseEnd;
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
