import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { formatDuration } from '../../shared/format';
import type { PracticeConfig } from '../../session/config';
import type { Preferences } from '../../settings/preferences';
import { resetDuration, resetFeelings, resetPlan, resetPractice, type ResetRhythm, type ResetFeeling } from './plan';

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
    const [choice, setChoice] = useState<ResetRhythm>();
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState('');
    const heading = useRef<HTMLHeadingElement>(null);

    useEffect(() => { heading.current?.focus(); }, [suggested]);
    const plan = resetPlan(feelings, intensity);
    const selected = suggested ? resetPractice(plan, preferences, choice ?? plan.breath, sound) : undefined;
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
        <button className="back" disabled={starting} onClick={suggested ? () => { setChoice(undefined); setSuggested(false); } : onBack}>
            <Icon name="back" size={16}/>{suggested ? 'Back to check-in' : 'Home'}
        </button>
        <h1 id="quick-reset-heading" ref={heading} tabIndex={-1}>Quick reset</h1>
        {selected ? <section className="panel">
            <h2>Find your rhythm · {formatDuration(resetDuration(selected))}</h2>
            <p>{plan.cue}</p>
            <label className="field">Breathing practice
                <select value={choice ?? plan.breath} disabled={busy}
                    onChange={event => setChoice(event.target.value as ResetRhythm)}>
                    <option value="natural">Count five exhales at your own pace</option>
                    <option value="short">3 seconds in · 3 out</option>
                    <option value="easy-exhale">3 seconds in · 4 out</option>
                    <option value="even">4 seconds in · 4 out</option>
                </select>
            </label>
            <p>Notice your breath for 30 seconds. { (choice ?? plan.breath) === 'natural'
                ? 'Count each exhale from one to five, then start again.'
                : 'Follow the inhale and exhale cues without holding.'} Then let the counting go and finish with a quiet minute.</p>
            <label className="theme"><input type="checkbox" checked={sound} onChange={event => setSound(event.target.checked)} disabled={busy}/>
                Final minute soundscape{sound ? ` · ${plan.soundName}` : ''}
            </label>
            <p className="muted">Keep each breath comfortable. Pause or stop if the rhythm feels forced.</p>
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
