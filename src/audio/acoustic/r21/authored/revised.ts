import { canonicalJson, digestText, type AuthoredLaunch, type AuthoredScore, type Breath, type Interval, type Reservation, type Stage } from './contract';
import type { DigestProgram } from '../vendor/runtime/checked_renderer.mjs';
import { supplementalScoreVersion, type IndependentLaunch, type IndependentOptions } from './independent';
import { melodicPacingProfile } from './melodic-pacing';

declare const __ARRIVAL_PREFLIGHT__: boolean;
declare const __ELDER_REVISED_PREVIEW__: boolean;
export const arrivalPreflight = typeof __ARRIVAL_PREFLIGHT__ === 'boolean' && __ARRIVAL_PREFLIGHT__;
export const elderRevisedPreview = typeof __ELDER_REVISED_PREVIEW__ === 'boolean' && __ELDER_REVISED_PREVIEW__;
export const revisedOptionVersion = 'bbw.arrival-preparation-options/1.0.0';
export const revisedScoreVersion = 'bbw.authored-supplemental-score/2.0.0';
export const revisedPresentation = 'bbw.authored-arrival-presentation/1.0.0';
export const continuousEcbPresentation = 'bbw.authored-arrival-presentation/1.1.0';
export const revisedTransport = 'bbw.authored-arrival-transport/1.0.0';
export const revisedBinding = 'bbw.elder.arrival-preparation-preflight/1.0.0';
export const finalRevisedBinding = 'bbw.elder.arrival-preparation/1.0.0';
export const revisedBowl = 'bbw.preparation-bowl-linear/1.0.0';
export const finalBowl = 'bbw.preparation-bowl-plus-4db/1.0.0';
export const finalBowlDb = 4;
export const arrivalModes = ['guided', 'silent', 'skip'] as const;
export type ArrivalMode = typeof arrivalModes[number];
export const bowlLevels = [0, 6, 9, 12, 15] as const;
export interface RevisedOptions {
    arrival: ArrivalMode;
    bowlDb: typeof bowlLevels[number] | typeof finalBowlDb;
    ecbPresentation?: typeof continuousEcbPresentation;
    pacingProfile?: typeof melodicPacingProfile;
}
export function defaultArrival(prep: IndependentOptions['prepGuidance']): ArrivalMode {
    return prep === 'guided' ? 'guided' : prep === 'familiar' ? 'silent' : 'skip';
}
export const crossfadeSeconds = 2;
export const emergenceSeconds = 5;
export const arrivalSeconds = 120;
export const pacingStartSeconds = 190;
export const requiresAudibleNotes=(breath:Breath)=>breath==='5-5' || breath==='4-4-6';
export const supersededSlots = new Set(['technique-intro', 'body-cue-1', 'body-cue-2', 'body-cue-3', 'body-cue-4', 'body-cue-5']);
export const revisedVoiceSlots = {
    welcome: 'arrival.welcome',
    overview: 'arrival.preparation-overview',
    release: 'revised.progressive-release',
    breath: 'revised.breath-instruction',
} as const;
export const rhythms = {
    natural: {cycles: 0, phases: []},
    '5-5': {cycles: 20, phases: [['inhale',5],['exhale',5]]},
    '4-4-6': {cycles: 15, phases: [['inhale',4],['hold',4],['exhale',6]]},
    '4-7-8': {cycles: 4, phases: [['inhale',4],['hold',7],['exhale',8]]},
} as const satisfies Record<Breath, {cycles:number; phases: readonly (readonly [string,number])[]}>;
export interface RevisedLaunch {
    readonly schema: typeof revisedOptionVersion;
    readonly scoreVersion: typeof revisedScoreVersion;
    readonly presentation: typeof revisedPresentation | typeof continuousEcbPresentation;
    readonly transport: typeof revisedTransport;
    readonly bindings: typeof revisedBinding | typeof finalRevisedBinding;
    readonly bowlProfile: typeof revisedBowl | typeof finalBowl;
    readonly baseSupplementalSha256: string;
    readonly transportSha256: string;
    readonly offset: number;
    readonly totalFrames: number;
    readonly options: RevisedOptions;
}
export function checkedRevisedOptions(options: RevisedOptions) {
    const ecbPresentation = options?.ecbPresentation;
    const pacingProfile = options?.pacingProfile;
    const optional = { ...(ecbPresentation === undefined ? {} : { ecbPresentation }),
        ...(pacingProfile === undefined ? {} : { pacingProfile }) };
    if (!options || !arrivalModes.includes(options.arrival) ||
        (options.bowlDb !== finalBowlDb && !bowlLevels.includes(options.bowlDb)) ||
        (ecbPresentation !== undefined && ecbPresentation !== continuousEcbPresentation) ||
        (pacingProfile !== undefined && pacingProfile !== melodicPacingProfile) ||
        canonicalJson(options) !== canonicalJson({ arrival: options.arrival, bowlDb: options.bowlDb, ...optional }))
        throw new Error('Invalid revised preparation options.');
    return {arrival: options.arrival, bowlDb: options.bowlDb, ...optional};
}

