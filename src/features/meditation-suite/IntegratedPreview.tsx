import { previewSeconds } from '../../audio/acoustic/r21/launch';
import { previewActive, type PreviewState } from '../../audio/acoustic/r21/protocol';
import type { PracticeRuntime } from '../../session/runtime';

function timeLabel(seconds: number) {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function IntegratedPreview({ runtime, state }: { runtime: PracticeRuntime; state: PreviewState }) {
    const active = previewActive(state);
    return <section className="panel" aria-labelledby="integrated-preview-title">
        <h2 id="integrated-preview-title">Integrated Acoustic Preview</h2>
        <p>Local development preview. Acoustic bed only.</p>
        <p aria-label="Elapsed and planned playback">{timeLabel(state.elapsed)} / {timeLabel(previewSeconds)}</p>
        <label className="volume-control">Acoustic bed volume <input type="range" min="0" max="1" step="0.01" value={state.level}
            onChange={event => runtime.setIntegratedPreviewLevel(event.currentTarget.valueAsNumber)} /></label>
        <div>
            <button className="button primary" disabled={active} onClick={() => void runtime.startIntegratedPreview()}>Start</button>{' '}
            <button className="button" disabled={!active || state.status === 'stopping'} onClick={() => runtime.stopIntegratedPreview()}>Stop</button>
        </div>
        {state.status === 'preparing' && <p role="status">Verifying the sealed audio program…</p>}
        {state.status === 'stopping' && <p role="status">Fading out…</p>}
        {state.status === 'complete' && <p role="status">Preview complete.</p>}
        {state.status === 'unavailable' && <p role="alert">{state.error}</p>}
    </section>;
}
