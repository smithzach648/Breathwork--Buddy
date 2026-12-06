import { formatDuration } from '../shared/format';
import { focusLabel, R21_ACOUSTIC_SCENES, type R21SceneId } from './acoustic-scenes';
import {
    maxProgressionStages, progressionIssue, progressionSeconds, transitionBetween, transitionsFrom,
    type FocusProgression, type FocusStage,
} from './progression';

function connectStages(stages: FocusStage[]): FocusProgression {
    return { version: 'focus-progression.1', stages: stages.map(({ scene, dwellSeconds, incoming }, index) => {
        if (!index) return { scene, dwellSeconds };
        const edge = transitionBetween(stages[index - 1].scene, scene);
        return { scene, dwellSeconds, incoming: { edgeId: edge?.id ?? '', seconds: incoming?.seconds ?? edge?.duration.recommended ?? 60 } };
    }) };
}

export function ProgressionEditor({ value, onChange, disabled = false }: {
    value: FocusProgression; onChange: (value: FocusProgression) => void; disabled?: boolean;
}) {
    const { stages } = value, total = progressionSeconds(value), issue = progressionIssue(value);
    function update(index: number, change: Partial<FocusStage>) {
        onChange(connectStages(stages.map((stage, i) => i === index ? { ...stage, ...change } : stage)));
    }
    function move(index: number, offset: number) {
        const next = [...stages];
        [next[index], next[index + offset]] = [next[index + offset], next[index]];
        onChange(connectStages(next));
    }
    function add() {
        const from = stages[stages.length - 1].scene;
        const exits = transitionsFrom(from);
        const next = R21_ACOUSTIC_SCENES[R21_ACOUSTIC_SCENES.findIndex(scene => scene.id === from) + 1]?.id;
        const edge = exits.find(option => option.to === next) ?? exits[0];
        if (edge) onChange(connectStages([...stages, { scene: edge.to, dwellSeconds: 180 }]));
    }
    return <fieldset disabled={disabled} className="focus-progression">
        <legend>Custom Focus progression</legend>
        <p className="muted">Dwell and transition times add together. Choose one of the available routes or add an intermediate soundscape.</p>
        <ol className="routine-blocks">{stages.map((stage, i) => {
            const exits = i ? transitionsFrom(stages[i - 1].scene) : [];
            const edge = exits.find(option => option.to === stage.scene);
            const options = i ? R21_ACOUSTIC_SCENES.filter(scene => exits.some(option => option.to === scene.id)) : R21_ACOUSTIC_SCENES;
            return <li key={i}>
                <label className="field"><span>{i ? `Stage ${i + 1} destination` : 'Starting soundscape'}</span>
                    <select value={stage.scene} onChange={e => update(i, { scene: e.target.value as R21SceneId })}>
                        {i > 0 && !edge && <option value={stage.scene} disabled>Choose a supported destination</option>}
                        {options.map(scene => <option value={scene.id} key={scene.id}>{focusLabel(scene)}</option>)}
                    </select>
                </label>
                {i > 0 && <label className="field"><span>Transition into stage {i + 1} · seconds</span>
                    <input type="number" step={1} min={edge?.duration.minimum ?? 35} max={edge?.duration.maximum ?? 120}
                        value={Number.isFinite(stage.incoming?.seconds) ? stage.incoming!.seconds : ''}
                        onChange={e => update(i, { incoming: { edgeId: edge?.id ?? '', seconds: e.target.valueAsNumber } })}/>
                </label>}
                <label className="field"><span>Stage {i + 1} dwell · minutes</span>
                    <input type="number" step={1} min={1} max={60} value={Number.isFinite(stage.dwellSeconds) ? stage.dwellSeconds / 60 : ''}
                        onChange={e => update(i, { dwellSeconds: Number.isInteger(e.target.valueAsNumber) ? e.target.valueAsNumber * 60 : NaN })}/>
                </label>
                <div className="practice-actions">
                    <button type="button" aria-label={`Move Focus stage ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}>Move up</button>
                    <button type="button" aria-label={`Move Focus stage ${i + 1} down`} disabled={i === stages.length - 1} onClick={() => move(i, 1)}>Move down</button>
                    <button type="button" aria-label={`Remove Focus stage ${i + 1}`} disabled={stages.length <= 2}
                        onClick={() => onChange(connectStages(stages.filter((_, index) => index !== i)))}>Remove</button>
                </div>
            </li>;
        })}</ol>
        <button type="button" disabled={stages.length >= maxProgressionStages} onClick={add}>Add Focus stage</button>
        <p aria-live="polite">Meditation total {Number.isFinite(total) ? formatDuration(total) : '—'}</p>
        {issue && <p className="notice" role="alert">{issue}</p>}
    </fieldset>;
}
