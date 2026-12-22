import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import type { PracticeConfig } from '../../session/config';
import type { Preferences } from '../../settings/preferences';
import { beginSessions } from '../../storage/repositories';
import {
    beginConfig, beginDurations, beginIntentions, dealBegin, lastCompletedBeginId,
    type BeginIntention, type BeginMinutes, type DealtPractice,
} from './picker';

export function Begin({ preferences, disabled, onStart, now, random }: {
    preferences: Preferences;
    disabled?: boolean;
    onStart: (config: PracticeConfig) => Promise<void>;
    now?: () => Date;
    random?: () => number;
}) {
    const [intention, setIntention] = useState<BeginIntention>();
    const [minutes, setMinutes] = useState<BeginMinutes>(10);
    const [dealt, setDealt] = useState<DealtPractice>();
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState('');
    const avoidIds = useRef<string[]>([]);

    useEffect(() => {
        let live = true;
        beginSessions().then(rows => {
            if (!live) return;
            const last = lastCompletedBeginId(rows);
            avoidIds.current = last ? [last] : [];
        }).catch(() => { /* Begin must work cold even if history is unavailable. */ });
        return () => { live = false; };
    }, []);

    function deal() {
        setDealt(dealBegin({ at: now?.() ?? new Date(), intention, minutes, avoidIds: avoidIds.current, random }));
    }

    async function jumpIn() {
        if (!dealt || starting) return;
        setStarting(true);
        setError('');
        try { await onStart(beginConfig(dealt, preferences)); }
        catch (failure) {
            // Same contract as Quick Reset: say what happened, allow retry.
            setError(failure instanceof Error ? failure.message : 'The practice could not start.');
        }
        finally { setStarting(false); }
    }

    const silent = preferences.meditation.acousticScene === 'off';

    return <section className="begin-card" aria-label="Begin today's practice">
        <p className="eyebrow">BEGIN</p>
        {!dealt ? <>
            <h2>Today's practice will be chosen for you.</h2>
            <p className="subtext">One tap deals breathwork + meditation for this time of day. No reshuffling — surrender the pick.</p>
            <div className="begin-chips" role="group" aria-label="Intention (optional)">
                {beginIntentions.map(([id, label]) =>
                    <button key={id} className="choice" aria-pressed={intention === id}
                        onClick={() => setIntention(intention === id ? undefined : id)}>{label}</button>)}
            </div>
            <div className="begin-chips" role="group" aria-label="Time available">
                {beginDurations.map(value =>
                    <button key={value} className="choice" aria-pressed={minutes === value}
                        onClick={() => setMinutes(value)}>{value} min</button>)}
            </div>
            <button className="button primary wide begin-button" disabled={disabled} onClick={deal}>
                Begin<Icon name="arrow" size={17} />
            </button>
        </> : <>
            <h2>{silent ? dealt.label.replace(`${dealt.sceneName} meditation`, 'silent meditation') : dealt.label}</h2>
            <div className="pill-row">
                <span className="pill">~{dealt.minutes} min</span>
                <span className="pill">{beginIntentions.find(([id]) => id === dealt.intention)?.[1]}</span>
                <span className="pill">{dealt.breathCycles} breaths · {dealt.meditationMinutes} min meditation</span>
            </div>
            <p className="subtext">Trust the deal — saved routines are there if you truly need a specific one.</p>
            {starting && <p role="status">Getting your practice ready…</p>}
            {error && <p role="alert">{error}</p>}
            <button className="button primary wide begin-button" disabled={disabled || starting} onClick={() => void jumpIn()}>
                {starting ? 'Preparing…' : error ? 'Try again' : 'Jump in'}<Icon name="arrow" size={17} />
            </button>
        </>}
    </section>;
}
