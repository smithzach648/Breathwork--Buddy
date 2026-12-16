import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { formatDuration } from '../../shared/format';
import type { PracticeConfig } from '../../session/config';
import type { Preferences } from '../../settings/preferences';
import { resetDuration, resetFeelings, resetPlan, resetPractice, type ResetFeeling } from './plan';

export function QuickReset({ preferences, disabled, onStart, onBack }: {
    preferences: Preferences;
    disabled: boolean;
    onStart: (config: PracticeConfig) => Promise<void>;
    onBack: () => void;
}) {
    const [feelings, setFeelings] = useState<ResetFeeling[]>([]);
    const [intensity, setIntensity] = useState<number>();
    const [suggested, setSuggested] = useState(false);
    const [sound, setSound] = useState(true);
    const [pacing, setPacing] = useState(true);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState('');
    const heading = useRef<HTMLHeadingElement>(null);

    useEffect(() => { heading.current?.focus(); }, [suggested]);
    const plan = resetPlan(feelings, intensity);
    const selected = suggested ? resetPractice(plan, preferences, pacing, sound) : undefined;
    const busy = disabled || starting;

    function toggleFeeling(feeling: ResetFeeling) {
        setFeelings(current => current.includes(feeling) ? current.filter(value => value !== feeling) : [...current, feeling]);
    }

    async function start() {
        if (!selected || busy) return;
        setStarting(true);
        setError('');
        try { await onStart(selected); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'The practice could not start.'); }
        finally { setStarting(false); }
    }

    return <section className="quick-reset" aria-labelledby="quick-reset-heading">
        <button className="back" disabled={starting} onClick={suggested ? () => setSuggested(false) : onBack}>
            <Icon name="back" size={16}/>{suggested ? 'Back to check-in' : 'Home'}
        </button>
        <h1 id="quick-reset-heading" ref={heading} tabIndex={-1}>Quick reset</h1>
        {selected ? <section className="panel">
            <h2>A place to start</h2>
            <p>{plan.cue}</p>
            <p>{plan.breath === 'natural' || !pacing ? 'Breathe at your own pace' : plan.breath === 'even' ?
                'An easy, even rhythm' : 'An easy inhale and a slightly longer exhale'}. Then take a quiet minute.
                {' '}{formatDuration(resetDuration(selected))} total.</p>
            {plan.breath !== 'natural' && <label className="theme">
                <input type="checkbox" checked={pacing} onChange={event => setPacing(event.target.checked)} disabled={busy}/>
                Guide my breathing
            </label>}
            <label className="theme"><input type="checkbox" checked={sound} onChange={event => setSound(event.target.checked)} disabled={busy}/>
                Play a quiet soundscape{sound ? ` · ${plan.soundName}` : ''}
            </label>
            <p className="muted">Get comfortable. You can breathe naturally or stop at any time.</p>
            {starting && <p role="status">Getting your practice ready…</p>}
            {error && <p role="alert">{error}</p>}
            <button className="button primary" disabled={busy} onClick={() => void start()}>Start reset</button>
        </section> : <section className="panel">
            <fieldset>
                <legend>What are you feeling?</legend>
                <p className="muted">Choose any that fit, or skip.</p>
                <div className="reset-feelings">
                    {resetFeelings.map(([id, label]) => <button key={id} type="button" className="choice"
                        aria-pressed={feelings.includes(id)} onClick={() => toggleFeeling(id)}>{label}</button>)}
                </div>
            </fieldset>
            <label className="field reset-intensity">How strong is it right now?
                <select value={intensity ?? ''} onChange={event => setIntensity(event.target.value ? Number(event.target.value) : undefined)}>
                    <option value="">Skip</option>
                    {Array.from({ length: 10 }, (_, index) => index + 1).map(level =>
                        <option key={level} value={level}>{level}{level === 1 ? ' · A little' : level === 10 ? ' · Very strong' : ''}</option>)}
                </select>
            </label>
            <p className="muted">Your answers are used for this check-in only.</p>
            <button className="button primary" disabled={busy} onClick={() => setSuggested(true)}>See my reset</button>
        </section>}
    </section>;
}