function slot(rate: number,id: string,bus: Reservation['bus'],a: number,b: number): Reservation {
    return {id,bus,start_frame:Math.round(a*rate),end_frame:Math.round(b*rate)};
}
function shift<T extends Interval>(value: T, offset: number): T {
    return {...value,start_frame:value.start_frame+offset,end_frame:value.end_frame+offset};
}
export async function bindRevised(launch: AuthoredLaunch, historical: AuthoredScore, previous: IndependentLaunch,
    candidate: RevisedOptions, digest: DigestProgram = digestText,
    bindings: RevisedLaunch['bindings'] = elderRevisedPreview ? finalRevisedBinding : revisedBinding) {
    const options = checkedRevisedOptions(candidate);
    if (!previous.options.prepSignals && options.bowlDb!==0) throw new Error('Inactive bowl treatment must use its canonical neutral value.');
    if (historical.rate !== launch.rate || historical.frames !== launch.frames || historical.id !== launch.templateId ||
        historical.program_sha256 !== launch.programSha256 || previous.baseTransportSha256 !== launch.transportSha256 ||
        previous.scoreVersion!==supplementalScoreVersion)
        throw new Error('Revised preparation requires the original verified score.');
    const {rate} = launch;
    const offset = options.arrival === 'skip' ? 0 : arrivalSeconds*rate;
    const totalFrames = launch.frames + offset;
    // Retained Elder bindings resolve in their original, verified preparation-relative coordinates.
    const retained = { ...historical, reservations: historical.reservations.filter(r =>
        r.bus !== 'breath_clock' && r.bus !== 'note' && !supersededSlots.has(r.id)) };
    const events = retained.reservations.map(r=>shift(r,offset));
    if (options.arrival === 'guided') {
        events.push(slot(rate,revisedVoiceSlots.welcome,'voice',15,51), slot(rate,revisedVoiceSlots.overview,'voice',58,98));
    }
    const start = offset/rate;
    if (previous.options.prepGuidance !== 'independent') {
        events.push(slot(rate,revisedVoiceSlots.release,'voice',start+126,start+158));
        if (!requiresAudibleNotes(previous.options.breath) || previous.options.softFelt)
            events.push(slot(rate,revisedVoiceSlots.breath,'voice',start+160,start+185));
    }
    const rhythm = rhythms[previous.options.breath];
    let position = start+pacingStartSeconds;
    for (let i=1;i<=rhythm.cycles;i++) for (const [phase,duration] of rhythm.phases) {
        const id='group-1-cycle-'+i+'-'+phase;
        events.push(slot(rate,id,'breath_clock',position,position+duration));
        if (previous.options.softFelt) {
            if (options.pacingProfile) {
                for (let second = 0; second < duration; second++)
                    events.push(slot(rate, id + '.strike.' + second, 'note', position + second, position + second + 1));
            } else events.push(slot(rate,id+'.note','note',position,position+1.2));
        }
        position+=duration;
    }
    const intro = { id:'arrival',role:'arrival',start_frame:0,end_frame:offset,anchor_id:null,edge_id:null };
    const introStages: Stage[] = options.arrival === 'silent' ? [{...intro, phase_id:intro.id,quiet:true}] :
        [0,15,51,58,98].map((sec,i)=>({...intro, id:'arrival.'+i,phase_id:intro.id,
            start_frame:sec*rate,end_frame:[15,51,58,98,120][i]*rate,quiet:i%2===0}));
    const stages = [...(offset ? introStages : []),...historical.stages.map(stage=>shift(stage,offset))];
    const sorted=events.sort((a,b)=>a.start_frame-b.start_frame || (a.id<b.id?-1:Number(a.id>b.id)));
    const audio=sorted.filter(e=>e.bus!=='breath_clock');
    if (sorted.length > (options.pacingProfile ? 370 : 160) ||
        audio.some((e,i)=>e.start_frame>=e.end_frame || (i>0 && audio[i-1].end_frame>e.start_frame) ||
        !stages.some(stage=>!stage.quiet && stage.start_frame<=e.start_frame && e.end_frame<=stage.end_frame)))
        throw new Error('Invalid revised reservation projection.');
    const score: AuthoredScore = { ...historical, schema:revisedScoreVersion, frames:totalFrames, reservations:sorted, stages,
        protected:[historical.protected[0]+offset,historical.protected[1]+offset],
        acoustic:[...(offset ? [intro] : []),...historical.acoustic.map(phase=>shift(phase,offset))] };
    const identity = {
        schema: revisedOptionVersion, scoreVersion: revisedScoreVersion, presentation: options.ecbPresentation ?? revisedPresentation, transport: revisedTransport,
        bindings,
        bowlProfile: options.bowlDb === finalBowlDb ? finalBowl : revisedBowl,
        baseSupplementalSha256:previous.supplementalSha256, offset,totalFrames,options,
    } as const;
    const descriptor: RevisedLaunch={...identity,transportSha256:await digest(canonicalJson({
        ...identity, rate, program:launch.programSha256, reservations:score.reservations,
    }))};
    return {descriptor,score,retained};
}
export async function verifyRevised(launch: AuthoredLaunch, score: AuthoredScore, previous: IndependentLaunch,
    descriptor: RevisedLaunch, digest: DigestProgram) {
    const accepted=await bindRevised(launch,score,previous,descriptor.options,digest);
    if (canonicalJson(descriptor)!==canonicalJson(accepted.descriptor)) throw new Error('Unverified revised preparation transport.');
    return accepted;
}
