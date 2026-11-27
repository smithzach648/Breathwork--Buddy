import { useState } from 'react';
import { getProgram } from '../../audio/acoustic/r21/registry';
import { neutralTiming, type Breath, type TimingOptions } from '../../audio/acoustic/r21/authored/contract';
import { authoredActive, type AuthoredStatus } from '../../audio/acoustic/r21/authored/protocol';
import type { PracticeRuntime } from '../../session/runtime';

const choices = ['settle-into-support', 'maps-and-margins', 'room-to-begin-again',
    'living-substrate.warmth-returns', 'living-substrate.space-between'];

function time(seconds: number) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function AuthoredEvaluation({ runtime, state, blocked }: { runtime: PracticeRuntime; state: AuthoredStatus; blocked: boolean }) {
    const [id, setId] = useState(choices[0]);
    const [breath, setBreath] = useState<Breath>('natural');
    const [guidance, setGuidance] = useState<TimingOptions['guidance']>('off');
    const [register, setRegister] = useState<'plain' | 'poetic'>('plain');
    const [level, setLevel] = useState(1);
    const [record, setRecord] = useState(false);
    const active = authoredActive(state);
    const program = getProgram(id)!;
    const living = program.collection === 'living-substrate';
    const live = state.launch?.templateId === id ? state.launch : undefined;
    const current = live && state.position;
    const paused = state.status === 'paused' || (state.status === 'interrupted' && state.resumeAvailable);
    function start() {
        // Focus Practice published the canonical Off selection and cue-enabled reservation set.
        const reserve = breath !== 'natural' || guidance !== 'off';
        const options: TimingOptions = { ...neutralTiming, breath, guidance, ...(living ? { register } : {}),
            chime: reserve, note: reserve };
        void runtime.startAuthored({ templateId: id, options, bed: level, recordEvaluation: record });
    }
    return <section className="panel" aria-labelledby="authored-transport-title">
        <h2 id="authored-transport-title">Authored Transport Evaluation</h2>
        <p>Local engineering evaluation. Acoustic bed only. Guidance and cues are traced silently.</p>
        <fieldset disabled={active || blocked}>
            <label>Authored pathway
                <select value={id} onChange={e => setId(e.currentTarget.value)}>
                    {choices.map(choice => <option key={choice} value={choice}>{getProgram(choice)?.title}</option>)}
                </select>
            </label>
            <label>Preparation pacing
                <select value={breath} onChange={e => setBreath(e.currentTarget.value as Breath)}>
                    <option value="natural">Natural</option>
                    <option value="5-5">5–5</option>
                    <option value="4-4-6">4–4–6</option>
                    <option value="4-7-8">4–7–8</option>
                </select>
            </label>
            <label>Guidance reservations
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
            <label className="volume-control">Initial acoustic bed volume <input type="range" min="0" max="1" step=".01"
                value={level} onChange={e => setLevel(e.currentTarget.valueAsNumber)} /></label>
            <label><input type="checkbox" checked={record} onChange={e => setRecord(e.currentTarget.checked)} />
                Save this evaluation separately from History</label>
        </fieldset>
        <p aria-label="Authored elapsed and planned">{time(current ? current.frame / live.rate : 0)} / {time(program.durationMs / 1000)}</p>
        {current && <p aria-label="Current authored stage">{current.stage.role.replaceAll('-', ' ')}
            {current.stage.quiet ? ' · quiet interval' : ''}</p>}
        <p role="status">{state.status === 'completed' ? 'Acoustic evaluation completed.' : state.status.replaceAll('-', ' ')}</p>
        {current && <p>Eligible cues {state.eligibleEvents} · Cancelled cues {state.cancelledEvents}
            {current.naturalAt !== null ? ' · Natural breathing selected' : ''}</p>}
        <div className="practice-actions">
            <button className="button primary" onClick={start}
                disabled={active || blocked || state.savePending || state.saved === false}>
                {state.status === 'interrupted' ? 'Restart' : 'Start'}
            </button>
            <button className="button" onClick={() => runtime.audio.pauseAuthored?.()} disabled={state.status !== 'playing'}>Pause</button>
            <button className="button" onClick={() => void runtime.audio.resumeAuthored?.()} disabled={!paused}>Resume</button>
            <button className="button" onClick={() => runtime.audio.stopAuthored?.()}
                disabled={(!active && state.status !== 'interrupted') || state.status === 'stopping'}>
                {state.status === 'interrupted' ? 'End' : 'Stop'}
            </button>
            <button className="button" onClick={() => runtime.audio.naturalAuthored?.()}
                disabled={state.status !== 'playing' || !current || !current.canOverride}>Breathe Naturally</button>
        </div>
        {state.problem && <p role="alert">{state.problem}</p>}
        {state.savePending && <p role="status">Saving evaluation…</p>}
        {state.saved && <p role="status">Evaluation saved separately from History.</p>}
        {state.saved === false && <button className="button" onClick={() => void runtime.audio.retryAuthoredSave?.()}>Retry saving evaluation</button>}
    </section>;
}
