import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { authoredActive, type AuthoredStatus } from '../../audio/acoustic/r21/authored/protocol';
import type { Breath, TimingOptions } from '../../audio/acoustic/r21/authored/contract';
import { independentMix, mixDefaults, type MixLevels } from '../../audio/acoustic/r21/authored/mix-config';
import { gentleProfile } from '../../audio/acoustic/r21/authored/narration';
import type { PracticeRuntime } from '../../session/runtime';
import { formatDuration } from '../../shared/format';
import { discoverFocus, localFocusFlags, usesBreathHold, type FocusEntry, type FocusSetup } from './catalog';
import { recentFocusResults, type FocusResult } from './history';
import { independentBase, type Collection } from '../../audio/acoustic/r21/authored/independent';
import { elderCombinedPreview, elderPreviewAvailable, elderVoiceDefault } from '../../audio/acoustic/r21/authored/elder-pack';
import { IndependentPreparation, useIndependentSetup } from './IndependentPreparation';
import { arrivalPreflight, arrivalSeconds, continuousEcbPresentation, finalBowlDb, defaultArrival, elderRevisedPreview, type ArrivalMode } from '../../audio/acoustic/r21/authored/revised';
import { melodicPacingProfile } from '../../audio/acoustic/r21/authored/melodic-pacing';
import { melodicSamplesAvailable } from '../../audio/acoustic/r21/authored/melodic-samples';
import { CanonicalAudio } from './CanonicalAudio';
import { readArrivalPreference, writeArrivalPreference } from './arrival-preference';
import { readElderVoice, saveElderVoice } from './elder-preference';
import { livingContent, livingEntries, type LivingEntry } from '../living-substrate/catalog';
import { integratedApplicationAvailable } from '../../audio/acoustic/r21/feature';
import { bundledElder, getElderResources, subscribeElderResources } from '../../audio/acoustic/r21/authored/offline-resources';
import { ResourceControls } from './CollectionResources';
import { readAuthoredSetup, rememberAuthoredSetup, setupFromHistory } from './setup-preference';

const breathLabels: Record<Breath, string> = { natural: 'Natural', '5-5': '5–5', '4-4-6': '4–4–6', '4-7-8': '4–7–8' };
const cycleCount: Record<Breath, number> = { natural: 0, '5-5': 20, '4-4-6': 15, '4-7-8': 4 };
const levelNames: Record<keyof MixLevels, string> = { bed: 'Acoustic bed', voice: 'Preparation voice', note: 'Soft Felt', signal: 'Bowl and chime' };
const initialSetup: FocusSetup = { consent: false, priorComfort: false, breathHoldOptIn: false, observation: 'room',
    sharedPreparationVoice: false };
const stageNames: Record<string, string> = {
    arrival: 'Arrival',
    'set-aside': 'Set concerns aside', 'breath-and-relaxation': 'Breath and relaxation', 'tuning-protected': 'Quiet tuning',
    'surrounding-space': 'Surrounding space', intention: 'Intention', entry: 'Enter the practice', exercise: 'Explore the practice',
    protected_quiet: 'Quiet practice', return: 'Return to the room', terminal_fade: 'Closing silence',
};
const labelStatus = (status: AuthoredStatus['status']) => ({
    preparing: 'Preparing sound on this device', ready: 'Ready', playing: 'Playing', pausing: 'Pausing', paused: 'Paused',
    resuming: 'Resuming', interrupted: 'Interrupted', stopping: 'Fading out', completed: 'Completed', 'ended-early': 'Ended early',
    failed: 'Playback unavailable', idle: 'Ready',
})[status];

export const focusVisible = (/* @__PURE__ */ discoverFocus(localFocusFlags)).length > 0;
type MasterControl = { value: number; change: (value: number) => void };
const collectionTitle = { 'focus-practice': 'Focus Practice', 'living-substrate': 'Living Substrate' } as const;
const focusRoute = (entry: FocusEntry) => entry.route.map(level => `Focus ${level}`).join(' → ');

