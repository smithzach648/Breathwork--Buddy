import { useState } from 'react';
import { defaultPreviewProgram, previewPrograms } from '../../audio/acoustic/r21/registry';
import { previewActive, type PreviewState } from '../../audio/acoustic/r21/protocol';
import type { PracticeRuntime } from '../../session/runtime';

function timeLabel(seconds: number) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function IntegratedPreview({ runtime, state, blocked = false }: { runtime: PracticeRuntime; state: PreviewState; blocked?: boolean }) {
    const active = previewActive(state);
    const [selected, setSelected] = useState(defaultPreviewProgram);
    const program = previewPrograms.find(value => value.id === selected) ?? previewPrograms[0];
    const sameProgram = state.programId === program.id;
    return <section className="panel" aria-labelledby="integrated-preview-title">
        <h2 id="integrated-preview-title">Integrated Acoustic Preview</h2>
        <p>Local development preview. Acoustic bed only.</p>
        <label>Acoustic pathway
            <select value={program.id} disabled={active} onChange={event => setSelected(event.currentTarget.value)}>
                {previewPrograms.map(option => <option key={option.id} value={option.id}>
                    {option.label} · {timeLabel(option.durationMs / 1000)}
                </option>)}
            </select>
        </label>
        <p aria-label="Elapsed and planned playback">{timeLabel(sameProgram ? state.elapsed : 0)} / {timeLabel(program.durationMs / 1000)}</p>
        <label className="volume-control">Acoustic bed volume <input type="range" min="0" max="1" step="0.01" value={state.level}
            onChange={event => runtime.setIntegratedPreviewLevel(event.currentTarget.valueAsNumber)} /></label>
        <div>
            <button className="button primary" disabled={active || blocked} onClick={() => void runtime.startIntegratedPreview(program.id)}>Start</button>{' '}
            <button className="button" disabled={!active || state.status === 'stopping'} onClick={() => runtime.stopIntegratedPreview()}>Stop</button>
        </div>
        {state.status === 'preparing' && <p role="status">Verifying the sealed audio program…</p>}
        {state.status === 'stopping' && <p role="status">Fading out…</p>}
        {sameProgram && state.status === 'complete' && <p role="status">Preview complete.</p>}
        {sameProgram && state.status === 'unavailable' && <p role="alert">{state.error}</p>}
    </section>;
}
