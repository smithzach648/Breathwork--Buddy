import { integratedApplicationAvailable } from '../../audio/acoustic/r21/feature';

declare const __PRIVATE_CANONICAL_AUDIO__: Record<string, { file: string; bytes: number; durationSeconds: number }>;

export function CanonicalAudio({ journey }: { journey: string }) {
    const edition = integratedApplicationAvailable && typeof __PRIVATE_CANONICAL_AUDIO__ !== 'undefined' && __PRIVATE_CANONICAL_AUDIO__[journey];
    if (!edition) return null;
    return <details className="authored-options">
        <summary>Export as audio</summary>
        <p>Save a fixed Guided edition with Elder and 5–5 breathing. This MP3 has its own settings and includes the complete return.
            Pause and resume in your media player. The app’s visual cues, Natural override and practice history are available during live practice.</p>
        <a className="button" href={import.meta.env.BASE_URL + 'listen/' + edition.file} download={edition.file}>
            Save stereo MP3 · {edition.durationSeconds / 60} min · {(edition.bytes / 1_000_000).toFixed(1)} MB
        </a>
        <p className="muted">Your browser shows download progress. Once saved, the file can play offline in an ordinary media player.</p>
    </details>;
}