export function FocusPractice({ runtime, state, blocked, master, productCollection, reopen, onReflect, favorites, onFavorite }: {
    runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean; master?: MasterControl;
    productCollection?: Collection; reopen?: { id: string; result?: FocusResult };
    onReflect?: (id: string, title: string) => void; favorites?: string[]; onFavorite?: (id: string) => void;
}) {
    const [entry, setEntry] = useState<FocusEntry | LivingEntry | undefined>(() =>
        productCollection && reopen ? (productCollection==='living-substrate' ? livingEntries : discoverFocus(localFocusFlags))
            .find(journey=>journey.id===reopen.id) : undefined);
    const [restored, setRestored] = useState(reopen?.result);
    const heading = useRef<HTMLHeadingElement>(null);
    const returning = useRef(false);
    useEffect(() => {
        if (!entry && returning.current) {
            returning.current = false;
            heading.current?.focus();
        }
    }, [entry]);
    const [collection, setCollection] = useState<Collection>(() => productCollection ?? (elderCombinedPreview &&
        new URLSearchParams(location.search).get('collection') === 'living-substrate' ? 'living-substrate' : 'focus-practice'));
    const living = collection === 'living-substrate';
    const journeys = living ? livingEntries : discoverFocus(localFocusFlags);
    const CollectionHeading = productCollection ? 'h1' : 'h2';
    function chooseCollection(next: Collection) {
        setCollection(next);
        const url = new URL(location.href);
        url.searchParams.set('collection', next);
        history.replaceState(null, '', url);
    }
    if (entry) return <FocusJourney key={entry.id} entry={entry} runtime={runtime} state={state} blocked={blocked}
        collection={collection} master={master} onReflect={onReflect} restored={restored} onBack={() => {
            returning.current = elderCombinedPreview;
            setRestored(undefined);
            setEntry(undefined);
        }} />;
    if (!journeys.length && !elderCombinedPreview) return null;
    return <section aria-labelledby="focus-practice-title">
        {!productCollection && elderCombinedPreview && <nav aria-label="Meditation collections" className="segmented">
            {(Object.keys(collectionTitle) as Collection[]).map(id => <button key={id} type="button" className="choice"
                aria-pressed={id === collection} disabled={blocked || authoredActive(state)}
                onClick={() => chooseCollection(id)}>{collectionTitle[id]}</button>)}
        </nav>}
        <CollectionHeading id="focus-practice-title" ref={heading} tabIndex={elderCombinedPreview ? -1 : undefined}>{collectionTitle[collection]}</CollectionHeading>
        {living ? <><p>{livingContent.intro}</p><details><summary>About the Lattice and this practice</summary>
            <p>{livingContent.orientation}</p><p>{livingContent.practice}</p><p>{livingContent.registers}</p>
            <dl>{Object.entries(livingContent.terms).map(([term, meaning]) => <div key={term}><dt><strong>{term}</strong></dt><dd>{meaning}</dd></div>)}</dl>
        </details></> : <p>Explore attention and experience through a structured practice and stretches of quiet.</p>}
        {productCollection && <ResourceControls key={collection} collection={collection}/>}
        <div className="suite-cards">{journeys.map(journey => <article className="panel suite-card" key={journey.id}>
            <h3>{journey.title}</h3>
            <p className="suite-duration">{formatDuration(journey.durationMs / 1000)}</p>
            <p>{journey.purpose}</p>
            <p className="muted">{living || productCollection ? <>{focusRoute(journey)} · {journey.consent.required_on_each_launch ? 'Advanced, opt-in' : journey.audience === 'intro' ? 'Introductory' : 'Reflective'}</> :
                <>15-minute preparation · {breathLabels[journey.defaultBreath]} breathing · {journey.consent.required_on_each_launch ? 'Opt-in listening pilot' : 'Acoustic preview'}</>}</p>
            <button disabled={blocked || authoredActive(state)} onClick={() => setEntry(journey)}>Choose {journey.title}</button>
            {productCollection && onFavorite && <button className="text-button" aria-pressed={favorites?.includes('authored:'+journey.id) ?? false}
                aria-label={'Favorite ' + journey.title} onClick={() => onFavorite('authored:'+journey.id)}>
                {favorites?.includes('authored:'+journey.id) ? 'Saved to Favorites' : 'Save to Favorites'}
            </button>}
        </article>)}</div>
    </section>;
}

function JourneyOptions({ children }: { children: ReactNode }) {
    return integratedApplicationAvailable ? <details className="authored-options">
        <summary>Customize this journey</summary>{children}
    </details> : children;
}

