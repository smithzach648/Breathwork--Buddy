import { useEffect, useState } from 'react';
import { authoredActive, type AuthoredStatus } from '../../audio/acoustic/r21/authored/protocol';
import type { Breath, TimingOptions } from '../../audio/acoustic/r21/authored/contract';
import { mixDefaults, type MixLevels } from '../../audio/acoustic/r21/authored/mix-config';
import { gentleProfile } from '../../audio/acoustic/r21/authored/narration';
import type { PracticeRuntime } from '../../session/runtime';
import { formatDuration } from '../../shared/format';
import { discoverFocus, localFocusFlags, usesBreathHold, type FocusEntry, type FocusSetup } from './catalog';
import { recentFocusResults, type FocusResult } from './history';

const breathLabels: Record<Breath, string> = { natural: 'Natural', '5-5': '5–5', '4-4-6': '4–4–6', '4-7-8': '4–7–8' };
const cycleCount: Record<Breath, number> = { natural: 0, '5-5': 20, '4-4-6': 15, '4-7-8': 4 };
const levelNames: Record<keyof MixLevels, string> = { bed: 'Acoustic bed', voice: 'Preparation voice', note: 'Soft Felt', signal: 'Bowl and chime' };
const initialSetup: FocusSetup = { consent: false, priorComfort: false, breathHoldOptIn: false, observation: 'room',
    sharedPreparationVoice: false };
