import { useState } from 'react';
import { getProgram } from '../../audio/acoustic/r21/registry';
import { neutralTiming, type Breath, type TimingOptions } from '../../audio/acoustic/r21/authored/contract';
import { authoredActive, type AuthoredStatus } from '../../audio/acoustic/r21/authored/protocol';
import { entranceContexts, entranceTemplate, independentMix, mixDefaults, mixFixtureSeconds, type EntranceContext, type MixLevels, type PreparationChoices } from '../../audio/acoustic/r21/authored/mix-config';
import { audibleEntry, gentleProfile, type AuditionProfile } from '../../audio/acoustic/r21/authored/narration';
import type { PracticeRuntime } from '../../session/runtime';
import { independentBase } from '../../audio/acoustic/r21/authored/independent';
import { elderPreviewAvailable } from '../../audio/acoustic/r21/authored/elder-pack';
import { focusEntries } from '../focus-practice/catalog';
import { IndependentPreparation, useIndependentSetup } from '../focus-practice/IndependentPreparation';

const choices = ['settle-into-support', 'room-to-notice', 'a-question-to-carry', 'a-moment-revisited', 'maps-and-margins', 'room-to-begin-again',
    'living-substrate.warmth-returns', 'living-substrate.beneath-the-noise', 'living-substrate.stillpoint',
    'living-substrate.seed', 'living-substrate.fracture-and-fusion', 'living-substrate.space-between'];
const levelLabels: Record<keyof MixLevels, string> = { bed: 'Acoustic bed', voice: 'Voice', note: 'Soft Felt', signal: 'Bowl and chime' };

function preparationPrompt(seconds: number, preparation: PreparationChoices, breath: Breath, natural: boolean,
    intent: TimingOptions['intent'], familiar = false) {
    if (seconds < 120) return familiar ? 'Set aside what can wait.' :
        'Set aside what can wait. Use a mental box or another place you can return to.';
    if (seconds < 420) return (natural || breath === 'natural' ? 'Breathe at your own pace.' : 'Use the rhythm only while it feels comfortable.') +
        ' Gradually relax your face, shoulders, breathing, back and legs.';
    if (seconds >= 555 && seconds < 570) return 'Settle into ordinary breathing.';
    if (seconds < 555) return preparation.tuning === 'hum' ? 'If comfortable, hum softly on an easy exhale, then rest in the quiet.' :
        'Let your breathing return to its ordinary rhythm and rest in the quiet.';
    if (seconds < 720) return preparation.space === 'rebal' ?
        'If you wish, imagine a gentle boundary around your resting body.' : 'Notice the space and support around you without forming a picture.';
    if (seconds < 840) return intent === 'spiritual' ? 'Silently choose an intention that fits your spiritual practice.' :
        'Silently choose a simple intention for this practice.';
    if (seconds < 900) return 'Settle into the sound as the practice begins.';
    return undefined;
}