function FocusJourney({ entry, runtime, state, blocked, collection, master, onBack, onReflect, restored }: {
    entry: FocusEntry | LivingEntry; runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean; collection: Collection;
    master?: MasterControl; onBack: () => void; onReflect?: (id: string, title: string) => void; restored?: FocusResult;
}) {
    const living = collection === 'living-substrate';
    const title = collectionTitle[collection];
    const livingEntry = 'explanation' in entry ? entry : undefined;
    const setupHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (elderCombinedPreview) setupHeading.current?.focus();
    }, [entry.id]);
    const [remembered] = useState(() => {
        if (!integratedApplicationAvailable) return;
        if (restored) return setupFromHistory(restored);
        try { return readAuthoredSetup(window.localStorage, entry.id, collection); } catch { return; }
    });
    const [breath, setBreath] = useState(remembered && entry.breathModes.includes(remembered.options.breath) ? remembered.options.breath : entry.defaultBreath);
    const [register, setRegister] = useState<'plain' | 'poetic'>(remembered?.options.register ?? 'plain');
    const independent = useIndependentSetup(breath, collection, register, remembered?.options, integratedApplicationAvailable);
    const independentEnabled = integratedApplicationAvailable || living || independent.enabled;
    const [revisedPreparation,setRevisedPreparation]=useState(remembered?.revised ?? arrivalPreflight);
    const useRevised=arrivalPreflight && independentEnabled && revisedPreparation;
    const [arrivalChoice,setArrivalChoice]=useState<ArrivalMode|undefined>(()=>{
        try { return remembered?.arrival ?? (arrivalPreflight ? readArrivalPreference(window.localStorage) : undefined); } catch { return undefined; }
    });
    const arrival=arrivalChoice ?? defaultArrival(independent.options.prepGuidance);
    const plannedSeconds=entry.durationMs/1000+(useRevised && arrival!=='skip' ? arrivalSeconds : 0);
    const [guidance, setGuidance] = useState(entry.defaultGuidance);
    const [intent, setIntent] = useState<TimingOptions['intent']>('neutral');
    const [setup, setSetup] = useState(initialSetup);
    const [hum, setHum] = useState(false);
    const [notes, setNotes] = useState(false);
    const [signals, setSignals] = useState(false);
    const [levels, setLevels] = useState({ ...mixDefaults, voice: gentleProfile.suggestedLevel });
    const [elder, setElder] = useState(remembered?.elder ?? elderPreviewAvailable);
    const [elderVoice, setElderVoice] = useState(() => {
        try { return readElderVoice(window.localStorage, elderVoiceDefault); } catch { return elderVoiceDefault; }
    });
    const useElder = elderPreviewAvailable && independentEnabled && (living || elder);
    const resources = useSyncExternalStore(subscribeElderResources, getElderResources);
    const choices = independent.options;
    const needsNarration = useElder && (choices.prepGuidance !== 'independent' || choices.journeyGuidance !== 'off' ||
        choices.affirmationMode === 'collection' || (useRevised && arrival === 'guided'));
    const mixLevels = useElder ? { ...levels, voice: elderVoice } : levels;
    const [started, setStarted] = useState(false);
    const current = started && state.scope === collection;
    const active = current && authoredActive(state);
    const unresolved = current && state.status === 'interrupted' && !state.resumeAvailable && !state.recovering;
    const terminal = current && (state.status === 'completed' || state.status === 'ended-early');
    const launch = current ? state.launch : undefined;
    const position = current ? state.position : undefined;
    const canLaunch = !blocked && !authoredActive(state) && !state.savePending && state.saved !== false &&
        (!integratedApplicationAvailable || !needsNarration || resources[collection].status === 'ready') &&
        (!usesBreathHold(breath) || setup.breathHoldOptIn) &&
        (!entry.consent.required_on_each_launch || (setup.consent && (living || setup.priorComfort)));
    function start() {
        if (!canLaunch) return;
        if (independentEnabled) {
            const candidate = independent.options;
            if (integratedApplicationAvailable) {
                try { rememberAuthoredSetup(window.localStorage, entry.id, { options: candidate, revised: useRevised, elder: useElder }); }
                catch { /* The configured practice can still run on this device. */ }
            }
            const ecbPresentation = restored && 'revised' in restored ? restored.revised.options.ecbPresentation :
                integratedApplicationAvailable ? continuousEcbPresentation : undefined;
            const pacingProfile = restored && 'revised' in restored ? restored.revised.options.pacingProfile :
                integratedApplicationAvailable && candidate.softFelt && melodicSamplesAvailable ? melodicPacingProfile : undefined;
            void runtime.startAuthored({ templateId: entry.id, options: independentBase(candidate), bed: levels.bed,
                recordEvaluation: false, independent: candidate, focus: { ...setup, sharedPreparationVoice: false },
                mix: independentMix(candidate, mixLevels), ...(living ? { collection: 'living-substrate' } : {}),
                ...(useElder ? { elderPreview: true } : {}), ...(useRevised ? { revised: {
                    arrival, bowlDb: candidate.prepSignals ? finalBowlDb : 0,
                    ...(ecbPresentation ? { ecbPresentation } : {}), ...(pacingProfile ? { pacingProfile } : {}),
                } } : {}) });
            setSetup({ ...setup, priorComfort: false, consent: false, breathHoldOptIn: false });
            setStarted(true);
            return;
        }
        const reserve = breath !== 'natural' || guidance !== 'off' || intent !== 'neutral' || signals || notes;
        const options = { breath, guidance, intent, chime: reserve, note: reserve };
        const sharedPreparationVoice = guidance !== 'off' && setup.sharedPreparationVoice;
        void runtime.startAuthored({ templateId: entry.id, options, bed: levels.bed, recordEvaluation: false,
            focus: { ...setup, sharedPreparationVoice },
            mix: { mode: 'preparation', levels, sharedPreparationVoice,
                notes: notes && breath !== 'natural', chimes: signals, preparation: { tuning: hum ? 'hum' : 'quiet', space: 'room' } } });
        setSetup({ ...setup, priorComfort: false, consent: false, breathHoldOptIn: false });
        setStarted(true);
    }
    function setLevel(bus: keyof MixLevels, value: number) {
        const next = { ...mixLevels, [bus]: value };
        if (useElder && bus === 'voice') {
            setElderVoice(value);
            try { saveElderVoice(window.localStorage, value); } catch { /* Keep the live level for this session. */ }
        }
        else setLevels({ ...levels, [bus]: value });
        if (active) runtime.audio.setAuthoredLevels?.(next);
    }
    const listeningLevels = <fieldset className="suite-mixer" disabled={state.status === 'preparing' || state.status === 'ready'}>
        <legend>Listening levels</legend>
        {(Object.keys(levelNames) as (keyof MixLevels)[]).map(bus => <label className="volume-control" key={bus}>
            <span>{bus === 'voice' && independentEnabled ? 'Voice' : levelNames[bus]} <output>{Math.round(mixLevels[bus] * 100)}%</output></span>
            <input aria-label={bus === 'voice' && independentEnabled ? 'Voice' : levelNames[bus]} type="range" min="0" max="1" step=".01" value={mixLevels[bus]}
                onChange={event => setLevel(bus, event.currentTarget.valueAsNumber)} />
        </label>)}
        {master && <label className="volume-control"><span>Master <output>{Math.round(master.value * 100)}%</output></span>
            <input aria-label="Master" type="range" min="0" max="1" step=".01" value={master.value}
                onChange={event => master.change(event.currentTarget.valueAsNumber)} /></label>}
    </fieldset>;
    const problem = current && state.problem && <p role="alert">{state.problem}</p>;
    const save = current && <>{state.savePending && <p role="status">Saving to History…</p>}
        {state.saved && <p>Saved to Practice history.</p>}
        {state.saved === false && <button onClick={() => void runtime.audio.retryAuthoredSave?.()}>Retry saving to History</button>}</>;
    if (active || terminal || unresolved) {
        const status = state.status;
        const elapsed = position && launch ? position.frame / launch.rate : 0;
        const role = position?.stage.role;
        const stageText = state.mixMode === 'independent' || status !== 'playing' || !position || position.stage.quiet || launch?.options.guidance === 'off' ? undefined :
            role === 'set-aside' ? 'Set aside an ordinary concern and notice the support beneath you.' :
            role === 'surrounding-space' ? 'Notice sound, touch or the space around you.' :
            role === 'intention' ? 'Bring your intention to mind in your own words.' :
            elapsed >= 426 && elapsed < 465 ? (hum ? 'You may hum quietly on an easy exhale.' : 'Stay with ordinary breathing.') :
            elapsed >= entry.durationMs / 1000 - 180 && elapsed < entry.durationMs / 1000 - 160 ? 'Notice the room and the ground beneath you.' :
            role === 'exercise' && setup.observation === 'room' && entry.consent.required_on_each_launch ?
                'Ordinary sounds and physical contact are enough for this practice.' : undefined;
        return <section className="panel suite-active" aria-label={entry.title}>
            <h2>{entry.title}</h2>
            <p role="status">{labelStatus(status)}</p>
            {role && <p aria-label={title + ' stage'}>{state.mixMode === 'independent' && role === 'return' ? 'Return' :
                state.mixMode === 'independent' && role === 'surrounding-space' ? 'Resonant Field' : stageNames[role] ?? role.replaceAll('_', ' ').replaceAll('-', ' ')}</p>}
            {stageText && <p>{stageText}</p>}
            <p role="timer" aria-label={title + ' elapsed'}>{formatDuration(elapsed)} / {formatDuration(launch && state.totalFrames ? state.totalFrames/launch.rate : plannedSeconds)}</p>
            {integratedApplicationAvailable && <p aria-live="off">Remaining {formatDuration(Math.max(0,(launch && state.totalFrames ? state.totalFrames/launch.rate : plannedSeconds)-elapsed))}</p>}
            {position?.pacingPhase && <p aria-label="Breathing phase">{position.pacingPhase}
                {useRevised && (!state.audiblePacing || mixLevels.note===0) && ' · visual pacing'}</p>}
            {position?.naturalAt !== null && position?.naturalAt !== undefined && <p>Natural breathing selected.</p>}
            {state.preparationVoice && <p className="muted">{state.preparationVoice === 'shared-partial' ?
                'Partial preparation guidance with the existing Marshall recordings.' : state.preparationVoice === 'elder-preview' ?
                    (integratedApplicationAvailable ? 'Journey Narrator (Elder)' : 'Journey Narrator (Elder) · private listening preview') : state.preparationVoice === 'elder-unavailable' ?
                        'Elder is unavailable. The reserved speech remains quiet.' : 'Acoustic preview.'}</p>}
            {!!state.missingAssets?.length && <p>Some optional sounds are unavailable. Their reserved time stays quiet.</p>}
            {problem}{save}
            {(terminal || unresolved) && <p>Take a moment to notice the room and the surfaces supporting you.</p>}
            {active && <><div className="practice-actions">
                <button disabled={status !== 'playing'} onClick={() => runtime.audio.pauseAuthored?.()}>Pause</button>
                <button disabled={!state.resumeAvailable} onClick={() => void runtime.audio.resumeAuthored?.()}>Resume</button>
                <button disabled={status === 'stopping'} onClick={() => runtime.audio.stopAuthored?.()}>{status === 'preparing' ? 'Cancel start' : 'Stop'}</button>
                <button disabled={status !== 'playing' || !position?.canOverride} onClick={() => runtime.audio.naturalAuthored?.()}>Breathe Naturally</button>
            </div><details><summary>Listening levels</summary>{listeningLevels}</details></>}
            {!active && <div className="practice-actions">
                {onReflect && state.savedSessionId && <button onClick={() => onReflect(state.savedSessionId!, entry.title)}>Write a reflection</button>}
                <button disabled={state.savePending || state.saved === false} onClick={() => setStarted(false)}>Set up another launch</button>
                <button disabled={state.savePending || state.saved === false} onClick={onBack}>Back to {title}</button>
            </div>}
        </section>;
    }
    return <section className="panel suite-setup" aria-label={entry.title}>
        <button className="back" onClick={onBack}>Back to {title}</button>
        <h2 ref={setupHeading} tabIndex={elderCombinedPreview ? -1 : undefined}>{entry.title}</h2><p>{entry.purpose}</p><p>{formatDuration(plannedSeconds)} · 15-minute preparation</p>
        {livingEntry && <><p>{focusRoute(entry)}</p><details><summary>About this journey</summary>
            <p>{livingEntry.explanation}</p><p>{livingContent.practice}</p><p>{livingContent.registers}</p></details></>}
        {entry.gate === 'reflection' && <p className="muted">{entry.prerequisites[0]}.</p>}
        {problem}{save}
        {entry.consent.required_on_each_launch && <fieldset>
            <legend>{living || integratedApplicationAvailable ? 'Before this advanced journey' : 'Before this pilot'}</legend><p>{entry.consent.text}</p>
            {!living && <label><input type="checkbox" checked={setup.priorComfort}
                onChange={e => setSetup({ ...setup, priorComfort: e.currentTarget.checked })} /> I’ve completed a full introductory journey and felt comfortable.</label>}
            <label><input type="checkbox" checked={setup.consent}
                onChange={e => setSetup({ ...setup, consent: e.currentTarget.checked })} /> {living ? 'I choose this exploration now.' : 'I choose to start this pilot now.'}</label>
            {!living && <label>Attention practice <select value={setup.observation}
                onChange={e => setSetup({ ...setup, observation: e.currentTarget.value as FocusSetup['observation'] })}>
                <option value="room">Ordinary observation</option><option value="imagery">Optional personal imagery</option>
            </select></label>}
        </fieldset>}
        {integratedApplicationAvailable && <>
            {!living && <p>{focusRoute(entry)}</p>}
            <p>{breathLabels[breath]} breathing · {choices.prepGuidance === 'guided' ? 'Guided preparation' :
                choices.prepGuidance === 'familiar' ? 'Familiar preparation' : 'Independent preparation'}
                {useRevised && arrival !== 'skip' && (arrival === 'guided' ? ' · Guided Arrival' : ' · Silent Arrival')}</p>
            <ResourceControls collection={collection}/>
            {usesBreathHold(breath) && <label><input type="checkbox" checked={setup.breathHoldOptIn}
                onChange={e => setSetup({ ...setup, breathHoldOptIn: e.currentTarget.checked })} /> I choose a gentle optional breath hold.</label>}
            {needsNarration && resources[collection].status !== 'ready' && !bundledElder && <p className="muted">Download this collection to start with narration.</p>}
            <button className="primary" disabled={!canLaunch} onClick={start}>Start {title}</button>
            <CanonicalAudio journey={entry.id}/>
        </>}
        <JourneyOptions>
        <label>Preparation breathing <select value={breath} onChange={e => {
            setBreath(e.currentTarget.value as Breath);
            setSetup({ ...setup, breathHoldOptIn: false });
        }}>{entry.breathModes.map(pattern => <option key={pattern} value={pattern}>{breathLabels[pattern]}</option>)}</select></label>
        {!!cycleCount[breath] && <p className="muted">{cycleCount[breath]} complete cycles. You can return to natural breathing.</p>}
        {!integratedApplicationAvailable && usesBreathHold(breath) && <label><input type="checkbox" checked={setup.breathHoldOptIn}
            onChange={e => setSetup({ ...setup, breathHoldOptIn: e.currentTarget.checked })} /> I choose a gentle optional breath hold.</label>}
        {!living && !integratedApplicationAvailable && <label><input type="checkbox" checked={independent.enabled} onChange={e => independent.setEnabled(e.currentTarget.checked)} /> Use independent setup (preview)</label>}
        {independentEnabled ? <>
            {!living && elderPreviewAvailable && <label><input type="checkbox" checked={elder}
                onChange={e => setElder(e.currentTarget.checked)} /> Journey Narrator (Elder){!integratedApplicationAvailable && ' preview'}</label>}
            <IndependentPreparation settings={independent} recordedNarration={useElder}
                {...(living ? { register, onRegisterChange: setRegister } : {})} />
            {arrivalPreflight && <fieldset>
                <legend>Arrival and preparation</legend>
                <label>Preparation edition <select value={revisedPreparation?'revised':'prior'} onChange={e=>setRevisedPreparation(e.currentTarget.value==='revised')}>
                    <option value="revised">{elderRevisedPreview ? 'Revised preparation' : 'Revised preparation preview'}</option><option value="prior">Original combined preparation</option>
                </select></label>
                {useRevised && <>
                    <label>Arrival <select value={arrivalChoice ?? 'automatic'} onChange={e=>{
                        const value=e.currentTarget.value==='automatic' ? undefined : e.currentTarget.value as ArrivalMode;
                        setArrivalChoice(value);
                        try { writeArrivalPreference(window.localStorage,value); } catch { /* Apply for this setup. */ }
                    }}><option value="automatic">Follow preparation preference ({arrival})</option>
                        <option value="guided">Guided · add 2 minutes</option><option value="silent">Silent · add 2 minutes</option>
                        <option value="skip">Skip · start preparation immediately</option>
                    </select></label>
                    {arrival==='guided' && <p>{elderRevisedPreview && useElder
                        ? 'An Elder welcome and short overview lead into preparation.'
                        : elderRevisedPreview ? 'Enable Elder narration to hear the welcome and overview.'
                            : 'Guided Arrival reserves time for two spoken passages. That time is quiet while the recordings are pending.'}</p>}
                    {!elderRevisedPreview && <p className="muted">The new release and breathing explanations are also pending. The pacing schedule and visual phases are available.</p>}
                </>}
            </fieldset>}{listeningLevels}</> : <>
        <label>Guidance <select value={guidance} onChange={e => setGuidance(e.currentTarget.value as typeof guidance)}>
            <option value="guided">Guided selection</option><option value="familiar">Familiar selection</option><option value="off">Off</option>
        </select></label>
        <p className="muted">{elderPreviewAvailable ? 'Use independent setup to choose Elder narration.' :
            'This preview includes the full acoustic journey.'}</p>
        {guidance !== 'off' && <label><input type="checkbox" checked={setup.sharedPreparationVoice}
            onChange={e => setSetup({ ...setup, sharedPreparationVoice: e.currentTarget.checked })} /> Add available Marshall preparation cues</label>}
        <details><summary>Preparation and listening options</summary>
            <p>Set aside a concern, breathe and relax, then stay quiet or hum gently. Use contact with the room before setting an intention to yourself.</p>
            <label><input type="checkbox" checked={hum} onChange={e => setHum(e.currentTarget.checked)} /> Optional private humming</label>
            <label><input type="checkbox" checked={notes && breath !== 'natural'} disabled={breath === 'natural'}
                onChange={e => setNotes(e.currentTarget.checked)} /> Soft Felt pacing notes</label>
            <label><input type="checkbox" checked={signals} onChange={e => setSignals(e.currentTarget.checked)} /> Preparation chimes</label>
            <label>Intention <select value={intent} onChange={e => setIntent(e.currentTarget.value as typeof intent)}>
                <option value="neutral">Neutral</option><option value="spiritual">Spiritual</option>
            </select></label>
            {listeningLevels}
        </details></>}
        </JourneyOptions>
        {!integratedApplicationAvailable && <button className="primary" disabled={!canLaunch} onClick={start}>Start {title}</button>}
    </section>;
}