const stageNames: Record<string, string> = {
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
export function FocusPractice({ runtime, state, blocked }: { runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean }) {
    const [entry, setEntry] = useState<FocusEntry>();
    const journeys = discoverFocus(localFocusFlags);
    if (entry) return <FocusJourney key={entry.id} entry={entry} runtime={runtime} state={state} blocked={blocked}
        onBack={() => setEntry(undefined)} />;
    if (!journeys.length) return null;
    return <section aria-labelledby="focus-practice-title">
        <h2 id="focus-practice-title">Focus Practice</h2>
        <p>Explore attention and experience through a structured practice and stretches of quiet.</p>
        <div className="suite-cards">{journeys.map(journey => <article className="panel suite-card" key={journey.id}>
            <h3>{journey.title}</h3>
            <p className="suite-duration">{formatDuration(journey.durationMs / 1000)}</p>
            <p>{journey.purpose}</p>
            <p className="muted">15-minute preparation · {breathLabels[journey.defaultBreath]} breathing · {journey.consent.required_on_each_launch ? 'Opt-in listening pilot' : 'Acoustic preview'}</p>
            <button disabled={blocked || authoredActive(state)} onClick={() => setEntry(journey)}>Choose {journey.title}</button>
        </article>)}</div>
    </section>;
}

function FocusJourney({ entry, runtime, state, blocked, onBack }: {
    entry: FocusEntry; runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean; onBack: () => void;
}) {
    const [breath, setBreath] = useState(entry.defaultBreath);
    const [guidance, setGuidance] = useState(entry.defaultGuidance);
    const [intent, setIntent] = useState<TimingOptions['intent']>('neutral');
    const [setup, setSetup] = useState(initialSetup);
    const [hum, setHum] = useState(false);
    const [notes, setNotes] = useState(false);
    const [signals, setSignals] = useState(false);
    const [levels, setLevels] = useState({ ...mixDefaults, voice: gentleProfile.suggestedLevel });
    const [started, setStarted] = useState(false);
    const current = started && state.scope === 'focus-practice';
    const active = current && authoredActive(state);
    const unresolved = current && state.status === 'interrupted' && !state.resumeAvailable && !state.recovering;
    const terminal = current && (state.status === 'completed' || state.status === 'ended-early');
    const launch = current ? state.launch : undefined;
    const position = current ? state.position : undefined;
    const canLaunch = !blocked && !authoredActive(state) && !state.savePending && state.saved !== false &&
        (!usesBreathHold(breath) || setup.breathHoldOptIn) &&
        (!entry.consent.required_on_each_launch || (setup.priorComfort && setup.consent));
    function start() {
        if (!canLaunch) return;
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
        const next = { ...levels, [bus]: value };
        setLevels(next);
        if (active) runtime.audio.setAuthoredLevels?.(next);
    }
    const listeningLevels = <fieldset className="suite-mixer" disabled={state.status === 'preparing' || state.status === 'ready'}>
        <legend>Listening levels</legend>
        {(Object.keys(levelNames) as (keyof MixLevels)[]).map(bus => <label className="volume-control" key={bus}>
            {levelNames[bus]} <input type="range" min="0" max="1" step=".01" value={levels[bus]}
                onChange={event => setLevel(bus, event.currentTarget.valueAsNumber)} />
        </label>)}
    </fieldset>;
    const problem = current && state.problem && <p role="alert">{state.problem}</p>;
    const save = current && <>{state.savePending && <p role="status">Saving to History…</p>}
        {state.saved && <p>Saved to Practice history.</p>}
        {state.saved === false && <button onClick={() => void runtime.audio.retryAuthoredSave?.()}>Retry saving to History</button>}</>;
    if (active || terminal || unresolved) {
        const status = state.status;
        const elapsed = position && launch ? position.frame / launch.rate : 0;
        const role = position?.stage.role;
        const stageText = status !== 'playing' || !position || position.stage.quiet || launch?.options.guidance === 'off' ? undefined :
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
            {role && <p aria-label="Focus Practice stage">{stageNames[role] ?? role.replaceAll('_', ' ').replaceAll('-', ' ')}</p>}
            {stageText && <p>{stageText}</p>}
            <p role="timer" aria-label="Focus Practice elapsed">{formatDuration(elapsed)} / {formatDuration(entry.durationMs / 1000)}</p>
            {position?.pacingPhase && <p aria-label="Breathing phase">{position.pacingPhase}</p>}
            {position?.naturalAt !== null && position?.naturalAt !== undefined && <p>Natural breathing selected.</p>}
            {state.preparationVoice && <p className="muted">{state.preparationVoice === 'shared-partial' ?
                'Partial preparation guidance with the existing Marshall recordings.' : 'Acoustic preview. Journey narration is pending.'}</p>}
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
                <button disabled={state.savePending || state.saved === false} onClick={() => setStarted(false)}>Set up another launch</button>
                <button disabled={state.savePending || state.saved === false} onClick={onBack}>Back to Focus Practice</button>
            </div>}
        </section>;
    }
    return <section className="panel suite-setup" aria-label={entry.title}>
        <button className="back" onClick={onBack}>Back to Focus Practice</button>
        <h2>{entry.title}</h2><p>{entry.purpose}</p><p>{formatDuration(entry.durationMs / 1000)} · 15-minute preparation</p>
        {entry.gate === 'reflection' && <p className="muted">{entry.prerequisites[0]}.</p>}
        {problem}{save}
        {entry.consent.required_on_each_launch && <fieldset>
            <legend>Before this pilot</legend><p>{entry.consent.text}</p>
            <label><input type="checkbox" checked={setup.priorComfort}
                onChange={e => setSetup({ ...setup, priorComfort: e.currentTarget.checked })} /> I’ve completed a full introductory journey and felt comfortable.</label>
            <label><input type="checkbox" checked={setup.consent}
                onChange={e => setSetup({ ...setup, consent: e.currentTarget.checked })} /> I choose to start this pilot now.</label>
            <label>Attention practice <select value={setup.observation}
                onChange={e => setSetup({ ...setup, observation: e.currentTarget.value as FocusSetup['observation'] })}>
                <option value="room">Ordinary observation</option><option value="imagery">Optional personal imagery</option>
            </select></label>
        </fieldset>}
        <label>Preparation breathing <select value={breath} onChange={e => {
            setBreath(e.currentTarget.value as Breath);
            setSetup({ ...setup, breathHoldOptIn: false });
        }}>{entry.breathModes.map(pattern => <option key={pattern} value={pattern}>{breathLabels[pattern]}</option>)}</select></label>
        {!!cycleCount[breath] && <p className="muted">{cycleCount[breath]} complete cycles. You can return to natural breathing.</p>}
        {usesBreathHold(breath) && <label><input type="checkbox" checked={setup.breathHoldOptIn}
            onChange={e => setSetup({ ...setup, breathHoldOptIn: e.currentTarget.checked })} /> I choose a gentle optional breath hold.</label>}
        <label>Guidance <select value={guidance} onChange={e => setGuidance(e.currentTarget.value as typeof guidance)}>
            <option value="guided">Guided selection</option><option value="familiar">Familiar selection</option><option value="off">Off</option>
        </select></label>
        <p className="muted">Journey Narrator recordings are pending. This preview includes the full acoustic journey.</p>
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
        </details>
        <button className="primary" disabled={!canLaunch} onClick={start}>Start Focus Practice</button>
    </section>;
}

export function FocusHistory({ onReflect }: { onReflect?: (id: string, title: string) => void }) {
    const [rows, setRows] = useState<FocusResult[]>([]);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let live = true;
        void recentFocusResults().then(results => { if (live) setRows(results); }, () => { if (live) setFailed(true); });
        return () => { live = false; };
    }, []);
    if (failed) return <p role="alert">Focus Practice history could not be read.</p>;
    if (!rows.length) return null;
    return <section aria-label="Focus Practice history"><h2>Focus Practice</h2><ol className="history-list">
        {rows.map(row => <li key={row.id} className="panel">
            <h3>{row.launch.title}</h3><p><time dateTime={row.startedAt}>{new Date(row.startedAt).toLocaleString()}</time></p>
            <p>{row.outcome === 'completed' ? 'Completed' : 'Ended early'} · {formatDuration(row.actualFrames / row.launch.rate)}
                {' / '}{formatDuration(row.plannedFrames / row.launch.rate)} planned</p>
            <p>{row.narration.availability === 'shared-partial' ? 'Partial preparation guidance' : 'Acoustic preview'}</p>
            {onReflect && <button className="card-link" onClick={() => onReflect(row.id, row.launch.title)}>Open reflection</button>}
        </li>)}
    </ol></section>;
}