function time(seconds: number) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function AuthoredEvaluation({ runtime, state, blocked }: { runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean }) {
    const [id, setId] = useState(choices[0]);
    const [breath, setBreath] = useState<Breath>('natural');
    const [guidance, setGuidance] = useState<TimingOptions['guidance']>('off');
    const [register, setRegister] = useState<'plain' | 'poetic'>('plain');
    const [levels, setLevels] = useState(mixDefaults);
    const [notes, setNotes] = useState(false);
    const [chimes, setChimes] = useState(false);
    const [bedOnly, setBedOnly] = useState(false);
    const [holdOptIn, setHoldOptIn] = useState(false);
    const [pilot, setPilot] = useState({ priorComfort: false, consent: false });
    const [preparation, setPreparation] = useState<PreparationChoices>({ tuning: 'quiet', space: 'room' });
    const [intent, setIntent] = useState<TimingOptions['intent']>('neutral');
    const [record, setRecord] = useState(false);
    const [audition, setAudition] = useState<EntranceContext | null>(null);
    const [auditionContext, setAuditionContext] = useState<EntranceContext>('quick');
    const [auditionProfile, setAuditionProfile] = useState<AuditionProfile>(gentleProfile.id);
    const [auditionLevel, setAuditionLevel] = useState(gentleProfile.suggestedLevel as number);
    const [auditionBed, setAuditionBed] = useState(.35);
    const active = authoredActive(state);
    const program = getProgram(id)!;
    const living = program.collection === 'living-substrate';
    const independent = useIndependentSetup(breath, living ? 'living-substrate' : 'focus-practice', register);
    const needsConsent = independent.enabled && !!focusEntries.find(entry => entry.id === id)?.consent.required_on_each_launch;
    const fixture = state.mixMode === 'fixture';
    const scoredAudition = fixture && audition && audition !== 'quick';
    const live = state.launch?.templateId === (fixture && audition ? entranceTemplate : id) ? state.launch : undefined;
    const current = live && state.position;
    const seconds = current ? current.frame / live.rate : 0;
    const holds = breath === '4-4-6' || breath === '4-7-8';
    const text = current && !current.stage.quiet && active && state.mixMode === 'preparation' && live.options.guidance !== 'off' ?
        preparationPrompt(seconds, preparation, live.options.breath, current.naturalAt !== null, live.options.intent,
            live.options.guidance === 'familiar') : undefined;
    const paused = state.status === 'paused' || (state.status === 'interrupted' && state.resumeAvailable);
    function start(useFixture = false, gentle = false) {
        if (independent.enabled && !useFixture) {
            const candidate = independent.options;
            setAudition(null);
            void runtime.startAuthored({ templateId: id, options: independentBase(candidate), bed: levels.bed,
                recordEvaluation: false, independent: candidate, independentHoldOptIn: holdOptIn, independentPilot: pilot,
                mix: independentMix(candidate, levels) });
            setPilot({ priorComfort: false, consent: false });
            setHoldOptIn(false);
            return;
        }
        const mode = useFixture ? 'fixture' : 'preparation';
        const introductory = useFixture || bedOnly;
        const selectedBreath = introductory ? 'natural' : breath;
        const selectedGuidance = useFixture ? 'familiar' : bedOnly ? 'off' : guidance;
        const selectedIntent = introductory ? 'neutral' : intent;
        // Focus Practice pins the canonical silent set and a cue-enabled set. Playback opt-ins remain independent.
        const reserve = selectedBreath !== 'natural' || selectedGuidance !== 'off' || selectedIntent !== 'neutral' || notes || chimes;
        const options: TimingOptions = { ...neutralTiming, breath: selectedBreath, guidance: selectedGuidance, intent: selectedIntent,
            ...(living && !gentle ? { register } : {}), chime: living && !gentle ? chimes : reserve, note: living && !gentle ? notes : reserve };
        setAudition(gentle ? auditionContext : null);
        const fixtureLevels = gentle ? { ...levels, voice: auditionLevel, bed: auditionBed } : levels;
        if (gentle) setLevels(fixtureLevels);
        void runtime.startAuthored({ templateId: gentle ? entranceTemplate : id, options, bed: fixtureLevels.bed,
            recordEvaluation: record && !useFixture,
            ...(!bedOnly || useFixture ? { mix: { mode, notes: useFixture || notes, chimes: useFixture || chimes,
                preparation, levels: fixtureLevels,
                ...(gentle ? { playbackProfile: auditionProfile, entranceContext: auditionContext } : {}) } } : {}) });
    }
    function changeLevel(bus: keyof MixLevels, level: number) {
        const next = { ...levels, [bus]: level };
        setLevels(next);
        runtime.audio.setAuthoredLevels?.(next);
    }
    return <section className="panel" aria-labelledby="authored-transport-title">
        <h2 id="authored-transport-title">Authored Transport Evaluation</h2>
        <p>Local engineering preview with approved preparation sounds. {elderPreviewAvailable && 'For Elder narration, open a journey in Focus Practice.'}</p>
        <fieldset disabled={active || blocked}>
            <label>Authored pathway
                <select value={id} onChange={e => {
                    const next = e.currentTarget.value;
                    setId(next);
                    setPilot({ priorComfort: false, consent: false });
                    setBreath(next === 'a-question-to-carry' ? '5-5' : 'natural');
                    setHoldOptIn(false);
                }}>
                    {choices.map(choice => <option key={choice} value={choice}>{getProgram(choice)?.title}</option>)}
                </select>
            </label>
            <label><input type="checkbox" checked={independent.enabled} onChange={e => independent.setEnabled(e.currentTarget.checked)} /> Use independent setup (preview)</label>
            {!independent.enabled && <label><input type="checkbox" checked={bedOnly} onChange={e => setBedOnly(e.currentTarget.checked)} /> Bed-only comparison</label>}
            <fieldset disabled={bedOnly && !independent.enabled}>
            <label>Preparation pacing
                <select value={breath} onChange={e => { setBreath(e.currentTarget.value as Breath); setHoldOptIn(false); }}>
                    <option value="natural">Natural</option>
                    <option value="5-5">5–5</option>
                    <option value="4-4-6">4–4–6</option>
                    <option value="4-7-8">4–7–8</option>
                </select>
            </label>
            {holds && <label><input type="checkbox" checked={holdOptIn} onChange={e => setHoldOptIn(e.currentTarget.checked)} />
                Use this rhythm with a breath hold. Switch to natural breathing at any time.</label>}
            {independent.enabled ? <>
                {living && <label>Living Substrate register <select value={register} onChange={e => setRegister(e.currentTarget.value as 'plain' | 'poetic')}>
                    <option value="plain">Plain</option><option value="poetic">Poetic</option>
                </select></label>}
                {needsConsent && <fieldset><legend>Pilot consent</legend>
                    <label><input type="checkbox" checked={pilot.priorComfort} onChange={e => setPilot({ ...pilot, priorComfort: e.currentTarget.checked })} />
                        I've completed an introductory journey and felt comfortable.</label>
                    <label><input type="checkbox" checked={pilot.consent} onChange={e => setPilot({ ...pilot, consent: e.currentTarget.checked })} />
                        I choose to start this pilot now.</label>
                </fieldset>}
                {!active && <IndependentPreparation settings={independent} />}
            </> : <>
            <label>Guidance
                <select value={guidance} onChange={e => setGuidance(e.currentTarget.value as TimingOptions['guidance'])}>
                    <option value="off">Off</option>
                    <option value="familiar">Familiar</option>
                    <option value="guided">Guided</option>
                </select>
            </label>
            {living && <label>Living Substrate register
                <select value={register} onChange={e => setRegister(e.currentTarget.value as 'plain' | 'poetic')}>
                    <option value="plain">Plain</option><option value="poetic">Poetic</option>
                </select>
            </label>}
            <label><input type="checkbox" checked={notes} disabled={breath === 'natural'}
                onChange={e => setNotes(e.currentTarget.checked)} /> Soft Felt pacing notes</label>
            <label><input type="checkbox" checked={chimes} onChange={e => setChimes(e.currentTarget.checked)} /> Preparation chimes</label>
            <label>Resonant tuning
                <select value={preparation.tuning} onChange={e => setPreparation({ ...preparation, tuning: e.currentTarget.value as PreparationChoices['tuning'] })}>
                    <option value="quiet">Quiet breathing</option><option value="hum">Optional private humming</option>
                </select>
            </label>
            <label>Surrounding space
                <select value={preparation.space} onChange={e => setPreparation({ ...preparation, space: e.currentTarget.value as PreparationChoices['space'] })}>
                    <option value="room">Room awareness</option><option value="rebal">REBAL visualization</option>
                </select>
            </label>
            <label>Intention
                <select value={intent} onChange={e => setIntent(e.currentTarget.value as TimingOptions['intent'])}>
                    <option value="neutral">Neutral</option><option value="spiritual">Spiritual</option>
                </select>
            </label>
            </>}
            </fieldset>
            {!independent.enabled && <label><input type="checkbox" checked={record} onChange={e => setRecord(e.currentTarget.checked)} />
                Save this evaluation separately from History</label>}
        </fieldset>
        {!independent.enabled && !bedOnly && <details>
            <summary>Read the preparation cues</summary>
            <ol>{[0, 120, 420, 570, 720, 840].map(at => <li key={at}>
                {time(at)} {preparationPrompt(at, preparation, breath, false, intent)}</li>)}</ol>
        </details>}
        <fieldset disabled={blocked || state.status === 'preparing' || state.status === 'ready' || (active && !state.mixMode)}>
            <legend>Listening levels</legend>
            {(Object.keys(levelLabels) as (keyof MixLevels)[]).map(bus =>
                <label key={bus} className="volume-control">{levelLabels[bus]} <input type="range" min="0" max="1" step=".01"
                    value={levels[bus]} onChange={e => changeLevel(bus, e.currentTarget.valueAsNumber)} /></label>)}
        </fieldset>
        {fixture && <p>{audition ? entranceContexts[audition].label :
            'Engineering mix check with existing Marshall speech, a Soft Felt note and the short and original singing bowls.'}</p>}
        <p aria-label="Authored elapsed and planned">{time(seconds)} / {time(fixture && !scoredAudition ?
            mixFixtureSeconds : (scoredAudition ? getProgram(entranceTemplate)! : program).durationMs / 1000)}</p>
        {current && <p aria-label="Current authored stage">{state.mixMode === 'independent' && current.stage.role === 'surrounding-space' ? 'Resonant Field' : current.stage.role.replaceAll('-', ' ')}
            {current.stage.quiet ? ' · quiet interval' : ''}</p>}
        {current?.pacingPhase && <p aria-label="Current breath phase">{current.pacingPhase}</p>}
        {text && <p>{text}</p>}
        <p role="status">{state.status === 'completed' ? (fixture ? 'Mix check finished.' : 'Acoustic evaluation completed.') :
            state.status.replaceAll('-', ' ')}</p>
        {!!state.missingAssets?.length && <p role="status">Some preparation audio is unavailable. Its scheduled space stays quiet.</p>}
        {current && <p>Eligible cues {state.eligibleEvents} · Cancelled cues {state.cancelledEvents}
            {current.naturalAt !== null ? ' · Natural breathing selected' : ''}</p>}
        <div className="practice-actions">
            <button className="button primary" onClick={() => start()}
                disabled={active || blocked || ((independent.enabled || !bedOnly) && holds && !holdOptIn) || (needsConsent && (!pilot.priorComfort || !pilot.consent)) || state.savePending || state.saved === false}>
                {state.status === 'interrupted' ? 'Restart' : 'Start'}
            </button>
            <button className="button" onClick={() => start(true)}
                disabled={active || blocked || state.savePending || state.saved === false}>Play 21-second mix check</button>
            <button className="button" onClick={() => runtime.audio.pauseAuthored?.()} disabled={state.status !== 'playing'}>Pause</button>
            <button className="button" onClick={() => void runtime.audio.resumeAuthored?.()} disabled={!paused}>Resume</button>
            <button className="button" onClick={() => runtime.audio.stopAuthored?.()}
                disabled={(!active && state.status !== 'interrupted') || state.status === 'stopping'}>
                {state.status === 'interrupted' ? 'End' : 'Stop'}
            </button>
            <button className="button" onClick={() => runtime.audio.naturalAuthored?.()}
                disabled={state.status !== 'playing' || !current || !current.canOverride}>Breathe Naturally</button>
        </div>
        <details>
            <summary>Narration entrance comparison</summary>
            <fieldset disabled={active || blocked || state.savePending || state.saved === false}>
                <label>Listening context
                    <select value={auditionContext} onChange={e => setAuditionContext(e.currentTarget.value as EntranceContext)}>
                        {Object.entries(entranceContexts).map(([value, { label }]) =>
                            <option key={value} value={value}>{label}</option>)}
                    </select>
                </label>
                <label>Entrance treatment
                    <select value={auditionProfile} onChange={e => setAuditionProfile(e.currentTarget.value as AuditionProfile)}>
                        <option value={gentleProfile.id}>Reference (original delivery)</option>
                        <option value={audibleEntry.id}>Softened audible entrance</option>
                    </select>
                </label>
                <label>Starting voice level
                    <select value={auditionLevel} onChange={e => setAuditionLevel(Number(e.currentTarget.value))}>
                        <option value={.55}>55%</option><option value={.38}>38%</option>
                    </select>
                </label>
                <label>Starting bed level
                    <select value={auditionBed} onChange={e => setAuditionBed(Number(e.currentTarget.value))}>
                        <option value={.35}>35%</option><option value={1}>100%</option>
                    </select>
                </label>
                <p>Each comparison plays one approved Marshall passage. The longer checks play from the beginning and retain the scored quiet intervals. You can stop after the passage.</p>
                <button className="button" onClick={() => start(true, true)}>Play narration entrance check</button>
            </fieldset>
        </details>
        {state.problem && <p role="alert">{state.problem}</p>}
        {state.savePending && <p role="status">Saving evaluation…</p>}
        {state.saved && <p role="status">Evaluation saved separately from History.</p>}
        {state.saved === false && <button className="button" onClick={() => void runtime.audio.retryAuthoredSave?.()}>Retry saving evaluation</button>}
    </section>;
}