export function FocusHistory({ onReflect, onRestore }: { onReflect?: (id: string, title: string) => void;
    onRestore?: (result: FocusResult) => void }) {
    const [rows, setRows] = useState<FocusResult[]>([]);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let live = true;
        void recentFocusResults().then(results => { if (live) setRows(results); }, () => { if (live) setFailed(true); });
        return () => { live = false; };
    }, []);
    if (failed) return <p role="alert">Focus Practice history could not be read.</p>;
    if (!rows.length) return null;
    return <section aria-label={elderCombinedPreview ? 'Authored practice history' : 'Focus Practice history'}><h2>{elderCombinedPreview ? 'Focus Practice and Living Substrate' : 'Focus Practice'}</h2><ol className="history-list">
        {rows.map(row => <li key={row.id} className="panel">
            <h3>{row.launch.title}</h3>{elderCombinedPreview && <p>{collectionTitle[row.scope]}</p>}<p><time dateTime={row.startedAt}>{new Date(row.startedAt).toLocaleString()}</time></p>
            <p>{row.outcome === 'completed' ? 'Completed' : 'Ended early'} · {formatDuration(row.actualFrames / row.launch.rate)}
                {' / '}{formatDuration(row.plannedFrames / row.launch.rate)} planned</p>
            <p>{'elder' in row && row.elder ? (integratedApplicationAvailable ? 'Elder narration' : 'Elder preview selected') :
                row.narration.availability === 'shared-partial' ? 'Partial preparation guidance' : 'Acoustic preview'}</p>
            {row.scope === 'living-substrate' && elderCombinedPreview && <p className="muted">{livingEntries.find(item => item.id === row.launch.templateId)?.reflection}</p>}
            {onReflect && <button className="card-link" onClick={() => onReflect(row.id, row.launch.title)}>Open reflection</button>}
            {onRestore && setupFromHistory(row) && <button onClick={() => onRestore(row)}>Use these settings</button>}
        </li>)}
    </ol></section>;
}
