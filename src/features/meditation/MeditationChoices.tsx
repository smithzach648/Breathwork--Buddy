import { Icon } from '../../components/Icon';
import type { Collection } from '../../audio/acoustic/r21/authored/independent';
import { JOURNEYS, type JourneyId } from '../../meditation-suite/model';

export type MeditationSurface = 'legacy' | Collection;
type Entry = { id: string; title: string; durationMs: number };

export function MeditationChoices({ section, focus, living, onJourney, onLegacy, onChoose, onBack, disabled }: {
    section?: MeditationSurface;
    focus: readonly Entry[];
    living: readonly Entry[];
    onJourney: (collection: Collection, id: string) => void;
    onLegacy: (id: JourneyId) => void;
    onChoose: (section: MeditationSurface) => void;
    onBack: () => void;
    disabled?: boolean;
}) {
    if (section) return <button className="back" onClick={onBack} disabled={disabled}>
        <Icon name="back" size={16}/> All meditations
    </button>;

    function row(id: string, title: string, seconds: number, choose: () => void) {
        return <button key={id} className="path-row meditation-choice" onClick={choose} disabled={disabled}>
            <span className="path-copy"><strong>{title}</strong></span>
            <span className="meditation-time">{Math.ceil(seconds / 60)} min <span aria-hidden="true">›</span></span>
        </button>;
    }
    return <section className="meditation-choices" aria-labelledby="meditation-choices-heading">
        <h1 id="meditation-choices-heading">Meditation</h1>
        <p>Choose a journey to see what to expect before you start.</p>
        <h2>Legacy</h2>
        <div className="path-list">{JOURNEYS.map(j => row(j.id, j.name, j.seconds, () => onLegacy(j.id)))}</div>
        <button className="text-button" disabled={disabled} onClick={() => onChoose('legacy')}>Preparation guide and timer</button>
        {([['focus-practice', 'Focus Practice', focus], ['living-substrate', 'Living Substrate', living]] as const)
            .map(([id, title, entries]) => <div key={id}>
                <h2>{title}</h2>
                <div className="path-list">{entries.map(j => row(j.id, j.title, j.durationMs / 1000, () => onJourney(id, j.id)))}</div>
                <button className="text-button" disabled={disabled} onClick={() => onChoose(id)}>About {title} and offline audio</button>
            </div>)}
    </section>;
}
